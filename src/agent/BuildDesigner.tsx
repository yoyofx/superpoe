import {useResultText} from './resultText'
import { useState, useMemo, useLayoutEffect, useRef } from 'react'
import { loadItemIconIndex, resolveItemIconName } from '@/engine/itemIcons'
import { loadSkillCatalog } from '@/engine/skillCatalog'
import { decodeCodeToXml, encodeXmlToCode } from '@/engine/buildCode'
import { getLocalizedNodeSearchName } from '@/i18n/translationLoader'
import type { AgentBuildSnapshot } from '@/types/agent'
import { stageLevels, designBuild, parseUniques, type DesignInput, type DesignResult } from './core/designer'
import { temporaryBuild, treeFor, saveLabCopy, validateCopyName } from './labSnapshot'
import { trialClient } from './trialClient'
import { RouteMap } from './RouteMap'
import {gearQuote,retrySeconds} from './core/gearQuote'
import './designer.css'

async function resources() {
  const load = async (url: string) => {
    const r = await fetch(url)
    if (!r.ok || r.headers.get('content-type')?.includes('text/html')) throw Error('未找到随包数据 ' + url)
    return r
  }
  const [tree, catalog, { bases }, csv, files] = await Promise.all([
    treeFor('<PathOfBuilding2><Tree><Spec treeVersion="1_0"/></Tree></PathOfBuilding2>'),
    loadSkillCatalog(),
    load('/data/item-bases.json').then((r) => r.json()),
    load('/data/Translate/zh-rCN/Uniques.txt.csv').then((r) => r.text()),
    Promise.all(
      'amulet axe belt body boots bow buckler claw coin crestshield crossbow dagger flail focus gloves helmet mace quarterstaff quiver ring sceptre spear staff sword talisman targe towershield wand'
        .split(' ')
        .map((n) => load('/pob-lua/Data/Uniques/' + n + '.lua').then((r) => r.text())),
    ),
  ])
  if (!catalog) throw Error('技能目录无法加载')
  return {
    tree,
    icons: await loadItemIconIndex().catch(() => null),
    skills: Object.values(catalog.entries),
    bases,
    uniques: parseUniques(files, csv, bases),
    label: (n: (typeof tree.nodes)[string]) => getLocalizedNodeSearchName(n, 'zh-rCN') || n.name,
  }
}
let cache: ReturnType<typeof resources> | undefined
type Stage = { result:DesignResult; level:number; code:string; summary:string; change:string }
type Prices=Awaited<ReturnType<typeof gearQuote>>
type Ready = { prices?:Prices; stages: Stage[]; result: DesignResult; data: Awaited<ReturnType<typeof resources>>; builds: AgentBuildSnapshot[] }
type Turn = {
  input: DesignInput
  id: string
  after?: string
  question: string
  status: string
  ready?: Ready
  running: boolean
}
export function useDesigner(session: string, activate: (b: AgentBuildSnapshot) => void) {
  const history = useRef(new Map<string, Turn[]>())
  const job = useRef<AbortController>()
  const [, tick] = useState(0)
  const turns = history.current.get(session) || []
  const cancel = () => {
    job.current?.abort()
    job.current = undefined
  }
  useLayoutEffect(
    () => () => {
      cancel()
      history.current.set(
        session,
        (history.current.get(session) || []).filter((t) => !t.running),
      )
    },
    [session],
  )
  async function start(input: DesignInput, after?: string, question = input.text) {
    if (job.current) return
    const controller = new AbortController()
    job.current = controller
    const signal = controller.signal
    const turn: Turn = {
      input,
      question,
      status: '读取本地装备、技能与天赋',
      running: true,
      id: crypto.randomUUID(),
      after,
    }
    history.current.set(session, [...turns.slice(-7), turn])
    const update = (s: string) => {
      signal.throwIfAborted()
      turn.status = s
      tick((i) => i + 1)
    }
    update(turn.status)
    try {
      const data = await (cache ??= resources().catch((e) => {
        cache = undefined
        throw e
      }))
      signal.throwIfAborted()
      if (!window.pob2Desktop?.calculatePobLua) throw Error('请在桌面端使用本地 PoB 计算')
      const calc=trialClient(window.pob2Desktop, signal)
      const levels=input.stages||stageLevels(input.text)
      const stages:Stage[]=[]
      let previous:string[]=[]
      let result:DesignResult|undefined
      if(levels){
        if(levels.some((v,i)=>v<30||v>100||(i&&v<=levels[i-1])))throw Error('请按递增顺序给出 30 到 100 之间的三个等级。')
        for(const level of levels){
          result=await designBuild({...input,text:level+'级，'+input.text+(!/升华点|算升级点/.test(input.text)?'，只算升级点':'')},data,calc,signal,s=>update(level+' 级 · '+s))
          const c=result.candidates[0],code=encodeXmlToCode(c.xml)
          update(level+' 级 · 重开构筑码核对')
          const xml=decodeCodeToXml(code)
          const check=await calc({xml,calcMode:'COMBAT',characterOnly:false,configOverrides:{},skillGroupId:c.group})
          signal.throwIfAborted()
          if(xml!==c.xml||!check.success||!c.dps||check.data?.SkillDetails?.groupId!==c.group||check.data.SkillDetails.totalDps!==c.dps)throw Error(level+' 级构筑码复算未通过')
          const ids=[...c.path,...c.ascend]
          const next=ids.filter(id=>!previous.includes(id))
          const removed=previous.filter(id=>!ids.includes(id))
          stages.push({result,level,code,summary:'构筑码已重开复算 · 暗金 '+result.gear.filter(g=>/^Rarity: UNIQUE/i.test(g.raw)).length+' 件 · '+c.path.length+' 普通点 · '+c.ascend.length+' 升华点 · DPS '+fmt(c.dps)+' · 有效生命 '+fmt(c.ehp)+' · '+(c.issues.join('、')||'未发现面板缺口')+'。'+c.criteria+'。'+c.upkeep+'。退 '+removed.length+' 点，加 '+next.length+' 点。',change:'阶段装备 · '+result.gear.map(g=>slots[g.slot]+' '+g.raw.split('\n').slice(0,3).join(' / ')).join('、')+'。退回 '+removed.length+' 点'+(removed.length?'（'+removed.join('、')+'）':'')+'，依次投入 '+next.length+' 点。'+result.groups[0].map(g=>g.name).join(' + ')+'。加点顺序 '+next.map(id=>'#'+id).join(' → ')})
          previous=ids
        }
      }
      result??=await designBuild(input,data,calc,signal,update)
      const builds = await Promise.all(
        result.candidates.map(async (c) => ({
          ...(await temporaryBuild(encodeXmlToCode(c.xml), result.core + ' · ' + c.name)),
          damageBasis: ('group:' + c.group) as AgentBuildSnapshot['damageBasis'],
        })),
      )
      signal.throwIfAborted()
      turn.ready = { stages, result, data, builds }
      activate(builds[0])
    } catch (e) {
      turn.status = signal.aborted ? '已取消' : e instanceof Error ? e.message : '构筑未完成'
    } finally {
      turn.running = false
      if (job.current === controller) {
        job.current = undefined
        tick((i) => i + 1)
      }
    }
  }
  return {
    turns,
    setPrices:(turn:Turn,prices?:Prices)=>{
      if(turn.ready&&history.current.get(session)?.includes(turn)){
        turn.ready={...turn.ready,prices}
        tick(i=>i+1)
      }
    },
    title:(id:string)=>history.current.get(id)?.find(t=>t.ready)?.ready?.result.core,
    start,
    running: turns.some((t) => t.running),
    clear: () => {
      cancel()
      history.current.delete(session)
    },
    stop: () => job.current?.abort(),
  }
}
const fmt = (n?: number | null) =>
  typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) : '未核实'
export const slots: Record<string, string> = {
  'Weapon 1': '主手',
  'Weapon 2': '副手',
  'Body Armour': '胸甲',
  Helmet: '头盔',
  Boots: '鞋子',
  Gloves: '手套',
  Belt: '腰带',
  Amulet: '项链',
  'Ring 1': '左戒',
  'Ring 2': '右戒',
  'Flask 1': '生命药剂',
  'Flask 2': '魔力药剂',
}
export function DesignCard({
  turn,
  setPrices,
  active,
  activate,
  ask,
  quote,
  stop,
  locked,
}: {
  turn: Turn
  setPrices:(prices?:Prices)=>void
  active?: string
  activate: (b: AgentBuildSnapshot) => void
  ask: (q: string) => void
  quote: (q: string) => void
  stop: () => void
  locked: boolean
}) {
  return (
    <div data-turn={turn.id}>
      <p className="poe-agent-question">{turn.question}</p>
      <article className="bd-design">
        {turn.ready ? (
          <Result setPrices={setPrices} {...turn.ready} active={active} activate={activate} ask={ask} quote={quote} locked={locked} />
        ) : (
          <div role="status">
            {turn.status}{' '}
            {turn.running ? (
              <button onClick={stop}>取消试算</button>
            ) : (
              <button onClick={() => quote(turn.question)}>重新编辑</button>
            )}
          </div>
        )}
      </article>
    </div>
  )
}
type Props = Ready & Pick<Parameters<typeof DesignCard>[0], 'active' | 'activate' | 'ask' | 'quote' | 'locked' | 'setPrices'>
function QuoteCard({r,locked,quote,setQuote}:{r:DesignResult;locked:boolean;quote?:Prices;setQuote:(q?:Prices)=>void}){
  const {l}=useResultText()
  const [status,setStatus]=useState('')
  const job=useRef<AbortController>()
  useLayoutEffect(()=>()=>{job.current?.abort();job.current=undefined},[])
  const bridge=window.pob2Agent
  if(!bridge?.quoteGear||!window.pob2Desktop)return null
  async function run(){
    if(job.current||!bridge?.quoteGear||!window.pob2Desktop)return
    const control=new AbortController()
    job.current=control
    setQuote(undefined)
    let active=''
    control.signal.addEventListener('abort',()=>{if(active)bridge.stopQuote?.(active)},{once:true})
    try{
      let count=0
      const result=await gearQuote(r,(id,...args)=>{
        active=id
        return bridge.quoteGear!(id,...args)
      },trialClient(window.pob2Desktop,control.signal),control.signal,(slot,wait)=>{
        if(wait===undefined)count++
        setStatus('查价 '+count+' / '+r.gear.length+' · '+slots[slot]+(wait?' · 官方限流，等待 '+wait+' 秒后自动重试一次':''))
      },3500,(i,total)=>setStatus('PoB 联合试穿 · 组合 '+i+' / '+total))
      if(!control.signal.aborted){setQuote(result);setStatus('')}
    }catch(error){
      const retry=retrySeconds(error)
      if(job.current===control)setStatus(control.signal.aborted?'已取消查价':retry?'官方集市限流，本轮已停止。请至少等待 '+retry+' 秒后再查。':/401|403|login required/i.test(String(error))?'请登录当前区服官方集市后重新查价。':'未取得完整结果。请检查区服、赛季和联网状态。')
    }finally{if(job.current===control){job.current=undefined;if(control.signal.aborted)setStatus('已取消查价')}}
  }
  return <section>
    <button disabled={locked&&!job.current} onClick={()=>job.current?job.current.abort():void run()}>{job.current?l('Cancel','取消查价','取消查價','취소'):quote?l('Refresh','刷新整套报价','更新整套報價','가격 새로고침'):l('Check prices and test gear','查询整套实价并试穿','查詢整套價格並試穿','전체 가격 확인 및 장비 비교')}</button>
    <small> 向当前区服官方集市发送底材、暗金名与预算上限，最多 {r.gear.length} 次搜索，不购买。</small>
    <div role="status">{status}</div>
    {quote&&<><p>{quote.market} · {new Date(quote.started).toLocaleTimeString()} 起的挂牌快照 · {quote.cost} / {r.budget} 神圣
      {quote.cost>r.budget?' · 超预算':''}{quote.missing?' · 缺 '+quote.missing+' 件，未试穿':quote.attempts.length?' · 已尝试按挂牌复算':' · 未试穿'}</p>
      <small>{quote.summary}</small>
      {quote.attempts.length>0&&<details><summary>查看 {quote.attempts.length} 套组合的核验记录</summary>{quote.attempts.map(t=><p key={t}>{t}</p>)}</details>}
      {quote.trials.map(t=><p key={t}>{t}</p>)}
      <details><summary>逐件核价 · 仅统计同底材的神圣报价</summary>
      {quote.rows.map(x=><details key={x.slot}><summary>{slots[x.slot]} · {x.base} · {x.picked?x.picked.amount+' 神圣':'暂无匹配报价'}</summary><pre>{x.picked?.raw}</pre></details>)}</details>
      <small>挂牌可能失效，词缀及特殊限制需复核。下方原方案、另存及导出仍使用模拟装备。</small></>}
  </section>
}
function Result({ prices,setPrices,stages,data, result: r, builds, active, activate, ask, quote, locked }: Props) {
  const index = builds.findIndex((b) => b.contextId === active)
  const {l,label,fmt}=useResultText()
  const [last, select] = useState(0)
  const i = index < 0 ? last : index
  const [tab, show] = useState(r.compare?'分析':'总览')
  const [saving, save] = useState(false)
  const [message, report] = useState('')
  const [name, rename] = useState('')
  const live = useRef(false)
  useLayoutEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const labels = useMemo(
    () => new Map(Object.values(data.tree.nodes).map((n) => [String(n.id), data.label(n)])),
    [data],
  )
  const c = r.candidates[i]
  const nodes = [...c.path, ...c.ascend].filter((id) => data.tree.nodes[id].type !== 'Normal')
  const check = () => {
    if (!live.current) throw Error('当前对话已切换')
  }
  const confirm = async () => {
    try {
      validateCopyName(name)
      save(true)
      await saveLabCopy(c.xml, name.trim(), builds[i].contextId!, builds[i], check)
      rename('')
      report('已另存到我的构筑')
    } catch (e) {
      report(e instanceof Error ? e.message : '未保存')
    } finally {
      save(false)
    }
  }
  const weights: Record<string, number> = {
    'Weapon 1': 25,
    'Weapon 2': 6,
    'Body Armour': 14,
    Boots: 10,
    Helmet: 8,
    Gloves: 7,
    'Ring 1': 6,
    'Ring 2': 6,
    Belt: 7,
    Amulet: 9,
    'Flask 1': 1,
    'Flask 2': 1,
  }
  const total = r.gear.reduce((s, g) => s + weights[g.slot], 0)
  const targets = Object.entries(c.metrics)
    .filter((entry): entry is [string, number] => entry[0].includes('抗') && typeof entry[1] === 'number')
    .sort((a, b) => a[1] - b[1])
  const need = targets.length && targets[0][1] < 75 ? '补满' + targets[0][0] : '保持伤害'
  const difference = (a?: number | null, b?: number | null) =>
    a != null && b != null && b > 0 ? ((a / b - 1) * 100).toFixed(1) + '%' : '未知'
  const other = r.candidates[1 - i]
  return (
    <>
      <small>
        智能构筑 · 本地 PoB 战斗试算 · {r.level} 级 {r.profession} / {r.ascendancy}
      </small>
      <h3>{r.core}</h3>
      {stages.length>0&&<section>
        <p>{r.profession} → {r.ascendancy}。用{r.tier?'阶级'+r.tier+' 或更高阶的':'合适等级的'}未切割技能宝石雕刻{r.main}，取得前用武器基础攻击过渡。先满足武器需求，再升级主技能，辅助按孔位逐个加入。切换前核对三抗、魔力与装备需求。装备为模拟目标，词缀等级和掉落未核验。</p>
        {stages.map(s=><details key={s.level}><summary>{s.level} 级 · {s.summary}</summary>
          <p>{s.change}</p><textarea aria-label={s.level+' 级构筑码'} readOnly value={s.code}/>
          <button onClick={()=>navigator.clipboard.writeText(s.code).then(()=>report('已复制 '+s.level+' 级构筑码'),()=>report('请手动复制构筑码'))}>复制 {s.level} 级构筑码</button></details>)}
        <small>三个构筑码均已重开复算 · 以下对比毕业阶段</small>
      </section>}
      <p>{c.criteria}。{c.upkeep}。{!c.ascend.length?'仅使用升级点，升华为后续方向。':'试算假设已解锁 '+c.ascend.length+' 个升华点。'}</p>
      {r.budget>0&&<QuoteCard quote={prices} setQuote={setPrices} r={r} locked={locked}/>}
      {r.budget>0&&<p>原模拟方案 · 整套 {r.budget} 神圣以内 · {r.gear.length} 个部位使用模拟词缀，含{r.gear.filter(g=>g.core).length} 个锁定核心。请勿按预算达标采购。保留核心，{[c.metrics.火抗,c.metrics.冰抗,c.metrics.电抗].every(v=>v!=null&&v>=75)?'三抗已到 75%，先保留现有防御，暂缓伤害升级。':'鞋子和戒指优先补缺抗性。'}</p>}
      {r.compare&&<p>按有效生命排序，先看{r.candidates[0].name}。{r.budget?'原方案未套用挂牌装备，仅可保留为模拟草稿。':'如需保留请确认另存。'}</p>}
      <div className="bd-variants">
        {r.candidates.map((p, j) => (
          <button
            key={p.name}
            disabled={locked || saving}
            aria-pressed={index === j}
            onClick={() => {
              select(j)
              activate(builds[j])
              rename('')
              report('')
            }}
          >
            <strong>
              {label(p.name)} {index === j ? l("· Current","· 当前基线","· 目前基準","· 현재") : ''}
            </strong>
            <span>{label("SkillDPS")}　{fmt(p.dps)}</span>
            <span>{label("TotalEHP")}　{fmt(p.ehp)}</span>
          </button>
        ))}
      </div>
      <nav>
        {['总览', '装备', '技能', '天赋', '分析', '预算'].map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => show(t)}>
            {label(t)}
          </button>
        ))}
      </nav>
      {tab === '总览' && (
        <>
          <p>
            {r.main}主攻，
            {r.groups[0]
              .slice(1)
              .map((g) => g.name)
              .join('、') || '暂不使用'}
            辅助。分配 {c.path.length} 点普通天赋、{c.ascend.length} 点升华。
            {r.nodeId ? '已连接核心 #' + r.nodeId + '。' : ''}
          </p>
          <p>
            与{other.name}相比，有效生命变化 {difference(c.ehp, other.ehp)}，技能 DPS 变化{' '}
            {difference(c.dps, other.dps)}。
          </p>
          <p>
            {index >= 0 ? '继续提问将沿用这套临时构筑。' : '点击上方路线即可继续推演。'}装备含模拟词缀，
            {r.budget ? r.budget + ' 神圣的' : ''}总价未核实。
          </p>
        </>
      )}
      {tab === '装备' &&
        r.gear.map((g) => (
          <details key={g.slot}>
            <summary>
              <img
                width="34"
                height="34"
                style={{ objectFit: 'contain' }}
                alt=""
                src={
                  resolveItemIconName(g.raw.split('\n')[1], data.icons) ||
                  resolveItemIconName(g.raw.split('\n')[2] || '', data.icons)
                }
              />{' '}
              {slots[g.slot]} · {g.core ? g.raw.split('\n')[1] : g.raw.split('\n')[2] || g.raw.split('\n')[1]}{' '}
              {g.core ? '' : '· 模拟'}
            </summary>
            <pre>{g.raw}</pre>
          </details>
        ))}
      {tab === '技能' &&
        r.groups.map((group, k) => (
          <section key={k}>
            <strong>{k ? '配合技能' : '主技能链'}</strong>
            {group.map((g) => (
              <details key={g.name}>
                <summary>
                  {g.icon && <img width="30" height="30" src={g.icon} alt="" />} {g.name}
                </summary>
                {g.description}
              </details>
            ))}
          </section>
        ))}
      {tab === '天赋' && (
        <div className="ev-card">
          <RouteMap
            key={c.name}
            preview
            quote={quote}
            xml={c.xml}
            tree={data.tree}
            change={{ budget: r.level - 1, targets: r.nodeId ? [r.nodeId] : [] }}
            added={c.path}
            labels={labels}
            update={() => {}}
            disabled={false}
          />
          <p>{nodes.map((id) => labels.get(id) + ' #' + id).join(' · ')}</p>
        </div>
      )}
      {tab === '分析' && (
        <>
          <p>同一装备与技能组 · 战斗模式 · 主技能 DPS，不含其他技能</p>
          <table>
            <thead>
              <tr>
                <th>指标</th>
                {r.candidates.map((p) => (
                  <th key={p.name}>{p.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(Object.keys(c.metrics) as (keyof typeof c.metrics)[]).map((k) => (
                <tr key={k}>
                  <td>{k}</td>
                  {r.candidates.map((p) => (
                    <td key={p.name}>
                      {fmt(p.metrics[k])}
                      {k.includes('抗') ? '%' : ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {tab === '预算' && (
        <>
          <p>
            {r.budget ? '预算 ' + r.budget + ' 神圣。' : '尚未设置预算。'}
            按武器和防具分配采购上限，含核心装备预留。实际总价未核实。可直接说「改成 20 神圣」。
          </p>
          <table>
            <thead>
              <tr>
                <th>部位</th>
                <th>预留上限</th>
                <th>官方集市</th>
              </tr>
            </thead>
            <tbody>
              {r.gear.map((g) => {
                const price = Math.floor((100 * r.budget * weights[g.slot]) / total) / 100
                return (
                  <tr key={g.slot}>
                    <td>{slots[g.slot]}</td>
                    <td>{price ? price + ' 神圣' : '待定'}</td>
                    <td>
                      {g.core ? (
                        '锁定核心'
                      ) : /Weapon|Flask/.test(g.slot) ? (
                        '仅预留'
                      ) : (
                        <button
                          disabled={locked || index < 0 || !price}
                          onClick={() =>
                            ask('预算 ' + price + ' 神圣，找' + slots[g.slot] + '，' + need + '，不掉伤害')
                          }
                        >
                          搜索并试穿
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </>
      )}
      {c.issues.length > 0 && <p className="bd-gap">待补足 · {c.issues.join(' · ')}</p>}
      <footer>
        <button disabled={saving || locked} onClick={() => rename(builds[i].name)}>
          {l("Save a separate build","另存为独立构筑","另存為獨立流派","별도 빌드로 저장")}
        </button>
        <button
          onClick={() =>
            navigator.clipboard.writeText(encodeXmlToCode(c.xml)).then(
              () => report('已复制 PoB Code'),
              () => report('无法写入剪贴板'),
            )
          }
        >
          {l("Copy PoB Code","复制 PoB Code","複製 PoB Code","PoB 코드 복사")}
        </button>
      </footer>
      {name !== '' && (
        <footer>
          <input
            aria-label="构筑名称"
            disabled={saving}
            value={name}
            onChange={(e) => rename(e.target.value || ' ')}
          />
          <button disabled={saving || locked || !name.trim()} onClick={confirm}>
            确认保存
          </button>
          <button disabled={saving} onClick={() => rename('')}>
            取消
          </button>
        </footer>
      )}
      <small role="status">{message}</small>
    </>
  )
}
