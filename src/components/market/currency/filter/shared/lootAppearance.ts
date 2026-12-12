import type { FilterEffects } from '@/types/filterPlan'
import type { FilterLabel } from '../i18n'
import { BEAM_COLOR_VALUES, colorLabel, describeIcon, hex, rgba } from './effects'

const iconPaths: Record<string, string> = {
  Star: 'm12 1 3.1 7.1 7.8.7-5.9 5.1 1.8 7.6L12 17.5 5.2 21.5 7 13.9 1.1 8.8l7.8-.7z',
  Circle: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0z',
  Square: 'M5 3.5h14A1.5 1.5 0 0 1 20.5 5v14a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5z',
  Triangle: 'M12 3 22 21H2z',
  Cross: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  Pentagon: 'm12 2 9.2 6.7-3.5 10.8H6.3L2.8 8.7z',
  Hexagon: 'm12 2 8.7 5v10L12 22 3.3 17V7z',
  Kite: 'M12 2 22 12 12 22 2 12z',
  UpsideDownHouse: 'M3 3h18v18H3zM3 3l9 7L21 3',
  Moon: 'M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z',
  Raindrop: 'M12 2c3.5 4.6 7 8 7 12a7 7 0 1 1-14 0c0-4 3.5-7.4 7-12z',
}

// Game size indices: 0 is largest, 1 is medium, and 2 is smallest.
const iconPreviewSizes = [28, 22, 16]

export function lootAppearance(effects: FilterEffects) {
  const beamColor = BEAM_COLOR_VALUES[effects.beam?.color ?? ''] ?? 'transparent'
  const icon = effects.icon
  return {
    beamColor,
    glowColor: beamColor === 'transparent' ? '#8a7a5c' : beamColor,
    temporary: !!effects.beam?.temporary,
    text: rgba(effects.text, '#c8c8c8'),
    border: rgba(effects.border),
    background: rgba(effects.background, 'rgba(0,0,0,.7)'),
    fontSize: effects.fontSize !== undefined && Number.isFinite(effects.fontSize)
      ? Math.max(11, Math.round(effects.fontSize / 2)) : 18,
    icon: icon?.shape ? {
      path: iconPaths[icon.shape] ?? iconPaths.Kite,
      color: BEAM_COLOR_VALUES[icon.color] ?? '#9a9a9a',
      pixels: iconPreviewSizes[icon.size] ?? iconPreviewSizes[1],
    } : null,
  }
}

export function lootEffectSummary(l: FilterLabel, effects: FilterEffects): Array<[string, string]> {
  const defaultStyleLabel = l('Game default', '游戏默认', '遊戲預設')
  return [
    [l('Beam', '光柱', '光柱'), effects.beam
      ? `${colorLabel(l, effects.beam.color)}${effects.beam.temporary ? ` · ${l('Temp', '临时', '臨時')}` : ''}`
      : defaultStyleLabel],
    [l('Minimap icon', '小地图图标', '小地圖圖示'), effects.icon ? describeIcon(l, effects.icon) : defaultStyleLabel],
    [l('Font', '字体', '字體'), effects.fontSize !== undefined ? `${effects.fontSize}${l('Size', '号', '號')}${effects.text ? ` · ${hex(effects.text)}` : ''}` : defaultStyleLabel],
    [l('Sound', '音效', '音效'), effects.sound
      ? 'id' in effects.sound
        ? `${l('Built-in sound', '内置音效', '內建音效')} ${effects.sound.id} · ${l('Volume', '音量', '音量')} ${effects.sound.volume}${effects.sound.positional ? ` · ${l('Positional', '定位', '定位')}` : ''}`
        : effects.sound.file
      : defaultStyleLabel],
  ]
}
