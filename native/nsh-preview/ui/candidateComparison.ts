import type { EquipmentDiffStat } from '@/equipmentDifference/types'
import { DPS_STAT_KEYS } from '@/equipmentDifference/display'
import type { Language } from '@/i18n/translationLoader'
import { formatUiNumber } from '@/i18n/uiLocale'

export interface ReadyComparison {
  state: 'ready'
  score: number
  metrics: Array<{ key: string; before: number; after: number; delta: number }>
  changedStats: EquipmentDiffStat[]
  weaponDps: number | null
  fullDps: number | null
}

export type Comparison = ReadyComparison | { state: 'unrepresentable' | 'failed' }

// The user's ranking weights do not determine which stats appear on the card.
export function candidateSummary(result: ReadyComparison, language: Language) {
  const stat = (key: string) => result.changedStats.find(row => row.key === key && row.actor === 'player')
    ?? result.changedStats.find(row => row.key === key)
  const damage = DPS_STAT_KEYS.map(stat).find(Boolean)
  const signed = (value: number, digits: number) => (value > 0 ? '+' : '')
    + formatUiNumber(value, language, { maximumFractionDigits: digits })
  function change(row?: EquipmentDiffStat) {
    const delta = row?.delta ?? 0
    const percent = row?.percent ?? (delta === 0 ? 0 : undefined)
    return signed(delta, Math.abs(delta) >= 1000 ? 0 : 1)
      + (percent == null ? '' : ` (${signed(percent, 1)}%)`)
  }
  return {
    score: result.score.toFixed(3),
    weapon: result.weaponDps == null ? '--' : formatUiNumber(result.weaponDps, language, { maximumFractionDigits: 1 }),
    combined: (!damage || damage.key === 'CombinedDPS') && !Number.isFinite(result.fullDps),
    damage: change(damage),
    ehp: change(stat('TotalEHP')),
  }
}
