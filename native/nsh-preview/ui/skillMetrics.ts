import type { CalcResult, SkillDpsEntry, SkillLevelReference } from '@/types/calc'

export interface RankedSkill extends SkillDpsEntry {
  totalDps: number
}

export function rankSkillDps(result: CalcResult | null): RankedSkill[] {
  const candidate = result?.AllSkillDPS ?? result?.SkillDPS
  const entries = Array.isArray(candidate) ? candidate : []
  return entries.flatMap(entry => {
    const totalDps = entry.dps * (entry.count || 1)
    if (/^(?:Best .+ DPS|Full (?:Impale|Decay|DoT|Culling) DPS)$/i.test(entry.name.trim())
      || !Number.isFinite(totalDps) || totalDps <= 0) return []
    return [{ ...entry, totalDps }]
  }).sort((left, right) => right.totalDps - left.totalDps)
}

export interface LevelSeries {
  key: string
  values: Array<number | undefined>
}

export function skillLevelSeries(levels: SkillLevelReference[], statSetIndex: number): LevelSeries[] {
  const types = ['physical', 'lightning', 'cold', 'fire', 'chaos'] as const
  const damage = types.map(type => ({
    key: type,
    values: levels.map(entry => {
      const range = entry.statSets.find(set => set.index === statSetIndex)?.damageRanges.find(item => item.type === type)
      return range && Number.isFinite(range.min) && Number.isFinite(range.max) ? (range.min + range.max) / 2 : undefined
    }),
  })).filter(series => series.values.some(value => value != null))
  if (damage.length) return damage

  const multipliers = levels.map(entry => {
    const value = entry.statSets.find(set => set.index === statSetIndex)?.baseMultiplier ?? entry.baseMultiplier
    return value != null && Number.isFinite(value) ? value * 100 : undefined
  })
  if (multipliers.some(value => value != null)) return [{ key: 'baseMultiplier', values: multipliers }]

  const resources = [...new Set(levels.flatMap(entry => entry.costs.map(cost => cost.resource)))]
  return resources.map(resource => ({
    key: resource,
    values: levels.map(entry => {
      const value = entry.costs.find(cost => cost.resource === resource)?.value
      return value != null && Number.isFinite(value) ? value : undefined
    }),
  })).filter(series => series.values.some(value => value != null))
}
