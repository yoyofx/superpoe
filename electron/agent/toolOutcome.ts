// Preserve the native domain payload for cards and internal tool composition.
// Only model-facing and MCP messages get the extra receipt.
export type OutcomeStatus='success'|'empty'|'partial'|'rejected'|'blocked'|'error'
type Recovery='continue'|'change_query'|'inspect_evidence'|'correct_input'|'alternative'|'stop'|'wait'
export interface ToolOutcome {
  status:OutcomeStatus
  code:string
  next:Recovery
  retryAfterSeconds?:number
}
const outcome=(status:OutcomeStatus,code:string,next:Recovery):ToolOutcome=>({status,code,next})
const partial=(code:string)=>outcome('partial',code,'inspect_evidence')
const blocked=new Set(['missing_capability','online_disabled','trade_login_required','search_limit','tool_budget_exceeded',
  'guide_limit','plan_limit','time_limit','repeated_failed_call','rate_limited','outside_budget',
  'damage_basis_missing','select_damage_basis','damage_basis_unavailable','needs_choice','missing_damage','missing_baseline','no_full_dps_groups',
  'no_full_dps_contributors','source_unavailable','unsupported_tool','tool_not_offered','realm_changed','league_changed'])
const queries=new Set(['skill_game_knowledge','search_entities','get_related_entities','lookup_game_knowledge','search_poe2db',
  'search_equipment_library','lookup_trade_modifiers','find_build_passive','list_build_gems'])
const emptyArray=(v:unknown)=>Array.isArray(v)&&!v.length
export function toolOutcome(name:string,value:unknown):ToolOutcome{
  if(value==null)return outcome('error','missing_result','alternative')
  const r=value as Record<string,unknown>
  const error=r.error || (r.status==='equipment-error'?r.reason||'equipment_error':undefined)
  const code=typeof error==='string'&&/^[a-z0-9_-]{1,64}$/i.test(error)?error:'tool_error'
  const retry:Recovery=r.remaining===0?'stop':'change_query'
  if(error==='empty_search'||(!error&&(r.state==='empty_search'||(name==='search_official_offers'&&r.total===0&&!r.assessed))))
    return outcome('empty','no_matching_listings',retry)
  if(error==='no_usable_listings'||error==='ungrounded_constraints'&&Array.isArray(r.items)&&r.items.length)
    return partial(String(error))
  if(error||r.success===false||r.ok===false){
    if(code==='rate_limited'){
      const delay=r.retryAfterSeconds
      return {...outcome('blocked',code,'wait'),...(typeof delay==='number'&&Number.isFinite(delay)&&delay>0?{retryAfterSeconds:delay}:{})}
    }
    if(blocked.has(code))return outcome('blocked',code,['search_limit','tool_budget_exceeded','time_limit','online_disabled'].includes(code)?'stop':'alternative')
    return outcome('error',code,code==='basis_mismatch'||/^(invalid_|unknown_|missing_|ungrounded_|duplicate_|constraints_changed)/.test(code)?'correct_input':'alternative')
  }
  if(r.status==='error'||r.status==='failed')return outcome('error','tool_failed','alternative')
  if(r.status==='needs_choice'||r.status==='missing_damage')return outcome('blocked',r.status,'alternative')
  if(r.partial===true||r.status==='partial'||r.state==='incomplete'||r.measurementOnly||r.timeLimited)
    return partial(r.timeLimited?'time_limit':'incomplete_evidence')
  if(r.state==='not_verified'||r.state==='not_tested'||r.state==='no_new_eligible_sample')return partial(r.state)
  if(r.state==='sample_rejected'&&Number((r.rejected as Record<string,number>)?.calculation)>0)return partial('calculation_failed')
  if(r.state==='sample_rejected')return outcome('rejected','sample_rejected',retry)
  if(r.state==='no_verified_upgrade_in_sample'){
    const failed=(r.rejected as {calculation?:number})?.calculation
    return failed?partial('calculation_failed'):outcome('rejected','no_verified_upgrade_in_sample',retry)
  }
  if(r.state==='untried'||r.discoveryOnly)return outcome('success','untried_listings','inspect_evidence')
  if(name==='read_guide'&&Array.isArray(r.unavailable)&&r.unavailable.length)return partial('guide_unavailable')
  if(name==='skill_game_knowledge' && emptyArray((r.catalog as {results?:unknown})?.results))return outcome('empty','no_matches','change_query')
  if(queries.has(name)){
    if([r.article,r.catalog].some(x=>x&&typeof x==='object'&&'error' in x&&x.error))return partial('source_unavailable')
    if([value,r.items,r.results,r.matches,r.hits,r.groups].some(emptyArray))return outcome('empty','no_matches','change_query')
  }
  if(name==='compare_plan_revisions'&&Array.isArray(r.result)&&r.result.length){
    if(r.result.some(row=>row.checks?.some((c:{status:string})=>c.status==='unknown')))return partial('missing_measurement')
    if(r.result.every(row=>row.verified===false))return outcome('rejected','constraints_not_met','change_query')
  }
  if(name==='check_mechanism_sources'&&['mixed','mismatch'].includes(String(r.versionStatus)))return partial('version_mismatch')
  if(r.status==='empty')return outcome('empty','no_matches',retry)
  if(r.status==='rejected')return outcome('rejected','constraints_not_met',retry)
  if(r.status==='blocked')return outcome('blocked','prerequisite_missing','alternative')
  if(emptyArray(r.plans)){
    if(r.limited||!r.tested)return partial('no_verified_plan')
    return outcome('rejected','no_qualifying_plan','change_query')
  }
  return outcome('success','ok','continue')
}

export function modelToolText(name:string,value:unknown,ui?:import('../../src/agent/core/uiBlocks.js').UiCatalog){
  const body=value&&typeof value==='object'&&!Array.isArray(value)?value:{data:value}
  return JSON.stringify({...body,_outcome:toolOutcome(name,value),...(ui&&Object.keys(ui).length?{_ui:ui}:{})})
}

export async function safeToolCall(run:()=>unknown,signal:AbortSignal){
  signal.throwIfAborted()
  try{
    const value=await run()
    signal.throwIfAborted()
    return value
  }catch{
    signal.throwIfAborted()
    // Raw errors may contain a request URL, credentials or local paths.
    return {error:'tool_exception',hint:'No verified result. Try another available operation or explain the missing evidence.'}
  }
}

// Project domain-specific evidence here, before the controller sees it.
// Both item removal and modifier probes use 'removed', but only the former
// has an equipment result. A measured zero delta is a valid observation.
export function toolObservations(tool:string,result:unknown){
  if(!result||typeof result!=='object')return []
  const output=result as Record<string,unknown>
  const rows=Array.isArray(output.rows)?output.rows:Array.isArray(output.routes)?output.routes:[output]
  return rows.flatMap(row=>{
    const object=row?.removed??row?.objective
    if(typeof object!=='string'||(!row.removed&&!row.plan&&!row.error))return []
    const missing=Array.isArray(row.missing)?row.missing.filter((k:unknown)=>typeof k==='string'):[]
    const measured=!row.removed||row.result?.status==='equipment'||Number.isFinite(row.metric?.delta)
    return [{tool,object,missing,ok:!missing.length&&!row.error&&measured}]
  })
}
