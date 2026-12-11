import type { OfficialMarketCandidate, OfficialItemScope } from '../src/engine/marketOfficialSuggestions.js'
import type { MarketStatContext } from '../src/engine/marketStatScope.js'
import type {
  MarketFilterConditionGroupView, MarketFilterControlView, MarketFilterOptionView, MarketFilterStatGroupView,
  MarketFilterTab, MarketFilterView,
} from '../src/types/marketFilter.js'

export interface OfficialFilterSnapshot {
  token: string
  field: string
  label: string
  tab: MarketFilterTab
  group?: string
  groupToken?: string
  kind: 'picker' | 'inline'
  candidates: OfficialMarketCandidate[]
  selected: string[]
  multiple: boolean
  disabled: boolean
  selectionLabel: string
  selectionValue?: string | number | null
  range?: { token: string; min: string; max: string; disabled: boolean }
  itemScope?: OfficialItemScope
  statContext?: MarketStatContext
}

export interface OfficialFilterCommand {
  action: 'scan' | 'read' | 'select' | 'deselect' | 'native' | 'counts' | 'prune' | 'stat-range'
    | 'view' | 'set-range' | 'set-weight' | 'native-choice' | 'stat-remove' | 'stat-toggle' | 'set-text' | 'set-toggle' | 'set-select'
    | 'group-toggle' | 'group-remove' | 'stat-group-add' | 'stat-group-operator' | 'stat-group-toggle'
    | 'stat-group-remove' | 'stat-group-range' | 'ensure-instant-buyout'
  token?: string
  key?: string
  labels?: Array<[string, string]>
  statIds?: string[]
  rowToken?: string
  statId?: string
  range?: { min: number; max: number }
  textRange?: { min: string; max: string }
  previous?: string[]
  value?: string
  checked?: boolean
  compact?: boolean
}

interface OfficialFilterGroupInfo {
  token: string
  label: string
  element: HTMLElement
  disabled: boolean
  collapsed: boolean
  tab: MarketFilterTab
  controlTokens: string[]
  tabs: Set<MarketFilterTab>
}

/** Runs in the page's main world. No Electron APIs, closures, or page-wide bridge. */
export async function runOfficialFilterCommand(command: OfficialFilterCommand): Promise<OfficialFilterSnapshot[] | OfficialFilterSnapshot | MarketFilterView | boolean | { conditions: number; stats: number; statIds: string[] }> {
  const owned = '[data-superpoe-market-owned="true"]'
  const inline = new Set(['rarity', 'status', 'identified', 'fractured_item', 'corrupted', 'sanctified', 'twice_corrupted',
    'mutated', 'veiled', 'desecrated', 'crafted', 'foreseeing', 'mirrored'])
  const picker = new Set(['items', 'stats', 'category', 'price'])
  const normalize = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  const record = (value: unknown): Record<string, any> => value && typeof value === 'object' ? value as Record<string, any> : {}
  const identity = (option: unknown) => {
    const entry = record(option)
    if (!Object.keys(entry).length) return JSON.stringify(['primitive', option])
    return JSON.stringify([entry.id ?? null, entry.type ?? null, entry.name ?? null, entry.text ?? null, entry.part ?? null])
  }
  const nextFrame = () => new Promise<void>((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(finish, 250)
    requestAnimationFrame(() => requestAnimationFrame(finish))
  })
  const setInputValue = (input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) => {
    const prototype = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype
      : input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
    if (setter) setter.call(input, value)
    else input.value = value
  }
  const dispatchInput = (input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) => {
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }

  // Production Vue removes DOM component references; the official root still
  // exposes its public instance. Resolve controls through its rendered tree.
  const components = new Map<Element, Record<string, any>>()
  const statRows = new Map<HTMLElement, () => Record<string, any> | undefined>()
  const groupComponents = new Map<HTMLElement, Record<string, any>>()
  const collectComponents = () => {
    const visited = new Set<object>()
    const visit = (node: any) => {
      if (!node || typeof node !== 'object' || visited.has(node)) return
      visited.add(node)
      const component = node.component
      if (component) {
        const element = component.vnode?.el
        const vm = component.proxy
        const rowState = [vm?.state, vm?.$props?.state, vm?.filter, vm?.$props?.filter, vm?.value, vm?.$props?.value]
          .find((value) => typeof value?.id === 'string' && /^(?:explicit|implicit|pseudo|fractured|crafted|desecrated|rune|enchant)\./.test(value.id))
        if (element instanceof HTMLElement && typeof rowState?.id === 'string' && /^(?:explicit|implicit|pseudo|fractured|crafted|desecrated|rune|enchant)\./.test(rowState.id)) {
          // Official stat rows use `.filter.full-span`, while property filters
          // have the additional `.filter-property` class.
          const row = element.closest<HTMLElement>('.filter, .filter-property')
          if (row) {
            row.dataset.superpoeStatId = rowState.id
            statRows.set(row, () => {
              // The official handler can replace its value object after input.
              const entry = vm?.$parent?.state?.filters?.[vm.index]
              return entry?.id === rowState.id ? entry : rowState
            })
          }
        }
        if (element instanceof HTMLElement && Array.isArray(vm?.state?.filters) && vm?.$props?.group) {
          const group = element.closest<HTMLElement>('.filter-group')
          if (group) groupComponents.set(group, vm)
        }
        if ((command.action === 'scan' || command.action === 'view') && element instanceof HTMLElement) {
          const field = vm?.$props?.filter?.id ?? vm?.filter?.id
          if (field === 'ilvl' || field === 'quality') {
            const row = element.closest<HTMLElement>('.filter-property') || element.querySelector<HTMLElement>('.filter-property')
            if (row) row.dataset.superpoeNumericField = field
          }
        }
        if (element instanceof Element && element.classList.contains('multiselect') && typeof vm?.select === 'function') {
          components.set(element, vm)
        }
        visit(component.subTree)
      }
      if (Array.isArray(node.children)) node.children.forEach(visit)
    }
    const visitedRoots = new Set<object>()
    const visitApp = (candidate: any) => {
      const roots = [candidate?.$?.subTree, candidate?._container?._vnode]
      for (const root of roots) {
        if (!root || typeof root !== 'object' || visitedRoots.has(root)) continue
        visitedRoots.add(root)
        visit(root)
      }
    }

    // Older trade pages exposed their Vue 2 root on `window.app`. The current
    // Vue 3 page mounts directly on `#trade`, where the app is only reachable
    // through the host element's `__vue_app__` reference.
    visitApp((window as any).app)
    const appHosts = Array.from(document.querySelectorAll<HTMLElement>('#trade, [data-v-app]'))
    for (const host of appHosts) visitApp((host as any).__vue_app__)

    // Keep this resilient if the official page renames its mount root again.
    if (visitedRoots.size === 0) {
      for (const host of document.querySelectorAll<HTMLElement>('*')) {
        const vueApp = (host as any).__vue_app__
        if (vueApp) visitApp(vueApp)
      }
    }
  }
  collectComponents()
  const getComponent = (element: Element): Record<string, any> => components.get(element) || record((element as any).__vue__)
  const controlValues = (vm: Record<string, any>): any[] => {
    const value = vm.value ?? vm.$props?.value ?? vm.internalValue
    return Array.isArray(value) ? value : value == null ? [] : [value]
  }
  const optionRows = (vm: Record<string, any>): Array<{ option: any; group: string }> => {
    const props = record(vm.$props)
    const options = vm.options ?? props.options ?? vm.filteredOptions
    if (!Array.isArray(options)) return []
    const groupValues = vm.groupValues ?? props.groupValues
    const groupLabel = vm.groupLabel ?? props.groupLabel
    return options.flatMap((option: any) => groupValues && Array.isArray(option?.[groupValues])
      ? option[groupValues].map((entry: any) => ({ option: entry, group: normalize(option[groupLabel]) }))
      : [{ option, group: normalize(option?.type) }])
  }
  const statGroup = (vm: Record<string, any>): { filters: any[]; disabled?: boolean } | undefined => {
    // The add-stat multiselect resets its own value. Read the owning stat group.
    let parent = vm.$parent
    for (let depth = 0; parent && depth < 6; depth++, parent = parent.$parent) {
      const roots = [parent.state, parent.$props?.state, parent.value, parent.$props?.value, parent.filters, parent.$data?.filters]
      for (const root of roots) {
        const rows = Array.isArray(root) ? root : root?.filters
        if (Array.isArray(rows) && rows.every((entry: any) => typeof entry?.id === 'string')) {
          return Array.isArray(root) ? { filters: root } : root
        }
      }
    }
    return undefined
  }
  const selectedKeys = (vm: Record<string, any>, field: string): string[] => {
    if (field === 'stats') {
      const ids = new Set(statGroup(vm)?.filters.map((entry: any) => entry.id) || [])
      return optionRows(vm).filter(({ option }) => ids.has(option?.id)).map(({ option }) => identity(option))
    }
    return controlValues(vm)
      .filter((entry) => {
        if (field === 'items' && entry && typeof entry === 'object' && normalize(entry.type)) return true
        if (entry && typeof entry === 'object' && !('id' in entry)) return true
        const id = typeof entry === 'object' ? entry?.id : entry
        return id !== null && id !== undefined && id !== '' && id !== 'any'
      })
      .map(identity)
  }
  const fieldFor = (element: Element, vm: Record<string, any>): string => {
    if (element.classList.contains('filter-group-select')) return ''
    // Within native stat rows only the add-stat picker is enhanced. Fixed-value
    // options and group operators belong to the official form.
    if (element.closest('.filter-group') && groupComponents.has(element.closest<HTMLElement>('.filter-group')!)) {
      return element.classList.contains('filter-select-mutate') ? 'stats' : ''
    }
    if (element.classList.contains('search-select')) return 'items'
    if (element.classList.contains('filter-select-mutate') && statGroup(vm)) return 'stats'
    const officialField = vm.$parent?.$props?.filter?.id
    if (picker.has(officialField) || inline.has(officialField)) return officialField
    // League and trade status share the status-select CSS class.
    if (element.classList.contains('status-select')) {
      return optionRows(vm).some(({ option }) => option?.id === 'securable') ? 'status' : ''
    }
    const input = element.querySelector('input')
    const expression = normalize(vm.$vnode?.data?.model?.expression)
    const descriptor = [element.id, element.className, input?.id, input?.name, expression, vm.id, vm.$attrs?.id].join(' ')
    for (const field of [...picker, ...inline]) {
      if (new RegExp(`(?:^|[\\s._-])${field}(?:$|[\\s._-])`).test(descriptor)) return field
    }
    const filter = element.closest('.filter-body, .filter')
    const title = normalize(filter?.querySelector('.filter-title')?.textContent || input?.getAttribute('aria-label'))
    for (const [field, label] of command.labels || []) {
      if (title && title.toLocaleLowerCase() === normalize(label).toLocaleLowerCase()) return field
    }
    // Status has no label in the official data catalog.
    const ids = optionRows(vm).map(({ option }) => option?.id)
    if (ids.includes('securable')) return 'status'
    if (ids.includes('normal') && ids.includes('rare')) return 'rarity'
    if (ids.includes('accessory.belt') || ids.includes('weapon')) return 'category'
    if (ids.includes('exalted_divine') || (ids.includes('divine') && ids.includes('chaos'))) return 'price'
    return ''
  }
  const directText = (element: Element | null | undefined): string => {
    if (!(element instanceof HTMLElement)) return ''
    const copy = element.cloneNode(true) as HTMLElement
    copy.querySelectorAll('button, input, select, textarea, .sep, .edit-btn, .remove-btn, .toggle-btn, .filter-tip, .filter-group-select')
      .forEach((node) => node.remove())
    return normalize(copy.textContent)
  }
  const rangeToken = (row: HTMLElement): string => {
    let token = row.dataset.superpoeRangeToken
    if (!token) {
      token = `sp-range-${crypto.randomUUID()}`
      row.dataset.superpoeRangeToken = token
    }
    return token
  }
  const rangeSnapshot = (row: HTMLElement): OfficialFilterSnapshot['range'] | undefined => {
    const inputs = Array.from(row.querySelectorAll<HTMLInputElement>('input.minmax'))
    if (inputs.length !== 2) return undefined
    return {
      token: rangeToken(row),
      min: inputs[0].value,
      max: inputs[1].value,
      disabled: inputs.some((input) => input.disabled || input.readOnly),
    }
  }
  const tabFor = (field: string, element?: Element): MarketFilterTab => {
    if (field === 'stats') return 'stats'
    if (field === 'status') return 'items'
    const row = element?.closest<HTMLElement>('.filter-property')
    if (field === 'items' || field === 'category' || field === 'rarity' || field === 'price'
      || field === 'ilvl' || field === 'quality' || row?.dataset.superpoeNumericField) return 'items'
    return 'conditions'
  }
  const groupToken = (element: Element): string => {
    const group = element.closest<HTMLElement>('.filter-group')
    if (!group) return ''
    let token = group.dataset.superpoeConditionGroupToken
    if (!token) {
      token = `sp-group-${crypto.randomUUID()}`
      group.dataset.superpoeConditionGroupToken = token
    }
    return token
  }
  const groupInfo = (group: HTMLElement): OfficialFilterGroupInfo => {
    let token = group.dataset.superpoeConditionGroupToken
    if (!token) {
      token = `sp-group-${crypto.randomUUID()}`
      group.dataset.superpoeConditionGroupToken = token
    }
    const toggle = group.querySelector<HTMLButtonElement>(':scope > .filter-group-header .toggle-btn')
    return {
      token,
      label: directText(group.querySelector(':scope > .filter-group-header .filter-title')) || 'Conditions',
      element: group,
      disabled: Boolean(toggle?.classList.contains('off')),
      collapsed: !group.classList.contains('expanded'),
      tab: groupComponents.has(group) ? 'stats' : 'conditions',
      controlTokens: [],
      tabs: new Set<MarketFilterTab>(),
    }
  }
  const writeRange = async (inputs: HTMLInputElement[], values: string[]): Promise<boolean> => {
    if (inputs.length !== 2 || inputs.some((input) => input.disabled || input.readOnly)) return false
    const previous = inputs.map((input) => input.value)
    if (previous.every((value, index) => value === values[index])) return true
    for (const [index, input] of inputs.entries()) {
      if (input.value === values[index]) continue
      setInputValue(input, values[index])
      dispatchInput(input)
      await nextFrame()
    }
    if (inputs.every((input, index) => input.value === values[index])) return true
    for (const [index, input] of inputs.entries()) {
      setInputValue(input, previous[index])
      dispatchInput(input)
      await nextFrame()
    }
    return false
  }

  if (command.action === 'counts' || command.action === 'prune') {
    const groups = new Map<any[], { filters: any[]; disabled?: boolean }>()
    for (const vm of groupComponents.values()) {
      if (Array.isArray(vm.state?.filters)) groups.set(vm.state.filters, vm.state)
    }
    if (command.action === 'prune') {
      const remove = new Set(command.statIds || [])
      for (const group of groups.values()) {
        for (let index = group.filters.length - 1; index >= 0; index--) {
          if (remove.has(group.filters[index].id)) group.filters.splice(index, 1)
        }
      }
      for (const vm of components.values()) vm.$forceUpdate?.()
      await nextFrame()
      return [...groups.values()].every((group) => !group.filters.some((entry) => remove.has(entry.id)))
    }
    const stats = [...groups.values()].reduce((sum, group) => sum + (group.disabled ? 0
      : group.filters.filter((entry) => !entry.disabled).length), 0)
    const conditions = Array.from(document.querySelectorAll<HTMLElement>('.filter-property')).filter((row) => {
      if (row.closest('.filter-group') && groupComponents.has(row.closest<HTMLElement>('.filter-group')!)) return false
      if (row.closest('.filter-group')?.querySelector(':scope > .filter-group-header .toggle-btn.off')) return false
      const controls = Array.from(row.querySelectorAll('.multiselect'))
      if (Array.from(row.querySelectorAll<HTMLInputElement>('input:not(.multiselect input),select,textarea'))
        .some((input) => !input.disabled && (input.type === 'checkbox' ? input.checked : input.value.trim() !== ''))) return true
      return controls.some((element) => {
        const vm = getComponent(element)
        if (vm.disabled || vm.$props?.disabled) return false
        return controlValues(vm).some((entry) => {
          const id = typeof entry === 'object' ? entry?.id : entry
          return id !== null && id !== undefined && id !== '' && id !== 'any'
        })
      })
    }).length
    return { conditions, stats, statIds: [...groups.values()].flatMap((group) => group.filters.map((entry) => entry.id)) }
  }

  const snapshot = (element: Element, full: boolean): OfficialFilterSnapshot | undefined => {
    const vm = getComponent(element)
    if (typeof vm.select !== 'function') return undefined
    const disabled = Boolean(vm.disabled || vm.$props?.disabled)
    let field = fieldFor(element, vm)
    let token = element.getAttribute('data-superpoe-picker-token')
    if (!token) {
      token = `sp-${crypto.randomUUID()}`
      element.setAttribute('data-superpoe-picker-token', token)
    }
    // Condition rows can add new official multiselects without changing the
    // known field catalog. Keep those controls usable through the same picker
    // path instead of silently dropping them from the React snapshot.
    const genericCondition = !picker.has(field) && !inline.has(field)
      && Boolean(element.closest('.filter-property'))
      && !element.closest('.filter-property')?.hasAttribute('data-superpoe-stat-id')
      && !element.closest('.filter-property')?.hasAttribute('data-stat-id')
    if (genericCondition) field = `condition:${token}`
    if (!picker.has(field) && !inline.has(field) && !genericCondition) return undefined
    const group = element.closest<HTMLElement>('.filter-group')
    const info = group ? groupInfo(group) : undefined
    const label = directText(element.closest('.filter-body, .filter')?.querySelector('.filter-title'))
      || normalize(element.querySelector('input')?.getAttribute('placeholder'))
      || (field === 'status' ? 'Trade status' : field)
    const candidates = full || inline.has(field) || genericCondition ? optionRows(vm).flatMap(({ option, group: candidateGroup }) => {
      if (option?.$isLabel) return []
      let source = ''
      try { source = normalize(vm.getOptionLabel?.(option)) } catch { /* use the official raw label */ }
      source ||= normalize(option?.text || option?.name || option?.type || (typeof option === 'string' ? option : ''))
      if (!source) return []
      return [{ key: identity(option), field, value: option?.id ?? null, source, text: source, group: candidateGroup,
        ...(field === 'items' ? { item: { type: normalize(option?.type), name: normalize(option?.name),
          unique: option?.flags?.unique === true ? true : undefined } } : {}),
        disabled: disabled || Boolean(option?.$isDisabled || option?.disabled) }]
    }) : []
    const values = controlValues(vm)
    const value = values[0]
    let selectionLabel = ''
    try { selectionLabel = normalize(vm.getOptionLabel?.(value)) } catch { /* empty select */ }
    selectionLabel ||= normalize(value?.text || value?.name || value?.type)
    selectionLabel ||= normalize(vm.currentOptionLabel)
    let itemScope: OfficialItemScope | undefined
    let statContext: MarketStatContext | undefined
    if (field === 'items' || field === 'stats') {
      itemScope = { category: '', rarity: '' }
      statContext = { ...itemScope }
      for (const control of document.querySelectorAll('.multiselect')) {
        const component = getComponent(control)
        const scopeField = fieldFor(control, component)
        if (scopeField === 'items') {
          const item = controlValues(component)[0]
          if (typeof item?.type === 'string' && item.type) {
            statContext.item = { type: item.type, name: normalize(item.name) || undefined, unique: item.flags?.unique === true }
            try { statContext.selectionLabel = normalize(component.getOptionLabel?.(item)) } catch { /* item identity */ }
          }
        }
        if (scopeField !== 'category' && scopeField !== 'rarity') continue
        const selected = controlValues(component)[0]
        itemScope[scopeField] = typeof selected?.id === 'string' ? selected.id : ''
        let selectedLabel = ''
        try { selectedLabel = normalize(component.getOptionLabel?.(selected)) } catch { /* empty */ }
        itemScope[scopeField === 'category' ? 'categoryLabel' : 'rarityLabel'] = selectedLabel
      }
      Object.assign(statContext, itemScope)
    }
    const row = element.closest<HTMLElement>('.filter-property')
    const range = row ? rangeSnapshot(row) : undefined
    return {
      token,
      field,
      label,
      tab: tabFor(field, element),
      ...(info?.label ? { group: info.label } : {}),
      ...(info?.token ? { groupToken: info.token } : {}),
      kind: picker.has(field) || genericCondition ? 'picker' : 'inline',
      candidates,
      itemScope,
      statContext,
      selectionValue: value?.id ?? null,
      ...(range ? { range } : {}),
      selected: selectedKeys(vm, field),
      multiple: field === 'stats',
      selectionLabel,
      disabled,
    }
  }

  if (command.action === 'view') {
    const controls: MarketFilterControlView[] = []
    const controlElements = new Map<string, Element>()
    const groups = new Map<string, OfficialFilterGroupInfo>()
    for (const element of document.querySelectorAll<HTMLElement>('.filter-group')) {
      const info = groupInfo(element)
      groups.set(info.token, info)
    }
    const activeConditionRows = new Set<HTMLElement>()
    const snapshots = Array.from(document.querySelectorAll('.multiselect'))
      .filter((element) => !element.closest(owned) || Boolean(element.closest('[data-superpoe-official-source="true"]')))
      .flatMap((element) => {
        const state = snapshot(element, command.compact !== true)
        return state ? [{ element, state }] : []
      })
    const choiceRows = new Set(snapshots.flatMap(({ element }) => {
      const row = element.closest<HTMLElement>('.filter-property')
      return row ? [row] : []
    }))
    for (const { element, state } of snapshots) {
      const options: MarketFilterOptionView[] = state.candidates.map((candidate) => ({
        key: candidate.key,
        value: candidate.value,
        label: candidate.source,
        source: candidate.source,
        ...(candidate.group ? { group: candidate.group } : {}),
        ...(candidate.disabled ? { disabled: true } : {}),
        ...(candidate.item?.unique ? { rarity: 'unique' } : {}),
        ...(candidate.item ? { item: candidate.item } : {}),
      }))
      const info = state.groupToken ? groups.get(state.groupToken) : undefined
      info?.tabs.add(state.tab)
      info?.controlTokens.push(state.token)
      controlElements.set(state.token, element)
      controls.push({
        token: state.token,
        field: state.field,
        tab: state.tab,
        kind: 'choice',
        source: 'multiselect',
        label: state.label,
        options,
        selected: state.selected,
        ...(state.group ? { group: state.group } : {}),
        ...(state.groupToken ? { groupToken: state.groupToken } : {}),
        ...(state.selectionLabel ? { selectionLabel: state.selectionLabel } : {}),
        ...(state.multiple ? { multiple: true } : {}),
        ...(state.disabled ? { disabled: true } : {}),
        ...(state.range ? { range: state.range } : {}),
      })
      const row = element.closest<HTMLElement>('.filter-property')
      if (state.tab === 'conditions' && row && (state.selected.length > 0 || Boolean(state.range?.min || state.range?.max))) {
        activeConditionRows.add(row)
      }
    }
    for (const row of document.querySelectorAll<HTMLElement>('.filter-property')) {
      if (choiceRows.has(row)) continue
      if (row.closest('.filter-group') && groupComponents.has(row.closest<HTMLElement>('.filter-group')!)) continue
      if (row.dataset.superpoeStatId || row.dataset.statId) continue
      const range = rangeSnapshot(row)
      if (!range) continue
      const inputs = Array.from(row.querySelectorAll<HTMLInputElement>('input.minmax'))
      const firstInput = inputs[0]
      const knownField = row.dataset.superpoeNumericField
        || normalize([firstInput?.id, firstInput?.name, firstInput?.className].filter(Boolean).join(' ')).match(/\b(ilvl|quality|price)\b/)?.[1]
      const field = knownField || `condition:${range.token}`
      const title = directText(row.querySelector('.filter-title'))
        || normalize(firstInput?.placeholder || firstInput?.getAttribute('aria-label')) || field
      const groupElement = row.closest<HTMLElement>('.filter-group')
      const info = groupElement ? groupInfo(groupElement) : undefined
      if (info) {
        const stored = groups.get(info.token) || info
        stored.tabs.add(tabFor(field, row))
        stored.controlTokens.push(range.token)
        groups.set(stored.token, stored)
      }
      controlElements.set(range.token, row)
      controls.push({
        token: range.token,
        field,
        tab: tabFor(field, row),
        kind: 'range',
        label: title,
        ...(info?.label ? { group: info.label } : {}),
        ...(info?.token ? { groupToken: info.token } : {}),
        range,
      })
      if (tabFor(field, row) === 'conditions' && (range.min || range.max)) activeConditionRows.add(row)
    }
    for (const row of document.querySelectorAll<HTMLElement>('.filter-property')) {
      if (choiceRows.has(row)) continue
      if (row.closest('.filter-group') && groupComponents.has(row.closest<HTMLElement>('.filter-group')!)) continue
      if (row.querySelector('input.minmax') || row.dataset.superpoeStatId || row.dataset.statId) continue
      const title = directText(row.querySelector('.filter-title')) || 'Condition'
      const groupElement = row.closest<HTMLElement>('.filter-group')
      const info = groupElement ? groupInfo(groupElement) : undefined
      const rowTab = tabFor(`condition:${title}`, row)
      if (info) {
        const stored = groups.get(info.token) || info
        stored.tabs.add(rowTab)
        groups.set(stored.token, stored)
      }
      const nativeInputs = Array.from(row.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
        'input:not(.multiselect input):not([type="hidden"]), textarea, select',
      )).filter((input) => !input.closest('.multiselect') && !input.disabled)
      for (const input of nativeInputs) {
        let token = input.getAttribute('data-superpoe-native-token')
        if (!token) {
          token = `sp-native-${crypto.randomUUID()}`
          input.setAttribute('data-superpoe-native-token', token)
        }
        if (info) {
          const stored = groups.get(info.token) || info
          stored.controlTokens.push(token)
          groups.set(stored.token, stored)
        }
        controlElements.set(token, input)
        if (input instanceof HTMLSelectElement) {
          controls.push({
            token,
            field: `condition:${token}`,
            tab: rowTab,
            kind: 'select',
            label: title,
            ...(info?.label ? { group: info.label } : {}),
            ...(info?.token ? { groupToken: info.token } : {}),
            value: input.value,
            multiple: input.multiple,
            options: Array.from(input.options).map((option) => ({
              value: option.value,
              label: normalize(option.textContent) || option.value,
              ...(option.disabled ? { disabled: true } : {}),
            })),
          })
          if (rowTab === 'conditions' && input.value) activeConditionRows.add(row)
        } else if (input instanceof HTMLInputElement && (input.type === 'checkbox' || input.type === 'radio')) {
          controls.push({
            token,
            field: `condition:${token}`,
            tab: rowTab,
            kind: 'toggle',
            label: title,
            ...(info?.label ? { group: info.label } : {}),
            ...(info?.token ? { groupToken: info.token } : {}),
            checked: input.checked,
          })
          if (rowTab === 'conditions' && input.checked) activeConditionRows.add(row)
        } else {
          controls.push({
            token,
            field: `condition:${token}`,
            tab: rowTab,
            kind: 'text',
            label: title,
            ...(info?.label ? { group: info.label } : {}),
            ...(info?.token ? { groupToken: info.token } : {}),
            value: input.value,
            inputMode: input instanceof HTMLInputElement && input.inputMode === 'numeric' ? 'numeric' : 'text',
            ...(input.getAttribute('placeholder') ? { placeholder: input.getAttribute('placeholder')! } : {}),
          })
          if (rowTab === 'conditions' && input.value.trim()) activeConditionRows.add(row)
        }
      }
    }
    const selectedStats: MarketFilterView['selectedStats'] = []
    for (const row of document.querySelectorAll<HTMLElement>('.filter-property, .filter')) {
      const id = row.dataset.superpoeStatId || row.dataset.statId
      if (!id || row.closest(owned) || row.querySelector(':scope > .filter-property')) continue
      const inputs = Array.from(row.querySelectorAll<HTMLInputElement>('input.minmax'))
      if (!inputs.length) continue
      const token = row.dataset.superpoeStatRowToken || `sp-stat-${crypto.randomUUID()}`
      row.dataset.superpoeStatRowToken = token
      if (!row.dataset.superpoeTierRowToken) row.dataset.superpoeTierRowToken = token
      const group = row.closest<HTMLElement>('.filter-group')
      const info = group ? groupInfo(group) : undefined
      const groupVm = group ? groupComponents.get(group) : undefined
      const state = statRows.get(row)?.()
      const weightInputs = Array.from(row.querySelectorAll<HTMLInputElement>('input.weight'))
      const weightInput = weightInputs[0]
      selectedStats.push({
        token,
        id,
        label: directText(row.querySelector('.filter-title')) || id,
        total: 1,
        min: inputs[0]?.value || '',
        max: inputs[1]?.value || '',
        ...(info?.label ? { group: info.label } : {}),
        ...(info?.token ? { groupToken: info.token } : {}),
        ...(groupVm?.state?.type ? { groupType: String(groupVm.state.type) } : {}),
        ...(state?.disabled === true ? { disabled: true } : {}),
        range: {
          token,
          min: inputs[0]?.value || '',
          max: inputs[1]?.value || '',
          disabled: inputs.some((input) => input.disabled || input.readOnly),
        },
        ...(weightInput ? {
          weight: {
            token,
            value: weightInput.value,
            disabled: weightInput.disabled || weightInput.readOnly,
          },
        } : {}),
      })
    }
    const statGroups: MarketFilterStatGroupView[] = []
    for (const group of document.querySelectorAll<HTMLElement>('.filter-group')) {
      const vm = groupComponents.get(group)
      if (!vm) continue
      const state = record(vm.state)
      const template = record(vm.$props?.group)
      const info = groupInfo(group)
      const filters = Array.isArray(state.filters) ? state.filters : []
      const headerInputs = Array.from(group.querySelectorAll<HTMLInputElement>(':scope > .filter-group-header input.minmax'))
      const value = record(state.value)
      statGroups.push({
        token: info.token,
        type: String(state.type || template.type || 'and'),
        label: directText(group.querySelector(':scope > .filter-group-header .filter-title')) || String(template.title || 'Stat group'),
        ...(normalize(template.tip) ? { tip: normalize(template.tip) } : {}),
        ...(state.disabled === true || vm.disabled === true || info.disabled ? { disabled: true } : {}),
        ...(info.collapsed ? { collapsed: true } : {}),
        ...(template.minMax === true || headerInputs.length === 2 ? { hasRange: true } : {}),
        ...(template.weight === true ? { hasWeight: true } : {}),
        min: String(value.min ?? headerInputs[0]?.value ?? ''),
        max: String(value.max ?? headerInputs[1]?.value ?? ''),
        removable: Boolean(group.querySelector(':scope > .filter-group-header .remove-btn')),
        statTokens: selectedStats.filter((stat) => stat.groupToken === info.token).map((stat) => stat.token),
      })
    }
    const statGroupOptions: MarketFilterOptionView[] = []
    const mutateOptions = Array.from(groupComponents.values())
      .flatMap((vm) => Array.isArray(vm.mutateOptions) ? vm.mutateOptions : [])
    for (const group of mutateOptions) {
      const groupLabel = normalize(group?.label)
      for (const option of Array.isArray(group?.entries) ? group.entries : []) {
        const type = normalize(option?.type)
        const label = normalize(option?.title)
        if (!type || !label) continue
        statGroupOptions.push({
          key: JSON.stringify(['stat-group', type, label]),
          value: type,
          label,
          source: label,
          ...(groupLabel ? { group: groupLabel } : {}),
          ...(normalize(option?.tip) ? { aliases: [normalize(option.tip)] } : {}),
        })
      }
    }
    const conditionGroups: MarketFilterConditionGroupView[] = []
    for (const info of groups.values()) {
      const tabs = [...info.tabs]
      const tab = tabs.includes('stats') ? 'stats' : tabs.length > 0 && tabs.every((entry) => entry === 'items') ? 'items' : 'conditions'
      conditionGroups.push({
        token: info.token,
        label: info.label,
        tab,
        ...(info.disabled ? { disabled: true } : {}),
        ...(info.collapsed ? { collapsed: true } : {}),
        controlTokens: [...new Set(info.controlTokens)],
      })
    }
    const statState = snapshots.find(({ state }) => state.field === 'stats')?.state
    const statusControl = snapshots.find(({ state }) => state.field === 'status')?.state
    const statusOptions = statusControl?.candidates || []
    controls.sort((left, right) => {
      const leftElement = controlElements.get(left.token)
      const rightElement = controlElements.get(right.token)
      if (!leftElement && !rightElement) return 0
      if (!leftElement) return 1
      if (!rightElement) return -1
      return leftElement.compareDocumentPosition(rightElement) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    })
    return {
      url: location.href,
      controls,
      groups: conditionGroups,
      selectedStats,
      statGroups,
      statGroupOptions: [...new Map(statGroupOptions.map((option) => [option.key, option])).values()],
      counts: { conditions: activeConditionRows.size, stats: selectedStats.length },
      ...(statState?.statContext ? { statContext: statState.statContext } : {}),
      ...(statusControl ? {
        instantBuyout: statusControl.selected.includes(
          statusOptions.find((candidate) => candidate.value === 'securable')?.key || '',
        ),
      } : {}),
    }
  }

  if (command.action === 'scan') {
    return Array.from(document.querySelectorAll('.multiselect')).filter((element) => !element.closest(owned)
      || Boolean(element.closest('[data-superpoe-official-source="true"]')))
      .flatMap((element) => { const result = snapshot(element, false); return result ? [result] : [] })
  }

  if (command.action === 'group-toggle' || command.action === 'group-remove') {
    const group = Array.from(document.querySelectorAll<HTMLElement>('.filter-group'))
      .find((candidate) => groupInfo(candidate).token === command.token)
    if (!group) return false
    const previous = group.querySelector<HTMLButtonElement>(':scope > .filter-group-header .toggle-btn')?.classList.contains('off')
    const button = group.querySelector<HTMLButtonElement>(`:scope > .filter-group-header .${command.action === 'group-toggle' ? 'toggle-btn' : 'remove-btn'}`)
    if (!button || button.disabled) return false
    button.click()
    await nextFrame()
    if (command.action === 'group-remove') return true
    const next = group.querySelector<HTMLButtonElement>(':scope > .filter-group-header .toggle-btn')?.classList.contains('off')
    return previous !== next
  }

  if (command.action === 'stat-group-add') {
    const before = Array.isArray((window as any).app?.state?.stats) ? (window as any).app.state.stats.length : 0
    let selectElement = document.querySelector<HTMLElement>('.filter-group-select')
    let openedEdit = false
    let editButton: HTMLButtonElement | null = null
    if (!selectElement) {
      const group = Array.from(document.querySelectorAll<HTMLElement>('.filter-group'))
        .find((candidate) => groupComponents.has(candidate))
      editButton = group?.querySelector<HTMLButtonElement>(':scope > .filter-group-header .edit-btn') || null
      if (!editButton) return false
      editButton.click()
      openedEdit = true
      await nextFrame()
      collectComponents()
      selectElement = document.querySelector<HTMLElement>('.filter-group-select')
    }
    if (!selectElement) return false
    const vm = getComponent(selectElement)
    const options = Array.isArray(vm.$props?.options) ? vm.$props.options : []
    const flat = options.flatMap((group: any) => Array.isArray(group?.entries) ? group.entries : [])
    const option = flat.find((entry: any) => JSON.stringify(['stat-group', normalize(entry?.type), normalize(entry?.title)]) === command.key)
      || flat.find((entry: any) => normalize(entry?.type) === command.key)
    if (!option || typeof vm.select !== 'function') return false
    vm.select(option)
    if (typeof vm.$nextTick === 'function') await new Promise<void>((resolve) => vm.$nextTick(resolve))
    await nextFrame()
    if (openedEdit && editButton?.isConnected) {
      editButton.click()
      await nextFrame()
    }
    const after = Array.isArray((window as any).app?.state?.stats) ? (window as any).app.state.stats.length : 0
    return after > before
  }

  const statGroupElement = Array.from(document.querySelectorAll<HTMLElement>('.filter-group'))
    .find((candidate) => groupInfo(candidate).token === command.token)
  if (command.action === 'stat-group-operator' || command.action === 'stat-group-toggle' || command.action === 'stat-group-remove' || command.action === 'stat-group-range') {
    if (!statGroupElement) return false
    const vm = groupComponents.get(statGroupElement)
    if (!vm) return false
    if (command.action === 'stat-group-operator') {
      const options = Array.isArray(vm.mutateOptions) ? vm.mutateOptions.flatMap((group: any) => Array.isArray(group?.entries) ? group.entries : []) : []
      const option = options.find((entry: any) => JSON.stringify(['stat-group', normalize(entry?.type), normalize(entry?.title)]) === command.key)
        || options.find((entry: any) => normalize(entry?.type) === command.key)
      if (!option || typeof vm.mutate !== 'function') return false
      vm.mutate(option)
      if (typeof vm.$nextTick === 'function') await new Promise<void>((resolve) => vm.$nextTick(resolve))
      await nextFrame()
      return normalize(vm.state?.type) === normalize(option.type)
    }
    if (command.action === 'stat-group-toggle') {
      const button = statGroupElement.querySelector<HTMLButtonElement>(':scope > .filter-group-header .toggle-btn')
      if (!button || button.disabled) return false
      const before = Boolean(vm.state?.disabled || vm.disabled || button.classList.contains('off'))
      button.click()
      await nextFrame()
      const after = Boolean(vm.state?.disabled || vm.disabled || button.classList.contains('off'))
      return before !== after
    }
    if (command.action === 'stat-group-remove') {
      const button = statGroupElement.querySelector<HTMLButtonElement>(':scope > .filter-group-header .remove-btn')
      if (!button || button.disabled) return false
      button.click()
      await nextFrame()
      return !statGroupElement.isConnected || !Array.from(groupComponents.keys()).includes(statGroupElement)
    }
    const inputs = Array.from(statGroupElement.querySelectorAll<HTMLInputElement>(':scope > .filter-group-header input.minmax'))
    if (inputs.length !== 2) return false
    const min = command.textRange?.min ?? ''
    const max = command.textRange?.max ?? ''
    const minNumber = min === '' ? undefined : Number(min)
    const maxNumber = max === '' ? undefined : Number(max)
    if ((minNumber !== undefined && !Number.isFinite(minNumber))
      || (maxNumber !== undefined && !Number.isFinite(maxNumber))
      || (minNumber !== undefined && maxNumber !== undefined && minNumber > maxNumber)) return false
    return await writeRange(inputs, [min, max])
  }

  if (command.action === 'stat-remove') {
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-superpoe-stat-row-token]'))
      .find((candidate) => candidate.dataset.superpoeStatRowToken === command.token)
    if (!row) return false
    const remove = Array.from(row.querySelectorAll<HTMLButtonElement>('button.remove-btn')).find((button) => !button.disabled)
    if (!remove) return false
    remove.click()
    await nextFrame()
    return !row.isConnected || !document.contains(row)
  }
  if (command.action === 'stat-toggle') {
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-superpoe-stat-row-token]'))
      .find((candidate) => candidate.dataset.superpoeStatRowToken === command.token)
    if (!row) return false
    const toggle = Array.from(row.querySelectorAll<HTMLButtonElement>('button.toggle-btn'))
      .find((button) => !button.disabled)
    if (!toggle) return false
    const previous = toggle.classList.contains('off')
    toggle.click()
    await nextFrame()
    return previous !== toggle.classList.contains('off')
  }
  if (command.action === 'set-range') {
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-superpoe-range-token], [data-superpoe-stat-row-token]'))
      .find((candidate) => (candidate.dataset.superpoeRangeToken || candidate.dataset.superpoeStatRowToken) === command.token)
    if (!row) return false
    const inputs = Array.from(row.querySelectorAll<HTMLInputElement>('input.minmax'))
    const min = command.textRange?.min ?? command.range?.min
    const max = command.textRange?.max ?? command.range?.max
    if (min === undefined || max === undefined) return false
    const next = [String(min), String(max)]
    const minNumber = next[0] === '' ? undefined : Number(next[0])
    const maxNumber = next[1] === '' ? undefined : Number(next[1])
    if ((minNumber !== undefined && !Number.isFinite(minNumber))
      || (maxNumber !== undefined && !Number.isFinite(maxNumber))
      || (minNumber !== undefined && maxNumber !== undefined && minNumber > maxNumber)) return false
    return await writeRange(inputs, next)
  }

  if (command.action === 'set-weight') {
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-superpoe-stat-row-token]'))
      .find((candidate) => candidate.dataset.superpoeStatRowToken === command.token)
    const input = row?.querySelector<HTMLInputElement>('input.weight')
    if (!input || input.disabled || input.readOnly) return false
    const next = command.value ?? ''
    if (!/^(?:-?\d+(?:\.\d+)?)?$/.test(next)) return false
    const previous = input.value
    if (previous === next) return true
    setInputValue(input, next)
    dispatchInput(input)
    await nextFrame()
    if (input.value === next) return true
    setInputValue(input, previous)
    dispatchInput(input)
    return false
  }

  if (command.action === 'set-text' || command.action === 'set-toggle' || command.action === 'set-select') {
    const input = Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('[data-superpoe-native-token]'))
      .find((candidate) => candidate.getAttribute('data-superpoe-native-token') === command.token)
    if (!input || input.disabled) return false
    if (command.action === 'set-toggle') {
      if (!(input instanceof HTMLInputElement) || !['checkbox', 'radio'].includes(input.type)) return false
      const next = command.checked === true
      if (input.checked === next) return true
      input.checked = next
      dispatchInput(input)
      await nextFrame()
      return input.checked === next
    }
    if (command.action === 'set-select') {
      if (!(input instanceof HTMLSelectElement)) return false
      const next = command.value ?? ''
      if (!Array.from(input.options).some((option) => option.value === next)) return false
      setInputValue(input, next)
      dispatchInput(input)
      await nextFrame()
      return input.value === next
    }
    if (input instanceof HTMLSelectElement) return false
    const next = command.value ?? ''
    setInputValue(input, next)
    dispatchInput(input)
    await nextFrame()
    return input.value === next
  }

  if (command.action === 'ensure-instant-buyout') {
    const status = Array.from(document.querySelectorAll<HTMLElement>('.multiselect'))
      .find((element) => {
        const vm = getComponent(element)
        return fieldFor(element, vm) === 'status'
          && optionRows(vm).some(({ option }) => option?.id === 'securable')
      })
    if (!status) return true
    const vm = getComponent(status)
    const option = optionRows(vm).find(({ option: candidate }) => candidate?.id === 'securable')?.option
    if (!option) return true
    if (selectedKeys(vm, 'status').includes(identity(option))) return true
    vm.select(option)
    if (typeof vm.$nextTick === 'function') await new Promise<void>((resolve) => vm.$nextTick(resolve))
    await nextFrame()
    return selectedKeys(vm, 'status').includes(identity(option))
  }

  const element = Array.from(document.querySelectorAll('.multiselect[data-superpoe-picker-token]'))
    .find((candidate) => candidate.getAttribute('data-superpoe-picker-token') === command.token)
  if (!element) return false
  const vm = getComponent(element)
  if (command.action === 'native-choice') return false
  if (command.action === 'native') {
    if (element.hasAttribute('data-superpoe-picker-managed') || element.hasAttribute('data-superpoe-picker-pending')) return false
    vm.activate?.()
    ;(element.querySelector('input') as HTMLInputElement | null)?.focus()
    return true
  }
  const before = snapshot(element, true)
  if (!before) return false
  if (command.action === 'read') return before
  if (before.disabled) return false
  const match = optionRows(vm).find(({ option }) => identity(option) === command.key)
  if (!match || match.option?.$isDisabled || match.option?.disabled) return false
  if (command.action === 'deselect') {
    if (!before.selected.includes(command.key!)) return before
    if (typeof vm.removeElement !== 'function') return false
    vm.removeElement(match.option)
    if (typeof vm.$nextTick === 'function') await new Promise<void>((resolve) => vm.$nextTick(resolve))
    await nextFrame()
    let after = snapshot(element, true)
    if (after && !after.selected.includes(command.key!)) return after
    if (!after || vm.$props?.multiple === true) return false

    // Some single-value controls ignore removeElement and need their default
    // option selected explicitly. This also preserves the official form's
    // normal "Any" state instead of leaving the old value active.
    const fallback = optionRows(vm).find(({ option }) => {
      const label = normalize(option?.text || option?.name).toLocaleLowerCase()
      return option?.id === '' || option?.id === 'any' || label === 'any'
    })
    if (!fallback) return false
    vm.select(fallback.option)
    if (typeof vm.$nextTick === 'function') await new Promise<void>((resolve) => vm.$nextTick(resolve))
    await nextFrame()
    after = snapshot(element, true)
    return after && !after.selected.includes(command.key!) ? after : false
  }
  if (before.selected.includes(command.key!)) return before
  // An empty required multiselect does not have a selected object for its default.
  // The official select handler, not input.value, owns the actual query change.
  vm.select(match.option)
  if (typeof vm.$nextTick === 'function') await new Promise<void>((resolve) => vm.$nextTick(resolve))
  await nextFrame()
  const after = snapshot(element, true)
  if (!after) return false
  if (after.selected.includes(command.key!)) return after
  // Official default entries (Any, No, Any Time, …) are represented by a
  // null selection value, so selectedKeys intentionally omits them. Treat the
  // official label as confirmation instead of reporting a successful reset as
  // a rejected mutation.
  let expectedLabel = ''
  try { expectedLabel = normalize(vm.getOptionLabel?.(match.option)) } catch { /* use raw option label */ }
  expectedLabel ||= normalize(match.option?.text || match.option?.name || match.option?.type
    || (typeof match.option === 'string' ? match.option : ''))
  return expectedLabel && after.selectionLabel === expectedLabel ? after : false
}
