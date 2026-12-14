import { translateGameText, type Language } from '@/i18n/translationLoader'
import type { CalculationConfigOption } from '@/types/calc'

interface ConfigurationTranslationOverride {
  label?: string
  tooltip?: string
  choices?: Record<string, string>
}

const ZH_CN_OVERRIDES: Record<string, ConfigurationTranslationOverride> = {
  arcLightningInfused: { label: '是否具有闪电灌注？' },
  risingTempestLightning: { label: '近期是否使用过闪电技能？' },
  risingTempestCold: { label: '近期是否使用过冰霜技能？' },
  risingTempestFire: { label: '近期是否使用过火焰技能？' },
  configResonanceCount: { label: '共鸣总数：' },
  cooldownMode: { label: '冷却时间计算模式：', choices: { 'string:BASE': '基础' } },
  warcryMode: { label: '强化攻击计算模式：' },
  whirlwindStages: { label: '旋风阶段数：' },
  whirlwindBuffCold: { label: '旋风已获得冰霜元素：' },
  whirlwindBuffFire: { label: '旋风已获得火焰元素：' },
  whirlwindBuffLightning: { label: '旋风已获得闪电元素：' },
  multiplierCombo: { label: '连击数：' },
  conditionShapeshifted: { label: '当前处于变形状态？' },
  conditionTriggeredSkillRecently: { label: '近期是否触发过技能？' },
  customMods: { label: '自定义词缀' },
}

const OVERRIDES: Partial<Record<Language, Record<string, ConfigurationTranslationOverride>>> = {
  'zh-rCN': ZH_CN_OVERRIDES,
}

function choiceKey(value: boolean | number | string): string {
  return `${typeof value}:${String(value)}`
}

export function cleanConfigurationTranslation(value: string): string {
  return value
    .replace(/\^x[0-9a-f]{6}/gi, '')
    .replace(/\^[0-9]/g, '')
    .trim()
}

function localizeQuestLabel(value: string, language: Language, translate: typeof translateGameText): string | null {
  if (language !== 'zh-rCN') return null
  const match = value.match(/^(Act|Interlude) (\d+):\s*(.+)$/)
  if (!match) return null
  const [, type, number, location] = match
  const prefix = type === 'Act' ? `第 ${number} 章` : `间章 ${number}`
  return `${prefix}：${cleanConfigurationTranslation(translate(location, language))}`
}

export function translateConfigurationText(value: string | undefined, language: Language, translate = translateGameText): string | undefined {
  if (value == null || language === 'en') return value
  const questLabel = localizeQuestLabel(value, language, translate)
  if (questLabel) return questLabel
  return cleanConfigurationTranslation(translate(value, language))
}

export function localizeCalculationConfigOption(
  option: CalculationConfigOption,
  language: Language,
  translate = translateGameText,
): CalculationConfigOption {
  if (language === 'en') return option
  const override = OVERRIDES[language]?.[option.key]
  return {
    ...option,
    label: override?.label || translateConfigurationText(option.label, language, translate) || option.label,
    tooltip: override?.tooltip || translateConfigurationText(option.tooltip, language, translate),
    choices: option.choices?.map((choice) => ({
      ...choice,
      label: override?.choices?.[choiceKey(choice.value)]
        || translateConfigurationText(choice.label, language, translate)
        || choice.label,
    })),
  }
}
