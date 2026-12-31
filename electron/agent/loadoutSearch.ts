import type {AgentBuildSnapshot} from '../../src/types/agent.js'
import type {AgentProject,TrialStep} from '../../src/types/agentProject.js'
import type {AgentWorkflowDependencies} from './agentWorkflowTools.js'
import {offerCategory} from './officialOffers.js'
import {optimizeCombinations,type Option} from '../../src/engine/buildOptimization.js'
import {createLab,compareMetrics,skillChoices} from '../../src/agent/core/lab.js'
import {applyTrialSteps} from '../../src/agent/core/trialSteps.js'
import {parseEquipmentItemRaw} from '../../src/engine/equipment.js'

export const defensiveGoals=['TotalEHP','Life','EnergyShield','PhysicalMaximumHitTaken','FireMaximumHitTaken','ColdMaximumHitTaken','LightningMaximumHitTaken','ChaosMaximumHitTaken']
export const protections=['FireResist','ColdResist','LightningResist','ChaosResist',...defensiveGoals,'SpiritUnreserved','SkillDPS','FullDPS']
type Change=Extract<TrialStep,{kind:'offer'}>
export async function searchLoadout(
  build:AgentBuildSnapshot, workflow:AgentWorkflowDependencies, signal:AbortSignal,
  input:{slots:string[];maxPrice:number;currency:string;basis:string;preserve:string[];objective?:string;maxLoss?:number;minimum?:Record<string,number>;filters?:Map<string,import('./upgradePlanner.js').TradeTerm[]>},
  consume:()=>boolean, publish:(plans:AgentProject['plans'],urls:string[])=>void,
){
  const {slots,maxPrice,currency,preserve,maxLoss}=input
  const defensive=input.objective && defensiveGoals.includes(input.objective)
  const needsDamage=!defensive || maxLoss!==undefined || preserve.some(k=>k.endsWith('DPS')) || Object.keys(input.minimum??{}).some(k=>k.endsWith('DPS'))
  const mode=workflow.preferences?.mode
  const deadlineMs=Date.now()+(mode==='fast'?20000:mode==='deep'?85000:50000)
  const realm=workflow.realm()
  const available=skillChoices(build.xml,build.weaponSet)
  const lab=createLab(build,workflow.equipment!.calculate!,signal,true)
  let basis=input.basis==='current'?build.damageBasis:input.basis
  if(basis==='highest'||(!basis&&needsDamage&&input.basis==='current')){
    let best=0
    for(const skill of available.slice(0,24)){
      signal.throwIfAborted()
      try{
        const damage=(await lab(build.xml,skill.id)).SkillDPS
        if(damage!=null&&damage>best){best=damage;basis='group:'+skill.id}
      }catch{signal.throwIfAborted()}
    }
  }
  if(!needsDamage&&input.basis==='current'&&basis?.startsWith('group:')&&!available.some(s=>s.id===basis?.slice(6)))basis=undefined
  const group=basis?.startsWith('group:')?basis.slice(6):''
  const damage=group?'SkillDPS':'FullDPS'
  const objective=defensive?input.objective!:damage
  if((needsDamage||input.basis!=='current')&&!(group?available.some(s=>s.id===group):basis==='full'&&available.some(s=>s.full)))
    return {error:'damage_basis_missing',choices:available}
  const before=await lab(build.xml,group)
  if(needsDamage&&!((before[damage]??0)>0))return {error:'damage_basis_missing',choices:available, searched:false}
  const minimum={...input.minimum}
  if(maxLoss!==undefined)minimum[damage]=Math.max(minimum[damage]??0,before[damage]!*((100-maxLoss)/100))
  const missing=[objective,...preserve].filter(k=>!Number.isFinite(before[k]))
  if(missing.length)return {error:'missing_baseline',missing,searched:false,basis}
  const maxTrials=mode==='fast'?8:mode==='deep'?64:24
  const pools:Option<Change>[][]=[]
  const batches:{asOf:string;slot:string;total:number;sampled:number;retained:number;weighted:boolean;url:string}[]=[]
  let league=''
  const valid=()=>{signal.throwIfAborted();if(workflow.realm()!==realm)throw Error('realm_changed')}
  try{
    for(const slotName of slots){
      if(Date.now()>=deadlineMs)return {error:'time_limit',batches,timeLimited:true,state:'not_tested'}
      const category=await offerCategory(build,workflow.equipment!,slotName)
      if(!category)return {error:'unknown_equipment_category',slotName,batches}
      valid()
      const weights=defensive?undefined:await workflow.damageWeights?.({xml:build.xml,slotName,configOverrides:build.configOverrides,skillGroupId:group||undefined}).catch(()=>undefined)
      valid()
      if(!consume())return {error:'search_limit',batches}
      const terms=input.filters?.get(slotName)
      const page=await workflow.searchOffers!(realm,{category,maxPrice,currency,fire:false,weights,terms},signal)
      valid()
      if(!page.league||league&&league!==page.league)return {error:'league_changed'}
      league=page.league
      const pool:Option<Change>[]=[]
      for(const item of page.offers.slice(0,10)){
        if(!item.id||item.currency!==currency||!Number.isFinite(item.amount)||item.amount<=0||item.amount>maxPrice||
          !/^Rarity:/i.test(item.raw)||pool.some(o=>o.key===item.id))continue
        const parsed=parseEquipmentItemRaw(item.raw)
        if(!parsed.baseType)continue
        const normalized=await workflow.equipment!.normalize(item.raw)
        valid()
        if(!normalized.success||!normalized.view||normalized.view.modifiers.some(m=>m.unsupported))continue
        pool.push({key:item.id,cost:item.amount,change:{kind:'offer',slot:slotName,name:parsed.name||parsed.baseType,raw:item.raw,fetchedAt:new Date().toISOString(),price:item.amount,currency}})
      }
      batches.push({asOf:new Date().toISOString(),slot:slotName,total:page.total,sampled:Math.min(page.offers.length,10),retained:pool.length,weighted:!!weights?.length,url:page.url})
      if(!pool.length)return {error:page.total?'no_usable_listings':'empty_search',slotName,batches}
      pools.push(pool)
    }
    const result=await optimizeCombinations(pools,before,{objective,budget:maxPrice,preserve,minimum,requireWearable:true,maxTrials,deadlineMs},async changes=>{
        valid()
        const measured=await lab(applyTrialSteps(build,changes,undefined,new Map()).xml,group)
        valid()
        return measured
      },signal)
    valid()
    const {plans,...coverage}=result
    const winners=plans.filter(p=>p.gain>0).slice(0,3)
    const revisions:AgentProject['plans']=winners.map(p=>({
      steps:p.options.map(o=>o.change),mode:'COMBAT',objective,groupId:group,target:'loadout',path:[],refunds:[],
      score:p.gain,before,after:p.after,tested:result.tested,
    }))
    publish(revisions,batches.map(b=>b.url))
    return {realm,league,currency,budget:maxPrice,basis:basis??null,mode:'COMBAT',objective,minimum,preserve,maxTrials,batches,...coverage,
      nonImproving:plans.filter(p=>p.gain<=0).length,
      sampleOnly:true,
      state:winners.length?'combined_verified':result.tested?'no_verified_upgrade_in_sample':'not_tested',
      upgrades:winners.map((p,i)=>({handle:revisions[i].target,cost:p.cost,items:p.options.map(o=>({listingId:o.key,asOf:o.change.fetchedAt,name:o.change.name,slot:o.change.slot,price:o.cost})),
        changes:compareMetrics(before,p.after).filter(d=>d.key===objective||d.key===damage||d.key in minimum||preserve.includes(d.key)||d.delta)}))}
  }catch(e){
    signal.throwIfAborted()
    return {error:/429|rate limit/i.test(String(e))?'rate_limited':String(e).includes('realm_changed')?'realm_changed':'combination_unavailable',batches}
  }
}
