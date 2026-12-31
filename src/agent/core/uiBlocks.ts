import type { AgentTaskResult } from '../../types/agent.js'

export const blockTypes = [
  'MetricCard', 'MetricComparison', 'EquipmentCard', 'EquipmentComparison',
  'PassiveTree', 'PassiveRoute', 'SkillCard', 'DamageChart', 'RadarChart',
  'MarketListing', 'KnowledgeCard', 'TaskProgress', 'PlanCard', 'ActionGroup',
  'DefenceCard', 'ContributionCard', 'VerificationCard',
] as const
export type BlockType = typeof blockTypes[number]
export type UiBlock = { type: BlockType; evidence: string[]; metrics?: string[] }
export type GearPreview = { name:string; itemName:string; baseType?:string; rarity?:string; modifiers?:{text:string}[] }
export type Answer = Extract<AgentTaskResult,{status:'answered'}>
export type EvidenceView = Omit<Answer,'text'|'status'>
export type UiCatalog = Partial<Record<BlockType,string[]>>

export function revisionRows(data:EvidenceView, ids:string[]) {
  const plans=data.project?.plans??[]
  return ids.flatMap(id=>plans.find((_,i)=>id==='revision-'+(i+1))??[])
}

export function comparableKeys(data:EvidenceView, ids:string[]) {
  const rows=revisionRows(data,ids)
  if(!rows.length||rows.length!==ids.length)return []
  const first=rows[0]
  return Object.keys(first.before??{}).filter(key=>key!=='RequirementsMet'&&rows.every(row=>
    row.mode===first.mode && (!key.endsWith('DPS')||row.groupId===first.groupId) &&
    Number.isFinite(row.before?.[key]) && row.before?.[key]===first.before?.[key] && Number.isFinite(row.after?.[key])))
}

// IDs are local to the current answer. No model-authored values, URLs, labels or handlers.
export function uiCatalog(data:EvidenceView):UiCatalog {
  const c:UiCatalog={}
  if(data.metrics.length)c.MetricCard=data.metrics.map(m=>m.metric)
  const plans=data.project?.plans??[]
  for(const [i,p] of plans.entries()){
    const id="revision-"+(i+1)
    const keys=comparableKeys(data,[id])
    if(keys.length)(c.MetricComparison??=[]).push(id)
    if(keys.filter(k=>p.before![k]!>0&&p.after![k]!>=0).length>=3)(c.RadarChart??=[]).push(id)
    if(p.steps?.some(s=>s.kind==='tree')){
      (c.PassiveTree??=[]).push(id)
      ;(c.PassiveRoute??=[]).push(id)
    }
  }
  if(data.gear?.length)c.EquipmentCard=['gear']
  if(data.comparisons?.length)c.EquipmentComparison=['comparisons']
  if(data.analysis?.defence?.length)c.DefenceCard=['defence']
  if(data.analysis?.contributions)c.ContributionCard=['contributions']
  if(data.analysis?.supports?.length)c.SkillCard=['supports']
  if(data.analysis?.verification?.length)c.VerificationCard=['verification']
  if(data.project?.charts?.length)c.DamageChart=['charts']
  if(data.offers?.candidates.length)c.MarketListing=['offers']
  if(data.sources.length)c.KnowledgeCard=['sources']
  if(data.actions?.length)c.ActionGroup=['actions']
  if(data.trace?.plan.length)c.PlanCard=['plan']
  if(data.trace?.attempts.some(a=>!['render_ui','activate_skills','update_goal'].includes(a.tool)))c.TaskProgress=['trace']
  return c
}

function list(v:unknown,max:number):v is string[]{
  return Array.isArray(v)&&v.length>0&&v.length<=max&&new Set(v).size===v.length&&v.every(s=>typeof s==='string'&&s.length<=96)
}
export function validateBlocks(input:unknown,data:EvidenceView):UiBlock[]|undefined {
  if(!Array.isArray(input)||!input.length||input.length>8)return
  const catalog=uiCatalog(data)
  const output:UiBlock[]=[]
  for(const b of input){
    if(!b||!blockTypes.includes(b.type)||Object.keys(b).some(k=>!['type','evidence','metrics'].includes(k)))return
    const type:BlockType=b.type
    const allowed=catalog[type]
    if(!allowed||!list(b.evidence,6)||!b.evidence.every((id:string)=>allowed.includes(id))||output.some(x=>x.type===type))return
    const compare=type==='MetricComparison'||type==='RadarChart'
    const keys=compare?comparableKeys(data,b.evidence):[]
    if(compare&&!keys.length)return
    if(b.metrics!==undefined&&(!compare||!list(b.metrics,6)||!b.metrics.every((k:string)=>keys.includes(k))))return
    if(type==='RadarChart'){
      const rows=revisionRows(data,b.evidence)
      const usable=(b.metrics??keys).filter((k:string)=>rows.every(p=>p.before![k]!>0&&p.after![k]!>=0))
      if(usable.length<3||b.metrics&&usable.length!==b.metrics.length)return
    }
    output.push({type,evidence:[...b.evidence],...(b.metrics?{metrics:[...b.metrics]}:{})})
  }
  // Keep distinct revisions, remove only overlapping visualizations of the same evidence.
  const tree=output.find(b=>b.type==='PassiveTree')
  const radar=output.find(b=>b.type==='RadarChart')
  return output.flatMap(b=>{
    if(b.type==='PassiveRoute'&&tree){
      const evidence=b.evidence.filter(id=>!tree.evidence.includes(id))
      return evidence.length?[{...b,evidence}]:[]
    }
    if(b.type==='MetricComparison'&&radar&&b.evidence.every(id=>radar.evidence.includes(id))&&
      b.metrics?.every(k=>radar.metrics?.includes(k)))return []
    return [b]
  })
}
