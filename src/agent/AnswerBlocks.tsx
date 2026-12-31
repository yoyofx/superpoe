import { localizeSlotLabel } from '@/equipmentDifference/components/EquipmentDifferenceTooltip'
import { translateEquipmentItemName } from '@/components/equipment/EquipmentItemInspector'
import { METRIC_DEFINITIONS } from '@/engine/attributeAnalysis'
import {SearchKnowledge} from './KnowledgeLinks'
import { Fragment,useRef,useLayoutEffect,useContext,useEffect,useState,type ReactNode } from 'react'
import { Activity,Check,ChevronRight,Minus,X,LoaderCircle,AlertCircle,GitBranch,Layers,Package,ShieldCheck,TrendingUp } from 'lucide-react'
import {parseEquipmentItemRaw} from '@/engine/equipment'
import type { AgentEquipmentComparison,AgentBuildSnapshot,TaskTrace } from '@/types/agent'
import type { TreeData } from '@/types/tree'
import { activityReason, useResultText } from './resultText'
import { getLocalizedNodeSearchName } from '@/i18n/translationLoader'
import { loadItemIconIndex,resolveItemIconName } from '@/engine/itemIcons'
import { comparableKeys,revisionRows,uiCatalog,validateBlocks,type BlockType,type EvidenceView,type UiBlock } from './core/uiBlocks'
import { AnalysisCards } from './AnalysisCards'
import { RouteMap } from './RouteMap'
import { treeFor } from './labSnapshot'
import './evidence.css'
import './answerBlocks.css'

type Props={
  data:EvidenceView
  snapshot?:AgentBuildSnapshot
  inspectOffer?:(index:number)=>void
  hideProgress?:boolean
  live?:boolean
  slots?:Partial<Record<BlockType,ReactNode>>
}

export function TaskProgress({trace,live=false,plan=false}:{trace:TaskTrace;live?:boolean;plan?:boolean}){
  const {l,label}=useResultText()
  const attempts=plan?trace.attempts.filter(a=>a.tool!=='render_ui'&&a.tool!=='activate_skills'&&a.tool!=='update_goal'):trace.attempts
  const usePlan=plan&&trace.plan.length>0
  const rows:TaskTrace["attempts"]=usePlan?trace.plan.map(tool=>[...attempts].reverse().find(a=>a.tool===tool)??{tool,ok:false,outcome:undefined,code:undefined}):attempts
  const current=live&&!plan?trace.current:undefined
  // Several local calls can arrive in a single preview. Pace their presentation only.
  const [revealed,setRevealed]=useState(0)
  const animate=live&&!usePlan&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const count=animate?Math.min(revealed,rows.length):rows.length
  useEffect(()=>{
    if(!animate||count>=rows.length)return
    const timer=setTimeout(()=>setRevealed(count+1),Math.max(95,340/Math.sqrt(rows.length-count)))
    return ()=>clearTimeout(timer)
  },[animate,count,rows.length])
  const steps:TaskTrace['attempts']=rows.slice(0,count+1)
  if(current&&count===rows.length)steps.push({...current,ok:false})
  const list=useRef<HTMLDivElement>(null)
  const follow=useRef(true)
  useLayoutEffect(()=>{
    const el=list.current
    if(live&&el&&follow.current)el.scrollTop=el.scrollHeight
  },[live,count,steps.length,current?.tool])
  if(!rows.length&&!current)return null
  const states={
    success:l('Done','完成','完成','완료'),empty:l('No matches','零命中','無符合','일치 없음'),
    rejected:l('Not eligible','未达标','未達標','미충족'),partial:l('Partial','部分结果','部分結果','일부'),
    blocked:l('Blocked','受阻','受阻','차단'),error:l('Failed','失败','失敗','실패'),
  }
  const done=rows.filter(r=>r.ok).length
  return <details className="ab-card ab-progress" data-live={live} open={live}>
    <summary><Activity size={16}/>{usePlan?l('Plan','执行计划','執行計畫','실행 계획'):l('Tool chain','调用链','呼叫鏈','도구 호출')}
      <small>{usePlan?done:count} / {steps.length}</small><ChevronRight size={14}/></summary>
    {usePlan&&<progress max={rows.length} value={done}/>}
    <div className="ab-calls" ref={list} onScroll={e=>{
      const el=e.currentTarget
      follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<24
    }}>
      {steps.map((row,i)=>{
        const state=i===count?'running':row.outcome??(row.ok?'success':usePlan?'waiting':'error')
        const status=state==='running'?l('Running','执行中','執行中','실행 중'):activityReason(row,label)||(state==='waiting'?l('Pending','待完成','待完成','대기'):states[state])
        const Icon=state==='running'?LoaderCircle:state==='success'?Check:state==='error'||state==='blocked'?X:state==='partial'?AlertCircle:Minus
        const title=label(row.tool)
        return <details key={i} className="ab-call" data-state={state}>
          <summary>
            <span className="ab-node" key={state}><Icon size={14} strokeWidth={2.6}/></span>
            <span className="ab-step">{i+1}.</span>
            <span className="ab-task">{title===row.tool&&row.tool.includes('_')?l('Process request','处理请求','處理請求','요청 처리'):title}</span>
            <small>{status}</small><ChevronRight size={13}/>
          </summary>
          <code>{row.tool}</code>
          {row.input&&<><b>{l('Parameters','调用参数','呼叫參數','매개변수')}</b><pre>{row.input}</pre></>}
          {row.output&&<><b>{l('Result preview','结果摘要','結果摘要','결과 요약')}</b><pre>{row.output}</pre></>}
        </details>
      })}
    </div>
  </details>
}

function ItemIcon({name}:{name:string}){
  const [icon,setIcon]=useState<string>()
  useEffect(()=>{
    let live=true
    setIcon(undefined)
    void loadItemIconIndex().then(index=>{if(live)setIcon(resolveItemIconName(name,index)||undefined)}).catch(()=>{})
    return ()=>{live=false}
  },[name])
  return icon?<img className="ab-icon" alt="" src={icon}/>:<Package size={20}/>
}

function Gear({data}:{data:EvidenceView}){
  const {lang,l,itemText}=useResultText()
  const search=useContext(SearchKnowledge)
  return <div className="ab-grid">{data.gear?.map(g=><details key={g.name} className="ab-card">
    <summary><ItemIcon name={g.baseType||g.itemName}/><span>{translateEquipmentItemName(g.itemName,g.rarity??'',lang)}<small>{localizeSlotLabel(g.name,lang)}</small></span>{(search||!!g.modifiers?.length)&&<ChevronRight size={14}/>}</summary>
    {search&&<button type="button" onClick={()=>search(g.baseType||g.itemName)}>{l('Look up','查阅资料','查閱資料','검색')} · {itemText(g.baseType||g.itemName)}</button>}
    {g.modifiers?.map((m,i)=><p key={i}>{itemText(m.text)}</p>)}
  </details>)}</div>
}

function Listings({data,inspectOffer}:Props){
  const {l,itemName,label,fmt}=useResultText()
  const o=data.offers!
  const preferred=o.preferredId??o.recommendedId
  const sorted=o.candidates.map((item,index)=>({item,index})).sort((a,b)=>
    Number(b.item.id===preferred)-Number(a.item.id===preferred)||Number(b.item.verdict==='pass')-Number(a.item.verdict==='pass'))
  const [more,setMore]=useState(false)
  return <section className="ab-card">
    <header><ShieldCheck size={16}/>{l('Trade trials','集市试穿','市集試穿','거래소 시뮬레이션')}<small>{o.league} · {o.candidates.length}</small></header>
    {sorted.slice(0,more?sorted.length:3).map(({item,index})=><button type="button" className="ab-line" key={index} disabled={!inspectOffer}
      onClick={()=>inspectOffer?.(index)} data-state={item.verdict==='pass'?'success':'partial'}>
      <ItemIcon name={item.baseType||item.name}/><span>{itemName(item)}<small>{item.verdict==='pass'?l('Qualified','符合条件','符合條件','충족'):item.verdict==='fail'?l('Rejected','未达标','未達標','미충족'):l('Unverified','未验证','未驗證','미확인')}</small></span>
      <b>{fmt(item.price)} {label(o.currency)}</b>{inspectOffer&&<ChevronRight size={14}/>}
    </button>)}
    {sorted.length>3&&<button type="button" onClick={()=>setMore(!more)}>{more?l('Less','收起','收起','접기'):l('All trials','查看全部','查看全部','전체 보기')}</button>}
  </section>
}

function Revision({data,snapshot,block}:Props&{block:UiBlock}){
  const {label,fmt,l,lang}=useResultText()
  const [active,pick]=useState(0)
  const [loaded,load]=useState<{xml:string;tree:TreeData}>()
  const [failed,fail]=useState(false)
  const rows=revisionRows(data,block.evidence)
  const index=Math.min(active,rows.length-1)
  const plan=rows[index]
  const step=plan.steps?.slice().reverse().find(s=>s.kind==='tree')
  const route=block.type==='PassiveTree'||block.type==='PassiveRoute'
  const xml=route?snapshot?.xml:undefined
  const tree=loaded&&loaded.xml===xml?loaded.tree:undefined
  useEffect(()=>{
    let current=true
    load(undefined);fail(false)
    if(xml)void treeFor(xml).then(t=>{if(current)load({xml,tree:t})}).catch(()=>{if(current)fail(true)})
    return ()=>{current=false}
  },[xml])
  const name=(id:string)=>tree?.nodes[id]?getLocalizedNodeSearchName(tree.nodes[id],lang)||tree.nodes[id].name:'#'+id
  const radar=block.type==='RadarChart'
  const keys=comparableKeys(data,block.evidence)
  const ordered=[...new Set([...rows.map(r=>r.objective),'SkillDPS','FullDPS','TotalEHP','Life','PhysicalMaximumHitTaken',...keys])]
  const metrics=block.metrics??ordered.filter(k=>keys.includes(k)&&(!radar||rows.every(r=>r.before![k]!>0&&r.after![k]!>=0))).slice(0,radar?6:4)
  const title=route?l('Passive route','天赋路线','天賦路線','패시브 경로'):radar?l('Relative to baseline','相对基准','相對基準','기준 대비'):l('Before and after','方案收益','方案收益','변경 비교')
  const ratios=radar?metrics.map(k=>plan.after![k]!/plan.before![k]!):[]
  const peak=Math.max(1,...ratios)
  const point=(i:number,r:number)=>[100+78*Math.sin(2*Math.PI*i/metrics.length)*r,100-78*Math.cos(2*Math.PI*i/metrics.length)*r].join(',')
  const polygon=(r:number[])=>r.map((v,i)=>point(i,v/peak)).join(' ')
  return <section className={route?'ab-card ev-card':'ab-card'}>
    <header>{route?<GitBranch size={16}/>:<TrendingUp size={16}/>}{title}<small>{label(plan.mode??'')} · PoB2</small></header>
    {rows.length>1&&<nav>{rows.map((r,i)=><button key={block.evidence[i]} type="button" aria-pressed={i===index} onClick={()=>pick(i)}>{label(r.objective)} · {i+1}</button>)}</nav>}
    {route&&step?<>{(block.type==='PassiveRoute'||!tree)&&<><div className="ab-path">{plan.path.map((id,i)=><span key={i}>{name(id)}</span>)}</div>
      {plan.refunds.length>0&&<small>{l('Refund','退点','退點','반환')} · {plan.refunds.map(name).join(' → ')}</small>}
      </>}
      {block.type==='PassiveTree'&&(tree&&xml?<RouteMap key={block.evidence[index]} preview xml={xml} tree={tree} change={step} added={plan.path}
        labels={new Map([...plan.refunds,...plan.path].map(id=>[id,name(id)]))} disabled={false} update={()=>{}}/>:
        <small>{!xml||failed?l('Matching tree unavailable','当前快照无法加载对应天赋图','無法載入對應天賦圖','패시브 트리 없음'):l('Loading…','加载中…','載入中…','로드 중…')}</small>)}</>:
      <div className={radar?'ab-radar':''}>
        {radar&&<svg viewBox="0 0 200 200" role="img" aria-label={title}>
          {[.5,1].map(n=><polygon key={n} points={polygon(metrics.map(()=>peak*n))} fill="none" stroke="#484848"/>)}
          <polygon points={polygon(metrics.map(()=>1))} fill="none" stroke="#bdbdbd" strokeDasharray="4 3"/>
          <polygon points={polygon(ratios)} fill="#67d8a52e" stroke="#67d8a5" strokeWidth="2"/>
          {metrics.map((k,i)=><text key={k} x={point(i,1.16).split(',')[0]} y={point(i,1.16).split(',')[1]} textAnchor="middle" dominantBaseline="central" fill="currentColor">{i+1}</text>)}
        </svg>}
        {radar&&<small className="ab-legend">{l('Dashed · baseline   /   Green · trial','虚线 · 原方案　/　绿线 · 试算方案','虛線 · 原方案　/　綠線 · 試算方案','점선 · 기준 / 녹색 · 변경')}</small>}
        <div>{metrics.map((k,i)=>{
          const a=plan.before![k]!,b=plan.after![k]!,d=b-a
          const unit=METRIC_DEFINITIONS.find(m=>m.key===k)?.unit==='percent'||k.endsWith('Resist')||k==='MovementSpeed'?'%':''
          return <div className="ab-line" key={k}><span>{radar?(i+1)+' · ':''}{label(k)}</span>
            <small>{fmt(a)}{unit} → {fmt(b)}{unit}</small><b data-sign={Math.sign(d)}>{d>0?'+':''}{fmt(d)}{unit?l(' pp',' 点',' 點','%p'):''}</b></div>
        })}</div>
      </div>}
  </section>
}

function Charts({data}:{data:EvidenceView}){
  const {label,fmt}=useResultText()
  return <>{data.project?.charts?.map((c,i)=><section key={i} className="ab-card">
    <header><Layers size={16}/>{label(c.title)}</header>
    {c.rows.map((r,j)=><div className="ab-line" key={j} title={r.note}><span>{label(r.label)}</span>
      <meter min={0} max={Math.max(1,...c.rows.map(x=>Math.abs(x.value)))} value={Math.abs(r.value)}/><b>{fmt(r.value)}{r.unit}</b></div>)}
  </section>)}</>
}

export function AnswerBlocks(props:Props){
  const {data,slots,live}=props
  const {l}=useResultText()
  const catalog=uiCatalog(data)
  const chosen=(validateBlocks(data.ui,data)??[]).filter(b=>!props.hideProgress||!['TaskProgress','PlanCard'].includes(b.type))
  const ordered=[...chosen]
  const defaults:BlockType[]=chosen.length?['KnowledgeCard','ActionGroup']:['DefenceCard','SkillCard','ContributionCard','VerificationCard','MetricCard','EquipmentCard','EquipmentComparison','MetricComparison','MarketListing','KnowledgeCard','ActionGroup']
  if(!props.hideProgress&&live&&!chosen.some(b=>b.type==='TaskProgress'||b.type==='PlanCard'))defaults.unshift(catalog.PlanCard?'PlanCard':'TaskProgress')
  for(const type of defaults){
    const refs=catalog[type]
    if(!refs||ordered.some(b=>b.type===type||type==='MetricComparison'&&b.type==='RadarChart'))continue
    const evidence=type==='MetricComparison'?refs.slice(0,6):refs
    if(type==='MetricComparison')while(evidence.length>1&&!comparableKeys(data,evidence).length)evidence.pop()
    ordered.push({type,evidence})
  }
  const analysis=(key:keyof NonNullable<EvidenceView['analysis']>)=><AnalysisCards l={l} data={{[key]:data.analysis?.[key]}}/>
  const registry:Record<BlockType,(b:UiBlock)=>ReactNode>={
    MetricCard:()=>slots?.MetricCard,EquipmentComparison:()=>slots?.EquipmentComparison,KnowledgeCard:()=>slots?.KnowledgeCard,ActionGroup:()=>slots?.ActionGroup,
    DefenceCard:()=>analysis('defence'),SkillCard:()=>analysis('supports'),ContributionCard:()=>analysis('contributions'),VerificationCard:()=>analysis('verification'),
    MarketListing:()=> <Listings {...props}/>,EquipmentCard:()=> <Gear data={data}/>,
    PlanCard:()=> <TaskProgress trace={data.trace!} plan live={live}/>,TaskProgress:()=> <TaskProgress trace={data.trace!} live={live}/>,
    DamageChart:()=> <Charts data={data}/>,
    MetricComparison:b=><Revision {...props} block={b}/>,PassiveRoute:b=><Revision {...props} block={b}/>,
    PassiveTree:b=><Revision {...props} block={b}/>,RadarChart:b=><Revision {...props} block={b}/>,
  }
  return <>{ordered.map(b=><Fragment key={b.type+':'+b.evidence.join('|')}>{registry[b.type](b)}</Fragment>)}</>
}

export function RemovalSummary({comparison,snapshot,children}:{
  comparison:AgentEquipmentComparison;snapshot?:AgentBuildSnapshot;children:ReactNode
}){
  const {lang,fmt,l,label}=useResultText()
  const search=useContext(SearchKnowledge)
  if(comparison.operation!=='remove'||!comparison.removalPlans)return <>{children}</>
  const rows=comparison.removalPlans.plans.flatMap(plan=>{
    const candidate=comparison.candidates.find(c=>c.name===plan.removed)?.result
    if(candidate?.status!=='equipment'||candidate.evidence.slots.length!==1)return []
    const raw=snapshot?.slots?.find(slot=>slot.name===plan.kept)?.raw
    const item=raw?parseEquipmentItemRaw(raw):undefined
    return [{plan,item,metrics:candidate.evidence.slots[0].metrics}]
  })
  if(rows.length!==comparison.candidates.length||rows.length!==2)return <>{children}</>
  const keys=['SkillDPS','FullDPS','TotalEHP','FireResist','ColdResist','LightningResist','ChaosResist','SpiritUnreserved']
  return <section className="ab-card ab-removal">
    <header><Layers size={16}/>{l('Keep one item','保留方案对比','保留方案比較','장비 유지 비교')}</header>
    <div className="ab-pair">{rows.map(({plan,item})=>
      <button key={plan.id} type="button" disabled={!search||!item?.baseType} onClick={()=>search?.(item!.baseType)}>
        <ItemIcon name={item?.baseType||plan.item}/>
        <span>{localizeSlotLabel(plan.kept,lang)}<small>{translateEquipmentItemName(plan.item,item?.rarity??'',lang)}</small></span>
        {item?.baseType&&search&&<ChevronRight size={14}/>}
      </button>)}</div>
    <div className="ab-scroll"><table>
      <thead><tr><th>{l('Metric','指标','指標','항목')}</th><th>{l('Original','原构筑','原構築','기준')}</th>
        {rows.map(({plan})=><th key={plan.id}>{l('Keep','保留','保留','유지')} {localizeSlotLabel(plan.kept,lang)}</th>)}</tr></thead>
      <tbody>{keys.map(key=>{
        const cells=rows.map(r=>r.metrics.find(m=>m.key===key))
        if(!cells.some(Boolean))return null
        const base=cells.find(Boolean)?.before
        const common=cells.every(c=>!c||c.before===base)
        const value=(v?:number)=>v==null?'—':fmt(v)+(key.endsWith('Resist')?'%':'')
        return <tr key={key}><th>{label(key)}</th><td>{common?value(base):'—'}</td>
          {cells.map((m,i)=><td key={i}><b data-sign={common&&m?Math.sign(m.delta):0}>{value(m?.after)}</b></td>)}</tr>
      })}</tbody>
    </table></div>
    <details><summary>{l('All changes','查看全部属性变化','查看全部屬性變化','전체 변경 사항')}</summary>{children}</details>
  </section>
}
