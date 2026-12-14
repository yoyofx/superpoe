import { cleanup, effect, host, Scroll, signal, View } from 'nsh'
import { currentWindow, displays, Window } from 'nsh/desktop'
import { AgentQuestionInput, AgentReply, AgentScopeControl, AgentSessionControls, type AgentConversation } from './AgentQuestions'
import { AgentTranscript } from './AgentTranscript'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

const WINDOW_ID = 'agent-quick-question'
type Placement = { display: string; position: { x: number; y: number }; size: { width: number; height: number } }
let opening: number | undefined
let nextOpening = 0

export function closeAgentQuickWindow() {
  opening = undefined
  Window.get(WINDOW_ID)?.close()
}

function QuickQuestion(props: {
  conversation: AgentConversation; t: Translate; buildName: () => string; continueInAssistant: () => void; closed: () => void
}) {
  const { t, conversation } = props
  const win = currentWindow()
  const question = signal('')
  const confirming = signal(false)
  let previousSession: number | undefined
  effect(() => {
    const current = conversation.history()?.sessionId
    if (previousSession !== undefined && current !== previousSession) question.set('')
    previousSession = current
  })
  cleanup(win.on('close', props.closed))
  const recent = () => conversation.history()?.turns.slice(-1) ?? []
  return <View style={{ flex: 1, padding: 10, backgroundColor: '#131512', borderWidth: 1, borderColor: '#665439' }}>
    <Scroll style={{ flex: 1, minHeight: 0 }}><View style={{ gap: 5 }}>
    <AgentScopeControl t={t} conversation={conversation} />
    <AgentSessionControls t={t} conversation={conversation} onChanged={() => question.set('')} onBlockedChange={confirming.set} />
    <If when={!conversation.connected()}>
      <Caption value={t('Configure a model in the main assistant to ask questions; local comparisons still work.', '提问前请在主助手配置模型；本地对比仍可使用。', '提問前請在主助手設定模型；本機比較仍可使用。', '질문하려면 주 도우미에서 모델을 설정하세요. 로컬 비교는 사용할 수 있습니다.')} />
    </If>
    <AgentQuestionInput conversation={conversation} t={t} value={question()} edit={question.set} blocked={confirming()} autoFocus />
    <View style={row}>
      <Action label={t('Continue in assistant', '在助手中继续', '在助手中繼續', '도우미에서 계속')} onPress={() => { win.close(); props.continueInAssistant() }} />
      <Action label={t('Close quick question', '关闭快捷提问', '關閉快捷提問', '빠른 질문 닫기')} onPress={() => win.close()} />
    </View>
    <AgentReply conversation={conversation} t={t} compact />
    <If when={!conversation.turn()}>
      <AgentTranscript turns={recent()} fingerprint={conversation.fingerprint()} t={t} compact />
    </If>
    </View></Scroll>
  </View>
}

export function openAgentQuickWindow(options: Parameters<typeof QuickQuestion>[0]) {
  const existing = Window.get(WINDOW_ID)
  if (existing) { existing.focus(); return }
  if (opening !== undefined) return
  options.conversation.ensureHistory()
  const request = ++nextOpening
  opening = request
  void (async () => {
    let placement: Placement | null = null
    try {
      const screens = displays().map(({ id, bounds, visibleBounds }) => ({ id, bounds, visibleBounds }))
      placement = await host.call<Placement | null>('agent.shortcut.placement', { displays: screens }, { timeout: 1000 })
    } catch { /* A missing display or host capability falls back to the system-centered window. */ }
    if (opening !== request) return
    opening = undefined
    const alreadyOpen = Window.get(WINDOW_ID)
    if (alreadyOpen) { alreadyOpen.focus(); return }
    const window = Window.open(() => <QuickQuestion {...options} />, {
      id: WINDOW_ID, kind: 'normal', level: 'floating', taskbar: false, activate: true,
      resizable: false, minimizable: false, maximizable: false, closeOnPress: true, closeOnEscape: true,
      title: options.t('SuperPoE2 Quick Question', 'SuperPoE2 快捷提问', 'SuperPoE2 快捷提問', 'SuperPoE2 빠른 질문'),
      defaultSize: placement?.size ?? { width: 520, height: 320 },
      defaultPosition: placement?.position ?? 'center', display: placement?.display,
    })
    window.focus()
  })()
}