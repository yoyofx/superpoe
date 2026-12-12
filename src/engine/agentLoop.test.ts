import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentService, parseAgentQuestion } from '../../electron/agent/agentService'
import { AgentHistory } from '../../electron/agent/agentHistory'
import { runAgentLoop } from '../../electron/agent/agentLoop'
import { createOpenAiCompatibleProvider } from '../../electron/agent/modelProvider'
import { extractMechanicDescription } from '../../electron/agent/poe2dbKnowledge'
import { AGENT_SKILLS } from '../agent/core/skills/skillRegistry'
import { encodeXmlToCode } from './buildCode'
import type { AgentBuildSnapshot } from '@/types/agent'
import type { CalcResult } from '@/types/calc'
import type { EquipmentLibraryEntry } from '@/types/market'

const build: AgentBuildSnapshot = {
  name: 'private-build-name', xml: '<PathOfBuilding>LOCAL_XML</PathOfBuilding>', revision: 8, weaponSet: 2,
  profileName: 'private-profile', configOverrides: { customMods: 'LOCAL_ONLY' },
}
const toolReply = (id: string, name: string, args: unknown) => ({
  role: 'assistant' as const,
  content: null,
  tool_calls: [{ id, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } }],
})
const textReply = (content: string) => ({ role: 'assistant' as const, content })
const calculationResult = (stats: Partial<CalcResult>) => ({ success: true, data: stats as CalcResult })

function readToolResult(complete: ReturnType<typeof vi.fn>, id: string) {
  const message = complete.mock.lastCall?.[0].messages.find((entry: { role: string; tool_call_id?: string }) => entry.role === 'tool' && entry.tool_call_id === id)
  return JSON.parse(message.content)
}

async function answerTurn(agent: AgentService, text: string, snapshot = build) {
  agent.ask({ text, build: snapshot })
  await vi.waitFor(() => {
    const { tasks } = agent.getConversation()
    expect(tasks[tasks.length - 1]?.result.status).toBe('answered')
  }, { interval: 10 })
}

describe('assistant conversation memory', () => {
  it('continues an older session after restart and clears only the selected conversation', async () => {
    const filename = join(mkdtempSync(join(tmpdir(), 'superpoe-agent-history-')), 'history.json')
    const history = new AgentHistory(filename)
    const answers = vi.fn().mockResolvedValue(textReply('建议优先生存。'))
    const createService = () => new AgentService(vi.fn(), () => {}, () => undefined, () => ({ historyScope: 'provider', complete: answers }), undefined, undefined, history)
    const first = createService()
    const firstId = first.getConversation().sessionId
    await answerTurn(first, '预算三个神圣石。')
    await answerTurn(first, '主要打 Boss。')
    await answerTurn(first, '只考虑换戒指。')
    first.newConversation()
    const secondId = first.getConversation().sessionId
    await answerTurn(first, '只看刷图速度。')
    expect(answers.mock.lastCall?.[0].messages.slice(1)).toEqual([{ role: 'user', content: '只看刷图速度。' }])

    const restored = createService()
    expect(restored.getConversation().sessionId).toBe(secondId)
    restored.switchConversation(firstId)
    await answerTurn(restored, '你倾向怎么选？', { ...build, revision: 0, contextId: 'new-renderer-instance' })
    expect(answers.mock.lastCall?.[0].messages.filter(({ role }: { role: string }) => role === 'user').map(({ content }: { content: string }) => content))
      .toEqual(['预算三个神圣石。', '主要打 Boss。', '只考虑换戒指。', '你倾向怎么选？'])

    expect(() => restored.clearConversation(secondId)).toThrow('Assistant session changed')
    restored.clearConversation(firstId)
    const afterClear = createService()
    expect(afterClear.getConversation().tasks).toEqual([])
    expect(() => afterClear.switchConversation(firstId)).toThrow('Unknown assistant session')
    afterClear.switchConversation(secondId)
    expect(afterClear.getConversation().tasks.map(({ question }) => question)).toEqual(['只看刷图速度。'])
    await answerTurn(afterClear, '另一套构筑应该怎么选？', { ...build, xml: '<PathOfBuilding2>NEW SNAPSHOT</PathOfBuilding2>' })
    expect(answers.mock.lastCall?.[0].messages.slice(1)).toEqual([{ role: 'user', content: '另一套构筑应该怎么选？' }])
  })

  it('budgets long messages in whole pairs and keeps the newest turns in order', async () => {
    const complete = vi.fn().mockResolvedValue(textReply('好'.repeat(2400)))
    const agent = new AgentService(vi.fn(), () => {}, () => undefined, () => ({ complete }))
    for (let index = 0; index < 7; index++) await answerTurn(agent, `${index}${'问'.repeat(1999)}`)
    await answerTurn(agent, '继续分析')
    const recent = complete.mock.lastCall?.[0].messages.slice(1, -1) as { role: string; content: string }[]
    expect(recent.filter(({ role }) => role === 'user').map(({ content }) => content[0])).toEqual(['3', '4', '5', '6'])
    expect(recent.map(({ role }) => role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant'])
    expect(agent.getConversation().tasks).toHaveLength(8)
  })

  it('keeps a pre-session history readable after migration', () => {
    const filename = join(mkdtempSync(join(tmpdir(), 'superpoe-agent-legacy-')), 'history.json')
    writeFileSync(filename, JSON.stringify([{ id: 'legacy', question: '旧记录', result: { status: 'answered', text: '旧回答', actions: [], sources: [], metrics: [] } }]))
    const agent = new AgentService(vi.fn(), () => {}, undefined, undefined, undefined, undefined, new AgentHistory(filename))
    expect(agent.getConversation().tasks).toMatchObject([{ id: 'legacy', question: '旧记录' }])
    expect(agent.getConversation().sessions).toHaveLength(1)
  })
})

describe('assistant model tool calls', () => {
  it('turns a natural question into PoB2 evidence and keeps the build XML and edits local', async () => {
    const requestBodies: string[] = []
    const modelFetch = vi.fn<typeof fetch>(async (_url, init) => {
      requestBodies.push(String(init?.body))
      const reply = requestBodies.length === 1
        ? toolReply('call_ehp', 'get_build_summary', { metrics: ['TotalEHP', 'Life', 'EnergyShield'] })
        : textReply('当前 EHP 为 12,345，生命 2,000。')
      return Response.json({ choices: [{ message: reply }] })
    })
    const calculate = vi.fn().mockResolvedValue(calculationResult({ Life: 2000, EnergyShield: 0, PowerStats: { TotalEHP: 12345 } }))
    const provider = createOpenAiCompatibleProvider({ baseUrl: 'https://provider.example/v1', model: 'test-model' }, 'synthetic-key', modelFetch)
    const agent = new AgentService(calculate, () => {}, () => '0.23.0', () => provider)
    agent.ask({ text: '这套能扛多少有效伤害？', build }, 'zh-rCN')
    await vi.waitFor(() => expect(agent.getConversation().tasks[0].result.status).toBe('answered'))

    expect(calculate).toHaveBeenCalledExactlyOnceWith({ xml: build.xml, characterOnly: true, configOverrides: build.configOverrides })
    expect(requestBodies).toHaveLength(2)
    expect(requestBodies.join('')).not.toMatch(/LOCAL_XML|LOCAL_ONLY|private-build-name|private-profile|synthetic-key/)
    expect(requestBodies[0]).toContain('Simplified Chinese')
    const responseToTool = JSON.parse(requestBodies[1]).messages.find(({ role }: { role: string }) => role === 'tool')
    expect(responseToTool.tool_call_id).toBe('call_ehp')
    expect(JSON.parse(responseToTool.content)).toMatchObject({ values: { TotalEHP: 12345, Life: 2000, EnergyShield: 0 } })
    expect(agent.getConversation().tasks[0].result).toMatchObject({ status: 'answered', metrics: [{ metric: 'TotalEHP', value: 12345 }, { metric: 'Life', value: 2000 }, { metric: 'EnergyShield', value: 0 }] })
  })

  it('does not expose a build tool in game-only mode and only cites retrieved articles', async () => {
    const complete = vi.fn()
      .mockResolvedValueOnce(toolReply('invalid', 'get_build_summary', { metrics: ['TotalEHP'] }))
      .mockResolvedValueOnce(toolReply('deflect', AGENT_SKILLS.knowledge, { topic: 'Deflect' }))
      .mockResolvedValueOnce(textReply('偏斜成功时会减免该次击中的伤害。'))
    const lookup = vi.fn().mockResolvedValue({ title: 'Deflect', url: 'https://poe2db.tw/cn/Deflect', description: 'Deflection Rating provides a chance to Deflect damage from Hits.' })
    const calculate = vi.fn()
    const result = await runAgentLoop({ question: { text: '偏转怎么结算？' }, provider: { complete }, language: 'zh-rCN', calculate, history: [], signal: new AbortController().signal, publishStage: () => {}, lookup })

    expect(complete.mock.calls[0][0].tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual([AGENT_SKILLS.knowledge, 'lookup_game_knowledge', 'search_poe2db'])
    expect(calculate).not.toHaveBeenCalled()
    expect(lookup).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ status: 'answered', metrics: [], sources: [{ title: 'Deflect', url: 'https://poe2db.tw/cn/Deflect' }] })
  })

  it('looks up the catalog when the requested mechanic has no article body', async () => {
    const complete = vi.fn()
      .mockResolvedValueOnce(toolReply('mechanic', AGENT_SKILLS.knowledge, { topic: 'Deflect' }))
      .mockResolvedValueOnce(textReply('找到了条目链接，未能查到机制正文。'))
    const lookup = vi.fn().mockResolvedValue(undefined)
    const article = { title: 'Deflect', url: 'https://poe2db.tw/cn/Deflect', description: '' }
    const search = vi.fn().mockResolvedValue([article])
    const result = await runAgentLoop({ question: { text: '偏斜怎么结算？' }, provider: { complete }, language: 'zh-rCN', calculate: vi.fn(), history: [], signal: new AbortController().signal, publishStage: () => {}, lookup, search })

    expect(search).toHaveBeenCalledExactlyOnceWith('Deflect', 'zh-rCN', expect.any(AbortSignal))
    expect(readToolResult(complete, 'mechanic')).toEqual({ article: { error: 'source_unavailable' }, catalog: { results: [article] } })
    expect(result).toMatchObject({ status: 'answered', sources: [{ title: article.title, url: article.url }] })
  })

  it('runs percentage probes by default without comparing flat life to percent life', async () => {
    const complete = vi.fn()
      .mockResolvedValueOnce(toolReply('defense', 'compare_affix_investment', { dimension: 'defense' }))
      .mockResolvedValueOnce(textReply('OK'))
    const calculate = vi.fn().mockResolvedValue(calculationResult({ PowerStats: { Life: 2000, TotalEHP: 4000 } }))
    const batch = vi.fn().mockResolvedValue({ success: true, data: [{ id: 'maximum-life', ...calculationResult({ PowerStats: { TotalEHP: 4015 } }) }] })
    await runAgentLoop({
      question: { text: 'defense', build }, language: 'en', provider: { complete }, calculate, history: [],
      signal: new AbortController().signal, publishStage: () => {}, workflow: { realm: () => 'global', attributeProbeBatch: batch },
    })
    const { tested } = readToolResult(complete, 'defense')
    expect(tested).toContainEqual(expect.objectContaining({ id: 'maximum-life', delta: expect.objectContaining({ absoluteDelta: 15 }) }))
    expect(tested.every((row: { unit: string }) => row.unit === '%')).toBe(true)
  })

  it('combines current defense, a named investment probe and sourced rules in one skill', async () => {
    const complete = vi.fn()
      .mockResolvedValueOnce(toolReply('diagnosis', AGENT_SKILLS.explainBuild, { focus: 'defense', topic: 'Deflect', probe: 'deflection' }))
      .mockResolvedValueOnce(textReply('提高偏斜值对当前生存有正收益。'))
    const calculate = vi.fn()
      .mockResolvedValueOnce(calculationResult({ PowerStats: { TotalEHP: 12345, DeflectionRating: 2000, DeflectChance: 25 } }))
      .mockResolvedValueOnce(calculationResult({ PowerStats: { TotalEHP: 12355 } }))
    const lookup = vi.fn().mockResolvedValue({ title: 'Deflect', url: 'https://poe2db.tw/cn/Deflect', description: 'Deflection Rating provides a chance to Deflect damage from Hits.' })
    const result = await runAgentLoop({ question: { text: '偏斜怎么结算，我这套值得堆吗？', build }, provider: { complete }, language: 'zh-rCN', calculate, history: [], signal: new AbortController().signal, publishStage: () => {}, lookup })

    const firstRequest = complete.mock.calls[0][0]
    expect(firstRequest.tools).toContainEqual(expect.objectContaining({ function: expect.objectContaining({
      name: AGENT_SKILLS.explainBuild,
      description: expect.stringContaining('use `focus=defense`, `topic=Deflect`, `probe=deflection`'),
    }) }))
    expect(firstRequest.messages[0].content).not.toContain('Quote the exact probe step')
    const answerPrompt = complete.mock.lastCall?.[0].messages[0].content
    expect(answerPrompt).toContain('Quote the exact probe step')
    expect(answerPrompt).not.toContain('Lead with the most actionable verified findings')
    expect(calculate).toHaveBeenCalledTimes(2) // The summary and probe share the first calculation.
    expect(calculate.mock.calls[1][0]).toMatchObject({ characterOnly: true, configOverrides: { customMods: 'LOCAL_ONLY\n1% increased Deflection Rating' } })
    expect(readToolResult(complete, 'diagnosis')).toMatchObject({
      summary: { values: { TotalEHP: 12345, DeflectChance: 25 } },
      investment: { metric: 'TotalEHP', tested: [{ id: 'deflection', delta: { absoluteDelta: 10 } }] },
      mechanic: { title: 'Deflect' },
    })
    expect(JSON.stringify(complete.mock.lastCall?.[0].messages)).not.toMatch(/LOCAL_XML|LOCAL_ONLY/)
    expect(result).toMatchObject({ status: 'answered', metrics: expect.arrayContaining([expect.objectContaining({ metric: 'TotalEHP', value: 12345, source: 'PoB2' })]), sources: [{ title: 'Deflect' }] })
  })

  it('charges skill steps against the same turn budget as direct tool calls', async () => {
    const first = toolReply('first', 'get_build_summary', { metrics: ['TotalEHP'] })
    first.tool_calls = Array.from({ length: 5 }, (_, index) => ({ ...first.tool_calls[0], id: `direct-${index}` }))
    const complete = vi.fn().mockResolvedValueOnce(first)
      .mockResolvedValueOnce(toolReply('limited', AGENT_SKILLS.explainBuild, { focus: 'defense', topic: 'Deflect', probe: 'deflection' }))
      .mockResolvedValueOnce(textReply('已取得当前生存面板，偏斜收益和机制资料未核实。'))
    const calculate = vi.fn().mockResolvedValue(calculationResult({ PowerStats: { TotalEHP: 12345, DeflectionRating: 2000 } }))
    const lookup = vi.fn()
    await runAgentLoop({ question: { text: '偏斜怎么结算，我这套值得堆吗？', build }, provider: { complete }, language: 'zh-rCN', calculate, history: [], signal: new AbortController().signal, publishStage: () => {}, lookup })

    expect(complete.mock.lastCall?.[0].tools).toBeUndefined()
    expect(calculate).toHaveBeenCalledOnce()
    expect(lookup).not.toHaveBeenCalled()
    expect(readToolResult(complete, 'limited')).toMatchObject({
      summary: { values: { TotalEHP: 12345 } },
      investment: { error: 'tool_budget_exceeded' }, mechanic: { error: 'tool_budget_exceeded' },
    })
  })

  it('keeps the verified metric when model synthesis is rate-limited', async () => {
    const modelFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ choices: [{ message: toolReply('call_ehp', 'get_build_summary', { metrics: ['TotalEHP'] }) }] }))
      .mockResolvedValueOnce(new Response('', { status: 429 }))
    const result = await runAgentLoop({
      question: { text: '这套的生存数值怎么样', build }, language: 'zh-rCN',
      provider: createOpenAiCompatibleProvider({ baseUrl: 'https://provider.example/v1', model: 'test-model' }, null, modelFetch),
      calculate: async () => calculationResult({ PowerStats: { TotalEHP: 12345 } }),
      signal: new AbortController().signal, history: [], publishStage: () => {},
    })
    expect(result).toMatchObject({ status: 'model-error', reason: 'rate-limit', metrics: [{ metric: 'TotalEHP', value: 12345 }] })
  })

  it('drops a cancelled model response and never starts the requested tool', async () => {
    let resolve!: (reply: ReturnType<typeof toolReply>) => void
    const calculate = vi.fn()
    const complete = vi.fn(() => new Promise<ReturnType<typeof toolReply>>((done) => { resolve = done }))
    const agent = new AgentService(calculate, () => {}, () => undefined, () => ({ complete }))
    agent.ask({ text: '这套的有效生命池', build })
    const id = agent.getConversation().tasks[0].id
    agent.cancel(id)
    expect(complete.mock.calls).toHaveLength(1)
    resolve(toolReply('late', 'get_build_summary', { metrics: ['TotalEHP'] }))
    await new Promise((done) => setImmediate(done))
    expect(calculate).not.toHaveBeenCalled()
    expect(agent.getConversation().tasks[0].result.status).toBe('cancelled')
  })

  it('accepts a new question after cancelling while the old PoB2 calculation is still pending', async () => {
    let finishCalculation!: (result: ReturnType<typeof calculationResult>) => void
    const calculate = vi.fn(() => new Promise<ReturnType<typeof calculationResult>>((resolve) => { finishCalculation = resolve }))
    const complete = vi.fn()
      .mockResolvedValueOnce(toolReply('pob', 'get_build_summary', { metrics: ['Life'] }))
      .mockResolvedValueOnce(textReply('New answer'))
    const agent = new AgentService(calculate, () => {}, undefined, () => ({ complete }))
    agent.ask({ text: 'Read my life', build })
    await vi.waitFor(() => expect(calculate).toHaveBeenCalledOnce())

    agent.cancel(agent.getConversation().tasks[0].id)
    await answerTurn(agent, 'New question')
    finishCalculation(calculationResult({ Life: 500 }))
    await new Promise((done) => setImmediate(done))

    expect(agent.getConversation().tasks.map(({ result }) => result.status)).toEqual(['cancelled', 'answered'])
    expect(complete).toHaveBeenCalledTimes(2)
  })

  it('stops waiting when the task deadline expires during a PoB2 tool call', async () => {
    let finishCalculation!: (result: ReturnType<typeof calculationResult>) => void
    const calculate = vi.fn(() => new Promise<ReturnType<typeof calculationResult>>((resolve) => { finishCalculation = resolve }))
    const complete = vi.fn().mockResolvedValue(toolReply('pob', 'get_build_summary', { metrics: ['Life'] }))
    const controller = new AbortController()
    const result = runAgentLoop({
      question: { text: 'Read my life', build }, language: 'en', provider: { complete },
      calculate, history: [], signal: controller.signal, publishStage: () => {},
    })
    await vi.waitFor(() => expect(calculate).toHaveBeenCalledOnce())
    controller.abort(new DOMException('Deadline expired', 'TimeoutError'))
    try {
      await expect(result).resolves.toMatchObject({ status: 'model-error', reason: 'timeout', metrics: [] })
      expect(complete).toHaveBeenCalledOnce()
    } finally {
      finishCalculation(calculationResult({ Life: 500 }))
    }
  })

  it('extracts only the PoE2DB keyword body', () => {
    const page = '<meta property="og:description" content="unrelated item"><div class="keyword-body"><div class="ItemRareSeparator"></div>Deflection Rating can prevent <a href="Hit_Damage">Hit</a> damage &amp; depends on Accuracy.</div><div>page footer</div>'
    expect(extractMechanicDescription(page)).toBe('Deflection Rating can prevent Hit damage & depends on Accuracy.')
    expect(extractMechanicDescription('<meta name="description" content="Generic page text">')).toBeUndefined()
  })
})

describe('assistant equipment attachments', () => {
  const itemText = 'Rarity: RARE\r\nLOCAL_ITEM_NAME\r\nRuby Ring\r\nImplicits: 0'

  it('routes an item-only message to local trial without requesting a model', async () => {
    const getProvider = vi.fn()
    const normalize = vi.fn().mockResolvedValue({ success: false })
    const compare = vi.fn()
    const agent = new AgentService(vi.fn(), () => {}, () => undefined, getProvider, { normalize, compare })
    agent.ask(parseAgentQuestion({ text: '', itemText, build }))
    await vi.waitFor(() => expect(agent.getConversation().tasks[0].result).toEqual({ status: 'equipment-error', reason: 'invalid-item' }))
    expect(normalize).toHaveBeenCalledExactlyOnceWith(itemText)
    expect(compare).not.toHaveBeenCalled()
    expect(getProvider).not.toHaveBeenCalled()
  })

  it('preserves an exact zero and omits hidden DPS, while sending no item text or names to the model', async () => {
    const complete = vi.fn().mockResolvedValue(textReply('这个槽位的生存不变。'))
    const normalize = vi.fn().mockResolvedValue({ success: true, item: { raw: itemText }, view: { name: 'LOCAL_ITEM_NAME', modifiers: [] } })
    const compare = vi.fn().mockResolvedValue({ success: true, groups: [{ slotName: 'Ring 2', slotLabel: 'Ring 2', operation: 'equip', replacedItemName: 'LOCAL_OLD_ITEM', sort: { totalEhp: 12345, combinedDps: 700 }, changedStats: [] }] })
    const agent = new AgentService(vi.fn(), () => {}, () => '0.23.0', () => ({ complete }), { normalize, compare })

    agent.ask(parseAgentQuestion({ text: '能提高生存吗？', itemText, build }), 'zh-rCN')
    await vi.waitFor(() => expect(agent.getConversation().tasks[0].result).toMatchObject({
      status: 'equipment', evidence: { slots: [{ id: 'Ring 2', metrics: [{ key: 'TotalEHP', before: 12345, after: 12345, delta: 0 }] }] },
    }))

    expect(compare).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ context: expect.objectContaining({ xml: build.xml, activeWeaponSet: 2 }), candidate: expect.objectContaining({ raw: itemText }) }))
    expect(complete).toHaveBeenCalledOnce()
    expect(JSON.stringify(complete.mock.calls[0])).not.toMatch(/Rarity:|LOCAL_ITEM_NAME|LOCAL_OLD_ITEM|LOCAL_XML|LOCAL_ONLY/)
  })

  it('compares two local attachments against the same slot and keeps individual failures', async () => {
    const other = itemText.replace('LOCAL_ITEM_NAME', 'OTHER_RING')
    const normalize = vi.fn()
      .mockResolvedValueOnce({ success: true, item: { raw: itemText }, view: { name: 'LOCAL_ITEM_NAME', modifiers: [] } })
      .mockResolvedValueOnce({ success: false })
    const group = { slotName: 'Ring 2', slotLabel: 'Ring 2', operation: 'equip', sort: { totalEhp: 12345 }, changedStats: [] }
    const compare = vi.fn().mockResolvedValue({ success: true, groups: [group, { ...group, slotName: 'Ring 1' }] })
    const agent = new AgentService(vi.fn(), () => {}, undefined, undefined, { normalize, compare })
    const snapshot = { ...build, slots: [{ name: 'Ring 2', itemId: '0', itemSetId: '1', itemName: '', raw: '' }] }
    agent.ask(parseAgentQuestion({ text: '', itemTexts: [itemText, other], comparisonSlot: 'Ring 2', build: snapshot }))

    await vi.waitFor(() => expect(agent.getConversation().tasks[0].result).toMatchObject({
      status: 'equipment-comparison', slotName: 'Ring 2', candidates: [
        { status: 'equipment', evidence: { slots: [{ id: 'Ring 2' }] } },
        { status: 'equipment-error', reason: 'invalid-item' },
      ],
    }))
    expect(compare).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sourceSlotName: 'Ring 2', slotOnlyTooltips: true }))
  })

  it('limits async library searches to the authorized root and ignores results after cancellation', async () => {
    const controller = new AbortController()
    let resolve!: (value: { items: []; count: number }) => void
    const listEquipment = vi.fn(() => new Promise<{ items: []; count: number }>(done => { resolve = done }))
    const complete = vi.fn()
      .mockResolvedValueOnce(toolReply('other', 'search_equipment_library', { root: 'market', query: 'ring' }))
      .mockResolvedValueOnce(toolReply('allowed', 'search_equipment_library', { root: 'custom', query: 'ring' }))
    const pending = runAgentLoop({
      question: { text: 'search' }, language: 'en', provider: { complete }, calculate: vi.fn(), history: [],
      signal: controller.signal, publishStage: () => {}, workflow: { realm: () => 'global', libraryRoot: 'custom', listEquipment },
    })
    await vi.waitFor(() => expect(listEquipment).toHaveBeenCalledExactlyOnceWith('custom', 'ring'))
    expect(readToolResult(complete, 'other')).toEqual({ error: 'source_not_authorized' })
    controller.abort()
    const result = await pending
    resolve({ items: [], count: 0 })
    expect(result.status).toBe('model-error')
    expect(result.actions).toBeUndefined()
    expect(complete).toHaveBeenCalledTimes(2)
  })

  it('keeps market drafts and candidate tools out of a host without those capabilities', async () => {
    const complete = vi.fn().mockResolvedValueOnce(textReply('OK'))
    await runAgentLoop({
      question: { text: 'tools', build }, language: 'en', provider: { complete }, calculate: vi.fn(), history: [],
      signal: new AbortController().signal, publishStage: () => {},
      workflow: { realm: () => 'cn', tradeDrafts: false, equipment: { normalize: vi.fn(), compare: vi.fn() } },
    })
    const names = complete.mock.calls[0][0].tools.map(({ function: tool }: { function: { name: string } }) => tool.name)
    expect(names).toContain('evaluate_equipment_removal')
    for (const name of ['prepare_trade_query', 'prepare_build_update', 'search_equipment_library', AGENT_SKILLS.compareEquipment]) {
      expect(names).not.toContain(name)
    }
  })

  it('exposes the library comparison skill and requires current-turn IDs from the same source', async () => {
    const entry = (id: string, collectionRoot: 'custom' | 'market') => ({ id, collectionRoot, view: { name: id }, item: { raw: itemText } }) as EquipmentLibraryEntry
    const complete = vi.fn()
      .mockResolvedValueOnce({ ...textReply(''), tool_calls: [
        ...toolReply('early', AGENT_SKILLS.compareEquipment, { slotName: 'Ring 2', ids: ['a', 'b'] }).tool_calls,
        ...toolReply('custom', 'search_equipment_library', { root: 'custom', query: '戒指' }).tool_calls,
        ...toolReply('market', 'search_equipment_library', { root: 'market', query: '戒指' }).tool_calls,
      ] })
      .mockResolvedValueOnce({ ...textReply(''), tool_calls: [
        ...toolReply('mixed', AGENT_SKILLS.compareEquipment, { slotName: 'Ring 2', ids: ['a', 'c'] }).tool_calls,
        ...toolReply('compare', AGENT_SKILLS.compareEquipment, { slotName: 'Ring 2', ids: ['a', 'b'] }).tool_calls,
      ] })
      .mockResolvedValueOnce(textReply('比较了同一来源的两个候选。'))
    const compare = vi.fn().mockResolvedValue({ success: true, groups: [{ slotName: 'Ring 2', slotLabel: 'Ring 2', operation: 'equip', sort: { totalEhp: 12345 }, changedStats: [] }] })
    const normalize = vi.fn().mockResolvedValue({ success: true, item: { raw: itemText }, view: { name: 'Ring', modifiers: [] } })
    const snapshot = { ...build, slots: [{ name: 'Ring 2', itemId: '0', itemSetId: '1', itemName: '', raw: '' }] }
    const result = await runAgentLoop({
      question: { text: '对比自定义仓库里的这两枚戒指', build: snapshot }, language: 'zh-rCN', provider: { complete }, calculate: vi.fn(), history: [], signal: new AbortController().signal, publishStage: () => {},
      workflow: { realm: () => 'global', listEquipment: (root) => root === 'custom' ? [entry('a', 'custom'), entry('b', 'custom')] : [entry('c', 'market')], equipment: { normalize, compare } },
    })

    const exposed = complete.mock.calls[0][0].tools.map((tool: { function: { name: string } }) => tool.function.name)
    expect(exposed).toContain(AGENT_SKILLS.compareEquipment)
    expect(exposed).not.toContain('compare_library_candidates')
    expect(readToolResult(complete, 'early')).toEqual({ error: 'invalid_arguments' })
    expect(readToolResult(complete, 'mixed')).toEqual({ error: 'invalid_arguments' })
    expect(compare).toHaveBeenCalledTimes(2)
    expect(compare.mock.calls.every(([request]) => request.sourceSlotName === 'Ring 2' && request.context.xml === build.xml)).toBe(true)
    expect(result).toMatchObject({ status: 'answered', comparisons: [{ slotName: 'Ring 2', candidates: [{ name: 'a', result: { status: 'equipment' } }, { name: 'b', result: { status: 'equipment' } }] }] })
    expect(JSON.stringify(complete.mock.lastCall?.[0].messages)).not.toMatch(/Rarity:|LOCAL_ITEM_NAME|LOCAL_XML|LOCAL_ONLY/)
  })
})

describe('assistant build comparison', () => {
  it('runs a local build check without looking up a model', async () => {
    const calculate = vi.fn().mockResolvedValue(calculationResult({ FireResist: 67, PowerStats: { TotalEHP: 1250 } }))
    const provider = vi.fn()
    const agent = new AgentService(calculate, () => {}, () => undefined, provider)
    agent.ask(parseAgentQuestion({ text: '构筑体检', quickTask: 'health', build }), 'zh-rCN')
    await vi.waitFor(() => expect(agent.getConversation().tasks[0].result).toMatchObject({
      status: 'build-check', health: { ehp: 1250, resistance: [{ type: 'Fire', current: 67 }, { type: 'Cold' }, { type: 'Lightning' }] },
    }))
    expect(provider).not.toHaveBeenCalled()
  })

  it('compares locally with the current config and preserves the pasted build’s skill selection', async () => {
    const currentXml = '<PathOfBuilding2><Build mainSocketGroup="1"/><Config><Input name="enemyLevel" number="82"/></Config></PathOfBuilding2>'
    const comparisonXml = '<PathOfBuilding2><Build mainSocketGroup="2"/><Config><Input name="enemyLevel" number="30"/></Config></PathOfBuilding2>'
    const comparisonCode = encodeXmlToCode(comparisonXml)
    const calculate = vi.fn()
      .mockResolvedValueOnce(calculationResult({ FullDPS: 200, PowerStats: { TotalEHP: 1000 } }))
      .mockResolvedValueOnce(calculationResult({ FullDPS: 380, PowerStats: { TotalEHP: 950 } }))
    const provider = vi.fn()
    const agent = new AgentService(calculate, () => {}, () => undefined, provider)
    agent.ask(parseAgentQuestion({ text: '', comparisonCode, build: { ...build, xml: currentXml } }))
    await vi.waitFor(() => expect(agent.getConversation().tasks[0].result).toMatchObject({
      status: 'build-comparison',
      metrics: [{ key: 'FullDPS', delta: 180 }, { key: 'TotalEHP', delta: -50 }],
    }))
    expect(calculate.mock.calls[1][0]).toMatchObject({ calcMode: 'COMBAT', configOverrides: build.configOverrides })
    expect(calculate.mock.calls[1][0].xml).toContain('mainSocketGroup="2"')
    expect(calculate.mock.calls[1][0].xml).toContain('number="82"')
    expect(calculate.mock.calls[1][0].xml).not.toContain('number="30"')
    expect(provider).not.toHaveBeenCalled()
  })
})
