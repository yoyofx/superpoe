// Search is bounded. Only the supplied evaluator can establish a result.
export type Values = Record<string, number | null>
export interface Option<T> { key: string; cost: number; change: T }
export interface Limits {
  objective: string
  budget: number
  maxTrials: number
  minimum: Values
  preserve: string[]
  requireWearable?: boolean
  deadlineMs?: number
}
export function violations(before: Values, after: Values, limits: Limits) {
  const failed:string[]=[]
  if(!Number.isFinite(before[limits.objective]) || !Number.isFinite(after[limits.objective]))failed.push('missing_objective')
  if(limits.requireWearable && after.RequirementsMet!==1)failed.push('requirements')
  if(after.SpiritUnreserved!=null && after.SpiritUnreserved<0)failed.push('spirit')
  for(const key of limits.preserve){
    if(!Number.isFinite(after[key])||!Number.isFinite(before[key])||after[key]!<before[key]!)failed.push(key)
  }
  for(const [key,floor] of Object.entries(limits.minimum)){
    if(!Number.isFinite(floor)||!Number.isFinite(after[key])||after[key]!<floor!)failed.push(key)
  }
  return failed
}

export async function optimizeCombinations<T>(
  slots:Option<T>[][], before:Values, limits:Limits,
  evaluate:(changes:T[])=>Promise<Values>, signal:AbortSignal,
){
  if(!slots.length||slots.length>4||slots.some(s=>!s.length||s.length>10)||
    !Number.isSafeInteger(limits.maxTrials)||limits.maxTrials<1||limits.maxTrials>64||
    !Number.isFinite(limits.budget)||limits.budget<0) throw Error('invalid_search')
  const combinations:{options:Option<T>[];cost:number;rank:number}[]=[]
  function visit(options:Option<T>[],cost:number,rank:number){
    if(options.length===slots.length){combinations.push({options,cost,rank});return}
    slots[options.length].forEach((entry,i)=>{
      if(!entry.key||!Number.isFinite(entry.cost)||entry.cost<0||cost+entry.cost>limits.budget||
        options.some(o=>o.key===entry.key))return
      visit([...options,entry],cost+entry.cost,rank+i)
    })
  }
  visit([],0,0)
  combinations.sort((a,b)=>a.rank-b.rank||a.cost-b.cost)
  const plans:{options:Option<T>[];cost:number;after:Values;gain:number}[]=[]
  const rejected:Record<string,number>={}
  let tested=0
  // Interleave low-cost alternatives with the highest predicted combinations.
  const cheap=[...combinations].sort((a,b)=>a.cost-b.cost)
  const order=new Set<typeof combinations[number]>()
  for(let i=0;i<combinations.length&&order.size<limits.maxTrials;i++){
    order.add(combinations[i])
    if(i%3===1&&order.size<limits.maxTrials)order.add(cheap[Math.floor(i/3)])
  }
  let timeLimited=false
  for(const {options,cost} of order){
    signal.throwIfAborted()
    if(limits.deadlineMs!==undefined&&Date.now()>=limits.deadlineMs){timeLimited=true;break}
    tested++
    try{
      const after=await evaluate(options.map(o=>o.change))
      signal.throwIfAborted()
      const reasons=violations(before,after,limits)
      if(reasons.length){for(const key of new Set(reasons))rejected[key]=(rejected[key]||0)+1;continue}
      plans.push({options,cost,after,gain:after[limits.objective]!-before[limits.objective]!})
    }catch{
      signal.throwIfAborted()
      rejected.calculation=(rejected.calculation||0)+1
    }
  }
  return {tested,timeLimited,eligible:combinations.length,limited:tested<combinations.length,rejected,
    plans:plans.sort((a,b)=>b.gain-a.gain||a.cost-b.cost)}
}

export type AffixRule={id:string;type:string;group:string;level:number;weights:[string,number][]}
export function planAffixes(tags:string[],level:number,existing:AffixRule[],desired:AffixRule[]){
  const groups=new Set<string>()
  const slots:Record<string,number>={prefix:0,suffix:0}
  const checks=[...existing,...desired].map((rule,i)=>{
    const kind=rule.type.toLowerCase()
    const match=rule.weights.find(([tag])=>tag==='default'||tags.includes(tag))
    const reasons:string[]=[]
    if(kind!=='prefix'&&kind!=='suffix')reasons.push('special_pool')
    else if(++slots[kind]>3)reasons.push('affix_capacity')
    if(!rule.group||groups.has(rule.group))reasons.push('group_conflict')
    groups.add(rule.group)
    if(!Number.isInteger(rule.level)||level<rule.level)reasons.push('item_level')
    if(!match||!(match[1]>0))reasons.push('base_weight')
    return {id:rule.id,existing:i<existing.length,kind,group:rule.group,requiredLevel:rule.level,weight:match?.[1],tag:match?.[0],reasons}
  })
  const feasible=checks.length>0&&checks.every(c=>!c.reasons.length)
  return {feasible,checks,slots,order:feasible?checks.filter(c=>!c.existing).sort((a,b)=>a.weight!-b.weight!).map(c=>c.id):[],
    scope:'Ordinary rare with three prefixes and three suffixes only. Verify existing mods, rarity and special restrictions. Order is a targeting heuristic, not guaranteed crafting or a probability.'}
}
