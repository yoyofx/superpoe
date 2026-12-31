import { useEffect, useState } from 'react'
import type { AgentBuildSnapshot } from '@/types/agent'
import type { TrialStep } from '@/types/agentProject'
import type { TreeData } from '@/types/tree'
import { createLab, compareMetrics } from './core/lab'
import { applyTrialSteps } from './core/trialSteps'
import type { SpendLimit } from './core/optimizer'
import { trialClient } from './trialClient'

function describe(step: TrialStep) {
  switch (step.kind) {
    case 'tree':
      return [
        step.level ? 'Lv.' + step.level : '天赋',
        step.allocation ? '武器组 ' + step.allocation : '普通点',
        '+' + step.targets.length + ' / -' + step.refunds.length,
      ].join(' · ')
    case 'offer':
      return '试穿 · '+step.name+'（历史报价）'
    case 'item':
      return '换装 · ' + step.slot
    case 'gem':
      return step.groupId + ' #' + step.index + (step.enabled ? ' 启用' : ' 禁用')
    case 'mode':
      return '计算 · ' + step.mode
  }
}
type Trial = ReturnType<typeof applyTrialSteps>
export function PlanPicker({
  steps,
  build,
  tree,
  group,
  limit,
  accept,
  labels,
}: {
  steps: TrialStep[]
  build: AgentBuildSnapshot
  tree?: TreeData
  group: string
  limit: SpendLimit
  accept: (trial: Trial) => void
  labels: Record<string, string>
}) {
  const [selection, setSelection] = useState(() => steps.map(() => true))
  const [result, show] = useState<{ trial?: Trial; message: string; lines?: string[] }>({ message: '等待复算' })
  const [paused, pause] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    const selected = steps.filter((_, i) => selection[i])
    if (paused || !selected.length) {
      show({ message: paused ? '已停止' : '请勾选改动' })
      return
    }
    show({ message: '正在复算组合…' })
    async function check() {
      const api = window.pob2Desktop
      if (!api) throw Error('需要桌面计算引擎')
      const items = selected.filter((s) => s.kind === 'item')
      const entries = items.length ? await window.pob2Market?.listLibrary({}) : []
      signal.throwIfAborted()
      const byId = new Map(entries?.map((e) => [e.id, e]))
      const trial = applyTrialSteps(build, selected, tree, byId)
      const evaluate = createLab(build, trialClient(api, signal), signal)
      const before = await evaluate(build.xml, group, trial.mode)
      const after = await evaluate(trial.xml, group, trial.mode)
      signal.throwIfAborted()
      let total = 0,
        unknown = false
      for (const item of items) {
        const prices =
          byId.get(item.id)?.sources.flatMap((s) => {
            if (
              s.kind !== 'market-favorite' ||
              s.state !== 'available' ||
              !s.listingId ||
              s.leagueId !== limit.league ||
              s.realm !== limit.realm ||
              s.price?.currency !== limit.currency
            )
              return []
            const age = Date.now() - Date.parse(s.updatedAt)
            return age >= 0 && age < 300000 && Number.isFinite(s.price.amount) && s.price.amount > 0
              ? [s.price.amount]
              : []
          }) ?? []
        if (prices.length !== 1) unknown = true
        else total += prices[0]
      }
      const lines = compareMetrics(before, after)
        .filter((d) => d.delta !== null && d.delta !== 0)
        .map(
          (d) =>
            (labels[d.key] || d.key) +
            ' ' +
            d.delta!.toLocaleString('zh-CN', { signDisplay: 'always', maximumFractionDigits: 2 }) +
            (d.unit === 'percentage-points' ? ' 个百分点' : ''),
        )
      const cost = selected.some(s=>s.kind==='offer')?' · 历史报价，购买前请刷新':!items.length
        ? ''
        : unknown
          ? ' · 价格待核实'
          : ' · 报价快照 ' + total + ' ' + limit.currency + (total > limit.max ? ' · 超预算，仅作草稿' : '')
      show({ trial, message: trial.mode + ' · 已复算 ' + selected.length + ' 项' + cost, lines })
    }
    const timer = setTimeout(
      () =>
        void check().catch((e) => {
          if (!signal.aborted) show({ message: e instanceof Error ? e.message : '组合复算失败' })
        }),
      200,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [selection, steps, build, tree, group, limit, paused])
  return (
    <fieldset>
      <legend>组合试算</legend>
      {steps.map((s, i) => (
        <label key={i}>
          <input
            type="checkbox"
            checked={selection[i]}
            onChange={() => {
              show({ message: '等待复算' })
              pause(false)
              setSelection(selection.map((v, j) => (i === j ? !v : v)))
            }}
          />
          {describe(s)}
        </label>
      ))}
      <small role="status">{result.message}</small>
      {result.lines?.map((line) => <small key={line}>{line}</small>)}
      <button onClick={() => pause(!paused)}>{paused ? '重新试算' : '停止试算'}</button>
      <button disabled={!result.trial || paused} onClick={() => result.trial && accept(result.trial)}>
        作为独立副本
      </button>
    </fieldset>
  )
}
