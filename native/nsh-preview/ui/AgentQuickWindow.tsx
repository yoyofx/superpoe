import { cleanup, effect, host, Scroll, signal, View } from 'nsh'
import { currentWindow, displays, Window } from 'nsh/desktop'
import { AgentQuestionInput, AgentReply, AgentScopeControl, AgentSessionControls, type AgentConversation } from './AgentQuestions'
import { AgentTranscript } from './AgentTranscript'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'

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
  effect(() => win.set({ title: t('agent.superPoE2QuickQuestion') }))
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
      <Caption value={t('agent.configureAModelInTheMainAssistantToAsk')} />
    </If>
    <AgentQuestionInput conversation={conversation} t={t} value={question()} edit={question.set} blocked={confirming()} autoFocus />
    <View style={row}>
      <Action label={t('agent.continueInAssistant')} onPress={() => { win.close(); props.continueInAssistant() }} />
      <Action label={t('agent.closeQuickQuestion')} onPress={() => win.close()} />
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
      title: options.t('agent.superPoE2QuickQuestion'),
      defaultSize: placement?.size ?? { width: 520, height: 320 },
      defaultPosition: placement?.position ?? 'center', display: placement?.display,
    })
    window.focus()
  })()
}