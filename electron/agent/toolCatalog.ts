import type { ModelTool } from './modelProvider.js'
import { loadBuiltinSkillGuide } from './agentSkillGuide.js'

const domains:Record<string,string[]>={
  game_knowledge:['skill_game_knowledge','lookup_game_knowledge','search_poe2db'],
  explain_build:['skill_explain_build','get_build_summary','compare_affix_investment'],
  check_build:['skill_check_build','inspect_build_health','compare_combat_scenarios'],
  compare_equipment:['skill_compare_equipment','search_equipment_library','inspect_equipped_item','evaluate_equipment_removal'],
  damage:['measure_contributions','resolve_damage_basis','get_damage_structure','get_skill_breakdown'],
  supports:['list_build_gems','compare_supports','optimize_build'],
  passives:['plan_growth','plan_passives','plan_refunds','evaluate_passive_path','find_build_passive'],
  market:['search_official_offers','search_market','fetch_listings','simulate_equipment','compare_results','prepare_trade_query','optimize_loadout','probe_modifier'],
  optimization:['preview_plan_revision','compare_plan_revisions','optimize_build','simulate_build_plan','export_build_code'],
  presentation:['capture_equipment','capture_passive_tree','annotate_asset','compose_build_story','revise_story_section','compose_build_deck','revise_build_slide'],
  craft:['plan_craft'],
  knowledge_checks:['check_mechanism_sources','search_entities','get_entity','get_related_entities','lookup_game_knowledge']
}
const hints:Record<string,string>={
  groupId:'Active socket group ID from this snapshot. Never infer from display order.',
  parentHandle:'Verified revision from this turn, default base.',basisHandle:'Use a basis from the same parent and mode.',
  targets:'Ordered target node IDs, including any required destination.',locked:'IDs that must remain allocated.',
  exclude:'Node IDs to avoid.',refunds:'Allocated node IDs to refund.',minimum:'Absolute floors, resistances in percent, not deltas.',
  objective:'Metric to maximize.',objectives:'Independent objectives, mutually exclusive with objective.',
  levels:'Levels gained, not final level.',targetLevel:'Absolute level, at most 100.',slotName:'Exact equipped slot name.',
  revisionHandles:'One to three verified revision handles.',maxPrice:'Inclusive player price ceiling in specified currency.'
}
function describe(schema:Record<string,unknown>,key=''):Record<string,unknown>{
  const out={...schema}
  if(!out.description&&hints[key])out.description=hints[key]
  if(out.properties)out.properties=Object.fromEntries(Object.entries(out.properties as Record<string,Record<string,unknown>>).map(([k,v])=>[k,describe(v,k)]))
  if(out.items)out.items=describe(out.items as Record<string,unknown>)
  return out
}
export function capabilityCatalog(input:ModelTool[], instructions:Map<string,string>){
  const guide=loadBuiltinSkillGuide()
  const available=new Set(input.map(t=>t.function.name))
  const topics=Object.keys(domains).filter(k=>guide.has('skill_'+k)&&domains[k].some(n=>available.has(n)))
  const deferred=new Set(['presentation','craft','optimization'].flatMap(k=>domains[k]))
  const visible=new Set([...available].filter(n=>!deferred.has(n)))
  const tools=input.map(t=>({...t,function:{...t.function,parameters:describe(t.function.parameters)}}))
  const activate:ModelTool={type:'function',function:{name:'activate_skills',
    description:'Enable one or more domains for the NEXT response. all restores every available definition. Use only listed names.',
    parameters:{type:'object',properties:{domains:{type:'array',items:{enum:[...topics,'all']},uniqueItems:true,minItems:1,maxItems:topics.length+1}},required:['domains'],additionalProperties:false}}}
  instructions.set('catalog','Available domains v2. Use activate_skills for any hidden tool before calling it. Never guess hidden arguments.\n'+topics.map(k=>
    k+' ['+domains[k].filter(n=>available.has(n)).join(', ')+'] '+guide.get('skill_'+k)!.description).join('\n'))
  function load(k:string){
    const entry=guide.get('skill_'+k)
    if(entry)instructions.set('skill_'+k,entry.instructions)
  }
  return {
    list:()=>[activate,...tools.filter(t=>visible.has(t.function.name))],
    observe(name:string){for(const k of topics)if(domains[k].includes(name))load(k)},
    activate(raw:string){
      try{
        const a=JSON.parse(raw)
        if(Object.keys(a).length===1&&Array.isArray(a.domains)&&a.domains.length&&new Set(a.domains).size===a.domains.length&&
          a.domains.every((k:unknown)=>typeof k==='string'&&(topics.includes(k)||k==='all'))){
          const all=a.domains.includes('all')
          const loaded=topics.filter(k=>all||a.domains.includes(k))
          for(const k of loaded){load(k);for(const n of domains[k])if(available.has(n))visible.add(n)}
          if(all)for(const n of available)visible.add(n)
          return {loaded,available:[...visible]}
        }
      }catch{/* Return the permitted directory only. */}
      return {error:'invalid_domains',available:topics}
    }
  }
}

// Validate the same subset of JSON Schema that the catalog publishes. Business
// checks (ownership, version, price and socket legality) remain with the tools.
type Field = {
  description?:string; type?:string; enum?:unknown[]; required?:string[]; properties?:Record<string,Field>; additionalProperties?:boolean
  minItems?:number;maxItems?:number;uniqueItems?:boolean;items?:Field
  minimum?:number;maximum?:number;minLength?:number;maxLength?:number
}
export function invalidField(s:Field,v:unknown,path='input',feedback?:{available?:unknown[];hint?:string}):string|undefined{
  if(s.enum&&!s.enum.includes(v)){
    if(feedback){
      feedback.available=s.enum
      if(s.description)feedback.hint=s.description
    }
    return path
  }
  if(s.type==='object'){
    if(!v||typeof v!=='object'||Array.isArray(v))return path
    for(const key of s.required??[])if(!Object.prototype.hasOwnProperty.call(v,key))return path+'.'+key
    for(const [k,value] of Object.entries(v)){
      if(!s.properties||!Object.prototype.hasOwnProperty.call(s.properties,k)){
        if(s.additionalProperties===false)return path+'.'+k.slice(0,64)
        continue
      }
      const issue=invalidField(s.properties[k],value,path+'.'+k,feedback)
      if(issue)return issue
    }
  }else if(s.type==='array'){
    if(!Array.isArray(v)||v.length<(s.minItems??0)||v.length>(s.maxItems??Infinity)||
       (s.uniqueItems&&new Set(v.map(x=>JSON.stringify(x))).size!==v.length))return path
    if(s.items)for(const [i,item] of v.entries()){
      const issue=invalidField(s.items,item,path+'['+i+']',feedback)
      if(issue)return issue
    }
  }else if(s.type==='integer'||s.type==='number'){
    if(typeof v!=='number'||!Number.isFinite(v)||(s.type==='integer'&&!Number.isSafeInteger(v))||
      v<(s.minimum??-Infinity)||v>(s.maximum??Infinity))return path
  }else if(s.type==='string'){
    if(typeof v!=='string'||v.length<(s.minLength??0)||v.length>(s.maxLength??Infinity))return path
  }else if(s.type==='boolean'&&typeof v!=='boolean')return path
}
