import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  buildMarketNamedStatDescriptions,
  findMarketNamedStatDescription,
  normalizeMarketNamedStatKey,
  type Poe2dbNamedModifiersCatalog,
} from './marketNamedStats'
import { marketNamedStatDescriptionsForLanguage, marketNamedStatLocale } from './marketNamedStatsClient'

describe('market named stat descriptions', () => {
  const catalog: Poe2dbNamedModifiersCatalog = {
    schemaVersion: 1,
    entries: {
      'Lesser Menace Affinity': {
        family: 'affinity',
        source: 'Lesser Menace Affinity',
        names: { en: 'Lesser Menace Affinity', 'zh-CN': 'Lesser Menace Affinity' },
        descriptions: {
          en: 'Tag: Critical\n1: 10% increased Critical Damage Bonus',
          'zh-CN': 'Tag: 暴击\n1: 暴击伤害加成提高 10%',
        },
      },
      'Legacy of Quicksilver': {
        family: 'mages-legacy',
        source: 'Legacy of Quicksilver',
        names: { en: 'Legacy of Quicksilver', 'zh-CN': '水银遗产' },
        descriptions: {
          en: 'Legacy of Quicksilver is a Mage\'s Legacy which grants 30% increased Movement Speed.',
          'zh-CN': '水银遗产是一种法师的遗产，提供 30%移动速度提高。',
        },
      },
    },
  }

  it('normalizes whitespace, punctuation and grant verbs shared by official stat labels', () => {
    expect(normalizeMarketNamedStatKey('  Grants   Lesser Menace Affinity ')).toBe('grantslessermenaceaffinity')
    const named = buildMarketNamedStatDescriptions(catalog, 'zh-CN')
    expect(findMarketNamedStatDescription(named, ['获得 Lesser Menace Affinity'])).toBe('Tag: 暴击\n1: 暴击伤害加成提高 10%')
    expect(findMarketNamedStatDescription(named, ['Grants Lesser Menace Affinity'])).toBe('Tag: 暴击\n1: 暴击伤害加成提高 10%')
    expect(findMarketNamedStatDescription(named, ['Legacy of Quicksilver'])).toBe('水银遗产是一种法师的遗产，提供 30%移动速度提高。')
    expect(findMarketNamedStatDescription(named, ['水银 继承'])).toBe('水银遗产是一种法师的遗产，提供 30%移动速度提高。')
  })

  it('falls back to English descriptions for locales missing from the generated catalog', () => {
    const named = buildMarketNamedStatDescriptions(catalog, 'ko-KR')
    expect(findMarketNamedStatDescription(named, ['Legacy of Quicksilver'])).toContain('Movement Speed')
    expect(findMarketNamedStatDescription(named, ['unknown modifier'])).toBeUndefined()
  })

  it('reads the bundled PoE2DB named modifier catalog with Affinity and Mage legacy content', () => {
    const bundled = JSON.parse(readFileSync('public/data/poe2db-named-modifiers.json', 'utf8')) as Poe2dbNamedModifiersCatalog
    const entries = Object.values(bundled.entries || {})
    expect(entries.filter((entry) => entry.family === 'affinity')).toHaveLength(97)
    expect(entries.filter((entry) => entry.family === 'mages-legacy')).toHaveLength(14)
    expect(bundled.entries?.['Lesser Menace Affinity']?.descriptions?.['zh-CN']).toContain('暴击伤害加成提高')
    expect(bundled.entries?.['Legacy of Quicksilver']?.descriptions?.['zh-CN']).toContain('移动速度提高')
    expect(bundled.entries?.['Greater Assault Affinity']?.descriptions?.['zh-CN']).toBeUndefined()
    expect(bundled.entries?.['Greater Assault Affinity']?.descriptions?.en).toContain('Attack Speed')
    const chinese = marketNamedStatDescriptionsForLanguage(bundled, 'zh-rCN')
    expect(findMarketNamedStatDescription(chinese, ['Grants Lesser Arcana Affinity'])).toContain('施法速度提高 2%')
    expect(findMarketNamedStatDescription(chinese, ['Legacy of Granite'])).toContain('2000 护甲提高')
    expect(marketNamedStatLocale('zh-rCN')).toBe('zh-CN')
    expect(marketNamedStatLocale('ko-KR')).toBe('ko-KR')
  })
})
