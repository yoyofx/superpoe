import { InterfaceDialog as Dialog } from './interfaceScale'
import { cleanup, computed, effect, host, List, Scroll, signal, Sound, Text, View, type ViewRef } from 'nsh'
import { Button } from 'nsh/base'
import { filterRuleCommandKeywords } from '@/components/market/currency/filter/shared/commandSearch'
import { canonicalEffects, colorLabel, describeEffects, hex, itemLabelOf, rgba, shapeLabel, stripPreset } from '@/components/market/currency/filter/shared/effects'
import { formatAnnulmentInExalted, isFilterPriceRangeInverted, type FilterPriceRates } from '@/components/market/currency/filter/shared/priceRange'
import { filterDropFields, filterPriceUnitLabel, rulePurpose } from '@/components/market/currency/filter/shared/ruleDescription'
import { ruleMatchConditions } from '@/components/market/currency/filter/shared/ruleMatchConditions'
import { rulesHelpLabel } from '@/components/market/currency/filter/shared/rulesHelp'
import { rulesPrimerContent } from '@/components/market/currency/filter/shared/rulesPrimer'
import { inspectBaseline } from '@/engine/filterPlanBaseline'
import { FILTER_BUILTIN_SOUND_COUNT, FILTER_BUILTIN_SOUND_MAX_VOLUME, FILTER_EFFECT_COLORS, FILTER_ICON_SHAPES, filterPlanRates, validateFilterSoundPath } from '@/engine/filterPlanConfig'
import { createFilterRule } from '@/engine/filterPlanDefaults'
import type { CurrencyMarketSnapshot } from '@/types/currencyMarket'
import type { FilterColor, FilterDropKey, FilterDropOperator, FilterEffects, FilterPlanItem, FilterPlanRule, FilterPriceBound, FilterRarity, FilterSound } from '@/types/filterPlan'
import { Action, Caption, EditField, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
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
  const entries = computed(() => {
    if (!open() || props.base === null) return []
    return inspectBaseline(props.base, props.catalog).presets.map(preset => {
      const effects = stripPreset(preset)
      const title = describeEffects(t.language(), effects)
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
      <Action label={open() ? t('liveFilter.closePresets') : t('liveFilter.chooseEffectPreset')}
        disabled={props.locked || props.base === null} selected={open()} onPress={() => { query.set(''); open.set(!open()) }} />
      <If when={props.base === null}>
        <Caption value={t('liveFilter.chooseABaseFilterToReuseItsEffects')} />
      </If>
    </View>
    <If when={open() && props.base !== null}>
      <Field label={t('liveFilter.filterEffectPresets')} value={query()} onChange={query.set} disabled={props.locked} />
      <If when={filtered().length}>
        <List each={filtered()} keyExtractor={item => item.id} estimatedItemSize={62} style={{ height: 188 }}>
          {(item: () => ReturnType<typeof filtered>[number]) => <View style={{ gap: 2 }}>
            <Action label={item().title} selected={canonicalEffects(item().effects) === canonicalEffects(props.effects)} disabled={props.locked}
              onPress={() => { props.apply(item().effects); open.set(false) }} />
            <Caption value={item().sources.length > 1 ? t('liveFilter.sourceItemCount', { count: item().sources.length })
              : item().sources[0] ?? t('liveFilter.fixedEffects')} />
          </View>}
        </List>
      </If>
      <If when={!filtered().length}>
        <Caption value={entries().length ? t('liveFilter.noPresetsMatchTheSearch')
          : t('liveFilter.noPresetsInTheCurrentBaseFilter')} />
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
        <Action label={active() === 'builtin' ? t('liveFilter.stopSoundPreview')
          : t('liveFilter.previewSound')}
          disabled={picking() || (props.locked && active() !== 'builtin')} onPress={() => void toggle('builtin')} />
      </If>
      <Action label={t('liveFilter.chooseLocalSoundProgress')}
        disabled={props.locked || picking()} onPress={() => void pick()} />
      <If when={local()}>
        <Action label={active() === 'local' ? t('liveFilter.stopLocalSoundPreview')
          : t('liveFilter.previewLocalSound')}
          disabled={picking() || (props.locked && active() !== 'local')} onPress={() => void toggle('local')} />
        <Caption value={local()?.name ?? ''} />
      </If>
    </View>
    <If when={failed() === 'builtin'}><Caption value={t('liveFilter.couldNotPlayTheBuiltInSound')} /></If>
    <If when={failed() === 'local'}><Caption value={t('liveFilter.couldNotPreviewThisFileChooseAWavMp3OrOgg')} /></If>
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
  const idLabel = () => t(props.fallback ? 'liveFilter.fallbackSoundId' : 'liveFilter.soundId')
  const volumeLabel = () => t(props.fallback ? 'liveFilter.fallbackSoundVolume0300' : 'liveFilter.soundVolume0300')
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
      <Action label={props.fallback ? t('liveFilter.fallbackSoundEnabled')
        : t('liveFilter.builtInDropSoundEnabled')}
        selected={!!props.sound} disabled={props.locked} onPress={() => {
          pickerOpen.set(false)
          props.change(props.sound ? undefined : { id: 1, volume: FILTER_BUILTIN_SOUND_MAX_VOLUME })
        }} />
      <If when={props.sound}>
        <Action label={`${idLabel()}: ${props.sound?.id}`} accessibilityLabel={idLabel()} selected={pickerOpen()} disabled={props.locked}
          onPress={() => pickerOpen.set(!pickerOpen())} />
        <Action label={props.fallback ? t('liveFilter.positionalFallbackSound')
          : t('liveFilter.positionalSound')} selected={!!props.sound?.positional} disabled={props.locked}
          onPress={() => {
            const current = props.sound
            if (current) props.change({ ...current, positional: !current.positional })
          }} />
        <View style={{ flexGrow: 1, minWidth: 145, gap: 4 }}>
          <Caption value={volumeLabel()} />
          <Field label={volumeLabel()} value={volumeInput()} onChange={volumeInput.set} onSubmit={applyVolume} disabled={props.locked} />
        </View>
        <Action label={props.fallback ? t('liveFilter.applyFallbackSoundVolume')
          : t('liveFilter.applySoundVolume')} onPress={applyVolume} disabled={props.locked} />
      </If>
    </View>
    <If when={props.sound && pickerOpen()}>
      <View style={row}>
        {soundIds.map(id => <Action label={String(id)} accessibilityLabel={`${idLabel()}: ${id}`} selected={props.sound?.id === id} disabled={props.locked}
          onPress={() => {
            const current = props.sound
            if (current) props.change({ ...current, id })
            pickerOpen.set(false)
          }} />)}
      </View>
    </If>
    <If when={invalidVolume()}>
      <Caption value={t('liveFilter.enterAWholeNumberFrom0To300ForSoundVolume')} />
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
  const pathLabel = () => t('liveFilter.relativeSoundPath')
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
    <Caption value={pathLabel()} />
    <View style={row}>
      <Field label={pathLabel()} value={soundPathInput()} onChange={value => { soundPathInput.set(value); invalidSoundPath.set(false) }}
        onSubmit={applySoundPath} disabled={props.locked} />
      <Action label={t('liveFilter.applyCustomSound')} onPress={applySoundPath} disabled={props.locked} />
      <If when={custom()}>
        <Action label={t('liveFilter.optionalCustomSound')}
          selected={!!custom()?.optional} disabled={props.locked} onPress={() => {
            const current = custom()
            if (current) props.change({ ...current, optional: !current.optional })
          }} />
        <Action label={t('liveFilter.removeCustomSound')}
          disabled={props.locked} onPress={() => props.change(undefined)} />
      </If>
    </View>
    <If when={invalidSoundPath()}>
      <Caption value={t('liveFilter.enterAValidRelativeSoundPathUpTo240Characters')} />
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

const colorFieldLabels = {
  text: {
    enabled: 'liveFilter.textColorEnabled',
    rgb: 'liveFilter.textColorHex',
    opacity: 'liveFilter.textOpacity0255',
    apply: 'liveFilter.applyTextColor',
    badOpacity: 'liveFilter.enterAWholeNumberFrom0To255ForTextOpacity',
  },
  border: {
    enabled: 'liveFilter.borderColorEnabled',
    rgb: 'liveFilter.borderColorHex',
    opacity: 'liveFilter.borderOpacity0255',
    apply: 'liveFilter.applyBorderColor',
    badOpacity: 'liveFilter.enterAWholeNumberFrom0To255ForBorderOpacity',
  },
  background: {
    enabled: 'liveFilter.backgroundColorEnabled',
    rgb: 'liveFilter.backgroundColorHex',
    opacity: 'liveFilter.backgroundOpacity0255',
    apply: 'liveFilter.applyBackgroundColor',
    badOpacity: 'liveFilter.enterAWholeNumberFrom0To255ForBackgroundOpacity',
  },
} as const

function ColorField(props: { rule: FilterPlanRule; field: 'text' | 'border' | 'background'; change: (color?: FilterColor) => void; t: Translate; locked: boolean }) {
  const { t } = props
  const color = computed(() => props.rule.effects[props.field])
  const ruleId = computed(() => props.rule.id)
  const rgb = signal('')
  const opacity = signal('')
  const error = signal<'hex' | 'opacity' | null>(null)
  const labels = colorFieldLabels[props.field]
  effect(() => {
    ruleId()
    const value = color()
    rgb.set(hex(value) ?? '')
    opacity.set(String(value?.[3] ?? 255))
    error.set(null)
  })

  function apply() {
    if (props.locked || !color()) return
    const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(rgb().trim())
    if (!match) {
      error.set('hex')
      return
    }
    const alphaText = opacity().trim()
    const alpha = Number(alphaText)
    if (!/^\d{1,3}$/.test(alphaText) || alpha > 255) {
      error.set('opacity')
      return
    }
    props.change([parseInt(match[1], 16), parseInt(match[2], 16), parseInt(match[3], 16), alpha])
  }

  return <View style={{ gap: 6 }}>
    <View style={row}>
      <Action label={t(labels.enabled)} selected={!!color()} disabled={props.locked}
        onPress={() => props.change(color() ? undefined : [255, 255, 255, 255])} />
      <If when={color()}>
        <View style={{ width: 24, height: 24, backgroundColor: '#191b16', borderWidth: 1, borderColor: '#57523f', borderRadius: 4, overflow: 'hidden' }}>
          <View style={{ flex: 1, backgroundColor: rgba(color()) }} />
        </View>
        <View style={{ flexGrow: 1, minWidth: 145, gap: 4 }}>
          <Caption value={t(labels.rgb)} />
          <Field label={t(labels.rgb)} value={rgb()} onChange={rgb.set} onSubmit={apply} disabled={props.locked} />
        </View>
        <View style={{ flexGrow: 1, minWidth: 145, gap: 4 }}>
          <Caption value={t(labels.opacity)} />
          <Field label={t(labels.opacity)} value={opacity()} onChange={opacity.set} onSubmit={apply} disabled={props.locked} />
        </View>
        <Action label={t(labels.apply)} onPress={apply} disabled={props.locked} />
      </If>
    </View>
    <If when={error()}><Caption value={t(error() === 'hex' ? 'liveFilter.enterSixHexadecimalDigitsForExampleFf40ff' : labels.badOpacity)} /></If>
  </View>
}

function BeamField(props: { beam: FilterEffects['beam']; change: (beam: FilterEffects['beam']) => void; t: Translate; locked: boolean }) {
  const { t } = props
  const colorHeading = () => t('liveFilter.beamColor')
  const label = (color: string) => colorLabel(t.language(), color)
  function set(patch: Partial<NonNullable<FilterEffects['beam']>>) {
    if (props.beam) props.change({ ...props.beam, ...patch })
  }
  return <View style={{ gap: 6 }}>
    <View style={row}>
      <Action label={t('liveFilter.beamEnabled')} selected={!!props.beam} disabled={props.locked}
        onPress={() => props.change(props.beam ? undefined : { color: 'White' })} />
      <If when={props.beam}>
        <Action label={t('liveFilter.persistent')} selected={!props.beam?.temporary} disabled={props.locked}
          onPress={() => set({ temporary: false })} />
        <Action label={t('liveFilter.temporary')} selected={!!props.beam?.temporary} disabled={props.locked}
          onPress={() => set({ temporary: true })} />
      </If>
    </View>
    <If when={props.beam}>
      <Caption value={colorHeading()} />
      <View style={row}>
        {FILTER_EFFECT_COLORS.map(color => <Action label={label(color)} accessibilityLabel={`${colorHeading()}: ${label(color)}`}
          selected={props.beam?.color === color} disabled={props.locked} onPress={() => set({ color })} />)}
      </View>
    </If>
  </View>
}

function MinimapIconField(props: { icon: FilterEffects['icon']; change: (icon: FilterEffects['icon']) => void; t: Translate; locked: boolean }) {
  const { t } = props
  const picker = signal<'color' | 'shape' | null>(null)
  const colorHeading = () => t('liveFilter.iconColor')
  const shapeHeading = () => t('liveFilter.iconShape')
  const sizeHeading = () => t('liveFilter.iconSize')
  function set(patch: Partial<NonNullable<FilterEffects['icon']>>) {
    if (props.icon) props.change({ ...props.icon, ...patch })
    picker.set(null)
  }
  return <View style={{ gap: 6 }}>
    <View style={row}>
      <Action label={t('liveFilter.minimapIconEnabled')} selected={!!props.icon} disabled={props.locked}
        onPress={() => {
          picker.set(null)
          props.change(props.icon ? undefined : { size: 1, color: 'Yellow', shape: 'Circle' })
        }} />
      <If when={props.icon}>
        <Action label={`${colorHeading()}: ${colorLabel(t.language(), props.icon?.color)}`} accessibilityLabel={colorHeading()}
          selected={picker() === 'color'} disabled={props.locked} onPress={() => picker.set(picker() === 'color' ? null : 'color')} />
        <Action label={`${shapeHeading()}: ${shapeLabel(t.language(), props.icon?.shape)}`} accessibilityLabel={shapeHeading()}
          selected={picker() === 'shape'} disabled={props.locked} onPress={() => picker.set(picker() === 'shape' ? null : 'shape')} />
        <Caption value={sizeHeading()} />
        {[0, 1, 2].map(size => <Action label={String(size)} accessibilityLabel={`${sizeHeading()}: ${size}`}
          selected={props.icon?.size === size} disabled={props.locked} onPress={() => set({ size })} />)}
      </If>
    </View>
    <If when={props.icon && picker() === 'color'}>
      <View style={row}>
        {FILTER_EFFECT_COLORS.map(color => <Action label={colorLabel(t.language(), color)} accessibilityLabel={`${colorHeading()}: ${colorLabel(t.language(), color)}`}
          selected={props.icon?.color === color} disabled={props.locked} onPress={() => set({ color })} />)}
      </View>
    </If>
    <If when={props.icon && picker() === 'shape'}>
      <View style={row}>
        {FILTER_ICON_SHAPES.map(shape => <Action label={shapeLabel(t.language(), shape)} accessibilityLabel={`${shapeHeading()}: ${shapeLabel(t.language(), shape)}`}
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
          return t('liveFilter.enterAValidNonNegativePrice')
        }
      }}
      apply={text => {
        const value = numericInput(text)
        props.change(value === undefined ? undefined : { value, unit: props.value?.unit ?? 'exalted' })
      }} />
    <View style={row}>
      {priceUnits.map(unit => <Action label={filterPriceUnitLabel(unit, t.language())} accessibilityLabel={`${props.label} · ${filterPriceUnitLabel(unit, t.language())}`}
        disabled={props.locked || !props.value} selected={props.value?.unit === unit}
        onPress={() => { if (props.value) props.change({ ...props.value, unit }) }} />)}
    </View>
    <If when={conversion() !== undefined}>
      <View tooltip={t('liveFilter.convertedAtTheCurrentMarketRate')}>
        <Caption value={`≈ ${conversion()} ${t('liveFilter.exalted')}`} />
      </View>
    </If>
  </View>
}

function DropConditions(props: { rule: FilterPlanRule; change: (patch: Partial<FilterPlanRule>) => void; t: Translate; locked: boolean }) {
  const { t } = props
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
      <Action label={t('liveFilter.rarityCondition')} selected={props.rule.rarity?.enabled} disabled={props.locked}
        onPress={() => props.change({ rarity: { value: props.rule.rarity?.value ?? 'Rare', enabled: !props.rule.rarity?.enabled } })} />
      {rarities.map((value: FilterRarity) => <Action label={t(`filterShared.rarity.${value}`)} selected={props.rule.rarity?.value === value}
        disabled={props.locked || !props.rule.rarity?.enabled} onPress={() => props.change({ rarity: { enabled: true, value } })} />)}
    </View>
    {filterDropFields.map(([key, label]) => {
      const condition = () => props.rule.drop[key]
      const initial = () => ({ op: '>=' as const, value: key === 'sockets' ? 0 : 1 })
      return <View style={{ gap: 4 }}>
        <View style={row}>
          <Action label={t(label)} selected={condition()?.enabled} disabled={props.locked}
            onPress={() => setDrop(key, { enabled: !condition()?.enabled, clauses: condition()?.clauses.length ? condition()!.clauses : [initial()] })} />
          <If when={condition()?.enabled}>
            <Action label={t('liveFilter.addSecondClause')}
              disabled={props.locked || condition()?.clauses.length === 2} onPress={() => setDrop(key, { enabled: true, clauses: [...condition()!.clauses, initial()] })} />
            <If when={condition()?.clauses.length === 2}>
              <Action label={t('liveFilter.removeSecondClause')}
                disabled={props.locked} onPress={() => setDrop(key, { enabled: true, clauses: condition()!.clauses.slice(0, 1) })} />
            </If>
          </If>
        </View>
        <If when={condition()?.enabled}>
          {[0, 1].map(index => <If when={condition()?.clauses[index]}>
            <View style={row}>
              {dropOperators.map(op => <Action label={op} accessibilityLabel={`${t(label)} ${index + 1} · ${op}`}
                disabled={props.locked} selected={condition()?.clauses[index]?.op === op} onPress={() => setClause(key, index, { op })} />)}
              <EditField label={`${t(label)} ${index + 1}`} value={condition()?.clauses[index]?.value.toString() ?? ''}
                disabled={props.locked} applyLabel={t('liveFilter.applyDropValue')}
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
  const primer = computed(() => rulesPrimerContent(t.language()))
  const selected = signal('')
  const picking = signal<{ id: string; items?: FilterPlanRule['items'] } | null>(null)
  const pickLabel = () => t('liveFilter.chooseItems')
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
    const rules = t('liveFilter.rules')
    if (canAddRule()) entries.push({ id: 'add-rule', label: t('liveFilter.addRule'), group: rules, run: add })
    if (rule()) entries.push({ id: 'pick', group: rules, run: openPicker,
      label: t('liveFilter.pickItemsForCurrentRule') })
    const jump = t('liveFilter.jumpToRule')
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
    const next = createFilterRule(crypto.randomUUID(), t('liveFilter.newRule'))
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
            <Action label={t('liveFilter.applySelection')} disabled={props.locked || picking()?.id !== rule()?.id} onPress={() => {
              const draft = picking(), current = rule()
              if (!draft || !current || draft.id !== current.id || props.locked) return
              if (draft.items) update({ items: draft.items })
              closePicker()
            }} />
            <Action label={t('common.cancel')} onPress={closePicker} />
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
        <Action label={t('liveFilter.addRule')} onPress={add} disabled={!canAddRule()} />
        <Action label={t('liveFilter.moveRuleUp')} onPress={() => move(rule()?.id, index() - 1)} disabled={props.locked || index() <= 0} />
        <Action label={t('liveFilter.moveRuleDown')} onPress={() => move(rule()?.id, index() + 1)} disabled={props.locked || !rule() || index() >= props.rules.length - 1} />
        <Action label={t('liveFilter.deleteDraftRule')} onPress={remove} disabled={props.locked || !rule()} />
        <Action label={rulesHelpLabel(t.language())} buttonRef={button => { rulesHelpButton = button }} onPress={() => props.onRulesHelpChange(true)} />
      </View>
      <If when={rule()}>
        <LiveFilterRuleList rules={props.rules} selectedId={rule()?.id} locked={props.locked} t={t} onSelect={selected.set} onMove={move} />
        <View style={row}>
          <Field label={t('liveFilter.ruleName')} value={rule()?.name ?? ''} onChange={name => update({ name })} disabled={props.locked} />
          <Action label={t('liveFilter.ruleEnabled')} selected={rule()?.enabled} onPress={() => update({ enabled: !rule()?.enabled })} disabled={props.locked} />
          <Action label={t('liveFilter.showMatchingItems')} selected={!rule()?.hidden} onPress={() => update({ hidden: false })} disabled={props.locked} />
          <Action label={t('liveFilter.hideMatchingItems')} selected={rule()?.hidden} onPress={() => update({ hidden: true })} disabled={props.locked} />
        </View>
        <View style={row}>
          <Action label={t('liveFilter.matchConditions')} onPress={() => matchingSection?.reveal({ animated: false })} />
          <Action label={t('liveFilter.dropConditions')} onPress={() => dropSection?.reveal({ animated: false })} />
          <Action label={t('liveFilter.appearance')} onPress={() => appearanceSection?.reveal({ animated: false })} />
        </View>
          <View style={{ gap: 8 }}>
            <View style={{ backgroundColor: '#192c40', borderRadius: 5, padding: 8, gap: 4 }}>
              <Caption value={t('liveFilter.whatThisRuleDoes')} color="#a9d4ff" />
              <Caption value={rulePurpose(rule()!, t.language())} />
            </View>
            <View ref={view => { matchingSection = view }} style={{ gap: 8, padding: 10, borderWidth: 1, borderColor: '#494032', backgroundColor: '#191b16' }}>
              <Text style={{ color: '#e7d5ad', fontSize: 15, fontWeight: 600 }}>{t('liveFilter.matchConditions')}</Text>
              <View style={row}>
                <Action label={t('liveFilter.itemCondition')} selected={conditions()?.itemOn}
                  disabled={!canToggleItems()} onPress={() => toggleCondition('items')} />
                <Action label={pickLabel()} disabled={props.locked} onPress={openPicker} />
                <Caption value={t('liveFilter.selectedItemsLabel') + rule()!.items.ids.length} />
                <If when={rule()!.items.ids.length > 0}>
                  <Action label={t('liveFilter.clearRuleItems')}
                    disabled={props.locked} onPress={() => update({ items: { enabled: false, ids: [] } })} />
                </If>
              </View>
              <If when={rule()!.items.ids.length > 0}>
                <View style={{ ...row, gap: 4 }}>
                  {rule()!.items.ids.slice(0, 8).map(id => <Button disabled={props.locked}
                    focusVisibleStyle={focusRing} hoverStyle={{ borderColor: '#e2c991' }}
                    accessibilityLabel={t('liveFilter.removeItemLabel') + itemLabelOf(props.catalog, id)}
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
                    <Caption value={t('liveFilter.moreItems', { count: rule()!.items.ids.length - 8 })} />
                  </If>
                </View>
              </If>
              <If when={conditions()?.hasItems && !conditions()?.itemOn}>
                <Caption value={t('liveFilter.turnedOffSelectedItemsAreKept')} />
              </If>
              <If when={conditions()?.itemLocked}>
                <Caption value={t('liveFilter.theOnlyEnabledConditionEnableThePrice')} />
              </If>
              <View style={row}>
                <Action label={t('liveFilter.priceCondition')} selected={conditions()?.priceOn}
                  disabled={!canTogglePrice()} onPress={() => toggleCondition('price')} />
                <If when={invertedPriceRange()}>
                  <Caption value={t('liveFilter.theLowerBoundIsNotBelowTheUpperBoundThisRule')} color="#ffac98" />
                </If>
              </View>
              <If when={conditions()?.priceLocked && !invertedPriceRange()}>
                <Caption value={t('liveFilter.theOnlyEnabledConditionEnableTheItem')} />
              </If>
              <If when={!conditions()?.hasPrice}>
                <Caption value={t('liveFilter.fillAPriceRangeFirstThenEnableThisCondition')} />
              </If>
              <PriceBoundField label={t('liveFilter.minimumPriceInclusive')}
                applyLabel={t('liveFilter.applyMinimumPrice')}
                value={rule()?.price.min} rates={rates()} change={value => setPrice('min', value)} t={t} locked={props.locked} />
              <PriceBoundField label={t('liveFilter.maximumPriceExclusive')}
                applyLabel={t('liveFilter.applyMaximumPrice')}
                value={rule()?.price.max} rates={rates()} change={value => setPrice('max', value)} t={t} locked={props.locked} />
            </View>
            <View ref={view => { dropSection = view }} style={{ gap: 8, padding: 10, borderWidth: 1, borderColor: '#494032', backgroundColor: '#191b16' }}>
              <Text style={{ color: '#e7d5ad', fontSize: 15, fontWeight: 600 }}>{t('liveFilter.dropConditions')}</Text>
              <Caption value={t('liveFilter.optionalFilterByStackSizeItemLevelAndMore')} />
              <DropConditions rule={rule()!} change={update} t={t} locked={props.locked} />
            </View>
            <View ref={view => { appearanceSection = view }} style={{ gap: 8, padding: 10, borderWidth: 1, borderColor: '#494032', backgroundColor: '#191b16' }}>
              <Text style={{ color: '#e7d5ad', fontSize: 15, fontWeight: 600 }}>{t('liveFilter.displayEffects')}</Text>
              <EffectPresets base={props.base} catalog={props.catalog} effects={rule()!.effects} apply={effects => update({ effects })} t={t} locked={props.locked} />
              <EditField label={t('liveFilter.fontSize')} value={rule()?.effects.fontSize?.toString() ?? ''} disabled={props.locked}
                applyLabel={t('liveFilter.applyFontSize')}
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
