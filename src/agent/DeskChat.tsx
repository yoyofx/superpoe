import {ThinkingControl} from './ThinkingControl'
import {AllowReading} from '../knowledge/reading'
import {EntityIcon,SearchKnowledge,EntryName} from './KnowledgeLinks'
import {BuildPicker} from './BuildPicker'
import {requestsMarketPage} from './core/conversation'
import { applyTrialSteps } from './core/trialSteps'
import { treeFor } from './labSnapshot'
import { ConversationPlan } from './ConversationPlan'
import { Fragment } from 'react'
import { useDesigner,DesignCard } from './BuildDesigner'
import { isDesign,refineDesign } from './core/designer'
import { createPortal } from 'react-dom'
import { lazy, useMemo, Suspense, useLayoutEffect, useEffect, useRef, useState } from 'react'
import {
  Package, GitBranch, Presentation, Database, PanelLeft, PanelRight, Settings2, ArrowUpRight, History,
  HeartPulse,
  Shield,
  Route,
  Coins,
  ArrowUp,
  BookOpen,
  CircleStop,
  LoaderCircle,
  MessageSquarePlus,
  Search,
} from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { SessionList, metadata, forgetSession, nextSession } from './SessionList'
import { useTreeStore } from '@/store/treeStore'
import { AgentTurn } from './AgentWorkspace'
import { PastedEquipment, usePastedEquipment } from './AgentEquipment'
import {
  EMPTY_AGENT_CONVERSATION,
  type AgentBuildSnapshot,
  type AgentConversation,
  type AgentTask,
  type AgentQuestion,
} from '@/types/agent'
import { identity, type Entity, type EntityRef, type createCatalog } from '@/knowledge/catalog'
import { visible } from '@/knowledge/browse'
import type { ComponentProps } from 'react'
import { skillChoices } from './core/lab'
import { indexBuild } from '@/knowledge/buildInstances'
import { encodeXmlToCode } from '@/engine/buildCode'
import { bootKnowledge } from './core/bootKnowledge'
import { trialClient } from './trialClient'
import { temporaryBuild } from './labSnapshot'
import type { AgentProject } from '@/types/agentProject'
import { CaptureReview } from './CaptureReview'
import { Preferences, readPreferences, saveDepth } from './DeskPreferences'
import './desk.css'
import './conversationLayout.css'
import {BranchDiff,ResultPanel,TaskData,DesignBoard,type Section} from './ResultPanel'
import {SkillName} from './SkillBreakdown'
import {useResultText} from './resultText'
import {requestedBasis} from './core/conversation'
import {useTaskTabs,taskTitle,tabKey} from './TaskTabs'
import {revisedSlide} from './resultModels'
import {TurnEvidence,OfferBoard,preferredOffer,type Detail} from './TurnEvidence'
import {isShopping,slotsByName,refineShopping,resumeShopping,refineRoute} from './core/conversation'
const LibraryChooser = lazy(() => import('./LibraryChooser'))
type Intent = 'gear' | 'tree' | 'budget'
const shortcuts = [
  ['health', '构筑体检', HeartPulse],
  ['gear', '装备比较', Shield],
  ['tree', '天赋规划', Route],
  ['budget', '预算升级', Coins],
] as const
const Lab = lazy(() => import('./Lab'))

type LocalAnswer = { note?: string; query: string; hits: EntityRef[]; waiting?: string }
export interface DeskView {
  pure: boolean
  local?: LocalAnswer
  equipment?: Pick<ReturnType<typeof usePastedEquipment>, 'origins' | 'items' | 'comparisonCode' | 'comparisonSlot'>
  context?: string
  basis?: AgentBuildSnapshot['damageBasis']
  objects: string[]
  position?: number
  search: string
}
export interface DeskProps {
  owner?: string
  memory?: {
    views?: Map<string, DeskView>
    references?: Map<string, EntityRef[]>
    drafts: Map<string, string>
    pins: Map<string, AgentBuildSnapshot>
    labs: Map<string, import('./Lab').LabDraft>
  }
  openMarket?: () => void
  openSource?: (entryId: string, sourceKey: string) => void
  request?: number
  snapshot: () => AgentBuildSnapshot | undefined
  onAction: ComponentProps<typeof AgentTurn>['onAction']
  buildName?: string
}
export function DeskChat({
  owner,
  openMarket,
  openSource,
  memory,
  snapshot,
  onAction,
  buildName,
  catalog,
  attachment,
  consume,
  openEntity, renderEntry,
  settings, managePage,
}: DeskProps & {
  catalog?: ReturnType<typeof createCatalog>
  attachment?: EntityRef
  consume: () => void
  openEntity: (ref: EntityRef) => void
  renderEntry?:(row:Entity,jump:(row:Entity)=>void,back:(()=>void)|undefined,quote:(ref:EntityRef)=>void)=>React.ReactNode
  managePage:()=>void
  settings: () => void
}) {
  const bridge = window.pob2Agent
  const { lang } = useTranslation()
  const {l,label,fmt,locale}=useResultText()
  const [conversation, setConversation] = useState<AgentConversation>(EMPTY_AGENT_CONVERSATION)
  const [toolsVisible,toggleTools]=useState(false)
  const [choice,chooseOffer]=useState<Detail>()
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const [local, setLocal] = useState<LocalAnswer>()
  const views = useRef(memory?.views ?? new Map<string, DeskView>())
  const [activeView, activateView] = useState<string>()
  const [reading, setReading] = useState(false)
  const position = useRef<number>()
  const removed = useRef<string>()
  useEffect(() => {
    if (!catalog || !local?.waiting) return
    const hits = catalog
      .search(local.waiting)
      .filter(visible)
      .slice(0, 4)
      .map((row) => row.ref)
    setLocal({ query: local.query, hits })
  }, [local, catalog])
  const [error, setError] = useState('')
  const [pure, setPure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pinned, setPinned] = useState<AgentBuildSnapshot>()
  const labs = useRef(memory?.labs ?? new Map<string, import('./Lab').LabDraft>())
  const [lab, setLab] = useState<{
    keyId: string
    intent?: Intent
    build: AgentBuildSnapshot
    project?: AgentProject
  }>()
  const [pending, setPending] = useState<Intent | 'health' | 'question'>()
  const [importing, setImporting] = useState(false)
  const [code, setCode] = useState('')
  const [policy, setPolicy] = useState(() => readPreferences(owner))
  const [image, setImage] = useState<File>()
  const picker = useRef<HTMLInputElement>(null)
  const [prefs, setPrefs] = useState(false)
  const pins = useRef(memory?.pins ?? new Map<string, AgentBuildSnapshot>())
  const [model, setModel] = useState('')
  const [settingsReady,setSettingsReady]=useState(false)
  const drafts = useRef(memory?.drafts ?? new Map<string, string>())
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const [choosing, choose] = useState(false)
  const equipment = usePastedEquipment()
  const session = conversation.sessionId
  const [hideLeft,foldLeft]=useState(()=>window.innerWidth<1060)
  const [hideRight,foldRight]=useState(()=>window.innerWidth<1060)
  const [section,switchTo]=useState<Section>('result')
  const [board,placeBoard]=useState<HTMLDivElement|null>(null)
  const [wide,setWide]=useState(()=>window.innerWidth>=1060)
  useEffect(()=>{
    const resize=()=>{const next=window.innerWidth>=1060;if(next!==wide){setWide(next);foldLeft(!next);foldRight(!next)}}
    window.addEventListener('resize',resize)
    return ()=>window.removeEventListener('resize',resize)
  },[wide])
  const latest=conversation.tasks[conversation.tasks.length-1]
  const designer=useDesigner(JSON.stringify([owner,session]),activateDesign)
  const designEntries=designer.turns.filter(t=>t.ready).map(t=>({id:t.id,title:t.ready?.stages.length?'成长路线':'智能构筑',question:t.question,after:t.after}))
  const localCache=useRef(new Map<string,{id:string;answer:LocalAnswer;after?:string}[]>())
  const savedLocal=localCache.current.get(session)??[]
  const localKey=useMemo(()=>savedLocal.find(r=>r.answer===local)?.id??crypto.randomUUID(),[session,local?.query,activeView])
  useLayoutEffect(()=>{
    if(!local||activeView!==session||local.waiting||removed.current===session)return
    const rows=savedLocal.filter(r=>r.id!==localKey)
    localCache.current.set(session,[...rows.slice(-7),{id:localKey,answer:local,after:latest?.id}])
  },[session,local,activeView])
  for(const row of savedLocal)if(row.id!==localKey||!local)designEntries.push({id:row.id,title:'知识查询',question:row.answer.query,after:row.after})
  if(local&&activeView===session)designEntries.push({id:localKey,title:'知识查询',question:local.query,after:latest?.id})
  const panelSession=session?JSON.stringify([owner,session]):''
  const tabs=useTaskTabs(panelSession,conversation.tasks,designEntries)
  const selectedDesign=designer.turns.find(t=>t.id===tabs.active?.id)?.ready
  const localActive=!!local&&tabs.active?.id===localKey
  const panelLocal=localActive?local:savedLocal.find(r=>r.id===tabs.active?.id)?.answer
  const openResult=(id:string)=>{tabs.activate(id);switchTo('result');foldRight(false)}
  const selected=tabs.selected
  const boardTitle=taskTitle(selected)
  const latestOffers=latest && 'offers' in latest.result ? latest.result.offers : undefined
  const retryQuery = policy.history && latest?.build
    ? resumeShopping(conversation.tasks.slice(0,-1),latest.build,latest.question)
    : latest?.question || ''
  const oldSearch=latest?.result.status==='answered'&&!latest.result.workbench&&!latest.result.trace&&!latestOffers&&isShopping(retryQuery)&&!latest.hasEquipment&&
    !/^本轮未(授权|加载)/.test(latest.result.text)&&Object.values(slotsByName).some(r=>r.test(retryQuery))?latest:undefined
  const report=selected&&'offers' in selected.result&&selected.result.offers?.candidates.length?selected.result.offers:undefined
  const detail=report&&selected?{task:selected.id,index:choice?.task===selected.id?choice.index:Math.max(0,preferredOffer(report))}:undefined
  function inspect(d:Detail){
    openResult(d.task)
    chooseOffer(d)
    foldRight(false)
  }
  useLayoutEffect(()=>{
    switchTo(tabs.active?.title==='资料与证据'?'sources':'result')
    if(tabs.active&&wide)foldRight(false)
    setSearch('')
  },[tabs.active?.id])
  useEffect(()=>{if(!wide)foldRight(true)},[session])
  const [resume,queueResume]=useState<{session:string;question:string;context:string|undefined}>()
  const useBoard=!hideRight && !!boardTitle && !report
  const localJob=useRef<AbortController>()
  const viewGeneration=useRef(0)
  const openRequested=useRef<{text:string;prior?:string}>()
  useLayoutEffect(()=>()=>{openRequested.current=undefined},[session,owner])
  useEffect(()=>{
    const pending=openRequested.current
    if(!pending||!latest||latest.id===pending.prior||latest.result.status==='running')return
    openRequested.current=undefined
    if(latest.question!==pending.text||latest.result.status!=='answered'||latestOffers?.error||!latestOffers?.url||!latestOffers.league)return
    void bridge?.openSource(latestOffers.url).catch(()=>setError('未能打开本次官方搜索结果，请在报价卡中重试。'))
  },[latest,latestOffers,bridge])
  useLayoutEffect(()=>()=>{localJob.current?.abort()},[session,owner,pinned])
  useLayoutEffect(()=>{
    viewGeneration.current++
    setBusy(false)
    return ()=>{viewGeneration.current++}
  },[session,owner])
  const references = useRef(memory?.references ?? new Map<string, EntityRef[]>())
  const [refs, setRefs] = useState<EntityRef[]>([])
  const saved = useTreeStore((s) => s.savedBuilds)
  function updateRefs(next: EntityRef[]) {
    references.current.set(session, next)
    setRefs(next)
  }
  function attach(ref: EntityRef) {
    const row = catalog?.get(ref)
    if (!row || !visible(row)) return setError('引用已失效，请重新查询')
    const current = references.current.get(session) || []
    if (!current.some((r) => identity(r) === identity(ref))) {
      if (current.length >= 6) return setError('每次最多引用 6 条资料')
      updateRefs([...current, ref])
    }
    draft((drafts.current.get(session) || '').replace(/@[^@\s]*$/, ''))
    setError('')
    input.current?.focus()
  }
  const running = conversation.tasks.find((t) => t.result.status === 'running')
  const live = !tabs.pinned && running?.result.status==='running' ? running : undefined
  const viewed = live ?? selected
  const proof = viewed?.result.status==='running' ? viewed.result.preview : viewed?.result
  const links = proof && 'sources' in proof ? proof.sources : []
  const entries = [...new Map([...(panelLocal&&!live?panelLocal.hits:[]), ...links.flatMap(s=>s.entity?[s.entity]:[])].map(ref=>[identity(ref),ref])).values()]
  const [browse,setBrowse]=useState<{id:string;path:EntityRef[]}>()
  const viewId=live?.id ?? tabs.active?.id ?? ''
  const path=browse?.id===viewId ? browse.path : []
  const currentRef=path[path.length-1] ?? entries[0]
  const currentRow=currentRef && catalog?.get(currentRef)
  function showEntry(id:string,ref:EntityRef){
    if(!catalog?.get(ref))return openEntity(ref)
    tabs.activate(id)
    setSearch('')
    setBrowse({id,path:[ref]})
    switchTo('sources')
    foldRight(false)
  }
  const showEvidence=!!live || !!viewed || !!panelLocal
  const evidencePane=<div className="rp-reading" key={viewId}>
    {entries.length>0 && <nav aria-label={l('References','本轮资料','本輪資料','참고 자료')}>{entries.map(ref=>{
      const item=catalog?.get(ref)
      return <button key={identity(ref)} aria-pressed={!!currentRef&&identity(currentRef)===identity(ref)} onClick={()=>setBrowse({id:viewId,path:[ref]})}>
        <EntityIcon entity={ref}/>{item?<EntryName row={item} lang={lang}/>:ref.id}
      </button>
    })}</nav>}
    {currentRow && renderEntry ? <AllowReading.Provider value={!!model && policy.mode!=='local' && policy.online &&
      !hideRight && !running && viewed?.result.status==='answered' && !panelLocal}>
      {renderEntry(currentRow,
      row=>setBrowse({id:viewId,path:[...(path.length?path:[currentRow.ref]),row.ref]}),
      path.length>1?()=>setBrowse({id:viewId,path:path.slice(0,-1)}):undefined,attach)}</AllowReading.Provider>
      : currentRef ? <p>{l('Entry unavailable for this version','此版本的本地资料暂不可用','此版本的本機資料暫不可用','해당 버전 자료 없음')}</p> : null}
    {links.filter(s=>!s.entity).map((s,i)=><button key={i} onClick={()=>void bridge?.openSource(s.url).catch(fail)}><BookOpen/>{s.title} ↗</button>)}
    {!links.length&&!entries.length&&<p>{live?l('Waiting for sources…','正在等待本轮资料…','正在等候本輪資料…','자료 대기 중…'):l('No references this turn','本轮没有引用资料','本輪沒有引用資料','참고 자료 없음')}</p>}
  </div>

  function activateDesign(b:AgentBuildSnapshot){
    if(currentBuild?.contextId===b.contextId)return
    if(currentBuild)useBranch(b)
    else pin(b)
    equipment.clear();setPure(false);setRefs([]);chooseObjects([])
  }
  const designSessions=conversation.sessions.map(s=>{
    const title=designer.title(JSON.stringify([owner,s.id]))
    if(title)return {...s,title:'智能构筑 · '+title,local:true}
    if(s.title||s.running)return s
    const view=views.current.get(s.id)
    const query=(s.id===session?local:view?.local)?.query
    if(query)return {...s,title:query,local:true}
    const draft=drafts.current.get(s.id)?.trim()||pins.current.get(s.id)?.name
    const active=s.id===session&&activeView===session
    const attachments=active?equipment:view?.equipment
    if(draft||references.current.get(s.id)?.length||attachments?.items.length||attachments?.comparisonCode||view?.objects.length)
      return {...s,title:l('Draft','草稿','草稿','초안')+(pins.current.get(s.id)?.name?' · '+pins.current.get(s.id)?.name:''),local:true}
    return s
  }).filter(s=>s.title||s.running||metadata(s.id).title)
  const [recovering,recover]=useState(false)
  const locked = busy || recovering || !!running || designer.running
  const designCards=(after?:string)=>designer.turns.filter(t=>after?t.after===after:!t.after||!conversation.tasks.some(task=>task.id===t.after)).map(t=>
    <Fragment key={t.id}><DesignCard setPrices={q=>designer.setPrices(t,q)} turn={t} active={currentBuild?.contextId} activate={activateDesign} ask={s=>prepare(undefined,s)} quote={draft} stop={designer.stop} locked={locked}/>{t.ready&&<button className="rp-link" onClick={()=>openResult(t.id)}><PanelRight/>{l('View build details','查看构筑详情','查看流派詳情','빌드 상세 보기')}</button>}</Fragment>)
  const currentBuild = useMemo(() => (pure ? undefined : pinned || snapshot()), [pure, pinned, snapshot])
  const matchedBuild=saved.filter(b=>b.name===oldSearch?.build?.name&&b.importedBuildCode)
  const historic=matchedBuild.length===1?matchedBuild[0]:undefined
  async function repeatOffer(){
    if(!oldSearch||locked)return
    if(currentBuild){prepare(undefined,retryQuery);return}
    if(!historic?.importedBuildCode){prepare(undefined,retryQuery);return}
    const generation=viewGeneration.current
    setBusy(true)
    try{
      const b=await temporaryBuild(historic.importedBuildCode,historic.name)
      if(generation!==viewGeneration.current)return
      pin(b);setPure(false);setImporting(false)
      queueResume({session,question:retryQuery,context:b.contextId})
    }catch{setError('未能载入已保存的构筑，请重新选择构筑。');setImporting(true)}
    finally{setBusy(false)}
  }

  const scope = pure ? undefined : pinned?.name || buildName
  const [basis, setBasis] = useState<AgentBuildSnapshot['damageBasis']>()
  const choices = useMemo(
    () => (currentBuild ? skillChoices(currentBuild.xml, currentBuild.weaponSet) : []),
    [currentBuild],
  )
  const [objects, chooseObjects] = useState<string[]>([])
  const [showBuild, browseBuild] = useState(false)
  const instances = useMemo(() => {
    if (!scope) return
    const build = currentBuild
    return build ? indexBuild(build, catalog) : undefined
  }, [scope, currentBuild, catalog])
  const hits = instances && (search.trim() || showBuild) ? instances.search(search).slice(0, 12) : []
  useLayoutEffect(() => {
    if (activeView !== session) return
    const saved = views.current.get(session)
    setBasis(saved?.context === instances?.context ? saved?.basis : currentBuild?.damageBasis)
    chooseObjects(saved?.context === instances?.context ? (saved?.objects ?? []) : [])
    browseBuild(false)
  }, [instances?.context, session, activeView])
  const [slots, setSlots] = useState<string[]>([])
  const [matches, setMatches] = useState<Entity[]>([])
  useEffect(() => {
    if (!bridge) return
    const receive = (v: AgentConversation) => setConversation((prev) => (v.revision >= prev.revision ? v : prev))
    const off = bridge.onConversation(receive)
    void bridge.getConversation().then(receive, () => setError('会话加载失败'))
    return off
  }, [bridge])
  useEffect(() => {
    if(!bridge)return
    let current=true
    const update = () => {
      void bridge.getSettings().then(
        (s) => {if(current){setModel(s.model.model);setSettingsReady(true)}},
        () => {if(current){setSettingsReady(true);setError('模型设置读取失败，请在助手设置中检查连接。')}},
      )
    }
    update()
    window.addEventListener('agent-settings-updated', update)
    return () => {current=false;window.removeEventListener('agent-settings-updated', update)}
  }, [bridge])
  useLayoutEffect(() => {
    const saved = views.current.get(session)
    activateView(session)
    position.current = saved?.position
    setReading(position.current !== undefined)
    setLocal(saved?.local)
    setRefs(references.current.get(session) || [])
    setText(drafts.current.get(session) || '')
    setError('')
    setPinned(pins.current.get(session))
    equipment.restore(saved?.equipment)
    setCode('')
    setImage(undefined)
    setPending(undefined)
    setImporting(false)
    choose(false)
    setLab(undefined)
    setSearch(saved?.search ?? '')
    setPure(saved?.pure ?? false)
  }, [session])
  useEffect(() => {
    if (attachment && catalog && (!bridge || session)) {
      attach(attachment)
      consume()
    }
  }, [attachment, catalog, session])
  useEffect(() => {
  }, [
    model,
    pinned,
    pure,
    buildName,
    policy,
    catalog,
    equipment.items.join('\n'),
    equipment.comparisonCode,
    equipment.comparisonSlot,
  ])

  useLayoutEffect(() => {
    if (activeView !== session || removed.current === session) return
    const { origins, items, comparisonCode, comparisonSlot } = equipment
    views.current.set(session, {
      pure,
      local,
      search,
      position: position.current,
      objects,
      basis,
      context: instances?.context,
      equipment: { origins, items, comparisonSlot, comparisonCode },
    })
  })
  const followLatest=useRef<()=>void>()
  function scrollLatest() {
    position.current = undefined
    const saved = views.current.get(session)
    if (saved) saved.position = undefined
    setReading(false)
    followLatest.current?.()
  }
  useLayoutEffect(() => {
    const el = log.current
    if (!el || activeView !== session) return
    el.scrollTop=position.current??el.scrollHeight
    let frame=0
    let last=el.scrollTop
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
    function tick(){
      frame=0
      if(!el?.clientHeight||position.current!==undefined)return
      const gap=el.scrollHeight-el.clientHeight-el.scrollTop
      if(gap<=0)return
      el.scrollTop+=reduced.matches||gap<3?gap:Math.ceil(gap*.22)
      last=el.scrollTop
      if(last<el.scrollHeight-el.clientHeight-1)frame=requestAnimationFrame(tick)
    }
    function follow(){
      if(!frame&&position.current===undefined)frame=requestAnimationFrame(tick)
    }
    followLatest.current=()=>{
      // Clicking a focused control can scroll it into view before its scroll event arrives.
      last=el.scrollTop
      follow()
    }
    function remember(away:boolean){
      position.current=away?el!.scrollTop:undefined
      const saved=views.current.get(session)
      if(saved)saved.position=position.current
      setReading(away)
    }
    function scroll(){
      if(!el?.clientHeight)return
      if(el.scrollTop<last-1||position.current!==undefined){
        remember(el.scrollHeight-el.scrollTop-el.clientHeight>12)
      }
      last=el.scrollTop
    }
    function wheel(event:WheelEvent){if(event.deltaY<0&&el!.scrollTop>0)remember(true)}
    el.addEventListener('wheel',wheel,{passive:true})
    el.addEventListener('scroll',scroll)
    const resize=new ResizeObserver(follow)
    function observe(){
      resize.disconnect()
      resize.observe(el!)
      for(const child of el!.children)resize.observe(child)
      follow()
    }
    const changes=new MutationObserver(observe)
    changes.observe(el,{childList:true})
    observe()
    return ()=>{
      el.removeEventListener('wheel',wheel)
      el.removeEventListener('scroll',scroll)
      resize.disconnect()
      changes.disconnect()
      cancelAnimationFrame(frame)
      followLatest.current=undefined
    }
  }, [activeView, session])
  useEffect(() => {
    const timer = setTimeout(
      () => setMatches(search.trim() && catalog ? catalog.search(search.trim()).filter(visible).slice(0, 10) : []),
      160,
    )
    return () => clearTimeout(timer)
  }, [search, catalog])
  useEffect(() => {
    if (equipment.items.length) setSlots((pinned || snapshot())?.slots?.map((s) => s.name) || [])
  }, [equipment.items.length, pinned])
  const [branches,changeBranches]=useState<AgentBuildSnapshot[]>([])
  const recoveryKey=session?'superpoe.agent.resume.'+JSON.stringify([owner??null,session]):''
  const [remember,rememberDraft]=useState(false)
  const [requestedCopy,requestCopy]=useState<{key:string;original:AgentBuildSnapshot;plan:AgentProject['plans'][number]}>()
  const [redo,setRedo]=useState<AgentBuildSnapshot[]>([])
  useLayoutEffect(()=>{
    let live=true
    requestCopy(undefined);changeBranches([]);setRedo([]);rememberDraft(false);recover(false)
    if(!recoveryKey)return
    try{
      const raw=localStorage.getItem(recoveryKey)
      if(!raw)return
      const saved=JSON.parse(raw)
      if(!Array.isArray(saved)||!saved.length||saved.length>11)throw Error()
      recover(true)
      void Promise.all(saved.map(async item=>{
        const b=await temporaryBuild(item.code,item.name)
        return {...b,contextId:item.contextId||b.contextId,revision:item.revision??0,damageBasis:item.basis,configOverrides:item.configOverrides||{}}
      })).then(stack=>{
        if(!live)return
        const last=stack.pop()!
        changeBranches(stack);pins.current.set(session,last);setPinned(last);setPure(false);rememberDraft(true)
      }).catch(()=>{if(live)setError('无法恢复本机快照，请重新载入构筑')}).finally(()=>{if(live)recover(false)})
    }catch{setError('快照读取失败，请检查本机存储')}
    return ()=>{live=false}
  },[recoveryKey,session])
  useEffect(()=>{
    if(!remember||!recoveryKey||recovering||!pinned||pins.current.get(session)!==pinned)return
    try{
      localStorage.setItem(recoveryKey,JSON.stringify([...branches,pinned].map(b=>({code:encodeXmlToCode(b.xml),name:b.name,basis:b.damageBasis,contextId:b.contextId,revision:b.revision,configOverrides:b.configOverrides}))))
    }catch{rememberDraft(false);setError('未能保存最新快照，请检查本机存储空间')}
  },[branches,pinned,remember,recoveryKey,recovering,session])
  function dropRecovery(){
    try{if(recoveryKey)localStorage.removeItem(recoveryKey);rememberDraft(false)}
    catch{setError('本机快照未能删除')}
  }
  function useBranch(b:AgentBuildSnapshot){
    if(!currentBuild)return
    setRedo([])
    changeBranches(prev=>[...prev.slice(-9),{...currentBuild,damageBasis:basis}])
    pins.current.set(session,b)
    setPinned(b);equipment.clear()
    input.current?.focus()
  }
  function undoBranch(){
    const previous=branches[branches.length-1]
    if(!previous)return
    if(pinned)setRedo(prev=>[...prev,pinned])
    pins.current.set(session,previous);setPinned(previous)
    changeBranches(prev=>prev.slice(0,-1))
    equipment.clear()
  }
  function pin(build?: AgentBuildSnapshot) {
    changeBranches([]);setRedo([]);dropRecovery()
    if (build) pins.current.set(session, build)
    else pins.current.delete(session)
    setPinned(build)
  }
  function draft(value: string) {
    if(/@[^@\s]*$/.test(value)){switchTo('sources');foldRight(false)}
    setText(value)
    drafts.current.set(session, value)
  }
  const quoteEvidence=(value:string)=>{
    if(!wide)foldRight(true)
    draft(text?text+'\n'+value:value)
    requestAnimationFrame(()=>input.current?.focus())
  }
  const fail = () => setError('请求失败，请检查助手连接后重试。')
  const submittedDesign=useRef<{session:string;previous?:string;question:string}>()
  useEffect(()=>{
    const sent=submittedDesign.current
    if(!sent||sent.session!==session||!latest||sent.previous===latest.id||latest.result.status==='running')return
    if(latest.question!==sent.question||latest.result.status!=='answered'||latest.result.workbench!=='design'){
      submittedDesign.current=undefined
      return
    }
    if(locked)return
    submittedDesign.current=undefined
    continueWorkbench(latest)
  },[session,latest,locked])
  async function send(q: AgentQuestion) {
    if (!bridge || locked) return
    const generation=viewGeneration.current
    const current=()=>generation===viewGeneration.current
    setBusy(true)
    setLocal(undefined)
    setError('')
    try {
      if (equipment.origins.some(Boolean)) {
        const { checkPicked } = await import('./LibraryChooser')
        const valid=await checkPicked(equipment.origins,equipment.comparisonSlot)
        if(!current())return
        if (!valid)
          return setError('仓库装备已变更或移除，请重新选择。')
      }
      if (q.build && q.build.contextId !== (pinned || snapshot())?.contextId)
        return setError('构筑发生变化，请重新确认')
      scrollLatest()
      openRequested.current=(!model||policy.mode==='local')&&requestsMarketPage(q.text)?{text:q.text,prior:latest?.id}:undefined
      submittedDesign.current=q.quickTask?undefined:{session,previous:latest?.id,question:q.text}
      await bridge.ask(q)
      if(!current())return
      if (!q.quickTask) {
        updateRefs([])
        chooseObjects([])
        draft('')
        equipment.clear()
      }
    } catch {
      if(current()){submittedDesign.current=undefined;openRequested.current=undefined;fail()}
    } finally {
      if(current())setBusy(false)
    }
  }
  function continueWorkbench(task:AgentTask){
    if(task!==latest||task.result.status!=='answered'||locked)return
    const action=task.result.workbench
    if(action==='build'){
      draft(task.question)
      setPending('question')
      setImporting(true)
    }else if(action==='design'){
      const prior=designer.turns.slice().reverse().find(t=>t.ready?.builds.some(b=>b.contextId===currentBuild?.contextId))
      void designer.start((prior&&refineDesign(prior.input,task.question))||{text:task.question},task.id)
    }
  }
  function prepare(quickTask?: AgentQuestion['quickTask'], prompt?: string) {
    if (locked || equipment.tooLong || equipment.invalidCodeLength) return
    const questionText=(prompt||text).trim()
    localJob.current?.abort()
    if(!quickTask&&catalog&&currentBuild&&policy.mode==='local'&&!equipment.items.length&&!equipment.comparisonCode){
      const rune=/符文|增幅物/.test(questionText)
      if((/鞋|靴/.test(questionText)||rune&&/鞋|靴/.test(local?.query||''))&&(rune||/词缀|移速|火抗/.test(questionText))){
        const job=new AbortController()
        localJob.current=job
        const api=window.pob2Desktop
        setLocal({query:questionText,hits:[],note:'正在核对底材与词缀…'})
        draft('')
        void bootKnowledge(catalog,currentBuild,rune,api?trialClient(api,job.signal):undefined).then(answer=>{
          if(!job.signal.aborted)setLocal({query:questionText,...(answer||{hits:[],note:'缺少鞋子底材记录，无法判断词缀。'})})
        }).catch(()=>{if(!job.signal.aborted)setLocal({query:questionText,hits:[],note:'当前装备未能复算，未改动原构筑。'})})
        return
      }
    }
    if(bridge&&!settingsReady&&policy.mode!=='local')return setError('正在加载模型设置，请稍后再试。')
    const modelTurn=!!model&&policy.mode!=='local'&&!quickTask&&!equipment.items.length&&!equipment.comparisonCode
    if(!modelTurn){
    if(!currentBuild&&!quickTask&&!equipment.items.length&&!equipment.comparisonCode&&isShopping(questionText)){
      return setError(policy.mode==='local'?'仅本地模式无法搜索官方集市，请切换思考深度后再试。':'请先在助手设置中配置模型，再查询官方集市。')
    }
    const ordinal=questionText.match(/第([一二三四五六七八九1-9])(?:条|套|个方案)/)
    if(ordinal&&currentBuild?.contextId&&policy.history&&!quickTask){
      const originals=[currentBuild,...(/恢复|取消前/.test(questionText)?branches.slice().reverse():[])]
      const previous=conversation.tasks.slice().reverse().find(t=>originals.some(b=>b.contextId&&t.build?.contextId===b.contextId&&t.build?.revision===b.revision)&&t.result.status==='answered'&&t.result.project?.plans.length)
      const n=Number(ordinal[1])||'零一二三四五六七八九'.indexOf(ordinal[1])
      const plan=previous?.result.status==='answered'?previous.result.project?.plans[n-1]:undefined
      if(plan?.steps?.length&&plan.steps.every(s=>s.kind==='tree')){
        if(/另存|保存副本/.test(questionText)&&!/不要另存|不保存/.test(questionText)&&!equipment.items.length){
          requestCopy({plan,key:currentBuild.contextId,original:originals.find(b=>b.contextId===previous?.build?.contextId)!})
          draft('')
          return
        }
        if(/试穿|换上/.test(questionText)&&equipment.items.length){
          const gen=viewGeneration.current
          setBusy(true)
          void treeFor(currentBuild.xml).then(async tree=>{
            const trial=applyTrialSteps(currentBuild,plan.steps!,tree,new Map())
            const b=await temporaryBuild(encodeXmlToCode(trial.xml),'第 '+n+' 条临时方案')
            if(gen!==viewGeneration.current)return
            const next={...b,damageBasis:plan.groupId?('group:'+plan.groupId) as AgentBuildSnapshot['damageBasis']:currentBuild.damageBasis,configOverrides:currentBuild.configOverrides}
            changeBranches(prev=>[...prev.slice(-9),currentBuild])
            setRedo([])
            pins.current.set(session,next);setPinned(next)
            queueResume({session,question:questionText,context:next.contextId})
          }).catch(()=>{if(gen===viewGeneration.current)setError('无法重新载入所选分支，原构筑未变')}).finally(()=>{if(gen===viewGeneration.current)setBusy(false)})
          return
        }
      }
    }
    const priorDesign=designer.turns.slice().reverse().find(t=>t.ready?.builds.some(b=>b.contextId===currentBuild?.contextId))
    const revision=priorDesign&&priorDesign.after===latest?.id&&!quickTask&&!equipment.items.length&&!equipment.comparisonCode&&!objects.length&&!refs.length?refineDesign(priorDesign.input,questionText):undefined
    if(revision){
      draft('');setError('');setLocal(undefined)
      void designer.start(revision,latest?.id,questionText)
      requestAnimationFrame(scrollLatest)
      return
    }
    if(!quickTask&&isDesign(questionText)){
      const rows=objects.map(key=>instances?.rows.get(key))
      const items=[...equipment.items,...rows.flatMap(row=>currentBuild?.slots?.filter(s=>s.name===row?.position&&s.raw).map(s=>s.raw)||[])]
      if(items.length>1||equipment.comparisonCode)return setError('智能构筑请只指定一件核心装备。')
      const definitions=[...refs,...rows.flatMap(r=>r?.definition?[r.definition]:[])]
      const node=definitions.find(r=>r.kind==='passive')
      if(node&&node.version!=='1_0')return setError('核心天赋来自其他版本，请确认当前树上的节点编号。')
      const skill=definitions.find(r=>r.kind==='skill')?.id
      const unique=definitions.find(r=>r.kind==='unique')
      const name=unique&&catalog?.get(unique)?.name
      const autoSlot=/这双鞋|我的鞋/.test(questionText)?'Boots':/我的主手|这把武器/.test(questionText)?'Weapon 1':undefined
      const item=items[0]||(autoSlot?currentBuild?.slots?.find(s=>s.name===autoSlot)?.raw:undefined)
      const id=node?.id||rows.find(r=>r?.position.startsWith('天赋 '))?.position.split(' ')[1]
      setError('');setLocal(undefined);draft('');position.current=undefined
      void designer.start({text:name&&!item?questionText+' · 暗金 '+name:questionText,item,node:id,skill},latest?.id)
      requestAnimationFrame(scrollLatest)
      return
    }
    if(branches.length&&!pure&&/^(?:撤销|回退|恢复上一版|退回上一版|撤销上一步)[。！!]*$/.test(questionText)){
      undoBranch();draft('');return
    }
    if (!currentBuild && !quickTask && !equipment.items.length && !equipment.comparisonCode &&
        !/只查|只想了解|举例|机制|是什么|不用构筑|不需要构筑|通用/.test(questionText) &&
        /(?:天赋|加点).*(?:怎么加|提高|规划)|(?:剩|还有)\s*[一二三四五六七八九十\d]+\s*点|我为什么总被秒|我的(?:伤害|装备|构筑|DPS)|装备截图|天赋树截图/i.test(questionText)) {
      if(prompt)draft(prompt)
      setPending('question')
      setImporting(true)
      return
    }
    }
    if(pending==='question')setPending(undefined)
    if (quickTask && (equipment.items.length || equipment.comparisonCode)) return setError('请先完成当前比较或移除附件')
    const matches=Object.entries(slotsByName).filter(([name,r])=>slots.includes(name)&&(r.test(prompt||text)||equipment.items.every(raw=>r.test(raw.split('\n').slice(0,4).join(' ')))))
    const comparisonSlot=equipment.comparisonSlot||(equipment.items.length>1&&matches.length===1?matches[0][0]:undefined)
    if (equipment.items.length > 1 && (!comparisonSlot||!slots.includes(comparisonSlot))) return setError('无法确定唯一部位。请在问题里写明部位，例如「对比这两双鞋」或「试戴左戒」。')
    const supplied = prompt||text.trim()
    const previous = !modelTurn && policy.history && currentBuild?.contextId && !equipment.items.length && !equipment.comparisonCode
      ? conversation.tasks.slice(-6).reverse().find(task=>task.build?.contextId===currentBuild.contextId &&
          task.build?.revision===currentBuild.revision && task.build?.weaponSet===currentBuild.weaponSet &&
          task.result.status==='answered' && task.result.offers)
      : undefined
    const priorTurn = !modelTurn && policy.history && currentBuild?.contextId && latest?.build?.contextId===currentBuild.contextId &&
      latest.build.revision===currentBuild.revision && latest.build.weaponSet===currentBuild.weaponSet &&
      latest.result.status==='answered' && !equipment.items.length && !equipment.comparisonCode ? latest : undefined
    const resumed = priorTurn && currentBuild ? resumeShopping(conversation.tasks,currentBuild,supplied) : supplied
    const followup=modelTurn ? supplied : priorTurn?.result.status==='answered'&&priorTurn.result.project?.plans.length
      ? refineRoute(priorTurn.question,supplied)
      : resumed !== supplied ? resumed
      : previous && (previous===priorTurn || /报价|集市|神圣|崇高|混沌石|原条件/.test(supplied)) ? refineShopping(previous.question.split('\n')[0],supplied) : supplied
    const value = quickTask ? (quickTask === 'health' ? '构筑体检' : '查看当前技能') : followup
    if (!value && !equipment.items.length && !equipment.comparisonCode) return
    if (/<PathOfBuilding|[A-Za-z0-9_+/-]{160,}|(?:sk-|Bearer\s+)[\w-]{12,}|[A-Za-z]:\\|POESESSID\s*=/i.test(value))
      return setError('问题中含有构筑码、路径或敏感内容，请移除后再发送。构筑码可以通过「临时 BD」载入。')
    if (
      !bridge ||
      ((!model || policy.mode === 'local') &&
        !quickTask &&
        !equipment.items.length &&
        !equipment.comparisonCode &&
        !/ehp|有效生命/i.test(value))
    ) {
      const term = value
        .replace(/^(先在本地查|仅在本地查|只查本地|请问|查询|搜索|介绍一下|解释一下|什么是|what is )/i, '')
        .split(/的获取|的获得|如何|怎么|从哪里|是什么|[？?]/)[0]
        .trim()
        .slice(0, 100)
      scrollLatest()
      setSearch(term)
      if (!catalog) {
        setLocal({ query: value, hits: [], waiting: term || value })
        setError('')
        return
      }
      const hits = refs.length
        ? refs
        : catalog
            .search(term)
            .filter(visible)
            .slice(0, 4)
            .map((row) => row.ref)
      if (hits.some((r) => !catalog.get(r))) return setError('资料已变化，请重新选择引用')
      setLocal({ query: value, hits })
      setError('')
      requestAnimationFrame(scrollLatest)
      return
    }
    const rows = refs.map((r) => catalog?.get(r))
    if (rows.some((row) => !row || !visible(row))) return setError('资料版本已变化，请移除失效的引用')
    const selected = objects.map((key) => instances?.rows.get(key))
    if (selected.some((r) => !r)) return setError('已选对象发生变化，请重新选择')
    const { market, damage, ...requestPolicy } = policy
    const trials=conversation.tasks.slice().reverse().find(t=>currentBuild?.contextId&&t.build?.contextId===currentBuild.contextId&&t.build?.revision===currentBuild.revision&&t.build?.weaponSet===currentBuild.weaponSet&&t.result.status==='answered'&&t.result.skillTrials?.length)?.result
    const aliases=trials?.status==='answered'?trials.skillTrials?.flatMap(s=>{
      const choice=choices.find(c=>c.id===s.groupId)
      return choice&&choice.label.toLowerCase()!==s.name.toLowerCase()?[{...choice,label:s.name}]:[]
    })||[]:[]
    const requested=!modelTurn&&currentBuild?requestedBasis(value,[...choices,...aliases]):undefined
    if(requested==='ambiguous')return setError('有多个同名技能，请用技能组编号指定，例如「用 2 作为主技能」。')
    if(requested==='missing')return setError(/full\s*dps|完整\s*dps/i.test(value)
      ?'当前构筑快照的武器组没有可计入 Full DPS 的启用技能。请在技能页勾选计入完整 DPS，并确认工作台使用的是最新构筑。'
      :'当前武器组没有对应的启用技能，请核对技能名称。')
    if(requested)setBasis(requested)
    const question: AgentQuestion = {
      text: quickTask
        ? value
        : [
            value,
            ...selected.map((r) => '构筑对象 ' + r!.position + ' · ' + r!.label.slice(0, 80)),
            ...rows.map((row) => '引用资料 ' + (row!.zhCN || row!.name).slice(0, 80) + ' ' + identity(row!.ref)),
          ].join('\n'),
      policy: requestPolicy,
      activeDesign:!!currentBuild?.contextId&&designer.turns.some(t=>t.ready?.builds.some(b=>b.contextId===currentBuild.contextId)),
      quickTask,
      build: currentBuild ? { ...currentBuild, damageBasis: requested??basis } : undefined,
      itemTexts: equipment.items.length ? equipment.items : undefined,
      comparisonCode: equipment.comparisonCode || undefined,
      comparisonSlot,
    }
    if (question.text.length > 2000) return setError('问题和引用合计不能超过 2000 字')
    void send(question)
  }
  useEffect(()=>{
    if(!resume)return
    if(resume.session!==session){queueResume(undefined);return}
    if(locked||currentBuild?.contextId!==resume.context)return
    queueResume(undefined)
    prepare(undefined,resume.question)
  },[resume,session,locked,currentBuild])
  const browsePrices=!currentBuild&&!!model&&policy.mode!=='local'&&policy.online
  function start(intent: Intent | 'health') {
    if(browsePrices&&intent==='budget'){
      if(!text.trim())draft('请查官方集市，'+(policy.budget?'预算 '+policy.budget+' '+({divine:'神圣',exalted:'崇高',chaos:'混沌'}[policy.currency])+'，':'')+'帮我比较')
      input.current?.focus()
      return
    }
    if (!currentBuild) {
      setPending(intent)
      setImporting(true)
      return
    }
    setPending(undefined)
    if (model && policy.mode !== 'local') {
      prepare(undefined, {
        health: '结合当前构筑检查生存、各类最大承伤和回复，为什么我总被秒？',
        gear: '预算 3 神圣，这两双鞋哪双能补满火抗，又不掉伤害？',
        budget: '按我的预算搜索官方集市，哪些装备升级最值得买？',
        tree: '我还有 3 点天赋，怎么加能提高生存？',
      }[intent])
    } else if(intent==='health') prepare('health')
    else studio(undefined, undefined, intent)
  }
  function studio(project?: AgentProject, context?: string, intent?: Intent) {
    const build = pinned || snapshot()
    if (!build) return setImporting(true)
    if (context && context !== build.contextId) {
      const plans =
        project?.plans.filter(
          (p) =>
            p.steps?.length &&
            p.steps.every((s) => (s.kind === 'tree' ? !!s.version : s.kind === 'gem' ? !!s.skill : true)),
        ) || []
      if (!plans.length) return setError('历史素材仅对应原构筑，请重新分析当前快照。')
      if (
        !confirm(
          '构筑已变化。将把 ' +
            plans.length +
            ' 个可复核的方案带到「' +
            build.name +
            '」重新试算。原记录保留，旧数值、图片和讲稿不会带入。',
        )
      )
        return
      project = {
        assets: [],
        slides: [],
        plans: plans.map(({ steps, target, path, refunds, objective }) => ({
          steps,
          target,
          path,
          refunds,
          objective,
        })),
      }
    }
    const keyId = session + '|' + build.contextId + '|' + (project ? JSON.stringify(project) : '')
    setLab({ intent, keyId: keyId + '|' + (basis ?? ''), build: { ...build, damageBasis: basis }, project })
  }
  const localRows=(local:LocalAnswer)=>local.hits.map((ref) => {
                const row = catalog?.get(ref)
                if (!row) return <p key={identity(ref)}>索引已变化，请重新查询。</p>
                return (
                  <section key={identity(ref)}>
                    <button onClick={() => openEntity(ref)}>
                      <EntityIcon entity={ref}/>
                      {lang==='zh-rCN'&&row.zhCN||label(row.name)}
                    </button>
                    <p>
                      {(
                        lang==='zh-rCN'&&row.descriptionZhCN ||
                        row.description&&label(row.description) ||
                        (lang==='zh-rCN'&&row.statsZhCN || row.stats).map(label).join(' · ') ||
                        '此条目暂缺说明，可查看相关资料。'
                      ).slice(0, 500)}
                    </p>
                    {row.skill?.tier!=null&&row.skill.tier>0&&row.skill.type==='active'&&<p>技能阶级 {row.skill.tier} · 用满足阶级要求的未切割技能宝石雕刻。具体掉落与任务来源需另行核实。</p>}
                    {row.modifier&&<p>{row.modifier.affix} · 最低物品等级 {row.modifier.level} · 标签权重 {row.modifier.weights.map(([tag,n])=>tag+' '+n).join('、')}。权重不等于概率。</p>}
                    <small>
                      {ref.kind} · {ref.id} · {ref.source} · {ref.version.slice(0, 10)}
                    </small>
                  </section>
                )
              })
  return (
    <SearchKnowledge.Provider value={name=>{setSearch(name);switchTo('sources');foldRight(false)}}>
    <section className="desk" data-left={!hideLeft} data-right={!hideRight}>
      {choosing && currentBuild && (
        <Suspense fallback={<span>准备装备仓库…</span>}>
          <LibraryChooser
            slots={currentBuild.slots ?? []}
            initial={equipment.comparisonSlot}
            question={text}
            attached={equipment.origins}
            close={() => choose(false)}
            accept={(rows, slot) => {
              equipment.addPicked(rows, slot)
              choose(false)
              toggleTools(false)
              requestAnimationFrame(()=>input.current?.focus())
            }}
          />
        </Suspense>
      )}
      {image && (
        <CaptureReview
          catalog={catalog}
          warning={error}
          file={image}
          close={() => setImage(undefined)}
          accept={(value, item) => {
            if (item && !equipment.addItem(value)) return setError('请移除参考构筑或已有装备后再添加，每次最多三件。')
            if (!item) {
              const next = [text, value].filter(Boolean).join('\n')
              if (next.length > 2000) return setError('问题与校对文字合计不能超过 2000 字')
              draft(next)
            }
            setImage(undefined)
          }}
        />
      )}
      {prefs && (
        <Preferences
          owner={owner}
          snapshot={() => (pure ? undefined : pinned || snapshot())}
          policy={policy}
          change={(p) => {
            setPolicy(p)
          }}
          close={() => setPrefs(false)}
        />
      )}
      {lab && (
        <Suspense fallback={<span>准备构筑工具…</span>}>
          <Lab
            {...lab}
            openMarket={
              openMarket
                ? () => {
                    setLab(undefined)
                    openMarket()
                  }
                : undefined
            }
            openSource={
              openSource
                ? (entry, key) => {
                    setLab(undefined)
                    openSource(entry, key)
                  }
                : undefined
            }
            preferences={policy}
            latest={() => pinned || snapshot()}
            draft={labs.current.get(lab.keyId)}
            remember={(d) => {
              labs.current.set(lab.keyId, d)
            }}
            close={() => setLab(undefined)}
          />
        </Suspense>
      )}
      {!wide&&!hideLeft&&<button className="rp-shade" aria-label={l("Close","关闭","關閉","닫기")} onClick={()=>foldLeft(true)}/>}
      <aside className="kw-panel desk-library" onClick={e=>{if(!wide&&(e.target as Element).closest("button"))foldLeft(true)}}>
        <button
          className="desk-primary"
          disabled={busy || designer.running || !bridge}
          onClick={() => void bridge?.newConversation(designSessions.filter(s=>'local' in s).map(s=>s.id)).catch(fail)}
        >
          <MessageSquarePlus />
          新建对话
        </button>
        <nav className="desk-nav">
          <button onClick={managePage}><Database/>知识库管理</button>
        </nav>
        <SessionList
          conversation={{...conversation,sessions:designSessions}}
          locked={busy}
          choose={(id) => void bridge?.switchConversation(id).catch(fail)}
        />
        <button disabled={locked} onClick={() => setPrefs(true)}>
          偏好与权限
        </button>
        <button
          disabled={busy || !session || (!conversation.tasks.length && !designSessions.some(s=>s.id===session) && !text.trim() && !pinned && !equipment.items.length && !equipment.comparisonCode && !refs.length && !objects.length)}
          onClick={() => {
            const title =
              metadata(session).title || designSessions.find((s) => s.id === session)?.title || '新对话'
            if (
              bridge &&
              confirm(
                '删除「' + title + '」？将停止当前任务，清除会话、附件、临时方案与讲解草稿。已另存的构筑不受影响。',
              )
            )
              void (running ? bridge.cancel(running.id) : Promise.resolve())
                .then(() => bridge.clearConversation(session, nextSession(designSessions,session)))
                .then(() => {
                  removed.current = session
                  views.current.delete(session)
                  localCache.current.delete(session)
                  forgetSession(session)
                  try{localStorage.removeItem(tabKey(panelSession))}catch{}
                  references.current.delete(session)
                  for (const k of labs.current.keys()) if (k.startsWith(session + '|')) labs.current.delete(k)
                  // The replacement may already be rendered when IPC resolves. Only remove the old session.
                  try{if(recoveryKey)localStorage.removeItem(recoveryKey)}catch{setError('本机快照未能删除')}
                  designer.clear()
                  pins.current.delete(session)
                  drafts.current.delete(session)
                })
                .catch(fail)
          }}
        >
          删除当前会话
        </button>
      </aside>
      <section className="desk-main kw-panel">
        <header>
          <button className="rp-left" aria-label="切换会话列表" onClick={()=>foldLeft(!hideLeft)}><PanelLeft/></button>
          <strong className="desk-title">{metadata(session).title||designSessions.find(s=>s.id===session)?.title||'新会话'}</strong>
          <button onClick={settings} aria-label="助手设置" className="desk-model" title={model||'配置模型'}>
            <Settings2 />
            {model || '配置模型'}
          </button>
          <button
            disabled={(!buildName && !pinned) || locked}
            onClick={() => {
              setPure(!pure)
              equipment.clear()
            }}
          >
            {scope ? scope + (currentBuild ? ' · 武器组 ' + currentBuild.weaponSet : '') : '仅游戏资料'}
            {currentBuild?.unsavedChanges && <strong> · 未保存修改</strong>}
          </button>
          {scope && choices.length > 0 && (
            <select
              style={{ maxWidth: 210 }}
              aria-label="对话伤害基准"
              title="当前快照的对话、试穿和规划共用此选择"
              disabled={locked}
              value={basis ?? ''}
              onChange={(e) => {
                setBasis((e.target.value || undefined) as AgentBuildSnapshot['damageBasis'])
              }}
            >
              <option value="">伤害基准 · 自动识别</option>
              {choices.some((c) => c.full) && <option value="full">合计 · Full DPS</option>}
              {choices.map((c) => (
                <option key={c.id} value={'group:' + c.id}>
                  {c.label} · {c.id}
                </option>
              ))}
            </select>
          )}
          <button
            disabled={locked}
            onClick={() => {
              setPending(undefined)
              setImporting(!importing)
            }}
          >
            临时 BD
          </button>
          {scope && (
            <button disabled={locked} onClick={() => pin(pinned ? undefined : snapshot())}>
              {pinned ? '解除固定' : '固定快照'}
            </button>
          )}
          <button className="rp-open" aria-label={l("Toggle results","切换任务工作区","切換結果面板","결과 패널 전환")} onClick={()=>foldRight(!hideRight)}><PanelRight/></button>
        </header>
        {requestedCopy&&currentBuild&&currentBuild.contextId===requestedCopy.key&&<div className="desk-resume"><ConversationPlan key={requestedCopy.key+requestedCopy.plan.target} build={requestedCopy.original} latest={()=>[pinned||snapshot(),...branches].find(b=>b?.contextId===requestedCopy.original.contextId)} busy={locked} plan={requestedCopy.plan} branch={useBranch} confirmInitially/><button disabled={locked} onClick={()=>requestCopy(undefined)}>收起</button></div>}
        {recovering&&<div role="status">正在恢复本机构筑…</div>}
        {pinned&&recoveryKey&&!pure&&<div className="desk-resume"><label title="仅保存本会话构筑码和分支到本机，包含计算配置，不包含权限。取消勾选或解除固定将清除。"><input type="checkbox" checked={remember} disabled={locked||recovering} onChange={e=>e.target.checked?rememberDraft(true):dropRecovery()}/>重启后恢复构筑与分支</label>
        {!!redo.length&&<button disabled={locked} onClick={()=>{const next=redo[redo.length-1];useBranch(next);setRedo(redo.slice(0,-1))}}>恢复上一步</button>}</div>}
        {!!branches.length&&!pure&&<div className="desk-resume"><small>{l('Branch','试算分支','試算分支','분기')} {branches.length} · {l('Original unchanged','原构筑未修改','原流派未修改','원본 유지')}</small>{tabs.active&&<button onClick={()=>{foldRight(false);switchTo('audit')}}>{l('Compare parent','与上一步对比','與上一步比較','이전 단계 비교')}</button>}<button disabled={locked} onClick={undoBranch}>{l('Undo','撤销上一步','復原上一步','실행 취소')}</button></div>}
        {pending && (
          <div className="desk-resume" role="status">
            {currentBuild ? (
              <button disabled={locked} onClick={() => pending==='question'?prepare():start(pending)}>
                继续{pending==='question'?'原问题':shortcuts.find((s) => s[0] === pending)?.[1]}
              </button>
            ) : (
              <>
                {pending==='question'?'需要一个构筑来核对实际变化。原问题已保留，载入后可继续。':<>请为「{shortcuts.find((s) => s[0] === pending)?.[1]}」选择构筑，输入的问题会保留。</>}
                {pure && (pinned || buildName) && (
                  <button
                    onClick={() => {
                      setPure(false)
                      setImporting(false)
                    }}
                  >
                    使用{pinned?.name || buildName}
                  </button>
                )}
              </>
            )}
            <button
              onClick={() => {
                setPending(undefined)
                setImporting(false)
              }}
            >
              取消
            </button>
          </div>
        )}
        {importing && <BuildPicker pending={!!pending} code={code} edit={setCode} busy={busy}
          close={()=>{choose(false);setImporting(false);setPending(undefined)}}
          load={async source=>{
            const generation=viewGeneration.current
            setBusy(true)
            try{
              if('file' in source){
                const {openLabArchive}=await import('./labArchive')
                const {build,draft}=await openLabArchive(source.file)
                if(generation!==viewGeneration.current)return
                const keyId=session+'|'+build.contextId+'||'
                labs.current.set(keyId,draft)
                pin(build)
                choose(false)
                setLab({keyId,build})
              }else{
                const build=await temporaryBuild(source.code,source.name)
                if(generation!==viewGeneration.current)return
                pin(build)
              }
              setPure(false)
              setCode('')
              equipment.clear()
              setError('')
              setImporting(false)
            }finally{
              if(generation===viewGeneration.current)setBusy(false)
            }
          }}/> }
        <div
          className="desk-scroll"
          role="log"
          ref={log}
        >
          {!conversation.tasks.length && !designer.turns.length && !local && (
            <div className="desk-empty">
              <img src="/assets/ui/superpoe2-logo.png" width="44" alt=""/>
              <h2>今天想怎么提升？</h2>
              <p>{scope ? '已关联 '+scope+' · 武器组 '+currentBuild?.weaponSet : browsePrices?'可直接查游戏资料和集市报价，试穿时再关联构筑。':'可以先查游戏资料，或打开构筑进行分析。'}</p>
              <div className="desk-shortcuts">
                {shortcuts.map(([id, title, Icon]) => (
                  <button key={id} aria-label={browsePrices&&id==='budget'?'集市询价':title} disabled={locked} onClick={() => start(id)}>
                    <Icon />
                    <span>{model&&policy.mode!=='local'?{health:'帮我看看，为什么总被秒？',gear:'预算 3 神圣，哪双鞋能补满火抗又不掉伤害？',tree:'还剩 3 点天赋，怎么加？',budget:browsePrices?'查集市，按预算比较装备价格':'按当前预算，怎么升级最划算？'}[id]:title}</span><ArrowUpRight/>
                  </button>
                ))}
              </div>
              <div>
                {['围绕猎首做一套电球 BD，预算 30 神圣，生存优先','感电如何影响伤害？', '电火花从哪里获得？'].map((s) => (
                  <button
                    key={s}
                    onClick={() => {
                      draft(s)
                      input.current?.focus()
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {designCards()}
          {conversation.tasks.map((task) => (<Fragment key={task.id}>
            <div key={task.id} data-turn={task.id}>
              {task.startedAt&&<small className="desk-time">
                {new Date(task.startedAt).toLocaleString(locale)} {task.finishedAt?' · '+Math.max(0,(task.finishedAt-task.startedAt)/1000).toFixed(1)+' 秒':''}
                {task.result.status==='cancelled'?' · 已停止，未完成部分不计入结论':''}
              </small>}
              {task.build?.contextId && (task.build.contextId !== currentBuild?.contextId||task.build.revision!==currentBuild?.revision||task.build.weaponSet!==currentBuild?.weaponSet) && (
                <small>
                  历史快照 · {task.build.name} · 版本 {task.build.revision} · 武器组 {task.build.weaponSet}
                  {currentBuild?' → '+currentBuild.name+' · 版本 '+currentBuild.revision+' · 武器组 '+currentBuild.weaponSet:''} · 当前数据需重新试算
                </small>
              )}
              {task.result.status==='answered'&&task.result.autoSkill&&<details className="desk-trials" open={/主技能|选哪个技能/.test(task.question)}>
                <summary>{l('Trial skill','自动试算','自動試算','시험 스킬')} · {task.result.autoSkill} {task.result.skillTrials?.length?' · '+l('View DPS','查看试算 DPS','查看試算 DPS','DPS 보기'):''}</summary>
                <small>{l('Each group is tested separately. Selection only affects future questions.','各组单独试算，不能相加。选择只影响后续提问。','各組單獨試算，不能相加。選擇只影響後續提問。','그룹별 결과는 합산할 수 없습니다. 선택은 이후 질문에만 적용됩니다.')}</small>
                {task.result.skillTrials?.map(s=><button key={s.groupId}
                  aria-pressed={basis==='group:'+s.groupId}
                  disabled={locked||!currentBuild?.contextId||task.build?.contextId!==currentBuild.contextId||task.build?.revision!==currentBuild.revision||task.build?.weaponSet!==currentBuild.weaponSet||!choices.some(c=>c.id===s.groupId)}
                  onClick={()=>{setBasis(`group:${s.groupId}`);input.current?.focus()}}>
                  <span><SkillName name={s.name}/> · {s.groupId} {s.selected?' · '+l('Selected','本轮','本輪','선택됨'):''}</span>
                  <strong>{fmt(s.dps)} DPS</strong>
                </button>)}
              </details>}
              {task.build?.damageBasis && <small>伤害基准 · {task.build.damageBasis}</small>}
              {task.result.status==='answered'&&task.result.project?.exportCopy&&(()=>{
                const {code,handle,dps,group}=task.result.project.exportCopy
                return <article className="bd-design">
                  <strong>{label('export_build_code')} · {handle}</strong>
                  <p>{l('Reopened and calculated','已重开复算','已重開重算','다시 열어 계산함')} · {label(group?'SkillDPS':'FullDPS')} {dps==null?'—':fmt(dps)}</p>
                  <button className="desk-primary" onClick={()=>void navigator.clipboard.writeText(code).then(()=>setError(''),fail)}>{l('Copy PoB Code','复制 PoB Code','複製 PoB Code','PoB 코드 복사')}</button>
                  <details><summary>PoB Code</summary><textarea readOnly aria-label="PoB Code" value={code} onFocus={e=>e.currentTarget.select()}/></details>
                </article>
              })()}
              {task===latest&&task.result.status==='answered'&&task.result.workbench&&task.result.workbench!=='trade'&&!designer.turns.some(t=>t.after===task.id)&&<button
                className="desk-primary" disabled={locked||policy.mode==='local'||!!equipment.items.length||!!equipment.comparisonCode}
                onClick={()=>continueWorkbench(task)}>
                {{build:'选择构筑并继续',design:'生成构筑方案'}[task.result.workbench]}
              </button>}
              {oldSearch===task ? <>
              <p className="poe-agent-question">{task.question}</p>
              <div className="desk-recover">
                <History/><div><strong>历史回答没有试穿数据</strong>
                {retryQuery!==task.question&&<p>{retryQuery}</p>}
                <p>{currentBuild?'使用 '+currentBuild.name:historic?'可载入「'+historic.name+'」的已保存版本':'载入构筑后可继续原问题'}，重新查询官方集市，核对抗性和伤害。</p>
                <button className="desk-primary" disabled={locked||!!equipment.items.length||!!equipment.comparisonCode} onClick={()=>void repeatOffer()}>{currentBuild?'重新搜索并试穿':historic?'载入已保存版本并继续':'载入构筑并继续'}</button></div>
              </div>
              <details><summary>查看历史回答</summary><AgentTurn task={task} embedded lang={lang} onAction={onAction} onEntity={ref=>showEntry(task.id,ref)}/></details>
              </> : <AgentTurn task={task} onReveal={()=>requestAnimationFrame(scrollLatest)} suggest={locked?undefined:quoteEvidence} snapshot={task.build?.contextId===currentBuild?.contextId&&task.build?.revision===currentBuild?.revision&&task.build?.weaponSet===currentBuild?.weaponSet?currentBuild:undefined} compactSkill={task===selected&&useBoard&&section==="result"} inspectOffer={index=>{foldRight(false);inspect({task:task.id,index})}} embedded lang={lang} onAction={onAction} onEntity={ref=>showEntry(task.id,ref)} />}
              {task===selected&&useBoard&&board?createPortal(<TurnEvidence initialPage={revisedSlide(conversation.tasks,task)} task={task} quote={quoteEvidence} branch={useBranch} latest={()=>pinned||snapshot()}
                build={task.build?.contextId===currentBuild?.contextId&&task.build?.revision===currentBuild?.revision&&task.build?.weaponSet===currentBuild?.weaponSet?currentBuild:undefined}
                inspect={inspect} ask={s=>prepare(undefined,s)} openMarket={openMarket} busy={locked}/>,board,task.id):
              <TurnEvidence initialPage={revisedSlide(conversation.tasks,task)} task={task} quote={quoteEvidence} branch={useBranch} latest={()=>pinned||snapshot()} build={task.build?.contextId===currentBuild?.contextId&&task.build?.revision===currentBuild?.revision&&task.build?.weaponSet===currentBuild?.weaponSet?currentBuild:undefined}
                selected={detail?.task===task.id&&!hideRight?detail.index:undefined} inspect={d=>{foldRight(false);inspect(d)}} ask={s=>prepare(undefined,s)} openMarket={openMarket} busy={locked}/>}
              {taskTitle(task)&&(task!==selected||hideRight||section!=='result')&&<button className="rp-link" onClick={()=>openResult(task.id)}><PanelRight/>{l('View ','在右侧查看','在右側查看','보기 · ')}{label(taskTitle(task))}</button>}
              {task.result.status==='build-check'&&task.result.health&&<div className="ev-tabs">
                <button disabled={locked} onClick={()=>prepare(undefined,'用 3 点天赋提高生存，给出路线与前后对比')}>用 3 点天赋改善生存</button>
                <button disabled={locked} onClick={()=>prepare(undefined,'战斗和无增益的有效生命差多少？')}>比较战斗状态</button>
              </div>}
                          {task.result.status==='model-error'&&task.result.project?.plans.length? <p className="ev-warning">PoB 已完成 {task.result.project.plans.length} 组试算，可直接查看差值、路线和副本。模型解读未完成。</p>:null}
              {(task.result.status === 'answered'||task.result.status==='model-error') && task.result.project && !!(task.result.project.plans.length||task.result.project.slides.length||task.result.project.assets.length) && (
                <button
                  className="desk-primary"
                  onClick={() =>
                    studio('project' in task.result ? task.result.project : undefined, task.build?.contextId)
                  }
                >
                  {task.build?.contextId && task.build.contextId !== currentBuild?.contextId
                    ? '在当前构筑重新试算'
                    : task.result.project.slides.length?'编辑讲解与素材':task.result.project.plans.length?'微调方案与另存':'编辑素材'}
                </button>
              )}
              {['model-error', 'cancelled', 'unavailable'].includes(task.result.status) && !task.hasEquipment && (
                <button onClick={() => draft(task.question)}>重新编辑</button>
              )}
            </div>
          {designCards(task.id)}</Fragment>))}
          {local && (
            <article className="desk-local">
              <small>本地查询 · 未调用模型</small>
              <h3>{local.query}</h3>
              {local.note?<p>{local.note}</p>:local.waiting ? (
                <p>等待本地资料加载。加载失败时可在知识库管理中重建。</p>
              ) : (
                !local.hits.length && <p>没有匹配，请使用技能、装备或机制名称。角色问题可在构筑实验室复算。</p>
              )}
              {localActive&&!hideRight&&section==='result'?<button onClick={()=>switchTo('sources')}><BookOpen/>{l('Sources','参考资料','參考資料','참고 자료')} · {local.hits.length}</button>:<><button className="rp-link" onClick={()=>openResult(localKey)}><PanelRight/>{l('View results','查看查询结果','查看查詢結果','결과 보기')}</button>
              {localRows(local)}
              </>}
              <button onClick={() => {localJob.current?.abort();setLocal(undefined)}}>收起结果</button>
            </article>
          )}
        </div>
        {reading && (
          <button style={{ alignSelf: 'center' }} onClick={scrollLatest}>
            ↓ 回到最新
          </button>
        )}
        <div className="desk-compose">
          {conversation.unsaved && (
            <p role="alert">会话尚未写入本机。请检查磁盘空间，关闭前先复制重要结果或保存方案文件。</p>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="desk-actions">
            <ThinkingControl policy={policy} locked={locked} model={model} change={next=>{
              if(policy.mode==='local'&&next.mode!=='local')setError('')
              setPolicy(next)
              try{saveDepth(owner,next)}catch{setError('无法保存思考深度，本次选择仍然生效。')}
            }}/>
            <button aria-expanded={toolsVisible} onClick={()=>toggleTools(!toolsVisible)}>＋ 引用与工具</button>
            {scope&&<small>{scope} · 武器组 {currentBuild?.weaponSet}</small>}
          </div>
          <div className="desk-actions" hidden={!toolsVisible}>
            {window.pob2Market && <button
              disabled={locked || !!equipment.comparisonCode || equipment.items.length >= 3}
              onClick={()=>{choose(true);if(!currentBuild)setImporting(true)}}>
              <Package/>{l('Try equipment','仓库试穿','倉庫試穿','보관함 장비 비교')}
            </button>}
            {scope && (
              <>
                {(conversation.tasks.length > 0 || local) && (
                  <button disabled={locked} onClick={() => prepare('health')}>
                    构筑体检
                  </button>
                )}
                <button disabled={locked} onClick={() => prepare('skill')}>
                  当前技能
                </button>
              </>
            )}
            <button onClick={() => studio()}><GitBranch/>{l('Compare plans','方案比较','方案比較','계획 비교')}</button>
            <button disabled={locked} onClick={()=>{
              if(!text.trim())draft(l('Create a beginner slide deck for my build with equipment and passive routes.','把我的构筑做成一份带装备图和天赋路线的新手讲解 PPT','將我的流派製作成含裝備圖與天賦路線的新手教學 PPT','장비와 패시브 경로를 포함한 초보자용 빌드 PPT를 만들어 주세요.'))
              else draft(text+'\n'+l('Explain this build in a slide deck.','请结合以上内容制作构筑讲解 PPT。','請根據以上內容製作流派教學 PPT。','위 내용을 바탕으로 빌드 PPT를 만들어 주세요.'))
              toggleTools(false)
              input.current?.focus()
            }}><Presentation/>{l('Build guide','构筑讲解','流派教學','빌드 가이드')}</button>
            <input
              hidden
              type="file"
              ref={picker}
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                setImage(e.target.files?.[0])
                e.target.value = ''
              }}
            />
            <button disabled={locked} onClick={() => picker.current?.click()}>
              截图校对
            </button>
          </div>
          <div className="desk-actions">
            {objects.map((k) => (
              <button
                disabled={locked}
                key={k}
                onClick={() => {
                  chooseObjects(objects.filter((id) => id !== k))
                }}
              >
                {instances?.rows.get(k)?.label} · {instances?.rows.get(k)?.position} ×
              </button>
            ))}
            {refs.map((r) => (
              <button
                disabled={locked}
                key={identity(r)}
                title={'移除 ' + identity(r)}
                onClick={() => updateRefs(refs.filter((x) => x !== r))}
              >
                <BookOpen />
                {catalog?.get(r)?.zhCN || catalog?.get(r)?.name || '失效引用'} · {r.source} {r.version.slice(0, 8)} ×
              </button>
            ))}
          </div>
          <PastedEquipment item={equipment} slots={slots} lang={lang} />
            <div className="desk-input">
              <textarea
                ref={input}
                maxLength={2000}
                rows={3}
                value={text}
                placeholder={scope ? '提问，或粘贴装备和 PoB 构筑码进行比较' : '输入问题，Shift + Enter 换行'}
                onChange={(e) => {
                  draft(e.target.value)
                  const match = e.target.value.match(/@([^@\s]*)$/)
                  if (match) setSearch(match[1])
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  if (locked) return
                  const row = matches.find(
                    (r) => identity(r.ref) === e.dataTransfer.getData('application/x-poe-entity'),
                  )
                  if (row) attach(row.ref)
                  else setImage(e.dataTransfer.files[0])
                }}
                onPaste={(e) => {
                  const file = e.clipboardData.files[0]
                  if (file) {
                    e.preventDefault()
                    if (!locked) setImage(file)
                  } else if (scope) equipment.paste(e)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault()
                    prepare()
                  }
                }}
              />
              {running ? (
                <button aria-label="停止" onClick={() => void bridge?.cancel(running.id).catch(fail)}>
                  <CircleStop />
                </button>
              ) : (
                <button
                  className="desk-primary"
                  aria-label="发送"
                  disabled={locked || (!text.trim() && !equipment.items.length && !equipment.comparisonCode)}
                  onClick={() => prepare()}
                >
                  {busy ? <LoaderCircle /> : <ArrowUp />}
                </button>
              )}
            </div>
        </div>
      </section>
      <ResultPanel reading={showEvidence && !search.trim()?evidencePane:undefined} live={!!live} liveTrace={live?.result.status==='running'?live.result.preview?.trace:undefined} progress={running?.result.status==='running'?running.result.progress:undefined} branch={!!branches.length&&currentBuild&&<BranchDiff parent={branches[branches.length-1]} current={currentBuild} saved={remember}/>} tabs={tabs} hidden={hideRight} close={()=>foldRight(true)} section={section} switchTo={switchTo}
        design={selectedDesign} note={panelLocal?.note} quote={quoteEvidence} sources={<>
        <h3>
          <BookOpen />
          {scope?'当前构筑':'资料与证据'}
        </h3>
        {oldSearch && <div className="desk-recover"><History/><div><strong>待重新试穿</strong><p>{retryQuery}</p><small>{oldSearch.build?.name} · 历史条件</small>
          <p>重新搜索后，这里会并排展示候选装备、词缀和试穿差值。</p></div></div>}
        <label className="desk-find">
          <Search />
          <input
            aria-label="检索本地资料"
            placeholder="搜索名称或 ID"
            maxLength={100}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <div className="desk-scroll">
          {!search.trim()&&panelLocal?.hits.map(ref=><button key={identity(ref)} onClick={()=>openEntity(ref)}><EntityIcon entity={ref}/>{label(catalog?.get(ref)?.name||ref.id)}<small>{ref.source} · {ref.version.slice(0,10)}</small></button>)}
          {instances && (
            <button aria-pressed={showBuild} onClick={() => browseBuild(!showBuild)}>
              当前构筑 · {instances.rows.size} 个对象
            </button>
          )}
          {hits.map((r) => (
            <div className="desk-row" key={r.key}>
              <button
                disabled={locked || objects.includes(r.key)}
                onClick={() => {
                  if (objects.length >= 6) return setError('最多引用 6 个构筑对象')
                  chooseObjects([...objects, r.key])
                  draft(text.replace(/@[^@\s]*$/, ''))
                  input.current?.focus()
                }}
              >
                <span>
                  ＋ {r.label}
                  <small>
                    {r.position} · {scope}
                  </small>
                </span>
              </button>
              {r.definition && (
                <button title="打开对应资料" onClick={() => openEntity(r.definition!)}>
                  <EntityIcon entity={r.definition}/>
                </button>
              )}
            </div>
          ))}
          {matches.map((row) => (
            <div
              className="desk-row"
              key={identity(row.ref)}
              draggable
              onDragStart={(e) => e.dataTransfer.setData('application/x-poe-entity', identity(row.ref))}
            >
              <button onClick={() => openEntity(row.ref)}>
                <EntityIcon entity={row.ref}/><span>
                  {lang==='zh-rCN'&&row.zhCN||label(row.name)}
                  <small>
                    {row.name} · {row.ref.kind} · {row.ref.id}
                  </small>
                </span>
              </button>
              <button title="引用到对话" disabled={locked} onClick={() => attach(row.ref)}>
                ＋
              </button>
            </div>
          ))}
          {search.trim() && !hits.length && !matches.length && <p>没有匹配条目，试试更短的关键词。</p>}
          {!search.trim() &&
            (selected?[selected]:conversation.tasks)
              .slice()
              .reverse()
              .flatMap((t) =>
                'sources' in t.result
                  ? t.result.sources.map((s) => (
                      <button
                        key={t.id + s.url}
                        onClick={() => (s.entity ? openEntity(s.entity) : void bridge?.openSource(s.url).catch(fail))}
                      >
                        <span>
                          <EntityIcon entity={s.entity}/> {s.title}
                          <small>{s.entity?.source || 'PoE2DB'}</small>
                        </span>
                      </button>
                    ))
                  : [],
              )}
          {!search.trim() && !panelLocal && !conversation.tasks.some((t) => 'sources' in t.result && t.result.sources.length) && (
            <p>引用的资料会显示在这里。也可以直接查询本地知识库。</p>
          )}
        </div>
        </>}>
        {selectedDesign&&<DesignBoard active={currentBuild?.contextId} key={tabs.active?.id} ready={selectedDesign} quote={quoteEvidence}/>}
        {panelLocal&&<article className="desk-local rp-local"><h3><BookOpen/>{panelLocal.query}</h3>
        {panelLocal.note&&<p>{panelLocal.note}</p>}
              {localRows(panelLocal)}
        </article>}
        {report&&detail?<>
          <OfferBoard key={detail.task} allowCombo={policy.history && detail.task===latest?.id && !!currentBuild?.contextId && latest?.build?.contextId===currentBuild.contextId && latest?.build?.revision===currentBuild.revision} o={report} index={detail.index} buildName={conversation.tasks.find(t=>t.id===detail.task)?.build?.name}
            select={index=>inspect({...detail,index})} quote={quoteEvidence}
            ask={s=>prepare(undefined,s==='重新搜索'?conversation.tasks.find(t=>t.id===detail.task)?.question:s)}/>
        </>:selected&&<>
          <div key={selected.id} ref={placeBoard} className="desk-board"/>
          <TaskData task={selected} quote={quoteEvidence}/>
        </>}
      </ResultPanel>
    </section>
    </SearchKnowledge.Provider>
  )
}
