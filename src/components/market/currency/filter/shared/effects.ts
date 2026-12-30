import type { FILTER_EFFECT_COLORS, FILTER_ICON_SHAPES } from '@/engine/filterPlanConfig'
import { filterSharedMessages as messages } from '@/i18n/messages/filterShared'
import type { Language } from '@/i18n/translationLoader'
import { uiMessage } from '@/i18n/uiLocale'
import type { FilterColor, FilterEffectPreset, FilterEffects, FilterPlanItem } from '@/types/filterPlan'
import { filterItemName } from './itemPickerCatalog'

/** 游戏光柱颜色 → 预览用十六进制色值。 */
export const BEAM_COLOR_VALUES: Record<string, string> = {
  Red: '#ff4040', Orange: '#ff9c38', Yellow: '#ffe14d', Green: '#6bdc68', Blue: '#4995ff',
  Cyan: '#5ee4eb', Purple: '#b380f5', Pink: '#ff91cb', White: '#ffffff', Brown: '#a87950', Grey: '#9a9a9a',
}

type EffectColor = typeof FILTER_EFFECT_COLORS[number]
type IconShape = typeof FILTER_ICON_SHAPES[number]

export function colorLabel(language: Language, token?: string): string {
  if (!token) return ''
  return messages[`filterShared.color.${token as EffectColor}`]?.[language] ?? token
}

export function shapeLabel(language: Language, shape?: string): string {
  if (!shape) return ''
  return messages[`filterShared.shape.${shape as IconShape}`]?.[language] ?? shape
}

export function rgbaFromHex(value: string, alpha: number): string {
  const raw = value.replace('#', '')
  const full = raw.length === 3 ? raw.split('').map((part) => part + part).join('') : raw
  const number = Number.parseInt(full, 16)
  if (!Number.isFinite(number) || full.length !== 6) return `rgba(255,255,255,${alpha})`
  return `rgba(${(number >> 16) & 255},${(number >> 8) & 255},${number & 255},${alpha})`
}

/** 过滤器里的 `R G B (A)` 颜色 → CSS。 */
export function rgba(color?: FilterColor, fallback = 'transparent'): string {
  if (!color || color.length < 3) return fallback
  return `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${(color[3] ?? 255) / 255})`
}

export function hex(color?: FilterColor): string | undefined {
  if (!color || color.length < 3) return undefined
  return `#${(color.slice(0, 3) as [number, number, number]).map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

/** 取出预设里实际填写的特效项，空项不写入规则。 */
export function stripPreset(preset: FilterEffectPreset): FilterEffects {
  const { id: _id, sourceItemIds: _sources, ...effects } = preset
  return effects
}

/** 按固定键序重建特效，用于比较两套特效是否等价（不受对象键插入顺序影响）。 */
export function canonicalEffects(effects: FilterEffects): string {
  return JSON.stringify({
    ...(effects.beam ? { beam: effects.beam } : {}),
    ...(effects.icon ? { icon: effects.icon } : {}),
    ...(effects.fontSize !== undefined ? { fontSize: effects.fontSize } : {}),
    ...(effects.text ? { text: effects.text } : {}),
    ...(effects.border ? { border: effects.border } : {}),
    ...(effects.background ? { background: effects.background } : {}),
    ...(effects.sound ? { sound: effects.sound } : {}),
  })
}

export function describeIcon(language: Language, icon: NonNullable<FilterEffects['icon']>, includeLabel = false): string {
  const key = includeLabel ? 'filterShared.effect.namedIcon' : 'filterShared.effect.icon'
  return uiMessage(messages[key], language, {
    color: colorLabel(language, icon.color), shape: shapeLabel(language, icon.shape), size: icon.size,
  })
}

export function describeBeam(language: Language, beam: NonNullable<FilterEffects['beam']>, includeLabel = false): string {
  const color = colorLabel(language, beam.color)
  const name = includeLabel ? uiMessage(messages['filterShared.effect.coloredBeam'], language, { color }) : color
  return beam.temporary ? `${name} · ${messages['filterShared.effect.temporary'][language]}` : name
}

/** 预设列表与当前预设共用的特效摘要。 */
export function describeEffects(language: Language, effects: FilterEffects): string {
  const parts: string[] = []
  if (effects.beam) parts.push(describeBeam(language, effects.beam, true))
  if (effects.icon) parts.push(describeIcon(language, effects.icon, true))
  const bits = [
    effects.fontSize !== undefined ? uiMessage(messages['filterShared.effect.fontSize'], language, { size: effects.fontSize }) : '',
    hex(effects.text),
    hex(effects.border),
    hex(effects.background),
  ].filter(Boolean)
  if (bits.length) parts.push(uiMessage(messages['filterShared.effect.fontStyle'], language, { style: bits.join(' / ') }))
  if (effects.sound) {
    const sound = 'id' in effects.sound ? effects.sound.id : effects.sound.file
    parts.push(uiMessage(messages['filterShared.effect.soundName'], language, { sound }))
  }
  return parts.join(' · ')
}

export function itemLabelOf(catalog: FilterPlanItem[], id: string): string {
  const item = catalog.find((entry) => entry.id === id)
  return item ? filterItemName(item) : id
}
