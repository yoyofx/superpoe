import {it,expect,vi} from 'vitest'
import {defencePanel,createAgentBuildTools} from '../../electron/agent/agentBuildTools'
import {removalPlans,verifyPrediction} from '../agent/core/analysisEvidence'
import {damageScope} from '../../electron/agent/damageScope'
import {skillChoices} from '../agent/core/lab'
import {compareSupports} from '../../electron/agent/supportTrials'
import type {CalcResult} from '../types/calc'
import type {AgentEquipmentResult} from '../types/agent'

const xml='<PathOfBuilding2><Build/><Skills activeSkillSet="1"><SkillSet id="1"><Skill><Gem nameSpec="Spark"/><Gem nameSpec="A" gemId="SupportA"/><Gem nameSpec="B" gemId="SupportB"/></Skill><Skill><Gem nameSpec="Other"/></Skill></SkillSet></Skills></PathOfBuilding2>'
const build={name:'fixture',xml,revision:1,weaponSet:1 as const,configOverrides:{}}
const signal=new AbortController().signal
it('extracts measured gaps and does not turn missing caps into defaults',()=>{
  const panel=defencePanel({FireResist:0,MissingFireResist:82,ColdResist:75,LightningResist:79,MissingLightningResist:0} as unknown as CalcResult)
  expect(panel.resistance[0]).toMatchObject({current:0,gap:82,cap:82})
  expect(panel.resistance[1].cap).toBeNull()
  expect(panel.resistance[2].cap).toBe(79)
  expect(panel.missing).toContain('Chaos.current')
})
it('retains the second mode when the first calculator call fails',async()=>{
  const calculate=vi.fn().mockRejectedValueOnce(Error()).mockResolvedValueOnce({success:true,data:{FireResist:60,TotalEHP:100}})
  const tool=createAgentBuildTools({build,language:'zh-rCN',calculate,baseline:async()=>undefined,signal,addAction:()=>{},publishStage:()=>{}}).find(t=>t.schema.function.name==='compare_combat_scenarios')!
  expect(await tool.invoke({})).toMatchObject({scenarios:[{available:false,ehp:null},{available:true,ehp:100}]})
  expect(calculate).toHaveBeenCalledTimes(2)
})
it('binds identical item names to the kept slot, not request order',()=>{
  const equipped=['Ring 1','Ring 2','Ring 3'].map((name,i)=>({name,itemName:'Same',itemId:String(i+1),itemSetId:'a',raw:'x'}))
  const rows=['Ring 2','Ring 1'].map((removed,i)=>({removed,result:{status:'equipment',evidence:{slots:[{metrics:[{key:'TotalEHP',after:10+i}]}]}} as AgentEquipmentResult}))
  const plans=removalPlans(equipped.slice(0,2),rows)!
  expect(plans.plans[0].kept).toBe('Ring 1')
  expect(plans.firstMinusSecond.TotalEHP).toBe(-1)
  expect(removalPlans(equipped.slice(0,2),rows,'TotalEHP')?.preferred).toBe(plans.plans[1].id)
  expect(removalPlans(equipped.slice(0,2),rows,'FireResist')?.preferred).toBe('unknown')
  expect(removalPlans(equipped,rows)).toBeUndefined()
  expect(removalPlans(equipped.slice(0,2),rows.slice(0,1))).toBeUndefined()
})
it('allows real zero and refuses missing values even with a tolerance',()=>{
  expect(verifyPrediction({x:0},{x:0},{metric:'x',direction:'flat'}).status).toBe('pass')
  expect(verifyPrediction({x:0},{},{metric:'x',direction:'flat',tolerance:999}).status).toBe('unknown')
})
it('accepts only explicit matching-mode ranks and distinguishes zero from unavailable',async()=>{
  const ids=skillChoices(xml,1).map(c=>c.id)
  const read=vi.fn().mockResolvedValue({SkillDPS:9})
  const selected=await damageScope(build,read,signal,async()=>[{groupId:ids[0],dps:99,valid:true,mode:'EFFECTIVE'},{groupId:ids[1],dps:0,valid:true,mode:'COMBAT'}])(xml,'COMBAT','',true)
  expect(read).toHaveBeenCalledTimes(1)
  expect(selected).toMatchObject({dps:9,zero:[ids[1]],positive:1})
})
it('isolates support failures and measures joint interaction on a fresh baseline',async()=>{
  const groupId=skillChoices(xml,1)[0].id
  const run=async(values:(number|null)[])=>compareSupports({...build,damageBasis:`group:${groupId}`},'',vi.fn(async()=>{
    const dps=values.shift()
    if(dps===null)throw Error()
    return {success:true,data:{ManaRegen:20,SkillDetails:{groupId,mode:'COMBAT',actor:'player',totalDps:dps,manaPerSecondCost:10}} as CalcResult}
  }),signal,false,[2,3])
  expect(await run([100,70,90,50])).toMatchObject({interaction:10,status:'complete'})
  expect(await run([100,null,0,50])).toMatchObject({interaction:null,status:'partial',rows:[{loss:0},{loss:null},{loss:100},{loss:50}]})
})

it('renders missing evidence and real zero separately in conversation cards',async()=>{
  const {createElement}=await import('react')
  const {renderToStaticMarkup}=await import('react-dom/server')
  const {AnalysisCards}=await import('../agent/AnalysisCards')
  const row={mode:'UNBUFFED',ehp:null,maximumHits:{PhysicalMaximumHitTaken:100},resistance:[{type:'Fire',current:0,cap:80,total:0}]}
  const html=renderToStaticMarkup(createElement(AnalysisCards,{data:{defence:[row,{...row,mode:'COMBAT',ehp:100}]},l:(_,cn)=>cn}))
  expect(html).toContain('0% / 80%')
  expect(html).toContain('物理')
  expect(html).toContain('—')
  expect(html).not.toMatch(/NaN|undefined/)
})
