import {
  useCallback, useEffect, useMemo, useRef, useState,
} from 'react'
import type { Ref } from 'react'
import {
  AlertTriangle, ArrowLeft, BellRing, Check, ChevronDown, ChevronRight, Eraser, Eye, EyeOff, LoaderCircle, Plus, Power,
  Search, SlidersHorizontal, SquarePen, Trash2, X,
} from 'lucide-react'
import type { Language } from '@/i18n/translationLoader'
import { marketFilterText as text, marketItemRarities, marketStatGroups } from '@/i18n/market'
import {
  filterOfficialMarketCandidates, officialItemCandidateRarity, officialMarketCandidatePage,
  type OfficialMarketCandidate,
} from '@/engine/marketOfficialSuggestions'
import { scopeMarketStatCandidates } from '@/engine/marketStatScope'
import type { MarketRealm } from '@/types/market'
import type {
  MarketFilterChoiceControlView, MarketFilterConditionGroupView, MarketFilterControlView, MarketFilterMutation,
  MarketFilterOptionView, MarketFilterRangeControlView, MarketFilterRangeView, MarketFilterScopeView,
  MarketFilterSelectedStatView, MarketFilterStatGroupView, MarketFilterTab, MarketFilterTextControlView,
  MarketFilterToggleControlView, MarketFilterView, MarketFilterWeightView,
} from '@/types/marketFilter'

interface MarketFilterPanelProps {
  realm: MarketRealm
  language: Language
  pagePending: boolean
  pageError?: string
  onClose: () => void
  onSearch: () => void
  onMonitor: () => void
  addingMonitor: boolean
}

type PickerTarget =
  | { kind: 'control'; token: string }
  | { kind: 'stat-group-add' }

const ITEM_BASIC_FIELD_ORDER = ['category', 'rarity', 'status', 'ilvl', 'quality', 'price']

function optionCandidate(option: MarketFilterOptionView, field: string): OfficialMarketCandidate {
  return {
    key: option.key,
    field,
    value: option.value,
    source: option.source || option.label,
    text: option.label,
    ...(option.description ? { description: option.description } : {}),
    group: option.group || '',
    ...(option.aliases?.length ? { aliases: option.aliases } : {}),
    ...(option.affixes?.length ? { affixes: option.affixes } : {}),
    ...(option.item ? { item: option.item } : {}),
    ...(option.disabled ? { disabled: true } : {}),
  }
}

function mergeCompactView(previous: MarketFilterView | null, next: MarketFilterView): MarketFilterView {
  if (!previous) return next
  const previousControls = new Map(previous.controls.map((control) => [control.token, control]))
  const previousByField = new Map(previous.controls.map((control) => [control.field, control]))
  const nextFields = new Set(next.controls.map((control) => control.field))
  return {
    ...next,
    controls: [
      ...next.controls.map((control) => {
        if (control.kind !== 'choice' || control.options.length > 0) return control
        const before = previousControls.get(control.token) || previousByField.get(control.field)
        return before?.kind === 'choice' && before.options.length > 0
          ? { ...control, options: before.options }
          : control
      }),
      // The official item multiselect is briefly removed while category or
      // rarity changes are rendered. Keep the last usable candidate list until
      // the replacement control appears instead of collapsing to "0 matches".
      ...previous.controls.filter((control) => control.field === 'items' && !nextFields.has('items')),
    ],
  }
}

function itemScope(view: MarketFilterView) {
  return view.statContext
    ? { category: view.statContext.category || '', rarity: view.statContext.rarity || '' }
    : undefined
}

function itemScopeLabel(view: MarketFilterView, language: Language): string {
  const context = view.statContext
  if (context?.item?.type) {
    return context.selectionLabel || [context.item.name, context.item.type].filter(Boolean).join(' ')
  }
  const labels = [
    context?.category ? context.categoryLabel : '',
    context?.rarity ? context.rarityLabel : '',
  ].filter(Boolean)
  if (labels.length) return labels.join(' · ')
  if (context?.category || context?.rarity) return [context.category, context.rarity].filter(Boolean).join(' · ')
  return text(language, 'market.allItemTypesAndRarities')
}

function statGroupLabel(group: string, language: Language): string {
  const key = marketStatGroups.get(group.toLowerCase())
  return key ? text(language, key) : group
}

function controlIsActive(control: MarketFilterControlView): boolean {
  if (control.kind === 'choice') {
    return control.selected.length > 0 || Boolean(control.range?.min || control.range?.max)
  }
  if (control.kind === 'range') return Boolean(control.range.min || control.range.max)
  if (control.kind === 'text') return control.value.trim() !== ''
  if (control.kind === 'toggle') return control.checked
  return control.value !== ''
}

function RangeInputs({
  range, busy, language, compact = false, boxes = false, disabled = false, onCommit,
}: {
  range: MarketFilterRangeView
  busy: boolean
  language: Language
  compact?: boolean
  boxes?: boolean
  disabled?: boolean
  onCommit: (min: string, max: string) => void
}) {
  const [min, setMin] = useState(range.min)
  const [max, setMax] = useState(range.max)
  useEffect(() => {
    setMin(range.min)
    setMax(range.max)
  }, [range.min, range.max, range.token])
  const commit = () => {
    if (min === range.min && max === range.max) return
    onCommit(min, max)
  }
  return <span className={`market-filter-range${compact ? ' compact' : ''}${boxes ? ' boxes' : ''}`}>
    <input
      type="text"
      inputMode="decimal"
      value={min}
      placeholder={text(language, 'market.minPlaceholder')}
      disabled={busy || disabled || range.disabled}
      aria-label={text(language, 'common.minimum')}
      onChange={(event) => setMin(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        event.currentTarget.blur()
      }}
    />
    {!boxes && <span>—</span>}
    <input
      type="text"
      inputMode="decimal"
      value={max}
      placeholder={text(language, 'market.maxPlaceholder')}
      disabled={busy || disabled || range.disabled}
      aria-label={text(language, 'common.maximum')}
      onChange={(event) => setMax(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        event.currentTarget.blur()
      }}
    />
  </span>
}

function ChoiceField({
  control, language, onOpen,
}: {
  control: MarketFilterChoiceControlView
  language: Language
  onOpen: () => void
}) {
  return <button
    className="market-filter-choice-field"
    type="button"
    disabled={control.disabled}
    onClick={onOpen}
    aria-haspopup="dialog"
  >
    <span className="market-filter-choice-label">{control.label}</span>
    <span className={`market-filter-choice-value${control.selectionLabel ? '' : ' empty'}`}>
      {control.selectionLabel || text(language, 'market.any')}
    </span>
    <ChevronDown />
  </button>
}

function NativeText({
  control, busy, language, onCommit,
}: {
  control: MarketFilterTextControlView
  busy: boolean
  language: Language
  onCommit: (value: string) => void
}) {
  const [value, setValue] = useState(control.value)
  useEffect(() => setValue(control.value), [control.token, control.value])
  const commit = () => {
    if (value !== control.value) onCommit(value)
  }
  return <label className="market-filter-native-row">
    <span>{control.label}</span>
    <input
      type="text"
      inputMode={control.inputMode === 'numeric' ? 'decimal' : 'text'}
      value={value}
      disabled={busy || control.disabled}
      placeholder={control.placeholder || text(language, 'market.enterAValue')}
      onChange={(event) => setValue(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        event.currentTarget.blur()
      }}
    />
  </label>
}

function NativeToggle({
  control, busy, onToggle,
}: {
  control: MarketFilterToggleControlView
  busy: boolean
  onToggle: (checked: boolean) => void
}) {
  return <label className={`market-filter-native-toggle${control.checked ? ' checked' : ''}`}>
    <span>{control.label}</span>
    <input
      type="checkbox"
      checked={control.checked}
      disabled={busy || control.disabled}
      onChange={(event) => onToggle(event.target.checked)}
    />
  </label>
}

function NativeSelect({
  control, busy, onSelect,
}: {
  control: Extract<MarketFilterControlView, { kind: 'select' }>
  busy: boolean
  onSelect: (value: string) => void
}) {
  return <label className="market-filter-native-row">
    <span>{control.label}</span>
    <select
      value={control.value}
      disabled={busy || control.disabled}
      onChange={(event) => onSelect(event.target.value)}
    >
      {control.options.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>
        {option.label}
      </option>)}
    </select>
  </label>
}

function StatWeightInput({
  weight, busy, language, disabled = false, onCommit,
}: {
  weight: MarketFilterWeightView
  busy: boolean
  language: Language
  disabled?: boolean
  onCommit: (value: string) => void
}) {
  const [value, setValue] = useState(weight.value)
  useEffect(() => setValue(weight.value), [weight.token, weight.value])
  const commit = () => {
    if (value !== weight.value) onCommit(value)
  }
  return <label className="market-filter-weight-input">
    <span>{text(language, 'market.weight')}</span>
    <input
      type="text"
      inputMode="decimal"
      value={value}
      disabled={busy || disabled || weight.disabled}
      placeholder="1"
      aria-label={text(language, 'market.statWeight')}
      onChange={(event) => setValue(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        event.currentTarget.blur()
      }}
    />
  </label>
}

function MarketSearchInput({ query, disabled, placeholder, onQuery, inputRef }: {
  query: string
  disabled: boolean
  placeholder: string
  onQuery: (value: string) => void
  inputRef?: Ref<HTMLInputElement>
}) {
  const [compositionDraft, setCompositionDraft] = useState<string | null>(null)

  return <input
    ref={inputRef}
    type="search"
    value={compositionDraft ?? query}
    disabled={disabled}
    placeholder={placeholder}
    onChange={(event) => {
      const value = event.currentTarget.value
      if ((event.nativeEvent as InputEvent).isComposing) {
        setCompositionDraft(value)
      } else {
        onQuery(value)
      }
    }}
    onCompositionEnd={(event) => {
      setCompositionDraft(null)
      onQuery(event.currentTarget.value)
    }}
  />
}

function ItemSearchBox({
  control, view, query, batches, language, busy, onQuery, onMore, onSelect, onClear,
}: {
  control?: MarketFilterChoiceControlView
  view: MarketFilterView
  query: string
  batches: number
  language: Language
  busy: boolean
  onQuery: (value: string) => void
  onMore: () => void
  onSelect: (option: MarketFilterOptionView) => void
  onClear: () => void
}) {
  const candidates = useMemo(
    () => (control?.options || []).map((option) => optionCandidate(option, 'items')),
    [control?.options],
  )
  const matches = useMemo(
    () => filterOfficialMarketCandidates(candidates, query, '', itemScope(view)),
    [candidates, query, view],
  )
  const shown = officialMarketCandidatePage(matches, batches)
  const byKey = useMemo(() => new Map((control?.options || []).map((option) => [option.key, option])), [control?.options])
  const selected = new Set(control?.selected || [])
  const scope = itemScope(view)
  const rarityLabels: Record<string, string> = {
    base: text(language, 'market.baseType'),
    normal: text(language, 'node.type.normal'),
    magic: text(language, 'market.magic'),
    rare: text(language, 'market.rare'),
    unique: text(language, 'market.uniqueItem'),
  }
  return <section className="market-filter-item-search">
    <div className="market-filter-item-selected">
      <strong>{text(language, 'market.itemSearch')}</strong>
      <span>{control?.selectionLabel || text(language, 'market.noItemSelected')}</span>
      {control?.selected.length ? <button type="button" disabled={busy} onClick={onClear}>
        <X />{text(language, 'market.clearItem')}
      </button> : null}
    </div>
    <label className="market-filter-search-box">
      <Search />
      <MarketSearchInput
        query={query}
        disabled={busy || Boolean(control?.disabled)}
        placeholder={text(language, 'market.searchItemNamesOrBaseTypesProgress')}
        onQuery={onQuery}
      />
      {query && <button type="button" onClick={() => onQuery('')} aria-label={text(language, 'common.clear')}><X /></button>}
    </label>
    <div className="market-filter-scope-line">
      <span>{text(language, 'market.searchWithin')} · {itemScopeLabel(view, language)}</span>
      <span>{matches.length} {text(language, 'market.matches')}</span>
    </div>
    <div className="market-filter-item-results">
      {shown.length ? shown.map((candidate) => {
        const option = byKey.get(candidate.key)
        if (!option) return null
        const rarity = officialItemCandidateRarity(candidate, scope)
        return <button
          key={option.key}
          type="button"
          className={`market-filter-item-option${selected.has(option.key) ? ' selected' : ''}`}
          disabled={busy || option.disabled}
          onClick={() => onSelect(option)}
        >
          <span>
            <strong>{option.label}</strong>
            <small>{[option.group, option.item?.type, option.item?.categoryLabel]
              .filter((value, index, values) => value && values.indexOf(value) === index)
              .join(' · ')}</small>
          </span>
          <i data-rarity={rarity}>{rarityLabels[rarity] || rarity}</i>
          {selected.has(option.key) && <Check />}
        </button>
      }) : <div className="market-filter-picker-empty">
        {text(language, 'market.noMatchingItemsChangeTheKeywordOrFilters')}
      </div>}
    </div>
    {shown.length < matches.length && <button className="market-filter-more" type="button" onClick={onMore}>
      {text(language, 'market.loadMore')}
    </button>}
  </section>
}

function PickerDialog({
  target, view, language, busy, showAllStats, onToggleStatsScope, onClose, onSelectControl, onDeselectControl, onAddGroup,
}: {
  target: PickerTarget
  view: MarketFilterView
  language: Language
  busy: boolean
  showAllStats: boolean
  onToggleStatsScope: () => void
  onClose: () => void
  onSelectControl: (control: MarketFilterChoiceControlView, option: MarketFilterOptionView) => Promise<void>
  onDeselectControl: (control: MarketFilterChoiceControlView, option: MarketFilterOptionView) => Promise<void>
  onAddGroup: (option: MarketFilterOptionView) => Promise<void>
}) {
  const control = target.kind === 'control'
    ? view.controls.find((candidate): candidate is MarketFilterChoiceControlView =>
        candidate.kind === 'choice' && candidate.token === target.token)
    : undefined
  const field = control?.field || 'stat-group'
  const sourceOptions = target.kind === 'stat-group-add' ? view.statGroupOptions : control?.options || []
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const [batches, setBatches] = useState(1)
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set())
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const sectionRefs = useRef(new Map<string, HTMLElement>())
  useEffect(() => {
    setQuery('')
    setGroup('')
    setBatches(1)
    setCollapsedSections(new Set())
    sectionRefs.current.clear()
    window.setTimeout(() => inputRef.current?.focus(), 0)
  }, [target.kind, target.kind === 'control' ? target.token : 'stat-group-add'])
  const groups = useMemo(() => [...new Set(sourceOptions.map((option) => option.group).filter(Boolean))] as string[], [sourceOptions])
  const candidates = useMemo(() => {
    const all = sourceOptions.map((option) => optionCandidate(option, field))
    if (field !== 'stats' || showAllStats || !view.statScope?.ids) return all
    return scopeMarketStatCandidates(all, {
      key: view.statScope.key,
      kind: view.statScope.kind,
      complete: view.statScope.complete,
      ids: view.statScope.ids,
    })
  }, [field, showAllStats, sourceOptions, view.statScope])
  const matches = useMemo(
    () => filterOfficialMarketCandidates(
      candidates,
      query,
      group,
      field === 'items' ? itemScope(view) : undefined,
    ),
    [candidates, field, group, query, view],
  )
  const byKey = useMemo(() => new Map(sourceOptions.map((option) => [option.key, option])), [sourceOptions])
  const selected = new Set(control?.selected || [])
  const selectedCount = control?.selected.length || 0
  const uniqueScope = field === 'stats' && view.statScope?.kind === 'unique' && !showAllStats
  const sections = field === 'stats' && !target.kind.startsWith('stat-group')
    ? (uniqueScope ? [
        { id: 'unique', label: text(language, 'market.itemProperties'),
          rows: matches.filter((row) => String(row.value).startsWith('explicit.')) },
        { id: 'implicit', label: text(language, 'market.baseImplicits'),
          rows: matches.filter((row) => /^(implicit|skill)\./.test(String(row.value))) },
      ] : [
        { id: 'prefix', label: text(language, 'market.prefixes'),
          rows: matches.filter((row) => row.affixes?.includes('prefix')) },
        { id: 'suffix', label: text(language, 'market.suffixes'),
          rows: matches.filter((row) => row.affixes?.includes('suffix')) },
        { id: 'other', label: text(language, 'market.otherUnclassified'),
          rows: matches.filter((row) => !row.affixes?.length) },
      ])
    : []
  const shownBySection = sections.map((section) => ({
    ...section,
    shown: officialMarketCandidatePage(section.rows, batches),
  }))
  const shown = sections.length
    ? [...new Map(shownBySection.flatMap((section) => section.shown).map((row) => [row.key, row])).values()]
    : officialMarketCandidatePage(matches, batches)
  const jumpToSection = (sectionId: string) => {
    setCollapsedSections((current) => {
      if (!current.has(sectionId)) return current
      const next = new Set(current)
      next.delete(sectionId)
      return next
    })
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      const list = listRef.current
      const section = sectionRefs.current.get(sectionId)
      if (!list || !section) return
      const top = list.scrollTop + section.getBoundingClientRect().top - list.getBoundingClientRect().top
      list.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
    }))
  }
  const title = target.kind === 'stat-group-add'
    ? text(language, 'market.addStatGroup')
    : field === 'stats'
      ? text(language, 'market.chooseStats')
      : control?.label || text(language, 'market.chooseAnOption')
  const apply = async (option: MarketFilterOptionView) => {
    if (busy || option.disabled) return
    if (target.kind === 'stat-group-add') await onAddGroup(option)
    else if (control) {
      if (control.multiple && selected.has(option.key)) await onDeselectControl(control, option)
      else await onSelectControl(control, option)
    }
  }
  const card = (candidate: OfficialMarketCandidate) => {
    const option = byKey.get(candidate.key)
    if (!option) return null
    const isSelected = selected.has(option.key)
    const description = candidate.description
    const rarity = field === 'items' ? officialItemCandidateRarity(candidate, itemScope(view)) : ''
    const detail = [
      option.item ? [option.item.type, option.item.categoryLabel].filter(Boolean).join(' · ') : '',
      option.group ? (field === 'stats' ? statGroupLabel(option.group, language) : option.group) : '',
      candidate.affixes?.length === 2
        ? text(language, 'market.prefixOrSuffixDependingOnItem')
        : candidate.affixes?.[0] === 'prefix' ? text(language, 'market.prefix')
          : candidate.affixes?.[0] === 'suffix' ? text(language, 'market.suffix') : '',
      option.source && option.source !== option.label ? option.source : '',
      rarity ? text(language, marketItemRarities[rarity]) : '',
      isSelected ? text(language, 'market.selected') : '',
    ].filter(Boolean).join(' · ')
    return <button
      key={option.key}
      type="button"
      className={`market-filter-picker-option${isSelected ? ' selected' : ''}`}
      disabled={busy || option.disabled}
      aria-pressed={isSelected}
      title={control?.multiple && isSelected
        ? text(language, 'market.removeThisOption')
        : undefined}
      onClick={() => void apply(option)}
    >
      <span>
        <strong>{option.label}</strong>
        {description && <small className="market-filter-picker-description">{description}</small>}
        {detail && <small>{detail}</small>}
      </span>
      {isSelected && <Check />}
    </button>
  }
  const showScope = field === 'stats'
  const returnLabel = text(language, 'market.backToFilters')
  return <div className="market-filter-picker-backdrop" onMouseDown={(event) => {
    if (event.target === event.currentTarget && !busy) onClose()
  }}>
    <section className="market-filter-picker" role="dialog" aria-modal="true" aria-label={title}>
      <header>
        <div>
          <strong>{title}</strong>
          <small>{target.kind === 'stat-group-add'
            ? text(language, 'market.andNotIfCountAndWeightedGroupsUseTheOfficial')
            : control?.multiple
              ? text(language, 'market.addedStatsStayActiveUseTheTopRightButtonTo')
              : text(language, 'market.pickOneOptionChangesApplyImmediately')}</small>
        </div>
        <button className="market-filter-picker-return" type="button" disabled={busy} onClick={onClose} title={returnLabel} aria-label={returnLabel}>
          {busy ? <LoaderCircle className="spinning" /> : <ArrowLeft />}
          <span>{selectedCount > 0
            ? text(language, 'market.selectedCount', { returnLabel, selectedCount })
            : returnLabel}</span>
        </button>
      </header>
      <label className="market-filter-picker-search">
        <Search />
        <MarketSearchInput
          inputRef={inputRef}
          query={query}
          disabled={busy}
          onQuery={(value) => {
            setQuery(value)
            setBatches(1)
          }}
          placeholder={field === 'items'
            ? text(language, 'market.searchItemNamesOrBaseTypesProgress')
            : text(language, 'market.filterByKeywordProgress')}
        />
        {query && <button type="button" onClick={() => { setQuery(''); setBatches(1) }}><X /></button>}
      </label>
      {showScope && <div className="market-filter-picker-scope">
        <span>{view.statScopeLabel || text(language, 'market.allItemStats')}</span>
        {view.statScope?.ids && <button type="button" disabled={busy} onClick={onToggleStatsScope}>
          {showAllStats ? <EyeOff /> : <Eye />}
          {showAllStats
            ? text(language, 'market.relatedOnly')
            : text(language, 'market.viewAll')}
        </button>}
      </div>}
      {groups.length > 1 && <div className="market-filter-picker-groups">
        <button type="button" className={!group ? 'active' : ''} onClick={() => { setGroup(''); setBatches(1) }}>
          {text(language, 'common.all')}
        </button>
        {groups.map((name) => <button key={name} type="button" className={group === name ? 'active' : ''}
          onClick={() => { setGroup(name); setBatches(1) }}>
          {field === 'stats' ? statGroupLabel(name, language) : name}
        </button>)}
      </div>}
      <div className="market-filter-picker-meta">
        <span>{matches.length} {text(language, 'market.matches')} · {shown.length} {text(language, 'market.shown')}</span>
        {control?.multiple && <span>{control.selected.length} {text(language, 'market.selectedSuffix')}</span>}
      </div>
      {shownBySection.length > 1 && <nav className="market-filter-picker-section-nav"
        aria-label={text(language, 'market.jumpToAffixSection')}>
        {shownBySection.map((section) => <button key={section.id} type="button"
          aria-controls={`market-filter-picker-section-${section.id}`}
          aria-label={`${section.label} · ${section.rows.length} ${text(language, 'market.matches')}`}
          onClick={() => jumpToSection(section.id)}>
          <span>{section.label}</span>
          <small>{section.rows.length}</small>
        </button>)}
      </nav>}
      <div ref={listRef} className="market-filter-picker-list">
        {shownBySection.length ? shownBySection.map((section) => {
          const collapsed = collapsedSections.has(section.id)
          return <section key={section.id}
            id={`market-filter-picker-section-${section.id}`}
            ref={(element) => {
              if (element) sectionRefs.current.set(section.id, element)
              else sectionRefs.current.delete(section.id)
            }}
            className={`market-filter-picker-section${collapsed ? ' collapsed' : ''}`}>
            <h4>
              <button type="button" className="market-filter-picker-section-toggle"
                aria-expanded={!collapsed}
                aria-controls={`market-filter-picker-section-body-${section.id}`}
                aria-label={`${collapsed
                  ? text(language, 'market.expand')
                  : text(language, 'market.collapse')} ${section.label}`}
                onClick={() => setCollapsedSections((current) => {
                  const next = new Set(current)
                  if (next.has(section.id)) next.delete(section.id)
                  else next.add(section.id)
                  return next
                })}>
                {collapsed ? <ChevronRight /> : <ChevronDown />}
                <span>{section.label}</span>
                <small>{section.rows.length}</small>
              </button>
            </h4>
            {!collapsed && <div id={`market-filter-picker-section-body-${section.id}`} className="market-filter-picker-section-body">
              {section.shown.length
                ? section.shown.map(card)
                : <div className="market-filter-picker-empty">{text(language, 'market.noMatchingStats')}</div>}
            </div>}
          </section>
        }) : shown.length
          ? shown.map(card)
          : <div className="market-filter-picker-empty">
            {text(language, 'market.noMatchingOptions')}
          </div>}
      </div>
      {shown.length < matches.length && <button className="market-filter-picker-more" type="button"
        disabled={busy} onClick={() => setBatches((value) => value + 1)}>
        {text(language, 'market.loadMore')}
      </button>}
    </section>
  </div>
}

function ConditionGroup({
  group, controls, language, busy, collapsed, onCollapse, onToggleGroup, onRemoveGroup, onOpenChoice, onRange,
  onText, onToggle, onSelect,
}: {
  group: MarketFilterConditionGroupView
  controls: MarketFilterControlView[]
  language: Language
  busy: boolean
  collapsed: boolean
  onCollapse: () => void
  onToggleGroup: () => void
  onRemoveGroup: () => void
  onOpenChoice: (control: MarketFilterChoiceControlView) => void
  onRange: (token: string, min: string, max: string) => void
  onText: (token: string, value: string) => void
  onToggle: (token: string, checked: boolean) => void
  onSelect: (token: string, value: string) => void
}) {
  const active = controls.filter(controlIsActive).length
  return <section className={`market-filter-group${group.disabled ? ' disabled' : ''}`} id={`market-filter-group-${group.token}`}>
    <header className="market-filter-group-header">
      <button className="market-filter-group-collapse" type="button" onClick={onCollapse}
        aria-expanded={!collapsed}>
        {collapsed ? <ChevronRight /> : <ChevronDown />}
        <strong>{group.label}</strong>
        {active > 0 && <small>{active}</small>}
      </button>
      <span className="market-filter-group-actions">
        <button type="button" disabled={busy} title={text(language, 'market.enableOrDisableThisGroup')}
          aria-pressed={!group.disabled} onClick={onToggleGroup}><Power /></button>
        <button type="button" disabled={busy} title={text(language, 'market.clearThisGroup')}
          onClick={onRemoveGroup}><Trash2 /></button>
      </span>
    </header>
    {!collapsed && <div className="market-filter-group-body">
      {controls.map((control) => <div className="market-filter-field" key={control.token}>
        {control.kind === 'choice' && <>
          <ChoiceField control={control} language={language} onOpen={() => onOpenChoice(control)} />
          {control.range && <RangeInputs range={control.range} busy={busy} language={language}
            onCommit={(min, max) => onRange(control.range!.token, min, max)} />}
        </>}
        {control.kind === 'range' && <div className="market-filter-range-row">
          <span className="market-filter-choice-label">{control.label}</span>
          <RangeInputs range={control.range} busy={busy} language={language}
            onCommit={(min, max) => onRange(control.range.token, min, max)} />
        </div>}
        {control.kind === 'text' && <NativeText control={control} busy={busy} language={language}
          onCommit={(value) => onText(control.token, value)} />}
        {control.kind === 'toggle' && <NativeToggle control={control} busy={busy}
          onToggle={(checked) => onToggle(control.token, checked)} />}
        {control.kind === 'select' && <NativeSelect control={control} busy={busy}
          onSelect={(value) => onSelect(control.token, value)} />}
      </div>)}
    </div>}
  </section>
}

function StatRow({
  stat, busy, groupDisabled, language, onRemove, onToggle, onRange, onWeight, onTier,
}: {
  stat: MarketFilterSelectedStatView
  busy: boolean
  groupDisabled?: boolean
  language: Language
  onRemove: () => void
  onToggle: () => void
  onRange: (token: string, min: string, max: string) => void
  onWeight: (token: string, value: string) => void
  onTier: (stat: MarketFilterSelectedStatView, min: string, max: string) => void
}) {
  const disabled = Boolean(stat.disabled || groupDisabled)
  const toggleLabel = stat.disabled
    ? text(language, 'market.enableThisStat')
    : text(language, 'market.disableThisStat')
  const description = stat.description || ''
  const rowTitle = [
    stat.groupType ? stat.groupType.toUpperCase() : '',
    stat.outsideScope
      ? text(language, 'market.mayNotApplyToThisItem')
      : '',
    description,
  ].filter(Boolean).join(' · ')
  return <article className={`market-filter-stat-row${disabled ? ' disabled' : ''}${stat.outsideScope ? ' outside' : ''}`} title={rowTitle || undefined}>
    <label className="market-filter-stat-check" title={toggleLabel}>
      <input
        type="checkbox"
        checked={!stat.disabled}
        disabled={busy || groupDisabled}
        aria-label={toggleLabel}
        onChange={onToggle}
      />
      <span aria-hidden="true" />
    </label>
    <div className="market-filter-stat-copy">
      <strong>{stat.label}</strong>
      {description && <small className="market-filter-stat-description">{description}</small>}
    </div>
    <div className="market-filter-stat-controls">
      <RangeInputs range={stat.range} busy={busy} boxes disabled={disabled} language={language}
        onCommit={(min, max) => onRange(stat.range.token, min, max)} />
      {stat.weight && <StatWeightInput weight={stat.weight} busy={busy} disabled={disabled} language={language}
        onCommit={(value) => onWeight(stat.weight!.token, value)} />}
      {stat.tiers?.length ? <select
        className="market-filter-stat-tier"
        value=""
        disabled={busy || disabled}
        onChange={(event) => {
          const tier = stat.tiers?.find((candidate) => candidate.id === event.target.value)
          if (tier) onTier(stat, tier.min, tier.max)
          event.currentTarget.value = ''
        }}
        title={text(language, 'market.chooseTierRange')}
        aria-label={text(language, 'market.chooseTierRange')}
      >
        <option value="">{text(language, 'market.tier')}</option>
        {stat.tiers.map((tier) => <option key={tier.id} value={tier.id}>{tier.label}</option>)}
      </select> : null}
    </div>
    <button className="market-filter-stat-icon-button danger" type="button" disabled={busy}
      title={text(language, 'market.removeStat')}
      aria-label={text(language, 'market.removeStat')}
      onClick={onRemove}><X /></button>
  </article>
}

export function MarketFilterPanel({ realm, language, pagePending, pageError, onClose, onSearch, onMonitor, addingMonitor }: MarketFilterPanelProps) {
  const bridge = window.pob2Market
  const canRead = !pagePending && !pageError
  const [view, setView] = useState<MarketFilterView | null>(null)
  const [tab, setTab] = useState<MarketFilterTab>('stats')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [searching, setSearching] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [picker, setPicker] = useState<PickerTarget | null>(null)
  const [itemQuery, setItemQuery] = useState('')
  const [itemBatches, setItemBatches] = useState(1)
  const [collapsedGroups, setCollapsedGroups] = useState<Map<string, boolean>>(new Map())
  const [editingStatGroup, setEditingStatGroup] = useState<string | null>(null)
  const [showAllStats, setShowAllStats] = useState(false)
  const mountedRef = useRef(true)
  const busyRef = useRef(false)
  const pendingMutationRef = useRef<Promise<boolean> | null>(null)
  const pickerRef = useRef<PickerTarget | null>(null)
  const buyoutEnsuredRef = useRef(false)
  const itemOptionsHydrationRef = useRef(0)
  const groupRefs = useRef(new Map<string, HTMLElement>())
  const tabBodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    busyRef.current = busy
  }, [busy])
  useEffect(() => {
    pickerRef.current = picker
  }, [picker])
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const load = useCallback(async (compact = false, silent = false) => {
    if (!bridge) {
      setLoading(false)
      if (!silent) setError(text(language, 'market.theMarketBrowserIsUnavailable'))
      return
    }
    if (!canRead) return
    if (!compact) setLoading(true)
    if (!silent) setError(null)
    try {
      const next = await bridge.getFilterView(compact)
      if (!mountedRef.current) return
      setView((previous) => mergeCompactView(previous, next))
    } catch (reason: unknown) {
      if (mountedRef.current && !silent) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (mountedRef.current && !compact) setLoading(false)
    }
  }, [bridge, canRead, language])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (loading) return
    const item = view?.controls.find((control) => control.field === 'items')
    if (!item || item.kind !== 'choice') return
    if (item.options.length > 0) {
      itemOptionsHydrationRef.current = 0
      return
    }
    const now = Date.now()
    if (now - itemOptionsHydrationRef.current < 5_000) return
    itemOptionsHydrationRef.current = now
    void load(false, true)
  }, [loading, load, view])

  useEffect(() => {
    tabBodyRef.current?.scrollTo({ top: 0 })
  }, [tab])

  useEffect(() => {
    if (!bridge || !canRead) return
    const timer = window.setInterval(() => {
      if (busyRef.current || pickerRef.current || document.hidden || loading) return
      void load(true, true)
    }, 2_600)
    return () => window.clearInterval(timer)
  }, [bridge, canRead, load, loading])

  useEffect(() => {
    if (!canRead || !view || view.instantBuyout !== false || buyoutEnsuredRef.current || !bridge) return
    buyoutEnsuredRef.current = true
    void bridge.applyFilterMutation({ action: 'ensure-instant-buyout' })
      .then((next) => { if (mountedRef.current) setView((previous) => mergeCompactView(previous, next)) })
      .catch(() => {})
  }, [bridge, canRead, view])

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      if (event.target instanceof Element && event.target.closest('dialog[open]')) return
      if (picker) {
        event.preventDefault()
        if (!busy) setPicker(null)
        return
      }
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [busy, onClose, picker])

  const applyMutation = useCallback(async (mutation: MarketFilterMutation): Promise<boolean> => {
    if (!bridge || busyRef.current) return false
    busyRef.current = true
    setBusy(true)
    setError(null)
    try {
      const next = await bridge.applyFilterMutation(mutation)
      if (mountedRef.current) setView((previous) => mergeCompactView(previous, next))
      return true
    } catch (reason: unknown) {
      if (mountedRef.current) setError(reason instanceof Error ? reason.message : String(reason))
      return false
    } finally {
      busyRef.current = false
      if (mountedRef.current) setBusy(false)
    }
  }, [bridge])

  const mutate = useCallback((mutation: MarketFilterMutation) => {
    if (busyRef.current || addingMonitor) return Promise.resolve(false)
    const pending = applyMutation(mutation)
    pendingMutationRef.current = pending
    void pending.finally(() => {
      if (pendingMutationRef.current === pending) pendingMutationRef.current = null
    })
    return pending
  }, [addingMonitor, applyMutation])

  const commitFocusedInput = () => {
    const focused = document.activeElement
    if (focused instanceof HTMLInputElement) focused.blur()
  }

  const waitForPendingMutation = async (): Promise<boolean> => {
    // Commit the focused input first, then wait until the official form has
    // applied the change before issuing another page-wide command.
    commitFocusedInput()
    const pending = pendingMutationRef.current
    return pending ? await pending : true
  }

  const searchFilters = async () => {
    if (!bridge || !view || loading || clearing || addingMonitor || searching) return
    setSearching(true)
    try {
      if (!await waitForPendingMutation()) return
      if (mountedRef.current && !busyRef.current) onSearch()
    } finally {
      if (mountedRef.current) setSearching(false)
    }
  }

  const monitorFilters = async () => {
    if (!bridge || !view || loading || clearing || addingMonitor || searching) return
    if (!await waitForPendingMutation()) return
    if (mountedRef.current && !busyRef.current) onMonitor()
  }

  const clearFilters = useCallback(async () => {
    if (!bridge || clearing || searching) return
    setClearing(true)
    setError(null)
    let locked = false
    try {
      if (!await waitForPendingMutation()) return
      busyRef.current = true
      setBusy(true)
      locked = true
      await bridge.marketPageCommand('clear')
      await new Promise((resolve) => window.setTimeout(resolve, 180))
      const next = await bridge.getFilterView()
      if (!mountedRef.current) return
      setView((previous) => mergeCompactView(previous, next))
      setItemQuery('')
      setItemBatches(1)
      setShowAllStats(false)
      setEditingStatGroup(null)
      setPicker(null)
      pendingMutationRef.current = null
    } catch (reason: unknown) {
      if (mountedRef.current) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (locked) busyRef.current = false
      if (mountedRef.current) {
        if (locked) setBusy(false)
        setClearing(false)
      }
    }
  }, [bridge, clearing, searching])

  const controls = view?.controls || []
  const itemControl = controls.find((control): control is MarketFilterChoiceControlView =>
    control.kind === 'choice' && control.field === 'items')
  const itemControls = controls.filter((control) => control.tab === 'items' && control.token !== itemControl?.token)
  const conditionControls = controls.filter((control) => control.tab === 'conditions')
  const statsControls = controls.filter((control): control is MarketFilterChoiceControlView =>
    control.kind === 'choice' && control.field === 'stats')
  const selectedStats = view?.selectedStats || []
  const outsideStats = selectedStats.filter((stat) => stat.outsideScope)
  const conditionGroups = useMemo(() => {
    if (!view) return []
    const known = view.groups.filter((group) => group.tab === 'conditions'
      && conditionControls.some((control) => control.groupToken === group.token))
    const knownTokens = new Set(known.map((group) => group.token))
    const fallbackTokens = [...new Set(conditionControls.map((control) => control.groupToken).filter(Boolean))]
      .filter((token): token is string => Boolean(token) && !knownTokens.has(token!))
    return [
      ...known,
      ...fallbackTokens.map((token) => ({
        token,
        label: conditionControls.find((control) => control.groupToken === token)?.group
          || text(language, 'market.otherConditions'),
        tab: 'conditions' as const,
        controlTokens: conditionControls.filter((control) => control.groupToken === token).map((control) => control.token),
      })),
    ]
  }, [conditionControls, language, view])
  const orphanConditionControls = conditionControls.filter((control) =>
    !conditionGroups.some((group) => group.token === control.groupToken))
  const itemBasicControls = itemControls
    .filter((control) => ITEM_BASIC_FIELD_ORDER.includes(control.field))
    .sort((left, right) => ITEM_BASIC_FIELD_ORDER.indexOf(left.field) - ITEM_BASIC_FIELD_ORDER.indexOf(right.field))
  const itemControlGroups = useMemo(() => {
    const groups = new Map<string, MarketFilterControlView[]>()
    for (const control of itemControls) {
      if (ITEM_BASIC_FIELD_ORDER.includes(control.field)) continue
      const label = control.group || text(language, 'market.otherItemFilters')
      const rows = groups.get(label) || []
      rows.push(control)
      groups.set(label, rows)
    }
    return [...groups]
  }, [itemControls, language])
  const statGroupOptions = useMemo(() => {
    const unique = new Map<string, MarketFilterOptionView>()
    for (const option of view?.statGroupOptions || []) {
      if (!unique.has(String(option.value))) unique.set(String(option.value), option)
    }
    return [...unique.values()]
  }, [view?.statGroupOptions])
  const pickerControl = picker?.kind === 'control'
    ? controls.find((control): control is MarketFilterChoiceControlView =>
        control.kind === 'choice' && control.token === picker.token)
    : undefined

  const setRange = (token: string, min: string, max: string) => {
    void mutate({ action: 'set-range', token, min, max })
  }
  const selectOption = useCallback(async (control: MarketFilterChoiceControlView, option: MarketFilterOptionView) => {
    if (busyRef.current || option.disabled) return
    const applied = await mutate({ action: 'select', token: control.token, key: option.key })
    if (applied && !control.multiple) setPicker(null)
  }, [mutate])
  const deselectOption = useCallback(async (control: MarketFilterChoiceControlView, option: MarketFilterOptionView) => {
    await mutate({ action: 'deselect', token: control.token, key: option.key })
  }, [mutate])
  const addStatGroup = useCallback(async (option: MarketFilterOptionView) => {
    const applied = await mutate({ action: 'stat-group-add', key: option.key })
    if (applied) setPicker(null)
  }, [mutate])
  const selectItem = async (option: MarketFilterOptionView) => {
    if (!itemControl || option.disabled) return
    await mutate({ action: 'select', token: itemControl.token, key: option.key })
  }
  const openPicker = (control: MarketFilterChoiceControlView) => {
    setPicker({ kind: 'control', token: control.token })
  }
  const scrollToGroup = (token: string) => {
    const element = groupRefs.current.get(token)
      || document.getElementById(`market-filter-group-${token}`)
    element?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }
  const setGroupCollapsed = (token: string, collapsed: boolean) => {
    setCollapsedGroups((current) => {
      const next = new Map(current)
      next.set(token, collapsed)
      return next
    })
  }
  const groupIsCollapsed = (token: string, fallback = false) =>
    collapsedGroups.get(token) ?? fallback
  const addControlForGroup = (group: MarketFilterStatGroupView) =>
    statsControls.find((control) => control.groupToken === group.token) || statsControls[0]

  const renderControl = (control: MarketFilterControlView) => {
    if (control.kind === 'choice') return <div className="market-filter-field" key={control.token}>
      <ChoiceField control={control} language={language} onOpen={() => openPicker(control)} />
      {control.range && <RangeInputs range={control.range} busy={busy} language={language}
        onCommit={(min, max) => setRange(control.range!.token, min, max)} />}
    </div>
    if (control.kind === 'range') return <div className="market-filter-field" key={control.token}>
      <div className="market-filter-range-row">
        <span className="market-filter-choice-label">{control.label}</span>
        <RangeInputs range={control.range} busy={busy} language={language}
          onCommit={(min, max) => setRange(control.range.token, min, max)} />
      </div>
    </div>
    if (control.kind === 'text') return <NativeText key={control.token} control={control} busy={busy} language={language}
      onCommit={(value) => void mutate({ action: 'set-text', token: control.token, value })} />
    if (control.kind === 'toggle') return <NativeToggle key={control.token} control={control} busy={busy}
      onToggle={(checked) => void mutate({ action: 'set-toggle', token: control.token, checked })} />
    return <NativeSelect key={control.token} control={control} busy={busy}
      onSelect={(value) => void mutate({ action: 'set-select', token: control.token, value })} />
  }

  const renderItems = () => {
    if (!view) return null
    return <>
      <div className="market-filter-guide">
        <SlidersHorizontal />
        <span>{text(language, 'market.chooseAnItemBaseOrCategoryFirstCondition')}</span>
      </div>
      {itemBasicControls.length > 0 && <section className="market-filter-section market-filter-item-basics">
        <h3>{text(language, 'common.itemFilters')}</h3>
        <div className="market-filter-fields">{itemBasicControls.map(renderControl)}</div>
      </section>}
      <ItemSearchBox
        control={itemControl}
        view={view}
        query={itemQuery}
        batches={itemBatches}
        language={language}
        busy={busy}
        onQuery={(value) => { setItemQuery(value); setItemBatches(1) }}
        onMore={() => setItemBatches((value) => value + 1)}
        onSelect={(option) => void selectItem(option)}
        onClear={() => {
          const key = itemControl?.selected[0]
          if (itemControl && key) void mutate({ action: 'deselect', token: itemControl.token, key })
        }}
      />
      {itemControlGroups.map(([group, rows]) => <section className="market-filter-section" key={group}>
        <h3>{group}</h3>
        <div className="market-filter-fields">{rows.map(renderControl)}</div>
      </section>)}
    </>
  }

  const renderConditions = () => {
    if (!view) return null
    return <>
      <div className="market-filter-guide">
        <SlidersHorizontal />
        <span>{text(language, 'market.conditionsReuseTheOfficialQueryGroupEnable')}</span>
      </div>
      {conditionGroups.length > 0 && <nav className="market-filter-group-nav"
        aria-label={text(language, 'market.jumpToFilterGroup')}>
        {conditionGroups.map((group) => <button key={group.token} type="button" onClick={() => scrollToGroup(group.token)}>
          {group.label}
          <small>{conditionControls.filter((control) => control.groupToken === group.token && controlIsActive(control)).length}</small>
        </button>)}
      </nav>}
      {conditionGroups.map((group) => {
        const rows = conditionControls.filter((control) => control.groupToken === group.token)
        const collapsed = groupIsCollapsed(group.token, 'collapsed' in group ? group.collapsed : false)
        return <div key={group.token} ref={(node) => {
          if (node) groupRefs.current.set(group.token, node)
          else groupRefs.current.delete(group.token)
        }}>
          <ConditionGroup
            group={group}
            controls={rows}
            language={language}
            busy={busy}
            collapsed={collapsed}
            onCollapse={() => setGroupCollapsed(group.token, !collapsed)}
            onToggleGroup={() => void mutate({ action: 'group-toggle', token: group.token })}
            onRemoveGroup={() => void mutate({ action: 'group-remove', token: group.token })}
            onOpenChoice={openPicker}
            onRange={setRange}
            onText={(token, value) => void mutate({ action: 'set-text', token, value })}
            onToggle={(token, checked) => void mutate({ action: 'set-toggle', token, checked })}
            onSelect={(token, value) => void mutate({ action: 'set-select', token, value })}
          />
        </div>
      })}
      {orphanConditionControls.length > 0 && <section className="market-filter-group">
        <header className="market-filter-group-header"><strong>{text(language, 'market.otherConditions')}</strong></header>
        <div className="market-filter-group-body">{orphanConditionControls.map(renderControl)}</div>
      </section>}
      {!conditionGroups.length && !orphanConditionControls.length && <p className="market-filter-muted">
        {text(language, 'market.noConditionFieldsAreAvailable')}
      </p>}
    </>
  }

  const renderStats = () => {
    if (!view) return null
    const groups = view.statGroups
    return <>
      {outsideStats.length > 0 && <div className="market-filter-scope-warning">
        <AlertTriangle />
        <span>{text(language, 'market.unrelatedStatsWarning', { count: outsideStats.length })}</span>
        <button type="button" disabled={busy} onClick={() => void mutate({
          action: 'prune-stats',
          statIds: [...new Set(outsideStats.map((stat) => stat.id))],
        })}>{text(language, 'market.clearTheseConditions')}</button>
      </div>}
      {groups.length > 0 ? <div className="market-filter-stat-groups">
        {groups.map((group) => {
          const stats = selectedStats.filter((stat) => stat.groupToken === group.token)
          const addControl = addControlForGroup(group)
          const operatorOptions = statGroupOptions.some((option) => String(option.value) === String(group.type))
            ? statGroupOptions
            : [...statGroupOptions, { key: group.type, value: group.type, label: group.type }]
          const editing = editingStatGroup === group.token
          const groupDisabled = Boolean(group.disabled)
          return <section className={`market-filter-stat-group${groupDisabled ? ' disabled' : ''}`} key={group.token}>
            <header className="market-filter-stat-group-header">
              <label className="market-filter-stat-check" title={groupDisabled
                ? text(language, 'market.enableThisStatGroup')
                : text(language, 'market.disableThisStatGroup')}>
                <input
                  type="checkbox"
                  checked={!groupDisabled}
                  disabled={busy}
                  aria-label={groupDisabled
                    ? text(language, 'market.enableThisStatGroup')
                    : text(language, 'market.disableThisStatGroup')}
                  onChange={() => void mutate({ action: 'stat-group-toggle', token: group.token })}
                />
                <span aria-hidden="true" />
              </label>
              <strong className="market-filter-stat-group-title" title={group.tip}>{group.label}</strong>
              <button className="market-filter-stat-icon-button" type="button" disabled={busy}
                aria-expanded={editing}
                title={text(language, 'market.editStatGroup')}
                aria-label={text(language, 'market.editStatGroup')}
                onClick={() => setEditingStatGroup(editing ? null : group.token)}><SquarePen /></button>
              {group.removable && <button className="market-filter-stat-icon-button danger" type="button" disabled={busy}
                title={text(language, 'market.removeStatGroup')}
                aria-label={text(language, 'market.removeStatGroup')}
                onClick={() => void mutate({ action: 'stat-group-remove', token: group.token })}><X /></button>}
            </header>
            {editing && <div className="market-filter-stat-group-editor">
              <label>
                <span>{text(language, 'market.groupType')}</span>
                <select value={group.type} disabled={busy}
                  onChange={(event) => {
                    const option = operatorOptions.find((candidate) => String(candidate.value) === event.target.value)
                    if (option) void mutate({ action: 'stat-group-operator', token: group.token, key: option.key })
                    setEditingStatGroup(null)
                  }}>
                  {operatorOptions.map((option) => <option key={`${String(option.value)}-${option.key}`} value={String(option.value)}>{option.label}</option>)}
                </select>
              </label>
            </div>}
            {group.hasRange && <div className="market-filter-stat-group-range">
              <span>{text(language, 'market.groupRange')}</span>
              <RangeInputs
                range={{ token: group.token, min: group.min, max: group.max, disabled: groupDisabled }}
                busy={busy}
                boxes
                disabled={groupDisabled}
                language={language}
                onCommit={(min, max) => void mutate({ action: 'stat-group-range', token: group.token, min, max })}
              />
            </div>}
            {stats.length > 0 && <div className="market-filter-stat-list">
              {stats.map((stat) => <StatRow key={stat.token} stat={stat} busy={busy} groupDisabled={groupDisabled} language={language}
                onRemove={() => void mutate({ action: 'stat-remove', token: stat.token })}
                onToggle={() => void mutate({ action: 'stat-toggle', token: stat.token })}
                onRange={setRange}
                onWeight={(token, value) => void mutate({ action: 'set-weight', token, value })}
                onTier={(target, min, max) => setRange(target.range.token, min, max)} />)}
            </div>}
            {addControl && <button className="market-filter-stat-add-row" type="button"
              disabled={busy || groupDisabled || Boolean(addControl.disabled)}
              onClick={() => openPicker(addControl)}>
              <span><Plus />{text(language, 'market.addStatFilter')}</span>
              <ChevronDown />
            </button>}
          </section>
        })}
      </div> : <div className="market-filter-empty market-filter-stat-empty">
        <SlidersHorizontal />
        <strong>{text(language, 'market.noStatGroups')}</strong>
        <span>{text(language, 'market.addAGroupToStartFilteringByStats')}</span>
      </div>}
      <div className="market-filter-stat-group-add-row">
        <button className="market-filter-stat-add-row market-filter-stat-add-group" type="button"
          disabled={busy || !view.statGroupOptions.length}
          onClick={() => setPicker({ kind: 'stat-group-add' })}>
          <span><Plus />{text(language, 'market.addStatGroup')}</span>
          <ChevronDown />
        </button>
      </div>
    </>
  }

  const renderBody = () => {
    if ((pagePending && bridge) || (loading && !view && !pageError)) return <div className="market-filter-loading" role="status">
      <LoaderCircle />
      <span>{text(language, 'market.readingOfficialFiltersProgress')}</span>
    </div>
    if (pageError || (error && !view)) return <div className="market-filter-error" role="alert">
      <strong>{text(language, 'market.filtersCouldNotBeLoaded')}</strong>
      <span>{pageError || error}</span>
      {!pageError && <button type="button" onClick={() => void load()}>{text(language, 'common.retry')}</button>}
    </div>
    if (!view) return null
    return <div className="market-filter-tab-body" ref={tabBodyRef}>
      {tab === 'items' ? renderItems() : tab === 'conditions' ? renderConditions() : renderStats()}
    </div>
  }

  return <aside className="market-filter-panel" data-realm={realm}
    aria-label={text(language, 'market.marketEnhancedFilters')}>
    <header className="market-filter-panel-header">
      <button className="market-filter-back" type="button" onClick={onClose}
        title={text(language, 'market.backToEquipmentList')}>
        <ArrowLeft />
        <span>{text(language, 'market.backToEquipmentList')}</span>
      </button>
      <div className="market-filter-panel-title">
        <strong>{text(language, 'market.marketSearchEnhanced')}</strong>
      </div>
      <div className="market-filter-panel-actions">
        <button type="button" disabled={!canRead || !view || loading || clearing || searching || addingMonitor} onClick={() => void clearFilters()}
          title={text(language, 'market.clearAllFilterConditions')}>
          {clearing ? <LoaderCircle className="spinning" /> : <Eraser />}
          {text(language, 'common.clear')}
        </button>
        <button className="primary" type="button" disabled={!canRead || !view || loading || clearing || searching || addingMonitor} onClick={() => void searchFilters()}
          title={text(language, 'market.searchOfficialMarket')}>
          {searching ? <LoaderCircle className="spinning" /> : <Search />}{text(language, 'common.search')}
        </button>
        <button className="live-monitor-button" type="button" disabled={!canRead || !view || loading || clearing || searching || addingMonitor} onClick={() => void monitorFilters()}
          title={text(language, 'market.monitorTheCurrentSearchConditions')}>
          {addingMonitor ? <LoaderCircle className="spinning" /> : <BellRing />}
          {text(language, 'market.liveMonitor')}
        </button>
      </div>
    </header>
    <nav className="market-filter-tabs" role="tablist" aria-label={text(language, 'market.filterSections')}>
      {([
        ['items', text(language, 'market.items')],
        ['conditions', text(language, 'market.conditions')],
        ['stats', text(language, 'market.stats')],
      ] as Array<[MarketFilterTab, string]>).map(([id, label]) => <button
        key={id}
        type="button"
        role="tab"
        aria-selected={tab === id}
        className={tab === id ? 'active' : ''}
        onClick={() => {
          setTab(id)
          setEditingStatGroup(null)
          setPicker(null)
        }}
      >
        <span>{label}</span>
        {id !== 'items' && view && <small>{view.counts[id]}</small>}
      </button>)}
    </nav>
    <div className="market-filter-content">
      {canRead && error && view && <div className="market-filter-inline-error" role="alert">
        <span>{error}</span>
        <button type="button" onClick={() => {
          pendingMutationRef.current = null
          setError(null)
        }}><X /></button>
      </div>}
      {renderBody()}
    </div>
    {canRead && picker && view && (picker.kind === 'stat-group-add' || pickerControl) && <PickerDialog
      target={picker}
      view={view}
      language={language}
      busy={busy}
      showAllStats={showAllStats}
      onToggleStatsScope={() => setShowAllStats((value) => !value)}
      onClose={() => setPicker(null)}
      onSelectControl={selectOption}
      onDeselectControl={deselectOption}
      onAddGroup={addStatGroup}
    />}
  </aside>
}
