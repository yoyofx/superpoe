import { PlanPicker } from './PlanPicker'
import { TradeQuery, type SearchMemory } from './TradeQuery'
import { growthSteps, growthCopies, refundPreview } from './core/growth'
import { planRefunds } from './core/refundPlanner'
import { trialClient } from './trialClient'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Download, Play, Plus, X, Save } from 'lucide-react'
import type { AgentBuildSnapshot } from '@/types/agent'
import type { AgentProject, ImageSpec, StorySlide } from '@/types/agentProject'
import type { EquipmentLibraryEntry } from '@/types/market'
import type { TreeData } from '@/types/tree'
import { parseSkillsXml } from '@/engine/skills'
import { fitsEquipmentLibrarySlot } from '@/engine/equipmentLibrarySlot'
import {
  damageEvidence,
  readTree,
  skillChoices,
  revise,
  compareMetrics,
  createLab,
  suggestPaths,
  type PlanMetrics,
  type Mode,
} from './core/lab'
import { validateCopyName, saveLabCopy, treeFor, readSlots } from './labSnapshot'
import { archiveLab } from './labArchive'
import { ScenarioCompare } from './ScenarioCompare'
import { RouteMap } from './RouteMap'
import { applyTrialSteps } from './core/trialSteps'
import { shopPlans, type SpendLimit } from './core/optimizer'
import { makeDeck, renderPicture } from './visuals'
import './lab.css'

type Version = { id: string; xml: string; label: string; parent?: string; path: string[] }
const format = (v: number | null) => (v === null ? '—' : v.toLocaleString('zh-CN', { maximumFractionDigits: 2 }))
const labels: Record<string, string> = {
  TotalEHP: '有效生命',
  SkillDPS: '单技能 DPS',
  FullDPS: 'Full DPS',
  Life: '生命',
  EnergyShield: '能量护盾',
  Mana: '魔力',
  Armour: '护甲',
  Evasion: '闪避',
  FireResist: '火焰抗性',
  ColdResist: '冰霜抗性',
  LightningResist: '闪电抗性',
  ChaosResist: '混沌抗性',
}
const ids = (s: string) =>
  s
    .trim()
    .split(/[，,\s]+/)
    .filter(Boolean)
const metricText = (key: string, value: number | null) =>
  format(value) + (value !== null && key.endsWith('Resist') ? '%' : '')
const slide = (title: string, body: string, image?: ImageSpec): StorySlide => ({
  title,
  body,
  image,
  id: crypto.randomUUID(),
  notes: '',
})
export type LabDraft = {
  versions: Version[]
  id: string
  slides: StorySlide[]
  group: string
  mode: Mode
  marketDraft?: { search?: SearchMemory; limit: SpendLimit; goal: string; floor: string; protect: string }
  requestIds: Map<string, string>
}
export default function Lab({
  intent,
  capture,
  build,
  latest,
  preferences,
  openMarket,
  openSource,
  project,
  close,
  draft,
  remember,
}: {
  capture?: StorySlide
  intent?: 'gear' | 'tree' | 'budget'
  openMarket?: () => void
  openSource?: (id: string, key: string) => void
  preferences: import('./DeskPreferences').DeskPolicy
  draft?: LabDraft
  remember: (d: LabDraft) => void
  build: AgentBuildSnapshot
  latest: () => AgentBuildSnapshot | undefined
  project?: AgentProject
  close: () => void
}) {
  const modal = useRef<HTMLDialogElement>(null)
  const [versions, setVersions] = useState<Version[]>(
    draft?.versions ?? [{ xml: build.xml, id: 'base', label: '原始快照', path: [] }],
  )
  const [id, select] = useState(draft?.id ?? 'base')
  const active = versions.find((v) => v.id === id)!
  const parent = versions.find((v) => v.id === active.parent)
  const changes: Version[] = []
  for (let v: Version | undefined = active; v?.parent; v = versions.find((candidate) => candidate.id === v?.parent))
    changes.unshift(v)
  const latestRef = useRef(latest)
  latestRef.current = latest
  const [confirming, confirmCopy] = useState(false)
  const [tree, setTree] = useState<TreeData>()
  const [message, report] = useState('所有修改只作用于临时副本')
  const offerMetrics = useRef(new Map<string, PlanMetrics>())
  const [offers, setOffers] = useState<Awaited<ReturnType<typeof shopPlans>>>()
  const [clock, tick] = useState(Date.now)
  useEffect(() => {
    if (!offers) return
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [offers])
  const [search, setSearch] = useState<SearchMemory | undefined>(draft?.marketDraft?.search)
  const [limit, setLimit] = useState<SpendLimit>(
    draft?.marketDraft?.limit ?? {
      sort: preferences.goal === 'cost' ? 'value' : 'gain',
      realm: preferences.market,
      league: '',
      currency: preferences.currency,
      max: preferences.budget || 10,
    },
  )
  const level = Number(active.xml.match(/<Build\b[^>]*\blevel=["'](\d+)["']/)?.[1])
  const [endLevel, setEndLevel] = useState(95)
  const [budget, setBudget] = useState(10)
  const [target, setTarget] = useState('')
  const [pickedPlan, pickPlan] = useState<number>()
  const [refundCount, setRefundCount] = useState(1)
  const [refund, setRefund] = useState('')
  const [blocked, setBlocked] = useState('')
  const [broad, setBroad] = useState(false)
  const [floor, setFloor] = useState(draft?.marketDraft?.floor ?? '')
  const [protect, setProtect] = useState(draft?.marketDraft?.protect ?? 'TotalEHP')
  const [goal, setGoal] = useState(
    draft?.marketDraft?.goal ??
      (build.damageBasis === 'full'
        ? 'FullDPS'
        : build.damageBasis
          ? 'SkillDPS'
          : preferences.goal === 'damage' && preferences.damage === 'single'
            ? 'SkillDPS'
            : preferences.goal === 'damage' && preferences.damage === 'full'
              ? 'FullDPS'
              : 'TotalEHP'),
  )
  const [group, setGroup] = useState(draft?.group ?? build.damageBasis?.slice(6) ?? '')
  const [rank, setRank] = useState<Record<string, number>>({})
  const [copyName, setCopyName] = useState('')
  const [allocation, setAllocation] = useState<0 | 1 | 2>(0)
  const [gemEdit, editGem] = useState<{ level: number; quality: number; enabled: boolean }>({
    level: 1,
    quality: 0,
    enabled: true,
  })
  const [gem, setGem] = useState('')
  const [mode, setMode] = useState<Mode>(draft?.mode ?? 'COMBAT')
  useEffect(() => {
    offerMetrics.current.clear()
    setOffers(undefined)
  }, [limit, id, group, mode, goal, protect, floor])
  const [slot, setSlot] = useState('')
  const [items, setItems] = useState<EquipmentLibraryEntry[]>([])
  const [item, setItem] = useState('')
  const [query, setQuery] = useState('')
  const [values, setValues] = useState<{ before: PlanMetrics; after: PlanMetrics; parent?: PlanMetrics }>()
  const [slides, updateSlides] = useState<StorySlide[]>(
    capture
      ? [...(draft?.slides ?? []), capture]
      : draft?.slides
        ? draft.slides
        : project?.slides.length
          ? project.slides
          : project?.assets.map((img) =>
              slide(img.kind === 'tree' ? '天赋路线' : img.kind === 'skills' ? '技能与辅助' : '装备配置', '', img),
            ) || [],
  )
  const [index, setIndex] = useState(capture ? slides.length - 1 : 0)
  const current = slides[index]
  const [anchors, setAnchors] = useState<string[]>([])
  const undo = useRef<{ slides: StorySlide[]; index: number }[]>([])
  const redo = useRef<typeof undo.current>([])
  function setSlides(next: StorySlide[] | ((rows: StorySlide[]) => StorySlide[])) {
    undo.current.push({ slides, index })
    if (undo.current.length > 60) undo.current.shift()
    redo.current = []
    updateSlides(typeof next === 'function' ? next(slides) : next)
  }
  function restorePage(back: boolean) {
    const snapshot = (back ? undo : redo).current.pop()
    if (!snapshot) return
    ;(back ? redo : undo).current.push({ slides, index })
    updateSlides(snapshot.slides)
    setIndex(snapshot.index)
  }
  function resolve(version: string) {
    const source = versions.find((v) => v.id === version)
    if (!source) throw new Error('素材所属版本已不可用，请重新取图')
    return source.xml
  }
  const sourceXml = resolve(current?.version || 'base')
  const [picture, setPicture] = useState('')
  const [caption, setCaption] = useState('')
  const [pictureGroup, setPictureGroup] = useState('')
  const [area, setArea] = useState('allocated')
  const [chapter, setChapter] = useState(!intent && slides.length > 0)
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController>()
  const groups = useMemo(() => parseSkillsXml(active.xml).groups, [active.xml])
  const choices = useMemo(() => skillChoices(build.xml, build.weaponSet), [build])
  const skills = groups.flatMap((g) =>
    g.gems.map((v, i) => ({
      key: g.id + '#' + i,
      groupId: g.id,
      index: i + 1,
      name: v.name,
      enabled: v.enabled,
      level: v.level,
      quality: v.quality,
    })),
  )
  const equipment = useMemo(
    () => (readSlots(active.xml, build.weaponSet) ?? build.slots ?? []).filter((s) => !s.name.startsWith('Jewel ')),
    [active.xml, build],
  )
  const selected = equipment.find((s) => s.name === slot)
  const treeState = useMemo(() => readTree(active.xml), [active.xml])
  const [nodeSearch, findNode] = useState('')
  const localized = useMemo(() => new Map(build.nodes?.map((n) => [n.id, n.name])), [build])
  const matches = useMemo(
    () =>
      nodeSearch.trim() && tree
        ? Object.values(tree.nodes)
            .filter(
              (n) =>
                n.name &&
                (String(n.id) === nodeSearch ||
                  n.name.toLowerCase().includes(nodeSearch.toLowerCase()) ||
                  localized.get(String(n.id))?.includes(nodeSearch)),
            )
            .slice(0, 10)
        : [],
    [tree, nodeSearch, localized],
  )
  useEffect(() => {
    const dialog = modal.current!
    dialog.showModal()
    if (intent) {
      const target = dialog.querySelector<HTMLElement>('[data-intent="' + intent + '"]')
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'center' })
    }
    let alive = true
    void treeFor(build.xml).then(
      (t) => {
        if (alive) setTree(t)
      },
      () => {
        if (alive) report('无法读取对应版本的天赋树，装备与技能仍可用')
      },
    )
    return () => {
      alive = false
      controller.current?.abort()
      dialog.close()
    }
  }, [build])
  useEffect(() => {
    setValues(undefined)
    confirmCopy(false)
    setGem('')
    setItem('')
  }, [id, mode, group])
  useEffect(() => {
    let alive = true
    setPicture('')
    setAnchors([])
    if (current?.image)
      void renderPicture(sourceXml, current.image, tree).then(
        (pic) => {
          if (alive) {
            setPicture(pic.url)
            setAnchors(pic.anchors)
          }
        },
        (e) => {
          if (alive) report(String(e))
        },
      )
    return () => {
      alive = false
    }
  }, [current?.image, tree, sourceXml])
  async function run(job: (signal: AbortSignal) => Promise<void>) {
    if (busy) return
    const token = new AbortController()
    controller.current = token
    setBusy(true)
    report('处理中…')
    try {
      await job(token.signal)
    } catch (e) {
      report(token.signal.aborted ? '任务已取消' : e instanceof Error ? e.message : '操作失败')
    } finally {
      if (controller.current === token) setBusy(false)
    }
  }
  function compareOffers(retry: boolean) {
    void run(async (signal) => {
      if (!retry) {
        offerMetrics.current.clear()
        setOffers(undefined)
      }
      const api = window.pob2Desktop
      if (!api) throw new Error('需要桌面版')
      const entries = await window.pob2Market?.listLibrary({
        realm: limit.realm,
        collectionRoot: 'market',
      })
      signal.throwIfAborted()
      const evaluate = createLab(build, trialClient(api, signal), signal)
      const result = await shopPlans(
        active.xml,
        equipment,
        entries || [],
        { ...limit, minimum: floor.trim() ? { metric: protect, value: Number(floor) } : undefined },
        goal,
        (xml) => evaluate(xml, group, mode),
        signal,
        offerMetrics.current,
        setOffers,
      )
      signal.throwIfAborted()
      tick(Date.now())
      setOffers(result)
      for (const p of result.plans.filter((p) => !versions.some((v) => v.xml === p.xml && v.parent === id)))
        branch(
          p.xml,
          [],
          p.label +
            ' · ' +
            p.price +
            ' ' +
            limit.currency +
            ' · ' +
            labels[goal] +
            ' +' +
            format(p.delta) +
            ' · 报价至 ' +
            new Date(p.expires).toLocaleTimeString(),
        )
      report(
        '复用 ' + result.reused + ' 组 · 试算 ' + result.tested + ' 组，保留 ' + result.plans.length + ' 组提升方案',
      )
    })
  }
  function branch(xml: string, path: string[], label: string) {
    const key = crypto.randomUUID()
    setVersions((prev) => [...prev, { xml, path, label, id: key, parent: active.id }])
    return key
  }
  const settings = {
    allocation,
    budget,
    targets: ids(target),
    refunds: ids(refund),
    exclude: ids(blocked),
    locked: ids(blocked),
  }
  const growth = useMemo(() => {
    if (!tree || !target) return
    try {
      return { steps: growthSteps(active.xml, tree, settings, level, endLevel) }
    } catch (e) {
      return { error: String(e) }
    }
  }, [tree, target, active.xml, level, endLevel, allocation, blocked, refund])
  function edit() {
    try {
      const picked = skills.find((g) => g.key === gem),
        entry = items.find((i) => i.id === item)
      if (item && (!entry || !selected || !fitsEquipmentLibrarySlot(entry, slot)))
        throw new Error('候选装备已失效，请重新选择')
      if (!picked && !entry && !target.trim() && !refund.trim()) throw new Error('请先选择改动')
      const next = revise(
        active.xml,
        {
          ...settings,
          gem: picked ? { groupId: picked.groupId, index: picked.index, ...gemEdit } : undefined,
          item:
            entry && selected && fitsEquipmentLibrarySlot(entry, slot)
              ? { slot, set: selected.itemSetId, raw: entry.item.raw }
              : undefined,
        },
        tree,
      )
      if (next.xml === active.xml) throw new Error('方案没有变化，请调整后再生成')
      if (!next.path.length && !refund && !picked && !entry) throw new Error('没有新增节点')
      select(
        branch(
          next.xml,
          next.path,
          '方案 ' +
            versions.length +
            ' · ' +
            [
              next.path.length ? '+' + next.path.length + ' 点' : '',
              refund ? '退点' : '',
              picked &&
                [picked.name, gemEdit.enabled ? '启用' : '停用', 'Lv.' + gemEdit.level, gemEdit.quality + '%'].join(
                  ' ',
                ),
              entry?.view.name || entry?.view.baseType,
            ]
              .filter(Boolean)
              .join(' / '),
        ),
      )
      setTarget('')
      setRefund('')
      report('已生成独立副本，点击对比查看实际收益')
    } catch (e) {
      report(String(e))
    }
  }
  async function calculate(signal: AbortSignal, auto: boolean) {
    const api = window.pob2Desktop
    if (!api) throw new Error('请在桌面版运行 PoB 计算')
    const evaluate = createLab(build, trialClient(api, signal), signal)
    if (!auto) {
      setValues(undefined)
      confirmCopy(false)
      const before = await evaluate(build.xml, group, mode)
      const after = await evaluate(active.xml, group, mode)
      const previous = parent && parent.id !== 'base' ? await evaluate(parent.xml, group, mode) : undefined
      setValues({ before, after, parent: previous })
      report('同一模式、武器组与计算配置 · 方案减原始快照')
      return
    }
    if (!tree) throw new Error('天赋树不可用')
    if (goal === 'SkillDPS' && !group) throw new Error('请先选择参与计算的技能')
    if (goal === 'FullDPS' && !choices.some((c) => c.full)) throw new Error('未找到计入 Full DPS 的技能')
    const result = await suggestPaths(
      active.xml,
      tree,
      settings,
      goal,
      (v) => evaluate(v, group, mode),
      signal,
      floor ? { [protect]: Number(floor) } : {},
      broad,
      report,
    )
    signal.throwIfAborted()
    const added = result.plans.map((p) =>
      branch(
        p.xml,
        p.path,
        (tree.nodes[p.target]?.name || p.target) +
          ' · ' +
          labels[goal] +
          ' ' +
          (p.score > 0 ? '+' : '') +
          format(p.score),
      ),
    )
    if (added.length) select(added[0])
    report(
      '有限搜索 · 可达 ' +
        result.reachable +
        ' · 实算 ' +
        result.tested +
        ' · 有效 ' +
        result.valid +
        ' · 保留 ' +
        added.length +
        ' 个方案',
    )
  }
  const damage = values && damageEvidence(values.after)
  const diff = values ? compareMetrics(values.before, values.after) : []
  function amend(changes: Partial<StorySlide>) {
    setSlides((prev) =>
      prev.map((s, i) => (i === index && (!s.locked || 'locked' in changes) ? { ...s, ...changes } : s)),
    )
  }
  function addImage() {
    const nodes = ids(target).length ? ids(target) : active.path
    if (area === 'skills' || area === 'items') {
      const next: StorySlide[] = []
      if (area === 'skills') {
        const visible = groups.filter((g) => g.gems.length && (!pictureGroup || g.id === pictureGroup))
        for (let start = 0; start < visible.length; start += 4) {
          const part = visible.slice(start, start + 4)
          next.push(
            slide('技能与辅助', caption || part.map((g) => g.gems.map((v) => v.name).join(' + ')).join('\n'), {
              kind: 'skills',
              groups: part.map((g) => g.id),
            }),
          )
        }
      } else {
        for (const s of equipment.filter((s) => s.raw))
          next.push(slide(s.name, s.itemName, { kind: 'equipment', slots: [s.name] }))
      }
      if (!next.length) return report('未找到对应的素材，请重新选择')
      if (slides.length + next.length > 250) return report('页数超过 250，请分批添加')
      setSlides([...slides, ...next.map((s) => ({ ...s, version: id }))])
      setIndex(slides.length)
      return
    }
    const img: ImageSpec =
      area === 'gear' || area === 'slot'
        ? { kind: 'equipment', slots: area === 'slot' ? [slot] : equipment.filter((s) => s.raw).map((s) => s.name) }
        : { kind: 'tree', whole: area === 'whole', nodes: area === 'path' ? nodes : [] }
    if (area === 'path' && !nodes.length) return report('请在方案页选择节点或生成路线')
    if (area === 'slot' && !slot) return report('请选择槽位')
    const anchor = img.nodes?.[img.nodes.length - 1] || img.slots?.[0]
    if (anchor && caption) img.marks = [{ anchor, label: caption }]
    const title = img.kind === 'tree' ? '天赋路线' : area === 'slot' ? slot : '装备配置'
    setSlides([...slides, { ...slide(title, caption, img), version: id }])
    setIndex(slides.length)
  }
  function move(by: number, from = index) {
    const next = slides.slice()
    const to = from + by
    if (!by || !next[from] || !next[to] || next.slice(Math.min(from, to), Math.max(from, to) + 1).some((s) => s.locked))
      return
    next.splice(to, 0, ...next.splice(from, 1))
    setSlides(next)
    setIndex(to)
  }
  function story() {
    const activeGroups = groups.filter((g) => g.enabled && g.gems.length)
    const skillSlides: StorySlide[] = []
    for (let i = 0; i < activeGroups.length; i += 4) {
      const part = activeGroups.slice(i, i + 4)
      skillSlides.push(
        slide(
          '技能与辅助' + (activeGroups.length > 4 ? ' · ' + (i / 4 + 1) : ''),
          part
            .map((g) =>
              g.gems
                .filter((v) => v.enabled)
                .map((v) => v.name)
                .join(' + '),
            )
            .join('\n'),
          { kind: 'skills', groups: part.map((g) => g.id) },
        ),
      )
    }
    const rows = diff
      .filter((d) => d.delta !== null && d.delta !== 0)
      .map((d) => labels[d.key] + '  ' + metricText(d.key, d.before) + ' → ' + metricText(d.key, d.after))
    const next = [
      slide(
        '构筑概览',
        [treeState.className, treeState.ascendancyName, active.label, '武器组 ' + build.weaponSet, mode]
          .filter(Boolean)
          .join(' · '),
      ),
      ...skillSlides,
      ...(equipment.some((s) => s.raw)
        ? [
            slide(
              '装备搭配',
              equipment
                .filter((s) => s.raw)
                .map((s) => s.name + ' · ' + s.itemName)
                .join('\n'),
              { kind: 'equipment', slots: equipment.filter((s) => s.raw).map((s) => s.name) },
            ),
          ]
        : []),
      ...(tree
        ? [
            slide(
              '天赋分配',
              '已记录 ' +
                treeState.nodes.length +
                ' 个节点' +
                (active.path.length ? '，本次路线 ' + active.path.length + ' 点' : ''),
              { kind: 'tree', nodes: active.path },
            ),
          ]
        : []),
      slide(
        '收益与代价',
        rows.join('\n') || (values ? '本次对比没有已验证的数值变化' : '尚未复算，请在方案对比中校验收益'),
      ),
    ]
    setSlides([...slides, ...next.map((s) => ({ ...s, version: id }))])
    setIndex(slides.length)
  }
  const requestIds = useRef(draft?.requestIds ?? new Map<string, string>())
  useEffect(() => {
    setCopyName('')
  }, [id])
  useEffect(() => {
    remember({
      versions,
      id,
      slides,
      group,
      mode,
      requestIds: requestIds.current,
      marketDraft: { search, limit, goal, floor, protect },
    })
  }, [versions, id, slides, group, mode, search, limit, goal, floor, protect])
  return (
    <dialog
      ref={modal}
      className="lab"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <header>
        <strong>构筑实验室</strong>
        <span>
          {build.name} · 武器组 {build.weaponSet}
        </span>
        <button aria-pressed={!chapter} onClick={() => setChapter(false)}>
          方案对比
        </button>
        <button aria-pressed={chapter} onClick={() => setChapter(true)}>
          讲解与 PPT
        </button>
        <button aria-label="关闭实验室" onClick={close}>
          <X />
        </button>
      </header>
      <div className="lab-grid">
        <aside>
          <h3>快照与分支</h3>
          <button
            disabled={busy}
            onClick={() => {
              if (
                !confirm(
                  '保存本地方案文件？包含原始构筑、全部分支、配置及讲稿。文件未加密，不含会话和密钥。仅与可信对象分享。',
                )
              )
                return
              void run(async (signal) => {
                const blob = await archiveLab(build, {
                  versions,
                  id,
                  slides,
                  group,
                  mode,
                  requestIds: requestIds.current,
                })
                signal.throwIfAborted()
                const link = document.createElement('a')
                link.download = (build.name.replace(/[\\/:*?"<>|]/g, '_') || 'SuperPoE2') + '.spoelab'
                link.href = URL.createObjectURL(blob)
                try {
                  link.click()
                } finally {
                  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
                }
                report('已请求下载方案文件。可从「临时 BD」恢复分支和讲稿。')
              })
            }}
          >
            保存方案文件
          </button>
          {versions.map((v) => (
            <button key={v.id} disabled={busy} aria-pressed={id === v.id} onClick={() => select(v.id)}>
              {v.parent ? '↳ ' : ''}
              {v.label}
            </button>
          ))}
          {project?.plans.map((p, i) => (
            <button
              key={i}
              disabled={busy || id !== 'base' || (!tree && !!p.path.length)}
              onClick={() => {
                if (p.steps) {
                  const steps = p.steps
                  void run(async (signal) => {
                    const entries = steps.some((s) => s.kind === 'item') ? await window.pob2Market?.listLibrary({}) : []
                    signal.throwIfAborted()
                    const trial = applyTrialSteps(
                      build,
                      steps,
                      tree,
                      new Map(entries?.map((entry) => [entry.id, entry])),
                    )
                    select(branch(trial.xml, trial.path, '建议 ' + (i + 1) + ' · ' + trial.changes.join(' / ')))
                    setGroup(p.groupId || '')
                    setMode(trial.mode)
                    setChapter(false)
                    report('建议已载入，请复算核对后保存')
                  })
                  return
                }
                setTarget(p.path.join(','))
                setRefund(p.refunds.join(','))
                setBudget(p.path.length)
                setGroup(p.groupId || '')
                setChapter(false)
              }}
            >
              载入建议 {i + 1} ·{' '}
              {p.steps
                ?.map((s) => (s.kind === 'tree' && s.level ? 'Lv.' + s.level : ''))
                .filter(Boolean)
                .join(' / ') || p.target}
            </button>
          ))}
          {id === 'base' &&
            project?.plans.map((p, i) =>
              p.steps && p.steps.length > 1 ? (
                <div key={i}>
                  <button disabled={busy} onClick={() => pickPlan(i === pickedPlan ? undefined : i)}>
                    {i === pickedPlan ? '收起' : '组合试算'} · 建议 {i + 1}
                  </button>
                  {pickedPlan === i && !busy && (
                    <PlanPicker
                      steps={p.steps}
                      build={build}
                      tree={tree}
                      group={p.groupId || ''}
                      limit={limit}
                      labels={labels}
                      accept={(t) => {
                        select(branch(t.xml, t.path, '组合 · ' + t.changes.join(' / ')))
                        setGroup(p.groupId || '')
                        setMode(t.mode)
                        setChapter(false)
                        pickPlan(undefined)
                      }}
                    />
                  )}
                </div>
              ) : null,
            )}
          {id !== 'base' && (
            <input
              value={copyName}
              aria-label="副本名称"
              placeholder="输入副本名称"
              maxLength={100}
              disabled={busy}
              onChange={(e) => {
                setCopyName(e.target.value)
                confirmCopy(false)
              }}
            />
          )}
          {id !== 'base' && (
            <section className="lab-review">
              <strong>父版本 · {parent?.label}</strong>
              {changes.map((v) => (
                <p key={v.id}>
                  {v.label} {v.path.join(' → ')}
                </p>
              ))}
              {!values && <p>请先复算对比，再保存。</p>}
              {confirming && (
                <>
                  <strong>核对副本 · {copyName.trim()}</strong>
                  <p>
                    {mode} · {group || '未选择单技能'} · 武器组 {build.weaponSet}
                  </p>
                  {diff
                    .filter((d) => d.delta === null || d.delta < 0)
                    .map((d) => (
                      <p key={d.key} className="loss">
                        {labels[d.key]} {d.delta === null ? '未验证' : format(d.delta)}
                      </p>
                    ))}
                  <button disabled={busy} onClick={() => confirmCopy(false)}>
                    取消保存
                  </button>
                </>
              )}
            </section>
          )}
          <button
            disabled={busy || id === 'base' || !values}
            onClick={() =>
              void run(async (signal) => {
                const name = copyName.trim()
                function check() {
                  signal.throwIfAborted()
                  const now = latestRef.current()
                  if (
                    !now ||
                    now.contextId !== build.contextId ||
                    now.revision !== build.revision ||
                    now.xml !== build.xml
                  )
                    throw new Error('构筑已变化，请重新打开最新快照并复算')
                  if (!values || !Object.values(values.after).some((v) => typeof v === 'number' && Number.isFinite(v)))
                    throw new Error('暂无有效的复算数据')
                }
                check()
                validateCopyName(name)
                if (!confirming) {
                  confirmCopy(true)
                  report('请核对变更与风险，确认后将创建独立副本')
                  return
                }
                if (!requestIds.current.has(id)) requestIds.current.set(id, crypto.randomUUID())
                await saveLabCopy(active.xml, name, requestIds.current.get(id)!, build, check)
                confirmCopy(false)
                report('已保存到我的构筑，原构筑未修改')
              })
            }
          >
            <Save />
            {confirming ? '确认保存副本' : '另存为新构筑'}
          </button>
        </aside>
        {!chapter ? (
          <>
            <fieldset disabled={busy}>
              <h3>调整副本</h3>
              <label>
                技能与伤害基准
                <select value={group} onChange={(e) => setGroup(e.target.value)}>
                  <option value="">未指定 · 仅查看整体指标</option>
                  {choices.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label} · {s.id}
                      {rank[s.id] ? ' · ' + format(rank[s.id]) + ' DPS' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <button
                disabled={!choices.length}
                onClick={() =>
                  void run(async (signal) => {
                    const result = await window.pob2Desktop?.rankPobLuaSkills({
                      xml: build.xml,
                      groupIds: choices.map((s) => s.id),
                      configOverrides: build.configOverrides,
                    })
                    signal.throwIfAborted()
                    if (!result?.success || !result.data) throw new Error('技能试算失败')
                    const hits = result.data
                      .filter((r) => r.valid && Number.isFinite(r.dps) && r.dps > 0)
                      .sort((a, b) => b.dps - a.dps)
                    setRank(Object.fromEntries(hits.map((r) => [r.groupId, r.dps])))
                    report(
                      hits.length
                        ? '原始快照有 ' + hits.length + ' 个输出组，请选择基准技能'
                        : '没有有效输出，仍可分析防御',
                    )
                  })
                }
              >
                试算原始技能组
              </button>
              {choices.some((s) => s.full) && (
                <p>
                  计入 Full DPS ·{' '}
                  {choices
                    .filter((s) => s.full)
                    .map((s) => s.label)
                    .join('、')}
                </p>
              )}
              <label>
                调整宝石
                <select
                  value={gem}
                  onChange={(e) => {
                    const chosen = skills.find((g) => g.key === e.target.value)
                    if (chosen) editGem({ enabled: chosen.enabled, level: chosen.level, quality: chosen.quality })
                    setGem(e.target.value)
                  }}
                >
                  <option value="">保持原样</option>
                  {skills.map((g) => (
                    <option value={g.key} key={g.key}>
                      {g.enabled ? '已启用' : '已停用'} · {g.name} · {g.groupId}
                    </option>
                  ))}
                </select>
              </label>
              {gem && (
                <div>
                  <label>
                    启用
                    <input
                      type="checkbox"
                      checked={gemEdit.enabled}
                      onChange={(e) => editGem({ ...gemEdit, enabled: e.target.checked })}
                    />
                  </label>
                  <label>
                    等级
                    <input
                      aria-label="宝石等级"
                      type="number"
                      min={1}
                      max={40}
                      value={gemEdit.level}
                      onChange={(e) => editGem({ ...gemEdit, level: Number(e.target.value) })}
                    />
                  </label>
                  <label>
                    品质 %
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={gemEdit.quality}
                      onChange={(e) => editGem({ ...gemEdit, quality: Number(e.target.value) })}
                    />
                  </label>
                </div>
              )}
              <label>
                更换装备
                <select
                  data-intent="gear"
                  value={slot}
                  onChange={(e) => {
                    setSlot(e.target.value)
                    setItem('')
                    setItems([])
                  }}
                >
                  <option value="">选择槽位</option>
                  {equipment.map((s) => (
                    <option key={s.name}>{s.name}</option>
                  ))}
                </select>
              </label>
              {slot && (
                <>
                  <div>
                    <input placeholder="查找装备库" value={query} onChange={(e) => setQuery(e.target.value)} />
                    <button
                      onClick={() =>
                        void run(async (signal) => {
                          const result = ((await window.pob2Market?.listLibrary({ query })) || []).filter(
                            (x) => !x.archived && fitsEquipmentLibrarySlot(x, slot),
                          )
                          signal.throwIfAborted()
                          setItems(result)
                          setItem('')
                          report('匹配 ' + result.length + ' 件装备')
                        })
                      }
                    >
                      查找
                    </button>
                  </div>
                  <select value={item} onChange={(e) => setItem(e.target.value)}>
                    <option value="">保持原装备</option>
                    {items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.view.name || i.view.baseType} · {i.id.slice(-5)}
                      </option>
                    ))}
                  </select>
                </>
              )}
              <h3 data-intent="tree" tabIndex={-1}>
                天赋路线
              </h3>
              <input placeholder="节点名称或 ID" value={nodeSearch} onChange={(e) => findNode(e.target.value)} />
              {matches.map((n) => (
                <button
                  key={n.id}
                  onClick={() => {
                    setTarget([...ids(target), n.id].join(','))
                    findNode('')
                  }}
                >
                  {n.name} · {n.id}
                </button>
              ))}
              <label>
                必取目标节点
                <input
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder="按顺序填写 ID，以逗号分隔"
                />
              </label>
              <label>
                退点
                <input value={refund} onChange={(e) => setRefund(e.target.value)} placeholder="移除的节点 ID" />
              </label>
              <details>
                <summary>局部回收 · 在退点范围内择优</summary>
                <p>仅从上面的退点列表中选择。每一步都检查连通性，保留锁定节点，按下方优化目标和保底条件复算。</p>
                <label>
                  净回收点数
                  <input
                    type="number"
                    min="1"
                    max={settings.refunds.length || 1}
                    value={refundCount}
                    onChange={(e) => setRefundCount(e.target.valueAsNumber || 0)}
                  />
                </label>
                <button
                  disabled={!tree || !settings.refunds.length || !!allocation}
                  onClick={() =>
                    void run(async (signal) => {
                      const api = window.pob2Desktop
                      if (!tree || !api) throw Error('需要桌面版 PoB 和天赋树')
                      const evaluate = createLab(build, trialClient(api, signal), signal)
                      const result = await planRefunds(
                        active.xml,
                        tree,
                        settings.refunds,
                        settings.locked,
                        refundCount,
                        goal,
                        (v) => evaluate(v, group, mode),
                        signal,
                        floor ? { [protect]: Number(floor) } : {},
                      )
                      signal.throwIfAborted()
                      const added = result.plans.map((p) =>
                        branch(
                          p.xml,
                          [],
                          '退点 ' +
                            p.refunds.join(' → ') +
                            ' · ' +
                            labels[goal] +
                            ' ' +
                            (p.delta > 0 ? '+' : '') +
                            format(p.delta),
                        ),
                      )
                      select(added[0])
                      setRefund('')
                      report(
                        '净回收 ' +
                          refundCount +
                          ' 点 · 尝试 ' +
                          result.attempted +
                          ' 组 · 生成 ' +
                          added.length +
                          ' 个副本' +
                          (result.limited ? ' · 有限采样' : ''),
                      )
                    })
                  }
                >
                  比较回收方案
                </button>
              </details>
              <label>
                锁定与排除
                <input value={blocked} onChange={(e) => setBlocked(e.target.value)} placeholder="不改动这些节点" />
              </label>
              <label>
                点数类型
                <select value={allocation} onChange={(e) => setAllocation(Number(e.target.value) as 0 | 1 | 2)}>
                  <option value={0}>普通天赋</option>
                  <option value={build.weaponSet}>武器组 {build.weaponSet} 专属</option>
                </select>
              </label>
              <label>
                可追加点数
                <input
                  type="number"
                  min="0"
                  max="150"
                  value={budget}
                  onChange={(e) => setBudget(Number(e.target.value))}
                />
              </label>
              <button className="desk-primary" onClick={edit}>
                <Plus />
                生成方案副本
              </button>
              {!!level && !allocation && (
                <details>
                  <summary>成长路线 · Lv.{level}</summary>
                  <p>按目标节点顺序每级追加一点，不预支任务奖励。每五级保留一个副本。</p>
                  <label>
                    目标等级
                    <input
                      type="number"
                      min={level + 1}
                      max="100"
                      value={endLevel}
                      onChange={(e) => setEndLevel(Number(e.target.value))}
                    />
                  </label>
                  {growth?.error && <p>{growth.error}</p>}
                  {growth?.steps?.map((s) => (
                    <div key={s.level}>
                      Lv.{s.level} · {s.node ? tree?.nodes[s.node]?.name || s.node : '留点'} · 余 {s.remaining}
                    </div>
                  ))}
                  <button
                    disabled={busy || !growth?.steps}
                    onClick={() =>
                      void run(async (signal) => {
                        const api = window.pob2Desktop
                        if (!tree || !api) throw new Error('需要桌面版 PoB 和对应天赋树')
                        const evaluate = createLab(build, trialClient(api, signal), signal)
                        const steps = await growthCopies(
                          active.xml,
                          tree,
                          settings,
                          level,
                          endLevel,
                          signal,
                          async (xml, at) => {
                            report('复算成长副本 · Lv.' + at)
                            const metrics = await evaluate(xml, group, mode)
                            if (floor && (metrics[protect] == null || metrics[protect]! < Number(floor)))
                              throw new Error('Lv.' + at + ' 未通过保底检查')
                          },
                        )
                        for (const s of steps) branch(s.xml, s.path, s.label)
                        report('已复算 ' + steps.length + ' 个成长副本，任务奖励未计入，装备需求请另行核对')
                      })
                    }
                  >
                    分配升级点数
                  </button>
                </details>
              )}
              <label>
                自动规划目标
                <select value={goal} onChange={(e) => setGoal(e.target.value)}>
                  {['TotalEHP', 'SkillDPS', 'FullDPS', 'Life', 'EnergyShield'].map((k) => (
                    <option key={k} value={k}>
                      {labels[k]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                搜索范围
                <select value={broad ? 'all' : 'near'} onChange={(e) => setBroad(e.target.value === 'all')}>
                  <option value="near">附近 · 最多 10 次实算</option>
                  <option value="all">扩展至全树相关大点 · 最多 20 次</option>
                </select>
              </label>
              <label>
                约束
                <select value={protect} onChange={(e) => setProtect(e.target.value)}>
                  {Object.keys(labels).map((k) => (
                    <option key={k} value={k}>
                      {labels[k]}
                    </option>
                  ))}
                </select>
                <input
                  placeholder="最低值，可留空"
                  type="number"
                  value={floor}
                  onChange={(e) => setFloor(e.target.value)}
                />
              </label>
              {broad && (
                <details>
                  <summary>全树重新分配 · 预览可洗范围</summary>
                  <p>
                    按当前目标优先保留相关属性、关键天赋、珠宝和锁定分支。生成后请在树上核对红色节点，可手动移除，再点击搜索确认。
                  </p>
                  <label>
                    最多回收
                    <input
                      type="number"
                      min={1}
                      max={150}
                      value={refundCount}
                      onChange={(e) => setRefundCount(Number(e.target.value))}
                    />
                  </label>
                  <button
                    disabled={busy || !tree || !!allocation}
                    onClick={() => {
                      if (!tree) return
                      try {
                        const nodes = refundPreview(active.xml, tree, settings, refundCount, !goal.endsWith('DPS'))
                        setRefund(nodes.join(','))
                        report('已填写 ' + nodes.length + ' 个可洗节点，请核对后再搜索')
                      } catch (e) {
                        report(String(e))
                      }
                    }}
                  >
                    预览回收节点
                  </button>
                </details>
              )}
              <button disabled={!tree || busy} onClick={() => void run((s) => calculate(s, true))}>
                搜索路线并复算
              </button>
              <details open={intent === 'budget'}>
                <summary data-intent="budget">集市收藏 · 预算组合</summary>
                <p>同赛季、同通货，最多试算 6 件单品和 6 组双槽搭配。报价为查询时快照，购买前需核实。</p>
                <select
                  value={limit.realm}
                  onChange={(e) => setLimit({ ...limit, realm: e.target.value as SpendLimit['realm'] })}
                >
                  <option value="global">国际服</option>
                  <option value="cn">国服</option>
                </select>
                <input
                  placeholder="赛季 ID"
                  value={limit.league}
                  onChange={(e) => setLimit({ ...limit, league: e.target.value })}
                />
                <input
                  aria-label="组合预算"
                  type="number"
                  min={0}
                  value={limit.max}
                  onChange={(e) => setLimit({ ...limit, max: Number(e.target.value) })}
                />
                <select value={limit.currency} onChange={(e) => setLimit({ ...limit, currency: e.target.value })}>
                  {['divine', 'exalted', 'chaos'].map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
                <label>
                  排序
                  <select
                    aria-label="搭配排序"
                    value={limit.sort}
                    onChange={(e) => setLimit({ ...limit, sort: e.target.value as SpendLimit['sort'] })}
                  >
                    <option value="gain">目标提升优先</option>
                    <option value="price">低价优先</option>
                    <option value="value">每单位通货提升优先</option>
                  </select>
                </label>
                {openMarket && (
                  <TradeQuery
                    key={id + limit.realm}
                    slots={equipment}
                    version={id}
                    limit={limit}
                    openMarket={openMarket}
                    run={run}
                    search={search}
                    setSearch={setSearch}
                  />
                )}
                <button onClick={() => compareOffers(false)}>复算预算内搭配</button>
                {offers?.reviews.some((r) => r.retryable) && (
                  <button onClick={() => compareOffers(true)}>重试失败和未完成项</button>
                )}
                {offers && (
                  <div className="lab-offers">
                    <strong>
                      收藏取回 {offers.fetched} · 匹配 {offers.matched} · 已处理 {offers.tested} 组 · 复用{' '}
                      {offers.reused} 组
                    </strong>
                    <p>
                      {labels[goal]}
                      {floor ? ' · ' + labels[protect] + ' ≥ ' + floor : ''} · 仅比较已验证的搭配
                    </p>
                    {!offers.plans.length && <p>暂无通过的搭配。请刷新报价或手动调整预算、最低要求。</p>}
                    {!!offers.sources.length && openSource && (
                      <details>
                        <summary>原商品与报价 · {offers.sources.length}</summary>
                        <p>打开原搜索核对在售状态。报价仅代表收藏时的快照，不会自动购买。</p>
                        {offers.sources.map((s) => (
                          <button
                            key={s.entryId + s.sourceKey}
                            onClick={() => {
                              openSource(s.entryId, s.sourceKey)
                            }}
                          >
                            {s.label} · {s.price || '待核实'} · {s.listingId.slice(-8)} ·{' '}
                            {new Date(s.updatedAt).toLocaleString()} ↗
                          </button>
                        ))}
                      </details>
                    )}
                    {offers.reviews.map((r, i) => {
                      const expired = !!r.expires && r.expires <= clock
                      return (
                        <p key={i}>
                          <b className={!expired && r.state === '通过' ? 'gain' : ''}>{expired ? '待核实' : r.state}</b>{' '}
                          · {r.label} · {expired ? '报价已过期' : r.reason}
                        </p>
                      )
                    })}
                  </div>
                )}
              </details>
            </fieldset>
            <section>
              <h3>PoB 计算 · {active.label}</h3>
              <div>
                <select disabled={busy} value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
                  <option value="COMBAT">战斗状态</option>
                  <option value="UNBUFFED">无增益</option>
                </select>
                <button disabled={busy} className="desk-primary" onClick={() => void run((s) => calculate(s, false))}>
                  <Play />
                  复算对比
                </button>
              </div>
              <ScenarioCompare
                key={JSON.stringify([id, group])}
                build={build}
                xml={active.xml}
                group={group}
                busy={busy}
                run={(job) =>
                  run(async (signal) => {
                    await job(signal)
                    report('场景计算完成，请核对失败与缺失项')
                  })
                }
              />
              {tree && (
                <RouteMap
                  key={id}
                  disabled={busy}
                  xml={active.xml}
                  tree={tree}
                  change={settings}
                  added={active.path}
                  labels={localized}
                  update={(k, nodes) => {
                    const set = k === 'targets' ? setTarget : k === 'refunds' ? setRefund : setBlocked
                    set(nodes.join(','))
                  }}
                />
              )}
              {damage && (
                <details open>
                  <summary>
                    输出口径 · {damage.mode} · 武器组 {build.weaponSet}
                  </summary>
                  <p>
                    {damage.groupId
                      ? (damage.actor === 'minion' ? '召唤物 · ' + (damage.minion || '') : '角色') +
                        ' · ' +
                        damage.groupId +
                        ' · ' +
                        (damage.source || '未验证')
                      : '未指定单技能'}
                  </p>
                  {damage.contributors.length ? (
                    <>
                      <strong>Full DPS 实际贡献</strong>
                      {damage.contributors.map((c, i) => (
                        <p key={i}>
                          {[c.parentSkillName, c.name, c.skillPart, c.trigger].filter(Boolean).join(' · ')} ·{' '}
                          {format(c.dps)} DPS × {c.count}
                        </p>
                      ))}
                    </>
                  ) : (
                    <p>没有可核验的 Full DPS 贡献，仍可对比防御。</p>
                  )}
                </details>
              )}
              {diff.length ? (
                <table>
                  <thead>
                    <tr>
                      <th>指标</th>
                      <th>原始</th>
                      {values?.parent && <th>父版本</th>}
                      <th>方案</th>
                      <th>变化</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diff.map((d) => (
                      <tr key={d.key}>
                        <td>{labels[d.key]}</td>
                        <td>{metricText(d.key, d.before)}</td>
                        {values?.parent && <td>{metricText(d.key, values.parent[d.key] ?? null)}</td>}
                        <td>{metricText(d.key, d.after)}</td>
                        <td className={d.delta ? (d.delta > 0 ? 'gain' : 'loss') : ''}>
                          {d.delta && d.delta > 0 ? '+' : ''}
                          {format(d.delta)}
                          {d.delta !== null && d.unit === 'percentage-points' ? ' 个百分点' : ''}
                          {d.relativePercent !== null && d.unit !== 'percentage-points' && (
                            <small style={{ display: 'block' }}>
                              相对 {d.relativePercent > 0 ? '+' : ''}
                              {format(d.relativePercent)}%
                            </small>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p>先在左侧调整装备、技能或天赋，再生成副本。可随时切换分支与原始快照对比。</p>
              )}
              {active.path.length > 0 && (
                <p>新增路线 · {active.path.map((n) => tree?.nodes[n]?.name || n).join(' → ')}</p>
              )}
            </section>
          </>
        ) : (
          <>
            <fieldset disabled={busy}>
              <h3>讲解稿与素材</h3>
              <button onClick={story}>基于此方案追加讲解</button>
              <select value={area} onChange={(e) => setArea(e.target.value)}>
                {Object.entries({
                  allocated: '已点天赋',
                  whole: '整棵天赋树',
                  path: '选中节点或路线',
                  skills: '技能与辅助',
                  items: '逐件装备详情',
                  gear: '全身装备',
                  slot: '单件装备',
                }).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              {area === 'skills' && (
                <select aria-label="取图技能组" value={pictureGroup} onChange={(e) => setPictureGroup(e.target.value)}>
                  <option value="">全部技能组 · 每页最多四组</option>
                  {groups
                    .filter((g) => g.gems.length)
                    .map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.label || g.gems[0].name} · {g.id}
                      </option>
                    ))}
                </select>
              )}
              {area === 'slot' && (
                <select value={slot} onChange={(e) => setSlot(e.target.value)}>
                  <option value="">选择槽位</option>
                  {equipment
                    .filter((s) => s.raw)
                    .map((s) => (
                      <option key={s.name}>{s.name}</option>
                    ))}
                </select>
              )}
              <input
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="图片说明或节点标注"
                maxLength={80}
              />
              <button onClick={addImage}>
                <Camera />
                取图并添加一页
              </button>
              {slides.map((s, i) => (
                <button
                  key={s.id}
                  aria-pressed={i === index}
                  onClick={() => setIndex(i)}
                  draggable={!s.locked}
                  onDragStart={(e) => e.dataTransfer.setData('application/x-spoe-page', s.id)}
                  onDragOver={(e) => {
                    if (!s.locked) e.preventDefault()
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    const from = slides.findIndex((row) => row.id === e.dataTransfer.getData('application/x-spoe-page'))
                    if (from >= 0) move(i - from, from)
                  }}
                >
                  {i + 1} · {s.title}
                  {s.locked ? ' · 已锁定' : ''}
                </button>
              ))}
            </fieldset>
            <section>
              <h3>
                编辑第 {slides.length ? index + 1 : 0} / {slides.length} 页 ·{' '}
                {versions.find((v) => v.id === (current?.version || 'base'))?.label}
              </h3>
              <div>
                <button disabled={!undo.current.length} onClick={() => restorePage(true)}>
                  撤销
                </button>
                <button disabled={!redo.current.length} onClick={() => restorePage(false)}>
                  重做
                </button>
              </div>
              {current ? (
                <>
                  {current.image && (
                    <fieldset disabled={current.locked}>
                      <legend>图片与标注</legend>
                      {current.image.kind === 'tree' && (
                        <label>
                          边距
                          <input
                            type="range"
                            min={20}
                            max={300}
                            step={10}
                            value={current.image.padding ?? 80}
                            onChange={(e) => amend({ image: { ...current.image!, padding: Number(e.target.value) } })}
                          />
                        </label>
                      )}
                      <label>
                        <input
                          type="checkbox"
                          checked={!current.image.hideMarks}
                          onChange={(e) => amend({ image: { ...current.image!, hideMarks: !e.target.checked } })}
                        />
                        显示标注
                      </label>
                      {current.image.marks?.map((mark, i) => (
                        <div key={i}>
                          <span>
                            {i + 1} · {mark.anchor} {picture && !anchors.includes(mark.anchor) ? '超出画面' : ''}
                          </span>
                          <input
                            aria-label={'标注 ' + (i + 1)}
                            maxLength={80}
                            value={mark.label}
                            onChange={(e) =>
                              amend({
                                image: {
                                  ...current.image!,
                                  marks: current.image!.marks!.map((m, j) =>
                                    i === j ? { ...m, label: e.target.value } : m,
                                  ),
                                },
                              })
                            }
                          />
                          <button
                            onClick={() =>
                              amend({
                                image: { ...current.image!, marks: current.image!.marks!.filter((_, j) => i !== j) },
                              })
                            }
                          >
                            移除标注
                          </button>
                        </div>
                      ))}
                      <select
                        aria-label="添加标注"
                        value=""
                        disabled={!anchors.length || (current.image.marks?.length ?? 0) >= 12}
                        onChange={(e) =>
                          amend({
                            image: {
                              ...current.image!,
                              hideMarks: false,
                              marks: [
                                ...(current.image!.marks ?? []),
                                {
                                  anchor: e.target.value,
                                  label:
                                    current.image!.kind === 'tree'
                                      ? tree?.nodes[e.target.value]?.name || e.target.value
                                      : e.target.value,
                                },
                              ],
                            },
                          })
                        }
                      >
                        <option value="" disabled>
                          选择对象添加标注
                        </option>
                        {anchors.map((a) => (
                          <option key={a} value={a}>
                            {current.image?.kind === 'tree' ? (tree?.nodes[a]?.name || '节点') + ' · ' : ''}
                            {a}
                          </option>
                        ))}
                      </select>
                    </fieldset>
                  )}
                  <input
                    disabled={current.locked}
                    value={current.title}
                    onChange={(e) => amend({ title: e.target.value })}
                  />
                  {picture && (
                    <>
                      <button
                        onClick={async () => {
                          try {
                            const blob = await (await fetch(picture)).blob()
                            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
                            report('已复制当前图片')
                          } catch {
                            report('无法写入剪贴板，请点击图片保存')
                          }
                        }}
                      >
                        复制图片
                      </button>
                      <a download="SuperPoE2.png" href={picture}>
                        <img alt="点击保存图片" src={picture} />
                      </a>
                    </>
                  )}
                  <textarea
                    disabled={current.locked}
                    value={current.body}
                    rows={5}
                    placeholder="讲解正文"
                    onChange={(e) => amend({ body: e.target.value })}
                  />
                  <textarea
                    disabled={current.locked}
                    value={current.notes}
                    rows={2}
                    placeholder="演讲备注"
                    onChange={(e) => amend({ notes: e.target.value })}
                  />
                  <div>
                    <button disabled={current.locked || !index || slides[index - 1].locked} onClick={() => move(-1)}>
                      上移
                    </button>
                    <button
                      disabled={current.locked || index === slides.length - 1 || slides[index + 1].locked}
                      onClick={() => move(1)}
                    >
                      下移
                    </button>
                    <button
                      onClick={() => {
                        setSlides([...slides, { ...current, id: crypto.randomUUID(), locked: false }])
                        setIndex(slides.length)
                      }}
                    >
                      复制本页
                    </button>
                    <button onClick={() => amend({ locked: !current.locked })}>
                      {current.locked ? '解锁' : '锁定本页'}
                    </button>
                    <button
                      disabled={current.locked}
                      onClick={() => {
                        setSlides(slides.filter((s) => s !== current))
                        setIndex(Math.max(0, index - 1))
                      }}
                    >
                      删除本页
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(async (signal) => {
                          const article = document.createElement('article')
                          for (const page of slides) {
                            signal.throwIfAborted()
                            const h = document.createElement('h2'),
                              p = document.createElement('p')
                            h.textContent = page.title
                            p.textContent = page.body
                            article.append(h, p)
                            if (page.image) {
                              const img = document.createElement('img')
                              img.src = (await renderPicture(resolve(page.version || 'base'), page.image, tree)).url
                              article.append(img)
                            }
                          }
                          signal.throwIfAborted()
                          const a = document.createElement('a')
                          a.href = URL.createObjectURL(
                            new Blob(
                              [
                                '<!doctype html><meta charset="utf-8"><title>构筑讲解</title><style>body{max-width:980px;margin:auto;padding:40px;color:#eee;background:#101113;font:18px/1.8 sans-serif}h2{color:#e7c692}p{white-space:pre-wrap}img{max-width:100%}</style>',
                                article.outerHTML,
                              ],
                              { type: 'text/html' },
                            ),
                          )
                          a.download = 'SuperPoE2-guide.html'
                          a.click()
                          setTimeout(() => URL.revokeObjectURL(a.href), 30000)
                          report('已导出离线图文攻略')
                        })
                      }
                    >
                      导出攻略
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(async (signal) => {
                          const { guideImage } = await import('./guideImage')
                          const png = await guideImage(slides, resolve, tree, signal)
                          signal.throwIfAborted()
                          const a = document.createElement('a')
                          a.href = URL.createObjectURL(png)
                          a.download = 'SuperPoE2-guide.png'
                          a.click()
                          setTimeout(() => URL.revokeObjectURL(a.href), 30000)
                          report('已导出讲解长图')
                        })
                      }
                    >
                      导出长图
                    </button>
                    <button
                      className="desk-primary"
                      disabled={busy}
                      onClick={() =>
                        void run(async (signal) => {
                          const deck = await makeDeck(slides, resolve, tree)
                          signal.throwIfAborted()
                          await deck.writeFile({ fileName: 'SuperPoE2-Build.pptx', compression: true })
                          report('已生成 PPTX')
                        })
                      }
                    >
                      <Download />
                      导出 PPTX
                    </button>
                  </div>
                </>
              ) : (
                <p>选择构筑方案，生成讲解或添加一张局部截图。素材只在本机渲染。</p>
              )}
            </section>
          </>
        )}
      </div>
      <footer role="status">
        {message}
        {busy && <button onClick={() => controller.current?.abort()}>取消任务</button>}
      </footer>
    </dialog>
  )
}
