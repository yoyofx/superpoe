import { useState } from 'react'
import type { FilterEffectPreset } from '@/types/filterPlan'
import { useFilterLabel } from '../i18n'
import { useLiveFilterStore } from '../store'
import { describeEffects, itemLabelOf, stripPreset } from '../shared/effects'
import { LootScene } from '../shared/LootScene'
import { SearchInput } from '../shared/ui'

function PresetCard({ preset, active, onSelect }: { preset: FilterEffectPreset; active: boolean; onSelect: () => void }) {
  const l = useFilterLabel()
  const catalog = useLiveFilterStore((state) => state.catalog)
  const sources = preset.sourceItemIds ?? []
  const source = sources.length === 1
    ? itemLabelOf(catalog, sources[0])
    : sources.length > 1
      ? l(`From ${sources.length} items`, `来自 ${sources.length} 个物品`, `來自 ${sources.length} 個物品`)
      : l('Fixed effects', '固定特效', '固定特效')
  return (
    <button type="button" onClick={onSelect} aria-pressed={active} className={`fl-preset-card ${active ? 'fl-preset-card-on' : ''}`}>
      <LootScene effects={stripPreset(preset)} label={l('Sample', '示例', '範例')} compact />
      <span className="fl-preset-card-desc" title={describeEffects(l, stripPreset(preset))}>{describeEffects(l, stripPreset(preset))}</span>
      <span className="fl-preset-card-source" title={source}>{source}</span>
    </button>
  )
}

/** 特效预设画廊：可以按特效或预设来源物品筛选。 */
export function PresetGallery({ presets, selectedId, onSelect }: { presets: FilterEffectPreset[]; selectedId?: string; onSelect: (preset: FilterEffectPreset) => void }) {
  const l = useFilterLabel()
  const catalog = useLiveFilterStore((state) => state.catalog)
  const [query, setQuery] = useState('')
  const search = query.trim().toLocaleLowerCase()
  const filtered = search
    ? presets.filter((preset) => describeEffects(l, stripPreset(preset)).toLocaleLowerCase().includes(search) ||
        preset.sourceItemIds?.some((id) => itemLabelOf(catalog, id).toLocaleLowerCase().includes(search)))
    : presets

  return (
    <div className="fl-preset-gallery">
      <SearchInput
        value={query}
        onChange={setQuery}
        ariaLabel={l('Filter effect presets', '筛选特效预设', '篩選特效預設')}
        placeholder={l('Filter presets, e.g. star / 40 / exalted orb', '筛选预设，例如 星形 / 40号 / 崇高石', '篩選預設，例如 星形 / 40號 / 崇高石')}
      />
      <div className="fl-preset-grid">
        {filtered.map((preset) => (
          <PresetCard key={preset.id} preset={preset} active={preset.id === selectedId} onSelect={() => onSelect(preset)} />
        ))}
        {!filtered.length && (
          <p className="fl-preset-empty">{presets.length ? l('Try other effect keywords', '试试其他特效关键词。', '試試其他特效關鍵詞。') : l('No presets in the current base filter', '当前基础过滤器没有可用预设。', '目前基礎篩選器沒有可用預設。')}</p>
        )}
      </div>
      <p className="fl-preset-foot">{l('Choosing a preset copies its current effects into the rule. Later base-filter updates do not change custom rules.', '选择预设会把当前特效复制成规则的固定样式；之后基础过滤器更新不会改变自定义规则。', '選擇預設會把目前特效複製成規則的固定樣式；之後基礎篩選器更新不會改變自訂規則。')}</p>
    </div>
  )
}
