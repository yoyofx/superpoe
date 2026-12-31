import { validateBlocks,type UiBlock } from './core/uiBlocks'
import {ringLines} from './resultModels'
import {ConversationPlan} from './ConversationPlan'
import { useEffect, useState, useRef } from 'react'
import { getLocalizedNodeSearchName } from '@/i18n/translationLoader'
import {useResultText} from './resultText'
import { ChevronRight, Package, ArrowRight, TrendingUp, ShieldCheck } from 'lucide-react'
import type { AgentTask, OfferReport, AgentBuildSnapshot, TrialMetric } from '@/types/agent'
import type { AgentProject } from '@/types/agentProject'
import type { TreeData } from '@/types/tree'
import { loadItemIconIndex, resolveItemIconName } from '@/engine/itemIcons'
import { treeFor } from './labSnapshot'
import { RouteMap } from './RouteMap'
import { makeDeck, renderPicture } from './visuals'
import { rankOffers,highlights } from './core/offerDecision'
import { resists, type Resist } from './core/conversation'
import './evidence.css'

const names: Record<string, string> = {
  TotalEHP: '有效生命',
  Life: '生命',
  EnergyShield: '能量护盾',
  Armour: '护甲',
  Evasion: '闪避',
  FullDPS: '完整 DPS',
  SkillDPS: '技能 DPS',
  TotalDPS: '总 DPS',
  MovementSpeed: '移动速度',
  ...Object.fromEntries(Object.entries(resists).map(([k, v]) => [k, v[0]])),
}

const failures: Record<string, string> = {
  damage_basis_missing:'伤害基准无效，未发起搜索。',
  league_changed:'搜索期间赛季变化，已停止比较。',
  trade_login_required: '集市需要登录或完成网站验证。打开集市完成后，可按原条件重试。',
  realm_changed: '查询期间切换了区服，旧报价已停用。',
  rate_limited: '集市暂时限制了请求频率，请稍后重试。',
  league_unavailable: '当前赛季不可用，请在集市核对赛季。',
  trade_search_unavailable: '没有取得官方报价。请检查集市连接，已保留本次条件。',
}
type Offer = OfferReport['candidates'][number]
export type Detail = { task: string; index: number }
function Icon({ item }: { item: {name:string;baseType?:string} }) {
  const [icon, set] = useState<string>()
  useEffect(() => {
    let live = true
    void loadItemIconIndex()
      .then((index) => {
        if (live) set(resolveItemIconName(item.baseType || item.name, index) || resolveItemIconName(item.name, index))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [item.name,item.baseType])
  return icon ? <img alt="" src={icon} /> : <Package size={32} />
}
function Metrics({ rows }: { rows: TrialMetric[] }) {
  const {l,label,fmt:number}=useResultText()
  return (
    <div className="ev-stats">
      {rows.map((m) => {
        const unit = m.key.endsWith('Resist') || m.key==='MovementSpeed' ? '%' : ''
        return (
          <div key={m.key}>
            <span>{label(m.key)}</span>
            <span>
              {number(m.before)}
              {unit}
            </span>
            <ArrowRight size={13} />
            <strong>
              {number(m.after)}
              {unit}
            </strong>
            <b data-trend={Math.sign(m.delta)}>
              {!m.delta ? l('Same','持平','持平','동일') : (m.delta > 0 ? '+' : '') + number(m.delta) + (unit ? l(' pp',' 点',' 點','%p') : '')}
            </b>
          </div>
        )
      })}
    </div>
  )
}
function relevant(o: OfferReport, c: Offer) {
  return c.metrics
    .filter(
      (m) =>
        o.targets.includes(m.key) || m.key.endsWith('DPS') || m.key === 'TotalEHP' || m.key==='Spirit' || m.key==='SpiritUnreserved' || (m.key==='MovementSpeed'&&o.slotName==='Boots') || (m.delta !== 0 && !!names[m.key]),
    )
    .sort((a, b) => Number(o.targets.includes(b.key)) - Number(o.targets.includes(a.key)))
}
export function preferredOffer(o:OfferReport){
  const passing=rankOffers(o)
  return (passing.find(row=>row.c.id===o.preferredId)??passing[0])?.index??-1
}

function Rings({summary,quote}:{summary:string;quote:(s:string)=>void}){
 const {l,label,fmt}=useResultText()
 const rows=ringLines(summary)
 const slot=(s:string)=>s==='原装'?l('Keep','原装','原裝','기존'):s
 return <section className="rp-skill"><h4>{l('Paired rings','双戒联合试算','雙戒聯合試算','반지 조합 비교')}</h4>
 <p>{summary.split('\n')[0]}</p>
 {!!rows.length&&<div className="rp-grid"><table><thead><tr><th>{l('Left / Right','左 / 右','左 / 右','좌 / 우')}</th><th>{l('Cost','总价','總價','가격')}</th><th>DPS<br/>EHP</th><th>{l('Fire / Cold / Lightning','火 / 冰 / 电','火 / 冰 / 電','화염 / 냉기 / 번개')}</th></tr></thead>
 <tbody>{rows.map((r,i)=><tr key={i}><th><button title={l('Quote','引用','引用','인용')} onClick={()=>quote(r.line)}>{slot(r.left)} / {slot(r.right)} ↙</button></th>
 <td>{fmt(+r.cost)}<br/><small>{label(r.currency)}</small></td><td>{fmt(+r.dps)}<br/><small>{fmt(+r.ehp)}</small></td>
 <td>{r.resists}%<br/><small data-trend={r.reason?-1:0}>{r.reason||l('Excess','溢出','溢出','초과')+' '+r.over+'%'}</small></td></tr>)}</tbody></table></div>}
 <details><summary>{l('Full calculation','联合试算原文','聯合試算原文','계산 원문')}</summary><p style={{whiteSpace:'pre-wrap'}}>{summary}</p></details></section>
}
export function OfferBoard({o,index,select,ask,quote,buildName,allowCombo}:{allowCombo:boolean;o:OfferReport;index:number;select:(n:number)=>void;ask:(s:string)=>void;quote:(s:string)=>void;buildName?:string}){
  const {l,label,fmt:number,locale,itemName}=useResultText()
  const item=o.candidates[index]
  if(!item)return null
  const picks=highlights(o)
  const keys=[...new Set(o.candidates.flatMap(c=>relevant(o,c).map(m=>m.key)))]
  const letter=(i:number)=>String.fromCharCode(65+i)
  const fmt=(k:string,v:number)=>number(v)+(k.endsWith('Resist')?'%':'')
  return <div className="offer-board">
    {o.ringSummary&&<Rings summary={o.ringSummary} quote={quote}/>}
    <div><h3>{o.ringSummary?l('Left ring preview','左戒单件预览','左戒單件預覽','왼쪽 반지 미리보기'):o.slotName==='Boots'?l('Boots','鞋子试穿','鞋子試穿','장화 비교'):l('Equipment','装备试穿','裝備試穿','장비 비교')}</h3><small>{buildName&&buildName+' · '}{o.league} · {o.fetchedAt?new Date(o.fetchedAt).toLocaleString(locale):l('Snapshot','历史报价','歷史報價','이전 가격')}</small></div>
    {!!o.rounds?.length&&<>
      <details className="upgrade-log"><summary>{l('Search log','搜索与试算记录','搜尋與試算記錄','검색 기록')} · {o.rounds.length}</summary>
        {o.probes?.map(p=><p key={p.name}>{p.name} · {l('DPS without modifier','移除后 DPS','移除後 DPS','제거 후 DPS')} {fmt('',-p.delta)}%</p>)}
        {o.rounds.map((r,i)=><p key={i}>{i+1}. {r.strategy} · {r.assessed}/{r.fetched} {l('tested','已试穿','已試穿','비교')}</p>)}
        <small>{o.stop}</small>
      </details>
      <div className="offer-tools">{([['DPS ↑',picks.top],[l('Value','性价比','性價比','가성비'),picks.value],[l('Keep EHP & resists','兼顾生存','兼顧生存','생존 유지'),picks.stable]] as const).map(([title,row])=>row&&<button key={title} onClick={()=>select(row.index)}>{title} · {letter(row.index)}</button>)}</div>
      {item.searchUrl&&<button onClick={()=>void window.pob2Agent?.openSource(item.searchUrl!)}>{l('View trade search','查看此候选的集市搜索','查看此候選的市集搜尋','거래소 검색 보기')} ↗</button>}
    </>}
    <div className="offer-picks">{o.candidates.map((c,i)=><button key={c.id} aria-pressed={i===index} onClick={()=>select(i)}>
      <small>{letter(i)} {o.preferredId===c.id&&l('Agent pick','助手推荐','助手推薦','추천')} <span>{o.ringSummary?l('Left','左戒','左戒','왼쪽'):c.verdict==='pass'?l('Pass','达标','達標','충족'):c.verdict==='fail'?l('Fail','未达标','未達標','미충족'):l('Unknown','待核实','待確認','미확인')}</span></small>
      <Icon item={c}/><strong title={c.name}>{itemName(c)}</strong><span>{c.price} {label(o.currency)}</span>
    </button>)}</div>
    <div className="offer-data"><table><thead><tr><th>{l('Stat','属性','屬性','능력치')}</th><th>{l('Current','当前','目前','현재')}</th>{o.candidates.map((c,i)=><th key={c.id}>{l('Option ','候选 ','候選 ','후보 ')}{letter(i)}</th>)}</tr></thead>
    <tbody>{keys.map(k=>{
      const stats=o.candidates.map(c=>c.metrics.find(m=>m.key===k))
      const first=stats.find(Boolean)
      return <tr key={k}><th>{label(k)}</th><td>{first?fmt(k,first.before):'—'}</td>
        {stats.map((m,i)=><td key={i} data-selected={i===index} data-trend={m&&Math.sign(m.delta)}>{m?fmt(k,m.after):'—'}</td>)}</tr>
    })}</tbody></table></div>
    <div className="offer-tools"><button onClick={()=>quote('请结合刚才的试穿结果，解释候选 '+letter(index)+'「'+itemName(item)+'」的收益和代价。')}>＋ {l('Quote','引用到对话','引用到對話','인용')}</button>
    <button onClick={()=>ask('重新搜索')}>{l('Find more','找更多','找更多','더 찾기')}</button></div>
    {!o.ringSummary&&allowCombo&&item.localRaw&&<button onClick={()=>ask('按上一轮的候选 '+letter(index)+' 试穿，再用 3 点天赋提高生存。请对比原构筑和组合方案。')}>试穿 {letter(index)} 后再规划 3 点天赋</button>}
    <ItemDetail o={o} index={index} ask={ask}/>
  </div>
}
export function ItemDetail({ o, index, ask }: { o: OfferReport; index: number; ask: (s: string) => void }) {
  const {l,label,itemName,itemText}=useResultText()
  const c = o.candidates[index]
  if (!c) return null
  return (
    <div className="ev-item">
      <small>
        {l('Option ','候选 ','候選 ','후보 ')}{String.fromCharCode(65 + index)} · {c.price} {label(o.currency)}
      </small>
      <Icon item={c} />
      <h3 title={c.name}>{itemName(c)}</h3>
      {c.name !== c.baseType && <small title={c.baseType}>{itemText(c.baseType)}</small>}
      <div>
        {c.mods.map((m, i) => (
          <p key={i} title={m}>{itemText(m)}</p>
        ))}
      </div>
      <p>{o.ringSummary?l('Preview only','单件预览','單件預覽','미리보기'):c.reasons.join(' · ') || (c.verdict==='pass'?l('Pass','已通过本次试穿条件','符合試穿條件','충족'):l('Not verified','未确认达标','未確認達標','미확인'))}</p>
      <button
        onClick={() =>
          ask(
            '解释候选 ' +
              String.fromCharCode(65 + index) +
              '「' +
              itemName(c) +
              '」的试穿差异，区分已验证的变化与可能原因。',
          )
        }
      >
        {l('Ask about this item','追问这件装备','追問這件裝備','장비 질문')}
      </button>
    </div>
  )
}
type Props = {
  initialPage?:number
  quote?:(s:string)=>void
  branch?:(b:AgentBuildSnapshot)=>void
  latest?:()=>AgentBuildSnapshot|undefined
  task: AgentTask
  build?: AgentBuildSnapshot
  ask: (s: string) => void
  selected?: number
  inspect: (d: Detail) => void
  openMarket?: () => void
  busy: boolean
}
function Offers({ task, ask, selected, inspect, openMarket, busy, o }: Props & { o: OfferReport }) {
  const {l,label,fmt:number,itemName,itemText}=useResultText()
  const [chosen, pick] = useState<number>()
  if(o.listings?.length)return <section className="ev-card ev-quotes">
    <h4>{l('Market listings · Not simulated','集市报价 · 未试穿','市集報價 · 未試穿','거래소 매물 · 미착용')}</h4>
    <small>{o.league} · {o.fetchedAt&&new Date(o.fetchedAt).toLocaleString()} · {o.listings.length} {l('items','件样本','件樣本','개')}</small>
    {o.listings.map(row=><details key={row.ref}>
      <summary><Icon item={{name:row.name,baseType:row.base}}/><span>{row.ref} · {itemText(row.name)}<small>{itemText(row.base)}</small></span><strong>{row.price} {label(o.currency)}</strong></summary>
      {row.mods.map((m,i)=><p key={i}>{itemText(m)}</p>)}
      <button onClick={()=>void window.pob2Agent?.openSource(row.url).catch(()=>openMarket?.())}>{l('Open search','查看对应集市搜索','查看對應市集搜尋','검색 열기')} ↗</button>
    </details>)}
  </section>
  const match = preferredOffer(o)
  const active = selected ?? chosen ?? Math.max(0, match)
  const item = o.candidates[active]
  const losses = item?.metrics.filter(m=>m.delta<0 && names[m.key] && (m.key==='TotalEHP'||m.key.endsWith('Resist')))
    .map(m=>label(m.key)+' '+number(m.delta)+(m.key.endsWith('Resist')?l(' pp',' 点',' 點','%p'):'')) || []
  const best=o.candidates[match]
  const priority=o.preferDamage?'DPS 提升优先':o.preferCheap?'价格优先':o.targets.length?'目标抗性优先':'有效生命优先'
  const targets = o.targets.map((k) => resists[k as Resist]?.[0]).join('、')
  return (
    <>
    {o.ringSummary&&<><p className="rp-conclusion">{o.ringSummary.split('\n')[0]}</p><h4>{l('Left ring preview only','单件仅预览左戒，推荐以联合试算为准','單件僅預覽左戒，以聯合試算為準','왼쪽 반지 미리보기 전용')}</h4></>}
    {!o.ringSummary && best && !o.alreadyCapped && <p className="offer-conclusion">本次试穿有 {o.candidates.filter(c=>c.verdict==='pass').length} 件达标。按{priority}，首选<button className="ev-inline" onClick={()=>{pick(match);inspect({task:task.id,index:match})}}>{itemName(best)}</button>。</p>}
    <section className="ev-card" data-comparing={selected!==undefined}>
      <small>
        官方集市 · {o.realm === 'cn' ? '国服' : '国际服'} {o.league} · ≤ {o.maxPrice} {label(o.currency)} ·{' '}
        {targets} {o.goal?.basis==='full'?' · Full DPS':o.preferDamage?' · 技能 DPS':''}{o.goal?.keepSpirit?' · 精魂不降':''} {o.keepDamage ? ' · 保持伤害' : o.maxLossPercent!=null?' · 伤害最多下降 '+o.maxLossPercent+'%':''}
      </small>
      {o.error ? (
        <p role="alert">{failures[o.error] || '本次查询没有完成'}</p>
      ) : (
        <>
          {item&&selected!==undefined?<div className="offer-verdict">
            <Icon item={item}/><div><h4>{o.ringSummary?l("Preview","单件预览","單件預覽","미리보기"):match===active?'符合条件':item.verdict==='pass'?'符合条件':item.verdict==='fail'?'不符合条件':'待核实'} · {itemName(item)}</h4>
            <p>{item.reasons.join(' · ') || relevant(o,item).filter(m=>o.targets.includes(m.key)||m.key.endsWith('DPS')).map(m=>label(m.key)+' '+(m.delta===0?l('Same','持平','持平','동일'):number(m.before)+(m.key.endsWith('Resist')?'%':'')+' → '+number(m.after)+(m.key.endsWith('Resist')?'%':''))).join(' · ')}</p></div><strong>{item.price} {label(o.currency)}</strong>
          </div>:<h4>
            {o.ringSummary?l("Preview","单件预览","單件預覽","미리보기"):match >= 0
              ? priority+' · ' + itemName(o.candidates[match])
              : o.total === 0
                ? '没有匹配的商品'
                : '本次样本中未验证到达标装备'}
          </h4>}
          {losses.length>0 && <strong className="ev-warning">{itemName(item)} 的代价 · {losses.join(' · ')}</strong>}
          {o.candidates.map((c, i) => (
            <button
              key={c.id}
              className="ev-listing"
              aria-pressed={i === active}
              onClick={() => {
                pick(i)
                inspect({ task: task.id, index: i })
              }}
            >
              <Icon item={c} />
              <span>
                <strong>
                  {String.fromCharCode(65 + i)} · {itemName(c)}
                </strong>
                <small>
                  {c.reasons.join(' · ') ||
                    relevant(o, c)
                      .filter((m) => o.targets.includes(m.key) || m.key.endsWith('DPS'))
                      .map(
                        (m) =>
                          (label(m.key)) +
                          ' ' +
                          (m.delta === 0
                            ? l('Same','持平','持平','동일')
                            : (m.delta > 0 ? '+' : '') + number(m.delta) + (m.key.endsWith('Resist') ? l(' pp',' 点',' 點','%p') : '')),
                      )
                      .join(' · ') ||
                    '已试穿'}
                </small>
              </span>
              <span>
                {c.price} {label(o.currency)}
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
          {item && (
            <>
              <Metrics
                rows={relevant(o, item).filter(
                  (m) => o.targets.includes(m.key) || m.key.endsWith('DPS') || m.key === 'TotalEHP',
                )}
              />

              <details>
                <summary>{l('Modifiers and checks','查看词缀与试穿依据','詞綴與試穿依據','속성 및 비교 근거')}</summary>
                <Metrics
                  rows={relevant(o, item).filter(
                    (m) => !o.targets.includes(m.key) && !m.key.endsWith('DPS') && m.key !== 'TotalEHP',
                  )}
                />
                <p>{item.mods.map(itemText).join(' · ')}</p>
                <small>
                  对照 {task.build?.name} · 武器组 {task.build?.weaponSet} · 同一槽位替换。未解析的商品不参与推荐。
                </small>
              </details>
            </>
          )}
          <small>
            {o.fetchedAt && new Date(o.fetchedAt).toLocaleTimeString()} · {o.rounds?.length?o.rounds.length+' 轮':'命中 '+o.total} · 取回 {o.fetched} · 试穿{' '}
            {o.assessed} {!o.ringSummary&&<>· 达标 {o.candidates.filter((c) => c.verdict === 'pass').length}</>}
          </small>
        </>
      )}
      <footer>
        {o.url && (
          <button onClick={() => void window.pob2Agent?.openSource(o.url!).catch(() => openMarket?.())}>
            {l('View search','查看原搜索','檢視搜尋','검색 보기')}
          </button>
        )}
        {o.error && openMarket && <button onClick={openMarket}>{l('Open trade','打开官方集市','開啟官方市集','거래소 열기')}</button>}
        <button disabled={busy} onClick={() => ask(task.question)}>
          {o.error ? '按原条件重试' : '刷新报价'}
        </button>
      </footer>
    </section></>
  )
}
function Project({ p, blocks, build, ask,branch,latest,busy,quote,initialPage=0 }: Pick<Props, "initialPage" | 'quote' | 'build' | 'ask' | 'branch' | 'latest' | 'busy'> & { p: AgentProject; blocks?:UiBlock[] }) {
  const [i, set] = useState(p.focus??0),
    [page, turn] = useState(initialPage)
  const [tree, load] = useState<TreeData>(),
    [failure, error] = useState(''),
    [image, show] = useState('')
  const {lang,l,label,fmt:number}=useResultText()
  const nodeLabel=(id:string)=>tree?.nodes[id]?getLocalizedNodeSearchName(tree.nodes[id],lang)||tree.nodes[id].name:id
  const dialog = useRef<HTMLDialogElement>(null)
  const [expanded, expand] = useState(false)
  const plan = p.plans[i]
  const step = plan?.steps
    ?.slice()
    .reverse()
    .find((s) => s.kind === 'tree')
  const slide = p.slides[page],
    art = slide ? slide.image : p.assets[page]
  const count = p.slides.length || p.assets.length
  const [exporting, setExporting] = useState(false)
  async function exportDeck(html=false) {
    if (!build || exporting) return
    setExporting(true)
    try {
      if (p.slides.some((s) => s.version && s.version !== 'base')) throw Error()
      if(html){
        const tree=p.slides.some(s=>s.image?.kind==='tree')?await treeFor(build.xml):undefined
        const doc=document.implementation.createHTMLDocument('构筑讲解')
        const style=doc.createElement('style')
        style.textContent='body{margin:auto;max-width:960px;background:#111;color:#eee;font:18px/1.7 system-ui;padding:2em}h2,summary{color:#ecc98d}img{max-width:100%}section{padding:1em;border-bottom:1px solid #444;break-after:page}summary{cursor:pointer}p{white-space:pre-wrap}'
        doc.head.append(style)
        for(const s of p.slides){
          const sec=doc.createElement('section')
          sec.innerHTML='<h2></h2><p></p><details><summary>讲稿</summary><p contenteditable="true"></p></details>'
          sec.querySelector('h2')!.textContent=s.title
          sec.querySelector('p')!.textContent=s.body
          sec.querySelector('details p')!.textContent=s.notes||s.body
          if(s.image){
            const img=doc.createElement('img')
            img.src=(await renderPicture(build.xml,s.image,tree)).url
            img.alt=s.title
            sec.querySelector('details')!.before(img)
          }
          doc.body.append(sec)
        }
        const a=document.createElement('a')
        a.download='SuperPoE2-Build.html'
        a.href=URL.createObjectURL(new Blob(['<!doctype html><meta charset="utf-8">',doc.documentElement.outerHTML],{type:'text/html'}))
        a.click()
        setTimeout(()=>URL.revokeObjectURL(a.href),60000)
        return
      }
      const deck = await makeDeck(
        p.slides,
        () => build.xml,
        p.slides.some((s) => s.image?.kind === 'tree') ? await treeFor(build.xml) : undefined,
      )
      await deck.writeFile({ fileName: 'SuperPoE2-Build.pptx', compression: true })
    } catch {
      error('无法直接导出，请打开讲解编辑核对素材版本。')
    } finally {
      setExporting(false)
    }
  }
  useEffect(() => {
    let live = true
    load(undefined)
    show('')
    error('')
    if (!build) return
    async function draw() {
      const t = step || art?.kind === 'tree' ? await treeFor(build!.xml) : undefined
      if (live) load(t)
      if (!art || !live) return
      const img = await renderPicture(build!.xml, art, t)
      if (live) show(img.url)
    }
    void draw().catch(() => {
      if (live) error('无法加载对应版本的图像，已保留计算结果。')
    })
    return () => {
      live = false
    }
  }, [build?.xml, step, art])
  const rows = Object.entries(plan?.before || {}).flatMap(([key, before]) => {
    const after = plan?.after?.[key]
    return before == null || after == null || (before === after && key !== plan.objective && !key.endsWith('DPS'))
      ? []
      : [{ key, before, after, delta: after - before }]
  })
  return (
    <>
      {!blocks?.some(b=>b.type==='DamageChart')&&p.charts?.map((chart) => (
        <section className="ev-card" key={chart.title}>
          <h4>
            <TrendingUp size={16} />
            {chart.title}
          </h4>
          {chart.rows.map((r, j) => (
            <div className="ev-bar" key={j}>
              <span>{r.label}</span>
              <i>
                <em
                  style={{
                    width: (100 * Math.abs(r.value)) / Math.max(1, ...chart.rows.map((a) => Math.abs(a.value))) + '%',
                  }}
                />
              </i>
              <b>
                {number(r.value)}
                {r.unit}
              </b>
              <small>{r.note}</small>
            </div>
          ))}
        </section>
      ))}
      {plan && (
        <section className="ev-card">
          <h4>
            <ShieldCheck size={17} />
            {label(plan.objective)} · {label(plan.mode||'COMBAT')}{' '}
            {plan.tested ? ' · '+l('Tested','已试算','已試算','계산 완료')+' '+plan.tested : ''}
          </h4>
          <footer>
            {p.plans.map((a, j) => (
              <button key={j} aria-pressed={j === i} onClick={() => set(j)}>
                {p.growth?'Lv.'+a.steps?.map(s=>s.kind==='tree'?s.level:undefined).find(Boolean):(label(a.objective))+' '+(j+1)} · {a.score == null ? '' : (a.score > 0 ? '+' : '') + number(a.score)}
              </button>
            ))}
          </footer>
          {plan.pointsUsed && <p>
            {l('Budget','预算','預算','예산')} {plan.pointsUsed.budget} · {l('Spent','已用','已用','사용')} {plan.pointsUsed.spent}
            {!!plan.pointsUsed.refunded && <> · {l('Refunded','退回','退回','반환')} {plan.pointsUsed.refunded}</>}
            {' · '}{l('Remaining','剩余','剩餘','잔여')} {plan.pointsUsed.remaining}
          </p>}
          {plan.steps?.some(s=>s.kind==='offer')&&<section className="ev-card">
            <h4>{l('Equipment snapshot','换装快照','換裝快照','장비 스냅샷')}</h4>
            {plan.steps.map((s,k)=>s.kind==='offer'?<div key={k} style={{display:'flex',flexWrap:'wrap',gap:8}}>
              <span>{label(s.slot)}</span><b>{s.name}</b>
              {s.price!=null&&<span style={{marginLeft:'auto'}}>{number(s.price)} {label(s.currency||'')}</span>}
            </div>:null)}
            <small>{l('Historical quotes. Recheck availability before buying.','价格来自试穿时的挂牌，购买前请重新核对。','價格來自試穿時的刊登，購買前請重新核對。','시뮬레이션 시점의 가격입니다. 구매 전 다시 확인하세요.')}</small>
          </section>}
          {plan.steps?.map((s,k)=>s.kind==='gem'?<div key={k}>{s.replacement?'':s.enabled?'+':'−'} {label(s.skill||s.groupId)}{s.replacement?' → '+label(s.replacement.nameSpec):''} · #{s.index}</div>:null)}
          {p.growth&&<details open className="growth-list">
            <summary>{l('Leveling','成长路线','成長路線','레벨링')} · {p.growth.from} → {p.growth.to}</summary>
            <small>{l('One ordinary point per level. No bonus points.','每级按 1 个普通天赋点计算，不含奖励。','每級按 1 個普通天賦點計算，不含獎勵。','레벨당 일반 포인트 1개, 보너스 제외')}</small>
            {plan.levelOnly&&<>
              <p>{l('Current → Level only → Allocated','当前 → 仅升级 → 升级并加点','目前 → 僅升級 → 升級並加點','현재 → 레벨만 → 패시브 적용')}</p>
              {[...new Set([plan.objective,'TotalEHP','SkillDPS'])].map(k=>plan.levelOnly?.[k]!=null&&<p key={k}>{label(k)} · {[plan.before,plan.levelOnly,plan.after].map(v=>v?.[k]==null?'—':number(v[k]!)).join(' → ')}</p>)}
            </>}
            {p.growth.steps.map(s=><div key={s.level}><b>Lv.{s.level}</b><span>{s.node?nodeLabel(s.node):l('Save','留点','留點','보류')}</span><small>{l('Left','剩余','剩餘','남음')} {s.remaining}</small></div>)}
          </details>}
          {!!plan.refunds?.length && <p>依次退回 · {plan.refunds.map(nodeLabel).join(" → ")}</p>}
          {step && !plan.refunds?.length && plan.score != null && plan.score <= 0 && (
            <strong className="ev-warning">
              这条路线没有提高{label(plan.objective)}，建议保留点数。
            </strong>
          )}
          <Metrics rows={rows} />
          {build && tree && step && <>
            <button onClick={()=>{expand(true);dialog.current?.showModal()}}>{l('Expand tree and comparison','展开天赋图与试算','展開天賦圖與試算','패시브 비교 확대')}</button>
            <dialog ref={dialog} aria-label="天赋路线详情" className="ev-route-dialog" onClose={()=>expand(false)}>
              {expanded && <div className="ev-card">
                <footer><h4>方案 {i+1} · {label(plan.objective)}</h4>
                  <button style={{marginLeft:'auto'}} onClick={()=>dialog.current?.close()}>{l('Back to chat','返回对话','返回對話','대화로 돌아가기')}</button>
                </footer>
                <Metrics rows={rows}/>
                {p.plans.length>1&&!p.growth&&p.plans.every(plan=>plan.steps?.length===1&&plan.steps[0].kind==='tree')?<div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(350px,100%),1fr))',gap:16}}>
                  {p.plans.map((other,j)=>{
                    const change=other.steps![0]
                    if(change.kind!=='tree')return null
                    return <section key={j} style={{minWidth:0}}><h4>{l('Plan','方案','方案','계획')} {j+1} · {label(other.objective)} · {l('Passives only','仅改天赋','僅改天賦','패시브만')}</h4>
                      <p>{label('TotalEHP')} {other.after?.TotalEHP?.toFixed(1)??'—'} · {label('SkillDPS')} {other.after?.SkillDPS?.toFixed(1)??'—'}</p>
                      {other.pointsUsed&&<p>{l('Spent','已用','已用','사용')} {other.pointsUsed.spent} · {l('Remaining','剩余','剩餘','잔여')} {other.pointsUsed.remaining}</p>}
                      <RouteMap preview xml={build.xml} tree={tree} change={change} added={other.path} labels={new Map(other.path.map(id=>[id,nodeLabel(id)]))} disabled={false} update={()=>{}}/>
                    </section>
                  })}
                </div>:<RouteMap preview quote={quote?s=>{dialog.current?.close();quote(s)}:undefined} xml={build.xml} tree={tree} change={step} added={plan.path}
                  labels={new Map([...(plan.refunds||[]),...plan.path].map(id=>[id,nodeLabel(id)]))} disabled={false} update={()=>{}}/>}

              </div>}
            </dialog>
          </>}
          {build && tree && step && !blocks?.some(b=>b.type==='PassiveTree'&&b.evidence.includes('revision-'+(i+1))) && (
            <RouteMap
              key={i}
              preview
              quote={quote}
              xml={build.xml}
              tree={tree}
              change={step}
              added={plan.path}
              labels={new Map([...(plan.refunds||[]),...plan.path].map(id=>[id,nodeLabel(id)]))}
              disabled={false}
              update={() => {}}
            />
          )}
          {build&&latest&&branch&&!!plan.steps?.length&&<ConversationPlan key={i+'-'+build.contextId} build={build} plan={plan} branch={branch} latest={latest} busy={busy}/>}
          {step&&tree&&quote&&!!plan.path.length&&<button disabled={busy} onClick={()=>quote('方案 '+(i+1)+' · 路线 '+plan.path.map(id=>nodeLabel(id)+' #'+id).join(' → ')+'。')}>引用路线到对话</button>}
          {step && !step.locked?.length && !step.exclude?.length && !step.allocation && !p.growth && !plan.steps?.some(s=>s.kind==='offer') && (plan.refunds?.length && !step.budget ? (
            <footer>
              <button onClick={()=>ask('退回'+plan.refunds!.length+'点天赋，尽量保生存')}>优先生存</button>
              <button onClick={()=>ask('退回'+plan.refunds!.length+'点天赋，尽量保伤害')}>优先伤害</button>
            </footer>
          ) : step.budget && !plan.refunds?.length ? (
            <footer>
              <button onClick={() => ask('用 ' + step.budget + ' 点天赋重新规划，优先提高生存。')}>{l('Defence','改看生存路线','生存路線','방어 경로')}</button>
              <button onClick={() => ask('用 ' + step.budget + ' 点天赋重新规划，优先提高伤害。')}>{l('Damage','改看输出路线','傷害路線','공격 경로')}</button>
            </footer>
          ) : null)}
        </section>
      )}
      {count > 0 && (
        <section className="ev-card">
          <h4>
            {slide?.title || art?.caption || '构筑图解'} · {page + 1} / {count}
          </h4>
          {image && (
            <a download="SuperPoE2.png" href={image}>
              <img className="ev-picture" src={image} alt="构筑讲解图" />
            </a>
          )}
          {slide && <p>{slide.body}</p>}
          {slide?.notes&&slide.notes!==slide.body&&<details><summary>{l('Speaker notes','讲稿','講稿','발표 노트')}</summary><p>{slide.notes}</p></details>}
          {count>1&&<footer>{Array.from({length:count},(_,j)=><button key={j} aria-pressed={j===page} onClick={()=>turn(j)} title={p.slides[j]?.title||p.assets[j]?.caption}>{j+1}</button>)}</footer>}
          <footer>
            {slide && build && (
              <button disabled={exporting} onClick={() => void exportDeck()}>
                {exporting ? l('Exporting…','正在导出…','正在匯出…','내보내는 중…') : l('Export PPTX','导出 PPTX','匯出 PPTX','PPTX 내보내기')}
              </button>
            )}
            {slide&&build&&<button disabled={exporting} onClick={()=>void exportDeck(true)}>{l('Offline HTML','离线网页','離線網頁','오프라인 HTML')}</button>}
            <button disabled={!page} onClick={() => turn(page - 1)}>
              {l('Previous','上一页','上一頁','이전')}
            </button>
            <button disabled={page + 1 >= count} onClick={() => turn(page + 1)}>
              {l('Next','下一页','下一頁','다음')}
            </button>
          </footer>
        </section>
      )}
      {failure && <small>{failure}</small>}
      {!build && (step || art) && <small>历史结果保留了原始数值，切回当时的构筑可预览图像。</small>}
    </>
  )
}
export function TurnEvidence(props: Props) {
  const result = props.task.result
  if (result.status !== 'answered' && result.status !== 'model-error') return null
  return (
    <>
      {result.status==='model-error'&&(result.project||result.offers)&&<p className="ev-warning">模型未完成解读。以下是已返回的工具结果，未完成的部分不计入结论。</p>}
      {result.offers && <Offers {...props} o={result.offers} />}
      {result.project && <Project blocks={result.status==='answered'?validateBlocks(result.ui,result):undefined} p={result.project} {...props} />}
    </>
  )
}
