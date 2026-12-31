import { useState } from 'react'
import type { AgentBuildSnapshot } from '@/types/agent'
import { trialClient } from './trialClient'
import { createLab, type Mode, type PlanMetrics } from './core/lab'

const scenes: [string, Mode, string?][] = [
  ['当前配置', 'COMBAT'],
  ['无增益', 'UNBUFFED'],
  ['普通敌人', 'COMBAT', 'None'],
  ['普通首领', 'COMBAT', 'Boss'],
  ['巅峰首领', 'COMBAT', 'Pinnacle'],
  ['终极首领', 'COMBAT', 'Uber'],
]
type Row = { title: string; data?: PlanMetrics }
const number = (n: number | null | undefined) =>
  n == null ? '—' : n.toLocaleString('zh-CN', { maximumFractionDigits: 1 })
export function ScenarioCompare({
  build,
  xml,
  group,
  run,
  busy,
}: {
  build: AgentBuildSnapshot
  xml: string
  group: string
  run: (job: (s: AbortSignal) => Promise<void>) => Promise<void>
  busy: boolean
}) {
  const [rows, show] = useState<Row[]>([])
  async function compare(signal: AbortSignal) {
    const api = window.pob2Desktop
    if (!api) throw new Error('场景比较需要桌面版 PoB')
    show([])
    for (const [title, mode, enemyIsBoss] of scenes) {
      signal.throwIfAborted()
      const input = enemyIsBoss ? { ...build, configOverrides: { ...build.configOverrides, enemyIsBoss } } : build
      const calculate = createLab(input, trialClient(api,signal), signal)
      const data = await calculate(xml, group, mode).catch(() => undefined)
      signal.throwIfAborted()
      show((prev) => [...prev, { title, data }])
    }
  }
  return (
    <details>
      <summary>场景比较 · 战斗、无增益与首领</summary>
      <p>
        同一分支、武器组 {build.weaponSet}，当前敌人设定 {String(build.configOverrides.enemyIsBoss ?? '沿用构筑')}
        。无增益只改变计算模式。其余场景仅在战斗模式下临时替换敌人类型。
      </p>
      <button disabled={busy} onClick={() => void run(compare)}>
        {rows.length ? '重新比较' : '比较 6 个场景'}
      </button>
      {rows.length > 0 && (
        <>
          <table>
            <thead>
              <tr>
                <th>场景</th>
                <th>单技能 DPS</th>
                <th>Full DPS</th>
                <th>EHP</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ title, data }) => (
                <tr key={title}>
                  <th>
                    {title}
                    {!data && ' · 失败'}
                  </th>
                  {['SkillDPS', 'FullDPS', 'TotalEHP'].map((k) => {
                    const a = rows[0].data?.[k],
                      b = data?.[k]
                    return (
                      <td key={k}>
                        {number(b)}
                        {a != null && b != null && title !== rows[0].title && (
                          <small style={{ display: 'block' }}>
                            {b > a ? '+' : ''}
                            {number(b - a)}
                          </small>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p>已处理 {rows.length} / 6。差值相对当前配置。横线表示缺少可比数据。</p>
        </>
      )}
    </details>
  )
}
