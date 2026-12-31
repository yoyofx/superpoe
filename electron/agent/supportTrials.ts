import {parseSkillsXml} from '../../src/engine/skills.js'
import {revise} from '../../src/agent/core/lab.js'
import type {AgentBuildSnapshot} from '../../src/types/agent.js'
import type {CharacterCalculation} from '../../src/agent/core/tools/buildSummary.js'

export function supportGroup(b:AgentBuildSnapshot, query:string) {
  const enabled = parseSkillsXml(b.xml).groups.filter((g) => g.enabled && g.weaponSets.includes(b.weaponSet) && g.gems.some((x) => x.enabled && !/Support/i.test(x.gemId + x.skillId)));
  const id = b.damageBasis?.startsWith("group:") ? b.damageBasis.slice(6) : void 0;
  const skill = (g:typeof enabled[number]) => g.gems.find((x) => x.enabled && !/Support/i.test(x.gemId + x.skillId))?.skillId;
  const ordinal = query.match(/第\s*([一二三四五六七八九1-9])\s*组/);
  if (ordinal) {
    const order = Number(ordinal[1]) || "零一二三四五六七八九".indexOf(ordinal[1]);
    const duplicates = enabled.filter((g) => enabled.some((other) => g !== other && skill(g) && skill(g) === skill(other)));
    const names = new Set(duplicates.map(skill));
    const active = duplicates.find((g) => g.id === id);
    if (active) return duplicates.filter((g) => skill(g) === skill(active))[order - 1];
    if (names.size === 1) return duplicates[order - 1];
    if (names.size === 0) return enabled[order - 1];
    return;
  }
  return enabled.find((g) => g.id === id);
}
export async function compareSupports(b:AgentBuildSnapshot, query:string, calculate:CharacterCalculation, signal:AbortSignal, boss = false,pair?:number[]) {
  const g = supportGroup(b, query);
  if (!g) return;
  const linked = g.gems.flatMap((gem,i)=>gem.enabled && /Support/i.test(gem.gemId+gem.skillId)?[i+1]:[])
  const supports=linked.slice(0,5)
  if(!supports.length&&!boss)return
  if(pair&&!pair.every(i=>supports.includes(i)))return {error:'unknown_support_index',indices:supports}
  const name=g.gems.find(x=>x.enabled&&!/Support/i.test(x.gemId+x.skillId))!.name
  const mode=boss?'EFFECTIVE':'COMBAT'
  const tests:number[][]=boss?[[],[]]:[[],...supports.map(i=>[i]),...(pair?[pair]:[])]
  const rows: (import('../../src/agent/core/analysisEvidence.js').SupportRow & {indices:number[]})[]=[]
  for(const [i,indices] of tests.entries()){
    signal.throwIfAborted()
    const label=boss?(i?'Boss':'None'):indices.length?indices.map(k=>g.gems[k-1].name).join(' + '):'baseline'
    const row={indices,name:label,dps:null,mana:null,regen:null,loss:null}
    try{
      const xml=indices.reduce((xml,index)=>revise(xml,{gem:{groupId:g.id,index,enabled:false}}).xml,b.xml)
      const r=await calculate({xml,characterOnly:false,skillGroupId:g.id,calcMode:mode,
        configOverrides:boss?{...b.configOverrides,enemyIsBoss:label}:b.configOverrides})
      signal.throwIfAborted()
      const d=r.data?.SkillDetails
      if(!r.success||r.error||!d||d.actor!=='player'||d.groupId!==g.id||d.mode!==mode||d.totalDps==null||!Number.isFinite(d.totalDps)){
        rows.push(row);continue
      }
      const base=rows[0]?.dps
      rows.push({...row,dps:d.totalDps,mana:Number.isFinite(d.manaPerSecondCost)?d.manaPerSecondCost!:null,
        regen:Number.isFinite(r.data?.ManaRegen)?r.data!.ManaRegen:null,loss:i===0?0:base==null?null:base-d.totalDps})
    }catch{signal.throwIfAborted();rows.push(row)}
  }
  const loss=(id:number)=>rows.find(r=>r.indices.length===1&&r.indices[0]===id)?.loss
  const left=pair&&loss(pair[0]),right=pair&&loss(pair[1]),both=pair&&rows[rows.length-1].loss
  const interaction=left!=null&&right!=null&&both!=null?both-left-right:null
  const skipped=boss?0:linked.length-supports.length
  const baseline=rows[0].dps,enemy=rows[1].dps
  const bossComparison=boss&&baseline!=null&&enemy!=null?{
    mode:'EFFECTIVE',nonBossDps:baseline,bossDps:enemy,loss:baseline-enemy,
    retainedPercent:baseline>0?100*enemy/baseline:null,lossPercent:baseline>0?100*(baseline-enemy)/baseline:null
  }:undefined
  return {group:g.id,name,boss,mode,rows,skipped,interaction,bossComparison,
    status:skipped||rows.some(r=>r.dps===null||r.mana===null||r.regen===null)?'partial':'complete',
    text:boss?'Use bossComparison for both numbers and percent. COMBAT is a separate skill ranking, never the denominator.':'loss = baseline DPS minus row DPS. Costs and regen are per second. Positive interaction means joint loss exceeds sum of individual losses.'}
}
