import { describe, expect, it } from 'vitest'
import { candidateSummary, type ReadyComparison } from '../../native/nsh-preview/ui/candidateComparison'
import type { EquipmentDiffStat } from '../equipmentDifference/types'
import { isDpsStat, summaryStatsForGroup } from '../equipmentDifference/display'

const ready: ReadyComparison = { state: 'ready', score: 1.23456, metrics: [], fullDps: null, weaponDps: null, changedStats: [] }
const stat = (key: string, delta: number, percent?: number, actor = 'player') => ({ key, delta, percent, actor } as EquipmentDiffStat)

describe('verified candidate summaries', () => {
  it('prefers each available PoB damage metric to lower-priority changes and sort fallbacks', () => {
    const keys = ['FullDPS', 'CombinedDPS', 'TotalDPS', 'WithDotDPS', 'TotalDotDPS']
    const sort = { empty: false, similar: true, baseFullDps: 1, fullDps: 4, baseTotalEhp: 5, totalEhp: 8 }
    const group = { operation: 'equip' as const, slotName: 'Boots', slotLabel: 'Boots', sort }
    for (const [index, key] of keys.entries()) {
      const changedStats = keys.slice(index).map((name, i) => stat(name, 40 + i)).reverse()
      expect(changedStats.every(isDpsStat)).toBe(true)
      expect(summaryStatsForGroup({ ...group, changedStats }).map(s => s.key)).toEqual([key, 'TotalEHP'])
      expect(candidateSummary({ ...ready, changedStats }, 'en').damage).toBe('+40')
    }
    expect(summaryStatsForGroup({ ...group, changedStats: [stat('Life', 2)] }).map(s => s.delta)).toEqual([3, 3])
    expect(isDpsStat(stat('Life', 2))).toBe(false)
  })
  it('keeps PoB score independent from the displayed changes and prefers the player', () => {
    const summary = candidateSummary({ ...ready, weaponDps: 512.34, changedStats: [
      stat('FullDPS', -300, -15, 'minion'), stat('CombinedDPS', 900, 35),
      stat('FullDPS', 125, 12.5), stat('TotalEHP', -20, -1.5),
    ] }, 'en')
    expect(summary).toEqual({ score: '1.235', weapon: '512.3', combined: false, damage: '+125 (+12.5%)', ehp: '-20 (-1.5%)' })
  })
  it('falls back to combined damage, without inventing a percentage for an undefined baseline', () => {
    expect(candidateSummary({ ...ready, changedStats: [stat('CombinedDPS', 45)] }, 'en'))
      .toMatchObject({ combined: true, weapon: '--', damage: '+45', ehp: '0 (0%)' })
    expect(candidateSummary({ ...ready, fullDps: 0 }, 'en').combined).toBe(false)
  })
})
