import { marketItemRarities } from '@/i18n/market'
import { cleanup, computed, effect, keymap, List, Scroll, signal, Text, View, type InputRef, type ListRef } from 'nsh'
import { Button } from 'nsh/base'
import { currentWindow } from 'nsh/desktop'
import type { Language } from '@/i18n/translationLoader'
import type { MarketStatTier } from '@/engine/marketStatTiers'
import { filterScope } from './marketFilterScope'
import { marketModifierDescription } from './marketModifierDescription'
import { filterOption, filterTitle, marketCategory, marketGroup, marketSelection, marketText, tierText } from './marketTranslation'
import type { MarketFilterTab } from '@/types/marketFilter'
import type { FilterOption, FilterRow, FilterSnapshot, StatSection } from '../market-filter-page'
import { Action, Caption, Field, row } from './controls'
import { Command as ToolbarButton } from './WorkbenchShell'
import type { Translate } from '@/i18n/desktop'

export interface FilterReply { action: string; snapshot: FilterSnapshot }
type Mode = 'list' | 'options' | 'add' | 'operator' | 'tiers'
type Section = 'all' | StatSection
type Command = Record<string, unknown>

const itemOrder = ['category', 'price', 'rarity', 'status', 'ilvl', 'quality']
const rank = (item: FilterRow) => {
  const index = itemOrder.indexOf(item.field ?? '')
  return index < 0 ? itemOrder.length : index
}
const validNumber = (s: string) => !s || (/^-?\d+(\.\d+)?$/.test(s) && Number.isFinite(Number(s)))

export function MarketFilterPanel(props: {
  t: Translate; language: Language; locked: boolean; reply: FilterReply | null;
  send: (command: Command, after?: Command[]) => void;
  initialTab: MarketFilterTab; onTab: (tab: MarketFilterTab) => void;
  canMonitor: boolean; close: () => void
}) {
  const { t } = props
  const tab = signal<MarketFilterTab>(props.initialTab)
  const mode = signal<Mode>('list')
  const view = signal<FilterSnapshot | null>(null)
  const choices = signal<FilterSnapshot | null>(null)
  const active = signal<FilterRow | null>(null)
  const term = signal('')
  const conditionQuery = signal('')
  const offset = signal(0)
  const section = signal<Section>('all')
  const optionGroup = signal('')
  const showCategories = signal(false)
  const folded = signal<Record<string, boolean>>({})
  const locked = () => props.locked
  const itemPicker = computed(() => view()?.rows.find(item => item.field === 'items' && item.kind === 'choice'))
  const statPicker = computed(() => view()?.rows.find(item => item.field === 'stats' && !item.disabled
    && !view()?.rows.some(group => group.token === item.groupToken && group.disabled)))
  const headers = computed(() => view()?.rows.filter(item => item.tab === tab() && (item.kind === 'section' || item.kind === 'group')) ?? [])
  const isFolded = (header: FilterRow) => !(tab() === 'conditions' && conditionQuery().trim())
    && (folded()[header.token] ?? (header.kind === 'section' && !!header.collapsed))
  const visibleRows = computed(() => {
    const hidden = new Set(headers().filter(isFolded).map(header => header.token))
    const quick = tab() === 'items' ? itemPicker() : tab() === 'stats' ? statPicker() : undefined
    const rows = (view()?.rows ?? []).filter(item => item.tab === tab() && item.token !== quick?.token && !hidden.has(item.groupToken ?? ''))
    if (tab() === 'items') return rows.sort((a, b) => rank(a) - rank(b))
    const query = conditionQuery().trim().toLowerCase()
    if (tab() !== 'conditions' || !query) return rows
    const matches = (item: FilterRow) => `${filterTitle(t, item)} ${item.label}`.toLowerCase().includes(query)
    const groups = new Set(headers().filter(matches).map(header => header.token))
    const matching = rows.filter(item => item.kind !== 'section' && (groups.has(item.groupToken ?? '') || matches(item)))
    const parents = new Set(matching.map(item => item.groupToken))
    const tokens = new Set(matching.map(item => item.token))
    return rows.filter(item => item.kind === 'section' ? parents.has(item.token) : tokens.has(item.token))
  })
  let filterList: ListRef | undefined
  function jumpTo(header: FilterRow) {
    folded.set({ ...folded(), [header.token]: false })
    const index = visibleRows().findIndex(item => item.token === header.token)
    if (index >= 0) filterList?.scrollToIndex({ index, animated: false })
  }
  let optionList: ListRef | undefined
  let pickerInput: InputRef | undefined
  const pickerFocused = signal(false)
  const allStats = signal(false)
  const scope = computed(() => filterScope(view()?.context))
  const outside = computed(() => [...new Set((view()?.rows ?? []).flatMap(item =>
    item.statId && scope().outside(item.statId) ? [item.statId] : []))])
  const tiers = computed(() => scope().tiers(active()?.statId))
  const uniqueScope = () => scope().kind === 'unique' && !allStats()
  const sectionNames = computed<Record<StatSection, string>>(() => ({
    prefix: t('market.prefixes'), suffix: t('market.suffixes'),
    other: t('common.other'), unique: t('market.itemProperties'),
    implicit: t('market.baseImplicits'),
  }))
  const scopeLabel = () => {
    const current = scope()
    if (current.kind === 'all') return t('market.allItemStats')
    const suffix = !current.ids ? t('market.unknownScopeShowingAll')
      : !current.complete ? t('market.partialCatalog') : ''
    const context = view()?.context
    return [marketSelection(t, context) || marketCategory(t, context), suffix].filter(Boolean).join(' · ')
  }
  const scopeToggle = () => allStats() ? t('market.useItemScope')
    : t('market.showAllStats')

  // Only unsent fields are local. Rows with the same stat ID can have different tokens.
  const drafts = signal<Record<string, FilterRow>>({})
  const draft = (item: FilterRow) => drafts()[item.token] ?? item
  function stage(item: FilterRow, changes: Partial<FilterRow>) {
    const next = { ...drafts() }
    const edit = { ...draft(item), ...changes }
    if ((['min', 'max', 'weight', 'value'] as const).every(key => (edit[key] ?? '') === (item[key] ?? ''))) delete next[item.token]
    else next[item.token] = edit
    drafts.set(next)
  }
  const pending = computed(() => {
    const commands: Command[] = []
    for (const edit of Object.values(drafts())) {
      const item = view()?.rows.find(row => row.token === edit.token)!
      const min = edit.min?.trim() ?? ''
      const max = edit.max?.trim() ?? ''
      const weight = edit.weight?.trim() ?? ''
      if (!validNumber(min) || !validNumber(max) || !validNumber(weight) || (min && max && Number(min) > Number(max))) {
        return { commands, invalid: item }
      }
      if (item.rangeToken && (min !== (item.min ?? '') || max !== (item.max ?? ''))) {
        commands.push({ action: item.kind === 'group' ? 'stat-group-range' : 'set-range', token: item.rangeToken, textRange: { min, max } })
      }
      if (item.weight != null && weight !== item.weight) commands.push({ action: 'set-weight', token: item.token, value: weight })
      if (item.kind === 'text' && edit.value !== item.value) commands.push({ action: 'set-text', token: item.token, value: edit.value?.trim() ?? '' })
    }
    return { commands, invalid: null }
  })
  const dirty = computed(() => Object.keys(drafts()).length > 0)
  const blocked = () => locked() || !!pending().invalid
  function commit(...after: Command[]) {
    if (blocked()) return
    const commands = [...pending().commands, ...after]
    if (commands.length) props.send(commands[0], commands.slice(1))
    else drafts.set({})
  }
  const send = (action: string, extra = {}) => commit({ action, ...extra })
  const refreshOptions = signal(false)
  const cursor = signal(-1)
  const acceptFirst = signal(false)
  let inputTimer: ReturnType<typeof setTimeout> | undefined
  cleanup(() => clearTimeout(inputTimer))
  function list() {
    clearTimeout(inputTimer)
    refreshOptions.set(false)
    acceptFirst.set(false)
    cursor.set(-1)
    term.set('')
    active.set(null)
    choices.set(null)
    mode.set('list')
  }
  function changeTab(next: MarketFilterTab) {
    list()
    tab.set(next)
    props.onTab(next)
    if (next !== 'conditions') pickerInput?.focus()
    filterList?.scrollToOffset({ offset: 0, animated: false })
  }
  function back() {
    if (locked()) return
    if (mode() !== 'list') list()
    else if (tab() === 'conditions' && conditionQuery()) conditionQuery.set('')
    else if (dirty()) drafts.set({})
    else props.close()
  }
  const window = currentWindow()
  effect(() => {
    if (!locked() && window.state()?.focused) {
      keymap.bind('escape', back, { when: 'always' })
      keymap.bind('mod+enter', () => submit('search'), { when: 'always' })
    }
  })
  // Windows text fields consume raw key events. Bind only for the picker, never range inputs.
  effect(() => {
    if (pickerFocused() && mode() === 'options') {
      keymap.bind('up', () => moveCursor(-1), { when: 'always', repeat: true })
      keymap.bind('down', () => moveCursor(1), { when: 'always', repeat: true })
    }
  })
  let lastReply: FilterReply | null = null
  let requestedTerm = ''
  let pickerLanguage = props.language
  effect(() => {
    if (pickerLanguage === props.language) return
    pickerLanguage = props.language
    if (mode() === 'options') findOptions(term())
  })
  effect(() => {
    const reply = props.reply
    if (!reply || reply === lastReply) return
    lastReply = reply
    if (reply.action === 'options') {
      if (mode() !== 'options' || requestedTerm !== term().trim() || refreshOptions()) return
      choices.set(reply.snapshot)
      cursor.set(term().trim() ? firstChoice() : -1)
      if (reply.snapshot.options.length) optionList?.scrollToIndex({ index: Math.max(cursor(), 0), animated: false })
      return
    }
    // A poll started just before the user typed must not replace their edit target.
    if (reply.action === 'poll' && (mode() !== 'list' || dirty())) return
    if (JSON.stringify(reply.snapshot.context) !== JSON.stringify(view()?.context)) allStats.set(false)
    drafts.set({})
    view.set(reply.snapshot)
    if (reply.action === 'poll') return
    if (reply.action === 'clear') { folded.set({}); conditionQuery.set('') }
    if (mode() === 'options' && active()?.field === 'stats' && ['select', 'stat-remove', 'set-range', 'set-weight'].includes(reply.action)) {
      const picker = reply.snapshot.rows.find(row => row.field === 'stats' && row.groupToken === active()?.groupToken)
      if (picker && !picker.disabled) {
        active.set(picker)
        // Keep the current page and reveal the newly added stat's range inputs.
        const page = choices()
        if (page && (reply.action === 'select' || reply.action === 'stat-remove')) {
          const updated = page.options.map(option => ({ ...option, selected: matchingStats(option).length > 0 }))
          const added = updated.findIndex((option, i) => option.selected && !page.options[i].selected)
          choices.set({ ...page, options: updated })
          if (added >= 0) optionList?.scrollToIndex({ index: added, animated: false })
        }
        cursor.set(-1)
        return
      }
    }
    list()
  })
  const timer = setInterval(() => {
    if (!locked() && mode() === 'list' && !dirty()) props.send({ action: 'poll' })
  }, 2600)
  cleanup(() => clearInterval(timer))

  function openOptions(start: number, part: Section = section()) {
    if (locked() || !active()) return
    clearTimeout(inputTimer)
    refreshOptions.set(false)
    const field = active()?.field
    const picker = field === 'items' || field === 'stats' ? field : 'other'
    offset.set(start)
    section.set(part)
    requestedTerm = term().trim()
    props.send({ action: 'options', token: active()!.token, term: requestedTerm, offset: start, picker, section: part, group: optionGroup(),
      ids: picker === 'stats' && !allStats() ? scope().ids ?? null : null, language: props.language })
  }
  effect(() => {
    if (refreshOptions() && !locked() && mode() === 'options') openOptions(0)
  })
  function findOptions(text: string) {
    clearTimeout(inputTimer)
    refreshOptions.set(false)
    acceptFirst.set(false)
    cursor.set(-1)
    term.set(text)
    offset.set(0)
    choices.set(null)
    inputTimer = setTimeout(() => refreshOptions.set(true), 150)
  }
  function openPicker(item: FilterRow, text?: string) {
    if (item.disabled) return
    // A newly mounted Windows input can take autoFocus before its focus handler is attached.
    pickerFocused.set(true)
    active.set(item)
    showCategories.set(false)
    optionGroup.set('')
    section.set('all')
    mode.set('options')
    if (text != null) findOptions(text)
    else {
      pickerInput?.focus()
      openOptions(0)
    }
  }
  function toggleScope() {
    allStats.set(!allStats())
    if (mode() === 'options') openOptions(0, 'all')
  }
  function matchingStats(option: FilterOption) {
    return view()?.rows.filter(row => row.kind === 'stat' && row.groupToken === active()?.groupToken && row.statId === option.statId) ?? []
  }
  function selectedStat(option: FilterOption) {
    if (!option.statId || !option.selected) return
    const matches = matchingStats(option)
    return matches.length === 1 ? matches[0] : undefined
  }
  function choose(option: FilterOption) {
    if (blocked() || option.disabled) return
    const key = option.key
    const token = active()?.token
    if (mode() === 'add') return send('stat-group-add', { key })
    if (mode() === 'operator') return send('stat-group-operator', { token, key })
    if (active()?.kind === 'select') return send('set-select', { token, value: key })
    if (active()?.field === 'stats' && option.selected) {
      const stat = selectedStat(option)
      if (stat) send('stat-remove', { token: stat.token })
      return
    }
    send(option.selected && active()?.field !== 'items' ? 'deselect' : 'select', { token, key })
  }
  const options = () => (mode() === 'options' ? choices() : view())?.options ?? []
  const selectable = (option: FilterOption) => !option.disabled && (!option.selected || active()?.field === 'items')
  const firstChoice = () => options().findIndex(selectable)
  function moveCursor(step: number) {
    if (locked()) return
    const start = cursor() < 0 && step < 0 ? options().length : cursor()
    for (let i = start + step; i >= 0 && i < options().length; i += step) {
      if (!selectable(options()[i])) continue
      cursor.set(i)
      optionList?.scrollToIndex({ index: i, viewPosition: 0.5, animated: false })
      break
    }
  }
  function acceptChoice() {
    if (!choices()) {
      acceptFirst.set(!!term().trim())
      if (!locked()) openOptions(0)
      return
    }
    const option = options()[cursor()]
    if (!option || !selectable(option) || blocked()) return
    if (active()?.field === 'stats') pickerInput?.setSelection(0, term().length)
    choose(option)
  }
  effect(() => {
    if (acceptFirst() && choices() && !locked()) {
      acceptFirst.set(false)
      acceptChoice()
    }
  })
  const selectingItem = () => mode() === 'options' && active()?.field === 'items' && (!!term().trim() || cursor() >= 0)
  const canSubmit = () => !blocked() && !!view() && (!selectingItem() || cursor() >= 0)
  function submit(action: 'search' | 'monitor') {
    if (!canSubmit()) return
    if (selectingItem()) commit({ action: 'select', token: active()?.token, key: options()[cursor()].key }, { action })
    else send(action)
  }
  const tabs = computed(() => [
    ['items', t('market.itemSearch')],
    ['conditions', t('market.conditions')],
    ['stats', t('market.stats')],
  ] as const)
  const label = (item: FilterRow) => {
    const suffix = item.field === 'category' ? marketCategory(t, view()?.context, item.value) : marketText(t, item.value)
    return filterTitle(t, item) + (suffix ? ': ' + suffix : '') + (item.checked ? ' ✓' : '')
  }
  const rowDescription = (item: FilterRow) => item.kind === 'stat'
    ? marketModifierDescription(props.language, item.statId, item.label.replace(/^#\d+ · /, '')) : undefined
  const optionDescription = (option: FilterOption) => option.description || (active()?.field === 'stats'
    ? marketModifierDescription(props.language, option.statId, option.label) : undefined)
  const quickPicker = () => mode() === 'options' ? active() : tab() === 'items' ? itemPicker() : tab() === 'stats' ? statPicker() : undefined
  const quickLabel = () => quickPicker()?.field === 'items' ? t('market.searchItemNamesOrBaseTypes')
    : quickPicker()?.field === 'stats' ? t('market.quickStatSearch')
    : t('market.findOption')
  const searchLabel = () => selectingItem() ? t('market.selectAndSearch')
    : dirty() ? t('market.applyAndSearch') : t('market.searchMarketplace')
  const apply = () => commit()
  function Fields(props: { item: FilterRow }) {
    const item = () => props.item
    const title = () => ' · ' + filterTitle(t, item())
    const disabled = () => locked() || !!item().disabled
    return <View style={{ ...row, gap: 4, flexGrow: 1 }}>
      <If when={!!item().rangeToken}>
        <Field compact label={t('market.filterMinimum') + title()} placeholder={t('market.min')}
          value={draft(item()).min ?? ''} onChange={min => stage(item(), { min })} onSubmit={apply} disabled={disabled()} />
        <Field compact label={t('market.filterMaximum') + title()} placeholder={t('market.max')}
          value={draft(item()).max ?? ''} onChange={max => stage(item(), { max })} onSubmit={apply} disabled={disabled()} />
      </If>
      <If when={item().weight != null}>
        <Field compact label={t('market.statWeight') + title()} placeholder={t('market.weight')}
          value={draft(item()).weight ?? ''} onChange={weight => stage(item(), { weight })} onSubmit={apply} disabled={disabled()} />
      </If>
      <If when={item().kind === 'text'}>
        <Field label={t('market.filterText') + title()} placeholder={filterTitle(t, item())}
          value={draft(item()).value ?? ''} onChange={value => stage(item(), { value })} onSubmit={apply} disabled={disabled()} />
      </If>
    </View>
  }
  const compact = signal(false)
  const short = signal(false)
  const categoriesVisible = () => !short() || showCategories()
  const categoryLabel = () => {
    const part = section()
    return [marketGroup(t, optionGroup()), part === 'all' ? '' : sectionNames()[part]].filter(Boolean).join(' · ')
      || t('market.categories')
  }
  const strip = { flexDirection: 'row', alignItems: 'center', gap: 4 } as const
  return <View style={{ flex: 1, minHeight: 0, gap: 6, padding: 8 }} onLayout={({ bounds }) => {
    compact.set(bounds.size.width < 420)
    short.set(bounds.size.height < 450)
  }}>
    <Scroll style={{ flexShrink: 1, maxHeight: '55%' }} contentStyle={{ gap: 5 }}>
      <Scroll horizontal style={{ height: 32 }} contentStyle={strip}>
        {tabs().map(([key, text]) => <Action label={key === 'items' ? text : text + ' · ' + (view()?.active?.[key] ?? 0)}
          selected={tab() === key} disabled={locked()} onPress={() => changeTab(key)} />)}
      </Scroll>
      <If when={mode() !== 'list' && mode() !== 'options'}>
        <View style={row}>
          <Action label={t('market.backToFilters')} disabled={locked()} onPress={back} />
          <Caption value={active() ? filterTitle(t, active()!) : t('market.addStatGroup')} />
        </View>
      </If>
      <If when={(mode() === 'list' || mode() === 'options') && !!quickPicker()}>
        <View style={strip}>
          <If when={mode() === 'options'}><ToolbarButton compact icon="ChevronLeft" label={t('market.backToFilters')} disabled={locked()} onPress={back} /></If>
          <Field label={quickLabel()} value={term()} autoFocus
            inputRef={field => { pickerInput = field }} submitBehavior="submit"
            onFocus={() => pickerFocused.set(true)} onBlur={() => pickerFocused.set(false)}
            disabled={!!quickPicker()?.disabled || (locked() && mode() !== 'options')}
            onChange={text => {
              if (mode() === 'list') openPicker(quickPicker()!, text)
              else if (!text && (active()?.field === 'items' || active()?.token === statPicker()?.token)) list()
              else findOptions(text)
            }} onSubmit={() => mode() === 'list' ? openPicker(quickPicker()!) : acceptChoice()} />
          <If when={mode() === 'list'} else={<ToolbarButton compact icon="X" label={t('market.clearKeyword')} disabled={locked() || !term()} onPress={() => { findOptions(''); pickerInput?.focus() }} />}>
            <Action label={tab() === 'items' ? t('market.findItems') : filterTitle(t, statPicker()!)}
              disabled={blocked() || !!quickPicker()?.disabled} onPress={() => openPicker(quickPicker()!)} />
          </If>
        </View>
      </If>
      <If when={tab() === 'items' && mode() === 'list' && !!itemPicker()}>
        <View style={row}>
          <If when={!!itemPicker()?.selectedKey}>
            <Caption color="#e3cc9d" value={marketSelection(t, view()?.context, itemPicker()?.value)} />
            <Action label={t('market.clearItem')} disabled={blocked() || !!itemPicker()?.disabled}
              onPress={() => send('deselect', { token: itemPicker()?.token, key: itemPicker()?.selectedKey })} />
          </If>
          <Caption value={t('market.searchWithin') + ' · ' +
            ([marketCategory(t, view()?.context), marketText(t, view()?.context?.rarityLabel || view()?.context?.rarity)].filter(Boolean).join(' · ') || t('market.allItems'))} />
        </View>
      </If>
      <If when={tab() === 'stats' && (mode() === 'list' || (mode() === 'options' && scope().kind !== 'all'))}>
        <View style={row}>
          <Caption value={scopeLabel()} />
          <If when={!!scope().ids}><Action label={scopeToggle()} disabled={locked()} onPress={toggleScope} /></If>
          <If when={mode() === 'list'}>
            <Action label={t('market.addStatGroup')} disabled={blocked() || !view()?.options.length} onPress={() => mode.set('add')} />
            <If when={outside().length > 0}>
              <Action label={t('market.removeOutsideStats') + ` (${outside().length})`}
                disabled={blocked()} onPress={() => send('prune', { statIds: outside() })} />
            </If>
          </If>
        </View>
      </If>
      <If when={mode() === 'list' && tab() === 'conditions'}>
        <View style={strip}>
          <Field label={t('market.findACondition')} value={conditionQuery()} autoFocus
            onChange={text => { conditionQuery.set(text); filterList?.scrollToOffset({ offset: 0, animated: false }) }} />
          <If when={!!conditionQuery()}><ToolbarButton compact icon="X" label={t('market.clearKeyword')} onPress={() => conditionQuery.set('')} /></If>
        </View>
        <If when={!conditionQuery().trim() && headers().length > 1}>
          <Scroll horizontal style={{ height: 32 }} contentStyle={strip}>{headers().map(header => <Action label={filterTitle(t, header)} onPress={() => jumpTo(header)} />)}</Scroll>
        </If>
        <If when={!!conditionQuery() && !visibleRows().length}><Caption value={t('market.noMatchingConditions')} /></If>
      </If>
      <If when={mode() === 'options'}>
        <View style={{ ...row, gap: 4 }}>
          <If when={active() && active()?.field !== 'items'}><Caption color="#e3cc9d" value={filterTitle(t, active()!)} /></If>
          <If when={!choices()}><Caption value={t('market.findingOptionsProgress')} /></If>
          <If when={!!choices()?.total}>
            <Caption value={`${offset() + 1}–${offset() + (choices()?.options.length ?? 0)} / ${choices()?.total ?? 0}`} />
            <If when={!compact() || (!short() && (choices()?.total ?? 0) <= 30)}><Caption value={t('market.enterToSelect')} /></If>
          </If>
          <If when={short() && (!!choices()?.counts || (choices()?.groups?.length ?? 0) > 1)}>
            <Action label={(showCategories() ? '▾ ' : '▸ ') + categoryLabel()} selected={showCategories() || !!optionGroup() || section() !== 'all'}
              onPress={() => showCategories.set(!showCategories())} />
          </If>
          <If when={offset() > 0 || (choices()?.total ?? 0) > 30}>
            <ToolbarButton compact icon="ChevronLeft" label={t('market.previousOptions')} disabled={locked() || offset() === 0} onPress={() => openOptions(offset() - 30)} />
            <ToolbarButton compact icon="ChevronRight" label={t('market.nextOptions')} disabled={locked() || offset() + 30 >= (choices()?.total ?? 0)} onPress={() => openOptions(offset() + 30)} />
          </If>
        </View>
        <If when={categoriesVisible() && (choices()?.groups?.length ?? 0) > 1}>
          <Scroll horizontal style={{ height: 32 }} contentStyle={strip}>
            {['', ...(choices()?.groups ?? [])].map(name => <Action label={marketGroup(t, name) || t('common.allCategories')}
              selected={optionGroup() === name} disabled={locked()} onPress={() => { optionGroup.set(name); openOptions(0, 'all') }} />)}
          </Scroll>
        </If>
        <If when={choices()?.total === 0 && !locked()}>
          <Caption value={t('market.noMatchesTryAnotherKeywordOrFilter')} />
        </If>
        <If when={categoriesVisible() && !!choices()?.counts}>
          <Scroll horizontal style={{ height: 32 }} contentStyle={strip}>
            <Action label={t('common.all')} selected={section() === 'all'} disabled={locked()} onPress={() => openOptions(0, 'all')} />
            {(Object.keys(sectionNames()) as StatSection[]).map(part => <If when={uniqueScope() === (part === 'unique' || part === 'implicit')}>
              <Action selected={section() === part} disabled={locked()}
                label={`${sectionNames()[part]} (${choices()?.counts?.[part] ?? 0})`} onPress={() => openOptions(0, part)} />
            </If>)}
          </Scroll>
        </If>
      </If>
    </Scroll>
    <View style={{ flex: 1, minHeight: 0 }}>
      <If when={mode() === 'list'}>
        <List each={visibleRows()} ref={view => { filterList = view }} keyExtractor={(item: FilterRow) => item.token}
          estimatedItemSize={60} style={{ flex: 1, minHeight: 0 }}>
          {(item: () => FilterRow) => <View style={{ gap: 4, paddingVertical: 5, borderBottomWidth: 1, borderColor: '#2a2a2a' }}>
            <View style={{ ...row, gap: 5 }}>
              <If when={item().kind === 'section' || item().kind === 'group'}>
                <Action label={(isFolded(item()) ? '▸ ' : '▾ ') + label(item())} selected disabled={item().kind === 'section' && !!conditionQuery().trim()}
                  onPress={() => folded.set({ ...folded(), [item().token]: !isFolded(item()) })} />
              </If>
              <If when={item().kind === 'section'}>
                <Action label={item().disabled ? t('market.enableGroup') : t('market.disableGroup')}
                  disabled={blocked()} onPress={() => send('group-toggle', { token: item().token })} />
                <Action label={t('market.clearGroup')} disabled={blocked()}
                  onPress={() => send('group-remove', { token: item().token })} />
              </If>
              <If when={item().kind === 'group'}>
                <Action label={t('market.changeOperator')} disabled={blocked()} onPress={() => { active.set(item()); mode.set('operator') }} />
              </If>
              <If when={item().kind === 'stat' || item().kind === 'range' || item().kind === 'text' || !!item().choices}>
                <Caption color={item().disabled ? '#888888' : '#e3cc9d'} value={filterTitle(t, item())} />
              </If>
              <If when={!!item().choices}>
                {(item().choices ?? []).map(option => <Action label={(option.selected ? '✓ ' : '') + filterOption(t, option)} selected={!!option.selected}
                  accessibilityLabel={filterTitle(t, item()) + ': ' + filterOption(t, option)} disabled={blocked() || !!item().disabled || !!option.disabled}
                  onPress={() => { if (!option.selected) send('select', { token: item().token, key: option.key }) }} />)}
              </If>
              <If when={item().kind === 'toggle'}>
                <Action label={label(item())} selected={!!item().checked} disabled={blocked() || !!item().disabled}
                  onPress={() => send('set-toggle', { token: item().token, checked: !item().checked })} />
              </If>
              <If when={(item().kind === 'choice' || item().kind === 'select') && !item().choices}>
                <Action label={label(item())} disabled={blocked() || !!item().disabled} onPress={() => openPicker(item())} />
              </If>
              <If when={item().kind === 'group' || item().kind === 'stat'}>
                <If when={!!item().statId && scope().outside(item().statId)}><Caption color="#ffac98" value={t('market.outsideScope')} /></If>
                <If when={!!item().statId && !!item().rangeToken && scope().tiers(item().statId).length > 0}>
                  <Action label={t('market.tier')} accessibilityLabel={t('market.chooseTierRange') + ' · ' + filterTitle(t, item())}
                    disabled={blocked() || !!item().disabled} onPress={() => { active.set(item()); mode.set('tiers') }} />
                </If>
                <Action label={item().disabled ? t('market.enable') : t('market.disable')}
                  accessibilityLabel={(item().disabled ? t('market.enableFilter') : t('market.disableFilter')) + ' · ' + filterTitle(t, item())}
                  disabled={blocked()} onPress={() => send(item().kind === 'group' ? 'stat-group-toggle' : 'stat-toggle', { token: item().token })} />
                <If when={item().kind === 'stat' || !!item().removable}>
                  <Action label={t('market.remove')} accessibilityLabel={t('market.removeFilter') + ' · ' + filterTitle(t, item())}
                    disabled={blocked()} onPress={() => send(item().kind === 'group' ? 'stat-group-remove' : 'stat-remove', { token: item().token })} />
                </If>
              </If>
              <If when={!!item().rangeToken || item().weight != null || item().kind === 'text'}><Fields item={item()} /></If>
            </View>
            <If when={rowDescription(item())}><Caption value={rowDescription(item())!} /></If>
          </View>}
        </List>
      </If>
      <If when={mode() === 'tiers'}>
        <List each={tiers()} keyExtractor={(tier: MarketStatTier) => tier.id} estimatedItemSize={39} style={{ flex: 1, minHeight: 0 }}>
          {(tier: () => MarketStatTier) => <View style={row}>
            <Action label={`T${tier().tier} · ${tier().searchMin}–${tier().searchMax} · ${tierText(t, tier())}`}
              disabled={blocked()} onPress={() => { stage(active()!, { min: String(tier().searchMin), max: String(tier().searchMax) }); apply() }} />
          </View>}
        </List>
      </If>
      <If when={mode() === 'options' || mode() === 'add' || mode() === 'operator'}>
        <List each={options()} ref={view => { optionList = view }} keyExtractor={(option: FilterOption) => option.key} estimatedItemSize={45} style={{ flex: 1, minHeight: 0 }}>
          {(option: () => FilterOption) => <View style={{ gap: 4, padding: 4, backgroundColor: options()[cursor()] === option() ? '#49391f' : '#101010' }}>
            <View style={row}>
              <Action label={(option().selected ? '✓ ' : '') + filterOption(t, option())} selected={!!option().selected}
                disabled={blocked() || !!option().disabled || (!!option().selected && active()?.field === 'stats' && !selectedStat(option()))}
                onPress={() => choose(option())} />
              <If when={!!option().rarity}><Caption value={t(marketItemRarities[option().rarity!])} /></If>
            </View>
            <If when={!!selectedStat(option())}><Fields item={selectedStat(option())!} /></If>
            <If when={optionDescription(option())}><Caption value={optionDescription(option())!} /></If>
          </View>}
        </List>
      </If>
    </View>
    <If when={pending().invalid}><Caption color="#ffac98" value={filterTitle(t, pending().invalid!) + ' · ' + t('market.checkTheNumbersAndTheirOrder')} /></If>
    <View style={{ ...row, gap: 5, borderTopWidth: 1, borderColor: '#3b3426', paddingTop: 6 }}>
      <Button accessibilityLabel={searchLabel()} disabled={!canSubmit()} onPress={() => submit('search')} hoverStyle={{ backgroundColor: '#f1d698' }}
        focusVisibleStyle={{ outlineWidth: 1, outlineColor: '#ffffff' }} style={{ paddingVertical: 7, paddingHorizontal: 11, borderRadius: 8, backgroundColor: '#e3cc9d', opacity: canSubmit() ? 1 : 0.5 }}>
        <Text style={{ fontSize: 13, color: '#17140d' }}>{searchLabel() + (compact() ? '' : '  ' + keymap.label('mod+enter'))}</Text>
      </Button>
      <If when={props.canMonitor}><Action label={t('market.searchMonitor')} disabled={!canSubmit()} onPress={() => submit('monitor')} /></If>
      <If when={dirty()} else={<View style={{ ...row, gap: 4 }}>
        <Action label={t('market.refresh')} accessibilityLabel={t('market.refreshFilters')} disabled={locked()} onPress={() => send('view')} />
        <Action label={t('market.clear')} accessibilityLabel={t('common.clearFilters')} disabled={locked() || !view()} onPress={() => send('clear')} />
      </View>}>
        <Action label={t('common.apply')} accessibilityLabel={t('market.applyFilters')} disabled={blocked()} onPress={apply} />
        <ToolbarButton compact={compact()} icon="Undo2" label={t('market.discardEdits')} disabled={locked()} onPress={() => drafts.set({})} />
      </If>
    </View>
  </View>
}
