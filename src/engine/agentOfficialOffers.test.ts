import {turnEvidence} from '../agent/toolReceiptNotice'
import { expect, it, vi } from 'vitest'
import { runAgentLoop } from '../../electron/agent/agentLoop'
import {verifiedOfferAnswer} from '../agent/core/offerDecision'
import { offerQuery, type OfferSearch } from '../../electron/agent/officialOffers'
import type { AgentPolicy, AgentBuildSnapshot } from '../types/agent'
const policy: AgentPolicy = {
  mode: 'auto',
  online: false,
  library: true,
  history: false,
  budget: 0,
  currency: 'divine',
  goal: 'balanced',
}
const build: AgentBuildSnapshot = {
  name: 'test',
  revision: 1,
  weaponSet: 1,
  configOverrides: {},
  xml: '<PathOfBuilding2><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true"><Gem nameSpec="Spark" enabled="true"/></Skill></SkillSet></Skills><Items activeItemSet="1"><Item id="1">Rarity: NORMAL\nOld Boots</Item><ItemSet id="1"><Slot name="Boots" itemId="1"/></ItemSet></Items></PathOfBuilding2>',
  slots: [{ name: 'Boots', itemId: '1', itemName: 'Old Boots', raw: 'old', itemSetId: '1' }],
}
const toolCall=(name:string,args:unknown)=>({role:'assistant',content:null,tool_calls:[{id:'tool',type:'function',function:{name,arguments:JSON.stringify(args)}}]})
const question = '预算 3 神圣，这两双鞋哪双能补满火抗，又不掉伤害？'
it('explains actual search scope and tradeoffs even at resistance cap',async()=>{
  const {evidence}=await run({...policy,online:true})
  const text=verifiedOfferAnswer({...evidence!,alreadyCapped:true},question)
  expect(text).toContain('保留原装备')
  const rejected=verifiedOfferAnswer({...evidence!,alreadyCapped:false,candidates:evidence!.candidates.map(c=>({...c,verdict:'fail'}))},question)
  expect(rejected).toContain('没有确认')
  expect(rejected).toContain('不花费通货')
  expect(text).toContain('无法确认')
  expect(text).toContain('121')
  for(const c of evidence!.candidates)expect(text).toContain(c.name)
})
it('returns the inspected base type and numeric modifiers without sending raw equipment',async()=>{
  const complete=vi.fn().mockResolvedValueOnce(toolCall('inspect_equipped_item',{slotName:'Boots'})).mockResolvedValue({role:'assistant',content:'ok'})
  const raw='Rarity: RARE\nOld Boots\nSekhema Sandals\nItem Level: 80\nImplicits: 0\n+36% to Lightning Resistance\nUnrelated private note'
  await runAgentLoop({question:{text:'当前鞋子提供哪些抗性？',build:{...build,slots:[{...build.slots![0],raw}]},policy},language:'zh-rCN',provider:{complete},calculate:vi.fn(),history:[],signal:new AbortController().signal,publishStage:()=>{},workflow:{realm:()=> 'global',listEquipment:()=>[]}})
  const messages=JSON.stringify(complete.mock.lastCall?.[0].messages)
  expect(messages).toContain('Sekhema Sandals')
  expect(messages).toContain('+36% to Lightning Resistance')
  expect(messages).not.toContain('private note')
})
async function run(settings: AgentPolicy, text = question, fail = false, overrides:Record<string,unknown>|null={}) {
  const complete = vi.fn().mockResolvedValue({ role: 'assistant', content: 'done' })
  if(overrides&&settings.online) complete.mockResolvedValueOnce(toolCall('search_official_offers',{slotName:'Boots',currency:'divine',maxPrice:3,minPrice:0,objective:'defence',basis:'current',
      targets:['FireResist'],constraints:['capTargets'],terms:[],maxLoss:0,
      evidence:{FireResist:'补满火抗',capTargets:'补满火抗',ChaosResist:'加混沌抗性',maxLoss:overrides.maxLoss?'允许掉 '+overrides.maxLoss+'% 伤害':'不掉伤害'},...overrides}))
  const listEquipment = vi.fn()
  const searchOffers = vi.fn<OfferSearch>(async () => {
    if (fail) throw Error('403')
    return {
      league: 'League',
      total: 4,
      fetched: 4,
      url: 'test',
      offers: ['A', 'B', 'C', 'D'].map((id, i) => ({
        id,
        amount: [2, 2.5, 4, 1][i],
        currency: i === 3 ? 'chaos' : 'divine',
        raw: id,
      })),
    }
  })
  const calculate = vi.fn().mockImplementation(async ({ xml, skillGroupId }) => ({
    success: true,
    data: {
      TotalDPS: xml.includes('New A') ? 121 : 125,
      SkillDetails: {groupId:skillGroupId,totalDps:xml.includes('New A') ? 121 : 125},
      FireResist: xml === build.xml ? 58 : 75,
      ChaosResist: xml === build.xml ? 40 : 63,
      MissingFireResist: xml === build.xml ? 17 : 0,
    },
  }))
  const normalize = vi.fn().mockImplementation(async (raw: string) => ({
    success: true,
    item: { raw: 'Rarity: NORMAL\nNew ' + raw + ' Boots' },
    view: { name: raw, modifiers: [] },
  }))
  const answer = await runAgentLoop({
    question: { text, build, policy: settings },
    language: 'zh-rCN',
    provider: { complete },
    calculate,
    history: [],
    signal: new AbortController().signal,
    publishStage: () => {},
    workflow: {
      realm: () => 'global',
      listEquipment,
      searchOffers,
      equipment: { calculate, normalize, compare: vi.fn() },
    },
  })
  const call = complete.mock.calls[1]?.[0] ?? complete.mock.calls[0]?.[0]
  const tool = call?.messages.find((m: { role: string }) => m.role === 'tool')
  return {
    evidence: answer.offers,
    searchOffers,
    listEquipment,
    normalize,
    result: tool && JSON.parse(tool.content),
    answer,complete,
    tools: call?.tools?.map((t: { function: { name: string } }) => t.function.name),
  }
}
it('executes the requested search, prices and evaluates only matching offers', async () => {
  const direct=await run({...policy,online:true})
  expect(direct.answer).toMatchObject({status:'answered',offers:{assessed:2}})
  expect(direct.complete).toHaveBeenCalledTimes(2)
  const { searchOffers, listEquipment, normalize, result } = await run({ ...policy, mode:'deep', online: true })
  expect(searchOffers).toHaveBeenCalledTimes(1)
  expect(offerQuery(searchOffers.mock.calls[0]![1]!)).toMatchObject({
    query: {
      filters: {
        type_filters: { filters: { category: { option: 'armour.boots' } } },
        trade_filters: { filters: { price: { max: 3, option: 'divine' } } },
      },
      stats: [{ filters: [{ id: 'explicit.stat_3372524247', value: { min: 17 } }] }],
    },
  })
  expect(listEquipment).not.toHaveBeenCalled()
  expect(normalize).toHaveBeenCalledTimes(2)
  expect(result.assessed).toBe(2)
  expect(result.items.map((c: { metrics: { delta: number }[] }) => c.metrics[0].delta)).toEqual([-4, 0])
  expect(result.items[1].fireCapped).toBe(true)
  expect(JSON.stringify(result)).not.toContain('PathOfBuilding')
})
it('respects offline and explicit inventory requests', async () => {
  const offline = await run(policy)
  expect(offline.searchOffers).not.toHaveBeenCalled()
  expect(offline.complete).toHaveBeenCalledOnce()
  expect(offline.answer).toMatchObject({status:'answered',text:'done'})
  expect(offline.tools).not.toContain('request_trade_access')
  const inventory = await run({ ...policy, online: true }, '仅本地，从仓库里看看，' + question,false,null)
  expect(inventory.searchOffers).not.toHaveBeenCalled()
  expect(inventory.tools).not.toContain('search_official_offers')
})
it('reports login failure without falling back to inventory', async () => {
  const r = await run({ ...policy, online: true }, question, true)
  expect(r.searchOffers).toHaveBeenCalledTimes(1)
  expect(r.evidence?.error).toBe('trade_login_required')
  expect(turnEvidence(r.answer)).toBe('login')
  expect(r.answer).toMatchObject({status:'answered',text:'done'})
  expect(r.complete).toHaveBeenCalledTimes(2)
  expect(r.listEquipment).not.toHaveBeenCalled()
})
it('publishes verified chaos and damage changes to the desktop, including rejected candidates', async () => {
  const { evidence, searchOffers } = await run(
    { ...policy, online: true },
    '预算 100 神圣，哪双鞋可以加混沌抗性，又不掉伤害？',false,{maxPrice:100,targets:['ChaosResist'],constraints:[]},
  )
  expect(offerQuery(searchOffers.mock.calls[0][1]).query.stats[0].filters).toEqual([
    { id: 'explicit.stat_2923486259', value: { min: 1 } },
  ])
  expect(evidence?.candidates.map((c) => c.verdict)).toEqual(['fail', 'pass', 'pass'])
  expect(evidence?.candidates[1].metrics).toContainEqual(
    expect.objectContaining({ key: 'ChaosResist', before: 40, after: 63 }),
  )
  expect(JSON.stringify(evidence)).not.toContain('PathOfBuilding')
})
it('applies the percentage floor during actual trial decisions without sending raw equipment to the provider', async()=>{
  const {evidence,result}=await run({...policy,mode:'deep',online:true},'预算 3 神圣，鞋补满火抗，允许掉 5% 伤害，尽量省钱',false,{maxLoss:5,objective:'price'})
  expect(evidence?.maxLossPercent).toBe(5)
  expect(evidence?.candidates[0].verdict).toBe('pass')
  expect(evidence?.candidates[0].localRaw).toContain('New A')
  expect(JSON.stringify(result)).not.toContain('New A')
  const strict=await run({...policy,online:true},'预算 3 神圣，鞋补满火抗，允许掉 2% 伤害',false,{maxLoss:2})
  expect(strict.evidence?.candidates[0].verdict).toBe('fail')
})
it('retains actionable failure state without any invented quote', async () => {
  const { evidence } = await run({ ...policy, online: true }, question, true)
  expect(evidence).toMatchObject({ error: 'trade_login_required', maxPrice: 3, candidates: [] })
})
