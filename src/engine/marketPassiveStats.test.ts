import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  findMarketPassiveStatDescription,
  normalizeMarketPassiveNameKey,
  type PoE2PassiveModifiersCatalog,
} from './marketPassiveStats'

describe('market passive stat descriptions', () => {
  const catalog: PoE2PassiveModifiersCatalog = {
    schemaVersion: 1,
    entries: [
      {
        id: '20686',
        name: { en: 'Paragon', 'zh-CN': '典范', 'zh-TW': '模範' },
        stats: {
          en: ['+5% to Quality of all Skills', '+5 to all Attributes'],
          'zh-CN': ['所有技能品质 +5%', '+5 全属性'],
          'zh-TW': ['所有技能品質 +5%', '+5 全能力'],
        },
      },
      {
        id: '47759',
        name: { en: 'Whispers of Doom', 'zh-CN': '灭世之语', 'zh-TW': '滅世之語' },
        stats: {
          en: ['You can apply an additional Curse\nDouble Activation Delay of Curses'],
          'zh-CN': ['你能施加一个额外诅咒\n诅咒的激活延迟翻倍'],
          'zh-TW': ['你可以造成 1 個額外詛咒'],
        },
      },
      {
        id: '33420',
        name: { en: 'Trarthan Ingenuity' },
        aliases: ['Trarthan Rebellion Technique'],
        stats: { en: ['You can use Grenade Skills with any Main Hand Martial Weapon'] },
      },
    ],
  }

  it('resolves localized Allocates labels in every supported trade language', () => {
    expect(findMarketPassiveStatDescription(catalog, 'zh-CN', ['配置 典范']))
      .toBe('所有技能品质 +5%\n+5 全属性')
    expect(findMarketPassiveStatDescription(catalog, 'en', ['Allocates Paragon']))
      .toContain('Quality of all Skills')
    expect(findMarketPassiveStatDescription(catalog, 'zh-TW', ['Allocates 模範']))
      .toContain('所有技能品質')
    expect(findMarketPassiveStatDescription(catalog, 'ko-KR', ['Allocates Paragon']))
      .toContain('Quality of all Skills')
  })

  it('resolves From Nothing radius phrases and tree aliases with wrapped markup', () => {
    expect(findMarketPassiveStatDescription(catalog, 'zh-CN', [
      'Passives in Radius of [passive_keystone_whispers_of_doom|Whispers of Doom] can be Allocated\nwithout being connected to your tree',
    ])).toContain('额外诅咒')
    expect(findMarketPassiveStatDescription(catalog, 'zh-CN', [
      '灭世之语范围内的天赋可以在\n未连结至天赋树的情况下配置',
    ])).toContain('额外诅咒')
    expect(findMarketPassiveStatDescription(catalog, 'en', [
      'Allocates Trarthan Rebellion Technique',
    ])).toContain('Grenade Skills')
  })

  it('does not map unrelated or parameterized stat names', () => {
    expect(findMarketPassiveStatDescription(catalog, 'en', ['Allocates 1 Sinister Jewel sockets'])).toBeUndefined()
    expect(findMarketPassiveStatDescription(catalog, 'en', ['Allocates a random Notable'])).toBeUndefined()
    expect(normalizeMarketPassiveNameKey("  Giant’s   Blood ")).toBe(normalizeMarketPassiveNameKey("giant's blood"))
  })

  it('reads the generated PoB passive catalog with notables and keystones', () => {
    const bundled = JSON.parse(readFileSync('public/data/poe2-passive-modifiers.json', 'utf8')) as PoE2PassiveModifiersCatalog
    expect(bundled.entries?.length).toBeGreaterThan(1_300)
    expect(findMarketPassiveStatDescription(bundled, 'zh-CN', ['配置 典范'])).toContain('所有技能品质 +5%')
    expect(findMarketPassiveStatDescription(bundled, 'zh-CN', ['Passives in Radius of Conduit can be Allocated']))
      .toContain('改为由在场的友军获得该能量球')
    expect(findMarketPassiveStatDescription(bundled, 'en', ['Allocates Trarthan Rebellion Technique']))
      .toContain('Grenade Skills')
  })
})
