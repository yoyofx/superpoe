import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentService, parseAgentQuestion } from '../../electron/agent/agentService'
import { AgentHistory } from '../../electron/agent/agentHistory'
import { presentResponse, runAgentLoop } from '../../electron/agent/agentLoop'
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

it('fetches exact local keyword details before answering without a build',async()=>{
  const ref={source:'pob' as const,kind:'keyword' as const,id:'Shock',version:'1_0'}
  const readCatalog=vi.fn().mockResolvedValue({items:[{ref,title:'感电',summary:'effect'}]})
  const complete=vi.fn()
    .mockResolvedValueOnce(toolReply('a','search_entities',{query:'感电',kind:'keyword',limit:3}))
    .mockResolvedValueOnce(toolReply('b','get_entity',{ref:'entity-1'}))
    .mockResolvedValue(textReply('已核对本地条目'))
  const result=await runAgentLoop({question:{text:'感电是什么？'},language:'zh-rCN',history:[],provider:{complete},calculate:vi.fn(),signal:new AbortController().signal,publishStage:()=>{},workflow:{readCatalog,realm:()=> 'global',listEquipment:()=>[]}})
  expect(readCatalog.mock.calls.map(([q])=>q.op)).toEqual(['search','detail'])
  expect(result.sources[0]?.entity?.id).toBe('Shock')
})
it('never renders text-only tool calls and only keeps bound metric tokens',()=>{
  const reply='说明。 to=functions.get_damage_structure code\n{"skillId":"xml:1:7"} to=functions.get_build_summary code\n{}结果 [[metric:Life]]。'
  expect(presentResponse(reply,[{metric:'Life'}])).toBe('说明。\n\n结果 [[metric:Life]]。')
  expect(presentResponse('高约 [[metric:TotalEHP]]？\n差值 691.83',[])).toBe('差值 691.83')
  expect(presentResponse('说明 to=functions.get_skill  (json)\n{"query":"x"}结论。\n错误 [[metric?]]',[])).toBe('说明\n结论。')
  expect(presentResponse('直通json\n{}直通json\n{}结论',[])).toBe('结论')
  expect(presentResponse('{"targets":[],"level":90}{}结论',[])).toBe('结论')
  expect(presentResponse('(json_unknown)\n{}结论',[])).toBe('结论')
  expect(presentResponse('说明\njson \n{"basis":"full","slotName":"Amulet","terms":[]}#+\n结论',[])).toBe('说明\n\n结论')
  expect(presentResponse('<tool_call>{"id":0}</tool_call>',[])).toBe('')
})
describe('assistant conversation memory', () => {
  it('opens an empty editor chat without copying history, then deletes six chats one at a time',()=>{
    const history=new AgentHistory(join(mkdtempSync(join(tmpdir(),'agent-delete-')),'history.json'))
    const agent=new AgentService(vi.fn(),()=>{},undefined,undefined,undefined,undefined,history)
    const ids:string[]=[]
    for(let i=0;i<6;i++){
      agent.newConversation()
      ids.push(agent.getConversation().sessionId)
      agent.ask({text:'question '+i})
    }
    agent.newConversation()
    const blank=agent.getConversation().sessionId
    expect(agent.getConversation().tasks).toEqual([])
    agent.newConversation()
    expect(agent.getConversation().sessionId).toBe(blank)
    agent.switchConversation(ids[3])
    agent.clearConversation(ids[3],ids[2])
    expect(agent.getConversation().tasks[0].question).toBe('question 2')
    expect(history.load()?.activeSessionId).toBe(ids[2])
    expect(history.load()?.sessions).toHaveLength(5)
    for(let n=5;n>0;n--){
      agent.clearConversation(agent.getConversation().sessionId,'')
      expect(agent.getConversation().sessions.filter(s=>s.title)).toHaveLength(n-1)
      expect(agent.getConversation().tasks.length).toBe(n===1?0:1)
    }
    expect(agent.getConversation().sessionId).toBe(blank)
  })
  it('reports failed saves without discarding answers and clears the warning after recovery',()=>{
    const history=new AgentHistory(join(mkdtempSync(join(tmpdir(),'agent-write-')),'history.json'))
    vi.spyOn(history,'save').mockReturnValueOnce(false)
    const service=new AgentService(vi.fn(),()=>{},undefined,undefined,undefined,undefined,history)
    service.ask({text:'one'})
    expect(service.getConversation().unsaved).toBe(true)
    service.ask({text:'two'})
    expect(service.getConversation().unsaved).toBeFalsy()
    expect(history.load()?.sessions[0].tasks).toHaveLength(2)
  })
  it('isolates account histories and cancels pending work when the owner changes', async () => {
    const folder=mkdtempSync(join(tmpdir(),'agent-accounts-'))
    const a=new AgentHistory(join(folder,'a.json')), b=new AgentHistory(join(folder,'b.json'))
    const agent=new AgentService(vi.fn(),()=>{},undefined,undefined,undefined,undefined,a)
    agent.ask({text:'account A'})
    await vi.waitFor(()=>expect(agent.getConversation().tasks[0].result.status).not.toBe('running'))
    const previous=agent.getConversation()
    agent.switchHistory(b)
    expect(agent.getConversation().tasks).toEqual([])
    expect(agent.getConversation().sessionId).not.toBe(previous.sessionId)
    agent.switchHistory(a)
    expect(agent.getConversation().tasks[0].question).toBe('account A')
    agent.switchHistory()
    expect(agent.getConversation().tasks).toEqual([])
  })
  it('continues an older session after restart and clears only the selected conversation', async () => {
    const filename = join(mkdtempSync(join(tmpdir(), 'superpoe-agent-history-')), 'history.json')
    const history = new AgentHistory(filename)
    const answers = vi.fn().mockResolvedValue(textReply('建议优先生存。'))
    const createService = () => new AgentService(vi.fn(), () => {}, () => undefined, () => ({ historyScope: 'provider', complete: answers }), undefined, undefined, history)
    const first = createService()
    const firstId = first.getConversation().sessionId
    await answerTurn(first, '预算三个神圣石。')
    const pending={text:'主要打 Boss。',build}
    const preview=first.preview(pending)
    expect(answers).toHaveBeenCalledTimes(1)
    await answerTurn(first, '主要打 Boss。')
    expect(answers.mock.lastCall?.[0].messages.slice(1,-1)).toEqual(preview.history)
    expect(first.preview(pending).signature).not.toBe(preview.signature)
    await answerTurn(first, '只考虑换戒指。')
    first.newConversation()
    const designId = first.getConversation().sessionId
    first.newConversation([designId])
    const secondId = first.getConversation().sessionId
    expect(secondId).not.toBe(designId)
    expect(createService().getConversation().sessionId).toBe(firstId)
    expect(history.load()?.sessions.some(s=>s.id===secondId)).toBe(false)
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
    expect(recent.filter(({ role }) => role === 'user').map(({ content }) => content[0])).toEqual(['2', '3', '4', '5', '6'])
    expect(recent.map(({ role }) => role)).toEqual(Array(5).fill(['user','assistant']).flat())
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

    expect(calculate).toHaveBeenCalledExactlyOnceWith({ xml: build.xml, calcMode: 'COMBAT', characterOnly: false, configOverrides: build.configOverrides },expect.any(AbortSignal))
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

    expect(complete.mock.calls[0][0].tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual(['read_guide','render_ui','update_goal','request_build','design_build',AGENT_SKILLS.knowledge, 'lookup_game_knowledge', 'search_poe2db'])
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
    expect(readToolResult(complete, 'mechanic')).toEqual({ _ui:{KnowledgeCard:['sources'],TaskProgress:['trace']}, _outcome:{status:'partial',code:'source_unavailable',next:'inspect_evidence'}, article: { error: 'source_unavailable' }, catalog: { results: [article] } })
    expect(result).toMatchObject({ status: 'answered', sources: [{ title: article.title, url: article.url }] })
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
    expect(calculate.mock.calls[1][0]).toMatchObject({ characterOnly: false, configOverrides: { customMods: 'LOCAL_ONLY\n1% increased Deflection Rating' } })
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
    first.tool_calls = Array.from({ length: 29 }, (_, index) => ({ ...first.tool_calls[0], id: `direct-${index}` }))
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

  it('keeps background replies and cancellation with their originating sessions',async()=>{
    const done:((r:ReturnType<typeof textReply>)=>void)[]=[]
    const agent=new AgentService(vi.fn(),()=>{},undefined,()=>({complete:()=>new Promise<ReturnType<typeof textReply>>(resolve=>done.push(resolve))}))
    agent.ask({text:'first'})
    const first=agent.getConversation()
    agent.newConversation()
    agent.ask({text:'second'})
    const second=agent.getConversation()
    expect(second.sessions.filter(s=>s.running)).toHaveLength(2)
    agent.switchConversation(first.sessionId)
    agent.cancel(second.tasks[0].id)
    done[1](textReply('late'))
    done[0](textReply('first answer'))
    await vi.waitFor(()=>expect(agent.getConversation().tasks[0].result.status).toBe('answered'))
    expect(agent.getConversation().tasks.map(t=>t.question)).toEqual(['first'])
    agent.switchConversation(second.sessionId)
    expect(agent.getConversation().tasks[0].result.status).toBe('cancelled')
    expect(agent.getConversation().sessions.some(s=>s.running)).toBe(false)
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
    for(const task of agent.getConversation().tasks){
      expect(task.finishedAt).toBeGreaterThanOrEqual(task.startedAt!)
      expect(task.stages).toContain('model')
    }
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
    expect(readToolResult(complete, 'early')).toMatchObject({ error: 'invalid_arguments', _outcome:{status:'error',code:'invalid_arguments',next:'correct_input'} })
    expect(readToolResult(complete, 'mixed')).toMatchObject({ error: 'invalid_arguments', _outcome:{status:'error',code:'invalid_arguments',next:'correct_input'} })
    expect(compare).toHaveBeenCalledTimes(2)
    expect(compare.mock.calls.every(([request]) => request.sourceSlotName === 'Ring 2' && request.context.xml === build.xml)).toBe(true)
    expect(result).toMatchObject({ status: 'answered', comparisons: [{ slotName: 'Ring 2', candidates: [{ name: 'a', result: { status: 'equipment' } }, { name: 'b', result: { status: 'equipment' } }] }] })
    expect(JSON.stringify(complete.mock.lastCall?.[0].messages)).not.toMatch(/Rarity:|LOCAL_ITEM_NAME|LOCAL_XML|LOCAL_ONLY/)
  })
})

describe('assistant build comparison', () => {
  it('runs a local build check without looking up a model', async () => {
    const calculate = vi.fn().mockResolvedValue(calculationResult({ FireResist: 67, ManaRegen: 30, PowerStats: { TotalEHP: 1250,PhysicalMaximumHitTaken:850 } }))
    const provider = vi.fn()
    const agent = new AgentService(calculate, () => {}, () => undefined, provider)
    agent.ask(parseAgentQuestion({ text: '构筑体检', quickTask: 'health', build }), 'zh-rCN')
    await vi.waitFor(() => expect(agent.getConversation().tasks[0].result).toMatchObject({
      status: 'build-check', health: { ehp: 1250, maximumHits:{PhysicalMaximumHitTaken:850,ChaosMaximumHitTaken:null},resources:{manaRegen:30},resistance: [{ type: 'Fire', current: 67 }, { type: 'Cold' }, { type: 'Lightning' }] },
    }))
    expect(provider).not.toHaveBeenCalled()
  })

  it.each(['full','group:xml:1:1'] as const)('keeps EHP when %s lacks contributors or is ambiguous',async damageBasis=>{
    const group='<Skill includeInFullDPS="true"><Gem nameSpec="Spark"/></Skill>'
    const xml='<PathOfBuilding2><Skills><SkillSet id="1">'+group+group+'</SkillSet></Skills></PathOfBuilding2>'
    const agent=new AgentService(vi.fn().mockResolvedValue(calculationResult({FullDPS:200,PowerStats:{TotalEHP:900}})),()=>{})
    agent.ask(parseAgentQuestion({text:'',comparisonCode:encodeXmlToCode(xml),build:{...build,xml,damageBasis}}))
    await vi.waitFor(()=>expect(agent.getConversation().tasks[0].result).toMatchObject({status:'build-comparison',reason:damageBasis==='full'?'contributors':'ambiguous',metrics:[{key:'TotalEHP',delta:0}]}))
  })

  it('compares locally with the current config and preserves the pasted build’s skill selection', async () => {
    const currentXml = '<PathOfBuilding2><Build mainSocketGroup="1"/><Skills><SkillSet id="1"><Skill includeInFullDPS="true"><Gem nameSpec="Spark"/></Skill></SkillSet></Skills><Config><Input name="enemyLevel" number="82"/></Config></PathOfBuilding2>'
    const comparisonXml = '<PathOfBuilding2><Build mainSocketGroup="2"/><Skills><SkillSet id="1"><Skill/><Skill includeInFullDPS="true"><Gem nameSpec="Spark"/></Skill></SkillSet></Skills><Config><Input name="enemyLevel" number="30"/></Config></PathOfBuilding2>'
    const comparisonCode = encodeXmlToCode(comparisonXml)
    const calculate = vi.fn()
      .mockResolvedValueOnce(calculationResult({ FullDPS: 200, FullSkillDPS:[{name:'Spark',dps:200,count:1}], PowerStats: { TotalEHP: 1000 } }))
      .mockResolvedValueOnce(calculationResult({ FullDPS: 380, FullSkillDPS:[{name:'Spark',dps:380,count:1}], PowerStats: { TotalEHP: 950 } }))
    const provider = vi.fn()
    const agent = new AgentService(calculate, () => {}, () => undefined, provider)
    agent.ask(parseAgentQuestion({ text: '', comparisonCode, build: { ...build, damageBasis:'full', xml: currentXml } }))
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

it('publishes evidence while running and keeps the last valid layout after an invalid UI request',async()=>{
  const blocks=[{type:'MetricCard',evidence:['Life']}]
  const complete=vi.fn().mockResolvedValueOnce(toolReply('life','get_build_summary',{metrics:['Life']}))
    .mockResolvedValueOnce(toolReply('valid','render_ui',{blocks}))
    .mockResolvedValueOnce(toolReply('bad','render_ui',{blocks:[{type:'MetricCard',evidence:['TotalEHP']}]}))
    .mockResolvedValueOnce(textReply('生命为 2000。'))
  const publishEvidence=vi.fn()
  const result=await runAgentLoop({question:{text:'生命是多少？',build},language:'zh-rCN',history:[],
    provider:{complete},calculate:vi.fn().mockResolvedValue(calculationResult({Life:2000})),
    signal:new AbortController().signal,publishStage:()=>{},publishEvidence})
  expect(readToolResult(complete,'life')._ui.MetricCard).toEqual(['Life'])
  expect(readToolResult(complete,'bad').error).toBe('invalid_ui_reference')
  expect(publishEvidence.mock.calls[0][0]).toMatchObject({trace:{current:{tool:'get_build_summary',input:expect.stringContaining('Life')}}})
  expect(publishEvidence.mock.calls[1][0]).toMatchObject({metrics:[{metric:'Life',value:2000}]})
  expect(publishEvidence.mock.calls[1][0].trace.current).toBeUndefined()
  expect(publishEvidence.mock.calls[1][0].ui).toBeUndefined()
  expect(publishEvidence.mock.calls[0][0].ui).toBeUndefined()
  expect(result).toMatchObject({status:'answered',ui:blocks})
})

it('returns supported summary metrics and the single skill alternative without calculating invalid inputs',async()=>{
  const complete=vi.fn().mockResolvedValueOnce(toolReply('bad','get_build_summary',{metrics:['SkillDPS','Life']}))
    .mockResolvedValueOnce(textReply('缺少单技能数据。'))
  const calculate=vi.fn()
  await runAgentLoop({question:{text:'技能数据',build},language:'zh-rCN',history:[],provider:{complete},calculate,
    signal:new AbortController().signal,publishStage:()=>{},workflow:{tree:vi.fn(),realm:()=> 'global',listEquipment:()=>[]}})
  expect(readToolResult(complete,'bad')).toMatchObject({field:'input.metrics[0]',available:expect.arrayContaining(['Life','FullDPS']),
    hint:expect.stringContaining('resolve_damage_basis'),_outcome:{next:'correct_input'}})
  expect(calculate).not.toHaveBeenCalled()
})

it('resolves an explicitly cited search hit beyond the default pair in the final turn',async()=>{
  const items=['first','second','third'].map(id=>({ref:{version:'1_0',kind:'skill',source:'pob',id},title:id}))
  const layout=[{type:'KnowledgeCard',evidence:['sources']}]
  const complete=vi.fn().mockResolvedValueOnce(toolReply('a','search_entities',{query:'skill',kind:'skill',limit:3}))
    .mockResolvedValueOnce(textReply(JSON.stringify({answer:'[third](entity:entity-3)',layout,suggestions:['More?']})))
  const result=await runAgentLoop({question:{text:'skill'},language:'en',history:[],provider:{complete},calculate:vi.fn(),
    signal:new AbortController().signal,publishStage:()=>{},workflow:{tree:vi.fn(),readCatalog:vi.fn().mockResolvedValue({items}),realm:()=> 'global',listEquipment:()=>[]}})
  expect(result).toMatchObject({status:'answered',ui:layout,suggestions:['More?'],sources:[{title:'third',handle:'entity-3'}]})
  expect(complete).toHaveBeenCalledTimes(2)
})
