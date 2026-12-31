import {it,expect} from 'vitest'
import {toolOutcome,safeToolCall,modelToolText} from '../../electron/agent/toolOutcome'
import {taskController} from '../../electron/agent/taskController'

it.each([
  ['search_market',{state:'empty_search',total:0},'empty','change_query'],
  ['search_market',{state:'empty_search',total:0,remaining:0},'empty','stop'],
  ['search_market',{error:'trade_login_required',total:0},'blocked','alternative'],
  ['search_market',{state:'untried'},'success','inspect_evidence'],
  ['search_market',{state:'no_new_eligible_sample',total:25},'partial','inspect_evidence'],
  ['simulate_equipment',{state:'sample_rejected'},'rejected','change_query'],
  ['simulate_equipment',{state:'sample_rejected',rejected:{calculation:1}},'partial','inspect_evidence'],
  ['optimize_loadout',{error:'no_usable_listings'},'partial','inspect_evidence'],
  ['optimize_loadout',{state:'no_verified_upgrade_in_sample',rejected:{calculation:2}},'partial','inspect_evidence'],
  ['optimize_loadout',{state:'no_verified_upgrade_in_sample',rejected:{Life:2}},'rejected','change_query'],
  ['plan_passives',{partial:true},'partial','inspect_evidence'],
  ['compare_supports',{status:'partial'},'partial','inspect_evidence'],
  ['search_entities',{items:[]},'empty','change_query'],
  ['compare_plan_revisions',{result:[{verified:false,checks:[{status:'unknown'}]}]},'partial','inspect_evidence'],
  ['compare_plan_revisions',{result:[{verified:false,checks:[{status:'fail'}]}]},'rejected','change_query'],
  ['check_mechanism_sources',{versionStatus:'mixed'},'partial','inspect_evidence'],
  ['get_build_summary',{Life:0},'success','continue'],
  ['any',{error:'invalid_arguments'},'error','correct_input'],
  ['any',{error:'rate_limited'},'blocked','wait'],
] as const)('classifies %s %j', (name,result,status,next)=>{
  expect(JSON.parse(modelToolText(name,result))).toMatchObject({...result,_outcome:{status,next}})
})
it('does not invent a retry delay, leak exceptions or swallow cancellation',async()=>{
  expect(toolOutcome('market',{error:'rate_limited'})).not.toHaveProperty('retryAfterSeconds')
  expect(toolOutcome('market',{error:'rate_limited',retryAfterSeconds:7}).retryAfterSeconds).toBe(7)
  const c=new AbortController()
  const reply=await safeToolCall(()=>{throw Error('sensitive details')},c.signal)
  expect(JSON.stringify(reply)).not.toContain('sensitive')
  await expect(safeToolCall(()=>{c.abort()},c.signal)).rejects.toThrow()
})
it('records a completed query without marking the trial complete',()=>{
  const t=taskController('',new AbortController().signal)
  t.update({checks:['search_market','simulate_equipment']},['search_market','simulate_equipment'])
  t.record('search_market','{}',{state:'empty_search'})
  expect(t.trace().pending).toEqual(['simulate_equipment'])
  expect(t.failed('search_market','{}')).toBe(false)
})

it('records modifier measurements separately from equipment removals',()=>{
  const t=taskController('',new AbortController().signal)
  for(const delta of [0,-34,null]) t.record('probe_modifier','{}',{removed:'stat',metric:{delta}})
  expect(t.trace().observations?.map(row=>row.ok)).toEqual([true,true,false])
})

it('keeps bounded tool previews out of model directives and excludes private payload fields',()=>{
  const c=taskController('',new AbortController().signal)
  c.record('search_entities',JSON.stringify({query:'Spark',apiKey:'private',raw:'private'}),{error:'invalid_input',items:[{name:'Spark',url:'private',title:'https://private'}]})
  const row=c.trace().attempts[0]
  expect(row.input).toContain('Spark')
  expect(row.output).toContain('Spark')
  expect(JSON.stringify(row)).not.toContain('private')
  expect(c.directive()).toContain('search_entities')
  expect(c.directive()).not.toContain('Spark')
})
