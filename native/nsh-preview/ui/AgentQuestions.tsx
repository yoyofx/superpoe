import { agentWorkflow } from './agentWorkflow'
import { AgentLibraryAccess, AgentReplyActions } from './AgentReplyActions'
import type { EquipmentCollectionRoot, MarketRealm } from '@/types/market'
import { AgentTradeEvidence } from './AgentTradeEvidence'
import { tradeHistoryMatches, type TradeEvidence } from './agentTrade'
import { cleanup, effect, host, Scroll, signal, View } from 'nsh'
import { runAgentLoop } from '@/agent/core/agentLoop'
import { createPoe2dbKnowledge } from '@/agent/core/poe2dbKnowledge'
import { buildHistoryScopeInput, modelHistory } from '@/agent/core/modelHistory'
import { parseSkillGuide } from '@/agent/core/skills/parseSkillGuide'
import skillMarkdown from '@/agent/core/skills/SKILL.md'
import { parseEquipmentXml } from '@/engine/equipment'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { AgentAction, AgentBuildSnapshot, AgentContext, AgentModelFailure, AgentTaskResult } from '@/types/agent'
import type { CalcResult } from '@/types/calc'
import { AgentSources, AgentTranscript, historyMetricText, renderVerifiedReply, type HistoryBuild, type HistoryTurn, type HistoryView } from './AgentTranscript'
import { AgentModelConnection, createModelConnection, modelErrorText } from './AgentModelConnection'
import { createStreamingProvider } from './agentStreamingProvider'
import { Action, Caption, Field, row } from './controls'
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
  const savedReply = signal(false)
  const opening = signal(false)
  const openFailed = signal(false)
  const root = signal<EquipmentCollectionRoot | undefined>(undefined)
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
    const build = captureBuild(props.session(), props.buildName())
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
    const session = props.session()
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
    return current && (current.scope !== scope() || current.realm !== props.realm() || current.root !== root() || current.build !== props.session() || (current.build && current.revision !== props.revision()))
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

  cleanup(cancel)
  return { modelSettings, ensureHistory, history, loadHistory, historyError, activeTitle, untitled,
    running, busy, disabled: props.disabled, status, turn, answer, stale, replyText, errorText, fingerprint,
    send, cancel, changeSession, root, authorize, realm: props.realm, savedReply, open, openFailed,
    connected: () => !modelSettings.busy() && typeof modelSettings.connection() !== 'string',
  }
}

export type AgentConversation = ReturnType<typeof createAgentConversation>

export function AgentQuestions(props: { open: boolean; t: Translate; conversation: AgentConversation }) {
  const { t, conversation } = props
  const { modelSettings, history, activeTitle, untitled, busy, disabled, historyError, loadHistory, fingerprint } = conversation
  const question = signal('')
  const showSessions = signal(false)
  const confirmingClear = signal(false)
  const sessionLabel = (title: string) => t('Open conversation: ', '打开会话：', '開啟對話：', '대화 열기: ') + (title || untitled())
  effect(() => { if (props.open) conversation.ensureHistory() })

  async function changeSession(action: 'new' | 'switch' | 'clear', targetId?: number) {
    confirmingClear.set(false)
    if (await conversation.changeSession(action, targetId)) {
      question.set('')
      showSessions.set(false)
    }
  }

  return <If when={props.open}>
    <View style={{ padding: 10, gap: 6, backgroundColor: '#192536', borderRadius: 6 }}>
      <Caption value={t('Completed chats are saved locally. Questions and relevant tool results, including price summaries when used, are sent to the configured model.',
        '已完成对话保存在本机。问题与相关工具结果（含用到的报价汇总）会发送给所选模型。', '已完成的對話保存在本機。問題與相關工具結果（含用到的報價摘要）會傳送至所選模型。', '완료한 대화는 기기에 저장됩니다. 질문과 관련 도구 결과(사용한 가격 요약 포함)를 지정된 모델로 보냅니다.')} />
      <View style={row}>
        <Caption value={t('Current conversation: ', '当前会话：', '目前對話：', '현재 대화: ') + (activeTitle() || untitled())} />
        <Action label={t('New conversation', '新建会话', '新增對話', '새 대화')} disabled={busy() || disabled() || !history()?.turns.length}
          onPress={() => void changeSession('new')} />
        <Action label={t('Switch conversation', '切换会话', '切換對話', '대화 전환')} disabled={busy() || disabled() || !history()}
          selected={showSessions()} onPress={() => showSessions.set(!showSessions())} />
        <Action label={t('Clear conversation', '清空会话', '清除對話', '대화 지우기')} disabled={busy() || disabled() || !history()?.turns.length}
          onPress={() => confirmingClear.set(true)} />
      </View>
      <If when={showSessions()}>
        <Scroll style={{ height: Math.min((history()?.sessions.length ?? 0) * 44, 150) }}>
          <View style={{ gap: 4 }}>{history()?.sessions.map(({ id, title }) =>
            <Action label={sessionLabel(title)} selected={history()?.sessionId === id} disabled={busy() || disabled()}
              onPress={() => void changeSession('switch', id)} />)}</View>
        </Scroll>
      </If>
      <If when={confirmingClear()}>
        <View style={row}>
          <Caption value={t('Permanently clear this conversation?', '永久清空此会话？', '永久清除此對話？', '이 대화를 영구히 지울까요?')} />
          <Action label={t('Confirm clear', '确认清空', '確認清除', '지우기 확인')} onPress={() => void changeSession('clear')} />
          <Action label={t('Keep conversation', '保留会话', '保留對話', '대화 유지')} onPress={() => confirmingClear.set(false)} />
        </View>
      </If>
      <If when={historyError()}>
        <View style={row}>
          <Caption value={t('Could not read or save conversation history.', '无法读取或保存会话历史。', '無法讀取或儲存對話歷史。', '대화 기록을 읽거나 저장할 수 없습니다.')} />
          <Action label={t('Reload conversations', '重新加载会话', '重新載入對話', '대화 다시 불러오기')} disabled={busy()}
            onPress={() => void loadHistory()} />
        </View>
      </If>
      <AgentModelConnection settings={modelSettings} disabled={busy()} t={t} />
      <If when={__SUPERPOE_NSH_MARKET__}>
        <AgentLibraryAccess t={t} realm={conversation.realm()} disabled={busy() || disabled()} root={conversation.root()} select={value => { if (value !== conversation.root()) conversation.authorize(value) }} />
      </If>
      <AgentQuestionInput conversation={props.conversation} t={t} value={question()} edit={question.set} blocked={confirmingClear()} />
      <AgentReply conversation={props.conversation} t={t} />
      <AgentTranscript turns={history()?.turns ?? []} fingerprint={fingerprint()} t={t} />
    </View>
  </If>
}

export function AgentQuestionInput(props: { conversation: AgentConversation; t: Translate; value: string; edit: (value: string) => void; blocked?: boolean; autoFocus?: boolean }) {
  const { t, conversation } = props
  const { busy, disabled, running, history, cancel, send } = conversation
  const blocked = () => disabled() || busy() || !history() || props.blocked || !props.value.trim() || props.value.trim().length > 1200
  const submit = () => { if (!blocked()) void send(props.value, () => props.edit('')) }
  return <View style={row}>
    <Field label={t('Question', '问题', '問題', '질문')} value={props.value} onChange={props.edit} onSubmit={submit} disabled={running()} autoFocus={props.autoFocus} />
    <Action label={t('Send question', '发送问题', '傳送問題', '질문 보내기')} disabled={blocked()} onPress={submit} />
    <Action label={t('Cancel reply', '取消回复', '取消回覆', '답변 취소')} disabled={!running()} onPress={cancel} />
  </View>
}

export function AgentReply(props: { conversation: AgentConversation; t: Translate; compact?: boolean }) {
  const { t, conversation: { savedReply, open, openFailed, busy, disabled, turn, stale, running, status, errorText, replyText, answer } } = props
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
