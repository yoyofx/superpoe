import { useRef } from 'react'
import { Sparkles, Upload } from 'lucide-react'
import type { FilterColor, FilterEffectPreset, FilterEffects, FilterPlanRule, FilterSound } from '@/types/filterPlan'
import { useFilterLabel } from '../i18n'
import { ruleEffectsPending, shownRuleEffects, useLiveFilterStore } from '../store'
import { canonicalEffects, describeEffects, itemLabelOf, stripPreset } from '../shared/effects'
import { SoundPreviewButton } from '../shared/SoundPreview'
import { Button, Disclosure, Popover, SegmentedControl, Select, Switch, TextInput } from '../shared/ui'
import { PresetGallery } from './PresetGallery'

const colors = ['Red', 'Green', 'Blue', 'Brown', 'White', 'Yellow', 'Cyan', 'Grey', 'Orange', 'Pink', 'Purple']
const shapes = ['Circle', 'Diamond', 'Hexagon', 'Square', 'Star', 'Triangle', 'Cross', 'Moon', 'Raindrop', 'Kite', 'Pentagon', 'UpsideDownHouse']
const toHex = (color: FilterColor) => `#${[color[0], color[1], color[2]].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
const toCss = (color: FilterColor | undefined) => color && `rgb(${color[0]} ${color[1]} ${color[2]} / ${(color[3] ?? 255) / 255})`

function ColorField({ label, color, onChange }: { label: string; color?: FilterColor; onChange: (color?: FilterColor) => void }) {
  return <div className="fl-color-field">
    <Switch label={label} checked={!!color} onCheckedChange={(checked) => onChange(checked ? [255, 255, 255, 255] : undefined)} />
    {color && <div className="fl-color-controls">
      <TextInput type="color" aria-label={label} value={toHex(color)} onChange={(event) => {
        const hex = event.target.value
        onChange([1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)).concat(color[3] ?? 255) as FilterColor)
      }} />
      <span className="fl-color-swatch" style={{ background: toCss(color) }} />
      <TextInput type="number" min={0} max={255} aria-label={`${label} opacity`} value={color[3] ?? 255} onChange={(event) => onChange([color[0], color[1], color[2], event.target.valueAsNumber])} />
    </div>}
  </div>
}

function BuiltinSound({ sound, onChange }: { sound: Extract<FilterSound, { id: number }>; onChange: (sound: Extract<FilterSound, { id: number }>) => void }) {
  const l = useFilterLabel()
  return <div className="fl-sound-controls">
    <Select ariaLabel={l('Sound ID', '音效编号', '音效編號')} value={`${sound.id}`} options={Array.from({ length: 16 }, (_, index) => ({ value: `${index + 1}`, label: `${l('Built-in sound', '内置音效', '內建音效')} ${index + 1}` }))} onValueChange={(value) => onChange({ ...sound, id: Number(value) })} />
    <TextInput type="number" min={0} max={300} aria-label={l('Volume', '音量', '音量')} value={sound.volume} onChange={(event) => onChange({ ...sound, volume: event.target.valueAsNumber })} />
  </div>
}

export function EffectSection({ rule }: { rule: FilterPlanRule }) {
  const l = useFilterLabel()
  const store = useLiveFilterStore()
  const galleryAnchor = useRef<HTMLSpanElement>(null)
  const catalog = useLiveFilterStore((state) => state.catalog)
  const baseInspection = useLiveFilterStore((state) => state.baseInspection)
  const galleryOpen = useLiveFilterStore((state) => state.presetGalleryOpen)
  const customFile = useLiveFilterStore((state) => state.customSounds[rule.id])
  const hasBase = !!useLiveFilterStore((state) => state.state?.basePath)
  const presets = baseInspection?.presets ?? []
  const sourceId = rule.inheritFrom
  const inherited = sourceId ? baseInspection?.styles[sourceId] : undefined
  const awaiting = ruleEffectsPending(rule, { basePath: store.state?.basePath, baseInspection, baseInspectionBusy: store.baseInspectionBusy, baseInspectionError: store.baseInspectionError })
  const shown = shownRuleEffects(rule, baseInspection)
  const useBaseDefaults = hasBase && (!sourceId || (inherited && !inherited.warning))
  const defaultStyleLabel = useBaseDefaults ? l('Inherit base', '沿用基础', '沿用基礎') : l('Game default', '游戏默认', '遊戲預設')
  const summary = Object.keys(shown).length ? describeEffects(l, shown) : `${defaultStyleLabel}${l('Style', '样式', '樣式')}`
  const selected = sourceId
    ? presets.find((preset) => preset.sourceItemIds?.includes(sourceId))
    : presets.find((preset) => canonicalEffects(stripPreset(preset)) === canonicalEffects(shown))

  function applyPreset(preset: FilterEffectPreset) {
    store.setPresetGalleryOpen(false)
    store.updateRule(rule.id, { inheritFrom: undefined, effects: stripPreset(preset) })
  }

  /** 手动修改任意一项后，特效固定下来，不再随来源物品变化。 */
  function editEffects(next: FilterEffects) {
    for (const key of Object.keys(next) as Array<keyof FilterEffects>) {
      if (next[key] === undefined || (key === 'fontSize' && !Number.isFinite(next[key] as number))) delete next[key]
    }
    store.updateRule(rule.id, { effects: next, ...(rule.inheritFrom ? { inheritFrom: undefined } : {}) })
  }

  const change = (patch: Partial<FilterEffects>) => editEffects({ ...shown, ...patch })
  const sound = shown.sound

  return <div className="fl-effects">
    <div className="fl-effects-source">
      <div className="fl-effects-source-head">
        <div className="fl-effects-source-title">
          <h4>{l('Complete effect presets', '完整特效预设', '完整特效預設')}</h4>
          <p className="fl-muted" title={awaiting ? undefined : summary} role={awaiting ? 'status' : undefined}>
            {awaiting ? l('Reading base filter effects…', '正在读取基础过滤器特效…', '正在讀取基礎篩選器特效…') : summary}
          </p>
        </div>
        <div className="fl-effects-source-actions">
          {presets.length > 0 && <span className="fl-preset-count">{l(`${presets.length} available`, `${presets.length} 种可用`, `${presets.length} 種可用`)}</span>}
          <span ref={galleryAnchor} className="fl-preset-anchor">
            <Button size="sm" disabled={!presets.length || awaiting} onClick={() => store.setPresetGalleryOpen(!galleryOpen)}>
              <Sparkles />{l('Choose preset', '选择预设', '選擇預設')}
            </Button>
            <Popover open={galleryOpen} onClose={() => store.setPresetGalleryOpen(false)} anchor={galleryAnchor} width={768} label={l('Effect presets', '特效预设', '特效預設')}>
              <PresetGallery presets={presets} selectedId={selected?.id} onSelect={applyPreset} />
            </Popover>
          </span>
        </div>
      </div>
      <div className="fl-effects-source-line">
        <p className="fl-muted">{sourceId ? `${l('Source item', '来源物品', '來源物品')} · ${itemLabelOf(catalog, sourceId)}` : l('Fixed effects', '固定特效', '固定特效')}</p>
        <Button size="sm" variant="ghost" onClick={() => store.setPicker({ kind: 'effect-source', ruleId: rule.id })}>
          {sourceId ? l('Change source item', '更换来源物品', '更換來源物品') : l('Bind source item', '绑定来源物品', '綁定來源物品')}
        </Button>
      </div>
      {sourceId && !hasBase && <p className="fl-muted">{l('Choose a base filter to use this item’s effects.', '选择基础过滤器后，将使用此物品的特效。', '選擇基礎篩選器後，將使用此物品的特效。')}</p>}
      {sourceId && hasBase && !awaiting && (inherited?.warning || !inherited) && (
        <p className="fl-text-ember">{inherited?.warning ?? store.baseInspectionError ?? l('The current base filter cannot provide this item’s effects; using the game default style.', '当前基础过滤器无法提供此物品的特效，暂用游戏默认样式。', '目前基礎篩選器無法提供此物品的特效，暫用遊戲預設樣式。')}</p>
      )}
      {!presets.length && !awaiting && (
        <p className="fl-muted">{hasBase ? l('The current base filter has no usable presets.', '当前基础过滤器没有可用预设。', '目前基礎篩選器沒有可用預設。') : l('Choose a base filter to reuse its effect presets.', '选择基础过滤器后，可以套用它自带的特效预设。', '選擇基礎篩選器後，可以套用它自帶的特效預設。')}</p>
      )}
    </div>
    <div className="fl-effects-advanced">
      <Disclosure summary={l('Advanced appearance settings', '高级外观设置', '進階外觀設定')} contentClassName="fl-panel-pad">
        <p className="fl-muted">{l('Empty fields inherit the base filter or the game default style.', '留空的项沿用基础过滤器或游戏默认样式。', '留空的項沿用基礎篩選器或遊戲預設樣式。')}{sourceId && ` ${l('Editing any field fixes the current effects.', '修改任意一项后，当前特效会固定下来。', '修改任意一項後，目前特效會固定下來。')}`}</p>
        <div className={`fl-effects-grid ${awaiting ? 'fl-effects-grid-wait' : ''}`}>
          <div className="fl-effects-field">
            <Switch label={l('Font size', '字号', '字號')} checked={shown.fontSize !== undefined} onCheckedChange={(checked) => change({ fontSize: checked ? 40 : undefined })} />
            {shown.fontSize !== undefined && <TextInput type="number" min={18} max={45} aria-label={l('Font size', '字号', '字號')} value={shown.fontSize} onChange={(event) => change({ fontSize: event.target.valueAsNumber })} />}
          </div>
          <ColorField label={l('Text color', '文字颜色', '文字顏色')} color={shown.text} onChange={(text) => change({ text })} />
          <ColorField label={l('Border color', '边框颜色', '邊框顏色')} color={shown.border} onChange={(border) => change({ border })} />
          <ColorField label={l('Background color', '背景颜色', '背景顏色')} color={shown.background} onChange={(background) => change({ background })} />
          <div className="fl-effects-field">
            <Switch label={l('Beam', '光柱', '光柱')} checked={!!shown.beam} onCheckedChange={(checked) => change({ beam: checked ? { color: 'White' } : undefined })} />
            {shown.beam && <div className="fl-effects-row">
              <Select ariaLabel={l('Beam color', '光柱颜色', '光柱顏色')} value={shown.beam.color} options={colors.map((color) => ({ value: color, label: color }))} onValueChange={(color) => change({ beam: { ...shown.beam!, color } })} />
              <Switch label={l('Temporary', '临时光柱', '臨時光柱')} checked={!!shown.beam.temporary} onCheckedChange={(temporary) => change({ beam: { ...shown.beam!, temporary } })} />
            </div>}
          </div>
          <div className="fl-effects-field">
            <Switch label={l('Minimap icon', '小地图图标', '小地圖圖示')} checked={!!shown.icon} onCheckedChange={(checked) => change({ icon: checked ? { size: 1, color: 'Yellow', shape: 'Circle' } : undefined })} />
            {shown.icon && <div className="fl-effects-row">
              <Select ariaLabel={l('Icon size', '图标大小', '圖示大小')} value={`${shown.icon.size}`} options={[0, 1, 2].map((size) => ({ value: `${size}`, label: `${size}` }))} onValueChange={(value) => change({ icon: { ...shown.icon!, size: Number(value) } })} />
              <Select ariaLabel={l('Icon color', '图标颜色', '圖示顏色')} value={shown.icon.color} options={colors.map((color) => ({ value: color, label: color }))} onValueChange={(color) => change({ icon: { ...shown.icon!, color } })} />
              <Select ariaLabel={l('Icon shape', '图标形状', '圖示形狀')} value={shown.icon.shape} options={shapes.map((shape) => ({ value: shape, label: shape }))} onValueChange={(shape) => change({ icon: { ...shown.icon!, shape } })} />
            </div>}
          </div>
          <div className="fl-effects-field">
            <div className="fl-sound-head">
              <Switch label={l('Drop sound', '掉落音效', '掉落音效')} checked={!!sound} onCheckedChange={(checked) => change({ sound: checked ? { id: 1, volume: 300 } : undefined })} />
              <Switch label={l('Positional', '定位音效', '定位音效')} disabled={!sound || !('id' in sound)} checked={!!sound && 'id' in sound && !!sound.positional} title={sound && 'id' in sound
                ? l('Plays at the item’s drop location with direction and distance fade.', '音效在物品掉落位置发出，带方向感和距离衰减。', '音效在物品掉落位置發出，帶方向感和距離衰減。')
                : l('Positional audio is only available for built-in sounds.', '定位音效仅支持内置音效。', '定位音效僅支援內建音效。')} onCheckedChange={(positional) => { if (sound && 'id' in sound) change({ sound: { ...sound, positional } }) }} />
              <SoundPreviewButton sound={sound} file={customFile} />
              {sound && <span className="fl-sound-mode"><SegmentedControl ariaLabel={l('Sound source', '音效来源', '音效來源')} value={'file' in sound ? 'custom' : 'builtin'} options={[{ value: 'builtin', label: l('Built-in', '内置', '內建') }, { value: 'custom', label: l('Custom', '自定义', '自訂') }]} onValueChange={(value) => change({ sound: value === 'custom' ? { file: 'custom-alert.mp3' } : { id: 1, volume: 300 } })} /></span>}
            </div>
            {sound && ('id' in sound
              ? <BuiltinSound sound={sound} onChange={(next) => change({ sound: next })} />
              : <div className="fl-sound-controls">
                  <TextInput aria-label={l('Relative sound path', '音效相对路径', '音效相對路徑')} value={sound.file} maxLength={240} onChange={(event) => change({ sound: { ...sound, file: event.target.value } })} />
                  <Switch label={l('Optional', '可选', '可選')} checked={!!sound.optional} onCheckedChange={(optional) => change({ sound: { ...sound, optional } })} />
                  <Switch label={l('Fallback', '备用音效', '備用音效')} checked={!!sound.fallback} onCheckedChange={(checked) => change({ sound: { ...sound, fallback: checked ? { id: 1, volume: 300 } : undefined } })} />
                  {sound.fallback && <BuiltinSound sound={sound.fallback} onChange={(fallback) => change({ sound: { ...sound, fallback } })} />}
                  <label className="fl-sound-upload">
                    <input type="file" accept="audio/mpeg,audio/wav,audio/ogg" aria-label={l('Upload sound', '上传音效', '上傳音效')} onChange={(event) => store.setRuleSound(rule.id, event.target.files?.[0])} />
                    <span className="fl-btn fl-btn-sm fl-btn-default"><Upload />{l('Upload sound', '上传音效', '上傳音效')}</span>
                    <span className="fl-sound-file">{customFile?.name || sound.file}</span>
                  </label>
                </div>)}
          </div>
        </div>
      </Disclosure>
    </div>
  </div>
}
