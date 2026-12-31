import { expect, it } from 'vitest'
import { capabilityCatalog,invalidField } from '../../electron/agent/toolCatalog'
import { loadBuiltinSkillGuide } from '../../electron/agent/agentSkillGuide'
import { taskController } from '../../electron/agent/taskController'

it('keeps permissions and the previous request unchanged when expanding domains',()=>{
  const guide=new Map<string,string>()
  expect(loadBuiltinSkillGuide().size).toBe(12)
  const catalog=capabilityCatalog(['plan_growth','compose_build_story','optimize_build'].map(name=>({
    type:'function',function:{name,description:name,parameters:{type:'object'}}
  })),guide)
  const first=catalog.list()
  expect(guide.get('catalog')).toContain('plan_growth with levels')
  expect(catalog.activate('{"domains":["market"]}')).toHaveProperty('error')
  expect(catalog.activate('{"domains":["presentation","optimization"]}')).toHaveProperty('loaded')
  expect(first.map(t=>t.function.name)).toEqual(['activate_skills','plan_growth'])
  expect(catalog.list().map(t=>t.function.name)).toContain('compose_build_story')
  expect(catalog.list().map(t=>t.function.name)).not.toContain('search_market')
  expect(guide.get('skill_presentation')).toContain('Capture evidence')
})

it('keeps partial measurements visible and detects reordered retries',()=>{
  const c=taskController('keep both',new AbortController().signal)
  c.update({requirements:['keep both']},[])
  c.record('evaluate_equipment_removal','{"x":1,"y":2}',{status:'partial',rows:[
    {removed:'Ring 1',result:{status:'equipment'},missing:[]},
    {removed:'Ring 2',result:{status:'equipment'},missing:['SkillDPS']}]})
  expect(c.trace().observations?.map(r=>r.ok)).toEqual([true,false])
  expect(c.trace().goals).toEqual([{version:1,requirements:['keep both']}])
  expect(c.failed('evaluate_equipment_removal','{"y":2, "x":1}')).toBe(true)
})

it('identifies nested invalid inputs before running expensive trials',()=>{
  const schema={type:'array',items:{type:'object',properties:{index:{type:'integer',minimum:1}},required:['index']}}
  expect(invalidField(schema,[{index:1}])).toBeUndefined()
  expect(invalidField(schema,[{index:1},{index:0}])).toBe('input[1].index')
  expect(invalidField(schema,[{}])).toBe('input[0].index')
})

it('keeps verified constraints when one objective was paraphrased',()=>{
  const c=taskController('5 points, which one?',new AbortController().signal)
  expect(c.update({requirements:['5 points','choose']},[])).toMatchObject({requirements:['5 points'],unmatched:[1]})
  expect(c.update({requirements:['10 points']},[])).toHaveProperty('error','invalid_goal')
  expect(c.trace().goals).toEqual([{version:1,requirements:['5 points']}])
})

it('loads mechanics only for the observed or explicitly activated domains',()=>{
  const guide=new Map<string,string>()
  const catalog=capabilityCatalog(['inspect_build_health','get_damage_structure','compare_supports','plan_passives'].map(name=>({
    type:'function',function:{name,description:name,parameters:{type:'object'}}
  })),guide)
  expect(guide.get('catalog')).not.toContain('Mechanics check.')
  expect(guide.has('skill_check_build')).toBe(false)
  catalog.observe('inspect_build_health')
  expect(guide.get('skill_check_build')).toContain('landed, unblocked hit')
  expect(guide.get('skill_check_build')).toContain('recover between hits')
  expect(guide.has('skill_damage')).toBe(false)
  catalog.activate('{"domains":["damage","supports","passives"]}')
  expect(guide.get('skill_damage')).toContain('effective hits')
  expect(guide.get('skill_supports')).toContain('cost per second')
  expect(guide.get('skill_passives')).toContain('shared travel')
})
