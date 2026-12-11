import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Crosshair, PanelRightOpen, X } from 'lucide-react'
import { uiText } from '@/i18n/uiLocale'
import { EMPTY_AGENT_CONVERSATION, type AgentContext, type AgentConversation } from '@/types/agent'
import { AgentTurn } from './AgentWorkspace'
import { PastedEquipment, usePastedEquipment } from './AgentEquipment'
import { AgentSessionControls } from './AgentSessionControls'
import './agent.css'

export function AgentQuickQuestion() {
  const bridge = window.pob2AgentQuick
  const [context, setContext] = useState<AgentContext>({ language: 'en' })
  const [conversation, setConversation] = useState<AgentConversation>(EMPTY_AGENT_CONVERSATION)
  const [question, setQuestion] = useState('')
  const [gameOnly, setGameOnly] = useState(false)
  const equipment = usePastedEquipment()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const { buildName, language, comparisonSlots } = context
  const slotRequired = equipment.items.length > 1 && !comparisonSlots?.includes(equipment.comparisonSlot)
  const l = (en: string, cn: string, tw: string, ko: string) => uiText(language, en, cn, tw, ko)
  const current = conversation.tasks[conversation.tasks.length - 1]
  const running = conversation.tasks.find((task) => task.result.status === 'running')

  useEffect(() => {
    if (!bridge) return
    input.current?.focus()
    const receive = (value: AgentConversation) => setConversation((previous) => previous.revision <= value.revision ? value : previous)
    const offConversation = bridge.onConversation(receive)
    let contextEventReceived = false
    const offContext = bridge.onContext((value) => { contextEventReceived = true; setContext(value) })
    void bridge.getConversation().then(receive, () => setError(true))
    void bridge.getContext().then((value) => { if (!contextEventReceived) setContext(value) }, () => setError(true))
    return () => { offConversation(); offContext() }
  }, [bridge])

  const resetDraft = useRef(equipment.clear)
  resetDraft.current = equipment.clear
  useEffect(() => {
    setQuestion('')
    setError(false)
    resetDraft.current()
  }, [conversation.sessionId])

  if (!bridge) return null
  const submit = async () => {
    if (sending || running || equipment.tooLong || equipment.invalidCodeLength || slotRequired || (!question.trim() && !equipment.itemText && !equipment.comparisonCode)) return
    input.current?.focus()
    setSending(true)
    setError(false)
    setQuestion('')
    try {
      await bridge.ask(question.trim(), equipment.items.length ? equipment.items : undefined, equipment.items.length > 1 ? equipment.comparisonSlot : undefined, equipment.comparisonCode || undefined, gameOnly)
      equipment.clear()
    } catch {
      setQuestion((current) => current || question)
      setError(true)
    } finally { setSending(false) }
  }
  const cancel = (id: string) => {
    input.current?.focus()
    void bridge.cancel(id).catch(() => setError(true))
  }
  const close = () => void bridge.close().catch(() => setError(true))

  return <main className="poe-agent-panel poe-agent-quick" onKeyDown={(event) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    event.preventDefault()
    close()
  }}>
    <header className="poe-agent-heading">
      <Crosshair aria-hidden="true" />
      <div><h2>{l('Quick question', '快捷提问', '快捷提問', '빠른 질문')}</h2>{buildName ? <button className="poe-agent-scope" type="button" title={l('Switch question scope', '切换提问范围', '切換提問範圍', '질문 범위 전환')} aria-pressed={gameOnly} onClick={() => { equipment.clear(); setGameOnly((value) => !value) }}>{gameOnly ? l('Game only', '仅游戏问答', '僅遊戲問答', '게임 질문만') : buildName} <span aria-hidden="true">↔</span></button> : <p>{l('No build open', '未打开构筑', '尚未開啟構築', '열린 빌드 없음')}</p>}</div>
      <div className="poe-agent-heading-actions">
        <button className="icon-command" type="button" title={l('Continue in assistant', '在助手中继续', '在助手中繼續', '도우미에서 계속')} aria-label={l('Continue in assistant', '在助手中继续', '在助手中繼續', '도우미에서 계속')} onClick={() => void bridge.openPanel().catch(() => setError(true))}><PanelRightOpen /></button>
        <button className="icon-command" type="button" aria-label={l('Close', '关闭', '關閉', '닫기')} onClick={close}><X /></button>
      </div>
    </header>
    <AgentSessionControls bridge={bridge} conversation={conversation} lang={language} disabled={sending || Boolean(running)} onError={() => setError(true)} onFocusQuestion={() => input.current?.focus()} />
    <form className="poe-agent-form" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <PastedEquipment item={equipment} lang={language} slots={comparisonSlots} />
      <input ref={input} value={question} maxLength={2000} onPaste={gameOnly ? undefined : equipment.paste} onChange={(event) => setQuestion(event.target.value)} onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault()
      }} placeholder={gameOnly ? l('Ask about PoE2', '提问 PoE2 游戏知识', '提問 PoE2 遊戲知識', 'PoE2에 관해 질문') : equipment.itemText ? l('Ask about this item (optional)', '也可以问这件装备（可选）', '也可以問這件裝備（選填）', '이 장비에 관해 질문 (선택)') : l('Ask, or paste a PoB2 item or build code', '提问、粘贴 PoB2 装备或构筑码', '提問、貼上 PoB2 裝備或構築碼', '질문하거나 PoB2 장비 또는 빌드 코드 붙여넣기')} aria-label={l('Question', '问题', '問題', '질문')} />
      {running ? <button type="button" className="icon-command" onClick={() => cancel(running.id)} aria-label={l('Cancel request', '取消提问', '取消提問', '질문 취소')}><X /></button>
        : <button type="submit" className="icon-command" disabled={(!question.trim() && !equipment.itemText && !equipment.comparisonCode) || sending || equipment.tooLong || equipment.invalidCodeLength || slotRequired} aria-label={equipment.itemText ? l('Try on equipment', '试穿装备', '試穿裝備', '장비 시험 착용') : l('Send question', '发送问题', '送出問題', '질문 보내기')}><ArrowUp /></button>}
    </form>
    <div className="poe-agent-log" role="log">
      {current ? <AgentTurn task={current} lang={language} openPanel={bridge.openPanel} /> : <p className="poe-agent-start">{l('Ask about your build or a PoE2 mechanic.', '可以问构筑数值或 PoE2 游戏机制。', '可以問構築數值或 PoE2 遊戲機制。', '빌드나 PoE2 게임 시스템을 질문하세요.')}</p>}
    </div>
    {error && <p className="poe-agent-error" role="alert">{l('Unable to reach the assistant. Try again.', '助手暂不可用，请重试。', '助手暫時無法使用，請重試。', '도우미에 연결할 수 없습니다. 다시 시도하세요.')}</p>}
  </main>
}
