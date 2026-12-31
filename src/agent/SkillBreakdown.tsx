import { breakdown } from './resultModels'
import { useState, useEffect, type ReactNode } from 'react'
import { ArrowDownLeft, Gem } from 'lucide-react'
import {
  getLocalizedSkillName,
  loadSkillCatalog,
  resolveSkillCatalogName,
  type SkillCatalog,
} from '@/engine/skillCatalog'
import { useResultText } from './resultText'

export function SkillName({ name }: { name: string }) {
  const [catalog, set] = useState<SkillCatalog | null>(null)
  const { lang } = useResultText()
  useEffect(() => {
    let live = true
    void loadSkillCatalog()
      .then((c) => {
        if (live) set(c)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])
  const entry = resolveSkillCatalogName(name, catalog)
  return (
    <span className="rp-gem" title={name}>
      {entry?.icon ? <img src={entry.icon} alt="" /> : <Gem size={16} />}
      {getLocalizedSkillName({ name }, entry, lang)}
    </span>
  )
}
export function SkillBreakdown({
  text,
  children,
  compact,
  quote,
}: {
  text: string
  children?: ReactNode
  compact?: boolean
  quote?: (s: string) => void
}) {
  const { l, fmt, label } = useResultText()
  const data = breakdown(text)
  if (!data) return <>{children}</>
  const { boss, rows, skill, group } = data
  if (compact)
    return (
      <section className="ev-card">
        <h4>
          <SkillName name={skill} /> · {fmt(rows[0].dps)} DPS
        </h4>
        <small>
          {group} · {label(boss ? 'EFFECTIVE' : 'COMBAT')}
        </small>
        <p>
          {boss
            ? l('Boss DPS', '首领 DPS', '首領 DPS', '보스 DPS') + ' ' + fmt(rows[1].dps)
            : l('Net mana/s', '当前每秒魔力净值', '目前每秒魔力淨值', '초당 마나 순 변화') +
              ' ' +
              fmt(rows[0].net)}
        </p>
      </section>
    )
  return (
    <section className="ev-card rp-skill">
      <h4>
        <SkillName name={skill} /> · {label(boss ? 'EFFECTIVE' : 'COMBAT')}
      </h4>
      <small>{group}</small>
      <div className="rp-grid">
        <table>
          <thead>
            <tr>
              <th>
                {boss
                  ? l('Enemy', '敌人', '敵人', '적')
                  : l('Removed support', '移除辅助', '移除輔助', '제거한 보조')}
              </th>
              <th>
                DPS
                <br />Δ %
              </th>
              <th>
                {l('Cost/s', '耗蓝/秒', '消耗/秒', '소모/초')}
                <br />
                {l('Regen/s', '回复/秒', '回復/秒', '재생/초')}
              </th>
              <th>{l('Net/s', '净值/秒', '淨值/秒', '순 변화/초')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const name = boss ? (
                i ? (
                  l('Boss', '普通首领', '普通首領', '일반 보스')
                ) : (
                  l('Normal', '非首领', '非首領', '일반 적')
                )
              ) : i ? (
                <SkillName name={r.name} />
              ) : (
                l('Current', '当前连法', '目前串法', '현재 연결')
              )
              return (
                <tr key={i}>
                  <th>
                    {quote ? (
                      <button
                        title={l('Quote', '引用', '引用', '인용')}
                        onClick={() => quote(skill + ' · ' + group + ' · ' + text.split('\n')[i + 1])}
                      >
                        {name}
                        <ArrowDownLeft size={13} />
                      </button>
                    ) : (
                      name
                    )}
                  </th>
                  <td>
                    {fmt(r.dps)}
                    <br />
                    <small data-trend={Math.sign(r.delta)}>{fmt(r.delta)}%</small>
                  </td>
                  <td>
                    {fmt(r.cost)}
                    <br />
                    <small>{fmt(r.regen)}</small>
                  </td>
                  <td data-trend={Math.sign(r.net ?? 0)}>{fmt(r.net)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <small>
        {l(
          'One skill only. Negative net mana means a deficit.',
          '仅估算该技能持续使用的消耗。净值为负表示回蓝不足。',
          '僅估算該技能持續使用的消耗。淨值為負表示回魔不足。',
          '단일 스킬 사용 추정치입니다. 순 변화가 음수이면 마나가 부족합니다.',
        )}
      </small>
      <details>
        <summary>{l('Original calculation', '查看计算原文', '查看計算原文', '계산 원문')}</summary>
        {children ?? <p style={{ whiteSpace: 'pre-wrap' }}>{text}</p>}
      </details>
    </section>
  )
}
