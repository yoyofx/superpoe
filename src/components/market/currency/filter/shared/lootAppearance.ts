import { filterSharedMessages as messages } from '@/i18n/messages/filterShared'
import type { Language } from '@/i18n/translationLoader'
import { uiMessage } from '@/i18n/uiLocale'
import type { FilterEffects } from '@/types/filterPlan'
import { BEAM_COLOR_VALUES, describeBeam, describeIcon, hex, rgba } from './effects'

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

export function lootEffectSummary(language: Language, effects: FilterEffects): Array<[string, string]> {
  const gameDefault = messages['filterShared.effect.default'][language]
  const { beam, icon, fontSize, sound } = effects
  let soundLabel: string = gameDefault
  if (sound && 'id' in sound) {
    soundLabel = uiMessage(messages['filterShared.effect.builtInSound'], language, { id: sound.id, volume: sound.volume })
    if (sound.positional) soundLabel += ` · ${messages['filterShared.effect.positional'][language]}`
  } else if (sound) {
    soundLabel = sound.file
  }
  return [
    [messages['filterShared.effect.beam'][language], beam ? describeBeam(language, beam) : gameDefault],
    [messages['filterShared.effect.minimapIcon'][language], icon ? describeIcon(language, icon) : gameDefault],
    [messages['filterShared.effect.font'][language], fontSize !== undefined
      ? uiMessage(messages['filterShared.effect.fontSize'], language, { size: fontSize }) + (effects.text ? ` · ${hex(effects.text)}` : '')
      : gameDefault],
    [messages['filterShared.effect.sound'][language], soundLabel],
  ]
}
