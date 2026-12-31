import {PobBuildObject} from '../../src/engine/pobBuildObject.js'
import type {AgentBuildSnapshot} from '../../src/types/agent.js'
import type {TreeData} from '../../src/types/tree.js'
import {damageEvidence,revise,type PlanMetrics} from '../../src/agent/core/lab.js'

export interface RemovalStudy {
  kind:'slots'|'nodes'
  candidates:string[][]
  metric:'SkillDPS'|'TotalEHP'
  groupId?:string
  pair?:boolean
}

function withoutSlots(build:AgentBuildSnapshot, ids:string[]){
  const object=PobBuildObject.fromXml(build.xml)
  try{
    for(const id of ids){
      const slot=build.slots?.find(s=>s.name===id&&s.raw)
      if(!slot)throw Error('not_equipped')
      const jewel=/^Jewel (\d+)$/.exec(id)
      if(jewel)object.apply({type:'set-tree-jewel-socket',nodeId:jewel[1]})
      else object.apply({type:'set-equipment-slot',slotName:id,itemSetId:slot.itemSetId,itemId:'0'})
    }
    return object.toXml()
  }finally{object.dispose()}
}

export async function measureContributions(build:AgentBuildSnapshot, input:RemovalStudy,
  read:(xml:string,group:string)=>Promise<PlanMetrics>,tree:()=>Promise<TreeData>,signal:AbortSignal){
  const {kind,candidates,metric,groupId='',pair=false}=input
  if(!['slots','nodes'].includes(kind)||!['SkillDPS','TotalEHP'].includes(metric)||
    !Array.isArray(candidates)||!candidates.length||candidates.length>6||
    candidates.some(list=>!Array.isArray(list)||!list.length||list.length>12||new Set(list).size!==list.length||
      list.some(id=>typeof id!=='string'||!id||id.length>120))||
    typeof pair!=='boolean'||(pair&&(candidates.length!==2||new Set(candidates.flat()).size!==candidates.flat().length)))
    return {error:'invalid_candidates'}
  if(metric==='SkillDPS'&&!groupId)return {error:'damage_basis_missing'}
  const original=await read(build.xml,groupId)
  const base=original[metric],basis=damageEvidence(original)
  if(base==null||!Number.isFinite(base))return {error:'missing_baseline'}
  const rows=[]
  for(const ids of pair?[...candidates,candidates.flat()]:candidates){
    signal.throwIfAborted()
    let reason='invalid_or_disconnected'
    try{
      const xml=kind==='nodes'?revise(build.xml,{refunds:ids},await tree()).xml:withoutSlots(build,ids)
      reason='calculation_failed'
      const next=await read(xml,groupId)
      signal.throwIfAborted()
      const scope=damageEvidence(next),value=next[metric]
      if(metric==='SkillDPS'&&(scope?.actor!==basis?.actor||scope?.source!==basis?.source||scope?.minion!==basis?.minion))
        reason='basis_changed'
      else if(value==null||!Number.isFinite(value))reason='unavailable'
      else{
        rows.push({ids,value,loss:base-value,lossPercent:base===0?null:100*(base-value)/Math.abs(base)})
        continue
      }
    }catch{signal.throwIfAborted()}
    rows.push({ids,value:null,loss:null,reason})
  }
  const [a,b,combined]=rows
  const interaction=pair&&combined?.loss!=null&&a.loss!=null&&b.loss!=null?combined.loss-a.loss-b.loss:null
  const labels=Object.fromEntries(candidates.flat().map(id=>[id,
    kind==='nodes'?build.nodes?.find(n=>n.id===id)?.name:build.slots?.find(s=>s.name===id)?.itemName]))
  return {kind,labels,metric,groupId,mode:'COMBAT',base,rows,interaction,complete:rows.every(r=>r.loss!==null),
    scope:'Only supplied candidates. Loss = base minus value. Multiple IDs are one joint removal. Pair adds a final combined row.'}
}
