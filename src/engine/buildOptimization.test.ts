import { describe,it,expect,vi } from 'vitest'
import {resolve} from 'node:path'
import {createCraftPlanner} from '../../electron/craftPlanner'
import {optimizeCombinations,planAffixes,violations} from './buildOptimization'
import {taskController} from '../../electron/agent/taskController'
import {linkedVariants} from '../agent/core/optimizeBuild'
const signal=new AbortController().signal
const limits={objective:'SkillDPS',budget:20,maxTrials:8,minimum:{FireResist:75},preserve:['Life']}
const before={SkillDPS:100,FireResist:75,Life:500}
const choice=(key:string,cost:number)=>({key,cost,change:key})
describe('combined plans',()=>{
  it('rejects a combined loadout that breaks the resource limit despite individually legal items',async()=>{
    const checks={...limits,minimum:{SpiritUnreserved:0}}
    const read=async(items:string[])=>({...before,SkillDPS:130,SpiritUnreserved:15-items.length*10})
    for(const item of ['a','b'])expect(violations(before,await read([item]),checks)).toEqual([])
    const results=await optimizeCombinations([[choice('a',5)],[choice('b',5)]],before,checks,read,signal)
    expect(results.plans).toHaveLength(0)
    expect(results.rejected.SpiritUnreserved).toBe(1)
  })
  it('validates a whole combination, excludes reused IDs and enforces the total budget',async()=>{
    const evaluate=vi.fn(async (keys:string[])=>({...before,SkillDPS:keys.includes('b')?118:101}))
    const r=await optimizeCombinations([[choice('a',12)],[choice('a',1),choice('b',8),choice('c',9)]],before,limits,evaluate,signal)
    expect(evaluate.mock.calls).toEqual([[['a','b']]])
    expect(r.plans[0]).toMatchObject({cost:20,gain:18})
  })
  it('reports the limited search and rejects missing facts',async()=>{
    expect(violations(before,{SkillDPS:null,FireResist:73},limits)).toEqual(['missing_objective','Life','FireResist'])
    const r=await optimizeCombinations([[choice('a',1),choice('b',1)]],before,{...limits,maxTrials:1},async()=>({...before,Life:480}),signal)
    expect(r).toMatchObject({tested:1,eligible:2,limited:true,plans:[],rejected:{Life:1}})
  })
  it('keeps verified combinations when time runs short',async()=>{
    const options={...limits,deadlineMs:Date.now()+60000}
    const r=await optimizeCombinations([[choice('a',1),choice('b',2)]],before,options,async()=>{
      options.deadlineMs=0
      return {...before,SkillDPS:105}
    },signal)
    expect(r).toMatchObject({timeLimited:true,limited:true,tested:1,eligible:2,plans:[{gain:5}]})
  })
  it('stops immediately when a calculation is cancelled',async()=>{
    const job=new AbortController()
    await expect(optimizeCombinations([[choice('a',5)]],before,limits,async()=>{job.abort();return before},job.signal)).rejects.toThrow()
  })
  it('enumerates only supports and does not duplicate the active skill',()=>{
    const xml='<PathOfBuilding2><Skills activeSkillSet="1"><SkillSet id="1"><Skill><Gem skillId="ArcPlayer"/><Gem skillId="SupportA"/><Gem enabled="false" skillId="SupportB"/></Skill></SkillSet></Skills></PathOfBuilding2>'
    const rows=linkedVariants(xml,'xml:1:1')
    expect(rows[0]).toMatchObject([{index:2,enabled:false},{index:3,enabled:true}])
    expect(rows[1]).toMatchObject([{index:2,enabled:false}])
  })
})
describe('craft restrictions',()=>{
  it('checks actual bundled tags, mod groups and item level',async()=>{
    const plan=createCraftPlanner(resolve('public/pob-lua/Data'))
    expect(await plan('Iron Ring',80,[],['ModItem:Strength1'])).toMatchObject({feasible:true})
    expect(await plan('Iron Ring',1,['Strength1'],['Strength2'])).toMatchObject({feasible:false,checks:[{}, {reasons:['group_conflict','item_level']}]})
    expect(await plan('unknown base',80,[],['Strength1'])).toMatchObject({error:'unknown_base'})
    expect(await plan('Shrine Sceptre',86,[],['ModItemExclusive:UniqueDamageGainedAsFire1'])).toMatchObject({
      feasible:false,checks:[{group:'DamageGainedAsFire',reasons:['exclusive_pool']}],
    })
  })
  it('never skips an explicit zero tag and rejects a fourth suffix',()=>{
    const rules=['a','b','c','d'].map(id=>({id,group:id,type:'Suffix',level:1,weights:[['wand',0],['default',100]] as [string,number][]}))
    const r=planAffixes(['wand'],80,[],rules)
    expect(r.checks[3].reasons).toEqual(['affix_capacity','base_weight'])
    expect(r.order).toEqual([])
  })
})
it('tracks only available tools and literal current requirements',()=>{
  const state=taskController('500D 法杖',signal)
  expect(state.update({checks:['search_market'],requirements:['保留精魂']},['search_market'])).toHaveProperty('error')
  expect(state.update({checks:['unavailable'],requirements:[]},[])).toHaveProperty('error')
  state.update({checks:['search_market'],requirements:['500D']},['search_market'])
  expect(state.trace().pending).toEqual(['search_market'])
  state.record('search_market','{}',{error:'rate_limited'})
  expect(state.verify()).toBe(true)
  state.record('search_market','{}',{total:0})
  expect(state.trace().pending).toEqual([])
})
