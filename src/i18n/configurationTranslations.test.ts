import { describe, expect, it } from 'vitest'
import {
  cleanConfigurationTranslation,
  localizeCalculationConfigOption,
} from '@/i18n/configurationTranslations'
import type { CalculationConfigOption } from '@/types/calc'

const comboOption: CalculationConfigOption = {
  key: 'multiplierCombo',
  section: 'When In Combat',
  type: 'count',
  label: 'Combo:',
  visible: true,
  valid: true,
}

describe('configuration translations', () => {
  it('uses stable option-key overrides for PoB2-specific labels', () => {
    const translated = localizeCalculationConfigOption(comboOption, 'zh-rCN')
    expect(translated.label).toBe('连击数：')
    expect(translated.key).toBe('multiplierCombo')
  })

  it('uses a scoped dictionary without replacing option overrides or persisted choice values', () => {
    const option: CalculationConfigOption = {
      ...comboOption, key: 'cooldownMode', type: 'list', label: 'Cooldown calculation mode:',
      choices: [{ value: 'BASE', label: 'Base' }, { value: 'AVERAGE', label: 'Average' }],
    }
    const localized = localizeCalculationConfigOption(option, 'zh-rCN', text => text === 'Average' ? '^7平均' : text)
    expect(localized.label).toBe('冷却时间计算模式：')
    expect(localized.choices).toEqual([{ value: 'BASE', label: '基础' }, { value: 'AVERAGE', label: '平均' }])
    expect(option.choices?.[0].label).toBe('Base')
  })

  it('keeps the original option object in English', () => {
    expect(localizeCalculationConfigOption(comboOption, 'en')).toBe(comboOption)
  })

  it('removes PoB colour escapes from translated text', () => {
    expect(cleanConfigurationTranslation('^xFFFFFF满^xE05030生命^7状态')).toBe('满生命状态')
  })
})
