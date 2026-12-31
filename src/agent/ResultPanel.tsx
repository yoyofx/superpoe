import {TaskProgress} from './AnswerBlocks'
import {localizeSlotLabel} from '@/equipmentDifference/components/EquipmentDifferenceTooltip'
import { readTree } from './core/lab'
import type { AgentBuildSnapshot } from '@/types/agent'
import { useMemo, useState, useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import {
  ArrowDownLeft,
  BookOpen,
  CheckCheck,
  ChartNoAxesCombined,
  Clock3,
  Layers3,
  Maximize2,
  Minimize2,
  Pin,
  PinOff,
  X,
  Copy,
  Route,
  ShieldCheck,
} from 'lucide-react'
import type { AgentTask } from '@/types/agent'
import { useResultText } from './resultText'
import type { useTaskTabs } from './TaskTabs'
import { breakdown } from './resultModels'
import { SkillBreakdown, SkillName } from './SkillBreakdown'
import { slots } from './BuildDesigner'
import type { useDesigner } from './BuildDesigner'
import { RouteMap } from './RouteMap'
import { getLocalizedNodeSearchName } from '@/i18n/translationLoader'
import './resultPanel.css'

type Tabs = ReturnType<typeof useTaskTabs>
type Design = NonNullable<ReturnType<typeof useDesigner>['turns'][number]['ready']>
export type Section = 'result' | 'audit' | 'sources'
type Quote = (text: string) => void
function LiveSearch({p}:{p:import('../types/agent').SearchProgress}){
  const {l,label,fmt}=useResultText()
  const phase={
    basis:l('Checking DPS','确认伤害基准','確認傷害基準','DPS 확인'),
    probe:l('Testing modifiers','分析词缀收益','分析詞綴收益','속성 분석'),
    search:l('Searching trade','查询官方集市','查詢官方市集','거래소 검색'),
    trial:l('Simulating','逐件试穿','逐件試穿','장비 비교'),
    review:l('Checking results','核验提升','核驗提升','결과 확인')
  }[p.phase]
  return <section className="upgrade-live" role="status">
    <strong><ChartNoAxesCombined size={17}/>{phase} · {p.round} / {p.limit}</strong>
    <span>{label(p.slotName)} ≤ {fmt(p.maxPrice)} {label(p.currency)} · {p.strategy||'PoB'}</span>
    <progress max={p.limit} value={Math.max(0,p.round-(p.phase==='review'?0:0.5))}/>
    <small>{l('Fetched','取回','取回','검색')} {p.fetched} · {l('Tested','试穿','試穿','비교')} {p.assessed}
      {p.best!=null&&<b> DPS +{fmt(p.best)}%</b>}</small>
  </section>
}
export function ResultPanel({
  reading, live, liveTrace,
  progress,
  branch,
  tabs,
  section,
  switchTo,
  close,
  children,
  sources,
  design,
  note,
  hidden,
  quote,
}: {
  reading?:ReactNode
  live?:boolean
  liveTrace?:import('../types/agent').TaskTrace
  progress?:import('../types/agent').SearchProgress
  branch?: ReactNode
  tabs: Tabs
  section: Section
  switchTo: (s: Section) => void
  close: () => void
  children: ReactNode
  sources: ReactNode
  design?: Design
  note?: string
  hidden: boolean
  quote: Quote
}) {
  const { l, label, locale, lang } = useResultText()
  const [full, expand] = useState(false)
  const ref = useRef<HTMLElement>(null)
  const { active, selected } = tabs
  const r = selected?.result
  const chain=live ? liveTrace : r?.status==='answered'?r.trace:undefined
  const simple=live || active?.title==='资料与证据'
  const page = live?'sources':active && !(active.title === '资料与证据' && section === 'result') ? section : 'sources'
  useLayoutEffect(() => {
    if (hidden) expand(false)
  }, [hidden])
  useEffect(() => {
    if (hidden) return
    const outside = (e: PointerEvent) => {
      const menu = ref.current?.querySelector<HTMLDetailsElement>('.rp-history')
      if (menu && !menu.contains(e.target as Node)) menu.open = false
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]') || document.fullscreenElement) return
      const menu = ref.current?.querySelector<HTMLDetailsElement>('.rp-history')
      if (menu?.open) {
        menu.open = false
        return
      }
      if (full) expand(false)
      else if (innerWidth < 1060) close()
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', outside)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', outside)
    }
  }, [hidden, full, close])
  const sections = [
    ['result', l('Results', '结果', '結果', '결과'), Layers3],
    ['audit', l('Checks', '核验记录', '驗證記錄', '검증 기록'), CheckCheck],
    ['sources', l('Sources', '参考资料', '參考資料', '참고 자료'), BookOpen],
  ] as const
  function resize(clientX: number) {
    const el = ref.current?.parentElement
    if (!el) return
    const max =
      el.clientWidth - (el.dataset.left === 'true' ? el.querySelector('aside')!.clientWidth : 0) - 440
    el.style.setProperty(
      '--result-width',
      Math.max(340, Math.min(max, el.getBoundingClientRect().right - clientX)) + 'px',
    )
  }
  return (
    <>
      {!hidden && (
        <button
          className="rp-shade"
          data-full={full}
          onClick={() => (full ? expand(false) : close())}
          aria-label={l('Back', '返回', '返回', '돌아가기')}
        />
      )}
      <aside ref={ref} className="kw-panel rp-side ev-focus" data-full={full} hidden={hidden}>
        <div
          role="separator"
          aria-label={l('Resize', '调整宽度', '調整寬度', '너비 조절')}
          aria-orientation="vertical"
          tabIndex={0}
          className="rp-divider"
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault()
              resize(e.currentTarget.getBoundingClientRect().left + (e.key === 'ArrowRight' ? 22 : -22))
            }
          }}
        />
        <div className="rp-head">
          {active || tabs.ids.length>0 ? (
            <details
              onClick={(e) => {
                if ((e.target as Element).closest('button')) {
                  e.currentTarget.open = false
                  switchTo('result')
                }
              }}
              className="rp-history"
              key={active?.id??'history'}
            >
              <summary>
                <Layers3 />
                {active?label(active.title):l('Previous results','历史结果','歷史結果','이전 결과')} · {tabs.ids.length} ▾
              </summary>
              {tabs.header}
            </details>
          ) : (
            <strong>
              <Layers3 />
              {label('资料与证据')}
            </strong>
          )}
          {active && (
            <button aria-pressed={tabs.pinned} onClick={tabs.togglePin}>
              {tabs.pinned ? <PinOff /> : <Pin />}
              {tabs.pinned
                ? l('Unpin', '取消固定', '取消固定', '고정 해제')
                : l('Pin', '固定', '固定', '고정')}
            </button>
          )}
          <button
            aria-label={
              full
                ? l('Restore', '还原', '還原', '복원')
                : l('Expand panel', '放大工作区', '放大工作區', '패널 확대')
            }
            onClick={() => expand(!full)}
          >
            {full ? <Minimize2 /> : <Maximize2 />}
          </button>
          <button aria-label={l('Close panel', '收起工作区', '收合工作區', '패널 닫기')} onClick={close}>
            <X />
          </button>
        </div>

        {active && !simple && (
          <div className="rp-tabs">
            {sections
              .filter(([id]) => id !== 'result' || active.title !== '资料与证据')
              .map(([id, name, Icon]) => (
                <button key={id} onClick={() => switchTo(id)} aria-pressed={page === id}>
                  <Icon />
                  {name}
                </button>
              ))}
          </div>
        )}

        {!live&&selected?.build&&r&&'offers' in r&&!!r.offers?.candidates.length&&<small className="rp-pin">
          {l('Trial baseline','试穿基准','試穿基準','착용 기준')} · {selected.build.name} · {l('Weapon set','武器组','武器組','무기 세트')} {selected.build.weaponSet}
          {selected.startedAt&&' · '+new Date(selected.startedAt).toLocaleString(locale)}
        </small>}
        {chain && <TaskProgress key={live?'running':'chain-'+active?.id} trace={chain} live={live}/>}
        {progress && <LiveSearch p={progress}/>}
        {tabs.pinned && active && (
          <small className="rp-pin" title={active.question}>
            {l('Pinned', '已固定', '已固定', '고정됨')} · {active.question}
          </small>
        )}
        <div key={active?.id} className="rp-overflow" hidden={page !== 'result'}>
          {children}
        </div>
        {page === 'audit' && (
          <div className="rp-overflow rp-audit">
            <h4>
              <Clock3 />
              {l('Question', '原始问题', '原始問題', '질문')}
            </h4>
            <p>{active?.question}</p>
            {selected?.startedAt && (
              <small>
                {new Date(selected.startedAt).toLocaleString(locale)}{' '}
                {selected.finishedAt &&
                  ' · ' + ((selected.finishedAt - selected.startedAt) / 1000).toFixed(1) + ' s'}
              </small>
            )}
            {selected?.build && (
              <p>
                {selected.build.name} · {l('Weapon set', '武器组', '武器組', '무기 세트')}{' '}
                {selected.build.weaponSet} · {selected.build.revision}
              </p>
            )}
            {r?.status==='answered' && !!r.trace?.plan.length && <details className="upgrade-log" open>
              <summary>{l('Planned checks','计划核验','計畫核驗','검증 계획')}</summary>
              {r.trace.plan.map(tool=><p key={tool}>{r.trace!.pending.includes(tool)?'○':'✓'} {label(tool)}</p>)}
              {r.trace.revised&&<small>{l('Plan reviewed','已复核计划','已覆核計畫','계획 검토')}</small>}
            </details>}
            {r?.status==='answered'&&!!r.trace?.observations?.length&&<details className="upgrade-log" open>
              <summary>{l('Verified results','分项核验','分項核驗','항목별 확인')}</summary>
              {r.trace.observations.map((o,i)=><p key={i}>{o.ok?'✓':'○'} {o.tool==='evaluate_equipment_removal'?l('Removed','摘除','摘除','제거')+' '+localizeSlotLabel(o.object,lang):label(o.object)}
                {!!o.missing.length&&<> · {l('Missing','未测','未測','미측정')} {o.missing.map(k=>label(k)).join(' / ')}</>}</p>)}
            </details>}
            {!!selected?.stages?.length && <p>{selected.stages.map(label).join(' → ')}</p>}
            {r &&
              'metrics' in r &&
              r.metrics.map((m, i) => (
                <div key={i}>
                  <b>{label('metric' in m ? m.metric : m.key)}</b>　
                  {'value' in m ? (
                    <>
                      {m.value.toLocaleString(locale)}{' '}
                      <small>
                        {m.source} {m.version}
                      </small>
                    </>
                  ) : (
                    m.before + ' → ' + m.after
                  )}
                </div>
              ))}
            {r && 'offers' in r && r.offers && (
              <p>
                {r.offers.realm} · {r.offers.league} ·{' '}
                {r.offers.fetchedAt && new Date(r.offers.fetchedAt).toLocaleString(locale)}
                <br />
                {l('Fetched / tested', '取回 / 试穿', '取回 / 試穿', '조회 / 착용')}　
                {r.offers.fetched ?? '—'} / {r.offers.assessed ?? '—'}
              </p>
            )}
            {r &&
              'project' in r &&
              r.project?.plans.map((plan, i) => (
                <p key={i}>
                  #{i + 1}　{label(plan.objective)} · {label(plan.mode || '—')} · {plan.groupId}
                  <br />
                  {plan.path.map((id) => '#' + id).join(' → ')}
                </p>
              ))}
            {design?.result.candidates.map((c) => (
              <p key={c.name}>
                {c.name} · {c.criteria}
                <br />
                {c.upkeep}
                <br />
                {c.issues.join(' · ')}
              </p>
            ))}
            {design?.prices && (
              <>
                <p>{design.prices.summary}</p>
                {design.prices.attempts.map((s, i) => (
                  <p key={i}>{s}</p>
                ))}
              </>
            )}
            {branch}
            {note && <p>{note}</p>}
            {active && (
              <button onClick={() => quote(active.question)}>
                <ArrowDownLeft />
                {l('Quote question', '引用原问题', '引用原問題', '질문 인용')}
              </button>
            )}
          </div>
        )}
        {page==='sources' && (reading ? <div key={`reading-${active?.id}`} className="rp-overflow rp-inspect">
          <h4><BookOpen/>{l('References','本轮资料','本輪資料','참고 자료')}</h4>
          {reading}
        </div> : <div className="rp-sources">{sources}</div>)}
      </aside>
    </>
  )
}

export function BranchDiff({
  parent,
  current,
  saved,
}: {
  parent: AgentBuildSnapshot
  current: AgentBuildSnapshot
  saved: boolean
}) {
  const { l, label } = useResultText()
  const changes = useMemo(() => {
    try {
      const nodes = (xml: string) => {
        const t = readTree(xml)
        return new Set([...t.nodes, ...(t.weaponSet1Nodes ?? []), ...(t.weaponSet2Nodes ?? [])])
      }
      const from = nodes(parent.xml),
        to = nodes(current.xml)
      return { added: [...to].filter((id) => !from.has(id)), removed: [...from].filter((id) => !to.has(id)) }
    } catch {
      return undefined
    }
  }, [parent.xml, current.xml])
  const gear =
    parent.slots && current.slots
      ? Array.from(new Set([...parent.slots, ...current.slots].map((s) => s.name))).filter(
          (k) =>
            parent.slots?.find((s) => s.name === k)?.raw !== current.slots?.find((s) => s.name === k)?.raw,
        )
      : []
  return (
    <section className="rp-data">
      <h4>
        <Route />
        {l('Current branch', '当前试算分支', '目前試算分支', '현재 분기')}
      </h4>
      <p>
        {parent.name} → {current.name}
      </p>
      <small>
        {saved
          ? l('Local recovery enabled', '本机恢复已开启', '本機復原已開啟', '로컬 복구 켜짐')
          : l('Temporary preview', '临时预览', '暫時預覽', '임시 미리보기')}
      </small>
      {changes && (
        <details>
          <summary>
            {l('Passive nodes', '天赋节点', '天賦節點', '패시브 노드')} +{changes.added.length} / −
            {changes.removed.length}
          </summary>
          {changes.added.length > 0 && <p>＋ {changes.added.join(' · ')}</p>}
          {changes.removed.length > 0 && <p>− {changes.removed.join(' · ')}</p>}
        </details>
      )}
      {gear.length > 0 && <p>{gear.map(label).join(' · ')}</p>}
    </section>
  )
}

export function TaskData({ task, quote }: { task: AgentTask; quote: Quote }) {
  const { l, fmt, label } = useResultText()
  const r = task.result
  if (r.status === 'answered' && breakdown(r.text)) return <SkillBreakdown text={r.text} quote={quote} />
  const rows: [string, string][] = []
  if (r.status === 'answered' && r.skillTrials)
    for (const t of r.skillTrials) rows.push([label(t.name) + ' · ' + t.groupId, fmt(t.dps) + ' DPS'])
  if ('metrics' in r)
    for (const m of r.metrics)
      rows.push([
        label('metric' in m ? m.metric : m.key),
        'value' in m ? fmt(m.value) : fmt(m.before) + ' → ' + fmt(m.after),
      ])
  if (r.status === 'build-check') {
    if (r.health) {
      rows.push([label('TotalEHP'), fmt(r.health.ehp)])
      for (const x of r.health.resistance)
        rows.push([label(x.type), fmt(x.current) + ' / ' + fmt(x.cap) + ' %'])
    }
    if (r.skill) rows.push([label(r.skill.name), fmt(r.skill.dps) + ' DPS'])
  }
  if (!rows.length) return null
  return (
    <section className="rp-data">
      <h4>
        <ChartNoAxesCombined />
        PoB · {l('Values', '试算数据', '試算資料', '계산 결과')}
      </h4>
      {rows.map(([key, val], i) => (
        <button
          key={i}
          onClick={() => quote(key + ' · ' + val)}
          title={l('Quote in chat', '引用到对话', '引用到對話', '대화에 인용')}
        >
          <span>{key}</span>
          <b>{val}</b>
          <ArrowDownLeft />
        </button>
      ))}
    </section>
  )
}

export function DesignBoard({ ready, quote, active }: { ready: Design; quote: Quote; active?: string }) {
  const { l, fmt, lang, label } = useResultText()
  const { stages, data, builds } = ready
  const [stage, setStage] = useState(stages.length - 1)
  const phase = stages[stage]
  const r = phase?.result ?? ready.result
  const baseline = Math.max(
    0,
    builds.findIndex((b) => b.contextId === active),
  )
  const [index, select] = useState(baseline)
  useEffect(() => {
    setStage(stages.length - 1)
    select(baseline)
  }, [baseline, stages])
  const [message, report] = useState('')
  const c = r.candidates[index] ?? r.candidates[0]
  return (
    <section className="rp-design">
      {!!stages.length && (
        <div className="rp-picks">
          {stages.map((s, i) => (
            <button
              key={s.level}
              aria-pressed={i === stage}
              onClick={() => {
                setStage(i)
                select(0)
                report('')
              }}
            >
              Lv. {s.level}
              <strong>{fmt(s.result.candidates[0].dps)} DPS</strong>
            </button>
          ))}
        </div>
      )}
      <h4>
        <Route />
        {r.core}
      </h4>
      <small>
        Lv. {r.level} · {r.profession} · {r.ascendancy}
      </small>
      {!!stages.length && (
        <div className="rp-data">
          {stages.slice(stage, stage + 1).map((s) => (
            <details key={s.level}>
              <summary>
                Lv. {s.level} · {l('Progression', '成长阶段', '成長階段', '성장 단계')}
              </summary>
              <p>{s.summary}</p>
              <p>{s.change}</p>
              <button
                onClick={() =>
                  void navigator.clipboard.writeText(s.code).then(
                    () => report('Lv. ' + s.level + ' · ' + l('Copied', '已复制', '已複製', '복사됨')),
                    () => report(l('Copy failed', '复制失败', '複製失敗', '복사 실패')),
                  )
                }
              >
                <Copy />
                PoB Code
              </button>
            </details>
          ))}
          <small role="status">{message}</small>
        </div>
      )}
      {ready.prices && r === ready.result ? (
        <section className="rp-data">
          <h4>
            {ready.prices.market} ·{' '}
            {ready.prices.missing
              ? l('Partial cost', '已知小计', '已知小計', '부분 합계')
              : l('Listing cost', '挂牌合计', '掛牌合計', '등록가 합계')}{' '}
            {fmt(ready.prices.cost)} / {fmt(r.budget)} {label('divine')}
          </h4>
          <small>{ready.prices.summary}</small>
          {ready.prices.rows
            .slice()
            .sort((a, b) => Number(!!a.picked) - Number(!!b.picked))
            .map((x) => (
              <details key={x.slot}>
                <summary>
                  {lang === 'zh-rCN' ? slots[x.slot] : label(x.slot)} · {label(x.base)} ·{' '}
                  {x.picked ? fmt(x.picked.amount) : l('No price', '缺价', '缺價', '가격 없음')}
                </summary>
                {x.picked ? (
                  <p style={{ whiteSpace: 'pre-wrap' }}>{x.picked.raw}</p>
                ) : (
                  <button
                    onClick={() =>
                      quote(
                        x.slot +
                          ' · ' +
                          x.base +
                          ' · ' +
                          l(
                            'What can I relax?',
                            '可以放宽哪些条件？',
                            '可以放寬哪些條件？',
                            '어떤 조건을 완화할 수 있나요?',
                          ),
                      )
                    }
                  >
                    {l('Ask about alternatives', '追问替代方案', '追問替代方案', '대안 질문')}
                  </button>
                )}
              </details>
            ))}
        </section>
      ) : (
        r.budget > 0 && (
          <p>
            {fmt(r.budget)} {label('divine')} ·{' '}
            {l(
              'Budget, prices unverified',
              '预算上限，模拟装备未核价',
              '預算上限，模擬裝備未核價',
              '예산 한도, 모의 장비 가격 미확인',
            )}
          </p>
        )
      )}
      <div className="rp-picks">
        {r.candidates.map((plan, i) => (
          <button key={i} aria-pressed={i === index} onClick={() => select(i)}>
            <ShieldCheck />
            {label(plan.name)}
            <strong>{fmt(plan.dps)} DPS</strong>
            <small>{fmt(plan.ehp)} EHP</small>
          </button>
        ))}
      </div>
      <details key={stage}>
        <summary>
          {l('Simulated loadout', '模拟装备与技能', '模擬裝備與技能', '모의 장비 및 스킬')} · {r.gear.length}
        </summary>
        {r.groups.map((group, i) => (
          <div key={i}>
            {group.map((gem, j) => (
              <SkillName key={j} name={gem.name} />
            ))}
          </div>
        ))}
        {r.gear.map((g) => (
          <details key={g.slot}>
            <summary>
              {lang === 'zh-rCN' ? slots[g.slot] : label(g.slot)} · {label(g.raw.split('\n')[1] || g.slot)}
            </summary>
            <p style={{ whiteSpace: 'pre-wrap' }}>{g.raw}</p>
          </details>
        ))}
      </details>
      <div className="ev-card">
        <RouteMap
          key={stage + '-' + index}
          preview
          quote={quote}
          xml={c.xml}
          tree={data.tree}
          change={{ budget: r.level - 1, targets: r.nodeId ? [r.nodeId] : [] }}
          added={c.path}
          labels={
            new Map(c.path.map((id) => [id, getLocalizedNodeSearchName(data.tree.nodes[id], lang) || id]))
          }
          update={() => {}}
          disabled={false}
        />
      </div>
      <button
        onClick={() => quote(r.core + ' · ' + c.name + ' · ' + fmt(c.dps) + ' DPS · ' + fmt(c.ehp) + ' EHP')}
      >
        <ArrowDownLeft />
        {l('Quote in chat', '引用到对话', '引用到對話', '대화에 인용')}
      </button>
    </section>
  )
}
