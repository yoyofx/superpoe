import type { FilterColor, FilterEffectPreset, FilterEffects, FilterPlanItem } from '@/types/filterPlan'
import type { FilterLabel } from '../i18n'

/** 游戏光柱颜色 → 预览用十六进制色值。 */
export const BEAM_COLOR_VALUES: Record<string, string> = {
  Red: '#ff4040', Orange: '#ff9c38', Yellow: '#ffe14d', Green: '#6bdc68', Blue: '#4995ff',
  Cyan: '#5ee4eb', Purple: '#b380f5', Pink: '#ff91cb', White: '#ffffff', Brown: '#a87950', Grey: '#9a9a9a',
}

const COLOR_LABELS: Record<string, [string, string, string]> = {
  Red: ['Red', '红色', '紅色'], Orange: ['Orange', '橙色', '橙色'], Yellow: ['Yellow', '黄色', '黃色'],
  Green: ['Green', '绿色', '綠色'], Blue: ['Blue', '蓝色', '藍色'], Cyan: ['Cyan', '青色', '青色'],
  Purple: ['Purple', '紫色', '紫色'], Pink: ['Pink', '粉色', '粉色'], White: ['White', '白色', '白色'],
  Brown: ['Brown', '棕色', '棕色'], Grey: ['Grey', '灰色', '灰色'],
}

const SHAPE_LABELS: Record<string, [string, string, string]> = {
  Circle: ['Circle', '圆形', '圓形'], Star: ['Star', '星形', '星形'], Diamond: ['Diamond', '菱形', '菱形'],
  Square: ['Square', '方形', '方形'], Pentagon: ['Pentagon', '五边形', '五邊形'], Hexagon: ['Hexagon', '六边形', '六邊形'],
  Triangle: ['Triangle', '三角', '三角'], Cross: ['Cross', '十字', '十字'], Kite: ['Kite', '风筝', '風箏'],
  UpsideDownHouse: ['UpsideDownHouse', '倒屋', '倒屋'], Moon: ['Moon', '月牙', '月牙'], Raindrop: ['Raindrop', '雨滴', '雨滴'],
}

export function colorLabel(l: FilterLabel, token?: string): string {
  if (!token) return ''
  const labels = COLOR_LABELS[token]
  return labels ? l(labels[0], labels[1], labels[2]) : token
}

export function shapeLabel(l: FilterLabel, shape?: string): string {
  if (!shape) return ''
  const labels = SHAPE_LABELS[shape]
  return labels ? l(labels[0], labels[1], labels[2]) : shape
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

export function describeIcon(l: FilterLabel, icon: { size: number; color: string; shape: string }): string {
  return `${colorLabel(l, icon.color)}${shapeLabel(l, icon.shape)} · ${icon.size}`
}

/** 把一套完整特效描述成中文，用于预设列表与「当前预设」回显。 */
export function describeEffects(l: FilterLabel, effects: FilterEffects): string {
  const parts: string[] = []
  if (effects.beam) parts.push(`${colorLabel(l, effects.beam.color)}${l('Beam', '光柱', '光柱')}${effects.beam.temporary ? ` · ${l('Temp', '临时', '臨時')}` : ''}`)
  if (effects.icon) parts.push(`${colorLabel(l, effects.icon.color)}${shapeLabel(l, effects.icon.shape)}${l('Icon', '图标', '圖示')} · ${effects.icon.size}`)
  const bits = [
    effects.fontSize !== undefined ? `${effects.fontSize}${l('Size', '号', '號')}` : '',
    hex(effects.text),
    hex(effects.border),
    hex(effects.background),
  ].filter(Boolean)
  if (bits.length) parts.push(`${l('Font', '字体', '字體')} ${bits.join(' / ')}`)
  if (effects.sound) parts.push('id' in effects.sound ? `${l('Sound', '音效', '音效')} ${effects.sound.id}` : `${l('Sound', '音效', '音效')} ${effects.sound.file}`)
  return parts.join(' · ')
}

export function itemLabelOf(catalog: FilterPlanItem[], id: string): string {
  const item = catalog.find((entry) => entry.id === id)
  return item ? `${item.localName || item.name}${item.gemLevel !== undefined ? ` · Lv.${item.gemLevel}` : ''}` : id
}
