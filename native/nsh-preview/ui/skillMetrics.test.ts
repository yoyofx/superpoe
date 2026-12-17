import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { CalcResult, SkillLevelReference } from '@/types/calc'
import { rankSkillDps, skillLevelSeries } from './skillMetrics.ts'

test('ranks positive PoB skill DPS including count and excludes synthetic totals', () => {
  const result = { AllSkillDPS: [
    { name: 'Spark', dps: 100, count: 1, groupId: '1', activeSkillIndex: 1 },
    { name: 'Firestorm', dps: 80, count: 2, groupId: '2', activeSkillIndex: 2 },
    { name: 'Best skill DPS', dps: 10000, count: 1 },
    { name: 'Other', dps: 0, count: 1 },
  ] } as CalcResult
  assert.deepEqual(rankSkillDps(result).map(entry => [entry.name, entry.totalDps, entry.activeSkillIndex]), [
    ['Firestorm', 160, 2], ['Spark', 100, 1],
  ])
  assert.deepEqual(rankSkillDps(null), [])
  assert.deepEqual(rankSkillDps({ AllSkillDPS: [], SkillDPS: [{ name: 'Old', dps: 1, count: 1 }] } as CalcResult), [])
})

test('plots per-level mean base damage from the selected stat set with missing points left missing', () => {
  const levels = [
    { level: 1, costs: [], statSets: [{ index: 1, label: 'A', damageRanges: [{ type: 'fire', min: 2, max: 6 }], lines: [] }] },
    { level: 2, costs: [], statSets: [{ index: 1, label: 'A', damageRanges: [], lines: [] }] },
    { level: 3, costs: [], statSets: [{ index: 1, label: 'A', damageRanges: [{ type: 'fire', min: 4, max: 8 }], lines: [] }] },
  ] as SkillLevelReference[]
  assert.deepEqual(skillLevelSeries(levels, 1), [{ key: 'fire', values: [4, undefined, 6] }])
  assert.deepEqual(skillLevelSeries(levels, 2), [])
})

test('falls back to base multipliers then resource costs without fabricating values', () => {
  const multipliers = [
    { level: 1, costs: [{ resource: 'Mana', value: 8 }], statSets: [], baseMultiplier: 0.5 },
    { level: 2, costs: [{ resource: 'Mana', value: 9 }], statSets: [], baseMultiplier: 0.7 },
  ] as SkillLevelReference[]
  assert.deepEqual(skillLevelSeries(multipliers, 1), [{ key: 'baseMultiplier', values: [50, 70] }])
  const costs = multipliers.map(({ baseMultiplier, ...entry }) => entry)
  assert.deepEqual(skillLevelSeries(costs, 1), [{ key: 'Mana', values: [8, 9] }])
  assert.deepEqual(skillLevelSeries([], 1), [])
})
