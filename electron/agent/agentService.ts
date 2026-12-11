import { createHash, randomUUID } from 'node:crypto'
import { inflateSync } from 'node:zlib'
import { readBuildEhp, type CharacterCalculation } from '../../src/agent/core/tools/buildSummary.js'
import { compareEquipmentCandidates } from '../../src/agent/core/skills/compareEquipment.js'
import { AGENT_SKILLS, createAgentSkillRegistry } from '../../src/agent/core/skills/skillRegistry.js'
import { isPobBuildClipboard, isPobItemClipboard, MAX_AGENT_BUILD_CODE_LENGTH, MAX_AGENT_ITEM_LENGTH } from '../../src/agent/core/pobItemInput.js'
import { getPowerStatValue } from '../../src/engine/calculationMetrics.js'
import { getPobXmlDirectChildren, parsePobXml, serializePobXml } from '../../src/engine/pobXmlAst.js'
import { tryOnEquipment, type EquipmentToolDependencies } from '../../src/agent/core/tools/tryOnEquipment.js'
import type { AgentBuildContext, AgentBuildSnapshot, AgentContext, AgentConversation, AgentEquipmentResult, AgentModelFailure, AgentQuestion, AgentTask, AgentTaskResult } from '../../src/types/agent.js'
import { ModelProviderError, type ModelMessage, type ModelProvider } from './modelProvider.js'
import { runAgentLoop } from './agentLoop.js'
import { createAgentTools } from './agentTools.js'
import { KNOWLEDGE_TOPICS, lookupPoe2dbMechanic } from './poe2dbKnowledge.js'
import type { AgentWorkflowDependencies } from './agentWorkflowTools.js'
import { AGENT_SESSION_TASK_LIMIT, type AgentHistory, type AgentHistoryTask } from './agentHistory.js'

const MODEL_HISTORY_TOKEN_BUDGET = 24_000
const MODEL_TASK_TIMEOUT_MS = 60_000

function estimateTokens(text: string): number {
  const asciiLength = text.replace(/[^\x00-\x7F]/g, '').length
  return Math.ceil(asciiLength / 3 + (text.length - asciiLength) * 1.25) + 6
}

function modelHistory(tasks: AgentHistoryTask[], scope: string): ModelMessage[] {
  const turns: [ModelMessage, ModelMessage][] = []
  let remaining = MODEL_HISTORY_TOKEN_BUDGET
  for (let index = tasks.length - 1; index >= 0; index--) {
    const { modelScope, question, result } = tasks[index]
    if (modelScope !== scope || result.status !== 'answered' || typeof result.text !== 'string') continue
    const evidence = new Map(result.metrics?.map(({ metric, value }) => [metric, value]))
    const answer = result.text.replace(/\[\[metric:(\w+)\]\]/g, (token, key: string) => String(evidence.get(key) ?? token))
    const cost = estimateTokens(question) + estimateTokens(answer)
    if (cost > remaining) break
    remaining -= cost
    turns.push([{ role: 'user', content: question }, { role: 'assistant', content: answer }])
  }
  return turns.reverse().flat()
}

export class AgentService {
  private revision = 0
  private activeSessionId: string
  private sessions: Map<string, AgentHistoryTask[]>
  private running?: { id: string; controller: AbortController }

  constructor(
    private readonly calculate: CharacterCalculation,
    private readonly publish: (value: AgentConversation) => void,
    private readonly getPobVersion: () => string | undefined = () => undefined,
    private readonly getProvider: () => ModelProvider | undefined = () => undefined,
    private readonly equipment?: EquipmentToolDependencies,
    private readonly workflow?: Omit<AgentWorkflowDependencies, 'equipment' | 'version'>,
    private readonly history?: AgentHistory,
  ) {
    const saved = history?.load()
    this.activeSessionId = saved?.activeSessionId ?? randomUUID()
    this.sessions = new Map(saved?.sessions.map(({ id, tasks }) => [id, tasks]) ?? [[this.activeSessionId, []]])
  }

  getConversation(): AgentConversation {
    return {
      revision: this.revision,
      sessionId: this.activeSessionId,
      tasks: this.tasks,
      sessions: [...this.sessions].reverse().map(([id, tasks]) => ({
        id,
        title: (tasks.find(({ question }) => question.trim())?.question || tasks.find(({ build }) => build?.name)?.build?.name || '').replace(/\s+/g, ' ').slice(0, 72),
      })),
    }
  }

  private get tasks(): AgentHistoryTask[] { return this.sessions.get(this.activeSessionId) ?? [] }

  ask(question: AgentQuestion, language: AgentContext['language'] = 'en'): void {
    const equipmentCount = question.itemTexts?.length ?? Number(Boolean(question.itemText))
    const build = question.build && publicBuildContext(question.build)
    const id = randomUUID()
    const isLocalQuestion = isEhpQuestion(question.text)
    let provider: ModelProvider | undefined
    let modelFailure: AgentModelFailure | undefined
    if (!this.running && !question.comparisonCode && !question.quickTask && (!equipmentCount || question.text)) {
      try { provider = this.getProvider() }
      catch (error) { modelFailure = error instanceof ModelProviderError ? error.reason : 'service-error' }
    }

    let result: AgentTaskResult = { status: 'running', stage: provider && !equipmentCount ? 'model' : 'pob' }
    if (this.running) result = { status: 'busy' }
    else if (equipmentCount || question.comparisonCode || question.quickTask) {
      if (!question.build) result = { status: 'needs-build' }
    }
    else if (modelFailure && (!isLocalQuestion || !question.build)) result = { status: 'model-error', reason: modelFailure, metrics: [], sources: [] }
    else if (!provider && !isLocalQuestion) result = { status: 'unsupported' }
    else if (!provider && !question.build) result = { status: 'needs-build' }
    if (result.status === 'running') {
      this.running = { id, controller: new AbortController() }
    }
    const tasks = [...this.tasks, { id, question: question.text, hasEquipment: equipmentCount > 0, build, result }]
    if (tasks.length > AGENT_SESSION_TASK_LIMIT) {
      tasks.splice(tasks.findIndex((task) => task.id !== this.running?.id), 1)
    }
    this.update(tasks)
    if (result.status === 'running' && this.running) {
      void this.run(this.running, question, language, provider, modelFailure, isLocalQuestion)
    }
  }

  cancel(id: string): void {
    const task = this.running
    if (!task || task.id !== id) return
    this.running = undefined
    task.controller.abort()
    this.complete(id, { status: 'cancelled' })
  }

  newConversation(): void {
    this.ensureSessionIdle()
    if (!this.tasks.length) return
    const id = randomUUID()
    this.changeSession(id, new Map(this.sessions).set(id, []))
  }

  switchConversation(id: string): void {
    this.ensureSessionIdle()
    if (!this.sessions.has(id)) throw new Error('Unknown assistant session')
    if (this.activeSessionId === id) return
    this.changeSession(id, this.sessions)
  }

  clearConversation(id: string): void {
    this.ensureSessionIdle()
    if (id !== this.activeSessionId) throw new Error('Assistant session changed')
    const sessions = new Map(this.sessions)
    sessions.delete(id)
    const replacementId = randomUUID()
    this.changeSession(replacementId, sessions.set(replacementId, []))
  }

  private ensureSessionIdle(): void {
    if (this.running) throw new Error('Assistant session is busy')
  }

  private changeSession(activeSessionId: string, sessions: Map<string, AgentHistoryTask[]>): void {
    if (!this.saveSessions(activeSessionId, sessions)) throw new Error('Unable to save assistant sessions')
    this.activeSessionId = activeSessionId
    this.sessions = sessions
    this.publishChange()
  }

  private saveSessions(activeSessionId: string, sessions: Map<string, AgentHistoryTask[]>): boolean {
    return this.history?.save({ activeSessionId, sessions: [...sessions].map(([id, tasks]) => ({ id, tasks })) }) ?? true
  }

  hasSource(url: string): boolean {
    return this.tasks.some(({ result }) => (result.status === 'answered' || result.status === 'model-error') && result.sources.some((source) => source.url === url))
  }

  private async run(
    { id, controller }: NonNullable<AgentService['running']>,
    question: AgentQuestion,
    language: AgentContext['language'],
    provider: ModelProvider | undefined,
    modelFailure: AgentModelFailure | undefined,
    isLocalQuestion: boolean,
  ): Promise<void> {
    const signal = controller.signal
    try {
      let result: AgentTaskResult
      let modelScope: string | undefined
      if (question.quickTask && question.build) {
        const registry = createAgentTools({ build: question.build, language, calculate: this.calculate, signal, lookup: lookupPoe2dbMechanic, publishStage: () => {} })
        const skills = createAgentSkillRegistry({ toolSchemas: registry.schemas, invokeTool: registry.invoke, signal, knowledgeTopics: KNOWLEDGE_TOPICS })
        const data = question.quickTask === 'health'
          ? await skills.invoke(AGENT_SKILLS.checkBuild, '{}')
          : await skills.invoke(AGENT_SKILLS.explainBuild, '{"focus":"damage-structure"}')
        if (!data || typeof data !== 'object' || 'error' in data) result = { status: 'unavailable' }
        else {
          const actions = registry.evidence().actions ?? []
          if (question.quickTask === 'health') {
            const { ehp, fullDpsCount, resistance } = data as NonNullable<Extract<AgentTaskResult, { status: 'build-check' }>['health']>
            result = { status: 'build-check', health: { ehp, fullDpsCount, resistance }, actions }
          } else {
            const { skill, totalDps, averageHit } = data as { skill?: string; totalDps?: number; averageHit?: number }
            result = skill ? { status: 'build-check', skill: { name: this.workflow?.localizeSkill?.(skill, language) ?? skill, dps: totalDps ?? null, averageHit: averageHit ?? null }, actions } : { status: 'unavailable' }
          }
        }
      } else if (question.comparisonCode && question.build) {
        result = await this.compareBuilds(question.build, question.comparisonCode, signal)
      } else if (question.itemTexts && question.itemTexts.length > 1 && question.build) {
        const { build, comparisonSlot = '' } = question
        const candidates = await compareEquipmentCandidates(question.itemTexts, comparisonSlot, signal, (raw, slot) =>
          this.runEquipment(build, raw, '', language, undefined, signal, id, slot))
        result = candidates ? { status: 'equipment-comparison', candidates, slotName: comparisonSlot } : { status: 'unavailable' }
      } else if ((question.itemText || question.itemTexts?.[0]) && question.build) {
        result = await this.runEquipment(question.build, (question.itemText ?? question.itemTexts![0]), question.text, language, provider, signal, id, question.comparisonSlot)
      } else if (provider) {
        modelScope = this.historyScope(question, provider)
        const history = modelHistory(this.tasks, modelScope)
        result = await runAgentLoop({
          question, language, provider, history, calculate: this.calculate, version: this.getPobVersion(),
          signal: AbortSignal.any([signal, AbortSignal.timeout(MODEL_TASK_TIMEOUT_MS)]),
          publishStage: (stage) => { if (!signal.aborted) this.complete(id, { status: 'running', stage }) },
          workflow: this.workflow && { ...this.workflow, equipment: this.equipment, version: this.getPobVersion() },
        })
        if (!signal.aborted && result.status === 'answered' && isLocalQuestion && question.build && !result.metrics.some(({ metric }) => metric === 'TotalEHP')) {
          this.complete(id, { status: 'running', stage: 'pob' })
          result = await this.calculateEhp(question.build)
        }
        if (!signal.aborted && result.status === 'model-error' && result.reason !== 'timeout' && !result.metrics.length && isLocalQuestion && question.build) {
          this.complete(id, { status: 'running', stage: 'pob' })
          const local = await this.calculateEhp(question.build)
          if (local.status === 'complete') result = { ...result, metrics: [local.evidence] }
        }
      } else if (question.build) {
        const local = await this.calculateEhp(question.build)
        result = modelFailure
          ? { status: 'model-error', reason: modelFailure, metrics: local.status === 'complete' ? [local.evidence] : [], sources: [] }
          : local
      } else {
        result = { status: 'needs-build' }
      }
      if (!signal.aborted) this.complete(id, result, result.status === 'answered' ? modelScope : undefined)
    } catch {
      if (!signal.aborted) this.complete(id, { status: 'unavailable' })
    } finally {
      if (this.running?.id === id) this.running = undefined
    }
  }

  private async compareBuilds(build: AgentBuildSnapshot, code: string, signal: AbortSignal): Promise<AgentTaskResult> {
    let xml: string
    try {
      xml = inflateSync(Buffer.from(code, 'base64url'), { maxOutputLength: 10_000_000 }).toString('utf8')
      if (!/^(?:\s*<\?xml[^>]*\?>)?\s*<PathOfBuilding2(?:\s|>)/.test(xml)) return { status: 'invalid-build-code' }
      const source = parsePobXml(build.xml)
      const candidate = parsePobXml(xml)
      const configuration = getPobXmlDirectChildren(source.root, 'Config')
      candidate.root.children = candidate.root.children.filter((node) => node.kind !== 'element' || node.elem !== 'Config')
      candidate.root.children.push(...configuration)
      xml = serializePobXml(candidate)
    } catch { return { status: 'invalid-build-code' } }
    const calculate = (source: string) => this.calculate({ xml: source, characterOnly: false, configOverrides: build.configOverrides, calcMode: 'COMBAT' })
    const before = await calculate(build.xml)
    signal.throwIfAborted()
    const after = await calculate(xml)
    signal.throwIfAborted()
    if (!before.success || before.error || !before.data) return { status: 'unavailable' }
    if (!after.success || after.error || !after.data) return { status: 'invalid-build-code' }
    const metrics = ['FullDPS', 'TotalEHP', 'Life', 'EnergyShield', 'PhysicalMaximumHitTaken', 'FireMaximumHitTaken', 'ColdMaximumHitTaken', 'LightningMaximumHitTaken', 'ChaosMaximumHitTaken'].flatMap((key) => {
      const first = getPowerStatValue(before.data, key)
      const second = getPowerStatValue(after.data, key)
      if (first === null || second === null) return []
      const delta = second - first
      return [{ key, before: first, after: second, delta, percent: first > 0 ? delta / first * 100 : undefined }]
    })
    return metrics.length ? { status: 'build-comparison', metrics, version: this.getPobVersion() } : { status: 'unavailable' }
  }

  private async runEquipment(build: AgentBuildSnapshot, itemText: string, text: string, language: AgentContext['language'], provider: ModelProvider | undefined, signal: AbortSignal, id: string, slotName?: string): Promise<AgentEquipmentResult> {
    if (!this.equipment) return { status: 'equipment-error', reason: 'calculation-failed' }
    const result = await tryOnEquipment(build, itemText, this.equipment, signal, this.getPobVersion(), slotName)
    if (result.status !== 'equipment' || !provider || !text || signal.aborted) return result

    // The model only sees the anonymous comparison and the optional question.
    const slots = result.evidence.slots.map(({ id: slot, metrics }) => ({ slot, metrics }))
    this.complete(id, { status: 'running', stage: 'model' })
    try {
      const reply = await provider.complete({ messages: [
        { role: 'system', content: `Answer briefly in locale ${language}. Explain only the trade-offs supported by the attached PoB2 equipment comparison. State which slot your conclusion applies to. Leave exact numbers to the app's evidence card. If the comparison does not answer the question, say what data is missing. Do not claim any character was modified.` },
        { role: 'user', content: JSON.stringify({ question: text, slots, unsupportedModifierCount: result.evidence.unsupportedModifiers }) },
      ] }, AbortSignal.any([signal, AbortSignal.timeout(20_000)]))
      const explanation = reply.content?.trim().slice(0, 2400)
      if (explanation) return { ...result, explanation }
    } catch {
      // The local evidence remains usable when the optional explanation fails.
    }
    return result
  }

  private historyScope(question: AgentQuestion, provider: ModelProvider): string {
    const build = question.build
    const digest = createHash('sha256')
    digest.update(provider.historyScope ?? '')
    if (build) {
      const overrides = Object.entries(build.configOverrides).sort(([first], [second]) => first.localeCompare(second))
      digest.update(JSON.stringify([build.buildId || build.name, build.weaponSet, overrides]))
      digest.update(build.xml)
    }
    return digest.digest('hex')
  }

  private async calculateEhp(build: AgentBuildSnapshot): Promise<AgentTaskResult> {
    let value: number | null = null
    try {
      value = await readBuildEhp(build, this.calculate)
    } catch {
      // Show the same unavailable result for runtime and data failures.
    }
    return value === null ? { status: 'unavailable' } : {
      status: 'complete', evidence: { metric: 'TotalEHP', value, source: 'PoB2', version: this.getPobVersion() },
    }
  }

  private complete(id: string, result: AgentTaskResult, modelScope?: string): void {
    this.update(this.tasks.map((task) => task.id === id ? { ...task, result, modelScope } : task))
  }

  private update(tasks: AgentHistoryTask[]): void {
    this.sessions.set(this.activeSessionId, tasks)
    if (!tasks.some(({ result }) => result.status === 'running')) this.saveSessions(this.activeSessionId, this.sessions)
    this.publishChange()
  }

  private publishChange(): void {
    this.revision++
    this.publish(this.getConversation())
  }
}

function isEhpQuestion(text: string): boolean {
  const query = text.normalize('NFKC').toLowerCase().trim().replace(/[?？。!！]+$/u, '').trim().replace(/\s+/gu, ' ')
  const english = /^(?:(?:what is|what's|show) (?:my |the )?(?:current )?)?ehp$/u
  const chinese = /^(?:(?:查看|查询|查詢|查|当前|當前|我的?|我现在的?|我現在的?|我目前的?|我这套的?|我這套的?)\s*)?(?:ehp|有效(?:生命|血量)(?:池)?)(?:\s*(?:是|有)?\s*多少)?$/u
  const korean = /^(?:현재\s*)?(?:ehp|유효\s*생명력)(?:\s*얼마(?:야|인가요)?)?$/u
  return english.test(query) || chinese.test(query) || korean.test(query)
}

function publicBuildContext(build: AgentBuildSnapshot): AgentBuildContext {
  const { name, revision, weaponSet, profileName, contextId } = build
  return { name, revision, weaponSet, profileName, contextId }
}

export function parseAgentQuestion(value: unknown): AgentQuestion {
  if (!value || typeof value !== 'object') throw new Error('Invalid assistant question')
  const input = value as Partial<AgentQuestion>
  if (typeof input.text !== 'string' || input.text.length > 2000) throw new Error('Invalid assistant question')
  const question: AgentQuestion = { text: input.text.trim() }
  if (input.quickTask !== undefined) {
    if ((input.quickTask !== 'health' && input.quickTask !== 'skill') || input.itemText !== undefined || input.itemTexts !== undefined || input.comparisonCode !== undefined) throw new Error('Invalid assistant quick task')
    question.quickTask = input.quickTask
  }
  if (input.comparisonCode !== undefined) {
    if (input.itemText !== undefined || input.itemTexts !== undefined || input.comparisonSlot !== undefined || typeof input.comparisonCode !== 'string' || input.comparisonCode.length > MAX_AGENT_BUILD_CODE_LENGTH || !isPobBuildClipboard(input.comparisonCode)) throw new Error('Invalid comparison build code')
    question.comparisonCode = input.comparisonCode.trim()
  }
  if (input.itemText !== undefined) {
    if (typeof input.itemText !== 'string' || input.itemText.length > MAX_AGENT_ITEM_LENGTH || !isPobItemClipboard(input.itemText)) throw new Error('Invalid assistant item')
    question.itemText = input.itemText.trim()
  }
  if (input.itemTexts !== undefined) {
    if (input.itemText !== undefined || !Array.isArray(input.itemTexts) || input.itemTexts.length < 1 || input.itemTexts.length > 3 || input.itemTexts.some((item) => typeof item !== 'string' || item.length > MAX_AGENT_ITEM_LENGTH || !isPobItemClipboard(item))) throw new Error('Invalid assistant items')
    question.itemTexts = input.itemTexts.map((item) => item.trim())
  }
  if (input.comparisonSlot !== undefined) {
    if (typeof input.comparisonSlot !== 'string' || !input.comparisonSlot.trim() || input.comparisonSlot.length > 120) throw new Error('Invalid comparison slot')
    question.comparisonSlot = input.comparisonSlot
  }
  if (!question.text && !question.itemText && !question.itemTexts?.length && !question.comparisonCode && !question.quickTask) throw new Error('Invalid assistant question')
  if (input.build === undefined) return question

  const build = input.build
  if (!build || typeof build !== 'object' || typeof build.xml !== 'string' || !build.xml || build.xml.length > 10_000_000
    || typeof build.name !== 'string' || build.name.length > 256 || !Number.isSafeInteger(build.revision) || build.revision < 0
    || (build.weaponSet !== 1 && build.weaponSet !== 2)
    || (build.profileName !== undefined && (typeof build.profileName !== 'string' || build.profileName.length > 256))
    || !build.configOverrides || typeof build.configOverrides !== 'object' || Array.isArray(build.configOverrides)) {
    throw new Error('Invalid assistant build snapshot')
  }
  const entries = Object.entries(build.configOverrides)
  if (entries.length > 1024 || entries.some(([key, entry]) => !key || key.length > 128 || !(
    typeof entry === 'boolean' || (typeof entry === 'number' && Number.isFinite(entry)) || (typeof entry === 'string' && entry.length <= 1024)
  ))) throw new Error('Invalid assistant configuration')
  const shortText = (value: unknown, maxLength: number) => typeof value === 'string' && value.length <= maxLength
  const slots = Array.isArray(build.slots) ? build.slots.slice(0, 96).filter((slot) => slot && shortText(slot.name, 120) && shortText(slot.itemId, 64) && shortText(slot.itemSetId, 64) && shortText(slot.itemName, 200) && shortText(slot.raw, MAX_AGENT_ITEM_LENGTH)) : undefined
  const nodes = Array.isArray(build.nodes) ? build.nodes.slice(0, 10_000).filter((node) => node && shortText(node.id, 64) && shortText(node.name, 160) && (node.englishName === undefined || shortText(node.englishName, 160)) && typeof node.allocated === 'boolean') : undefined
  question.build = {
    ...publicBuildContext(build), contextId: shortText(build.contextId, 160) ? build.contextId : undefined,
    buildId: shortText(build.buildId, 160) ? build.buildId : undefined,
    xml: build.xml, configOverrides: Object.fromEntries(entries), slots, nodes, canUpdate: build.canUpdate === true,
  }
  if (question.comparisonSlot && !slots?.some((slot) => slot.name === question.comparisonSlot)) throw new Error('Comparison slot does not exist in the build')
  if ((question.itemTexts?.length ?? 0) > 1 && !question.comparisonSlot) throw new Error('A shared comparison slot is required')
  return question
}
