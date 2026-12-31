import { GemFacts, ReadingPanel, useReading } from './reading'
import { useTranslation } from '@/i18n/useTranslation'
import {KnowledgeLinks} from '../agent/KnowledgeLinks'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {RollPreview} from './RollPreview'
import { FallbackImage } from '@/components/FallbackImage'
import { TreeAssetImage } from '@/components/TreeAssetImage'
import { getTreeAssetSprite, loadTreeAssetIndex } from '@/engine/treeAssetIndex'
import { loadItemIconIndex, resolveItemIconName, type ItemIconIndex } from '@/engine/itemIcons'
import { Ellipsis, ChevronDown, Droplets, BookMarked, Download, LibraryBig, Hammer, PawPrint, MapPin, Skull, Map as MapIcon, Braces, BookOpen, Boxes, ChevronLeft, ChevronRight, CircleCheck, Coins, Database, Gem, Layers3, ListFilter, LoaderCircle,
  MessageSquare, Settings2, Network, RefreshCw, Search, ShieldCheck, Sparkles, Swords, Trash2, X, Zap } from 'lucide-react'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { DeskChat, type DeskProps } from '../agent/DeskChat'
import {PersonalIndex} from './PersonalIndex'
import { attachCatalog } from './agentReader'
import { createCatalog, identity, type Entity } from './catalog'
import type { Operation, Result } from './index.worker'
import { sources, pathFor } from './sources'
import { browseRows, pairedRows, topic, visible, type SourceFilter, type Topic } from './browse'
import './workspace.css'
import { TaskProgress, updateSteps, type Step } from './TaskProgress'
import { emotionMaterials, recipeMatches } from './anoint'

const categories = {
  skill: ['技能', Zap], passive: ['天赋', Network], keyword: ['游戏机制', BookOpen],
  modifier: ['装备词缀', ListFilter], currency: ['通货', Coins],
  base: ['装备底材', Swords], unique: ['暗金装备', Boxes], augment: ['符文与灵核', Gem],
  craft: ['制作工艺', Hammer], minion: ['召唤物与灵体', PawPrint], area: ['区域', MapPin],
  boss: ['首领', Skull], map: ['地图与引路石', MapIcon], atlas: ['异界天赋', Network], quest: ['任务与奖励', BookOpen], rule: ['属性与规则', Braces],
} as const
const kinds = Object.keys(categories) as Topic[]
const skillLabels = { active: '主动', granted: '授予', support: '辅助', hidden: '隐藏' }
const labels: Record<string, string> = {
  ModAssassinCoin: '刺客硬币', ModBloodmarked: '血印', ModVeiled: '亵渎', Desecrated: '亵渎',
  Prefix: '前缀', Suffix: '后缀', Corrupted: '腐化', SpecialCorrupted: '特殊腐化', Exclusive: '专属',
  ModItem: '装备', ModItemExclusive: '专属词缀', ModJewel: '珠宝', ModCharm: '护符', ModFlask: '药剂', ModCorrupted: '腐化',
  ring: '戒指', amulet: '项链', belt: '腰带', wand: '法杖', mace: '锤', bow: '弓', sword: '剑', spear: '长矛',
  attribute: '属性', life: '生命', mana: '魔力', damage: '伤害', resist: '抗性',
  sustained: '持续', lightning: '闪电', spell: '法术', projectile: '投射物', duration: '持续时间', attack: '攻击',
  cold: '冰霜', fire: '火焰', area: '范围', support: '辅助', intelligence: '智慧', strength: '力量',
  dexterity: '敏捷', repeatable: '可重复', Normal: '普通', Notable: '显著', Keystone: '核心',
  JewelSocket: '珠宝插槽', ClassStart: '职业起点', AscendClassStart: '升华起点',
}
const format = (value: number) => value.toLocaleString('en-US')
const title = (row: Entity) => row.zhCN || row.name
const size = 40

interface IconAssets {
  items: ItemIconIndex | null
  tree: Awaited<ReturnType<typeof loadTreeAssetIndex>> | null
}
const LocalIcons = createContext<(IconAssets & { pairs: Map<Entity, Entity> }) | null>(null)

function Icon({ row }: { row: Entity }) {
  const icons = useContext(LocalIcons)
  const item = icons?.pairs.get(row) || row
  const Fallback = categories[topic(row)][1]
  const sprite = item.passive && icons?.tree && getTreeAssetSprite(icons.tree, item.icon)
  const name = item.ref.kind === 'guide'
    ? (/^(skills|crafting|catalysts):/.test(item.ref.id) ? item.ref.id.split(':')[1] : '')
    : ['base', 'unique', 'augment', 'currency', 'craft'].includes(item.ref.kind) ? item.name : ''
  const src = item.skill ? item.icon : name && resolveItemIconName(name.normalize('NFKD'), icons?.items || null)
  return <span className={'kw-icon kw-' + row.ref.kind}>
    {sprite ? <TreeAssetImage sprite={sprite} alt="" decoding="async" fallback={<Fallback />} />
      : src?.startsWith('/assets/') ? <FallbackImage src={src} alt="" decoding="async" fallback={<Fallback />} />
      : <Fallback />}
  </span>
}

type Library = { data: Result; catalog: ReturnType<typeof createCatalog>; rows: Entity[]; pairs: Map<Entity, Entity>; oils: Map<string, Entity> }
const oilName = (library: Library, key: string) => library.oils.get(key)?.zhCN || key
const shortOil = (library: Library, key: string) => oilName(library, key).replace(/^.*液化/, '')
const originText = (e: Entity) => e.stats.find(s => s.startsWith('掉落来源')) ||
  e.stats.find(s => s.startsWith('获取来源')) || e.stats[0] || (e.fetchedAt ? '页面未列出来源' : '可按需查询来源')
function prepare(data: Result): Library {
  const collator = new Intl.Collator('zh-CN')
  const rows = data.rows.filter(visible).sort((a, b) =>
    kinds.indexOf(topic(a)) - kinds.indexOf(topic(b))
    || Number(b.currency?.category === '通货') - Number(a.currency?.category === '通货')
    || Number(b.modifier?.table === 'ModItem') - Number(a.modifier?.table === 'ModItem')
    || Number(b.ref.id === 'SparkPlayer') - Number(a.ref.id === 'SparkPlayer')
    || Number(!!b.zhCN) - Number(!!a.zhCN) || collator.compare(title(a), title(b))
    || (a.modifier?.level ?? 0) - (b.modifier?.level ?? 0))
  const catalog = createCatalog(data.rows, data.edges)
  return { data, rows, catalog, pairs: pairedRows(rows, catalog.get), oils: emotionMaterials(rows) }
}

const Attach=createContext<(row:Entity)=>void>(()=>{})
function Details({ row, library, jump, back, source, loadDetail, busy, compact }: {
  compact?: boolean
  source: SourceFilter; loadDetail: (id: string) => void; busy: boolean
  row: Entity; library: Library; jump: (to: Entity) => void; back?: () => void
}) {
  const { catalog, data } = library
  const attach=useContext(Attach)
  const [raw, setRaw] = useState(false)
  const {lang}=useTranslation()
  const view=useReading(compact?row:undefined,lang)
  const organized=!!view.data&&!raw
  const shownName=raw?row.name:lang==='zh-rCN'&&row.zhCN||view.data?.title||row.name
  const type = row.ref.kind
  const [level, setLevel] = useState(0)
  const selected = row.levels?.[level]
  const mod = row.modifier
  const extensions = source === 'local' ? [] : (row.references ?? []).flatMap(link => {
    const target = catalog.get(link.target)
    return target?.ref.kind === 'guide' && visible(target) ? [target] : []
  })
  const refs = row.references?.filter(link => link.target.kind !== 'guide' && source !== 'external') ?? []
  const crafting=refs.flatMap(link=>{
    const target=catalog.get(link.target)
    return target?.ref.kind==='craft' && visible(target)?[target]:[]
  })
  const supplements = type === 'guide' ? [row] : extensions
  const variants = mod && library.rows.filter(item => item.modifier?.table === mod.table
    && item.modifier.group === mod.group && item.modifier.type === mod.type)
    .sort((a, b) => a.modifier!.level - b.modifier!.level)
  const description = !raw&&lang==='zh-rCN'&&row.descriptionZhCN || row.description
  const links = (direction: 'out' | 'in') => catalog.related(row.ref, direction)
    .map(edge => catalog.get(direction === 'out' ? edge.to : edge.from))
    .filter((e): e is Entity => !!e && visible(e))
  const direct = links('out')
  const reverse = type === 'keyword' ? links('in') : []
  const tags = [...new Set([...(row.section ? [row.section] : []), ...row.tags.filter(tag => !tag.startsWith('grants_'))])]
  const similar = type === 'skill' ? library.rows.filter(e => e.ref.kind === 'skill' && e !== row
    && e.skill?.type === row.skill?.type && tags.filter(tag => e.tags.includes(tag)).length >= 2)
    .sort((a, b) => tags.filter(t => b.tags.includes(t)).length - tags.filter(t => a.tags.includes(t)).length).slice(0, 6) : []
  function fold(title:string, body:React.ReactNode, collapse=true){
    return compact && collapse ? <details className="rp-fold"><summary>{title}</summary>{body}</details> : <section><h3>{title}</h3>{body}</section>
  }
  const group = (label: string, items: Entity[]) => items.length > 0 && fold(label + " · " + items.length,
    <div className="kw-links">{items.map(item => <button key={identity(item.ref)} onClick={() => jump(item)}>
      <Icon row={item} /><span>{title(item)}{type === 'passive' && <small> #{item.ref.id}</small>}</span><ChevronRight />
    </button>)}</div>
  )
  const linked=(value:string)=>value.split(/(\[[^\]]+\])/g).map((part,i)=>{
    if(!part.startsWith('['))return part
    const [id,name]=part.slice(1,-1).split('|')
    const target=direct.find(item=>item.ref.id===id)
    return target?<button className="kw-inline" key={i} onClick={()=>jump(target)}>{name||title(target)}</button>:name||id
  })
  return <article ref={view.setNode} className="kw-detail kw-panel">
    <div className="kw-crumb"><button onClick={()=>attach(row)}>＋ 引用到对话</button>{back && <button onClick={back}><ChevronLeft />返回</button>}游戏知识库 <ChevronRight /> {categories[topic(row)][0]}
      <span className={'kw-origin' + (type === 'guide' ? ' remote' : '')}>{type === 'guide' ? '扩展资料' : '随包资料'}</span>
      <small title={row.ref.id}>{row.ref.id}</small></div>
    <div className="kw-hero">
      <Icon row={row} />
      <div><h2>{shownName}</h2>{mod ? <p>{mod.affix || mod.group}</p> : row.name !== shownName && <p>{row.name}</p>}
        <div className="kw-tags">{tags.map(tag => <span key={tag}>{labels[tag] || tag}</span>)}</div>
      </div>
    </div>
    {['boss', 'area', 'minion', 'map'].includes(type) && <p className="kw-muted">PoB 预设资料，可能包含历史内容，当前版本可用性待核实。</p>}
    {row.evidence.warnings.includes('translation-rejected') && <p className="kw-muted">部分译文的数值、单位或引用与原文不一致，已保留原文。</p>}
    {type === 'rule' && <p className="kw-muted">PoB 静态模板与映射，实际效果以构筑计算结果为准。</p>}
    {tags.includes('多变体') && <p className="kw-muted">按版本或变体编号查看对应词条，不同版本或变体的效果不能直接叠加。</p>}
    {type === 'guide' && <p className="kw-muted">PoE2DB · 资料快照，适用赛季未核实。缺失记录不代表游戏中不存在。</p>}
    {row.skill && <div className="kw-facts">
      <div>技能类型<strong>{skillLabels[row.skill.type]}技能</strong></div>
      <div>宝石阶级<strong>{row.skill.tier || '—'}</strong></div>
      <div>等级上限<strong>{row.skill.naturalMaxLevel || '—'}</strong></div>
    </div>}
    {compact && row.skill?.type==='active' && !!row.skill.tier && row.skill.tier>0 && <p className="rp-acquire">获取方式 · 使用满足 {row.skill.tier} 阶要求的未切割技能宝石雕刻。</p>}
    {mod && <div className="kw-facts">
      <div>来源类型<strong>{labels[mod.table]}</strong></div>
      <div>词缀类型<strong>{labels[mod.type] || mod.type}</strong></div>
      <div>词缀等级<strong>{mod.level}</strong></div>
    </div>}
    {!!row.passive?.recipe?.length && <section><h3><Droplets />涂油配方 <small>按顺序放入三瓶</small></h3>
      <div className="kw-tags">{row.passive.recipe.map((key, i) => {
        const material = library.oils.get(key)
        return material ? <button key={i} onClick={() => jump(material)}><Icon row={material} />{i + 1} · {title(material)}</button> : <span key={i}>{key}</span>
      })}</div></section>}
    {row.currency && <section><h3>通货信息</h3>
      {crafting.map(item=><details open key={identity(item.ref)}>
        <summary>随包制作效果 · {item.section}</summary>
        {(item.statsZhCN||item.stats).slice(0,6).map((line,i)=><p key={i}>{line}</p>)}
        <button onClick={()=>jump(item)}>查看全部效果与词缀</button>
      </details>)}
      {!crafting.length && !extensions.some(item=>/^(crafting|catalysts):/.test(item.ref.id)) &&
        <p className="kw-muted">当前资料未收录可核实的用途。{!data.research?'可在知识库管理中补充制作通货与催化剂资料。':''}</p>}
      <p>交易标识 · {row.currency.tradeId || '暂无唯一映射'}</p>
      <p className="kw-code">{row.ref.id}</p>
      <small>本地名称目录不代表当前赛季可获取，实时价格请查看通货行情。</small>
    </section>}
    {compact&&<ReadingPanel view={view} raw={raw} toggle={()=>setRaw(!raw)} render={linked}/>}
    {!organized&&description&&<section><h3>{type==='unique'?'背景故事':'效果说明'}
      {!view.data&&lang==='zh-rCN'&&row.descriptionZhCN&&row.description&&<button onClick={()=>setRaw(!raw)}>{raw?'查看译文':'查看原文'}</button>}
    </h3><p>{linked(description)}</p></section>}
    {row.skill && <section><h3>技能参数与宝石{selected&&<select aria-label="技能等级" value={level} onChange={e => setLevel(Number(e.target.value))}>
      {row.levels?.map((l, i) => <option key={l.level} value={i}>Lv. {l.level}</option>)}</select>}</h3>
      <GemFacts row={row} level={level} organized={organized}/></section>}
    {supplements.map(extra => <section className="kw-extra" key={identity(extra.ref)}>
      <h3>{extra !== row && <span className="kw-origin remote">扩展资料</span>}{topic(extra) === 'skill' ? '技能获取与辅助' : extra.section}
        {extra !== row && <small>PoE2DB · 名称匹配，赛季待核实</small>}</h3>
      {['skill','minion'].includes(topic(extra)) && <div className="kw-fetch">
        <button disabled={busy} onClick={() => loadDetail(extra.ref.id)}><Download />
          {extra.fetchedAt ? '刷新详情' : topic(extra) === 'skill' ? '获取辅助与来源' : '获取出现区域'}</button>
        <small>{extra.fetchedAt ? '获取于 ' + new Date(extra.fetchedAt).toLocaleString('zh-CN') : '按需从 PoE2DB 读取并保存在本机'}</small>
      </div>}
      {extra !== row && topic(extra) === 'boss'
        ? <button className="kw-inline" onClick={() => jump(extra)}>{title(extra)} · {extra.tags.includes('宝库奖励') ? '查看宝库奖励' : '查看掉落表'} <ChevronRight /></button>
        : (extra!==row||!organized)&&extra.stats.map((s, i) => <p key={i}>{s}</p>)}
      {extra.evidence.warnings.some(w=>w.startsWith('snapshot-')&&Number(w.slice(9))<Date.now()-604800000)&&<small>该页已超过七天，请核对版本或更新资料。</small>}
      {extra.candidates?.length ? <small>辅助关系仅供筛选，实际效果请在 PoB 验证。</small> : null}
      {extra.candidates?.map(g => <details key={g.label} open={g.label.startsWith('推荐辅助')}>
        <summary>{g.label} · {g.ids.length}</summary><div className="kw-tags">
          {g.ids.map((id, i) => {
            const target = catalog.get({ ...extra.ref, id: 'skills:' + id })
            return target ? <button key={i} onClick={() => jump(target)}>{title(target)}</button> : <span key={i}>{id}</span>
          })}
        </div></details>)}
    </section>)}
    {refs.length > 0 && fold("关联资料 · "+refs.length,<div className="kw-links">
      {refs.map(({ target, label }, i) => {
        const item = catalog.get(target)
        return item && visible(item) && <button key={i} title={label} onClick={() => jump(item)}>
          <Icon row={item} /><span>{label}</span><ChevronRight /></button>
      })}</div>)}
    {!row.skill&&(!organized||type==='unique')&&type !== 'guide' && row.stats.length > 0 && fold(type === 'skill' ? '技能参数与宝石' : type === 'rule' ? '模板与映射' : '属性与效果', <>
      {row.statsZhCN&&<button onClick={()=>setRaw(!raw)}>{raw?'查看译文':'查看原文'}</button>}
      {type==='unique'&&row.section!=='动态暗金'?<RollPreview key={identity(row.ref)} lines={row.stats}/>: (raw?row.stats:row.statsZhCN||row.stats).map((s, i) => <p key={i} className={type === 'skill' && s.startsWith('Metadata/') ? 'kw-code' : undefined}>{s}</p>)}</>,row.stats.length>4)}
    {mod && <section><h3>词缀组 <small className="kw-code">{mod.group}</small></h3>
      {variants && variants.length > 1 && <div className="kw-variants">{variants.map(item =>
        <button key={item.ref.id} aria-pressed={row.ref.id === item.ref.id} onClick={() => jump(item)}>
          <small>Lv. {item.modifier!.level}</small>{item.name}</button>)}</div>}
      {mod.weights.length > 0 && <details><summary>PoB 标签与权重 · {mod.weights.length} 项</summary>
        <div className="kw-tags">{mod.weights.map(([key, weight], i) => <span key={i}>{labels[key] || key} · {weight}</span>)}</div>
        <small>按原表顺序展示。权重不等于出现概率，词缀等级不等于 Tier。</small></details>}
      {mod.tradeIds.length > 0 && <p className="kw-code">{mod.tradeIds.join(' · ')}</p>}
    </section>}
    {!description && !row.stats.length && !row.candidates?.length && !row.currency && <p className="kw-muted">当前版本仅收录基础信息。</p>}
    {row.passive?.ascendancy && <p>升华 · {row.passive.ascendancy}</p>}
    {group('相似技能 · 按共同标签', similar)}
    {!!similar.length&&<small>共同标签仅供查找，辅助兼容性与收益请在实验室中复算。</small>}
    {group(type === 'passive' ? '相邻天赋' : '相关机制', direct)}
    {group('引用此机制', reverse)}
    {type === 'guide' ? <footer>资料来源 · PoE2DB / GGG<br />{row.evidence.path}</footer> : <footer>来源 · {row.evidence.path}{row.additionalSources?.map(path => <span key={path}>{path}</span>)}<br />PoB {data.manifest.pobVersion}　{type === 'passive' && '天赋树 ' + data.manifest.treeVersion}
      {(row.currency || mod) && <span>名称与模板对照 · Xiletrade {data.manifest.tradeCommit.slice(0, 7)}</span>}</footer>}
  </article>
}

function Browser({ library, loadDetail, busy, manage, focus }: { focus?: Entity;  library: Library; loadDetail: (id: string) => void; busy: boolean; manage: () => void }) {
  const { rows, catalog } = library
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<Topic>()
  const [source, setSource] = useState<SourceFilter>('all')
  const [scope, setScope] = useState('')
  const [page, setPage] = useState(0)
  const [history, setHistory] = useState<Entity[]>([])
  const [stat, setStat] = useState(false)
  const [view, setView] = useState<'涂油配方' | '技能获取百科'>()
  const [slots, setSlots] = useState(['', '', ''])
  const recipes = view === '涂油配方'
  const origins = view === '技能获取百科'
  const needsDirectory = origins && (!library.data.research || library.data.research.needsUpdate)
  const list = useRef<HTMLDivElement>(null)
  const available = useMemo(() => browseRows(rows, library.pairs, source), [rows, source, library])
  const matches = useMemo(() => {
    const term = query.trim()
    if (!term) return available
    const hits = browseRows(catalog.search(stat ? '' : term, stat ? { stat: term } : {}).filter(visible), library.pairs, source)
    if (stat) return hits
    const exactGem = (e: Entity) => e.skill && e.skill.type !== 'granted' &&
      (e.zhCN === term || e.name.toLowerCase() === term.toLowerCase())
    return [...hits.filter(exactGem), ...hits.filter(e => !exactGem(e))]
  }, [query, stat, catalog, available, source, library])
  const scopes = useMemo(() => kind === 'modifier' ? ['Prefix', 'Suffix', 'ModItem', 'ModJewel', 'ModFlask', 'ModCharm', 'ModCorrupted', 'ModItemExclusive', 'ModAssassinCoin', 'ModBloodmarked', 'ModVeiled']
    : kind === 'currency' ? [...new Set(available.flatMap(e => e.currency ? [e.currency.category] : []))] : [...new Set(available.flatMap(e => topic(e) === kind && e.section ? [e.section] : []))], [kind, available])
  const filtered = useMemo(() => {
    if (recipes) return matches.filter(e => recipeMatches(e, slots))
    if (origins) return matches.filter(e => topic(e) === 'skill' && (!scope || e.tags.includes(scope)))
    return kind ? matches.filter(e => topic(e) === kind && (!scope ||
      e.section === scope || e.currency?.category === scope || e.modifier?.type === scope || e.modifier?.table === scope)) : matches
  }, [kind, matches, scope, slots, recipes, origins])
  const items = filtered.slice(page * size, (page + 1) * size)
  const current = history.length ? catalog.get(history[history.length - 1].ref) ?? items[0] : items[0]
  function reset(next = 0) {
    setHistory([])
    setPage(next)
    list.current?.scrollTo(0, 0)
  }
  useEffect(() => {
    reset()
    if (!library.data.research && !view) setSource('all')
  }, [library.data.research?.saved])
  useEffect(() => {
    if (focus) { setHistory([focus]); setView(undefined); setSource('all'); setKind(undefined); setScope(''); setPage(0); setStat(false); setQuery(focus.ref.id) }
  }, [focus])
  function category(key?: Topic) {
    const Glyph = key ? categories[key][1] : Layers3
    return <button key={key || 'all'} aria-pressed={!view && kind === key} onClick={() => {
      if (view) { setSource('all'); setQuery(''); setStat(false) }
      setView(undefined); setKind(key); setScope(''); reset()
    }}>
      <Glyph />{key ? categories[key][0] : '全部资料'}{!view && <small>{format(key ? matches.filter(e => topic(e) === key).length : matches.length)}</small>}
    </button>
  }
  return <div className="kw-browser">
    <aside className="kw-panel"><h3>资料分类</h3>{category()}
      {(['涂油配方', '技能获取百科'] as const).map(name => <button key={name} aria-pressed={view === name} onClick={() => {
        setView(name); setKind(undefined); setSource(name === '涂油配方' ? 'local' : 'external')
        setSlots(['', '', '']); setQuery(''); setStat(false); setScope(''); reset()
      }}>{name === '涂油配方' ? <Droplets /> : <BookMarked />}{name}</button>)}
      {kinds.filter(k => library.data.research || (k !== 'atlas' && k !== 'quest')).map(category)}</aside>
    <section className="kw-panel kw-results">
      <div className="kw-search"><Search /><input type="search" aria-label="搜索知识库" placeholder={stat ? '输入属性原文，如 Lightning' : recipes ? '搜索天赋或任意材料' : origins ? '搜索技能、首领或来源' : '搜索名称、别名或 ID'} value={query}
        onChange={e => { setQuery(e.target.value); reset() }} />
        <button aria-pressed={stat} title="切换名称或属性检索" onClick={() => { setStat(!stat); reset() }}>{stat ? '属性' : '名称'}</button>
      </div>
      {recipes && <div className="kw-oils">{slots.map((slot, i) =>
        <select key={i} aria-label={'第 ' + (i + 1) + ' 瓶'} title={slot ? oilName(library, slot) : '按顺序选择材料'} value={slot} onChange={e => {
          setSlots(slots.map((old, j) => i === j ? e.target.value : old)); reset()
        }}><option value="">{i + 1} · 不限</option>
          {[...library.oils.keys()].map(k => <option key={k} value={k} title={oilName(library, k)}>{i + 1} · {shortOil(library, k)}</option>)}
        </select>)}</div>}
      {origins && <select aria-label="获取方式" value={scope} onChange={e => { setScope(e.target.value); reset() }}>
        <option value="">全部技能与辅助</option>
        {['宝石切割','辅助等阶','血脉辅助','全局掉落','指定来源'].map(s => <option key={s}>{s}</option>)}
      </select>}
      {!view && library.data.research && <div className="kw-filter" role="group" aria-label="资料来源">
        {(['all', 'local', 'external'] as const).map((key, i) => <button key={key} aria-pressed={source === key}
          onClick={() => { setSource(key); setScope(''); reset() }}>{['全部来源', '随包资料', '扩展资料'][i]}</button>)}
      </div>}
      {scopes.length > 0 && <select aria-label="筛选子分类" value={scope} onChange={event => { setScope(event.target.value); reset() }}>
        <option value="">全部{kind === 'currency' ? '通货目录' : '子分类'}</option>
        {scopes.map(s => <option key={s} value={s}>{labels[s] || s}</option>)}
      </select>}
      <div className="kw-count">{view || (kind ? categories[kind][0] : '全部资料')} · {format(filtered.length)} 条
        <span><button disabled={!page} aria-label="上一页" onClick={() => reset(page - 1)}><ChevronLeft /></button>
          {page + 1} / {Math.max(1, Math.ceil(filtered.length / size))}
          <button disabled={(page + 1) * size >= filtered.length} aria-label="下一页" onClick={() => reset(page + 1)}><ChevronRight /></button></span>
      </div>
      <div className="kw-list" ref={list}>
        {items.map(row => <button key={identity(row.ref)} aria-pressed={row === current} onClick={() => setHistory([row])}>
          <Icon row={row} /><span>{title(row)}<small>{recipes ? row.passive?.recipe?.map(k => shortOil(library, k)).join(' → ')
            : origins ? originText(row) : <>{row.modifier && 'Lv. ' + row.modifier.level + ' · '}{row.skill && skillLabels[row.skill.type] + ' · '}{row.ref.kind === 'guide' ? '扩展 · ' + row.section : row.zhCN ? row.name : row.section || categories[topic(row)][0]}{row.passive && ' · #' + row.ref.id}</>}</small></span>
          <ChevronRight /></button>)}
      </div>
    </section>
    {needsDirectory ? <div className="kw-panel kw-empty"><BookMarked />{library.data.researchError ? '扩展资料读取失败，请检查缓存' : library.data.research ? '请在知识库管理中一键补全技能来源' : '请先下载扩展资料'}
      <button onClick={manage}>前往知识库管理</button></div>
      : current ? <Details key={identity(current.ref)} row={current} library={library} source={source} loadDetail={loadDetail} busy={busy}
      jump={item => setHistory([...(history.length ? history : [current]), source === 'all' ? library.pairs.get(item) || item : item])}
      back={history.length > 1 ? () => setHistory(history.slice(0, -1)) : undefined} />
      : <div className="kw-panel kw-empty"><Search />没有匹配的资料<button onClick={() => {
        setQuery(''); setSlots(['', '', '']); setKind(undefined); setScope(''); if (!view) setSource('all'); reset()
      }}>清除筛选</button></div>}
  </div>
}
function MoreActions({ label, disabled, children }: { label: string; disabled: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    function outside(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false)
        root.current?.querySelector('button')?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  return <div className="kw-more" ref={root} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}>
    <button disabled={disabled} aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}><Ellipsis /></button>
    {open && <div className="kw-menu" onClick={() => setOpen(false)}>{children}</div>}
  </div>
}

function Manage({ library, run, busy, task, external, checking, retry, cancel }: {
  retry?: Operation; cancel: () => void
  library: Library; run: (op: Operation) => void; busy: boolean; task: React.ReactNode; external: boolean; checking: boolean
}) {
  const { data } = library
  const { manifest, report } = data
  const [confirm, setConfirm] = useState<'local' | 'remote'>()
  const [expanded, setExpanded] = useState(false)
  const pack = data.research
  const failed = data.researchError
  const checks = pack?.coverage ?? []
  const missing = checks.filter(item => !item.ready)
  const pending = !!missing.length
  const active = external && busy
  const status = checking ? '检查中' : active ? '下载中' : retry ? '已中断' : failed ? '读取失败' :
    !pack ? '未下载' : pending ? '待补全' : pack.needsUpdate||pack.stale?'建议更新':'已就绪'
  const primary = retry ? '继续下载' : failed ? '重新下载' : !pack ? '下载全部资料' : pending ? '一键补全' : '更新资料'
  const coverage = useMemo(() => {
    const totals = new Map(kinds.map(key => [key, { local: 0, external: 0, shown: 0, missing: 0 }]))
    for (const row of data.rows) {
      const total = totals.get(topic(row))!
      if (row.ref.kind === 'guide') total.external++
      else total.local++
      if (!row.zhCN) total.missing++
      if (visible(row) && !library.pairs.has(row)) total.shown++
    }
    return totals
  }, [library, data])
  const date = (value: number) => new Date(value).toLocaleString('zh-CN', { hour12: false })
  const mb = (value: number) => (value / 1048576).toFixed(2) + ' MB'
  return <div className="kw-manage">
    <div className="kw-panel kw-sources">
    <section className="kw-source">
      <h2><Database />随包资料<small className="kw-state">{data.bytes ? '已就绪' : '仅本次可用'}</small></h2>
      <div className="kw-volume"><strong>{format(data.rows.length - (pack?.count || 0))}</strong> 条记录 <span>{mb(data.bytes)}</span></div>
      <details><summary>PoB {manifest.pobVersion} · 天赋树 {manifest.treeVersion}</summary>
      <p>Xiletrade {manifest.tradeCommit.slice(0, 7)}</p>
      <p>由 {manifest.sources.length} 份随包文件在本机生成，更新程序后可重新构建。</p>
      <p>生成于 {date(data.generated)}</p></details>
      <div className="kw-actions">
        {confirm === 'local' ? <><span>清理随包索引？当前索引占用 {mb(data.bytes)}，下次离线重建。构筑和收藏保留。</span><button onClick={() => setConfirm(undefined)}>取消</button>
          <button disabled={busy} onClick={() => { setConfirm(undefined); run('clearLocal') }}>确认清理</button></> : <>
          <button className={data.bytes ? '' : 'kw-prompt'} disabled={busy} onClick={() => run('rebuild')}><RefreshCw />重建索引</button>
          <MoreActions label="随包资料更多操作" disabled={busy}>
            <button onClick={()=>{
 const {generated,manifest,report,changes,bytes,research,note}=data
 const content=JSON.stringify({generated:new Date(generated).toISOString(),manifest,report,changes,bytes,research,note},null,2)
 const url=URL.createObjectURL(new Blob([content],{type:'application/json'}))
 const el=document.createElement('a')
 el.href=url;el.download='SuperPoE2-knowledge-'+generated+'.json';el.click()
 setTimeout(()=>URL.revokeObjectURL(url),60000)
 }}><Download/>导出诊断报告</button>
            <button disabled={!data.bytes} onClick={() => run('verifyLocal')}><ShieldCheck />验证完整性</button>
            <button onClick={() => run('check')}><RefreshCw />检查更新</button>
            <button disabled={!data.bytes} onClick={() => setConfirm('local')}><Trash2 />清理随包索引</button>
          </MoreActions>
        </>}
      </div>
    </section>
    {!external && task}
    <section className="kw-source kw-online">
      <h2><LibraryBig />扩展资料<small className="kw-state" data-status={status}>{status}</small></h2>
      {failed ? <p title={failed}>缓存不可用，原资料已保留</p> : <div className="kw-volume"><strong>{pack ? format(pack.count) : Object.keys(sources).length}</strong>
        {pack ? ' 条记录' : ' 类资料'}<span>{pack ? mb(pack.bytes) : '按需下载'}</span></div>}
      <details><summary>PoE2DB · 简体中文</summary>
      <p>异界天赋 1.0 · 适用赛季待核实</p>
      {pack&&<p>最早页面获取于 {date(pack.oldest)} · 超过 7 天建议刷新，内容仅作参考。</p>}
      <p>自动下载基础目录、首领和腐化附魔。单个技能和灵体的详情在条目中按需获取。</p>
      <p>{pack ? '目录更新于 ' + date(pack.saved) : '资料保存在本机，仅供个人学习与构筑研究。'}</p></details>
      <div className="kw-actions">
        {confirm === 'remote' ? <><span>移除扩展资料、备份和下载进度？{pack?'当前扩展占用 '+mb(pack.bytes)+'。':''}再次使用需要联网下载。</span><button onClick={() => setConfirm(undefined)}>取消</button>
          <button disabled={busy} onClick={() => { setConfirm(undefined); run('remove') }}>确认移除</button></> : <>
          {!busy && !failed && <div className="kw-hint">
            {pack ? <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              <span>{checks.length - missing.length} / {checks.length} 项</span>
              {pending ? '待补全 ' + missing.map(m => m.label).join('、') : '查看清单'}<ChevronDown />
            </button> : <small>一次下载技能来源、首领掉落和腐化附魔等资料</small>}
          </div>}
          {active ? <button onClick={cancel}><X />取消下载</button> :
            <button className={!busy && (retry || !pack || pending) ? 'kw-prompt' : ''} disabled={busy}
              onClick={() => run(retry || (pack && !pending ? 'renew' : 'sync'))}><Download />{primary}</button>}
          <MoreActions label="扩展资料更多操作" disabled={busy}>
            {pack && <button onClick={() => setExpanded(!expanded)}><LibraryBig />{expanded ? '收起' : '查看'}资料清单</button>}
            {(pack?.previous||failed)&&<button onClick={()=>{if(window.confirm('切换到上一份已验证的扩展资料？未完成的下载进度会清除。'))run('restoreExternal')}}>恢复上一份资料 {pack?.previous?date(pack.previous):''}</button>}
            {failed && <button onClick={() => run('open')}><RefreshCw />重新读取</button>}
            <button onClick={() => run('download')}><Download />仅更新基础目录</button>
            {pack && <button onClick={() => run('more')}><Download />仅更新首领与附魔</button>}
            {pack && <button onClick={() => run('verifyExternal')}><ShieldCheck />验证完整性</button>}
            {pending && <button onClick={() => run('renew')}><RefreshCw />重新下载全部</button>}
            {(pack || failed) && <button onClick={() => setConfirm('remote')}><Trash2 />移除扩展资料</button>}
          </MoreActions>
        </>}
      </div>
    </section>
    {expanded && checks.length > 0 && <div className="kw-coverage">{checks.map(item =>
      <span key={item.label} data-ready={item.ready}>{item.ready ? <CircleCheck /> : <Download />}{item.label}</span>)}</div>}
    {external && task}
    </div>
    <section className="kw-panel kw-table">
      <h3>资料覆盖 <small>共 {format(data.rows.length)} 条来源记录</small></h3>
      <table><thead><tr><th>分类</th><th>随包</th><th>扩展</th><th>可浏览</th><th>缺译名</th></tr></thead>
        <tbody>{kinds.map(kind => {
          const [name, Glyph] = categories[kind]
          const total = coverage.get(kind)!
          return total.local + total.external > 0 && <tr key={kind}><td><Glyph />{name}</td><td>{format(total.local)}</td>
            <td>{format(total.external)}</td><td>{format(total.shown)}</td><td>{format(total.missing)}</td></tr>
        })}</tbody>
      </table>
      <p className="kw-muted">浏览时合并已匹配的技能和灵体，隐藏内部技能、DNT 条目和无名称机制。</p>
    </section>
    <PersonalIndex/>
    <div className="kw-checks">
      <section className="kw-panel"><h3>来源关联 <small>已关联 {format(pack?.matched || 0)} 条随包资料</small></h3>
        <p>随包资料保留原始数值。扩展资料按名称匹配，单独标记来源。</p>
        <details><summary>扩展清单 · PoE2DB<b>{Object.keys(sources).length}</b></summary>
          {Object.values(sources).map(item => <p key={item.label} title={item.pages.map(pathFor).join(' · ')}>{item.label} · {format(pack?.counts[item.label] || 0)}</p>)}
          <p>poe2db.tw · 游戏资料版权归 Grinding Gear Games 所有。社区 Wiki 内容按 CC BY-NC-SA 3.0 整理，另有声明除外。</p>
        </details>
      </section>
      <section className="kw-panel"><h3>索引检查</h3>
        {data.changes&&<details><summary>最近构建变更</summary>{Object.entries(data.changes).map(([kind,c])=><p key={kind}>{categories[kind as Topic]?.[0]||kind} · {c.before} → {c.after} · 新增 {c.added} · 移除 {c.removed} · 改名 {c.renamed} · 缺译 {c.missing}</p>)}</details>}
        <details><summary>分表覆盖与制作映射</summary>{Object.entries(report.coverage).map(([name, n]) =>
          <p key={name}>{name} · {format(n)}</p>)}</details>
        <details><summary>来源文件 <b>{manifest.sources.length}</b></summary>{manifest.sources.map(f => <p key={f.path} title={f.hash}>{f.path}</p>)}</details>
        <details><summary>缺少正文的机制 <b>{report.emptyKeywords}</b></summary><p>原始资料未提供说明，仍保留可核对的标识。</p></details>
        <details><summary>未关联的引用 <b>{report.skippedLinks.length}</b></summary>
          {report.skippedLinks.map((ref, i) => <p key={i}>{categories[ref.kind][0]} · {ref.from} → {ref.to}</p>)}</details>
      </section>
    </div>
  </div>
}

export default function KnowledgeWorkspace({ desk, onAgentSettings, ...props }: { desk: DeskProps;  onAgentSettings: () => void; onBack: () => void; onSettings: () => void; onCommunity: () => void }) {
  const [page,setPage]=useState<'chat'|'manage'|'browse'>('chat')
  const chat=page==='chat'
  const manage=page==='manage'
  const [attachment,attach]=useState<Entity>()
  const [focus,setFocus] = useState<Entity>()
  useEffect(()=>{if(desk.request){setPage('chat')}},[desk.request])
  const [library, setLibrary] = useState<Library>()
  const [stage, setStage] = useState('')
  const [steps, setSteps] = useState<Step[]>([])
  const [cancelled, setCancelled] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const worker = useRef<Worker>()
  const last = useRef<Operation>('open')
  function stop() {
    worker.current?.terminate()
    worker.current = undefined
    setStage('')
  }
  function cancel() {
    stop()
    setCancelled(true)
    setNotice('任务已取消')
  }
  const detailId = useRef('')
  function run(op: Operation, id = '') {
    detailId.current = id
    stop()
    last.current = op
    setCancelled(false)
    setSteps(['rebuild', 'sync', 'renew', 'download', 'more', 'open'].includes(op) ? [{ label: '准备本地资料' }] : [])
    setStage(op === 'refresh' ? '检查扩展缓存' : '准备本地资料')
    setNotice('')
    setError('')
    function fail(reason: string) {
      stop()
      setError(reason)
    }
    try {
      const job = new Worker(new URL('./index.worker.ts', import.meta.url), { type: 'module' })
      worker.current = job
      job.onerror = event => { if (worker.current === job) fail(event.message || '知识库任务无法启动') }
      job.onmessage = ({ data }) => {
        if (worker.current !== job) return
        if (data.path) {
          const reader = (window as Window & { readKnowledgePage?: (path: string) => Promise<string> }).readKnowledgePage
          if (!reader) return fail('请在新版桌面程序中下载扩展资料')
          reader(data.path).then(page => job.postMessage({ page }), e => job.postMessage({ failure: String(e) }))
          return
        }
        if (data.stage) {
          setSteps(prev => prev.length ? updateSteps(prev, data) : prev)
          return setStage(data.stage)
        }
        stop()
        if (data.unchanged) return
        if (data.error) return fail(data.error)
        if (data.localCleared) {
          setLibrary(prev => prev && { ...prev, data: { ...prev.data, bytes: 0 } })
          setNotice('随包索引已清理，下次进入自动重建')
          return
        }
        if (data.notice) return setNotice(data.notice)
        try {
          setLibrary(prepare(data.result))
          if (op === 'open') setSteps([])
          setNotice(data.result.note)
        } catch { fail('无法读取索引，请重新生成') }
      }
      job.postMessage({ op, id })
    } catch { fail('知识库任务无法启动') }
  }
  useEffect(() => {
    run('open')
    return () => worker.current?.terminate()
  }, [])
  useEffect(() => library && attachCatalog(library), [library])
  const showTasks = steps.length > 0 && (manage || !library)
  function openManagement() {
    if (!manage && library && !worker.current && !error && !steps.length) {
      run('refresh', library.data.research?.hash)
    }
    setPage('manage')
  }
  const external = ['sync', 'renew', 'download', 'more'].includes(last.current)
  const version = library?.data.manifest.treeVersion
  const [assets, setAssets] = useState<IconAssets>()
  useEffect(() => {
    if(!version)return
    let active = true
    Promise.all([loadItemIconIndex().catch(()=>null), loadTreeAssetIndex(version).catch(()=>null)]).then(([items, tree]) => {
      if (active) setAssets({ items, tree })
    })
    return () => { active = false }
  }, [version])
  const openEntity=(ref:Entity["ref"])=>{
          const row=library?.catalog.get(ref)
          if (!row || !visible(row)) {setNotice('引用已失效，请重新查询');return}
          setFocus({...row});setPage('browse')
          }
  const task = showTasks && <TaskProgress steps={steps} busy={!!stage} cancelled={cancelled} error={error}
    inlineActions={external && manage} title={last.current === 'sync' ? '下载与补全' : last.current === 'renew' ? '更新扩展资料' : last.current === 'download' ? '下载扩展资料' : last.current === 'more' ? '补充扩展资料' : last.current === 'open' ? '加载知识库' : '重建随包索引'}
    close={() => stage ? cancel() : setSteps([])} retry={() => run(last.current)} />
  return <>
    <WorkbenchPageHeader title="AI 工作台" {...props} />
    <main className="kw-shell" data-chat={chat}>
      <div className="kw-top" data-busy={!!stage||!!error}>
        <button aria-pressed={chat} onClick={()=>{setPage('chat')}}><MessageSquare />智能对话</button>
        <button aria-pressed={!chat} onClick={openManagement}><Database />知识库管理</button>
        <button aria-haspopup="dialog" onClick={onAgentSettings}><Settings2 />助手设置</button>
        {!showTasks && <div role="status" className={error ? 'kw-error' : ''}>
          {stage ? <><LoaderCircle className="kw-spin" /><span>{stage}</span>{!showTasks && <button aria-label="取消任务" onClick={cancel}><X /></button>}</>
            : error ? <><span title={error}>{error}</span>{library && <button onClick={() => run(last.current, detailId.current)}>重试</button>}</>
            : library ? <><CircleCheck />{notice || '本地索引就绪'}</> : notice}
        </div>}
      </div>
      <LocalIcons.Provider value={assets&&library?{...assets,pairs:library.pairs}:null}>
      <KnowledgeLinks.Provider value={{catalog:library?.catalog,icon:row=><Icon row={row}/>,open:openEntity}}>
      <div className="kw-chat" hidden={!chat}><DeskChat {...desk} managePage={openManagement} attachment={attachment?.ref} consume={()=>attach(undefined)} settings={onAgentSettings} catalog={library?.catalog}
        renderEntry={library ? (row,jump,back,quote)=><Attach.Provider value={item=>quote(item.ref)}>
          <Details compact key={identity(row.ref)} row={row} library={library} source="all" jump={jump} back={back} busy={!!stage} loadDetail={id=>run('detail',id)}/>
        </Attach.Provider> : undefined}
        openEntity={openEntity}/></div>
      {library ? <section className="kw-management" hidden={chat}>
        <nav aria-label="知识库管理子页面">
          <button aria-pressed={manage} onClick={openManagement}><Database/>资料管理</button>
          <button aria-pressed={page==='browse'} onClick={()=>setPage('browse')}><BookOpen/>浏览资料</button>
        </nav>
        <div hidden={manage||chat} className="kw-content"><Attach.Provider value={row=>{attach({...row});setPage('chat')}}><Browser focus={focus} manage={openManagement} busy={!!stage} loadDetail={id => run('detail', id)} key={library.data.generated} library={library} /></Attach.Provider></div>
        {manage && <Manage library={library} run={run} busy={!!stage} task={task} external={external} cancel={cancel} retry={external && steps.length && (error || cancelled) ? last.current : undefined} checking={!!stage && last.current === 'refresh'} />}
      </section> : chat ? null : showTasks ? task : <div className="kw-empty kw-panel">
        {stage ? <><LoaderCircle className="kw-spin" />{stage}</> : <><Sparkles />{error ? '知识库暂时不可用' : '本地索引尚未生成'}
          {error && <p>{error}</p>}<button onClick={() => run('rebuild')}>生成本地索引</button></>}
      </div>}
      </KnowledgeLinks.Provider>
      </LocalIcons.Provider>
    </main>
  </>
}

