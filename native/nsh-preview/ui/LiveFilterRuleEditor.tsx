import { InterfaceDialog as Dialog } from './interfaceScale'
import { cleanup, computed, effect, host, List, Scroll, signal, Sound, Text, View, type ViewRef } from 'nsh'
import { Button } from 'nsh/base'
import { filterRuleCommandKeywords } from '@/components/market/currency/filter/shared/commandSearch'
import { canonicalEffects, colorLabel, describeEffects, hex, itemLabelOf, rgba, shapeLabel, stripPreset } from '@/components/market/currency/filter/shared/effects'
import { formatAnnulmentInExalted, isFilterPriceRangeInverted, type FilterPriceRates } from '@/components/market/currency/filter/shared/priceRange'
import { filterPriceUnitLabel, rulePurpose } from '@/components/market/currency/filter/shared/ruleDescription'
import { ruleMatchConditions } from '@/components/market/currency/filter/shared/ruleMatchConditions'
import { rulesHelpLabel } from '@/components/market/currency/filter/shared/rulesHelp'
import { rulesPrimerContent } from '@/components/market/currency/filter/shared/rulesPrimer'
import { inspectBaseline } from '@/engine/filterPlanBaseline'
import { FILTER_BUILTIN_SOUND_COUNT, FILTER_BUILTIN_SOUND_MAX_VOLUME, FILTER_EFFECT_COLORS, FILTER_ICON_SHAPES, filterPlanRates, validateFilterSoundPath } from '@/engine/filterPlanConfig'
import { createFilterRule } from '@/engine/filterPlanDefaults'
import type { CurrencyMarketSnapshot } from '@/types/currencyMarket'
import type { FilterColor, FilterDropKey, FilterDropOperator, FilterEffects, FilterPlanItem, FilterPlanRule, FilterPriceBound, FilterRarity, FilterSound } from '@/types/filterPlan'
import { Action, Caption, EditField, Field, row } from './controls'
import type { Translate } from './editors'
import { updateNativeFilterRule } from './liveFilterCatalog'
import { LiveFilterCommandPalette, type LiveFilterCommand, type LiveFilterPalette } from './LiveFilterCommandPalette'
import { LiveFilterDropPreview } from './LiveFilterDropPreview'
import { LiveFilterItemPicker } from './LiveFilterItemPicker'
import { LiveFilterRuleList } from './LiveFilterRuleList'
import { LiveFilterRulesHelp } from './LiveFilterRulesHelp'
import { focusRing } from './WorkbenchShell'

const priceUnits = ['exalted', 'chaos', 'annulment', 'divine'] as const
const dropOperators = ['>=', '>', '=', '<', '<='] as const
const rarities = ['Normal', 'Magic', 'Rare', 'Unique'] as const
const soundIds = Array.from({ length: FILTER_BUILTIN_SOUND_COUNT }, (_, index) => index + 1)

const numericInput = (text: string) => text.trim() ? Number(text) : undefined

function EffectPresets(props: { base: string | null; catalog: FilterPlanItem[]; effects: FilterEffects; apply: (effects: FilterEffects) => void; t: Translate; locked: boolean }) {
  const { t } = props
  const open = signal(false)
  const query = signal('')
  const localize = (en: string, cn: string, tw?: string) => t(en, cn, tw ?? cn, en)
  const entries = computed(() => {
    if (!open() || props.base === null) return []
    return inspectBaseline(props.base, props.catalog).presets.map(preset => {
      const effects = stripPreset(preset)
      const title = describeEffects(localize, effects)
      const sources = (preset.sourceItemIds ?? []).map(id => itemLabelOf(props.catalog, id))
      return { id: preset.id, title, effects, sources }
    })
  })
  const filtered = computed(() => {
    const search = query().trim().toLocaleLowerCase()
    return entries().filter(item => item.title.toLocaleLowerCase().includes(search) ||
      item.sources.some(source => source.toLocaleLowerCase().includes(search)))
  })
  return <View style={{ gap: 6 }}>
    <View style={row}>
      <Action label={open() ? t('Close presets', '关闭预设', '關閉預設', '프리셋 닫기') : t('Choose effect preset', '选择特效预设', '選擇特效預設', '효과 프리셋 선택')}
        disabled={props.locked || props.base === null} selected={open()} onPress={() => { query.set(''); open.set(!open()) }} />
      <If when={props.base === null}>
        <Caption value={t('Choose a base filter to reuse its effects.', '选择底滤后可套用其特效。', '選擇底濾後可套用其特效。', '기본 필터를 선택하면 효과를 사용할 수 있습니다.')} />
      </If>
    </View>
    <If when={open() && props.base !== null}>
      <Field label={t('Filter effect presets', '筛选特效预设', '篩選特效預設', '효과 프리셋 검색')} value={query()} onChange={query.set} disabled={props.locked} />
      <If when={filtered().length}>
        <List each={filtered()} keyExtractor={item => item.id} estimatedItemSize={62} style={{ height: 188 }}>
          {(item: () => ReturnType<typeof filtered>[number]) => <View style={{ gap: 2 }}>
            <Action label={item().title} selected={canonicalEffects(item().effects) === canonicalEffects(props.effects)} disabled={props.locked}
              onPress={() => { props.apply(item().effects); open.set(false) }} />
            <Caption value={item().sources.length > 1 ? t(`From ${item().sources.length} items`, `来自 ${item().sources.length} 个物品`, `來自 ${item().sources.length} 個物品`, `아이템 ${item().sources.length}개에서 가져옴`)
              : item().sources[0] ?? t('Fixed effects', '固定特效', '固定特效', '고정 효과')} />
          </View>}
        </List>
      </If>
      <If when={!filtered().length}>
        <Caption value={entries().length ? t('No presets match the search.', '没有匹配的预设。', '沒有相符的預設。', '일치하는 프리셋이 없습니다.')
          : t('No presets in the current base filter.', '当前底滤没有可用预设。', '目前底濾沒有可用預設。', '현재 기본 필터에 프리셋이 없습니다.')} />
      </If>
    </If>
  </View>
}

interface LocalSoundPreview { name: string; audio: string }

function DropSoundPreview(props: { ruleId: string; id?: number; volume?: number; t: Translate; locked: boolean }) {
  const { t } = props
  const active = signal<'builtin' | 'local' | null>(null)
  const failed = signal<'builtin' | 'local' | null>(null)
  const local = signal<LocalSoundPreview | null>(null)
  const picking = signal(false)
  let request = 0
  let mounted = true
  let playing: Awaited<ReturnType<typeof Sound.load>> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function stop() {
    request++
    clearTimeout(timer)
    timer = undefined
    playing?.stop()
    playing?.dispose()
    playing = undefined
    active.set(null)
  }
  effect(() => {
    props.ruleId
    local.set(null)
  })
  effect(() => {
    props.ruleId
    props.id
    props.volume
    stop()
    failed.set(null)
  })
  cleanup(() => { mounted = false; stop() })

  async function pick() {
    if (props.locked || picking()) return
    stop()
    const current = request
    picking.set(true)
    failed.set(null)
    try {
      const choice = await host.call<LocalSoundPreview | null>('liveFilter.pickSoundPreview', null, { timeout: 0 })
      if (current === request && choice) local.set(choice)
    } catch {
      if (current === request) failed.set('local')
    } finally {
      if (mounted) picking.set(false)
    }
  }

  async function toggle(source: 'builtin' | 'local') {
    if (active() === source) { stop(); return }
    if (props.locked || picking()) return
    const file = local()
    const { id, volume } = props
    if (source === 'local' ? !file : id === undefined || volume === undefined) return
    stop()
    const current = request
    failed.set(null)
    active.set(source)
    try {
      const audio = source === 'local' ? file!.audio : await host.call<string>('liveFilter.soundPreviewAudio', { id })
      if (current !== request) return
      const sound = await Sound.load(source === 'local' ? audio : Uint8Array.from(atob(audio), byte => byte.charCodeAt(0)))
      if (current !== request) { sound.dispose(); return }
      playing = sound
      sound.play({ volume: source === 'local' ? 1 : volume! / FILTER_BUILTIN_SOUND_MAX_VOLUME })
      timer = setTimeout(stop, sound.duration * 1000 + 100)
    } catch {
      if (current !== request) return
      stop()
      failed.set(source)
    }
  }

  return <View style={{ gap: 4 }}>
    <View style={row}>
      <If when={props.id !== undefined}>
        <Action label={active() === 'builtin' ? t('Stop sound preview', '停止试听', '停止試聽', '미리 듣기 중지')
          : t('Preview sound', '试听音效', '試聽音效', '소리 미리 듣기')}
          disabled={picking() || (props.locked && active() !== 'builtin')} onPress={() => void toggle('builtin')} />
      </If>
      <Action label={t('Choose local sound…', '选择本地音效…', '選擇本機音效…', '로컬 소리 선택…')}
        disabled={props.locked || picking()} onPress={() => void pick()} />
      <If when={local()}>
        <Action label={active() === 'local' ? t('Stop local sound preview', '停止本地音效试听', '停止本機音效試聽', '로컬 소리 미리 듣기 중지')
          : t('Preview local sound', '试听本地音效', '試聽本機音效', '로컬 소리 미리 듣기')}
          disabled={picking() || (props.locked && active() !== 'local')} onPress={() => void toggle('local')} />
        <Caption value={local()?.name ?? ''} />
      </If>
    </View>
    <If when={failed() === 'builtin'}><Caption value={t('Could not play the built-in sound.', '无法播放内置音效。', '無法播放內建音效。', '내장 소리를 재생할 수 없습니다.')} /></If>
    <If when={failed() === 'local'}><Caption value={t('Could not preview this file. Choose a WAV, MP3, or Ogg Vorbis sound (up to 5 seconds and 8 MiB).', '无法试听此文件。请选择不超过 5 秒和 8 MiB 的 WAV、MP3 或 Ogg Vorbis 音效。', '無法試聽此檔案。請選擇不超過 5 秒和 8 MiB 的 WAV、MP3 或 Ogg Vorbis 音效。', '이 파일을 재생할 수 없습니다. 5초 및 8 MiB 이하의 WAV, MP3 또는 Ogg Vorbis 소리를 선택하세요.')} /></If>
  </View>
}

type BuiltinDropSound = Extract<FilterSound, { id: number }>

function BuiltinSoundFields(props: {
  ruleId: string; sound?: BuiltinDropSound; change: (sound?: BuiltinDropSound) => void; t: Translate; locked: boolean; fallback?: boolean;
}) {
  const { t } = props
  const volume = computed(() => props.sound?.volume)
  const volumeInput = signal('')
  const invalidVolume = signal(false)
  const pickerOpen = signal(false)
  const idLabel = props.fallback ? t('Fallback sound ID', '备用音效编号', '備用音效編號', '대체 소리 번호')
    : t('Sound ID', '音效编号', '音效編號', '소리 번호')
  const volumeLabel = props.fallback ? t('Fallback sound volume (0–300)', '备用音效音量（0–300）', '備用音效音量（0–300）', '대체 소리 볼륨 (0–300)')
    : t('Sound volume (0–300)', '音效音量（0–300）', '音效音量（0–300）', '소리 볼륨 (0–300)')
  effect(() => {
    props.ruleId
    volumeInput.set(String(volume() ?? ''))
    invalidVolume.set(false)
  })
  effect(() => {
    props.ruleId
    pickerOpen.set(false)
  })

  function applyVolume() {
    const current = props.sound
    if (props.locked || !current) return
    const value = volumeInput().trim()
    const next = Number(value)
    const invalid = !/^\d+$/.test(value) || next > FILTER_BUILTIN_SOUND_MAX_VOLUME
    invalidVolume.set(invalid)
    if (!invalid) props.change({ ...current, volume: next })
  }

  return <View style={{ gap: 6 }}>
    <View style={row}>
      <Action label={props.fallback ? t('Fallback sound enabled', '启用备用音效', '啟用備用音效', '대체 소리 사용')
        : t('Built-in drop sound enabled', '启用内置掉落音效', '啟用內建掉落音效', '내장 드롭 소리 사용')}
        selected={!!props.sound} disabled={props.locked} onPress={() => {
          pickerOpen.set(false)
          props.change(props.sound ? undefined : { id: 1, volume: FILTER_BUILTIN_SOUND_MAX_VOLUME })
        }} />
      <If when={props.sound}>
        <Action label={`${idLabel}: ${props.sound?.id}`} accessibilityLabel={idLabel} selected={pickerOpen()} disabled={props.locked}
          onPress={() => pickerOpen.set(!pickerOpen())} />
        <Action label={props.fallback ? t('Positional fallback sound', '备用定位音效', '備用定位音效', '위치 기반 대체 소리')
          : t('Positional sound', '定位音效', '定位音效', '위치 기반 소리')} selected={!!props.sound?.positional} disabled={props.locked}
          onPress={() => {
            const current = props.sound
            if (current) props.change({ ...current, positional: !current.positional })
          }} />
        <View style={{ flexGrow: 1, minWidth: 145, gap: 4 }}>
          <Caption value={volumeLabel} />
          <Field label={volumeLabel} value={volumeInput()} onChange={volumeInput.set} onSubmit={applyVolume} disabled={props.locked} />
        </View>
        <Action label={props.fallback ? t('Apply fallback sound volume', '应用备用音效音量', '套用備用音效音量', '대체 소리 볼륨 적용')
          : t('Apply sound volume', '应用音效音量', '套用音效音量', '소리 볼륨 적용')} onPress={applyVolume} disabled={props.locked} />
      </If>
    </View>
    <If when={props.sound && pickerOpen()}>
      <View style={row}>
        {soundIds.map(id => <Action label={String(id)} accessibilityLabel={`${idLabel}: ${id}`} selected={props.sound?.id === id} disabled={props.locked}
          onPress={() => {
            const current = props.sound
            if (current) props.change({ ...current, id })
            pickerOpen.set(false)
          }} />)}
      </View>
    </If>
    <If when={invalidVolume()}>
      <Caption value={t('Enter a whole number from 0 to 300 for sound volume.', '音效音量请输入 0 到 300 的整数。', '音效音量請輸入 0 到 300 的整數。', '소리 볼륨은 0~300 사이의 정수로 입력하세요.')} />
    </If>
  </View>
}

function DropSoundField(props: { rule: FilterPlanRule; change: (sound?: FilterSound) => void; t: Translate; locked: boolean }) {
  const { t } = props
  const sound = computed(() => props.rule.effects.sound)
  const builtin = computed(() => {
    const value = sound()
    return value && 'id' in value ? value : undefined
  })
  const custom = computed(() => {
    const value = sound()
    return value && 'file' in value ? value : undefined
  })
  const soundPath = computed(() => custom()?.file ?? '')
  const soundPathInput = signal('')
  const invalidSoundPath = signal(false)
  const pathLabel = t('Relative sound path', '音效相对路径', '音效相對路徑', '소리 상대 경로')
  effect(() => {
    props.rule.id
    soundPathInput.set(soundPath())
    invalidSoundPath.set(false)
  })

  function applySoundPath() {
    if (props.locked) return
    let file: string
    try {
      file = validateFilterSoundPath(soundPathInput())
    } catch {
      invalidSoundPath.set(true)
      return
    }
    invalidSoundPath.set(false)
    props.change({ ...custom(), file })
  }

  return <View style={{ gap: 6 }}>
    <BuiltinSoundFields ruleId={props.rule.id} sound={builtin()} change={props.change} t={t} locked={props.locked || !!custom()} />
    <DropSoundPreview ruleId={props.rule.id} id={builtin()?.id} volume={builtin()?.volume} t={t} locked={props.locked} />
    <Caption value={pathLabel} />
    <View style={row}>
      <Field label={pathLabel} value={soundPathInput()} onChange={value => { soundPathInput.set(value); invalidSoundPath.set(false) }}
        onSubmit={applySoundPath} disabled={props.locked} />
      <Action label={t('Apply custom sound', '应用自定义音效', '套用自訂音效', '사용자 지정 소리 적용')} onPress={applySoundPath} disabled={props.locked} />
      <If when={custom()}>
        <Action label={t('Optional custom sound', '可选自定义音效', '選用自訂音效', '선택적 사용자 지정 소리')}
          selected={!!custom()?.optional} disabled={props.locked} onPress={() => {
            const current = custom()
            if (current) props.change({ ...current, optional: !current.optional })
          }} />
        <Action label={t('Remove custom sound', '移除自定义音效', '移除自訂音效', '사용자 지정 소리 제거')}
          disabled={props.locked} onPress={() => props.change(undefined)} />
      </If>
    </View>
    <If when={invalidSoundPath()}>
      <Caption value={t('Enter a valid relative sound path (up to 240 characters).', '请输入有效的音效相对路径（最多 240 个字符）。', '請輸入有效的音效相對路徑（最多 240 個字元）。', '올바른 소리 상대 경로를 입력하세요(최대 240자).')} />
    </If>
    <If when={custom()}>
      <BuiltinSoundFields ruleId={props.rule.id} sound={custom()?.fallback} fallback t={t} locked={props.locked}
        change={fallback => {
          const current = custom()
          if (current) props.change({ ...current, fallback })
        }} />
    </If>
  </View>
}

function ColorField(props: { rule: FilterPlanRule; field: 'text' | 'border' | 'background'; change: (color?: FilterColor) => void; t: Translate; locked: boolean }) {
  const { t } = props
  const color = computed(() => props.rule.effects[props.field])
  const ruleId = computed(() => props.rule.id)
  const rgb = signal('')
  const opacity = signal('')
  const error = signal('')
  const labels = {
    text: {
      enabled: t('Text color enabled', '启用文字颜色', '啟用文字顏色', '글자 색상 사용'),
      rgb: t('Text color (hex)', '文字颜色（十六进制）', '文字顏色（十六進位）', '글자 색상 (16진수)'),
      opacity: t('Text opacity (0–255)', '文字不透明度（0–255）', '文字不透明度（0–255）', '글자 불투명도 (0–255)'),
      apply: t('Apply text color', '应用文字颜色', '套用文字顏色', '글자 색상 적용'),
      badOpacity: t('Enter a whole number from 0 to 255 for text opacity.', '文字不透明度请输入 0 到 255 的整数。', '文字不透明度請輸入 0 到 255 的整數。', '글자 불투명도는 0~255 사이의 정수로 입력하세요.'),
    },
    border: {
      enabled: t('Border color enabled', '启用边框颜色', '啟用邊框顏色', '테두리 색상 사용'),
      rgb: t('Border color (hex)', '边框颜色（十六进制）', '邊框顏色（十六進位）', '테두리 색상 (16진수)'),
      opacity: t('Border opacity (0–255)', '边框不透明度（0–255）', '邊框不透明度（0–255）', '테두리 불투명도 (0–255)'),
      apply: t('Apply border color', '应用边框颜色', '套用邊框顏色', '테두리 색상 적용'),
      badOpacity: t('Enter a whole number from 0 to 255 for border opacity.', '边框不透明度请输入 0 到 255 的整数。', '邊框不透明度請輸入 0 到 255 的整數。', '테두리 불투명도는 0~255 사이의 정수로 입력하세요.'),
    },
    background: {
      enabled: t('Background color enabled', '启用背景颜色', '啟用背景顏色', '배경 색상 사용'),
      rgb: t('Background color (hex)', '背景颜色（十六进制）', '背景顏色（十六進位）', '배경 색상 (16진수)'),
      opacity: t('Background opacity (0–255)', '背景不透明度（0–255）', '背景不透明度（0–255）', '배경 불투명도 (0–255)'),
      apply: t('Apply background color', '应用背景颜色', '套用背景顏色', '배경 색상 적용'),
      badOpacity: t('Enter a whole number from 0 to 255 for background opacity.', '背景不透明度请输入 0 到 255 的整数。', '背景不透明度請輸入 0 到 255 的整數。', '배경 불투명도는 0~255 사이의 정수로 입력하세요.'),
    },
  }[props.field]
  effect(() => {
    ruleId()
    const value = color()
    rgb.set(hex(value) ?? '')
    opacity.set(String(value?.[3] ?? 255))
    error.set('')
  })

  function apply() {
    if (props.locked || !color()) return
    const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(rgb().trim())
    if (!match) {
      error.set(t('Enter six hexadecimal digits, for example #ff40ff.', '请输入六位十六进制颜色，例如 #ff40ff。', '請輸入六位十六進位色碼，例如 #ff40ff。', '예: #ff40ff처럼 6자리 16진수 색상을 입력하세요.'))
      return
    }
    const alphaText = opacity().trim()
    const alpha = Number(alphaText)
    if (!/^\d{1,3}$/.test(alphaText) || alpha > 255) {
      error.set(labels.badOpacity)
      return
    }
    props.change([parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16), alpha])
  }

  return <View style={{ gap: 6 }}>
    <View style={row}>
      <Action label={labels.enabled} selected={!!color()} disabled={props.locked}
        onPress={() => props.change(color() ? undefined : [255, 255, 255, 255])} />
      <If when={color()}>
        <View style={{ width: 24, height: 24, backgroundColor: '#191b16', borderWidth: 1, borderColor: '#57523f', borderRadius: 4, overflow: 'hidden' }}>
          <View style={{ flex: 1, backgroundColor: rgba(color()) }} />
        </View>
        <View style={{ flexGrow: 1, minWidth: 145, gap: 4 }}>
          <Caption value={labels.rgb} />
          <Field label={labels.rgb} value={rgb()} onChange={rgb.set} onSubmit={apply} disabled={props.locked} />
        </View>
        <View style={{ flexGrow: 1, minWidth: 145, gap: 4 }}>
          <Caption value={labels.opacity} />
          <Field label={labels.opacity} value={opacity()} onChange={opacity.set} onSubmit={apply} disabled={props.locked} />
        </View>
        <Action label={labels.apply} onPress={apply} disabled={props.locked} />
      </If>
    </View>
    <If when={error()}><Caption value={error()} /></If>
  </View>
}

function BeamField(props: { beam: FilterEffects['beam']; change: (beam: FilterEffects['beam']) => void; t: Translate; locked: boolean }) {
  const { t } = props
  const colorHeading = t('Beam color', '光柱颜色', '光柱顏色', '광선 색상')
  const label = (color: string) => colorLabel((en, cn, tw) => t(en, cn, tw ?? cn, en), color)
  function set(patch: Partial<NonNullable<FilterEffects['beam']>>) {
    if (props.beam) props.change({ ...props.beam, ...patch })
  }
  return <View style={{ gap: 6 }}>
    <View style={row}>
      <Action label={t('Beam enabled', '启用光柱', '啟用光柱', '광선 사용')} selected={!!props.beam} disabled={props.locked}
        onPress={() => props.change(props.beam ? undefined : { color: 'White' })} />
      <If when={props.beam}>
        <Action label={t('Persistent', '持续光柱', '持續光柱', '지속 광선')} selected={!props.beam?.temporary} disabled={props.locked}
          onPress={() => set({ temporary: false })} />
        <Action label={t('Temporary', '临时光柱', '臨時光柱', '임시 광선')} selected={!!props.beam?.temporary} disabled={props.locked}
          onPress={() => set({ temporary: true })} />
      </If>
    </View>
    <If when={props.beam}>
      <Caption value={colorHeading} />
      <View style={row}>
        {FILTER_EFFECT_COLORS.map(color => <Action label={label(color)} accessibilityLabel={`${colorHeading}: ${label(color)}`}
          selected={props.beam?.color === color} disabled={props.locked} onPress={() => set({ color })} />)}
      </View>
    </If>
  </View>
}

function MinimapIconField(props: { icon: FilterEffects['icon']; change: (icon: FilterEffects['icon']) => void; t: Translate; locked: boolean }) {
  const { t } = props
  const picker = signal<'color' | 'shape' | null>(null)
  const colorHeading = t('Icon color', '图标颜色', '圖示顏色', '아이콘 색상')
  const shapeHeading = t('Icon shape', '图标形状', '圖示形狀', '아이콘 모양')
  const sizeHeading = t('Icon size', '图标大小', '圖示大小', '아이콘 크기')
  const localize = (en: string, cn: string, tw?: string) => t(en, cn, tw ?? cn, en)
  function set(patch: Partial<NonNullable<FilterEffects['icon']>>) {
    if (props.icon) props.change({ ...props.icon, ...patch })
    picker.set(null)
  }
  return <View style={{ gap: 6 }}>
    <View style={row}>
      <Action label={t('Minimap icon enabled', '启用小地图图标', '啟用小地圖圖示', '미니맵 아이콘 사용')} selected={!!props.icon} disabled={props.locked}
        onPress={() => {
          picker.set(null)
          props.change(props.icon ? undefined : { size: 1, color: 'Yellow', shape: 'Circle' })
        }} />
      <If when={props.icon}>
        <Action label={`${colorHeading}: ${colorLabel(localize, props.icon?.color)}`} accessibilityLabel={colorHeading}
          selected={picker() === 'color'} disabled={props.locked} onPress={() => picker.set(picker() === 'color' ? null : 'color')} />
        <Action label={`${shapeHeading}: ${shapeLabel(localize, props.icon?.shape)}`} accessibilityLabel={shapeHeading}
          selected={picker() === 'shape'} disabled={props.locked} onPress={() => picker.set(picker() === 'shape' ? null : 'shape')} />
        <Caption value={sizeHeading} />
        {[0, 1, 2].map(size => <Action label={String(size)} accessibilityLabel={`${sizeHeading}: ${size}`}
          selected={props.icon?.size === size} disabled={props.locked} onPress={() => set({ size })} />)}
      </If>
    </View>
    <If when={props.icon && picker() === 'color'}>
      <View style={row}>
        {FILTER_EFFECT_COLORS.map(color => <Action label={colorLabel(localize, color)} accessibilityLabel={`${colorHeading}: ${colorLabel(localize, color)}`}
          selected={props.icon?.color === color} disabled={props.locked} onPress={() => set({ color })} />)}
      </View>
    </If>
    <If when={props.icon && picker() === 'shape'}>
      <View style={row}>
        {FILTER_ICON_SHAPES.map(shape => <Action label={shapeLabel(localize, shape)} accessibilityLabel={`${shapeHeading}: ${shapeLabel(localize, shape)}`}
          selected={props.icon?.shape === shape} disabled={props.locked} onPress={() => set({ shape })} />)}
      </View>
    </If>
  </View>
}

function PriceBoundField(props: { label: string; applyLabel: string; value?: FilterPriceBound; rates: FilterPriceRates;
  change: (point?: FilterPriceBound) => void; t: Translate; locked: boolean }) {
  const { t } = props
  const conversion = computed(() => formatAnnulmentInExalted(props.value, props.rates))
  return <View style={{ gap: 4 }}>
    <EditField label={props.label} value={props.value?.value.toString() ?? ''} disabled={props.locked}
      applyLabel={props.applyLabel}
      validate={text => {
        const value = numericInput(text)
        if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER)) {
          return t('Enter a valid non-negative price.', '请输入有效的非负价格。', '請輸入有效的非負價格。', '유효한 0 이상의 가격을 입력하세요.')
        }
      }}
      apply={text => {
        const value = numericInput(text)
        props.change(value === undefined ? undefined : { value, unit: props.value?.unit ?? 'exalted' })
      }} />
    <View style={row}>
      {priceUnits.map(unit => <Action label={filterPriceUnitLabel(unit, t)} accessibilityLabel={`${props.label} · ${filterPriceUnitLabel(unit, t)}`}
        disabled={props.locked || !props.value} selected={props.value?.unit === unit}
        onPress={() => { if (props.value) props.change({ ...props.value, unit }) }} />)}
    </View>
    <If when={conversion() !== undefined}>
      <View tooltip={t('Converted at the current market rate', '按当前行情折算', '按目前行情折算', '현재 시세로 환산')}>
        <Caption value={`≈ ${conversion()} ${t('exalted', '崇高石', '崇高石', '엑잘티드')}`} />
      </View>
    </If>
  </View>
}

function DropConditions(props: { rule: FilterPlanRule; change: (patch: Partial<FilterPlanRule>) => void; t: Translate; locked: boolean }) {
  const { t } = props
  const dropKeys = {
    stackSize: t('Stack size', '堆叠数量', '堆疊數量', '중첩 수량'), itemLevel: t('Item level', '物品等级', '物品等級', '아이템 레벨'),
    sockets: t('Sockets', '插槽数量', '插槽數量', '홈 수'), unidentifiedTier: t('Unidentified tier', '未鉴定阶级', '未鑑定階級', '미확인 등급'),
  }
  function setDrop(key: FilterDropKey, condition: NonNullable<FilterPlanRule['drop'][FilterDropKey]>) {
    props.change({ drop: { ...props.rule.drop, [key]: condition } })
  }
  function setClause(key: FilterDropKey, index: number, patch: { op?: FilterDropOperator; value?: number }) {
    const condition = props.rule.drop[key]
    if (!condition) return
    setDrop(key, { ...condition, clauses: condition.clauses.map((clause, i) => i === index ? { ...clause, ...patch } : clause) })
  }
  return <View style={{ gap: 10 }}>
    <View style={row}>
      <Action label={t('Rarity condition', '稀有度条件', '稀有度條件', '희귀도 조건')} selected={props.rule.rarity?.enabled} disabled={props.locked}
        onPress={() => props.change({ rarity: { value: props.rule.rarity?.value ?? 'Rare', enabled: !props.rule.rarity?.enabled } })} />
      {rarities.map((value: FilterRarity) => <Action label={value} selected={props.rule.rarity?.value === value}
        disabled={props.locked || !props.rule.rarity?.enabled} onPress={() => props.change({ rarity: { enabled: true, value } })} />)}
    </View>
    {(Object.keys(dropKeys) as FilterDropKey[]).map(key => {
      const condition = () => props.rule.drop[key]
      const initial = () => ({ op: '>=' as const, value: key === 'sockets' ? 0 : 1 })
      return <View style={{ gap: 4 }}>
        <View style={row}>
          <Action label={dropKeys[key]} selected={condition()?.enabled} disabled={props.locked}
            onPress={() => setDrop(key, { enabled: !condition()?.enabled, clauses: condition()?.clauses.length ? condition()!.clauses : [initial()] })} />
          <If when={condition()?.enabled}>
            <Action label={t('Add second clause', '添加第二个条件', '新增第二個條件', '두 번째 조건 추가')}
              disabled={props.locked || condition()?.clauses.length === 2} onPress={() => setDrop(key, { enabled: true, clauses: [...condition()!.clauses, initial()] })} />
            <If when={condition()?.clauses.length === 2}>
              <Action label={t('Remove second clause', '移除第二个条件', '移除第二個條件', '두 번째 조건 제거')}
                disabled={props.locked} onPress={() => setDrop(key, { enabled: true, clauses: condition()!.clauses.slice(0, 1) })} />
            </If>
          </If>
        </View>
        <If when={condition()?.enabled}>
          {[0, 1].map(index => <If when={condition()?.clauses[index]}>
            <View style={row}>
              {dropOperators.map(op => <Action label={op} accessibilityLabel={`${dropKeys[key]} ${index + 1} · ${op}`}
                disabled={props.locked} selected={condition()?.clauses[index]?.op === op} onPress={() => setClause(key, index, { op })} />)}
              <EditField label={`${dropKeys[key]} ${index + 1}`} value={condition()?.clauses[index]?.value.toString() ?? ''}
                disabled={props.locked} applyLabel={t('Apply drop value', '应用掉落数值', '套用掉落數值', '드롭 값 적용')}
                apply={text => setClause(key, index, { value: numericInput(text) ?? Number.NaN })} />
            </View>
          </If>)}
        </If>
      </View>
    })}
  </View>
}

export function LiveFilterRuleEditor(props: {
  rules: FilterPlanRule[]; catalog: FilterPlanItem[]; quote?: CurrencyMarketSnapshot; base: string | null;
  onChange: (rules: FilterPlanRule[]) => void; t: Translate; locked: boolean;
  palette: LiveFilterPalette; commands: readonly LiveFilterCommand[];
  onPickerChange: (open: boolean) => void; rulesHelpOpen: boolean; onRulesHelpChange: (open: boolean) => void;
  renderGuide?: (reviewRules: () => void) => JSX.Element;
}) {
  const { t } = props
  const primer = computed(() => rulesPrimerContent(t))
  const selected = signal('')
  const picking = signal<{ id: string; items?: FilterPlanRule['items'] } | null>(null)
  const pickLabel = () => t('Choose items', '选择物品', '選擇物品', '아이템 선택')
  function closePicker() {
    picking.set(null)
    props.onPickerChange(false)
  }
  cleanup(() => { if (picking()) props.onPickerChange(false) })
  let rulesHelpButton: ViewRef | undefined
  let rulePrimer: ViewRef | undefined
  let matchingSection: ViewRef | undefined
  let dropSection: ViewRef | undefined
  let appearanceSection: ViewRef | undefined
  cleanup(() => { if (props.rulesHelpOpen) props.onRulesHelpChange(false) })
  const rates = computed(() => filterPlanRates(props.quote))
  const rule = computed(() => props.rules.find(entry => entry.id === selected()) ?? props.rules[0])
  const conditions = computed(() => {
    const current = rule()
    return current ? ruleMatchConditions(current) : null
  })
  const canToggleItems = () => !props.locked && !!conditions()?.hasItems && !conditions()?.itemLocked
  const canTogglePrice = () => !props.locked && !!conditions()?.hasPrice && !conditions()?.priceLocked
  const canAddRule = () => !props.locked && props.rules.length < 500
  function openPicker() {
    const current = rule()
    if (!current || props.locked) return
    picking.set({ id: current.id })
    props.onPickerChange(true)
  }
  const invertedPriceRange = computed(() => {
    const price = rule()?.price
    return !!price && isFilterPriceRangeInverted(price, rates())
  })
  const index = () => props.rules.findIndex(entry => entry.id === rule()?.id)
  const commands = computed((): LiveFilterCommand[] => {
    const entries = [...props.commands]
    const rules = t('Rules', '规则', '規則', '규칙')
    if (canAddRule()) entries.push({ id: 'add-rule', label: t('Add rule', '新增规则', '新增規則', '규칙 추가'), group: rules, run: add })
    if (rule()) entries.push({ id: 'pick', group: rules, run: openPicker,
      label: t('Pick items for current rule', '为当前规则选择物品', '為目前規則選擇物品', '현재 규칙의 아이템 선택') })
    const jump = t('Jump to rule', '跳转到规则', '跳至規則', '규칙으로 이동')
    for (const rule of props.rules) {
      entries.push({ id: `goto-${rule.id}`, label: `${jump}：${rule.name}`, group: jump,
        keywords: filterRuleCommandKeywords(rule), run: () => selected.set(rule.id) })
    }
    return entries
  })
  function update(patch: Partial<FilterPlanRule>) {
    const id = rule()?.id
    props.onChange(props.rules.map(entry => entry.id === id ? updateNativeFilterRule(entry, patch) : entry))
  }
  function move(id: string | undefined, to: number) {
    const from = props.rules.findIndex(entry => entry.id === id)
    if (props.locked || from < 0 || to < 0 || to >= props.rules.length || from === to) return
    const active = rule()
    const rules = [...props.rules]
    const moved = rules[from]
    rules[from] = rules[to]
    rules[to] = moved
    if (active) selected.set(active.id)
    props.onChange(rules)
  }
  function add() {
    if (!canAddRule()) return
    const next = createFilterRule(crypto.randomUUID(), t('New rule', '新规则', '新規則', '새 규칙'))
    props.onChange([...props.rules, next])
    selected.set(next.id)
  }
  function remove() {
    const at = index()
    if (at < 0) return
    const next = props.rules.filter((_, i) => i !== at)
    props.onChange(next)
    selected.set((next[at] ?? next[at - 1])?.id ?? '')
  }
  function setPrice(bound: 'min' | 'max', value?: FilterPriceBound) {
    const price = rule()?.price
    if (price) update({ price: { ...price, [bound]: value } })
  }
  function toggleCondition(condition: 'items' | 'price') {
    const current = rule()
    if (!current || !(condition === 'items' ? canToggleItems() : canTogglePrice())) return
    update({ [condition]: { ...current[condition], enabled: !current[condition].enabled } })
  }
  return <View style={{ flex: 1, minHeight: 0 }}>
    <If when={picking()}>
      <Dialog open role="dialog" accessibilityLabel={pickLabel()} animation="none" closeOnBackdropPress={false}
        onOpenChange={({ open }) => { if (!open) closePicker() }} backdropStyle={{ backgroundColor: '#030504b8' }}
        style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: '100%', maxWidth: 900, maxHeight: '92%', padding: 16, gap: 10, backgroundColor: '#151713', borderWidth: 1, borderColor: '#5c5138' }}>
          <View style={row}>
            <Caption value={pickLabel() + ' · ' + rule()?.name} />
            <Action label={t('Apply selection', '应用选择', '套用選擇', '선택 적용')} disabled={props.locked || picking()?.id !== rule()?.id} onPress={() => {
              const draft = picking(), current = rule()
              if (!draft || !current || draft.id !== current.id || props.locked) return
              if (draft.items) update({ items: draft.items })
              closePicker()
            }} />
            <Action label={t('Cancel', '取消', '取消', '취소')} onPress={closePicker} />
          </View>
          <Scroll style={{ flexShrink: 1 }}>
            <LiveFilterItemPicker ids={picking()?.items?.ids ?? rule()?.items.ids ?? []} catalog={props.catalog} t={t} locked={props.locked}
              onChange={ids => {
                const draft = picking(), current = rule()
                if (!draft || !current || draft.id !== current.id) return
                const items = draft.items ?? current.items
                picking.set({ id: draft.id, items: { ids, enabled: ids.length > 0 && items.enabled } })
              }} />
          </Scroll>
        </View>
      </Dialog>
    </If>
    <If when={props.palette.open()}><LiveFilterCommandPalette palette={props.palette} commands={commands()} t={t} /></If>
    <LiveFilterRulesHelp t={t} open={props.rulesHelpOpen} onOpenChange={props.onRulesHelpChange}
      onDismiss={() => rulesHelpButton?.focus()} />
    {/* On short windows, scroll the editor without collapsing its detail pane. */}
    <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ flexGrow: 1, gap: 8 }}>
      {props.renderGuide?.(() => rulePrimer?.reveal({ animated: false }))}
      <View ref={view => { rulePrimer = view }} style={{ padding: 8, gap: 4, borderRadius: 5, backgroundColor: '#192c40' }}>
        <Text style={{ color: '#a9d4ff', fontSize: 14, fontWeight: 600 }}>{primer().title}</Text>
        <Caption value={primer().intro} />
        <View style={{ ...row, gap: 6 }}>
          {primer().steps.map((step, index) => <View style={{ maxWidth: '100%', paddingHorizontal: 6, paddingVertical: 3,
            borderRadius: 4, backgroundColor: '#142438' }}>
            <Text style={{ color: '#c3d3e3', fontSize: 13 }}>{`${index + 1}. ${step}`}</Text>
          </View>)}
        </View>
      </View>
      <View style={row}>
        <Action label={t('Add rule', '添加规则', '新增規則', '규칙 추가')} onPress={add} disabled={!canAddRule()} />
        <Action label={t('Move rule up', '规则上移', '規則上移', '규칙 위로')} onPress={() => move(rule()?.id, index() - 1)} disabled={props.locked || index() <= 0} />
        <Action label={t('Move rule down', '规则下移', '規則下移', '규칙 아래로')} onPress={() => move(rule()?.id, index() + 1)} disabled={props.locked || !rule() || index() >= props.rules.length - 1} />
        <Action label={t('Delete draft rule', '删除草稿规则', '刪除草稿規則', '초안 규칙 삭제')} onPress={remove} disabled={props.locked || !rule()} />
        <Action label={rulesHelpLabel(t)} buttonRef={button => { rulesHelpButton = button }} onPress={() => props.onRulesHelpChange(true)} />
      </View>
      <If when={rule()}>
        <LiveFilterRuleList rules={props.rules} selectedId={rule()?.id} locked={props.locked} t={t} onSelect={selected.set} onMove={move} />
        <View style={row}>
          <Field label={t('Rule name', '规则名称', '規則名稱', '규칙 이름')} value={rule()?.name ?? ''} onChange={name => update({ name })} disabled={props.locked} />
          <Action label={t('Rule enabled', '启用规则', '啟用規則', '규칙 활성화')} selected={rule()?.enabled} onPress={() => update({ enabled: !rule()?.enabled })} disabled={props.locked} />
          <Action label={t('Show matching items', '显示匹配物品', '顯示相符物品', '일치 아이템 표시')} selected={!rule()?.hidden} onPress={() => update({ hidden: false })} disabled={props.locked} />
          <Action label={t('Hide matching items', '隐藏匹配物品', '隱藏相符物品', '일치 아이템 숨기기')} selected={rule()?.hidden} onPress={() => update({ hidden: true })} disabled={props.locked} />
        </View>
        <View style={row}>
          <Action label={t('Match conditions', '匹配条件', '符合條件', '일치 조건')} onPress={() => matchingSection?.reveal({ animated: false })} />
          <Action label={t('Drop conditions', '掉落条件', '掉落條件', '드롭 조건')} onPress={() => dropSection?.reveal({ animated: false })} />
          <Action label={t('Appearance', '外观', '外觀', '외관')} onPress={() => appearanceSection?.reveal({ animated: false })} />
        </View>
          <View style={{ gap: 8 }}>
            <View style={{ backgroundColor: '#192c40', borderRadius: 5, padding: 8, gap: 4 }}>
              <Caption value={t('What this rule does', '这条规则会做什么', '這條規則會做什麼', '이 규칙의 동작')} color="#a9d4ff" />
              <Caption value={rulePurpose(rule()!, t)} />
            </View>
            <View ref={view => { matchingSection = view }} style={{ gap: 8, padding: 10, borderWidth: 1, borderColor: '#494032', backgroundColor: '#191b16' }}>
              <Text style={{ color: '#e7d5ad', fontSize: 15, fontWeight: 600 }}>{t('Match conditions', '匹配条件', '符合條件', '일치 조건')}</Text>
              <View style={row}>
                <Action label={t('Item condition', '物品条件', '物品條件', '아이템 조건')} selected={conditions()?.itemOn}
                  disabled={!canToggleItems()} onPress={() => toggleCondition('items')} />
                <Action label={pickLabel()} disabled={props.locked} onPress={openPicker} />
                <Caption value={t('Selected items: ', '已选物品：', '已選物品：', '선택한 아이템: ') + rule()!.items.ids.length} />
                <If when={rule()!.items.ids.length > 0}>
                  <Action label={t('Clear rule items', '清空规则物品', '清空規則物品', '규칙 아이템 지우기')}
                    disabled={props.locked} onPress={() => update({ items: { enabled: false, ids: [] } })} />
                </If>
              </View>
              <If when={rule()!.items.ids.length > 0}>
                <View style={{ ...row, gap: 4 }}>
                  {rule()!.items.ids.slice(0, 8).map(id => <Button disabled={props.locked}
                    focusVisibleStyle={focusRing} hoverStyle={{ borderColor: '#e2c991' }}
                    accessibilityLabel={t('Remove item: ', '移除物品：', '移除物品：', '아이템 제거: ') + itemLabelOf(props.catalog, id)}
                    onPress={() => {
                      const items = rule()!.items
                      update({ items: { ...items, ids: items.ids.filter(entry => entry !== id) } })
                    }}
                    style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 6, paddingVertical: 3, borderWidth: 1,
                      borderColor: '#5b4e35', backgroundColor: '#262218', maxWidth: '100%' }}>
                    <Text style={{ color: '#e2c991', fontSize: 12, flexShrink: 1 }}>{itemLabelOf(props.catalog, id)}</Text>
                    <Text style={{ color: '#e2c991', fontSize: 12 }}>×</Text>
                  </Button>)}
                  <If when={rule()!.items.ids.length > 8}>
                    <Caption value={t(`${rule()!.items.ids.length - 8} more`, `另有 ${rule()!.items.ids.length - 8} 项`,
                      `另有 ${rule()!.items.ids.length - 8} 項`, `그 외 ${rule()!.items.ids.length - 8}개`)} />
                  </If>
                </View>
              </If>
              <If when={conditions()?.hasItems && !conditions()?.itemOn}>
                <Caption value={t('Turned off. Selected items are kept.', '已关闭。所选物品已保留。', '已關閉。所選物品已保留。', '꺼짐. 선택한 아이템은 유지됩니다.')} />
              </If>
              <If when={conditions()?.itemLocked}>
                <Caption value={t('The only enabled condition. Enable the price condition to turn this off.',
                  '当前唯一启用的条件。启用价格条件后可关闭。', '目前唯一啟用的條件。啟用價格條件後可關閉。',
                  '현재 유일하게 켜진 조건입니다. 가격 조건을 켜면 이 조건을 끌 수 있습니다.')} />
              </If>
              <View style={row}>
                <Action label={t('Price condition', '价格条件', '價格條件', '가격 조건')} selected={conditions()?.priceOn}
                  disabled={!canTogglePrice()} onPress={() => toggleCondition('price')} />
                <If when={invertedPriceRange()}>
                  <Caption value={t('The lower bound is not below the upper bound; this rule matches nothing.',
                    '下限不低于上限，这条规则不会命中任何物品。请调整数值或单位。', '下限不低於上限，這條規則不會命中任何物品。請調整數值或單位。',
                    '하한이 상한보다 낮지 않아 이 규칙과 일치하는 아이템이 없습니다. 값이나 단위를 조정하세요.')} color="#ffac98" />
                </If>
              </View>
              <If when={conditions()?.priceLocked && !invertedPriceRange()}>
                <Caption value={t('The only enabled condition. Enable the item condition to turn this off.',
                  '当前唯一启用的条件。启用物品条件后可关闭。', '目前唯一啟用的條件。啟用物品條件後可關閉。',
                  '현재 유일하게 켜진 조건입니다. 아이템 조건을 켜면 이 조건을 끌 수 있습니다.')} />
              </If>
              <If when={!conditions()?.hasPrice}>
                <Caption value={t('Fill a price range first, then enable this condition.', '先填写价格区间，再启用此条件。',
                  '先填寫價格區間，再啟用此條件。', '가격 범위를 먼저 입력한 뒤 이 조건을 켜세요.')} />
              </If>
              <PriceBoundField label={t('Minimum price (inclusive)', '最低价格（含）', '最低價格（含）', '최소 가격 (포함)')}
                applyLabel={t('Apply minimum price', '应用最低价格', '套用最低價格', '최소 가격 적용')}
                value={rule()?.price.min} rates={rates()} change={value => setPrice('min', value)} t={t} locked={props.locked} />
              <PriceBoundField label={t('Maximum price (exclusive)', '最高价格（不含）', '最高價格（不含）', '최대 가격 (제외)')}
                applyLabel={t('Apply maximum price', '应用最高价格', '套用最高價格', '최대 가격 적용')}
                value={rule()?.price.max} rates={rates()} change={value => setPrice('max', value)} t={t} locked={props.locked} />
            </View>
            <View ref={view => { dropSection = view }} style={{ gap: 8, padding: 10, borderWidth: 1, borderColor: '#494032', backgroundColor: '#191b16' }}>
              <Text style={{ color: '#e7d5ad', fontSize: 15, fontWeight: 600 }}>{t('Drop conditions', '掉落条件', '掉落條件', '드롭 조건')}</Text>
              <Caption value={t('Optional. Filter by stack size, item level and more.', '可选。按堆叠数量、物品等级等进一步筛选。', '可選。按堆疊數量、物品等級等進一步篩選。', '선택 사항입니다. 묶음 크기, 아이템 레벨 등으로 필터링합니다.')} />
              <DropConditions rule={rule()!} change={update} t={t} locked={props.locked} />
            </View>
            <View ref={view => { appearanceSection = view }} style={{ gap: 8, padding: 10, borderWidth: 1, borderColor: '#494032', backgroundColor: '#191b16' }}>
              <Text style={{ color: '#e7d5ad', fontSize: 15, fontWeight: 600 }}>{t('Display & effects', '显示与特效', '顯示與特效', '표시 및 효과')}</Text>
              <EffectPresets base={props.base} catalog={props.catalog} effects={rule()!.effects} apply={effects => update({ effects })} t={t} locked={props.locked} />
              <EditField label={t('Font size', '字体大小', '字型大小', '글꼴 크기')} value={rule()?.effects.fontSize?.toString() ?? ''} disabled={props.locked}
                applyLabel={t('Apply font size', '应用字体大小', '套用字型大小', '글꼴 크기 적용')}
                apply={text => update({ effects: { ...rule()!.effects, fontSize: numericInput(text) } })} />
              <LiveFilterDropPreview rule={rule()!} t={t} />
              <DropSoundField rule={rule()!} change={sound => update({ effects: { ...rule()!.effects, sound } })} t={t} locked={props.locked} />
              <ColorField field="text" rule={rule()!} change={text => update({ effects: { ...rule()!.effects, text } })} t={t} locked={props.locked} />
              <ColorField field="border" rule={rule()!} change={border => update({ effects: { ...rule()!.effects, border } })} t={t} locked={props.locked} />
              <ColorField field="background" rule={rule()!} change={background => update({ effects: { ...rule()!.effects, background } })} t={t} locked={props.locked} />
              <MinimapIconField icon={rule()?.effects.icon} change={icon => update({ effects: { ...rule()!.effects, icon } })} t={t} locked={props.locked} />
              <BeamField beam={rule()?.effects.beam} change={beam => update({ effects: { ...rule()!.effects, beam } })} t={t} locked={props.locked} />
            </View>
          </View>
      </If>
    </Scroll>
  </View>
}
