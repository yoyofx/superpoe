import {toolOutcome,toolObservations} from './toolOutcome.js'
import type { ModelProvider } from './modelProvider.js'
import type { TaskTrace } from '../../src/types/agent.js'

// Only bounded public fields are eligible for UI history. Never serialize a whole payload.
const fields=new Set(['query','kind','ref','fields','source','topic','limit','direction','metric','metrics','groupId','slot','slotName','mode','budget','currency','maxPrice','target','objective','points','level','checks','domain','domains','name','title','english','entityId','value','before','after','delta','total','count','assessed','matched','status','state','code','error','reason','required','field','type','tier','skill','naturalMaxLevel','summary','description'])
const lists=new Set(['items','results','plans','groups','matches','candidates','rows','slots','blocks','steps'])
function preview(value:unknown,limit:number){
  const clean=(v:unknown,depth:number):unknown=>{
    if(depth>4||v==null)return
    if(typeof v==='boolean'||typeof v==='number')return v
    if(typeof v==='string'){
      if(/https?:|bearer\s|api[_-]?key|token[=:]|password|sk-[\w-]{10}|[<>\\]|[A-Za-z0-9_-]{60}/i.test(v))return
      return v.slice(0,100)+(v.length>100?'…':'')
    }
    if(Array.isArray(v))return v.slice(0,4).map(x=>clean(x,depth+1)).filter(x=>x!==undefined)
    if(typeof v!=='object')return
    const out:Record<string,unknown>={}
    for(const [key,val] of Object.entries(v)){
      if(lists.has(key)&&Array.isArray(val)){
        out[key+'.length']=val.length
        if(val.length)out[key]=clean(val.slice(0,2),depth+1)
      }else if(fields.has(key)||key==='values'||depth>0&&/^(?:Life|EnergyShield|TotalEHP|FullDPS|TotalDPS|Armour|Evasion|FireResist|ColdResist|LightningResist|ChaosResist)$/.test(key)){
        const child=clean(val,depth+1)
        if(child!==undefined)out[key]=child
      }
      if(Object.keys(out).length>=10)break
    }
    if(Object.keys(out).length)return out
  }
  if(!value||typeof value!=='object')return
  const summary=JSON.stringify(clean(value,0),null,2)
  return summary&&summary.length>limit?summary.slice(0,limit)+'…':summary
}
export function callInput(args:string){
  try{return preview(JSON.parse(args),400)}catch{return undefined}
}

// Model plans are suggestions. They cannot register tools, approve a search,
// bypass argument validation, or execute anything outside the ordinary loop.
export function taskController(question: string, signal: AbortSignal) {
  const plan: string[] = []
  const attempts: TaskTrace['attempts'] = []
  const failures = new Set<string>()
  const observations:NonNullable<TaskTrace['observations']>=[]
  const goals:NonNullable<TaskTrace['goals']>=[]
  const signature=(tool:string,raw:string)=>{
    try{
      return tool+'\n'+JSON.stringify(JSON.parse(raw),(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
        Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v)
    }catch{return tool+'\n'+raw}
  }
  let revised = false
  let checked = false
  const done = (name: string) => attempts.some((a) => a.tool === name && a.ok)
  const pending = () => plan.filter((name) => !done(name))
  function update(input:Record<string,unknown>,allowed:string[]){
    const {checks=[],requirements:quotes=[]}=input
    if(!Array.isArray(checks)||(!checks.length&&(!Array.isArray(quotes)||!quotes.length))||checks.length>8||
      checks.some(n=>typeof n!=='string'||!allowed.includes(n)||n==='update_goal')||
      !Array.isArray(quotes)||quotes.length>8||
      quotes.some(v=>typeof v!=='string'||!v.trim()||v.length>140))
      return {error:'invalid_goal',hint:'Use available tool names and short exact quotes from this turn.'}
    const requirements=quotes.filter(v=>question.includes(v))
    const unmatched=quotes.flatMap((v,i)=>question.includes(v)?[]:[i])
    if(!requirements.length&&unmatched.length)return {error:'invalid_goal',unmatched,hint:'Use the exact original words at the listed zero-based indices. Keep the entire question in force.'}
    goals.push({version:goals.length+1,requirements:[...requirements]})
    checked=false
    revised ||= plan.length>0
    plan.splice(0,plan.length,...new Set<string>(checks))
    return {checks:plan.slice(),pending:pending(),requirements,...(unmatched.length?{
      unmatched,hint:'Only exact quotes were saved. Unmatched zero-based indices are not evidence. Keep the full original request in force.'
    }:{})}
  }
  async function propose(provider: ModelProvider, names: string[], budget: number) {
    if (!names.length || budget < 2) return
    try {
      const result = await provider.complete(
        {
          messages: [
            {
              role: 'system',
              content:
                'Plan this multi-step request. Return only a JSON array of up to ' +
                Math.min(budget, 5) +
                ' necessary tool names in dependency order. Use only available tools. No tool for actions not requested. Return [] when evidence suffices.',
            },
            {
              role: 'user',
              content: JSON.stringify({
                question,
                available: names,
                completed: attempts.filter((a) => a.ok).map((a) => a.tool),
              }),
            },
          ],
        },
        AbortSignal.any([signal, AbortSignal.timeout(6500)]),
      )
      const steps = JSON.parse(result.content || '[]')
      if (Array.isArray(steps))
        for (const name of steps) {
          if (names.includes(name) && !done(name) && !plan.includes(name)) plan.push(name)
          if (plan.length >= Math.min(budget, 5)) break
        }
    } catch {
      signal.throwIfAborted()
    }
  }
  function record(tool: string, args: string, result: unknown) {
    observations.push(...toolObservations(tool,result))
    const receipt=toolOutcome(tool,result)
    const failed=['blocked','error','partial'].includes(receipt.status)
    attempts.push({tool,input:callInput(args),output:preview(result,720),ok:!failed,outcome:receipt.status,code:receipt.code,...(failed?{error:receipt.code}:{})})
    if (!failed&&tool!=='update_goal') failures.clear()
    if (failed) failures.add(signature(tool,args))
    return result
  }
  function directive() {
    if (!plan.length && !failures.size) return ''
    return JSON.stringify({taskState:{planned:plan,pending:pending(),goals,observations,attempts:attempts.map(({input,output,...status})=>status)}})
  }
  function verify() {
    if (checked || !pending().length) return false
    checked = true
    revised = true
    return true
  }
  function trace(): TaskTrace {
    return { ...(goals.length?{goals}:{}),...(observations.length?{observations}:{}),plan: [...plan], attempts: [...attempts], pending: pending(), revised: revised || !!failures.size }
  }
  return {
    update,
    propose,
    record,
    directive,
    verify,
    trace,
    failed: (tool: string, args: string) => failures.has(signature(tool,args)),
  }
}
