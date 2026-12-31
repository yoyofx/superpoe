import type { AgentBuildSlot, AgentEquipmentResult } from '../../types/agent.js'

export type Values = Record<string,number|null>
export interface Prediction {
  metric:string
  direction:'up'|'down'|'flat'|'atLeast'|'atMost'
  threshold?:number
  tolerance?:number
}

export function verifyPrediction(base:Values, next:Values, expectation:Prediction) {
  const {metric,direction,threshold,tolerance=0}=expectation
  const before=base[metric]??null, after=next[metric]??null
  const delta=after!==null && before!==null ? after-before : null
  const facts={metric,direction,threshold,tolerance,before,after,delta}
  if(delta===null || after===null || !Number.isFinite(delta))
    return {...facts,status:'unknown' as const,reason:'missing_measurement'}
  const met=direction==='up'?delta>tolerance:direction==='down'?delta< -tolerance:
    direction==='flat'?Math.abs(delta)<=tolerance:
    direction==='atLeast'?after>=threshold!:after<=threshold!
  return {...facts,status:met?'pass' as const:'fail' as const}
}

export const retentionMetrics=['TotalEHP','SkillDPS','FullDPS','FireResist','ColdResist','LightningResist','ChaosResist']
export function removalPlans(equipped:AgentBuildSlot[], rows:{removed:string;result:AgentEquipmentResult}[],priority?:string) {
  const rings=equipped.filter(s=>/^Ring [0-9]+$/.test(s.name))
  if(rings.length!==2 || rows.length!==2 || new Set(rows.map(r=>r.removed)).size!==2 ||
    !rings.every(s=>s.itemId && rows.some(r=>r.removed===s.name)))return
  const plans=rows.map(({removed,result})=>{
    const slot=rings.find(s=>s.name!==removed)!
    const metrics=result.status==='equipment'?result.evidence.slots[0]?.metrics??[]:[]
    return {id:'keep-'+slot.itemSetId+'-'+slot.itemId+'-'+slot.name,kept:slot.name,item:slot.itemName,
      removed,after:Object.fromEntries(metrics.map(m=>[m.key,m.after]))}
  })
  const [first,second]=plans
  const keys=new Set([...Object.keys(first.after),...Object.keys(second.after)])
  const firstMinusSecond=Object.fromEntries([...keys].map(k=>[k,Number.isFinite(first.after[k])&&Number.isFinite(second.after[k])?first.after[k]-second.after[k]:null]))
  const advantages=Object.fromEntries(retentionMetrics.map(metric=>{
    const gap=firstMinusSecond[metric]
    return [metric,gap==null?'unknown':gap===0?'tie':gap>0?first.id:second.id]
  }))
  const preferred=priority?advantages[priority]:undefined
  return {plans,firstMinusSecond,advantages,priority,preferred}
}
export type RemovalPlans=NonNullable<ReturnType<typeof removalPlans>>
export type DefenceRow={mode:string;ehp:number|null;maximumHits:Values;resistance:{type:string;current:number|null;cap:number|null;total:number|null}[]}
export type SupportRow={name:string;dps:number|null;mana:number|null;regen:number|null;loss:number|null}
export interface AnalysisCards {
  contributions?:{kind:string;labels?:Record<string,string>;metric:string;base:number;rows:{ids:string[];value:number|null;loss:number|null}[];interaction:number|null;complete:boolean}
  defence?:DefenceRow[]
  supports?:{group:string;name:string;boss:boolean;rows:SupportRow[];interaction?:number|null;skipped?:number}[]
  verification?:{id:string;checks:ReturnType<typeof verifyPrediction>[]}[]
}
