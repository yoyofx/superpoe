import { agentWorkflow } from './agentWorkflow'
import { AgentLibraryAccess, AgentReplyActions } from './AgentReplyActions'
import type { EquipmentCollectionRoot, MarketRealm } from '@/types/market'
import { AgentTradeEvidence } from './AgentTradeEvidence'
import { tradeHistoryMatches, type TradeEvidence } from './agentTrade'
import { cleanup, effect, host, Scroll, signal, View, type InputRef } from 'nsh'
import { Input } from 'nsh/base'
import { runAgentLoop } from '@/agent/core/agentLoop'
import { isPobBuildClipboard, isPobItemClipboard, MAX_AGENT_BUILD_CODE_LENGTH, MAX_AGENT_ITEM_LENGTH } from '@/agent/core/pobItemInput'
import { compareAgentBuildCode, type AgentLocalComparison } from './AgentLocalComparison'
import { compareSnapshotEquipment, snapshotEquipmentComparison } from './AgentEquipmentComparison'
import { createPoe2dbKnowledge } from '@/agent/core/poe2dbKnowledge'
import { buildHistoryScopeInput, modelHistory } from '@/agent/core/modelHistory'
import { parseSkillGuide } from '@/agent/core/skills/parseSkillGuide'
import skillMarkdown from '@/agent/core/skills/SKILL.md'
import { parseEquipmentXml } from '@/engine/equipment'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { AgentAction, AgentBuildSnapshot, AgentContext, AgentModelFailure, AgentTaskResult } from '@/types/agent'
import type { CalcResult } from '@/types/calc'
import { AgentSources, AgentTranscript, historyMetricText, renderVerifiedReply, type HistoryBuild, type HistoryTurn, type HistoryView } from './AgentTranscript'
import { createModelConnection, modelErrorText } from './AgentModelConnection'
import { createStreamingProvider } from './agentStreamingProvider'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

declare const __SUPERPOE_NSH_MARKET__: boolean

const guide = parseSkillGuide(skillMarkdown)
const knowledge = createPoe2dbKnowledge(async (url, _limit, signal) => {
  signal.throwIfAborted()
  const content = await host.call('agent.knowledge.read', { url }) as string
  signal.throwIfAborted()
  return content
})
type Answer = Extract<AgentTaskResult, { status: 'answered' | 'model-error' }> & { trade?: TradeEvidence }
async function sha256(value: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function captureBuild(session: ActiveBuildSession | null, name: string): AgentBuildSnapshot | undefined {
  const snapshot = session?.object.snapshot()
  if (!snapshot) return undefined
  const equipment = parseEquipmentXml(snapshot.xml)
  const itemSet = equipment?.itemSets.find(({ id }) => id === equipment.activeItemSetId)
  return { buildId: session?.buildId ?? undefined, xml: snapshot.xml, revision: snapshot.revision,
    slots: itemSet?.slots.filter(slot => /^Weapon [12](?: Swap)?$/i.test(slot.name)
      ? / Swap$/i.test(slot.name) === !!itemSet.useSecondWeaponSet : slot.active).map(({ name, itemId }) => {
      const item = equipment?.itemsById[itemId]
      return { name, itemId, itemSetId: itemSet.id, itemName: item?.name ?? '', raw: item?.raw ?? '' }
    }),
    name, weaponSet: itemSet?.useSecondWeaponSet ? 2 : 1, configOverrides: {} }
}

type QuestionTurn = { scope: number; realm: MarketRealm; root?: EquipmentCollectionRoot; question: string; build: ActiveBuildSession | null; revision: number; name: string }

export function createAgentConversation(props: {
  visible: () => boolean; t: Translate; language: () => AgentContext['language']; session: () => ActiveBuildSession | null
  realm: () => MarketRealm; canUpdate: () => boolean
  openAction: (action: AgentAction, current: () => boolean) => Promise<void>
  currentTrade: () => TradeEvidence | undefined
  revision: () => number; buildName: () => string; disabled: () => boolean
}) {
  const { t } = props
  const modelSettings = createModelConnection()
  const turn = signal<QuestionTurn | null>(null)
  const answer = signal<Answer | null>(null)
  const localComparison = signal<AgentLocalComparison | null>(null)
  const savedReply = signal(false)
  const opening = signal(false)
  const openFailed = signal(false)
  const root = signal<EquipmentCollectionRoot | undefined>(undefined)
  const gameOnly = signal(false)
  const currentBuild = () => gameOnly() ? null : props.session()
  const scope = signal(0)
  let generation = 0
  function authorize(value?: EquipmentCollectionRoot) {
    root.set(value)
    scope.set(++generation)
  }
  const draft = signal('')
  const status = signal<'idle' | 'model' | 'pob' | 'knowledge' | 'cancelled' | 'invalid' | 'finished'>('idle')
  let controller: AbortController | undefined
  let usingLibrary = false
  const history = signal<HistoryView | null>(null)
  const historyBusy = signal(false)
  const historyError = signal(false)
  const fingerprint = signal<string | null>(null)
  let requestedHistory = false
  const running = () => ['model', 'pob', 'knowledge'].includes(status())
  const busy = () => opening() || running() || historyBusy() || modelSettings.busy()
  const activeTitle = () => history()?.sessions.find(({ id }) => id === history()?.sessionId)?.title
  const untitled = () => t('Untitled conversation', '未命名会话', '未命名對話', '제목 없는 대화')

  effect(() => {
    props.session(); props.revision(); props.realm()
    modelSettings.address(); modelSettings.model(); modelSettings.apiKey(); modelSettings.hasSavedKey()
    authorize(undefined)
    if (controller && usingLibrary) cancel()
  })

  async function loadHistory() {
    if (historyBusy()) return
    historyBusy.set(true)
    try {
      history.set(await host.call('agent.history.read', {}) as HistoryView)
      historyError.set(false)
    } catch { historyError.set(true) }
    finally { historyBusy.set(false) }
  }

  function ensureHistory() {
    if (!requestedHistory) {
      requestedHistory = true
      void loadHistory()
    }
  }
  let fingerprintRequest = 0
  effect(() => {
    if (!props.visible()) return
    props.revision()
    const build = captureBuild(currentBuild(), props.buildName())
    const request = ++fingerprintRequest
    fingerprint.set(null)
    if (build) void sha256(buildHistoryScopeInput(build)).then((value) => {
      if (request === fingerprintRequest) fingerprint.set(value)
    }).catch(() => {})
  })

  async function changeHistory(action: 'append' | 'new' | 'switch' | 'clear', sessionId: number, data: { turn?: HistoryTurn; targetId?: number } = {}) {
    if (historyBusy()) return false
    historyBusy.set(true)
    try {
      history.set(await host.call('agent.history.change', { action, sessionId, ...data }, { timeout: 0 }) as HistoryView)
      historyError.set(false)
      return true
    } catch {
      historyError.set(true)
      return false
    } finally { historyBusy.set(false) }
  }

  async function changeSession(action: 'new' | 'switch' | 'clear', targetId?: number) {
    const saved = history()
    if (!saved || busy() || props.disabled()) return false
    if (!await changeHistory(action, saved.sessionId, { targetId })) return false
    authorize(undefined)
    answer.set(null)
    localComparison.set(null)
    turn.set(null)
    status.set('idle')
    return true
  }

  async function send(input: string, accepted: () => void) {
    const saved = history()
    if (!saved || busy() || controller || props.disabled()) return
    const text = input.trim()
    if (!text || text.length > 1200) return
    const connection = modelSettings.connection()
    if (typeof connection === 'string') {
      answer.set(null)
      turn.set(null)
      status.set('invalid')
      return
    }
    const session = currentBuild()
    const name = props.buildName()
    const build = captureBuild(session, name)
    if (build) build.canUpdate = props.canUpdate()
    const realm = props.realm()
    const allowed = root()
    const trade = props.currentTrade()
    const task = new AbortController()
    const workflow = agentWorkflow(session, realm, allowed, task.signal)
    usingLibrary = !!allowed
    controller = task
    const timeout = setTimeout(() => task.abort(), 60_000)
    savedReply.set(false)
    openFailed.set(false)
    turn.set({ scope: scope(), realm, root: allowed, question: text, build: session, revision: build?.revision ?? 0, name })
    accepted()
    draft.set('')
    answer.set(null)
    localComparison.set(null)
    status.set('model')
    const failure = (reason: AgentModelFailure): Answer => ({ status: 'model-error', reason, metrics: [], sources: [] })
    try {
      const buildFingerprint = build && await sha256(buildHistoryScopeInput(build))
      const modelScope = await sha256(JSON.stringify([connection.baseUrl, connection.model, buildFingerprint ?? null, realm, allowed ?? null]))
      const tradeScope = trade && await sha256(JSON.stringify(trade))
      if (controller !== task) return
      task.signal.throwIfAborted()
      // Keep completed quotes in the transcript, but only reuse them as model context for the same live sample.
      const availableTurns = saved.turns.filter((turn) => tradeHistoryMatches(turn, tradeScope))
      const completed = availableTurns.map(({ question, modelScope, text, metrics }) => ({
        question, modelScope, result: { status: 'answered' as const, text, sources: [],
          metrics: metrics.map((metric) => ({ ...metric, source: 'PoB2' as const })) },
      }))
      let quoted: TradeEvidence | undefined
      const result = await runAgentLoop({
        workflow,
        question: { text, build }, language: props.language(), provider: createStreamingProvider(connection),
        calculate: async (input) => ({ success: true, data: await host.call('build.calculate', input, { timeout: 0 }) as CalcResult }),
        history: modelHistory(completed, modelScope), guide, knowledge, signal: task.signal,
        readTradeResults: () => {
          if (!trade) return undefined
          quoted = trade
          return { source: 'PoE2 trade', ...trade }
        },
        publishStage: (stage) => { if (controller === task && !task.signal.aborted) status.set(stage) },
        publishText: (text) => { if (controller === task && !task.signal.aborted) draft.set(text.replace(/\[\[metric:[^\]]*(?:\]\]|$)/g, '…')) },
      })
      if (controller !== task) return
      const final = task.signal.aborted ? failure('timeout') : { ...result, trade: result.status === 'answered' ? quoted : undefined }
      usingLibrary = false
      answer.set(final)
      status.set('finished')
      if (final.status === 'answered') {
        const buildContext: HistoryBuild | undefined = build && buildFingerprint
          ? { name: build.name, revision: build.revision, fingerprint: buildFingerprint } : undefined
        const completedTurn = { question: text, text: final.text, modelScope, build: buildContext,
          metrics: final.metrics.map(({ metric, value }) => ({ metric, value })), sources: final.sources,
          trade: quoted, tradeScope: quoted || availableTurns.some((turn) => turn.tradeScope) ? tradeScope : undefined }
        if (await changeHistory('append', saved.sessionId, { turn: completedTurn })) {
          // Keep live capabilities out of serialized history and future model messages.
          if (final.actions?.length || final.comparisons?.length) savedReply.set(true)
          else { answer.set(null); turn.set(null) }
        }
      }
    } catch {
      if (controller === task) { answer.set(failure(task.signal.aborted ? 'timeout' : 'service-error')); status.set('finished') }
    } finally {
      clearTimeout(timeout)
      if (controller === task) controller = undefined
    }
  }

  async function compareAttachment(items: string[], code: string, slot: string, accepted: () => void) {
    const session = currentBuild()
    if (!session || busy() || controller || props.disabled()) return
    const name = props.buildName()
    const build = captureBuild(session, name)
    if (!build) return
    if (code) {
      if (items.length || code.length > MAX_AGENT_BUILD_CODE_LENGTH || !isPobBuildClipboard(code)) return
    } else if (!items.length || items.length > 3 || items.some(item => item.length > MAX_AGENT_ITEM_LENGTH || !isPobItemClipboard(item))
      || (items.length > 1 && !build.slots?.some(entry => entry.name === slot))) return
    const task = new AbortController()
    controller = task
    usingLibrary = false
    turn.set({ scope: scope(), realm: props.realm(), root: root(), question: code
      ? t('Compare builds', '对比构筑', '比較構築', '빌드 비교')
      : t('Compare equipment', '对比装备', '比較裝備', '장비 비교'), build: session, revision: build.revision, name })
    answer.set(null)
    localComparison.set(null)
    savedReply.set(false)
    status.set('pob')
    accepted()
    try {
      let result: AgentLocalComparison
      if (code) result = await compareAgentBuildCode(build, code, async request => ({
        success: true, data: await host.call('build.calculate', request, { timeout: 0 }) as CalcResult,
      }), task.signal)
      else if (items.length === 1) {
        const { compare } = snapshotEquipmentComparison(build.xml, build.revision, name)
        result = { kind: 'items', candidates: [(await compare(items[0], task.signal)).observed] }
      } else result = { kind: 'items', slot, candidates: await compareSnapshotEquipment(build.xml, build.revision, name, slot, items, task.signal) }
      if (controller === task && !task.signal.aborted) { localComparison.set(result); status.set('finished') }
    } catch {
      if (controller === task && !task.signal.aborted) { localComparison.set({ kind: 'error', reason: 'unavailable' }); status.set('finished') }
    } finally { if (controller === task) controller = undefined }
  }

  function cancel() {
    const task = controller
    if (!task) return
    // Do not allow late chunks, tool results or partial text into the conversation.
    controller = undefined
    task.abort()
    draft.set('')
    status.set('cancelled')
  }

  const replyText = () => {
    const final = answer()
    if (final?.status !== 'answered') return running() ? draft() : ''
    return renderVerifiedReply(final.text, final.metrics)
  }

  const errorText = () => {
    const result = answer()
    if (result?.status !== 'model-error' && status() !== 'invalid') return ''
    return modelErrorText(t, result?.status === 'model-error' ? result.reason : 'request-rejected')
  }

  const stale = () => {
    const current = turn()
    return current && (current.scope !== scope() || current.realm !== props.realm() || current.root !== root() || current.build !== currentBuild() || (current.build && current.revision !== props.revision()))
  }

  async function open(action: AgentAction) {
    const result = answer()
    const current = () => result === answer() && !stale() && !props.disabled()
    if (busy() || !current() || result?.status !== 'answered' || !result.actions?.includes(action)) return
    opening.set(true)
    openFailed.set(false)
    try { await props.openAction(action, current) }
    catch { if (current()) openFailed.set(true) }
    finally { opening.set(false) }
  }

  function toggleScope() {
    if (busy() || props.disabled() || !props.session()) return
    gameOnly.set(!gameOnly())
    authorize(undefined)
    answer.set(null)
    localComparison.set(null)
    turn.set(null)
    savedReply.set(false)
    status.set('idle')
  }

  cleanup(cancel)
  return { gameOnly, toggleScope, hasBuild: () => !!props.session(), buildSession: currentBuild, buildRevision: props.revision,
    comparisonSlots: () => captureBuild(currentBuild(), props.buildName())?.slots?.map(slot => slot.name) ?? [],
    compareAttachment, localComparison, buildName: props.buildName, modelSettings, ensureHistory, history, loadHistory, historyError, activeTitle, untitled,
    running, busy, disabled: props.disabled, status, turn, answer, stale, replyText, errorText, fingerprint,
    send, cancel, changeSession, root, authorize, realm: props.realm, savedReply, open, openFailed,
    connected: () => !modelSettings.busy() && typeof modelSettings.connection() !== 'string',
  }
}

export type AgentConversation = ReturnType<typeof createAgentConversation>

export function AgentScopeControl(props: { conversation: AgentConversation; t: Translate }) {
  const { conversation, t } = props
  return <If when={conversation.hasBuild()} else={<Caption value={t('Game question', '游戏问答', '遊戲問答', '게임 질문')} />}>
    <Action label={conversation.gameOnly()
      ? t('Game only ↔', '仅游戏问答 ↔', '僅遊戲問答 ↔', '게임 질문만 ↔')
      : conversation.buildName() + ' ↔'}
      accessibilityLabel={t('Switch question scope', '切换提问范围', '切換提問範圍', '질문 범위 전환')}
      selected={conversation.gameOnly()} disabled={conversation.busy() || conversation.disabled()} onPress={conversation.toggleScope} />
  </If>
}

export function AgentSessionControls(props: { t: Translate; conversation: AgentConversation; onChanged?: () => void; onBlockedChange?: (blocked: boolean) => void }) {
  const { t, conversation } = props
  const { history, activeTitle, untitled, busy, disabled, historyError, loadHistory } = conversation
  const showSessions = signal(false)
  const confirmingClear = signal<number | null>(null)
  const setConfirmingClear = (value: number | null) => { confirmingClear.set(value); props.onBlockedChange?.(value !== null) }
  const sessionLabel = (title: string) => t('Open conversation: ', '打开会话：', '開啟對話：', '대화 열기: ') + (title || untitled())
  async function changeSession(action: 'new' | 'switch' | 'clear', targetId?: number) {
    if (action === 'clear' && confirmingClear() !== history()?.sessionId) { setConfirmingClear(null); return }
    setConfirmingClear(null)
    if (await conversation.changeSession(action, targetId)) {
      showSessions.set(false)
      props.onChanged?.()
    }
  }
  return <View style={{ gap: 5 }}>
    <View style={row}>
      <Caption value={t('Current conversation: ', '当前会话：', '目前對話：', '현재 대화: ') + (activeTitle() || untitled())} />
      <Action label={t('New conversation', '新建会话', '新增對話', '새 대화')} disabled={busy() || disabled() || !history()?.turns.length}
        onPress={() => void changeSession('new')} />
      <Action label={t('Switch conversation', '切换会话', '切換對話', '대화 전환')} disabled={busy() || disabled() || !history()}
        selected={showSessions()} onPress={() => showSessions.set(!showSessions())} />
      <Action label={t('Clear conversation', '清空会话', '清除對話', '대화 지우기')} disabled={busy() || disabled() || !history()?.turns.length}
        onPress={() => setConfirmingClear(history()?.sessionId ?? null)} />
    </View>
    <If when={showSessions()}>
      <Scroll style={{ height: Math.min((history()?.sessions.length ?? 0) * 44, 150) }}>
        <View style={{ gap: 4 }}>{history()?.sessions.map(({ id, title }) =>
          <Action label={sessionLabel(title)} selected={history()?.sessionId === id} disabled={busy() || disabled()}
            onPress={() => void changeSession('switch', id)} />)}</View>
      </Scroll>
    </If>
    <If when={confirmingClear() !== null}>
      <View style={row}>
        <Caption value={t('Permanently clear this conversation?', '永久清空此会话？', '永久清除此對話？', '이 대화를 영구히 지울까요?')} />
        <Action label={t('Confirm clear', '确认清空', '確認清除', '지우기 확인')} disabled={busy() || disabled() || confirmingClear() !== history()?.sessionId} onPress={() => void changeSession('clear')} />
        <Action label={t('Keep conversation', '保留会话', '保留對話', '대화 유지')} onPress={() => setConfirmingClear(null)} />
      </View>
    </If>
    <If when={historyError()}>
      <View style={row}>
        <Caption value={t('Could not read or save conversation history.', '无法读取或保存会话历史。', '無法讀取或儲存對話歷史。', '대화 기록을 읽거나 저장할 수 없습니다.')} />
        <Action label={t('Reload conversations', '重新加载会话', '重新載入對話', '대화 다시 불러오기')} disabled={busy()} onPress={() => void loadHistory()} />
      </View>
    </If>
  </View>
}

export function AgentQuestions(props: { open: boolean; t: Translate; conversation: AgentConversation }) {
  const { t, conversation } = props
  const { history, busy, disabled, fingerprint } = conversation
  const question = signal('')
  const confirming = signal(false)
  let previousSession: number | undefined
  effect(() => {
    if (props.open) conversation.ensureHistory()
    const current = history()?.sessionId
    if (previousSession !== undefined && current !== previousSession) question.set('')
    previousSession = current
  })

  return <If when={props.open}>
    <View style={{ padding: 12, gap: 12, backgroundColor: '#131512' }}>
      <Caption value={t('Completed chats are saved locally. Questions and relevant tool results, including price summaries when used, are sent to the configured model.',
        '已完成对话保存在本机。问题与相关工具结果（含用到的报价汇总）会发送给所选模型。', '已完成的對話保存在本機。問題與相關工具結果（含用到的報價摘要）會傳送至所選模型。', '완료한 대화는 기기에 저장됩니다. 질문과 관련 도구 결과(사용한 가격 요약 포함)를 지정된 모델로 보냅니다.')} />
      <AgentSessionControls t={t} conversation={conversation} onChanged={() => question.set('')} onBlockedChange={confirming.set} />
      <If when={__SUPERPOE_NSH_MARKET__}>
        <AgentLibraryAccess t={t} realm={conversation.realm()} disabled={busy() || disabled() || conversation.gameOnly()} root={conversation.root()} select={value => { if (value !== conversation.root()) conversation.authorize(value) }} />
      </If>
      <AgentReply conversation={props.conversation} t={t} />
      <AgentTranscript turns={history()?.turns ?? []} fingerprint={fingerprint()} t={t} />
      <AgentQuestionInput conversation={props.conversation} t={t} value={question()} edit={question.set} blocked={confirming()} />
    </View>
  </If>
}

export function AgentQuestionInput(props: { conversation: AgentConversation; t: Translate; value: string; edit: (value: string) => void; blocked?: boolean; autoFocus?: boolean }) {
  const { t, conversation } = props
  const { busy, disabled, running, history, cancel, send } = conversation
  const items = signal<string[]>([])
  const code = signal('')
  const slot = signal('')
  const warning = signal(false)
  let field: InputRef | undefined
  let previousSession: number | undefined
  let previousBuild: ActiveBuildSession | null | undefined
  let previousRevision: number | undefined
  effect(() => {
    const session = history()?.sessionId
    const build = conversation.buildSession()
    const revision = conversation.buildRevision()
    if (previousSession !== undefined && session !== previousSession || previousBuild !== undefined && (build !== previousBuild || revision !== previousRevision)) {
      items.set([]); code.set(''); slot.set(''); warning.set(false)
    }
    previousSession = session
    previousBuild = build
    previousRevision = revision
  })
  const hasAttachment = () => !!code() || !!items().length
  const blocked = () => disabled() || busy() || props.blocked || warning() || (hasAttachment()
    ? !conversation.buildSession() || (items().length > 1 && !conversation.comparisonSlots().includes(slot()))
    : !history() || !props.value.trim() || props.value.trim().length > 1200)
  const submit = () => {
    if (blocked()) return
    if (hasAttachment()) void conversation.compareAttachment(items(), code(), slot(), () => { items.set([]); code.set(''); slot.set(''); warning.set(false) })
    else void send(props.value, () => props.edit(''))
  }
  const handlePaste = (event: { text: string; tooLarge: readonly unknown[] }) => {
    const value = event.text.trim()
    if (event.tooLarge.length) { warning.set(true); return }
    if (conversation.buildSession() && isPobBuildClipboard(value)) {
      if (value.length > MAX_AGENT_BUILD_CODE_LENGTH) { warning.set(true); return }
      code.set(value); items.set([]); slot.set(''); warning.set(false); return
    }
    if (conversation.buildSession() && isPobItemClipboard(value)) {
      if (value.length > MAX_AGENT_ITEM_LENGTH || items().length >= 3) { warning.set(true); return }
      code.set(''); items.set([...items(), value]); warning.set(false); return
    }
    field?.insertText(event.text)
  }
  return <View style={{ gap: 5 }}>
    {items().map((item, index) => <View style={row}>
      <Caption value={t('Item: ', '装备：', '裝備：', '장비: ') + (item.split(/\r?\n/)[1] || String(index + 1))} />
      <Action label={t('Remove item', '移除装备', '移除裝備', '장비 제거')} disabled={running()} onPress={() => { items.set(items().filter((_, position) => position !== index)); warning.set(false) }} />
    </View>)}
    <If when={code()}><View style={row}>
      <Caption value={t('PoB2 build to compare', '待对比的 PoB2 构筑', '待比較的 PoB2 構築', '비교할 PoB2 빌드')} />
      <Action label={t('Remove build code', '移除分享码', '移除分享碼', '빌드 코드 제거')} disabled={running()} onPress={() => { code.set(''); warning.set(false) }} />
    </View></If>
    <If when={items().length > 1}>
      <Caption value={t('Select a common comparison slot:', '请选择共同对比槽位：', '請選擇共用比較欄位：', '공통 비교 슬롯 선택:')} />
      <View style={row}>{conversation.comparisonSlots().map(name => <Action label={name} selected={slot() === name} disabled={running()} onPress={() => slot.set(name)} />)}</View>
    </If>
    <If when={warning()}><View style={row}>
      <Caption value={t('Paste up to three complete PoB items, one at a time, or a supported build code.', '请逐件粘贴最多三件完整 PoB 装备，或粘贴受支持的构筑码。', '請逐件貼上最多三件完整 PoB 裝備，或貼上支援的構築碼。', 'PoB 장비를 한 번에 하나씩 최대 세 개 붙여넣거나 지원되는 빌드 코드를 붙여넣으세요.')} />
      <Action label={t('Dismiss', '知道了', '知道了', '닫기')} onPress={() => warning.set(false)} />
    </View></If>
    <If when={hasAttachment() && props.value.trim()}><Caption value={t('Comparison runs locally; the typed question remains in the input.', '对比将在本地运行；输入的问题会保留在输入框中。', '比較將在本機執行；輸入的問題會保留在輸入框中。', '비교는 로컬에서 실행되며 입력한 질문은 유지됩니다.')} /></If>
    <View style={row}>
      <Input ref={value => { field = value }} accessibilityLabel={t('Question', '问题', '問題', '질문')}
        placeholder={conversation.buildSession() ? t('Ask, or paste a PoB2 item or build code', '提问，或粘贴 PoB2 装备 / 构筑码', '提問，或貼上 PoB2 裝備 / 構築碼', '질문하거나 PoB2 장비 / 빌드 코드 붙여넣기') : t('Ask about PoE2', '提问 PoE2 游戏知识', '提問 PoE2 遊戲知識', 'PoE2에 관해 질문')}
        value={props.value} onChange={({ value }) => props.edit(value)} onSubmit={submit} autoFocus={props.autoFocus} disabled={running()}
        pasteBehavior="report" onPaste={handlePaste} style={{ flexGrow: 1, minWidth: 90, minHeight: 34, padding: 7, borderWidth: 1, borderColor: '#514a39', borderRadius: 2, backgroundColor: '#0b0d0c', color: '#e0d5bf', fontSize: 13 }} />
      <Action label={hasAttachment() ? t('Compare', '开始对比', '開始比較', '비교') : t('Send question', '发送问题', '傳送問題', '질문 보내기')} disabled={blocked()} onPress={submit} />
      <If when={running()}><Action label={t('Cancel reply', '取消回复', '取消回覆', '답변 취소')} disabled={!running()} onPress={cancel} /></If>
    </View>
  </View>
}

export function AgentReply(props: { conversation: AgentConversation; t: Translate; compact?: boolean }) {
  const { t, conversation: { savedReply, open, openFailed, busy, disabled, turn, stale, running, status, errorText, replyText, answer, localComparison } } = props
  const localError = () => { const result = localComparison(); return result?.kind === 'error' ? result.reason : undefined }
  return <>
    <If when={turn() && !savedReply()}>
      <Caption value={t('Asked: ', '问题：', '問題：', '질문: ') + turn()?.question} />
      <If when={turn()?.build}><Caption value={t('Question snapshot: ', '问答快照：', '問答快照：', '질문 스냅샷: ') + turn()?.name + ' · r' + turn()?.revision} /></If>
    </If>
    <If when={stale()}><Caption value={t('The build or chat context changed. Ask again to use these actions.', '构筑或会话上下文已变更，请重新提问后操作。', '構築或對話環境已變更，請重新提問後操作。', '빌드 또는 대화 환경이 변경되었습니다. 다시 질문하세요.')} /></If>
    <If when={running()}><Caption value={status() === 'pob' ? t('Checking PoB2…', '正在查询 PoB2…', '正在查詢 PoB2…', 'PoB2 확인 중…') : status() === 'knowledge'
      ? t('Checking PoE2DB…', '正在查阅编年史…', '正在查閱編年史…', 'PoE2DB 확인 중…')
      : t('Waiting for model reply…', '正在接收模型回复…', '正在接收模型回覆…', '모델 답변 대기 중…')} /></If>
    <If when={status() === 'cancelled'}><Caption value={t('Reply cancelled.', '已取消回复。', '已取消回覆。', '답변을 취소했습니다.')} /></If>
    <If when={errorText()}><Caption value={errorText()} /></If>
    <If when={localComparison()}>
      <Caption value={t('Local comparison · not saved in conversation history', '本地对比 · 不保存到会话历史', '本機比較 · 不儲存至對話歷史', '로컬 비교 · 대화 기록에 저장되지 않음')} />
      <If when={localError()}><Caption value={localError() === 'invalid-build'
        ? t('Invalid build code or candidate calculation failed.', '构筑码无效或候选构筑计算失败。', '構築碼無效或候選構築計算失敗。', '빌드 코드가 잘못되었거나 후보 계산에 실패했습니다.')
        : t('PoB2 could not complete this comparison.', 'PoB2 无法完成对比。', 'PoB2 無法完成比較。', 'PoB2 비교를 완료하지 못했습니다.')} /></If>
      {(() => {
        const result = localComparison()
        if (result?.kind === 'build') return <View style={{ gap: 4 }}>{result.metrics.map(metric => <Caption value={metric.key + ': ' + metric.before.toFixed(2) + ' → ' + metric.after.toFixed(2) + ' (' + (metric.delta > 0 ? '+' : '') + metric.delta.toFixed(2) + ')'} />)}</View>
        if (result?.kind !== 'items') return null
        return <View style={{ gap: 5 }}>{result.candidates.map((candidate, index) => <View style={{ gap: 3 }}>
          <If when={candidate.status === 'equipment-error'}><Caption value={t('Candidate failed: ', '候选装备失败：', '候選裝備失敗：', '후보 실패: ') + (candidate.status === 'equipment-error' ? candidate.reason : '')} /></If>
          {candidate.status === 'equipment' && <View style={{ gap: 3 }}>
            <Caption value={(result.candidates.length > 1 ? String(index + 1) + '. ' : '') + candidate.evidence.itemName} />
            <If when={candidate.evidence.unsupportedModifiers > 0}><Caption value={t('Unsupported modifiers: ', '未识别词缀：', '未識別詞綴：', '미지원 속성: ') + candidate.evidence.unsupportedModifiers} /></If>
            {candidate.evidence.slots.map(entry => <View style={{ gap: 2 }}><Caption value={entry.label + (entry.replacedItem ? ' ← ' + entry.replacedItem : '')} />
              {entry.metrics.map(metric => <Caption value={metric.key + ': ' + metric.before.toFixed(2) + ' → ' + metric.after.toFixed(2) + ' (' + (metric.delta > 0 ? '+' : '') + metric.delta.toFixed(2) + ')'} />)}
            </View>)}
          </View>}
        </View>)}</View>
      })()}
    </If>

    <If when={!props.compact && answer()?.status === 'answered'}>
      <AgentReplyActions t={t} actions={answer()?.actions ?? []} comparisons={answer()?.comparisons ?? []}
        realm={turn()!.realm} root={turn()!.root} disabled={!!stale() || busy() || disabled()} open={action => void open(action)} />
      <If when={openFailed()}><Caption value={t('Could not open the draft.', '无法打开草稿。', '無法開啟草稿。', '초안을 열 수 없습니다.')} /></If>
    </If>
    <If when={!savedReply() && (replyText() || answer()?.metrics.length || answer()?.sources.length)}>
      <Scroll style={{ height: props.compact ? 88 : 150 }}><View style={{ gap: 5 }}>
        <If when={replyText()}><Caption value={replyText()} /></If>
        {answer()?.metrics.map(({ metric, value }) => <Caption value={'PoB2 · ' + metric + ': ' + historyMetricText(metric, value)} />)}
        <AgentSources sources={answer()?.sources ?? []} t={t} />
        <If when={answer()?.trade}>
          <AgentTradeEvidence evidence={answer()!.trade!} t={t} />
        </If>
      </View></Scroll>
    </If>
  </>
}
