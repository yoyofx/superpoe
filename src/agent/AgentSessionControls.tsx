import { useId, useRef, useState } from 'react'
import { MessageSquarePlus, Trash2 } from 'lucide-react'
import { uiText } from '@/i18n/uiLocale'
import type { Language } from '@/i18n/translationLoader'
import type { AgentChatBridge, AgentConversation } from '@/types/agent'

export function AgentSessionControls({ bridge, conversation, lang, disabled, onError, onFocusQuestion }: {
  bridge: AgentChatBridge
  conversation: AgentConversation
  lang: Language
  disabled: boolean
  onError: () => void
  onFocusQuestion: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const sessionToClear = useRef('')
  const [clearing, setClearing] = useState(false)
  const titleId = useId()
  const descriptionId = useId()
  const l = (en: string, cn: string, tw: string, ko: string) => uiText(lang, en, cn, tw, ko)
  const sessionLabel = l('Switch conversation', '切换会话', '切換對話', '대화 전환')
  const createLabel = l('New conversation', '新建会话', '新增對話', '새 대화')
  const clearLabel = l('Clear this conversation', '清空当前会话', '清空目前對話', '현재 대화 지우기')
  const unavailable = disabled || clearing || !conversation.sessionId
  const closeConfirmation = () => {
    dialog.current?.close()
    onFocusQuestion()
  }
  const confirmClear = async () => {
    if (unavailable) return
    setClearing(true)
    try {
      await bridge.clearConversation(sessionToClear.current)
    } catch {
      onError()
    } finally {
      setClearing(false)
      closeConfirmation()
    }
  }

  return <div className="poe-agent-session-controls">
    <select aria-label={sessionLabel} title={sessionLabel} value={conversation.sessionId} disabled={unavailable}
      onChange={(event) => void bridge.switchConversation(event.currentTarget.value).then(onFocusQuestion, onError)}>
      {!conversation.sessionId && <option value="">{l('Loading conversations…', '正在加载会话…', '正在載入對話…', '대화 불러오는 중…')}</option>}
      {conversation.sessions.map(({ id, title }) => <option key={id} value={id} title={title}>
        {title || l('Untitled conversation', '未命名会话', '未命名對話', '제목 없는 대화')}
      </option>)}
    </select>
    <button className="icon-command" type="button" title={createLabel} aria-label={createLabel} disabled={unavailable || !conversation.tasks.length}
      onClick={() => void bridge.newConversation().then(onFocusQuestion, onError)}><MessageSquarePlus /></button>
    <button className="icon-command" type="button" title={clearLabel} aria-label={clearLabel} disabled={unavailable || !conversation.tasks.length}
      onClick={() => {
        sessionToClear.current = conversation.sessionId
        dialog.current?.showModal()
      }}><Trash2 /></button>
    <dialog ref={dialog} className="poe-agent-clear-dialog confirm-dialog" role="alertdialog" aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault()
        if (!clearing) closeConfirmation()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        if (!clearing) closeConfirmation()
      }}>
      <h2 id={titleId}>{clearLabel}</h2>
      <p id={descriptionId}>{l('This clears the messages and memory for this conversation.', '这会清除当前会话的消息和记忆。', '這會清除目前對話的訊息和記憶。', '현재 대화의 메시지와 기억을 지웁니다.')}</p>
      <footer>
        <button type="button" className="secondary-command" disabled={clearing} onClick={closeConfirmation}>{l('Cancel', '取消', '取消', '취소')}</button>
        <button type="button" className="secondary-command danger-command" disabled={unavailable} onClick={() => void confirmClear()}>{l('Clear', '清空', '清空', '지우기')}</button>
      </footer>
    </dialog>
  </div>
}
