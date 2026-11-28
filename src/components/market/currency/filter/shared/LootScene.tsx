import type { FilterEffects, FilterPlanRule } from '@/types/filterPlan'
import { useFilterLabel } from '../i18n'
import { BEAM_COLOR_VALUES, colorLabel, describeIcon, hex, rgba, rgbaFromHex } from './effects'

/** 没有设置光柱时，预览里用一条暗淡的暖色光表示「沿用基础样式」。 */
const FALLBACK_BEAM = '#8a7a5c'

function MapIcon({ shape, color }: { shape: string; color: string }) {
  const paths: Record<string, React.ReactNode> = {
    Star: <path fill="currentColor" d="m12 1 3.1 7.1 7.8.7-5.9 5.1 1.8 7.6L12 17.5 5.2 21.5 7 13.9 1.1 8.8l7.8-.7z" />,
    Circle: <circle cx="12" cy="12" r="9" fill="currentColor" />,
    Square: <rect x="3.5" y="3.5" width="17" height="17" rx="1.5" fill="currentColor" />,
    Triangle: <path d="M12 3 22 21H2z" fill="currentColor" />,
    Cross: <path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" fill="currentColor" />,
    Pentagon: <path d="m12 2 9.2 6.7-3.5 10.8H6.3L2.8 8.7z" fill="currentColor" />,
    Hexagon: <path d="m12 2 8.7 5v10L12 22 3.3 17V7z" fill="currentColor" />,
    Kite: <path d="M12 2 22 12 12 22 2 12z" fill="currentColor" />,
    UpsideDownHouse: <path d="M3 3h18v18H3zM3 3l9 7L21 3" fill="currentColor" />,
    Moon: <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z" fill="currentColor" />,
    Raindrop: <path d="M12 2c3.5 4.6 7 8 7 12a7 7 0 1 1-14 0c0-4 3.5-7.4 7-12z" fill="currentColor" />,
  }
  return (
    <svg viewBox="0 0 24 24" className="fl-loot-icon" style={{ color }} aria-hidden="true">
      {paths[shape] ?? <path d="M12 2 22 12 12 22 2 12z" fill="currentColor" />}
    </svg>
  )
}

/** 模拟游戏里的掉落效果：光晕、渐变光柱、物品标签和地图图标。 */
export function LootScene({ rule, label, effects, compact, className }: { rule?: FilterPlanRule; label?: string; effects: FilterEffects; compact?: boolean; className?: string }) {
  const l = useFilterLabel()
  const iconColor = effects.icon?.color
  const beamColor = effects.beam?.color ?? ''
  const beam = BEAM_COLOR_VALUES[beamColor] ?? 'transparent'
  const glow = beam === 'transparent' ? FALLBACK_BEAM : beam
  return (
    <div className={`fl-loot-scene ${className ?? ''}`} style={compact ? { minHeight: '4.5rem' } : undefined} aria-label={l('Live drop preview', '实时掉落预览', '即時掉落預覽')}>
      <div className="fl-loot-beam-wrap">
        <span aria-hidden="true" className="fl-loot-glow" style={{ background: `radial-gradient(ellipse at center, ${rgbaFromHex(glow, 0.45)}, transparent 70%)` }} />
        <span
          aria-hidden="true"
          className="fl-loot-beam"
          style={{
            color: beam,
            background: `linear-gradient(to top, ${rgbaFromHex(glow, 0.95)} 0%, ${rgbaFromHex(glow, 0.55)} 55%, transparent 92%)`,
          }}
        >
          {effects.beam?.temporary && <em>{l('Temp', '临时', '臨時')}</em>}
        </span>
        <span
          className="fl-loot-label"
          style={{
            color: rgba(effects.text, '#c8c8c8'),
            borderColor: rgba(effects.border),
            backgroundColor: rgba(effects.background, 'rgba(0,0,0,.7)'),
            fontSize: effects.fontSize !== undefined ? Math.max(11, Math.round(effects.fontSize / 2)) : undefined,
            ...(compact ? { fontSize: '0.75rem', padding: '0.1rem 0.6rem' } : {}),
          }}
        >
          <span className="fl-loot-name">{rule?.name || label || l('Sample item', '示例物品', '範例物品')}</span>
        </span>
      </div>
      {effects.icon?.shape && <MapIcon shape={effects.icon.shape} color={BEAM_COLOR_VALUES[iconColor ?? ''] ?? '#9a9a9a'} />}
    </div>
  )
}

/** 逐项列出光柱、地图图标、字体、音效；没有设置的项说明会沿用什么。 */
export function EffectSummary({ effects, inheritBase }: { effects: FilterEffects; inheritBase?: boolean }) {
  const l = useFilterLabel()
  const defaultStyleLabel = inheritBase ? l('Inherit base', '沿用基础', '沿用基礎') : l('Game default', '游戏默认', '遊戲預設')
  const rows: Array<[string, string]> = [
    [l('Beam', '光柱', '光柱'), effects.beam
      ? `${colorLabel(l, effects.beam.color)}${effects.beam.temporary ? ` · ${l('Temp', '临时', '臨時')}` : ''}`
      : defaultStyleLabel],
    [l('Minimap icon', '小地图图标', '小地圖圖示'), effects.icon ? describeIcon(l, effects.icon) : defaultStyleLabel],
    [l('Font', '字体', '字體'), effects.fontSize !== undefined ? `${effects.fontSize}${l('Size', '号', '號')}${effects.text ? ` · ${hex(effects.text)}` : ''}` : defaultStyleLabel],
    [l('Sound', '音效', '音效'), effects.sound
      ? 'id' in effects.sound ? `${l('Built-in sound', '内置音效', '內建音效')} ${effects.sound.id} · ${l('Volume', '音量', '音量')} ${effects.sound.volume}` : effects.sound.file
      : defaultStyleLabel],
  ]
  return <dl className="fl-facts">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}
