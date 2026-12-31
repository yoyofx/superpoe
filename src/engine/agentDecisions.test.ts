import {turnEvidence} from '../agent/toolReceiptNotice'
import {modelMarket,routeMarket} from '../../electron/agent/modelMarket'
import { it, expect, vi } from 'vitest'
import { runModelAgent } from '../../electron/agent/agentLoop'
import {AgentService} from '../../electron/agent/agentService'
import {ModelProviderError} from '../../electron/agent/modelProvider'
import type { ModelProvider } from '../../electron/agent/modelProvider'
import type { AgentBuildSnapshot } from '../types/agent'
const build: AgentBuildSnapshot = {
  name: 'private',
  revision: 0,
  weaponSet: 1,
  configOverrides: {},
  xml: '<PathOfBuilding2><Items activeItemSet="1"><Item id="1">Rarity: NORMAL\nGold Amulet</Item><ItemSet id="1"><Slot name="Amulet" itemId="1"/></ItemSet></Items></PathOfBuilding2>',
  slots: [{ name: 'Amulet', itemSetId: '1', itemId: '1', itemName: 'Gold Amulet', raw: 'Rarity: NORMAL\nGold Amulet' }],
}
const call = (name: string, args: unknown) => ({
  role: 'assistant' as const,
  content: null,
  tool_calls: [{ id: name, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } }],
})
const finish = { role: 'assistant' as const, content: '已核对。' }
const strategy = {
  slotName: 'Amulet',
  currency: 'divine',
  maxPrice: 500,
  objective: 'defence',
  basis: 'current',
  constraints: [],
  targets: [],
  minPrice: 368,
  terms: [{ name: '施法速度', min: 17 }],
}
function setup(text: string, complete: ModelProvider['complete'], online = true) {
  const searchOffers = vi
    .fn()
    .mockResolvedValue({ league: 'test', url: 'https://example.invalid', total: 0, fetched: 0, offers: [] })
  const calculate = vi.fn()
  const result = runModelAgent({
    question: {
      text,
      build,
      policy: {
        mode: 'auto',
        online,
        library: false,
        goal: 'balanced',
        budget: 0,
        currency: 'divine',
        history: true,
      },
    },
    language: 'zh-rCN',
    provider: { complete },
    history: [],
    calculate,
    signal: new AbortController().signal,
    publishStage: () => {},
    workflow: {
      realm: () => 'global',
      findModifiers: async () => [{ id: 'explicit.stat_1234', text: 'test' }],
      searchOffers,
      listEquipment: vi.fn(),
      equipment: { calculate, normalize: vi.fn(), compare: vi.fn() },
    },
  })
  return { result, searchOffers, calculate }
}
it('does not execute or rewrite an apparent shopping request before the model chooses a tool', async () => {
  const text = '帮我找一条 500D 以内，Full DPS 提升最高的项链，精魂不能掉。'
  const complete = vi.fn().mockResolvedValue(finish)
  const run = setup(text, complete)
  expect(await run.result).toMatchObject({ status: 'answered', text: finish.content })
  expect(complete.mock.calls[0][0].messages[1].content).toBe(text)
  expect(run.calculate).not.toHaveBeenCalled()
  expect(run.searchOffers).not.toHaveBeenCalled()
})
it('accepts model-chosen terms and a revised floor without any shopping keyword', async () => {
  const complete = vi
    .fn()
    .mockResolvedValueOnce(call('search_official_offers', strategy))
    .mockResolvedValueOnce(call('search_official_offers', { ...strategy, minPrice: 117, terms: [] }))
    .mockResolvedValue(finish)
  const run = setup('接着刚才那件看看别的选择', complete)
  expect(await run.result).toMatchObject({
    status: 'answered',
    offers: { assessed: 0, rounds: [{ floor: 368 }, { floor: 117 }] },
  })
  expect(run.searchOffers.mock.calls.map((c) => c[1].floor)).toEqual([368, 117])
  expect(run.searchOffers.mock.calls[0][1].terms).toEqual([{ id: 'explicit.stat_2891184298', min: 17 }])
})
it('rejects excess prices, a repeated strategy and mid-turn removal of constraints', async () => {
  const complete = vi.fn()
  const strict = { ...strategy, constraints: ['keepSpirit'], evidence: { keepSpirit: '精魂不能掉' } }
  for (const a of [{ ...strict, maxPrice: 501 }, strict, strict, { ...strict, minPrice: 10, constraints: [] }])
    complete.mockResolvedValueOnce(call('search_official_offers', a))
  complete.mockResolvedValue(finish)
  const run = setup('最多500D，精魂不能掉', complete)
  await run.result
  expect(run.searchOffers).toHaveBeenCalledTimes(1)
  const replies = complete.mock.lastCall?.[0].messages
    .filter((m: { role: string }) => m.role === 'tool')
    .map((m: { content: string }) => JSON.parse(m.content).error)
  expect(replies).toEqual(['outside_budget', undefined, 'duplicate_strategy', 'constraints_changed'])
})
it('only accepts additional modifier IDs returned by the local catalog in this turn', async () => {
  const args = { ...strategy, terms: [{ name: 'explicit.stat_1234', min: 7 }] }
  const complete = vi
    .fn()
    .mockResolvedValueOnce(call('search_official_offers', args))
    .mockResolvedValueOnce(call('lookup_trade_modifiers', { query: 'test' }))
    .mockResolvedValueOnce(call('search_official_offers', args))
    .mockResolvedValue(finish)
  const run = setup('接着看', complete)
  await run.result
  expect(run.searchOffers).toHaveBeenCalledTimes(1)
  expect(run.searchOffers.mock.calls[0][1].terms).toEqual([{ id: 'explicit.stat_1234', min: 7 }])
  expect(complete.mock.calls[1][0].messages.at(-1).content).toContain('invalid_modifier')
})
it('does not search when Full DPS has no active contributors', async () => {
  const complete = vi
    .fn()
    .mockResolvedValueOnce(call('search_official_offers', { ...strategy, basis: 'full' }))
    .mockResolvedValue(finish)
  const run = setup('不要换技能', complete)
  await run.result
  expect(run.searchOffers).not.toHaveBeenCalled()
  expect(complete.mock.calls[1][0].messages.at(-1).content).toContain('no_full_dps_contributors')
})
it('does not ask again or search after explicit denial', async () => {
  const complete = vi.fn().mockResolvedValue(finish)
  const run = setup('看看别的', complete, false)
  await run.result
  const names = complete.mock.calls[0][0].tools.map((s: { function: { name: string } }) => s.function.name)
  expect(names).not.toContain('request_trade_access')
  expect(names).not.toContain('search_official_offers')
  expect(run.searchOffers).not.toHaveBeenCalled()
})
it('offers live search directly without a permission action', async () => {
  const complete = vi.fn().mockResolvedValue(finish)
  const run = setup('看看别的', complete)
  await run.result
  const names = complete.mock.calls[0][0].tools.map((s: { function: { name: string } }) => s.function.name)
  expect(names).toContain('search_official_offers')
  expect(names).not.toContain('request_trade_access')
  expect(run.searchOffers).not.toHaveBeenCalled()
})

it('keeps a draft visible without impersonating the user or forcing a search', async () => {
  const complete = vi
    .fn()
    .mockResolvedValueOnce(call('prepare_trade_query', { slotName: 'Amulet', mode: 'find-better' }))
    .mockResolvedValueOnce({ role: 'assistant', content: '没有找到' })
    .mockResolvedValueOnce(call('search_official_offers', strategy))
    .mockResolvedValue(finish)
  const run = setup('帮我找500D内的项链', complete)
  const answer = await run.result
  expect(run.searchOffers).not.toHaveBeenCalled()
  expect(complete).toHaveBeenCalledTimes(2)
  expect(complete.mock.calls[1][0].messages.filter((m:{role:string})=>m.role==='user')).toEqual([{role:'user',content:'帮我找500D内的项链'}])
  expect(turnEvidence(answer)).toBe('draft')
  expect(answer.offers).toBeUndefined()
})
it('handles a retry without optional terms, keeping resist caps on the build instead of the listing', async () => {
  const setupSearch = {
    ...strategy,
    basis: 'full',
    objective: 'damage',
    constraints: ['keepElementalResists', 'keepSpirit', 'capTargets'],
    evidence: {
      keepSpirit: '精魂不能下降',
      keepElementalResists: '三抗保持满抗',
      capTargets: '三抗保持满抗',
      FireResist: '三抗',
      ColdResist: '三抗',
      LightningResist: '三抗',
    },
    targets: ['FireResist', 'ColdResist', 'LightningResist'],
  }
  const { terms, ...broader } = setupSearch
  const complete = vi
    .fn()
    .mockResolvedValueOnce(call('search_official_offers', { ...setupSearch, maxLoss: 0 }))
    .mockResolvedValueOnce(call('search_official_offers', broader))
    .mockResolvedValue(finish)
  const searchOffers = vi
    .fn()
    .mockResolvedValue({ league: 'test', url: 'https://example.invalid', total: 0, fetched: 0, offers: [] })
  const calculate = vi.fn().mockResolvedValue({ success: true, data: { FullDPS: 5000, FullSkillDPS: [{ dps: 5000 }] } })
  const xml = build.xml.replace(
    '<Items',
    '<Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true" includeInFullDPS="true"><Gem nameSpec="Spark" enabled="true"/></Skill></SkillSet></Skills><Items',
  )
  const result = await runModelAgent({
    question: {
      text: '500D 项链，精魂不能下降，三抗保持满抗',
      build: { ...build, xml },
      policy: {
        mode: 'auto',
        online: true,
        library: false,
        goal: 'balanced',
        budget: 0,
        currency: 'divine',
        history: false,
      },
    },
    language: 'zh-rCN',
    provider: { complete },
    history: [],
    calculate,
    signal: new AbortController().signal,
    publishStage: () => {},
    workflow: {
      realm: () => 'global',
      searchOffers,
      listEquipment: vi.fn(),
      equipment: { calculate, normalize: vi.fn(), compare: vi.fn() },
    },
  })
  expect(searchOffers).toHaveBeenCalledTimes(2)
  expect(searchOffers.mock.calls[0][1]).toMatchObject({ targets: [], fire: false, terms: [{ min: 17 }] })
  expect(searchOffers.mock.calls[1][1].terms).toEqual([])
  expect(result.offers?.targets).toEqual(setupSearch.targets)
  expect(result.offers?.decision?.constraints).toContain('capTargets')
})

it('reports a draft without inferring that no items are for sale', async () => {
  const complete = vi
    .fn()
    .mockResolvedValueOnce(call('prepare_trade_query', { slotName: 'Amulet', mode: 'find-better' }))
    .mockResolvedValue({ role: 'assistant', content: '没有商品' })
  const run = setup('准备筛选', complete)
  const response=await run.result
  expect(turnEvidence(response)).toBe('draft')
  expect(response).toMatchObject({status:'answered',text:'没有商品'})
  expect(response.offers).toBeUndefined()
  expect(run.searchOffers).not.toHaveBeenCalled()
})

it('does not lock or submit ungrounded conditions from a different item', async () => {
  const complete = vi
    .fn()
    .mockResolvedValueOnce(
      call('search_official_offers', {
        ...strategy,
        targets: ['FireResist', 'ColdResist', 'LightningResist', 'ChaosResist'],
        minGain: 1,
        constraints: ['keepEhp', 'keepSpirit', 'excludePrevious'],
        evidence: { keepSpirit: '精魂不能下降' },
      }),
    )
    .mockResolvedValueOnce(call('search_official_offers', strategy))
    .mockResolvedValue(finish)
  const run = setup('预算 500D，看看提升', complete)
  const result = await run.result
  if (result.status !== 'answered') throw Error(result.reason)
  expect(result.trace?.attempts[0]).toMatchObject({ ok: false, error: 'ungrounded_constraints' })
  expect(run.searchOffers).toHaveBeenCalledOnce()
  expect(result.offers?.decision).toMatchObject({ constraints: [], targets: [], minGain: 0 })
})

const listingQuery = { slotName: 'Amulet', maxPrice: 500, currency: 'divine' }
it('retains an explicit ceiling through a provider timeout and permits a new explicit budget',async()=>{
  const complete=vi.fn().mockRejectedValueOnce(new ModelProviderError('timeout'))
    .mockResolvedValueOnce(call('search_market',{...listingQuery,maxPrice:1000000})).mockResolvedValueOnce(finish)
    .mockResolvedValueOnce(call('search_market',{...listingQuery,maxPrice:25})).mockResolvedValue(finish)
  const searchOffers=vi.fn().mockResolvedValue({league:'test',url:'https://example.invalid',total:0,fetched:0,offers:[]})
  const calculate=vi.fn()
  const service=new AgentService(calculate,()=>{},undefined,()=>({complete}),{normalize:vi.fn(),compare:vi.fn(),calculate},
    {realm:()=>'global',listEquipment:vi.fn(),searchOffers})
  const ask=async(text:string)=>{
    service.ask({text,build,policy:{mode:'auto',online:true,library:false,goal:'balanced',budget:0,currency:'divine',history:true}})
    await vi.waitFor(()=>expect(service.getConversation().tasks.slice(-1)[0]?.result.status).not.toBe('running'))
  }
  await ask('20 神圣以内找项链')
  expect(service.getConversation().tasks[0].result.status).toBe('model-error')
  await ask('第一件下架，重新找')
  expect(searchOffers).not.toHaveBeenCalled()
  expect(service.getConversation().tasks[1].result).toMatchObject({trace:{attempts:[{error:'outside_budget'}]}})
  await ask('预算改到 25D')
  expect(searchOffers).toHaveBeenCalledOnce()
  expect(searchOffers.mock.calls[0][1].maxPrice).toBe(25)
})
const listingPage = {
  league: 'test',
  url: 'https://example.invalid/results',
  total: 3,
  fetched: 3,
  offers: [
    {
      id: 'internal-token',
      amount: 200,
      currency: 'divine',
      raw: 'Rarity: NORMAL\nGold Amulet\nItem Level: 80\nImplicits: 0\n+55 to Spirit',
    },
    { id: 'over', amount: 501, currency: 'divine', raw: 'over' },
    { id: 'wrong', amount: 30, currency: 'chaos', raw: 'wrong' },
  ],
}
it('searches without calculating, filters over-budget items and returns only scoped refs', async () => {
  const complete = vi
    .fn()
    .mockResolvedValueOnce(call('search_market', listingQuery))
    .mockResolvedValueOnce(call('simulate_equipment', { refs: ['invented'] }))
    .mockResolvedValueOnce(call('compare_results', { refs: ['L1'], metric: 'damage', preferredRef: 'L1' }))
    .mockResolvedValue(finish)
  const run = setup('查 500D 的项链只看报价', complete)
  run.searchOffers.mockResolvedValue(listingPage)
  const answer = await run.result
  expect(run.calculate).not.toHaveBeenCalled()
  expect(run.searchOffers).toHaveBeenCalledOnce()
  const msg = complete.mock.calls[1][0].messages.at(-1).content
  expect(msg).not.toContain('internal-token')
  expect(msg).not.toContain('Rarity:')
  expect(JSON.parse(msg).listings).toEqual([expect.objectContaining({ ref: 'L1', price: 200 })])
  expect(answer.offers).toMatchObject({ fetched: 3, assessed: 0, candidates: [] })
  expect(answer.offers?.preferredId).toBeUndefined()
  expect(complete.mock.calls[2][0].messages.at(-1).content).toContain('unknown_or_already_simulated_refs')
})
it('does not bypass the query limit or retry a rate limit with the combined market tool', async () => {
  const complete = vi
    .fn()
    .mockResolvedValueOnce(call('search_market', listingQuery))
    .mockResolvedValueOnce(call('search_official_offers', strategy))
    .mockResolvedValueOnce(call('search_market', { ...listingQuery, minPrice: 1 }))
    .mockResolvedValue(finish)
  const run = setup('500D以内', complete)
  run.searchOffers.mockRejectedValue(Error('429'))
  const result = await run.result
  expect(run.searchOffers).toHaveBeenCalledOnce()
  expect(result.offers?.error).toBe('rate_limited')
})
it('removes granular tools when offline', async () => {
  const complete = vi.fn().mockResolvedValue(finish)
  const run = setup('仅本地', complete)
  await run.result
  const names = complete.mock.calls[0][0].tools.map((t: { function: { name: string } }) => t.function.name)
  for (const n of ['search_market', 'fetch_listings', 'simulate_equipment', 'compare_results'])
    expect(names).not.toContain(n)
})

it('discovers budget-only refs without sending ungrounded filters or issuing a recommendation',async()=>{
  const complete=vi.fn().mockResolvedValueOnce(call('search_official_offers',{...strategy,constraints:['keepSpirit']})).mockResolvedValue(finish)
  const run=setup('500D for an amulet',complete)
  run.searchOffers.mockResolvedValue(listingPage)
  const answer=await run.result
  expect(run.searchOffers).toHaveBeenCalledOnce()
  expect(run.searchOffers.mock.calls[0][1]).toMatchObject({maxPrice:500,floor:0,terms:[],targets:[]})
  expect(JSON.parse(complete.mock.calls[1][0].messages.at(-1).content)).toMatchObject({discoveryOnly:true,listings:[{ref:'L1'}]})
  expect(answer.offers?.recommendedId).toBeUndefined()
  expect(run.calculate).not.toHaveBeenCalled()
})

it('allows skill-free survival searches but refuses to promise unmeasured DPS',async()=>{
  const searchOffers=vi.fn().mockResolvedValue({league:'test',total:0,offers:[],fetched:0,url:'https://example.invalid'})
  const calculate=vi.fn().mockResolvedValue({success:true,data:{TotalEHP:4000}})
  const slots=['Amulet','Gloves']
  const market=modelMarket({...build,slots:slots.map(name=>({...build.slots![0],name}))},{
    realm:()=> 'global',listEquipment:vi.fn(),searchOffers,equipment:{calculate,normalize:vi.fn(),compare:vi.fn()},
    preferences:{online:true,mode:'auto',goal:'balanced',history:true,budget:0,currency:'divine',library:false}
  },'10D',new AbortController().signal,vi.fn(),vi.fn())!
  const args={slots,currency:'divine',maxPrice:10,objective:'TotalEHP'}
  const run=(extra:Record<string,unknown>)=>market.invoke('optimize_loadout',{...args,...extra})
  expect(await run({maxLoss:0})).toMatchObject({error:'damage_basis_missing'})
  expect(await run({minimum:{Unknown:42}})).toMatchObject({error:'invalid_arguments'})
  expect(await run({filters:[{slotName:'Belt',terms:[]}]})).toMatchObject({error:'invalid_filters'})
  expect(searchOffers).not.toHaveBeenCalled()
  expect(await run({})).toMatchObject({error:'empty_search',slotName:'Amulet'})
  expect(searchOffers).toHaveBeenCalledOnce()
})

it('keeps empty official searches distinct from rate limits through the model loop',async()=>{
  for(const limited of [false,true]){
    const complete=vi.fn().mockResolvedValueOnce(call('search_official_offers',strategy)).mockResolvedValue(finish)
    const run=setup('500D',complete)
    if(limited)run.searchOffers.mockRejectedValue(new Error('429'))
    const answer=await run.result
    if(answer.status!=='answered')throw Error(answer.reason)
    const status=limited?'blocked':'empty'
    const tool=JSON.parse(complete.mock.calls[1][0].messages.at(-1).content)
    expect(tool._outcome).toMatchObject({status,next:limited?'wait':'change_query'})
    expect(answer.trace?.attempts[0]).toMatchObject({outcome:status,ok:!limited})
    expect(turnEvidence(answer)).toBe(limited?'rate_limit':'empty')
    expect(answer.text).toBe(finish.content)
  }
})

it.each([false,true])('routes shopping without a calculator, build attached=%s',async attach=>{
  const searchOffers=vi.fn().mockResolvedValue({league:'test',url:'https://example.invalid/trade',total:1,fetched:1,
    offers:[{id:'private-id',amount:2,currency:'divine',raw:'Rarity: RARE\nSwift Steps\nBoots\n--------\n35% increased Movement Speed'}]})
  const complete=vi.fn().mockResolvedValueOnce(call('lookup_trade_modifiers',{query:'Movement Speed'}))
    .mockResolvedValueOnce(call('search_market',{slotName:'Boots',maxPrice:3,currency:'divine',terms:[{name:'explicit.stat_1234',min:35}]}))
    .mockResolvedValueOnce(call('fetch_listings',{refs:['L1']}))
    .mockResolvedValueOnce(call('simulate_equipment',{refs:['L1']})).mockResolvedValue(finish)
  const calculate=vi.fn()
  const result=await runModelAgent({question:{text:'3D 35%移速鞋',build:attach?build:undefined,policy:{mode:'auto',online:true,library:false,goal:'balanced',budget:0,currency:'divine',history:true}},
    language:'zh-rCN',provider:{complete},history:[],calculate,signal:new AbortController().signal,publishStage:()=>{},
    workflow:{realm:()=>'global',listEquipment:vi.fn(),findModifiers:async()=>[{id:'explicit.stat_1234',text:'Movement Speed'}],searchOffers}})
  const names=complete.mock.calls[0][0].tools.map((t:{function:{name:string}})=>t.function.name)
  expect(names).toEqual(expect.arrayContaining(['search_market','fetch_listings','lookup_trade_modifiers']))
  expect(names).not.toContain('simulate_equipment')
  expect(names).not.toContain('optimize_loadout')
  expect(searchOffers).toHaveBeenCalledOnce()
  expect(searchOffers.mock.calls[0][1]).toMatchObject({category:'armour.boots',maxPrice:3,currency:'divine',terms:[{id:'explicit.stat_1234',min:35}]})
  expect(result).toMatchObject({status:'answered',offers:{candidates:[],listings:[{ref:'L1',price:2}]}})
  const replies=complete.mock.calls[4][0].messages.filter((m:{role:string})=>m.role==='tool')
  expect(replies[2].content).toContain('35% increased Movement Speed')
  expect(replies[3].content).toContain('missing_capability')
  expect(JSON.stringify(replies)).not.toContain('private-id')
  expect(calculate).not.toHaveBeenCalled()
})

it('keeps standalone listings scoped, enforces budget and stops offline searches',async()=>{
  const searchOffers=vi.fn().mockResolvedValue({league:'Test',url:'https://example.invalid/boots',total:0,fetched:0,offers:[]})
  const preferences={mode:'auto',online:true,library:false,history:false,goal:'balanced',budget:0,currency:'divine'} as const
  const workflow={realm:()=>'global' as const,listEquipment:vi.fn(),searchOffers,preferences}
  const signal=new AbortController().signal
  const route=routeMarket(undefined,workflow,'3D',signal,()=>{})!
  expect(routeMarket(undefined,{...workflow,preferences:{...preferences,online:false}},'3D',signal,()=>{})).toBeUndefined()
  const query={slotName:'Boots',currency:'divine',maxPrice:3}
  expect(await route.invoke('search_market',{...query,maxPrice:4})).toMatchObject({error:'outside_budget'})
  expect(await route.invoke('search_market',{...query,sort:'damage'})).toHaveProperty('error')
  expect(await route.invoke('search_market',{...query,terms:[{name:'explicit.stat_00000',min:2}]})).toMatchObject({error:'invalid_modifier'})
  expect(await route.invoke('fetch_listings',{refs:['L1']})).toHaveProperty('error')
  expect(searchOffers).not.toHaveBeenCalled()
  expect(await route.invoke('search_market',query)).toMatchObject({state:'empty_search'})
  expect(await route.invoke('search_market',query)).toMatchObject({error:'duplicate_strategy'})
  expect(searchOffers).toHaveBeenCalledOnce()
})
