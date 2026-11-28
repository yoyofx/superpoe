import { describe, expect, it } from 'vitest'
import { localizePoe2Category, localizePoe2ItemName } from './poe2CurrencyLocalization'

describe('poe2 currency localization', () => {
  it('localizes core currencies for every supported language', () => {
    expect(localizePoe2ItemName('Divine Orb', 'zh-rCN')).toBe('神圣石')
    expect(localizePoe2ItemName('Divine Orb', 'zh-rTW')).toBe('神聖石')
    expect(localizePoe2ItemName('Divine Orb', 'ko-KR')).toBe('신성한 오브')
    expect(localizePoe2ItemName('Exalted Orb', 'zh-rCN')).toBe('崇高石')
    expect(localizePoe2ItemName('Chaos Orb', 'zh-rCN')).toBe('混沌石')
  })

  it('returns English untouched for the English UI', () => {
    expect(localizePoe2ItemName('Divine Orb', 'en')).toBeUndefined()
  })

  it('localizes PoE2 specific currencies', () => {
    expect(localizePoe2ItemName('Omen of Whittling', 'zh-rCN')).toBe('消减预兆')
    expect(localizePoe2ItemName('Soul Core of Azcapa', 'zh-rTW')).toBe('艾斯卡巴靈魂核心')
    expect(localizePoe2ItemName('Greater Chaos Orb', 'ko-KR')).toBe('상위 카오스 오브')
  })

  it('ignores case, surrounding whitespace and level suffixes', () => {
    expect(localizePoe2ItemName('  divine ORB ', 'zh-rCN')).toBe('神圣石')
    expect(localizePoe2ItemName('Uncut Skill Gem (Level 18)', 'zh-rCN')).toBeTruthy()
  })

  it('returns undefined for unknown names', () => {
    expect(localizePoe2ItemName('Totally Unknown Currency', 'zh-rCN')).toBeUndefined()
  })

  it('localizes categories', () => {
    expect(localizePoe2Category('currency', 'en')).toBe('Currency')
    expect(localizePoe2Category('currency', 'zh-rCN')).toBe('通货')
    expect(localizePoe2Category('runes', 'zh-rCN')).toBe('符文')
    expect(localizePoe2Category('Runes', 'ko-KR')).toBe('룬')
    expect(localizePoe2Category('does-not-exist', 'zh-rCN')).toBeUndefined()
  })
})
