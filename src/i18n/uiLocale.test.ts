import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { LANGUAGE_OPTIONS } from '@/i18n/translationLoader'
import { LANGUAGE_LOCALES, createUiTranslator, defineUiMessages, formatUiNumber, uiMessage, type Language } from '@/i18n/uiLocale'
import { desktopMessages } from '@/i18n/desktop'
import { marketFilterText, marketFilterTitleKey } from '@/i18n/market'
import { defaultPotionBinding, inputLabel } from '@/i18n/inputLabels'
import { getTranslations } from '@/i18n/useTranslation'

describe('UI locale infrastructure', () => {
  it('keeps every desktop message nonempty with the same parameters in all four languages', () => {
    const params = (value: string) => [...new Set(value.match(/\{\w+\}/g))].sort().join(',')
    const invalid: string[] = []
    for (const { value: language } of LANGUAGE_OPTIONS) {
      const translations = getTranslations(language)
      for (const [key, message] of Object.entries(desktopMessages)) {
        const value = translations[key]
        if (!value?.trim() || params(value) !== params(message.en)) invalid.push(`${language}: ${key}`)
      }
    }
    expect(invalid).toEqual([])
  })

  it('switches filter titles and stored input labels without translating identifiers or user text', () => {
    let language: Language = 'en'
    const t = createUiTranslator(desktopMessages, () => language)
    const binding = defaultPotionBinding('life')
    const status = marketFilterTitleKey('status', 'Status')!
    const stats = marketFilterTitleKey('stats', 'Add a stat filter')!
    const condition = marketFilterTitleKey('condition:sp-7', 'condition:sp-7')!
    expect(marketFilterTitleKey('condition:sp-7', 'Seller Account')).toBeUndefined()
    expect([t(status), inputLabel(t, binding)]).toEqual(['Trade status', 'D-pad left'])
    language = 'zh-rCN'
    expect([t(stats), t(status), t(condition)]).toEqual(['添加词缀', '交易状态', '筛选条件'])
    expect(marketFilterText(language, stats)).toBe(t(stats))
    expect(inputLabel(t, binding)).toBe('十字键左')
    language = 'zh-rTW'
    expect(t(stats)).toBe('新增詞綴')
    language = 'ko-KR'
    expect(t(condition)).toBe('필터 조건')
    expect(t('reference.removed', { label: '{id} $&', id: 1 })).toBe('{id} $&을(를) 제거했습니다')
    expect(binding.code).toBe('dpad:left')
    expect(inputLabel(t, { device: 'keyboard', code: 'F1', label: 'F1' })).toBe('F1')
  })

  it('keeps every supported language mapped to a concrete locale', () => {
    expect(Object.keys(LANGUAGE_LOCALES)).toEqual(LANGUAGE_OPTIONS.map((option) => option.value))
  })

  it('resolves complete four-language messages and parameters', () => {
    const messages = defineUiMessages({
      count: {
        en: '{count} items',
        'zh-rCN': '{count} 件装备',
        'zh-rTW': '{count} 件裝備',
        'ko-KR': '아이템 {count}개',
      },
    })
    expect(uiMessage(messages.count, 'zh-rTW', { count: 2 })).toBe('2 件裝備')
    expect(uiMessage(messages.count, 'ko-KR', { count: 2 })).toBe('아이템 2개')
  })

  it('formats numbers with the selected interface locale', () => {
    expect(formatUiNumber(1234.5, 'en')).toContain('1,234.5')
    expect(formatUiNumber(1234.5, 'ko-KR')).toContain('1,234.5')
  })

  it('rejects binary Chinese/English language branches in SuperPoE UI components', () => {
    const componentRoot = resolve(process.cwd(), 'src/components')
    const sourceFiles = [resolve(process.cwd(), 'src/App.tsx')]
    const visit = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const target = resolve(directory, entry.name)
        if (entry.isDirectory()) visit(target)
        else if (['.ts', '.tsx'].includes(extname(entry.name))) sourceFiles.push(target)
      }
    }
    visit(componentRoot)

    const forbidden = [
      /\bzh\s*:\s*boolean\b/,
      /const\s+zh\s*=\s*(?:lang|language)\s*={2,3}\s*['"]zh-rCN['"]/,
      /(?:lang|language)\s*={2,3}\s*['"]zh-rCN['"]\s*\?/,
    ]
    const violations = sourceFiles.flatMap((file) => {
      const lines = readFileSync(file, 'utf8').split(/\r?\n/)
      return lines.flatMap((line, index) => {
        // Selecting a genuinely zh-CN-only backend field is data localization, not a UI-language branch.
        if (/localized(?:Name|BaseType|Lines)?|\.localized/.test(line)) return []
        return forbidden.filter((pattern) => pattern.test(line)).map((pattern) => `${file}:${index + 1}: ${pattern}`)
      })
    })
    expect(violations).toEqual([])
  })
})
