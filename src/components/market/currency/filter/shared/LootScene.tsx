import { useTranslation } from '@/i18n/useTranslation'
import type { FilterEffects, FilterPlanRule } from '@/types/filterPlan'
import { useFilterLabel } from '../i18n'
import { rgbaFromHex } from './effects'
import { lootAppearance, lootEffectSummary } from './lootAppearance'

/** 模拟游戏里的掉落效果：光晕、渐变光柱、物品标签和地图图标。 */
export function LootScene({ rule, label, effects, compact, className }: { rule?: FilterPlanRule; label?: string; effects: FilterEffects; compact?: boolean; className?: string }) {
  const l = useFilterLabel()
  const { beamColor, glowColor, temporary, text, border, background, fontSize, icon } = lootAppearance(effects)
  return (
    <div className={`fl-loot-scene ${className ?? ''}`} style={compact ? { minHeight: '4.5rem' } : undefined} aria-label={l('Live drop preview', '实时掉落预览', '即時掉落預覽')}>
      <div className="fl-loot-beam-wrap">
        <span aria-hidden="true" className="fl-loot-glow" style={{ background: `radial-gradient(ellipse at center, ${rgbaFromHex(glowColor, 0.45)}, transparent 70%)` }} />
        <span
          aria-hidden="true"
          className="fl-loot-beam"
          style={{
            color: beamColor,
            background: `linear-gradient(to top, ${rgbaFromHex(glowColor, 0.95)} 0%, ${rgbaFromHex(glowColor, 0.55)} 55%, transparent 92%)`,
          }}
        >
          {temporary && <em>{l('Temp', '临时', '臨時')}</em>}
        </span>
        <span
          className="fl-loot-label"
          style={{
            color: text,
            borderColor: border,
            backgroundColor: background,
            fontSize,
            ...(compact ? { fontSize: '0.75rem', padding: '0.1rem 0.6rem' } : {}),
          }}
        >
          <span className="fl-loot-name">{rule?.name || label || l('Sample item', '示例物品', '範例物品')}</span>
        </span>
      </div>
      {icon && <svg viewBox="0 0 24 24" className="fl-loot-icon" width={icon.pixels} height={icon.pixels} style={{ color: icon.color }} aria-hidden="true">
        <path fill="currentColor" d={icon.path} />
      </svg>}
    </div>
  )
}

/** 逐项列出光柱、地图图标、字体、音效；没有设置的项使用游戏默认样式。 */
export function EffectSummary({ effects }: { effects: FilterEffects }) {
  const { lang } = useTranslation()
  return <dl className="fl-facts">{lootEffectSummary(lang, effects).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}
