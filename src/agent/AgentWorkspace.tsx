import {turnEvidence} from './toolReceiptNotice'
import {AnswerBlocks,RemovalSummary} from './AnswerBlocks'
import {validateBlocks} from './core/uiBlocks'
import { readPreferences } from './DeskPreferences'
import {SkillBreakdown} from './SkillBreakdown'
import { Fragment, lazy, Suspense, createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Camera, ArrowUp, Crosshair, ExternalLink, LoaderCircle, Settings, X } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { formatUiNumber, uiText } from '@/i18n/uiLocale'
import {ReferenceCard} from './KnowledgeLinks'
import {AnswerMarkdown} from './AnswerMarkdown'
import type { Language } from '@/i18n/translationLoader'
import { METRIC_DEFINITIONS } from '@/engine/attributeAnalysis'
import { EMPTY_AGENT_CONVERSATION, type AgentAction, type AgentBuildSnapshot, type AgentConversation, type AgentQuestion, type AgentTask } from '@/types/agent'
import { localizeSlotLabel } from '@/equipmentDifference/components/EquipmentDifferenceTooltip'
import { EquipmentEvidence, PastedEquipment, usePastedEquipment } from './AgentEquipment'
import {useWorkspaceEnabled} from './workspaceFlag'
import { AgentSessionControls } from './AgentSessionControls'
import './agent.css'

import type {ImageSpec,StorySlide} from '../types/agentProject'
import type {LabDraft} from './Lab'
const CaptureLab=lazy(()=>import('./CaptureLab'))

export function CaptureButton({image,className='secondary-command'}:{image:ImageSpec;className?:string}){
 const controls=useContext(AgentControls)
 const {lang}=useTranslation()
 const enabled=useWorkspaceEnabled()
 if(!controls||!enabled)return null
 const label=uiText(lang,'Capture for guide','截取讲解图','擷取講解圖','설명 이미지 캡처')
 return <button type="button" className={className} title={label} aria-label={label} onClick={e=>{e.stopPropagation();controls.capture(image)}}><Camera/></button>
}

export function AskAbout({subject,className='secondary-command'}:{subject:string;className?:string}){
 const controls=useContext(AgentControls)
 const {lang}=useTranslation()
 const enabled=useWorkspaceEnabled()
 if(!controls||!enabled)return null
 const label=uiText(lang,'Ask assistant','问助手','問助手','도우미에게 질문')
 return <button type="button" className={className} title={label+' · '+subject} onClick={e=>controls.reference(e.currentTarget,subject)}><Crosshair/><span>{label}</span></button>
}

const AgentControls = createContext<{ capture:(image:ImageSpec)=>void;reference:(button:HTMLButtonElement,subject:string)=>void; open: boolean; toggle: (button: HTMLButtonElement) => void } | null>(null)

export function AgentLauncher() {
  const agent = useContext(AgentControls)
  const { lang } = useTranslation()
  if (!agent) return null
  const label = uiText(lang, 'PoE2 assistant', 'PoE2 助手', 'PoE2 助手', 'PoE2 도우미')
  return <button type="button" className="icon-command poe-agent-launcher" title={label} aria-label={label}
    aria-expanded={agent.open} aria-controls={agent.open ? 'poe-agent' : undefined}
    onClick={(event) => agent.toggle(event.currentTarget)}><Crosshair /></button>
}

export function AgentWorkspace({ children,labs, owner,continueInDesk,buildName, comparisonSlots, getBuildSnapshot, onOpenSettings, onAction }: {
  labs?:Map<string,LabDraft>
  children: ReactNode
  owner?:string
  continueInDesk?:()=>void
  buildName?: string
  comparisonSlots?: string[]
  getBuildSnapshot: () => AgentBuildSnapshot | undefined
  onOpenSettings: () => void
  onAction: (action: AgentAction, task: AgentTask) => boolean | Promise<boolean>
}) {
  const { lang } = useTranslation()
  const bridge = window.pob2Agent
  const [capture,setCapture]=useState<{build:AgentBuildSnapshot;slide:StorySlide;key:string;owner?:string;session:string}>()
  const [open, setOpen] = useState(false)
  const [gameOnly, setGameOnly] = useState(false)
  const [conversation, setConversation] = useState<AgentConversation>(EMPTY_AGENT_CONVERSATION)
  const [subject,setSubject]=useState<{name:string;context?:string}>()
  const [text, setText] = useState('')
  const equipment = usePastedEquipment()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(false)
  const submittingRef = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const workspaceEnabled=useWorkspaceEnabled()
  useEffect(()=>{setCapture(undefined)},[owner,workspaceEnabled,conversation.sessionId])
  const handoff=useRef(continueInDesk)
  handoff.current=continueInDesk
  const snapshot = useRef(getBuildSnapshot)
  snapshot.current = getBuildSnapshot
  const running = conversation.tasks.find((task) => task.result.status === 'running')
  const slotRequired = equipment.items.length > 1 && !comparisonSlots?.includes(equipment.comparisonSlot)
  const l = (en: string, cn: string, tw: string, ko: string) => uiText(lang, en, cn, tw, ko)
  const title = l('PoE2 assistant', 'PoE2 助手', 'PoE2 助手', 'PoE2 도우미')
  const quickTasks = [
    { id: 'health', label: l('Build check', '构筑体检', '構築體檢', '빌드 점검') },
    { id: 'skill', label: l('Current skill', '查看当前技能', '查看目前技能', '현재 스킬 확인') },
  ] as const

  useEffect(() => {
    if (!bridge) return
    const receive = (value: AgentConversation) => {
      setConversation((current) => value.revision >= current.revision ? value : current)
    }
    const off = bridge.onConversation(receive)
    void bridge.getConversation().then(receive, () => setError(true))
    return off
  }, [bridge])

  useEffect(() => {
    if (!bridge) return
    let disposed=false
    let release:(()=>void)|undefined
    const offKnowledge = !workspaceEnabled?undefined:bridge.onKnowledgeQuery?.(async query => {
      const reader=await import('../knowledge/agentReader')
      if(disposed)return {items:[],error:'catalog_unavailable'}
      release=reader.releaseKnowledgeReader
      return reader.queryKnowledge(query)
    })
    const offSnapshot = bridge.onSnapshotRequested(() => snapshot.current())
    const offOpen = bridge.onOpenPanel(() => {
      if(handoff.current){setOpen(false);handoff.current();return}
      setOpen(true)
      input.current?.focus()
    })
    return () => {disposed=true;release?.();offKnowledge?.(); offSnapshot(); offOpen() }
  }, [bridge,workspaceEnabled])

  useEffect(() => {
    const sync = () => bridge?.updateContext({ workspaceEnabled,owner,buildName, comparisonSlots, language: lang, online:readPreferences(owner).online })
    sync()
    window.addEventListener('agent-preferences-changed',sync)
    return () => window.removeEventListener('agent-preferences-changed',sync)
  }, [bridge, workspaceEnabled,owner,buildName, comparisonSlots, lang])

  useEffect(() => {
    if (open) input.current?.focus()
  }, [open])

  const resetDraft = useRef(equipment.clear)
  resetDraft.current = equipment.clear
  useEffect(() => {
    setText('')
    setError(false)
    resetDraft.current()
    setSubject(undefined)
  }, [conversation.sessionId])

  useEffect(() => {
    if (open && log.current) log.current.scrollTop = log.current.scrollHeight
  }, [conversation.revision, open])

  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }

  const ask = async (question: string, items?: string[], comparisonCode?: string, quickTask?: AgentQuestion['quickTask']) => {
    if (submittingRef.current || running || !bridge || (!question.trim() && !items?.length && !comparisonCode)) return
    submittingRef.current = true
    setSubmitting(true)
    setError(false)
    if (!quickTask) setText('')
    try {
      const itemTexts = items?.length ? items : undefined
      const build=gameOnly?undefined:getBuildSnapshot()
      if(subject&&(!build||build.contextId!==subject.context)){if(!quickTask)setText(question);setError(true);return}
      const message=subject&&!quickTask?[subject.name,question.trim()].join(' ').trim():question.trim()
      const request:AgentQuestion={text:message,build,itemTexts,comparisonSlot:itemTexts&&itemTexts.length>1?equipment.comparisonSlot:undefined,comparisonCode,quickTask,
        ...(workspaceEnabled||subject?{policy:{mode:'auto' as const,online:readPreferences(owner).online,library:false,history:!subject && readPreferences(owner).history,goal:'balanced' as const,budget:0,currency:'divine' as const}}:{})}
      await bridge.ask(request)
      if(!quickTask)setSubject(undefined)
      if (itemTexts || comparisonCode) equipment.clear()
    } catch {
      if (!quickTask) setText((current) => current || question)
      setError(true)
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (equipment.tooLong || equipment.invalidCodeLength || slotRequired) return
    input.current?.focus()
    void ask(subject&&!text.trim()?l('Analyze this','请分析','請分析','분석해 주세요'):text, equipment.items, equipment.comparisonCode || undefined)
  }

  const cancel = (id: string) => {
    input.current?.focus()
    void bridge?.cancel(id).catch(() => setError(true))
  }

  const toggle = (button: HTMLButtonElement) => {
    trigger.current = button
    if (open) close()
    else setOpen(true)
  }

  if (!bridge) return children

  return <AgentControls.Provider value={{ open, toggle,capture:image=>{
    const build=getBuildSnapshot()
    if(!build||!workspaceEnabled||!conversation.sessionId)return
    const key=conversation.sessionId+'|'+build.contextId+'||'
    if((labs?.get(key)?.slides.length||0)>=250){window.alert('讲解已满 250 页，请先导出或整理页面');return}
    const title=image.kind==='tree'?'天赋路线':image.kind==='skills'?'技能与辅助':image.slots?.[0]||'全身装备'
    setCapture({build,key,owner,session:conversation.sessionId,slide:{image,id:crypto.randomUUID(),title,body:'',notes:'',version:'base'}})
  },reference:(button,name)=>{
    trigger.current=button
    setGameOnly(false)
    setError(false)
    setSubject({name:name.slice(0,160),context:getBuildSnapshot()?.contextId})
    setOpen(true)
    input.current?.focus()
  }} }>
    <div className="poe-agent-layout" data-agent-open={open}>
      {children}
      {capture&&capture.owner===owner&&capture.session===conversation.sessionId&&workspaceEnabled&&<Suspense fallback={null}><CaptureLab owner={owner} capture={capture.slide} build={capture.build} latest={getBuildSnapshot}
        draft={labs?.get(capture.key)} remember={d=>labs?.set(capture.key,d)} close={()=>setCapture(undefined)}/></Suspense>}
      {open && <aside id="poe-agent" className="poe-agent-panel" aria-label={title} onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) close()
      }}>
        <header className="poe-agent-heading">
          <Crosshair aria-hidden="true" />
          <div><h2>{title}</h2>{buildName ? <button className="poe-agent-scope" type="button" title={l('Switch question scope', '切换提问范围', '切換提問範圍', '질문 범위 전환')} aria-pressed={gameOnly} onClick={() => { equipment.clear(); setSubject(undefined); setGameOnly((value) => !value) }}>{gameOnly ? l('Game only', '仅游戏问答', '僅遊戲問答', '게임 질문만') : buildName} <span aria-hidden="true">↔</span></button> : <p>{l('No build open', '未打开构筑', '尚未開啟構築', '열린 빌드 없음')}</p>}</div>
          <div className="poe-agent-heading-actions">
            <button className="icon-command" type="button" onClick={onOpenSettings} aria-label={l('Assistant settings', '助手设置', '助手設定', '도우미 설정')} title={l('Assistant settings', '助手设置', '助手設定', '도우미 설정')}><Settings /></button>
            <button className="icon-command" type="button" onClick={close} aria-label={l('Close assistant', '关闭助手', '關閉助手', '도우미 닫기')}><X /></button>
          </div>
        </header>
        <AgentSessionControls bridge={bridge} conversation={conversation} lang={lang} disabled={submitting || Boolean(running)} onError={() => setError(true)} onFocusQuestion={() => input.current?.focus()} />

        <div className="poe-agent-log" ref={log} role="log" aria-label={l('Conversation', '对话', '對話', '대화')}>
          {!conversation.tasks.length && <div className="poe-agent-start">
            <p>{l('Ask about your build or a PoE2 mechanic.', '可以问这套构筑的数值，也可以问 PoE2 游戏机制。', '可以問這套構築的數值，也可以問 PoE2 遊戲機制。', '현재 빌드나 PoE2 게임 시스템을 질문하세요.')}</p>
          </div>}
          {conversation.tasks.map((task) => <AgentTurn key={task.id} task={task} lang={lang} onAction={onAction} />)}
          {!running && buildName && !gameOnly && !equipment.itemText && !equipment.comparisonCode && <div className="poe-agent-actions">
            {quickTasks.map(({ id, label }) => <button key={id} className="secondary-command" type="button" disabled={submitting} onClick={() => void ask(label, undefined, undefined, id)}>{label}</button>)}
          </div>}
        </div>

        {error && <p className="poe-agent-error" role="alert">{subject&&getBuildSnapshot()?.contextId!==subject.context?l('Build changed, select again','构筑已变化，请重新选择对象','構築已變化，請重新選擇','빌드가 변경되었습니다'):l('Unable to reach the assistant. Try again.', '助手暂不可用，请重试。', '助手暫時無法使用，請重試。', '도우미에 연결할 수 없습니다. 다시 시도하세요.')}</p>}
        {subject&&<div className="poe-agent-actions"><button className="secondary-command" type="button" onClick={()=>{setSubject(undefined);setError(false)}}>{subject.name} ×</button></div>}
        <form className="poe-agent-form" onSubmit={submit}>
          <PastedEquipment item={equipment} lang={lang} slots={comparisonSlots} />
          <input ref={input} value={text} maxLength={subject?1839:2000} onPaste={gameOnly ? undefined : equipment.paste} onChange={(event) => setText(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault()
            }}
            placeholder={gameOnly ? l('Ask about PoE2', '提问 PoE2 游戏知识', '提問 PoE2 遊戲知識', 'PoE2에 관해 질문') : equipment.itemText ? l('Ask about this item (optional)', '也可以问这件装备（可选）', '也可以問這件裝備（選填）', '이 장비에 관해 질문 (선택)') : l('Ask, or paste a PoB2 item or build code', '提问、粘贴 PoB2 装备或构筑码', '提問、貼上 PoB2 裝備或構築碼', '질문하거나 PoB2 장비 또는 빌드 코드 붙여넣기')}
            aria-label={l('Question', '问题', '問題', '질문')} />
          {running ? <button className="icon-command" type="button" onClick={() => cancel(running.id)} aria-label={l('Cancel request', '取消提问', '取消提問', '질문 취소')}><X /></button>
            : <button className="icon-command" type="submit" disabled={(!subject && !text.trim() && !equipment.itemText && !equipment.comparisonCode) || submitting || equipment.tooLong || equipment.invalidCodeLength || slotRequired} aria-label={equipment.itemText ? l('Try on equipment', '试穿装备', '試穿裝備', '장비 시험 착용') : l('Send question', '发送问题', '送出問題', '질문 보내기')}><ArrowUp /></button>}
        </form>
      </aside>}
    </div>
  </AgentControls.Provider>
}

export function AgentTurn({ task, lang, onReveal, suggest, snapshot, onAction, openPanel, onEntity,embedded,inspectOffer,compactSkill }: { onReveal?:()=>void; suggest?:(text:string)=>void; snapshot?:AgentBuildSnapshot; compactSkill?:boolean; inspectOffer?:(index:number)=>void; embedded?:boolean;onEntity?: (ref: import("../knowledge/catalog").EntityRef) => void;  task: AgentTask; lang: Language; onAction?: (action: AgentAction, task: AgentTask) => boolean | Promise<boolean>; openPanel?: () => Promise<void> }) {
  const l = (en: string, cn: string, tw: string, ko: string) => uiText(lang, en, cn, tw, ko)
  const { build, result } = task
  const [limit,reveal]=useState<number|undefined>(()=>embedded&&result.status==='running'&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:undefined)
  const length=result.status==='answered'?result.text.length:0
  const typing=length>0&&limit!==undefined
  useEffect(()=>{
    if(!typing)return
    const start=performance.now()
    const duration=Math.min(5000,length*19)
    const timer=setInterval(()=>{
      const elapsed=performance.now()-start
      reveal(elapsed>=duration?undefined:Math.ceil(length*elapsed/duration))
    },35)
    return ()=>clearInterval(timer)
  },[typing,length])
  const [localSource, setLocalSource] = useState('')
  const [sourceError, setSourceError] = useState(false)
  const [actionError, setActionError] = useState(false)
  const feedback = {
    cancelled: l('Request cancelled.', '已取消提问。', '已取消提問。', '질문을 취소했습니다.'),
    'needs-build': task.hasEquipment ? l('Open a build and paste the item again to try it on.', '打开构筑后，再粘贴这件装备进行试穿。', '開啟構築後，再貼上這件裝備試穿。', '빌드를 연 다음 장비를 다시 붙여넣으세요.') : l('Open a build to check its EHP.', '打开一套构筑后即可查看 EHP。', '開啟一套構築後即可查看 EHP。', 'EHP를 확인하려면 빌드를 여세요.'),
    unsupported: l('Set up a model to ask freely. Local “What is my EHP?” is available when a build is open.', '可在助手设置中配置模型来自由提问。打开构筑后，也可以直接查 EHP。', '可在助手設定中設定模型來自由提問。開啟構築後，也可以直接查 EHP。', '자유롭게 질문하려면 모델을 설정하세요. 열린 빌드의 EHP는 로컬로 확인할 수 있습니다.'),
    unavailable: l('PoB2 did not return the requested stats. Check the build and try again.', 'PoB2 未返回所需数值，请检查构筑后重试。', 'PoB2 未傳回所需數值，請檢查構築後重試。', 'PoB2에서 수치를 반환하지 않았습니다. 빌드를 확인하고 다시 시도하세요.'),
    'invalid-build-code': l('PoB2 could not calculate this build code.', 'PoB2 无法计算这份构筑分享码，请检查后重试。', 'PoB2 無法計算這份構築分享碼，請檢查後重試。', 'PoB2에서 이 빌드 코드를 계산할 수 없습니다.'),
    busy: l('The assistant is finishing the previous request. Try again in a moment.', '助手正在处理上一轮提问，请稍后重试。', '助手正在處理上一輪提問，請稍後重試。', '이전 질문을 처리 중입니다. 잠시 후 다시 시도하세요.'),
  }
  const progress = {
    model: l('Waiting for the model…', '正在等待模型回答…', '正在等待模型回答…', '모델 응답 대기 중…'),
    pob: l('Calculating with PoB2…', '正在通过 PoB2 计算…', '正在透過 PoB2 計算…', 'PoB2에서 계산 중…'),
    knowledge: l('Looking up PoE2DB…', '正在查阅 PoE2DB…', '正在查閱 PoE2DB…', 'PoE2DB 조회 중…'),
  }
  const failures = {
    'secure-storage': l('The saved API key could not be read. Check Assistant settings.', '无法读取已保存的 API Key，请检查助手设置。', '無法讀取已儲存的 API Key，請檢查助手設定。', '저장된 API 키를 읽을 수 없습니다. 도우미 설정을 확인하세요.'),
    auth: l('Model authentication failed. Check your API key.', '模型鉴权失败，请检查 API Key。', '模型驗證失敗，請檢查 API Key。', '모델 인증에 실패했습니다. API 키를 확인하세요.'),
    'endpoint-not-found': l('The model service returned HTTP 404. Check the address and model ID.', '模型服务返回 404，请核对服务地址和模型 ID。', '模型服務傳回 404，請核對服務位址與模型 ID。', '모델 서비스가 404를 반환했습니다. 주소와 모델 ID를 확인하세요.'),
    'request-rejected': l('The service rejected the request (HTTP 400 or 422). Test the model in Assistant settings.', '服务拒绝了请求（HTTP 400 或 422）。请到助手设置测试该模型。', '服務拒絕了請求（HTTP 400 或 422）。請到助手設定測試該模型。', '서비스가 요청을 거부했습니다(HTTP 400 또는 422). 도우미 설정에서 모델을 테스트하세요.'),
    'rate-limit': l('The model service is rate limited. Try again later.', '模型服务已限流，请稍后重试。', '模型服務已限流，請稍後重試。', '모델 호출 제한에 도달했습니다. 잠시 후 다시 시도하세요.'),
    'tool-calling': l('The model could not finish the tool call. Check compatibility in Settings.', '模型未能完成工具调用，可在助手设置中测试兼容性。', '模型未能完成工具呼叫，可在助手設定中測試相容性。', '모델의 도구 호출이 완료되지 않았습니다. 설정에서 호환성을 테스트하세요.'),
    'service-error': l('The model service did not return a usable answer. Check the model name and try again.', '模型服务未返回可用答复，请核对模型名后重试。', '模型服務未傳回可用答覆，請核對模型名稱後重試。', '모델이 유효한 답변을 반환하지 않았습니다. 모델명을 확인하세요.'),
    network: l('Unable to reach the model service. Check the address and connection.', '无法连接模型服务，请检查服务地址和网络。', '無法連線至模型服務，請檢查服務地址和網路。', '모델 서비스에 연결할 수 없습니다. 주소와 연결을 확인하세요.'),
    timeout: l('The answer timed out. Try a shorter question or try again.', '等待回答超时，可以缩短问题后重试。', '等待回答逾時，可以縮短問題後重試。', '응답 시간이 초과되었습니다. 질문을 줄여 다시 시도하세요.'),
  }
  const view:import('./core/uiBlocks').EvidenceView|undefined=result.status==='answered'||result.status==='model-error'?result:result.status==='running'?result.preview:undefined
  const selectedMetrics=view&&validateBlocks(view.ui,view)?.find(b=>b.type==='MetricCard')?.evidence
  const metrics = view?selectedMetrics?selectedMetrics.flatMap(id=>view.metrics.find(m=>m.metric===id)??[]):view.metrics:result.status === 'complete' ? [result.evidence] : result.status === 'model-error' ? result.metrics : []
  const sources = result.status === 'answered' || result.status === 'model-error' ? result.sources.filter(s=>!embedded||s.url!==result.offers?.url) : []
  const actions = result.status === 'answered' || result.status === 'model-error' || result.status === 'build-check' ? result.actions ?? [] : []
  const metricValue = (key: string, value: number) => `${formatUiNumber(value, lang, { maximumFractionDigits: 1 })}${METRIC_DEFINITIONS.find(({ key: metric }) => key === metric)?.unit === 'percent' ? '%' : ''}`
  const equipmentFailures = {
    'invalid-item': l('PoB2 could not read this item. Copy it again from PoB2.', 'PoB2 无法识别这件装备，请从 PoB2 重新复制。', 'PoB2 無法識別這件裝備，請從 PoB2 重新複製。', 'PoB2에서 장비를 다시 복사하세요.'),
    'no-valid-slot': l('This build has no compatible active slot for the item.', '当前构筑没有适合这件装备的启用槽位。', '目前構築沒有適合這件裝備的啟用欄位。', '이 장비를 장착할 활성 슬롯이 없습니다.'),
    'unsupported-slot': l('PoB2 did not return a compatible slot comparison.', 'PoB2 未返回可用的槽位对比。', 'PoB2 未傳回可用的欄位比較。', 'PoB2에서 비교 가능한 슬롯을 반환하지 않았습니다.'),
    'calculation-failed': l('PoB2 could not finish the try-on. Try again.', 'PoB2 未能完成试穿，请重试。', 'PoB2 未能完成試穿，請重試。', 'PoB2 장비 시험 착용을 완료하지 못했습니다. 다시 시도하세요.'),
  }
  const openSource = (url: string) => {
    setSourceError(false)
    void (window.pob2Agent ?? window.pob2AgentQuick)?.openSource(url).catch(() => setSourceError(true))
  }

  const receipt=turnEvidence(result)
  const notice=receipt&&{
    login:l('Trade login required.','集市需要登录或网站验证。','市集需要登入或網站驗證。','거래소 로그인이 필요합니다.'),
    rate_limit:l('Trade rate limit reached.','集市限流，未取得新报价。','市集限流，未取得新報價。','거래소 요청 한도에 도달했습니다.'),
    empty:l('No matches for the tested filters.','本次筛选条件下没有匹配商品。','本次篩選條件下沒有符合的商品。','조회한 조건에 맞는 상품이 없습니다.'),
    draft:l('Filters only. No live search.','仅生成筛选条件，未查询官方集市，无法判断是否有货。','僅產生篩選條件，未查詢官方市集。','필터만 생성했습니다. 거래소 조회는 하지 않았습니다.'),
    unverified:l('No verified equipment trials.','尚无可核验的试穿结果。','尚無可核驗的試穿結果。','검증된 장비 비교 결과가 없습니다.'),
    budget:l('Query blocked by the budget.','查询超出预算或币种限制，已拦截。','查詢超出預算或幣種限制，已攔截。','예산 조건에 맞지 않아 조회가 차단되었습니다.'),
    pending:l('Some planned checks remain open.','部分计划中的检查尚未完成。','部分計畫中的檢查尚未完成。','계획한 확인 작업이 일부 남아 있습니다.'),
  }[receipt]
  function openReference({entity,url}:import('@/types/agent').AgentKnowledgeEvidence){
        if (!entity) openSource(url)
        else if (onEntity) onEntity(entity)
        else if (openPanel) void openPanel()
        else void import('../knowledge/agentReader').then(async ({queryKnowledge}) => {
          const row = (await queryKnowledge({op:'detail',ref:entity})).items[0]
          setLocalSource(row ? row.title + ' · ' + (row.summary || row.ref.id) : '引用已失效，请重新查询')
        })
        .catch(()=>setLocalSource(l('Entry unavailable','条目暂时不可用','條目暫時不可用','항목 없음')))
  }
  const slots={
    EquipmentComparison: <>{(result.status === 'equipment-comparison' ? [{ slotName: result.slotName, candidates: result.candidates.map((candidate) => ({ result: candidate, name: undefined })) }] : 'comparisons' in result ? result.comparisons ?? [] : []).map((comparison, group) => <section key={group} className="poe-agent-comparison">
      <small>{'operation' in comparison&&comparison.operation==='remove'?l('Independent removal trials','同一构筑 · 分别摘除','同一構築 · 分別摘除','개별 장비 제거'):l('Same baseline and slot', '同一构筑基线与槽位', '同一構築基準與欄位', '같은 빌드 기준 및 슬롯')} · {localizeSlotLabel(comparison.slotName || '', lang)} · {build?.name}</small>
      <RemovalSummary comparison={comparison} snapshot={snapshot}>
      {comparison.candidates.map(({ result: candidate, name }, index) => candidate.status === 'equipment'
        ? <div key={index}>{'operation' in comparison&&comparison.operation==='remove'&&name&&<strong>
          {l('Removed','摘除','摘除','제거')} {localizeSlotLabel(name,lang)}
          {comparison.removalPlans?.plans.filter(p=>p.removed===name).map(p=><span key={p.id}>{' · '}{l('Kept','保留','保留','유지')} {localizeSlotLabel(p.kept,lang)} · {p.item}
            {comparison.removalPlans?.preferred===p.id&&<small> · {l('Higher','较高','較高','우세')} {comparison.removalPlans.priority}</small>}</span>)}
        </strong>}<EquipmentEvidence evidence={candidate.evidence} lang={lang} /></div>
        : <p key={index} className="poe-agent-feedback">{name || l(`Candidate ${index + 1}`, `候选 ${index + 1}`, `候選 ${index + 1}`, `후보 ${index + 1}`)} · {equipmentFailures[candidate.reason]}</p>)}
      </RemovalSummary>
    </section>)}</>,
    MetricCard: <>{metrics.length > 0 && <div className="poe-agent-result">
      {metrics.map((entry) => {
        const definition = METRIC_DEFINITIONS.find(({ key }) => key === entry.metric)
        const label = definition?.label
        const labelText = label ? l(label.en, label.zhCN, label.zhTW, label.koKR) : maximumHitLabel(entry.metric, lang)
        return <div key={entry.metric} className="poe-agent-stat"><span>{labelText}</span><strong>{metricValue(entry.metric, entry.value)}</strong></div>
      })}
      <p>{build?.name} · {l(`Weapon set ${build?.weaponSet}`, `武器组 ${build?.weaponSet}`, `武器組 ${build?.weaponSet}`, `무기 세트 ${build?.weaponSet}`)}</p>
      <small>PoB2{metrics[0].version ? ` ${metrics[0].version}` : ''} · {build?.profileName || l('Current enemy settings', '当前敌人配置', '目前敵人設定', '현재 적 설정')}</small>
    </div>}</>,
    KnowledgeCard: <>{sources.length > 0 && <div className="poe-agent-sources" aria-label={l('Sources', '资料来源', '資料來源', '출처')}>
      {sources.map(s=><ReferenceCard key={s.url} source={s} open={()=>openReference(s)}/>)}
      {localSource && <small>{localSource}</small>}
      {sourceError && <small role="alert">{l('Unable to open the article.', '无法打开条目。', '無法開啟條目。', '문서를 열 수 없습니다.')}</small>}
    </div>}</>,
    ActionGroup: <>{actions.length > 0 && (onAction || openPanel) && <div className="poe-agent-actions">
      {onAction ? actions.map((action) => <button key={JSON.stringify(action)} className="secondary-command" type="button" onClick={() => {
        setActionError(false)
        void Promise.resolve().then(() => onAction(action, task)).then((ok) => { if (!ok) setActionError(true) }, () => setActionError(true))
      }}><ExternalLink aria-hidden="true" />{agentActionLabel(action, lang)}</button>) : <button type="button" className="secondary-command" onClick={() => void openPanel?.().catch(() => setActionError(true))}>{l('View actions in assistant', '在助手面板查看操作', '在助手面板查看操作', '도우미에서 작업 보기')}</button>}
      {actionError && <small role="alert">{l('Unable to open this result. Ask again with the current build.', '无法打开此结果，请用当前构筑重新提问。', '無法開啟此結果，請用目前構築重新提問。', '이 결과를 열 수 없습니다. 현재 빌드로 다시 질문하세요.')}</small>}
    </div>}</>,
  }
  return <article className="poe-agent-turn" data-typing={typing||undefined}>
    <p className="poe-agent-question">{task.question || (task.hasEquipment ? l('Try on pasted equipment', '试穿粘贴的装备', '試穿貼上的裝備', '붙여넣은 장비 시험 착용') : l('Compare with the pasted build', '对比粘贴的构筑', '比較貼上的構築', '붙여넣은 빌드와 비교'))}</p>
    {embedded&&<strong className="turn-byline">✦　PoE2 助手</strong>}
    {result.status === 'running' && <p className="poe-agent-feedback"><LoaderCircle aria-hidden="true" />{embedded?l('Thinking…','正在思考…','正在思考…','생각 중…'):result.progress?.phase==='search'?l('Searching trade…','正在查询官方集市…','正在查詢官方市集…','거래소 검색 중…'):result.progress?.phase==='trial'?l('Simulating equipment','正在试穿装备','正在試穿裝備','장비 비교 중')+' · '+result.progress.assessed:progress[result.stage ?? 'pob']}</p>}
    {result.status in feedback && <p className="poe-agent-feedback">{feedback[result.status as keyof typeof feedback]}</p>}
    {result.status === 'model-error' && <p className="poe-agent-feedback">{failures[result.reason]}</p>}
    {notice&&<p className="poe-agent-feedback" role="status">{notice}</p>}
    {typing&&<button className="ab-instant" onClick={()=>{reveal(undefined);onReveal?.()}}>{l('Show all','立即显示','立即顯示','모두 표시')}</button>}
    {result.status === 'answered' && <SkillBreakdown compact={compactSkill} text={result.text}><AnswerMarkdown limit={limit} sources={sources} open={openReference} offers={result.offers} inspect={inspectOffer} text={result.text.replace(/\[\[metric:(\w+)\]\]/g, (_match, key: string) => {
      const metric = result.metrics.find(({ metric }) => metric === key)
      return metric ? metricValue(key, metric.value) : l('unavailable', '暂无数值', '暫無數值', '수치 없음')
    })}/></SkillBreakdown>}
    {result.status === 'equipment-error' && <p className="poe-agent-feedback">{equipmentFailures[result.reason]}</p>}
    {result.status === 'build-check' && <section className="poe-agent-result">
      {result.health && <>
        <div className="poe-agent-stat"><span>EHP</span><strong>{result.health.ehp === null ? '—' : metricValue('TotalEHP', result.health.ehp)}</strong></div>
        <div className="poe-agent-try-on-stat"><span>{l('Skills counted in Full DPS', '计入完整 DPS 的技能', '計入完整 DPS 的技能', '전체 DPS에 포함된 스킬')}</span><strong>{result.health.fullDpsCount}</strong></div>
        {result.health.resistance.map(({ type, current, cap }) => <div className="poe-agent-try-on-stat" key={type}>
          <span>{METRIC_DEFINITIONS.find((metric) => metric.key === `${type}Resist`)?.label[lang === 'zh-rCN' ? 'zhCN' : lang === 'zh-rTW' ? 'zhTW' : lang === 'ko-KR' ? 'koKR' : 'en'] ?? type}</span>
          <strong>{current === null ? '—' : `${current}%`}{cap === null ? '' : ` / ${cap}%`}</strong>
          {current!==null&&cap!==null&&current<cap&&<small style={{color:'#ffc273'}}>{l('Gap','缺口','缺口','부족')} {formatUiNumber(cap-current,lang)}%</small>}
        </div>)}
        {result.health.maximumHits&&<details open>
           <summary>{l('Maximum hit by damage type','各类型单次最大承伤','各類型單次最大承傷','피해 유형별 최대 피격')}</summary>
           <p>{l('EHP estimates repeated hits. A single large hit can still be lethal.','EHP 反映连续受击下的生存能力。单次重击请看对应伤害类型的承伤上限，面板无法确定实际死因。','EHP 反映連續受擊的生存能力，單次傷害請看下方上限。','EHP와 단일 피격 한도는 다릅니다.')}</p>
           {Object.entries(result.health.maximumHits).map(([k,v])=><div key={k} className="poe-agent-try-on-stat"><span>{maximumHitLabel(k,lang)}</span><strong>{v==null?'—':formatUiNumber(v,lang)}</strong></div>)}
        </details>}
        {result.health.resources&&<details>
          <summary>{l('Resources and recovery','资源与回复','資源與回復','자원 및 회복')}</summary>
          {Object.entries({unreservedLife:l('Available life','可用生命','可用生命','사용 가능 생명력'),lifeRegen:l('Life regen/s','生命回复/秒','生命回復/秒','초당 생명력 재생'),unreservedMana:l('Available mana','可用魔力','可用魔力','사용 가능 마나'),manaRegen:l('Mana regen/s','魔力回复/秒','魔力回復/秒','초당 마나 재생'),spirit:l('Spirit','精魂','精魂','정신력')}).map(([key,label])=>{
           const values=result.health?.resources
           const n=values?.[key as keyof typeof values]
           return <div className="poe-agent-try-on-stat" key={key}><span>{label}</span><strong>{n==null?'—':formatUiNumber(n,lang)}</strong></div>
          })}
        </details>}
      </>}
      {result.skill && <>
        <strong>{result.skill.name}</strong>
        <div className="poe-agent-try-on-stat"><span>{l('Skill DPS', '技能 DPS', '技能 DPS', '스킬 DPS')}</span><strong>{result.skill.dps === null ? '—' : metricValue('TotalDPS', result.skill.dps)}</strong></div>
        <div className="poe-agent-try-on-stat"><span>{l('Average hit', '平均击中', '平均擊中', '평균 명중')}</span><strong>{result.skill.averageHit === null ? '—' : metricValue('AverageDamage', result.skill.averageHit)}</strong></div>
      </>}
      <small>PoB2 · {build?.name}{build?.profileName ? ` · ${build.profileName}` : ''}</small>
    </section>}
    {result.status === 'build-comparison' && <section className="poe-agent-result">
      <small>{build?.name} → {l('Pasted PoB2 build', '粘贴的 PoB2 构筑', '貼上的 PoB2 構築', '붙여넣은 PoB2 빌드')}</small>
      {result.detail && <details><summary>{l('Skills and equipment', '展开技能与装备', '展開技能與裝備', '스킬 및 장비')}</summary>
        {result.detail.map((side,i)=><details key={i} open><summary>{i?l('Reference','参考构筑','參考構築','비교'):build?.name} · {l('Weapon set','武器组','武器組','무기 세트')} {side.weapon}</summary>
          {[...side.skills,...side.equipment].map((line,n)=><div key={n}>{line}</div>)}</details>)}</details>}
      {result.reason && <small>DPS · {({
        basis:l('Select a damage basis','请先选择伤害口径','請先選擇傷害口徑','피해 기준 선택 필요'),
        contributors:l('Missing Full DPS contributions','至少一侧缺少有效的完整 DPS 贡献','缺少完整 DPS 貢獻','전체 DPS 기여 누락'),
        ambiguous:l('Multiple matching groups','参考构筑有多个匹配技能组','參考構築有多個匹配技能組','여러 스킬 그룹 일치'),
        missing:l('No matching group','未找到匹配的技能组','未找到匹配的技能組','일치하는 스킬 그룹 없음'),
        unverified:l('Skill result unverified','无法核实技能计算结果','無法核實技能計算結果','스킬 결과 확인 불가')
      })[result.reason]}</small>}
      {result.metrics.map(({ key, before, after, delta }) => <div key={key} className="poe-agent-try-on-stat">
        <span>{key === 'SkillDPS' ? (result.skill || '')+' DPS' : key === 'FullDPS' ? l('Full DPS', '完整 DPS', '完整 DPS', '전체 DPS') : key === 'TotalEHP' ? 'EHP' : METRIC_DEFINITIONS.find((metric) => metric.key === key)?.label[lang === 'zh-rCN' ? 'zhCN' : lang === 'zh-rTW' ? 'zhTW' : lang === 'ko-KR' ? 'koKR' : 'en'] ?? maximumHitLabel(key, lang)}</span>
        <strong data-change={Math.sign(delta)}>{formatUiNumber(delta, lang, { maximumFractionDigits: 1, signDisplay: 'exceptZero' })}</strong>
        <small>{metricValue(key, before)} → {metricValue(key, after)}</small>
      </div>)}
      <small>PoB2{result.version ? ` ${result.version}` : ''} · {l('Both builds use Combat mode and the current build’s calculation settings. Each keeps its own skills and weapon set.', '两套构筑共用当前构筑的计算配置，以战斗模式计算，保留各自的技能和武器组。', '兩套構築共用目前構築的計算設定，以戰鬥模式計算，保留各自的技能與武器組。', '두 빌드에 현재 빌드의 계산 설정과 전투 모드를 적용하고 각자의 스킬 및 무기 세트를 유지합니다.')}</small>
    </section>}
    {result.status === 'equipment' && <>
      {result.explanation && <p className="poe-agent-answer">{result.explanation}</p>}
      <EquipmentEvidence evidence={result.evidence} lang={lang} />
      <small className="poe-agent-try-on-context">PoB2{result.evidence.version ? ` ${result.evidence.version}` : ''} · {build?.name} · {l(`Weapon set ${build?.weaponSet}`, `武器组 ${build?.weaponSet}`, `武器組 ${build?.weaponSet}`, `무기 세트 ${build?.weaponSet}`)}{build?.profileName ? ` · ${build.profileName}` : ''}</small>
    </>}
    {typing||embedded&&result.status==='running'?null:view?<AnswerBlocks hideProgress={embedded} data={view} slots={slots} live={result.status==='running'} snapshot={snapshot} inspectOffer={result.status==='answered'?inspectOffer:undefined}/>:Object.entries(slots).map(([name,node])=><Fragment key={name}>{node}</Fragment>)}
    {!typing&&result.status==='answered'&&suggest&&!!result.suggestions?.length&&<div className="ab-suggestions">
      {result.suggestions.map(q=><button type="button" key={q} onClick={()=>suggest(q)}>↗ {q}</button>)}
    </div>}
  </article>
}

function agentActionLabel(action: AgentAction, lang: Language) {
  const l = (en: string, cn: string, tw: string, ko: string) => uiText(lang, en, cn, tw, ko)
  switch (action.kind) {
    case 'skill': return action.groupId ? l(`Skill group ${action.groupId}`, `技能组 ${action.groupId}`, `技能組 ${action.groupId}`, `스킬 그룹 ${action.groupId}`) : l('Open skills', '打开技能', '開啟技能', '스킬 열기')
    case 'analysis': return action.page === 'structure' ? l('Damage structure', '伤害结构', '傷害結構', '피해 구조') : l('Affix investment', '词缀收益', '詞綴收益', '속성 투자')
    case 'passive': return l(`Passive ${action.nodeId}`, `天赋 ${action.nodeId}`, `天賦 ${action.nodeId}`, `패시브 ${action.nodeId}`)
    case 'equipment': return action.slotName ? localizeSlotLabel(action.slotName, lang) : l('Open equipment', '打开装备', '開啟裝備', '장비 열기')
    case 'price-check': return l('Open price check', '打开查价', '開啟查價', '시세 확인 열기')
    case 'find-better': return l('Open Find Better', '打开找到更好', '開啟找到更好', '더 좋은 장비 찾기')
    case 'library': return l('Open library results', '打开仓库筛选', '開啟倉庫篩選', '보관함 검색 열기')
    case 'update': return l('Preview build update', '预览构筑更新', '預覽構築更新', '빌드 업데이트 미리보기')
  }
}

function maximumHitLabel(metric: string, lang: Language): string {
  const type = metric.replace(/MaximumHitTaken$/, '')
  const damageTypes = {
    Physical: ['物理', '物理', '물리'], Fire: ['火焰', '火焰', '화염'], Cold: ['冰霜', '冰霜', '냉기'],
    Lightning: ['闪电', '閃電', '번개'], Chaos: ['混沌', '混沌', '카오스'],
  }
  const name = damageTypes[type as keyof typeof damageTypes]
  return name ? uiText(lang, `${type} max hit`, `${name[0]}最大承伤`, `${name[1]}最大承傷`, `${name[2]} 최대 피격`) : metric
}
