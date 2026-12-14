import { cleanup, signal, View } from 'nsh'
import { currentWindow, Window } from 'nsh/desktop'
import { AgentQuestionInput, AgentReply, type AgentConversation } from './AgentQuestions'
import { AgentTranscript } from './AgentTranscript'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

const WINDOW_ID = 'agent-quick-question'

export function closeAgentQuickWindow() {
  Window.get(WINDOW_ID)?.close()
}

function QuickQuestion(props: {
  conversation: AgentConversation; t: Translate; buildName: () => string; continueInAssistant: () => void; closed: () => void
}) {
  const { t, conversation } = props
  const win = currentWindow()
  const question = signal('')
  cleanup(win.on('close', props.closed))
  const recent = () => conversation.history()?.turns.slice(-1) ?? []
  return <View style={{ flex: 1, padding: 10, gap: 5, backgroundColor: '#131512', borderWidth: 1, borderColor: '#665439' }}>
    <Caption value={t('Current conversation: ', '当前会话：', '目前對話：', '현재 대화: ') + (conversation.activeTitle() || conversation.untitled())} />
    <Caption value={props.buildName()
      ? t('Current build: ', '当前构筑：', '目前構築：', '현재 빌드: ') + props.buildName()
      : t('Game question', '游戏问答', '遊戲問答', '게임 질문')} />
    <If when={!conversation.connected()}>
      <Caption value={t('Set up the model in the main assistant first.', '请先在主助手里配置模型。', '請先在主助手設定模型。', '먼저 주 도우미에서 모델을 설정하세요.')} />
    </If>
    <If when={conversation.historyError()}>
      <Caption value={t('Open the main assistant to reload conversations.', '请打开主助手重新加载会话。', '請開啟主助手重新載入對話。', '주 도우미에서 대화를 다시 불러오세요.')} />
    </If>
    <AgentQuestionInput conversation={conversation} t={t} value={question()} edit={question.set} blocked={!conversation.connected()} autoFocus />
    <View style={row}>
      <Action label={t('Continue in assistant', '在助手中继续', '在助手中繼續', '도우미에서 계속')} onPress={() => { win.close(); props.continueInAssistant() }} />
      <Action label={t('Close quick question', '关闭快捷提问', '關閉快捷提問', '빠른 질문 닫기')} onPress={() => win.close()} />
    </View>
    <AgentReply conversation={conversation} t={t} compact />
    <If when={!conversation.turn()}>
      <AgentTranscript turns={recent()} fingerprint={conversation.fingerprint()} t={t} compact />
    </If>
  </View>
}

export function openAgentQuickWindow(options: Parameters<typeof QuickQuestion>[0]) {
  const existing = Window.get(WINDOW_ID)
  if (existing) { existing.focus(); return }
  options.conversation.ensureHistory()
  const window = Window.open(() => <QuickQuestion {...options} />, {
    id: WINDOW_ID, kind: 'normal', level: 'floating', taskbar: false, activate: true,
    resizable: false, minimizable: false, maximizable: false, closeOnPress: true, closeOnEscape: true,
    title: options.t('SuperPoE2 Quick Question', 'SuperPoE2 快捷提问', 'SuperPoE2 快捷提問', 'SuperPoE2 빠른 질문'),
    defaultSize: { width: 520, height: 320 }, defaultPosition: 'center',
  })
  window.focus()
}
