import { resumeShopping, isShopping, requestedBasis, refundArgs, refineShopping, damageLimit, hasExceededLoss, refineRoute, passiveArgs, growthArgs, shoppingArgs } from '../agent/core/conversation'
it('restores only contiguous same-build shopping turns even before the first quote',()=>{
  const build={contextId:'test',revision:0,weaponSet:1 as const,name:'test'}
  const history=['那有没有500d 以内的项链推荐','是输出','再试','再试下，现在网络好了'].map(question=>({
    id:question,build,question,result:{status:'answered' as const,text:'',metrics:[],sources:[]}
  }))
  const query=resumeShopping(history,build,'再试')
  expect(query).toContain('输出优先')
  expect(shoppingArgs(query)).toMatchObject({slotName:'Amulet',maxPrice:500,currency:'divine'})
  expect(shoppingArgs(refineShopping(query,'改成2.5 D'))?.maxPrice).toBe(2.5)
  expect(isShopping('500DPS 怎么提高')).toBe(false)
  expect(isShopping('不联网，500d 项链')).toBe(false)
  expect(resumeShopping(history,{...build,weaponSet:2},'再试')).toBe('再试')
  expect(resumeShopping(history,{...build,revision:1},'再试')).toBe('再试')
  expect(resumeShopping([...history,{...history[0],question:'天赋怎么加'}],build,'再试')).toBe('再试')
})
it('preserves constraints only for explicit refinements',()=>{
  const q='预算 100 神圣，哪双鞋可以加混沌抗性，又不掉伤害？'
  expect(refineShopping(q,'只有 50 神圣')).toBe(q.replace('100','50'))
  expect(refineShopping(q,'那改成电抗呢')).toBe(q.replace('混沌抗性','电抗'))
  expect(refineShopping(q,'换成手套')).toContain('手套可以加混沌抗性')
  for(const s of ['不要搜了','剩 3 点怎么加','3 神圣够吗','改成手套，不要联网']) expect(refineShopping(q,s)).toBe(s)
})
import { growthCopies, growthSteps, refundPreview } from '../agent/core/growth'
import { planRefunds } from '../agent/core/refundPlanner'
import { calculateSlotChange } from '../agent/core/tools/tryOnEquipment'
import { parseAgentQuestion } from '../../electron/agent/agentService'
import { shopPlans } from '../agent/core/optimizer'
import type { EquipmentLibraryEntry } from '../types/market'
import { expect, it, vi } from 'vitest'
import { compareMetrics, createLab, readTree, revise, route, skillChoices, suggestPaths } from '../agent/core/lab'
import { applyTrialSteps } from '../agent/core/trialSteps'
import { projectTools } from '../../electron/agent/projectTools'
import { taskController } from '../../electron/agent/taskController'
import { createAgentToolRegistry } from '../agent/core/toolRegistry'
import type { TreeData } from '../types/tree'
import type { CalcResult } from '../types/calc'
import type { AgentProject } from '../types/agentProject'
import { parseSkillsXml } from './skills'
it('retains slot, cap, budget and loss constraints through the prototype dialogue',()=>{
  let question='预算 3 神圣，换鞋补满火抗，又不掉伤害'
  for(const [reply,price,loss] of [['只有 2 神圣',2,0],['可以掉 5% 伤害，尽量省钱',2,5],['提高到 3 神圣，不掉伤害',3,0],['按原条件重新搜索',3,0]] as const){
    question=refineShopping(question,reply)
    expect(shoppingArgs(question)).toMatchObject({slotName:'Boots',maxPrice:price,fire:true})
    expect(damageLimit(question)).toBe(loss)
  }
  expect(hasExceededLoss(100,95,5)).toBe(false)
  expect(hasExceededLoss(100,94.999,5)).toBe(true)
  expect(refineRoute('还剩 3 点天赋，怎么加？','换稳一点的路线')).toContain('3 点天赋重新规划，优先提高生存')
  expect(passiveArgs('临时预览三点天赋的收益，不要写回原构筑。')).toMatchObject({budget:3})
  expect(passiveArgs('三点天赋，不要加护盾')).toBeUndefined()
  expect(growthArgs('规划到 100 级，优先伤害，不要把额外奖励当作已有点数。','<Build level="98"/>','group:xml:1:7')).toEqual({targetLevel:100,budget:2,objective:'SkillDPS'})
  expect(growthArgs('规划到 100 级','<Build level="96"/>')).toMatchObject({budget:4,targetLevel:100})
})
const xml =
  '<PathOfBuilding2><Build/><Tree><Spec treeVersion="1_0" classId="1" nodes="1"/></Tree><Skills activeSkillSet="3"><SkillSet id="3"><Skill><Gem nameSpec="Spark"/><Gem nameSpec="Echo"/></Skill></SkillSet></Skills></PathOfBuilding2>'
const tree = {
  version: { version: '1_0' },
  constants: { classes: { '1': { startNodeId: '0', ascendancies: [] } } },
  nodes: Object.fromEntries(
    ['0', '1', '2', '3'].map((id, i) => [
      id,
      {
        id,
        name: id,
        x: i,
        y: 0,
        type: i ? 'Normal' : 'ClassStart',
        stats: ['Life'],
        in: i ? [String(i - 1)] : [],
        out: i < 3 ? [String(i + 1)] : [],
      },
    ]),
  ),
} as unknown as TreeData
const build = { xml, revision: 1, configOverrides: {}, weaponSet: 1 as const, name: 'private' }
const calc = async ({ xml }: { xml: string }) => ({
  success: true,
  data: { TotalEHP: 100 * readTree(xml).nodes.length } as unknown as CalcResult,
})
it('keeps an unresolved skill choice pending until an actual plan is returned',()=>{
  const controller=taskController('再升5级',new AbortController().signal)
  controller.update({checks:['plan_passives'],requirements:[]},['plan_passives'])
  controller.record('plan_passives','{}',{status:'needs_choice'})
  expect(controller.trace()).toMatchObject({pending:['plan_passives'],attempts:[{ok:false,error:'needs_choice'}]})
  controller.record('plan_passives','{"groupId":"a"}',{plans:[{handle:'revision-1'}]})
  expect(controller.trace().pending).toEqual([])
})
it('plans five levels using the PoB main group, then a measured alternative only if necessary',async()=>{
  const source=xml.replace('<Build/>','<Build level="95" mainSocketGroup="2"/>')
    .replace('</SkillSet>','<Skill><Gem nameSpec="Ice Nova"/></Skill></SkillSet>')
  const [other,main]=skillChoices(source,1)
  for(const mainDps of [50,0]){
    const project:AgentProject={plans:[],slides:[],assets:[]}
    const registry=createAgentToolRegistry(projectTools({...build,xml:source},async({xml,skillGroupId})=>{
      const dps=skillGroupId===main.id?mainDps:100
      return {success:true,data:{SkillDetails:{groupId:skillGroupId,totalDps:dps*readTree(xml).nodes.length}} as unknown as CalcResult}
    },async()=>tree,new AbortController().signal,project,()=>{}))
    expect(await registry.invoke('plan_growth','{"levels":5,"targetLevel":100}')).toMatchObject({error:'invalid_growth_budget'})
    expect(await registry.invoke('plan_growth','{"levels":6}')).toMatchObject({error:'invalid_growth_budget'})
    const result=await registry.invoke('plan_growth','{"levels":5}')
    expect(project.plans[0].levelOnly?.SkillDPS).toBe(mainDps||100)
    expect(project.plans[0].pointsUsed?.remaining).toBe(5-project.plans[0].path.length)
    const expected=mainDps?main.id:other.id
    expect(result).toMatchObject({from:95,autoBasis:{groupId:expected,source:mainDps?'pob_main':'trial'},plans:[{level:100}]})
    expect(project.plans[0].groupId).toBe(expected)
    expect(project.plans[0].path.length).toBeGreaterThan(0)
    expect(project.growth?.steps).toHaveLength(5)
  }
})
it('uses one measured group for separate damage and survival routes with a shared floor', async()=>{
  const project:AgentProject={plans:[],slides:[],assets:[]}
  const registry=createAgentToolRegistry(projectTools(build,async({xml,skillGroupId})=>{
    const count=readTree(xml).nodes.length
    return {success:true,data:{TotalEHP:100*count,SkillDetails:{groupId:skillGroupId,totalDps:50*count}} as unknown as CalcResult}
  },async()=>tree,new AbortController().signal,project,()=>{}))
  const basis=await registry.invoke('resolve_damage_basis','{"scope":"highest"}') as {basisHandle:string;groupId:string}
  expect(basis).toMatchObject({status:'trial',autoBasis:{attempted:1,ranking:[{dps:50}]}})
  const args={basisHandle:basis.basisHandle,budget:2,objectives:['SkillDPS','TotalEHP'],preserve:'SkillDPS'}
  const result=await registry.invoke('plan_passives',JSON.stringify(args))
  const trial={base:{SkillDPS:50,TotalEHP:100},plan:{groupId:basis.groupId,pointsUsed:{spent:2,remaining:0}}}
  expect(result).toMatchObject({status:'complete',routes:[{...trial,objective:'SkillDPS'},{...trial,objective:'TotalEHP'}]})
  const child={parentHandle:'revision-1',objective:'TotalEHP',budget:1,supports:false}
  expect(await registry.invoke('optimize_build',JSON.stringify(child))).toMatchObject({group:basis.groupId,minimum:{SkillDPS:50}})
  expect(await registry.invoke('optimize_build',JSON.stringify({...child,groupId:'other'}))).toMatchObject({error:'basis_mismatch'})
  expect(await registry.invoke('plan_passives',JSON.stringify({...args,basisHandle:'stale'}))).toMatchObject({error:'basis_mismatch'})
})
it('replays agent milestone handles and refuses unmet floors without partial plans', async () => {
  const snapshot = { ...build, xml: xml.replace('<Build/>', '<Build level="80"/>') }
  const project: AgentProject = { plans: [], slides: [], assets: [] }
  const registry = createAgentToolRegistry(
    projectTools(
      snapshot,
      calc,
      async () => tree,
      new AbortController().signal,
      project,
      () => {},
    ),
  )
  const plan = (args: object) =>
    registry.invoke(
      'plan_passives',
      JSON.stringify({ targets: ['3'], objective: 'TotalEHP', budget: 15, targetLevel: 95, ...args }),
    )
  expect(await plan({ minimum: { Life: 900 } })).toHaveProperty('error', 'unverified_milestone')
  expect(await plan({ allocation: 1 })).toHaveProperty('error', 'invalid_growth_budget')
  expect(project.plans).toHaveLength(0)
  expect(await plan({ minimum: { TotalEHP: 300 } })).toMatchObject({
    from: 80,
    plans: [{ level: 85 }, { level: 90 }, { level: 95 }],
  })
  expect(applyTrialSteps(snapshot, project.plans[2].steps!, tree, new Map()).xml).toContain('level="95"')
})
it('does not start a route from an isolated allocated node', () => {
  const isolated = readTree(xml)
  isolated.nodes = ['2']
  expect(() => route(isolated, tree, { budget: 1, targets: ['3'] })).toThrow(/未连通|不足/)
})
it('previews growth without borrowing quest points and cancels before creating branches', async () => {
  const settings = { targets: ['3'] }
  expect(growthSteps(xml, tree, settings, 80, 95).slice(0, 3)).toEqual([
    { level: 81, node: '2', remaining: 0 },
    { level: 82, node: '3', remaining: 0 },
    { level: 83, node: undefined, remaining: 1 },
  ])
  expect(() => growthSteps(xml, tree, settings, 80, 81)).toThrow(/不足/)
  const abort = new AbortController()
  const copies = await growthCopies(xml, tree, settings, 80, 95, abort.signal, async () => {})
  expect(copies.map((c) => c.label)).toEqual(['Lv.85 · 余 3 点', 'Lv.90 · 余 8 点', 'Lv.95 · 余 13 点'])
  expect(copies[2].xml).toContain('level="95"')
  expect(refundPreview(copies[2].xml, tree, { locked: ['2'] }, 3, true)).toEqual(['3'])
  expect(() => refundPreview(copies[2].xml, tree, { locked: ['3'] }, 3, true)).toThrow(/保留/)
  await expect(growthCopies(xml, tree, settings, 80, 95, abort.signal, async () => abort.abort())).rejects.toThrow()
})
it('resolves explicit basis and refuses ambiguous matches',()=>{
  const choices=[{id:'g1',label:'火球',full:false},{id:'g2',label:'火球',full:true}]
  expect(requestedBasis('用火球作为主技能',choices)).toBe('ambiguous')
  expect(requestedBasis('用 g1 作为主技能',choices)).toBe('group:g1')
  expect(requestedBasis('按 Full DPS 来算',choices)).toBe('full')
  expect(requestedBasis('按 Full DPS 来算',choices.slice(0,1))).toBe('missing')
  expect(requestedBasis('用冰矛作为主技能',choices)).toBe('missing')
  expect(requestedBasis('不用火球作为主技能',choices)).toBeUndefined()
})
it('never drops restrictions when interpreting a simple refund',()=>{
  expect(refundArgs('回收两点天赋，尽量保生存')).toEqual({objective:'TotalEHP',refundCount:2,budget:0})
  for(const q of ['退两点，保留珠宝','不要退两点','退两点，不掉伤害','锁定左边，退两点','回收11点'])expect(refundArgs(q)).toBeUndefined()
})
it('refunds only inside the selected area, maintaining every protected connection', async () => {
  const source = revise(xml, { targets: ['3'], budget: 2 }, tree).xml
  const evaluate = async (v: string) => ({ Life: readTree(v).nodes.length * 100 })
  const signal = new AbortController().signal
  expect(route(readTree(source), tree, { refunds: ['2', '3'] }).refundOrder).toEqual(['3', '2'])
  const result = await planRefunds(source, tree, ['2', '3'], [], 2, 'Life', evaluate, signal)
  expect(result.plans[0]).toMatchObject({ refunds: ['3', '2'], delta: -200 })
  expect(readTree(result.plans[0].xml).nodes).toEqual(['1'])
  await expect(planRefunds(source, tree, ['2', '3'], ['3'], 1, 'Life', evaluate, signal)).rejects.toThrow(/断开/)
  await expect(planRefunds(source, tree, ['2', '3'], [], 2, 'Life', evaluate, signal, { Life: 200 })).rejects.toThrow(
    /保底/,
  )
  expect(readTree(source).nodes).toEqual(['1', '2', '3'])
})
it('distinguishes resistance points, absent metrics and changes from zero', () => {
  const rows = compareMetrics(
    { FireResist: 58, Life: 0, Mana: null, SkillDPS: 200 },
    { FireResist: 75, Life: 10, Mana: 0, SkillDPS: 220 },
  )
  expect(rows[0]).toMatchObject({ delta: 17, unit: 'percentage-points' })
  expect(rows[1]).toMatchObject({ delta: 10, relativePercent: null })
  expect(rows[2]).toMatchObject({ delta: null, relativePercent: null })
  expect(rows[3]).toMatchObject({ delta: 20, relativePercent: 10 })
})
it('branches from a private snapshot and rejects invalid routes', () => {
  const change = { targets: ['3'], budget: 2, gem: { groupId: 'xml:3:1', index: 2, enabled: false } }
  const next = revise(xml, change, tree)
  expect(next.path).toEqual(['2', '3'])
  expect(parseSkillsXml(next.xml).groups[0].gems[1].enabled).toBe(false)
  expect(parseSkillsXml(xml).groups[0].gems[1].enabled).toBe(true)
  expect(readTree(xml).nodes).toEqual(['1'])
  expect(() => route(readTree(next.xml), tree, { refunds: ['2'] })).toThrow(/断开/)
  expect(() => route(readTree(xml), tree, { ...change, budget: 1 })).toThrow(/不足/)
  expect(() => route({ ...readTree(xml), treeVersion: 'old' }, tree, change)).toThrow(/版本/)
  expect(skillChoices(xml, 1)[0].label).toBe('Spark')
})
it('rejects stale skills and mismatched tree versions when replaying on another snapshot', () => {
  expect(() =>
    applyTrialSteps(
      build,
      [{ kind: 'tree', targets: ['2'], budget: 2, locked: [], exclude: [], refunds: [], version: '0_5' }],
      tree,
      new Map(),
    ),
  ).toThrow(/版本/)
  expect(() =>
    applyTrialSteps(
      build,
      [{ kind: 'gem', groupId: parseSkillsXml(xml).groups[0].id, index: 1, enabled: false, skill: 'Wrong' }],
      tree,
      new Map(),
    ),
  ).toThrow(/宝石/)
})
it('checks edited gem values before applying them to a copy', () => {
  const gem = { groupId: parseSkillsXml(xml).groups[0].id, index: 1, enabled: true, level: 19, quality: 20 }
  expect(parseSkillsXml(revise(xml, { gem }).xml).groups[0].gems[0]).toMatchObject({ level: 19, quality: 20 })
  expect(() => revise(xml, { gem: { ...gem, quality: -1 } })).toThrow()
  expect(parseSkillsXml(xml).groups[0].gems[0].level).toBe(1)
})
it('protects a shared stem, occupied jewel and both weapon branches during refunds',()=>{
  const fork={...tree,nodes:{...tree.nodes,'2':{...tree.nodes['2'],out:['3','4']},'4':{...tree.nodes['3'],id:'4',name:'4'}}} as TreeData
  const state={...readTree(xml),nodes:['1','2','3','4'],weaponSet1Nodes:['3'],weaponSet2Nodes:['4']}
  expect(()=>route(state,fork,{refunds:['2']})).toThrow(/断开/)
  expect(()=>route(state,fork,{targets:['4'],allocation:1,budget:5})).toThrow()
  expect(()=>route(state,fork,{refunds:['3']})).toThrow(/安全/)
  const sockets={...state,weaponSet1Nodes:[],weaponSet2Nodes:[],jewelSockets:{'4':'11'}}
  expect(()=>route(sockets,fork,{refunds:['4']})).toThrow(/安全/)
  expect(()=>route(sockets,fork,{refunds:['3','2']})).toThrow(/断开/)
  expect(route(sockets,fork,{refunds:['3']}).state.nodes).toEqual(['1','2','4'])
  expect(state.nodes).toEqual(['1','2','3','4'])
})
it('preserves the weapon allocation and level on a separate revision', () => {
  const copy = revise(xml, { level: 85, targets: ['3'], budget: 2, allocation: 2 }, tree)
  expect(copy.xml).toContain('level="85"')
  expect(readTree(copy.xml).weaponSet2Nodes).toEqual(['2', '3'])
  expect(() => revise(xml, { level: 110 })).toThrow()
})
it('verifies the complete affordable pair, isolating stale and cross-league offers', async () => {
  const source = xml.replace(
    '</PathOfBuilding2>',
    '<Items activeItemSet="1"><ItemSet id="1"><Slot name="Ring 1" itemId="0"/><Slot name="Ring 2" itemId="0"/></ItemSet></Items></PathOfBuilding2>',
  )
  const slots = ['Ring 1', 'Ring 2'].map((name) => ({ name, itemSetId: '1', itemId: '0', itemName: '', raw: '' }))
  const items = [1, 2, 3, 4].map((i) => ({
    id: String(i),
    item: { raw: 'Rarity: NORMAL\\nGold Ring\\nItem Level: ' + i },
    view: { baseType: 'Gold Ring' },
    sources: [
      {
        kind: 'market-favorite',
        state: 'available',
        listingId: String(i),
        realm: 'global',
        leagueId: i === 3 ? 'B' : 'A',
        price: { amount: i, currency: 'divine' },
        updatedAt: new Date(Date.now() - (i === 4 ? 500000 : 0)).toISOString(),
      },
    ],
  })) as unknown as EquipmentLibraryEntry[]
  const group = parseSkillsXml(source).groups[0].id
  const confirmed = { ...build, xml: source, slots, damageBasis: `group:${group}` as const }
  expect(() => parseAgentQuestion({ text: 'test', build: { ...confirmed, damageBasis: 'group:missing' } })).toThrow(
    /basis/,
  )
  expect(parseAgentQuestion({ text: 'test', build: confirmed }).build?.damageBasis).toBe(confirmed.damageBasis)
  const equipment = {
    normalize: vi.fn(),
    compare: vi.fn(),
    calculate: vi.fn(async ({ xml, skillGroupId }: { xml: string; skillGroupId?: string }) => ({
      success: true,
      data: {
        SkillDetails: { groupId: skillGroupId, totalDps: xml === source ? 10 : 14 },
        FullDPS: 999,
      } as unknown as CalcResult,
    })),
  }
  const trial = await calculateSlotChange(
    confirmed,
    equipment,
    'Ring 1',
    'Gold Ring',
    new AbortController().signal,
    items[0].item.raw,
  )
  expect(trial).toMatchObject({
    status: 'equipment',
    evidence: {
      slots: [{ metrics: expect.arrayContaining([{ key: 'SkillDPS', before: 10, after: 14, delta: 4, percent: 40 }]) }],
    },
  })
  const lost = await calculateSlotChange(
    confirmed,
    {
      ...equipment,
      calculate: async ({ xml }) => ({
        success: true,
        data: {
          SkillDetails: { groupId: xml === source ? group : 'other', totalDps: 900 },
          FullDPS: 999,
          TotalEHP: 300,
        } as unknown as CalcResult,
      }),
    },
    'Ring 1',
    'Gold Ring',
    new AbortController().signal,
    items[0].item.raw,
  )
  expect(lost).toMatchObject({ status: 'equipment', evidence: { slots: [{ metrics: [{ key: 'TotalEHP' }] }] } })
  const result = await shopPlans(
    source,
    slots,
    items,
    { realm: 'global', league: 'A', currency: 'divine', max: 8 },
    'Life',
    async (text) => ({ Life: (text.match(/Gold Ring/g) || []).length * 20 }),
    new AbortController().signal,
  )
  expect(result.plans[0]).toMatchObject({ price: 3, delta: 40 })
  expect(result).toMatchObject({ fetched: 4, matched: 2 })
  expect(result.reviews.map((r) => r.state)).toEqual(expect.arrayContaining(['通过', '落选', '待核实']))
  const limit = { realm: 'global' as const, league: 'A', currency: 'divine', max: 8 }
  const cache = new Map<string, { Life: number }>()
  const stop = new AbortController()
  const partial: number[] = []
  let done = 0
  await expect(
    shopPlans(
      source,
      slots,
      items,
      limit,
      'Life',
      async (text) => {
        if (text !== source && ++done === 2) stop.abort()
        return { Life: text === source ? 10 : 20 }
      },
      stop.signal,
      cache,
      (v) => partial.push(v.tested),
    ),
  ).rejects.toThrow()
  expect(partial).toEqual([0, 1])
  expect(cache.size).toBe(1)
  let fail = true
  const run = vi.fn(async (text: string) => {
    if (text !== source && fail) {
      fail = false
      throw Error('timeout')
    }
    return { Life: text === source ? 10 : 20 }
  })
  const partialResult = await shopPlans(source, slots, items, limit, 'Life', run, new AbortController().signal, cache)
  expect(partialResult.reused).toBe(1)
  expect(partialResult.reviews.some((r) => r.retryable && r.reason === '计算超时')).toBe(true)
  run.mockClear()
  const resumed = await shopPlans(source, slots, items, limit, 'Life', run, new AbortController().signal, cache)
  expect(resumed.reused).toBe(resumed.tested - 1)
  expect(run).toHaveBeenCalledTimes(2)
  const removed = await shopPlans(source, slots, [], limit, 'Life', run, new AbortController().signal, cache)
  expect(removed.plans).toHaveLength(0)
  const restricted = await shopPlans(
    source,
    slots,
    items,
    { realm: 'global', league: 'A', currency: 'divine', max: 8, minimum: { metric: 'Mana', value: 60 } },
    'Life',
    async (text) => ({ Life: text === source ? 1 : 2, Mana: 50 }),
    new AbortController().signal,
  )
  expect(restricted.plans).toHaveLength(0)
  expect(restricted.reviews.some((r) => r.reason.includes('低于最低要求'))).toBe(true)
})
it('samples near the implicit start on an empty tree even with many distant nodes', async () => {
  const empty = xml.replace('nodes="1"', 'nodes=""')
  const nodes = { ...tree.nodes }
  for (let i = 10; i < 200; i++) nodes[i] = { ...nodes['1'], id: String(i), x: i, in: [], out: [] }
  nodes['1'] = { ...nodes['1'], id: '201' }
  nodes['201'] = nodes['1']
  delete nodes['1']
  nodes['0'] = { ...nodes['0'], out: ['201'] }
  nodes['201'] = { ...nodes['201'], out: [] }
  const signal = new AbortController().signal
  const result = await suggestPaths(empty, { ...tree, nodes }, { budget: 1 }, 'TotalEHP', createLab({ ...build, xml: empty }, calc, signal), signal)
  expect(result.plans[0]?.path).toEqual(['201'])
})
it('deduplicates, ranks measured candidates, honors cancellation', async () => {
  const controller = new AbortController()
  const fn = vi.fn(calc)
  const evaluate = createLab(build, fn, controller.signal)
  await Promise.all([evaluate(xml), evaluate(xml)])
  expect(fn).toHaveBeenCalledTimes(1)
  const result = await suggestPaths(xml, tree, { budget: 2 }, 'TotalEHP', evaluate, controller.signal)
  expect(result.plans[0].score).toBe(200)
  const mandatory = await suggestPaths(
    xml,
    tree,
    { targets: ['3'], budget: 2 },
    'TotalEHP',
    evaluate,
    controller.signal,
  )
  expect(mandatory.plans.map((p) => p.path)).toEqual([['2', '3']])
  await expect(
    suggestPaths(xml, tree, { targets: ['3'], exclude: ['3'], budget: 2 }, 'TotalEHP', evaluate, controller.signal),
  ).rejects.toThrow(/冲突/)
  await expect(
    suggestPaths(xml, tree, { targets: ['3'], budget: 1 }, 'TotalEHP', evaluate, controller.signal),
  ).rejects.toThrow(/不足/)
  controller.abort()
  expect(() => evaluate(xml)).toThrow()
})
it('requires a verified full contribution and binds the basis to its parent', async () => {
  const marked = xml.replace('<Skill>', '<Skill includeInFullDPS="true">')
  const hit = { name: 'Spark', count: 1, dps: 35 }
  const calcWith = (full: boolean) => async () => ({
    success: true,
    data: { FullDPS: 35, AllSkillDPS: [hit], FullSkillDPS: full ? [hit] : [] } as unknown as CalcResult,
  })
  expect((await createLab(build, calcWith(false), new AbortController().signal)(marked)).FullDPS).toBeNull()
  const registry = createAgentToolRegistry(
    projectTools(
      { ...build, xml: marked },
      calcWith(true),
      async () => tree,
      new AbortController().signal,
      { plans: [], slides: [], assets: [] },
      () => {},
    ),
  )
  const run = (tool: string, args: object) => registry.invoke(tool, JSON.stringify(args))
  expect(await run('resolve_damage_basis', { scope: 'full' })).toMatchObject({
    status: 'trial',
    basisHandle: 'basis-1',
    contributors: [hit],
  })
  expect(await run('evaluate_passive_path', { basisHandle: 'basis-1', targets: ['2'], budget: 1 })).toHaveProperty(
    'objective',
    'FullDPS',
  )
  const compare=(args:object)=>run('compare_plan_revisions',{revisionHandles:['revision-1'],...args})
  expect(await compare({baselineHandle:'basis-1'})).toMatchObject({
    error:'invalid_baseline_reference',received:'basis-1',field:'baselineHandle',
    basisParent:'base',available:['base','revision-1'],hint:expect.stringContaining('basisHandle')
  })
  expect(await compare({revisionHandles:['revision-1','L1']})).toMatchObject({
    error:'unknown_revision',field:'revisionHandles[1]',received:'L1',available:['base','revision-1']
  })
  expect(await compare({})).toMatchObject({baselineHandle:'base'})
  expect(await compare({baselineHandle:'revision-1'})).toMatchObject({baselineHandle:'revision-1'})
  expect(
    await run('evaluate_passive_path', {
      parentHandle: 'revision-1',
      basisHandle: 'basis-1',
      targets: ['3'],
      budget: 1,
    }),
  ).toHaveProperty('error', 'basis_mismatch')
})
it('resolves tool handles without exposing snapshots or silently saving', async () => {
  const project: AgentProject = { slides: [], plans: [], assets: [] }
  const registry = createAgentToolRegistry(
    projectTools(
      build,
      calc,
      async () => tree,
      new AbortController().signal,
      project,
      () => {},
    ),
  )
  const run = (name: string, a: object) => registry.invoke(name, JSON.stringify(a))
  expect(registry.schemas).toHaveLength(18)
  expect(registry.schemas.map(t=>t.function.name)).toContain('measure_contributions')
  expect(registry.schemas.map(t=>t.function.name)).toEqual(expect.arrayContaining(['plan_growth','plan_refunds']))
  expect(registry.schemas.map(t=>t.function.name)).toContain('optimize_build')
  expect(await run('optimize_build',{budget:1,objective:'TotalEHP',supports:false,parentHandle:'stale'})).toHaveProperty('error','unknown_revision')
  expect(await run('resolve_damage_basis', {})).toHaveProperty('status', 'needs_choice')
  const plan = await run('evaluate_passive_path', { targets: ['3'], budget: 2 })
  expect(JSON.stringify(plan)).not.toContain('PathOfBuilding')
  expect(project.plans[0].score).toBe(200)
  expect(await run('compare_plan_revisions', { revisionHandles: ['revision-1'] })).toHaveProperty('result')
  const ops = [
    { kind: 'passives', handle: 'revision-1' },
    { kind: 'gem', groupId: parseSkillsXml(xml).groups[0].id, index: 2, enabled: false },
    { kind: 'mode', mode: 'UNBUFFED' },
  ]
  expect(
    await run('preview_plan_revision', { operations: [...ops, { kind: 'item', slot: 'Helmet', id: 'hidden' }] }),
  ).toHaveProperty('error')
  expect(
    await run('preview_plan_revision', {
      operations: [...ops, { kind: 'gem', groupId: 'bad', index: 1, enabled: true }],
    }),
  ).toHaveProperty('error')
  expect(project.plans).toHaveLength(1)
  expect(await run('preview_plan_revision', { operations: ops })).toMatchObject({
    handle: 'revision-2',
    mode: 'UNBUFFED',
    values: { TotalEHP: 300 },
  })
  expect(project.plans[1].steps?.map((s) => s.kind)).toEqual(['tree', 'gem', 'mode'])
  expect(await run('capture_passive_tree', { nodes: ['2'] })).toHaveProperty('handle', 'image-1')
  expect(await run('annotate_asset', { assetHandle: 'image-1', anchor: '9', label: 'X' })).toHaveProperty('error')
  await run('compose_build_story', { sections: [{ title: 'A', body: 'B', assetHandle: 'image-1' }] })
  await run('compose_build_deck', { storyHandle: 'story-1' })
  await run('revise_build_slide', { handle: 'deck-2', id: '1', body: 'C' })
  expect(project.slides[0]).toMatchObject({ body: 'C', image: { nodes: ['2'] } })
  expect(await run('capture_equipment', { skillGroups: ['not-here'] })).toHaveProperty('error')
  expect(await run('capture_equipment', { skillGroups: ['xml:3:1'] })).toMatchObject({
    kind: 'skills',
    anchors: ['xml:3:1'],
  })
})

it('checks measured revision constraints and distinguishes missing metrics from failed targets', async()=>{
  const registry=createAgentToolRegistry(projectTools(build,calc,async()=>tree,new AbortController().signal,{slides:[],plans:[],assets:[]},()=>{}))
  const result=await registry.invoke('compare_plan_revisions',JSON.stringify({revisionHandles:['base'],expectations:[
    {metric:'TotalEHP',direction:'atLeast',threshold:100},
    {metric:'TotalEHP',direction:'up'},
    {metric:'SkillDPS',direction:'flat'}
  ]}))
  expect(result).toMatchObject({result:[{verified:false,checks:[{status:'pass'},{status:'fail'},{status:'unknown'}]}]})
  expect(await registry.invoke('compare_plan_revisions',JSON.stringify({revisionHandles:['base'],expectations:[{metric:'Life',direction:'atLeast'}]}))).toHaveProperty('error','invalid_expectations')
})
it('distinguishes a legal branch removal from a disconnected node and preserves the source',async()=>{
  const b={...build,xml:build.xml.replace('nodes="1"','nodes="1,2,3"')}
  const registry=createAgentToolRegistry(projectTools(b,calc,async()=>tree,new AbortController().signal,{slides:[],plans:[],assets:[]},()=>{}))
  const result=await registry.invoke('measure_contributions',JSON.stringify({kind:'nodes',metric:'TotalEHP',candidates:[['2'],['2','3'],['3']]}))
  expect(result).toMatchObject({complete:false,base:300,rows:[{loss:null},{loss:200},{loss:100}]})
  expect(readTree(b.xml).nodes).toEqual(['1','2','3'])
})

it('retains a survival route without measurable DPS but never drops a damage floor',async()=>{
  const project:AgentProject={plans:[],slides:[],assets:[]}
  const tools=createAgentToolRegistry(projectTools(build,calc,async()=>tree,new AbortController().signal,project,()=>{}))
  const args={objectives:['SkillDPS','TotalEHP'],budget:2}
  expect(await tools.invoke('plan_passives',JSON.stringify(args))).toMatchObject({
    partial:true,routes:[{error:'damage_basis_missing'},{objective:'TotalEHP',plan:expect.any(Object)}]})
  expect(await tools.invoke('plan_passives',JSON.stringify({...args,preserve:'SkillDPS'}))).toMatchObject({error:'damage_basis_missing'})
})
