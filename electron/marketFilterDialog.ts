import type { MarketTranslate } from '../src/i18n/market.js'
import { MarketStatReadOnly } from './marketStatReadOnly.js'
import { MarketStatTierControls, type MarketStatTierView } from './marketStatTierControls.js'

interface DialogOptions {
  text: MarketTranslate
  beforeOpen: () => void
  changed: () => void
  closePicker: () => void
  switchTab: () => void
}

type FilterMode = 'official' | 'enhanced'
type FilterTab = 'items' | 'conditions' | 'stats'
export type FilterPresentation = 'inline' | 'drawer'

export interface MarketStatScopeView {
  label: string
  hint: string
  all: boolean
  canScope: boolean
  outside: string[]
  busy: boolean
  toggle: () => void
  cleanup: () => void
  retry?: () => void
}

/** Reuses the official Vue-owned nodes, including their handlers and model refs. */
export class MarketFilterDialog {
  private toolbar?: HTMLDivElement
  private toolbarDetail?: HTMLSpanElement
  private modeButtons = new Map<FilterMode, HTMLButtonElement>()
  private root?: HTMLElement
  private body?: HTMLElement
  private loading?: HTMLElement
  private sources: HTMLElement[] = []
  private moved: Array<{ node: HTMLElement; placeholder: Comment }> = []
  private layoutParent?: HTMLElement
  private footer?: HTMLElement
  private drawerBar?: HTMLElement
  private drawerBack?: HTMLButtonElement
  private basics?: HTMLElement
  private panels = new Map<FilterTab, HTMLElement>()
  private tabs = new Map<FilterTab, HTMLButtonElement>()
  private scroll = new Map<FilterTab, number>()
  private activeTab: FilterTab = 'items'
  private mode: FilterMode = 'official'
  private preferredMode: FilterMode = 'official'
  private presentation: FilterPresentation = 'drawer'
  private conditionNavigation?: HTMLElement
  private conditionLinks = new Map<HTMLElement, HTMLButtonElement>()
  private conditionGroups: HTMLElement[] = []
  private activeConditionGroup?: HTMLElement
  private conditionLayoutObserver?: ResizeObserver
  private conditionHeaders = new Map<HTMLElement, Array<[string, string | null]>>()
  private statReadOnly?: MarketStatReadOnly
  private statScope?: HTMLDivElement
  private statScopeSignature = ''
  private statTiers?: MarketStatTierControls

  constructor(private readonly options: DialogOptions) {}

  get isOpen(): boolean {
    return this.mode === 'enhanced' && Boolean(this.root?.isConnected)
  }

  contains(element: Element): boolean {
    return Boolean(this.isOpen && this.root?.contains(element))
  }

  updateStatTiers(view: MarketStatTierView): void {
    const panel = this.panels.get('stats')
    if (!panel || !this.isOpen) return
    this.statTiers ??= new MarketStatTierControls(panel, this.options.text)
    this.statTiers.update(view)
  }

  arrangeField(field: string, element: HTMLElement): void {
    if (!this.isOpen || !this.basics) return
    if (field === 'category' || field === 'rarity') {
      const target = this.basics.querySelector<HTMLElement>(field === 'rarity' ? '.sp-market-unified-item-details' : '.sp-market-unified-item-filters')!
      if (!target.contains(element)) this.move(element.closest<HTMLElement>('.filter-property') || element, target)
      return
    }
    if (field !== 'price') return
    let target = this.basics.querySelector<HTMLElement>('.sp-market-unified-price')
    if (!target) {
      target = document.createElement('div')
      target.className = 'sp-market-unified-price'
      this.basics.querySelector('.sp-market-unified-item-filters')!.append(target)
    }
    if (target.contains(element)) return
    const node = element.closest<HTMLElement>('.filter-property') || element.closest<HTMLElement>('.filter-body') || element
    this.move(node, target)
  }

  arrangeNumericFields(labels: Array<[string, string]>): void {
    const target = this.basics?.querySelector<HTMLElement>('.sp-market-unified-item-details')
    if (!this.isOpen || !target) return
    for (const field of ['ilvl', 'quality']) {
      const names = labels.filter(([id]) => id === field).map(([, label]) => label.trim().toLocaleLowerCase())
      const row = Array.from(this.root!.querySelectorAll<HTMLElement>('.filter-property')).find((node) =>
        node.dataset.superpoeNumericField === field || (node.querySelector('input.minmax')
          && names.includes(node.querySelector('.filter-title')?.textContent?.trim().toLocaleLowerCase() || '')))
      if (row && !target.contains(row)) this.move(row, target)
    }
  }

  private move(node: HTMLElement, target: HTMLElement): void {
    const placeholder = document.createComment('superpoe-official-filter-position')
    node.before(placeholder)
    this.moved.push({ node, placeholder })
    node.dataset.superpoeOfficialSource = 'true'
    node.classList.remove('sp-market-unified-collapsed')
    target.append(node)
  }

  private button(label: string, action: () => void, className = ''): HTMLButtonElement {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = className
    button.textContent = label
    button.classList.add('sp-market-control')
    button.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      action()
    })
    return button
  }

  updateCounts(counts: { conditions: number; stats: number }): void {
    for (const id of ['conditions', 'stats'] as const) {
      const badge = this.tabs.get(id)?.querySelector<HTMLElement>('.sp-market-tab-count')
      const count = String(counts[id])
      if (badge && badge.textContent !== count) badge.textContent = count
    }
  }

  openTab(id: FilterTab): void {
    this.scan()
    if (!this.sources.length) return
    if (!this.isOpen) this.setMode('enhanced', false, this.presentation)
    if (!this.isOpen) return
    if (id !== this.activeTab) this.selectTab(id)
    else this.syncTabVisibility()
  }

  updateStatScope(view: MarketStatScopeView): void {
    const panel = this.panels.get('stats')
    if (!panel) return
    const signature = JSON.stringify([view.label, view.hint, view.all, view.canScope, view.outside, view.busy, Boolean(view.retry)])
    if (signature !== this.statScopeSignature || !this.statScope?.isConnected) {
      this.statScopeSignature = signature
      this.statScope ??= document.createElement('div')
      this.statScope.className = 'sp-market-stat-context'
      this.statScope.dataset.superpoeMarketOwned = 'true'
      const title = document.createElement('strong')
      title.textContent = view.label
      const line = document.createElement('div')
      line.className = 'sp-market-stat-context-line'
      line.append(title)
      if (view.canScope) {
        const toggle = this.button(view.all ? this.options.text('market.showRelatedStats')
          : this.options.text('market.viewAllStats'), view.toggle, 'sp-market-stat-scope-toggle')
        toggle.setAttribute('aria-pressed', String(view.all))
        toggle.disabled = view.busy
        line.append(toggle)
      }
      if (view.retry) line.append(this.button(this.options.text('common.retry'), view.retry))
      this.statScope.replaceChildren(line)
      if (view.hint) {
        const hint = document.createElement('div')
        hint.className = 'sp-market-stat-context-hint'
        hint.textContent = view.hint
        hint.setAttribute('role', 'status')
        this.statScope.append(hint)
      }
      if (view.outside.length) {
        const warning = document.createElement('div')
        warning.className = 'sp-market-stat-context-warning'
        const message = document.createElement('span')
        message.textContent = this.options.text('market.unrelatedStatsWarning', { count: view.outside.length })
        const clear = this.button(this.options.text('market.clearTheseConditions'), view.cleanup, 'sp-market-stat-cleanup')
        clear.disabled = view.busy
        warning.append(message, clear)
        this.statScope.append(warning)
      }
      panel.prepend(this.statScope)
    }
    const outside = new Set(view.outside)
    for (const row of panel.querySelectorAll<HTMLElement>('.filter-property, .filter[data-superpoe-stat-id]')) {
      const id = row.dataset.superpoeStatId || row.dataset.statId || ''
      const flagged = outside.has(id)
      row.classList.toggle('sp-market-stat-outside', flagged)
      let note = row.querySelector<HTMLElement>('.sp-market-stat-outside-note')
      if (flagged && !note) {
        note = document.createElement('small')
        note.className = 'sp-market-stat-outside-note'
        note.textContent = this.options.text('market.mayNotApply')
        const label = row.querySelector('.filter-title')
        if (label) label.append(note)
      } else if (!flagged) note?.remove()
    }
  }

  ready(): void {
    if (!this.isOpen) return
    this.updateConditionNavigation()
    this.root?.removeAttribute('data-superpoe-filter-loading')
    this.root?.setAttribute('aria-busy', 'false')
    if (this.body) this.body.inert = false
    if (this.loading) this.loading.hidden = true
  }

  private selectTab(id: FilterTab): void {
    if (id === this.activeTab) return
    this.options.switchTab()
    if (this.body) this.scroll.set(this.activeTab, this.body.scrollTop)
    this.activeTab = id
    this.syncTabVisibility()
  }

  private syncTabVisibility(): void {
    for (const [key, panel] of this.panels) panel.hidden = key !== this.activeTab
    for (const [key, tab] of this.tabs) {
      tab.setAttribute('aria-selected', String(key === this.activeTab))
      tab.tabIndex = key === this.activeTab ? 0 : -1
    }
    if (this.conditionNavigation) this.conditionNavigation.hidden = this.activeTab !== 'conditions' || !this.conditionLinks.size
    this.layoutConditionGroups()
    if (this.body) this.body.scrollTop = this.scroll.get(this.activeTab) || 0
    this.updateConditionLocation()
  }

  private updateConditionNavigation(): void {
    const panel = this.panels.get('conditions')
    const nav = this.conditionNavigation
    if (!panel || !nav) return
    const groups = Array.from(panel.querySelectorAll<HTMLElement>('.filter-group')).filter((group) =>
      group.querySelector('.filter-property') && group.querySelector(':scope > .filter-group-header .filter-title')?.textContent?.trim())
    this.conditionGroups = groups
    this.conditionLayoutObserver ??= new ResizeObserver(() => {
      this.layoutConditionGroups()
      this.updateConditionLocation()
    })
    for (const [group, button] of this.conditionLinks) {
      if (groups.includes(group)) continue
      this.conditionLayoutObserver.unobserve(group)
      group.style.removeProperty('--sp-market-condition-span')
      button.remove()
      this.conditionLinks.delete(group)
    }
    for (const [index, group] of groups.entries()) {
      const header = group.querySelector<HTMLElement>(':scope > .filter-group-header')!
      if (!this.conditionHeaders.has(header)) {
        this.conditionHeaders.set(header, ['aria-expanded', 'tabindex', 'role'].map((name) => [name, header.getAttribute(name)]))
        if (header.hasAttribute('aria-expanded')) header.setAttribute('aria-expanded', 'true')
        if (header.hasAttribute('tabindex')) header.tabIndex = -1
        if (header.getAttribute('role') === 'button') header.removeAttribute('role')
      }
      let button = this.conditionLinks.get(group)
      if (!button) {
        button = this.button('', () => {
          if (!this.body || !group.isConnected) return
          const padding = parseFloat(getComputedStyle(this.body).paddingTop) || 0
          this.activeConditionGroup = group
          this.body.scrollTop += group.getBoundingClientRect().top - this.body.getBoundingClientRect().top - padding
          this.updateConditionLocation()
        }, 'sp-market-condition-link')
        this.conditionLinks.set(group, button)
        this.conditionLayoutObserver.observe(group)
      }
      const label = header.querySelector('.filter-title')!.textContent!.trim()
      if (button.textContent !== label) button.textContent = label
      if (nav.children[index] !== button) nav.insertBefore(button, nav.children[index] || null)
    }
    nav.hidden = this.activeTab !== 'conditions' || !groups.length
    this.layoutConditionGroups()
    this.updateConditionLocation()
  }

  private layoutConditionGroups(): void {
    if (this.activeTab !== 'conditions') return
    const narrow = matchMedia('(max-width: 960px)').matches
    // Reserve each card's natural height in a fine grid. Vue's original nodes
    // and keyboard order stay intact while the next card fills the shorter column.
    const sizes = this.conditionGroups.map((group) => ({ group, height: group.getBoundingClientRect().height }))
    for (const { group, height } of sizes) {
      if (narrow) {
        if (group.style.getPropertyValue('--sp-market-condition-span')) group.style.removeProperty('--sp-market-condition-span')
      } else if (height > 0) {
        const span = String(Math.ceil(height + 12))
        if (group.style.getPropertyValue('--sp-market-condition-span') !== span) group.style.setProperty('--sp-market-condition-span', span)
      }
    }
  }

  private updateConditionLocation(): void {
    if (this.activeTab !== 'conditions' || !this.body) return
    const body = this.body
    const top = body.getBoundingClientRect().top + (parseFloat(getComputedStyle(body).paddingTop) || 0) + 2
    const positions = this.conditionGroups.map((group) => ({ group, rect: group.getBoundingClientRect() }))
    let visible = positions.filter(({ rect }) => rect.top <= top && rect.bottom > top)
    if ((body.scrollTop > 0 || this.activeConditionGroup) && body.scrollTop + body.clientHeight >= body.scrollHeight - 2) {
      const lastTop = Math.max(...positions.map(({ rect }) => rect.top))
      visible = positions.filter(({ group, rect }) => Math.abs(rect.top - lastTop) < 2
        || (group === this.activeConditionGroup && rect.top >= top - 2 && rect.top < body.getBoundingClientRect().bottom))
    }
    // Uneven columns may have several visible groups. Keep a chosen destination
    // highlighted and otherwise follow the latest group reaching the top.
    const current = visible.find(({ group }) => group === this.activeConditionGroup)?.group
      ?? visible.reduce<typeof positions[number] | undefined>((latest, entry) => !latest || entry.rect.top > latest.rect.top ? entry : latest, undefined)?.group
      ?? positions.find(({ rect }) => rect.top > top)?.group
    this.activeConditionGroup = current
    for (const [group, button] of this.conditionLinks) {
      if (group === current) {
        if (button.getAttribute('aria-current') !== 'location') button.setAttribute('aria-current', 'location')
      } else if (button.hasAttribute('aria-current')) button.removeAttribute('aria-current')
    }
  }

  scan(): void {
    const pane = document.querySelector<HTMLElement>('.search-advanced-pane.blue')
    const left = document.querySelector<HTMLElement>('.search-left')
    const right = document.querySelector<HTMLElement>('.search-right')
    const stats = document.querySelector<HTMLElement>('.search-advanced-pane.brown')
    if (!pane || !left || !right) {
      this.dispose()
      return
    }
    const sources = [left, right, pane, ...(stats ? [stats] : [])]
    if (this.toolbar?.isConnected && this.root?.isConnected && sources.length === this.sources.length
      && sources.every((node, index) => node === this.sources[index])) {
      if (this.mode === 'enhanced') {
        if (this.moved.some(({ node, placeholder }) => !node.isConnected || !placeholder.isConnected)) this.deactivate(false, false)
        else this.updateConditionNavigation()
      }
      return
    }
    const preferred = this.preferredMode
    this.disposeLayout()
    this.sources = sources
    this.buildToolbar(left)
    this.buildRoot(left, Boolean(stats))
    if (preferred === 'enhanced') this.setMode('enhanced', false, this.presentation)
  }

  private buildToolbar(left: HTMLElement): void {
    const l = this.options.text
    const toolbar = document.createElement('div')
    toolbar.className = 'sp-market-unified-toolbar'
    toolbar.dataset.superpoeMarketOwned = 'true'
    const copy = document.createElement('div')
    copy.className = 'sp-market-unified-toolbar-copy'
    const copyTitle = document.createElement('strong')
    copyTitle.textContent = l('market.filterMode')
    this.toolbarDetail = document.createElement('span')
    copy.append(copyTitle, this.toolbarDetail)
    const modes = document.createElement('div')
    modes.className = 'sp-market-unified-mode-switch'
    modes.setAttribute('role', 'group')
    modes.setAttribute('aria-label', l('market.filterMode'))
    this.modeButtons.clear()
    const entries: Array<[FilterMode, string]> = [
      ['official', l('market.officialSearch')],
      ['enhanced', l('market.marketEnhanced')],
    ]
    for (const [mode, label] of entries) {
      const button = this.button('', () => this.setMode(mode), `sp-market-unified-mode sp-market-unified-mode-${mode}`)
      const name = document.createElement('span')
      name.className = 'sp-market-unified-mode-label'
      name.textContent = label
      button.append(name)
      button.setAttribute('aria-pressed', String(this.mode === mode))
      modes.append(button)
      this.modeButtons.set(mode, button)
    }
    toolbar.append(copy, modes)
    left.parentElement!.insertBefore(toolbar, left)
    this.toolbar = toolbar
    this.updateModeUi()
  }

  private buildRoot(left: HTMLElement, hasStats: boolean): void {
    const l = this.options.text
    const root = document.createElement('section')
    root.className = 'sp-market-picker sp-market-unified sp-market-unified-inline'
    root.dataset.superpoeMarketOwned = 'true'
    root.dataset.superpoeFilterLoading = 'true'
    root.setAttribute('aria-busy', 'true')
    root.setAttribute('aria-hidden', 'true')
    root.setAttribute('aria-label', l('market.marketEnhancedFilters'))
    root.hidden = true
    root.inert = true

    const drawerBar = document.createElement('div')
    drawerBar.className = 'sp-market-drawer-bar'
    drawerBar.hidden = true
    const drawerBack = this.button(`← ${l('market.back')}`, () => this.close(false), 'sp-market-drawer-back')
    drawerBack.setAttribute('aria-label', l('market.backToOfficialSearch'))
    const drawerTitle = document.createElement('div')
    drawerTitle.className = 'sp-market-drawer-title'
    const drawerTitleMain = document.createElement('strong')
    drawerTitleMain.textContent = l('market.enhancedMarketSearch')
    const drawerTitleHint = document.createElement('span')
    drawerTitleHint.textContent = l('market.reusesOfficialQueryFieldsWithoutDuplicating')
    drawerTitle.append(drawerTitleMain, drawerTitleHint)
    const drawerSearch = this.button(l('common.search'), () => this.runOfficialSearch(),
      'sp-market-drawer-search sp-market-unified-search')
    drawerBar.append(drawerBack, drawerTitle, drawerSearch)
    this.drawerBar = drawerBar
    this.drawerBack = drawerBack

    const header = document.createElement('div')
    header.className = 'sp-market-picker-header'
    const titleRow = document.createElement('div')
    titleRow.className = 'sp-market-picker-title'
    const titleCopy = document.createElement('div')
    titleCopy.className = 'sp-market-unified-inline-copy'
    const tip = document.createElement('div')
    tip.className = 'sp-market-unified-tip'
    const tipLabel = document.createElement('strong')
    tipLabel.textContent = l('market.tip')
    const hint = document.createElement('span')
    hint.textContent = l('market.chooseTheItemTypeOrBaseFirstThenSet')
    tip.append(tipLabel, hint)
    titleCopy.append(tip)
    titleRow.append(titleCopy)
    const subnav = document.createElement('div')
    subnav.className = 'sp-market-unified-subnav'
    const tabs = document.createElement('nav')
    tabs.className = 'sp-market-unified-tabs'
    tabs.setAttribute('role', 'tablist')
    tabs.setAttribute('aria-label', l('market.filterSections'))
    subnav.append(tabs)
    header.append(titleRow, subnav)

    const body = document.createElement('div')
    body.className = 'sp-market-picker-body'
    body.inert = true
    body.addEventListener('scroll', () => this.updateConditionLocation(), { passive: true })
    this.body = body

    const conditionNavigation = document.createElement('nav')
    conditionNavigation.className = 'sp-market-condition-nav'
    conditionNavigation.setAttribute('aria-label', l('market.jumpToFilterGroup'))
    conditionNavigation.hidden = true
    this.conditionNavigation = conditionNavigation

    const loading = document.createElement('div')
    loading.className = 'sp-market-unified-loading'
    loading.setAttribute('role', 'status')
    loading.textContent = l('market.loadingFiltersProgress')
    loading.hidden = true
    this.loading = loading

    this.panels.clear()
    this.tabs.clear()
    const entries: Array<[FilterTab, string]> = [
      ['items', l('market.itemSearch')],
      ['conditions', l('market.conditions')],
      ['stats', l('market.stats')],
    ]
    for (const [id, label] of entries) {
      const panel = document.createElement('section')
      panel.className = 'sp-market-unified-panel'
      panel.classList.add(id === 'stats' ? 'search-advanced-items' : 'sp-market-form-enhanced')
      panel.dataset.filterTab = id
      panel.id = `sp-market-panel-${id}`
      panel.setAttribute('role', 'tabpanel')
      panel.setAttribute('aria-labelledby', `sp-market-tab-${id}`)
      panel.hidden = id !== this.activeTab
      const tab = this.button('', () => this.selectTab(id))
      tab.id = `sp-market-tab-${id}`
      tab.setAttribute('role', 'tab')
      tab.setAttribute('aria-controls', panel.id)
      tab.setAttribute('aria-selected', String(id === this.activeTab))
      tab.tabIndex = id === this.activeTab ? 0 : -1
      tab.addEventListener('pointermove', (event) => {
        const rect = tab.getBoundingClientRect()
        tab.style.setProperty('--button-pointer-x', `${event.clientX - rect.left}px`)
        tab.style.setProperty('--button-pointer-y', `${event.clientY - rect.top}px`)
      }, { passive: true })
      tab.addEventListener('pointerleave', () => {
        tab.style.removeProperty('--button-pointer-x')
        tab.style.removeProperty('--button-pointer-y')
      })
      const name = document.createElement('span')
      name.textContent = label
      tab.append(name)
      if (id !== 'items') {
        const count = document.createElement('span')
        count.className = 'sp-market-tab-count'
        count.textContent = '0'
        tab.append(count)
      }
      tab.addEventListener('keydown', (event) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        event.stopPropagation()
        const index = entries.findIndex(([key]) => key === id)
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1
          : (index + (event.key === 'ArrowLeft' ? -1 : 1) + entries.length) % entries.length
        const key = entries[next][0]
        this.selectTab(key)
        this.tabs.get(key)?.focus()
      })
      this.panels.set(id, panel)
      this.tabs.set(id, tab)
      tabs.append(tab)
      body.append(panel)
    }

    const preventConditionCollapse = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent && !['Enter', ' '].includes(event.key)) return
      if (!(event.target instanceof Element)) return
      const groupHeader = event.target.closest('.filter-group-header')
      if (!groupHeader || !this.panels.get('conditions')?.contains(groupHeader)) return
      const control = event.target.closest('input, select, textarea, button, a, label')
      if (control && control !== groupHeader && !control.matches('.toggle-btn, .filter-title')
        && (!(control instanceof HTMLLabelElement) || control.control)) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    this.panels.get('conditions')!.addEventListener('click', preventConditionCollapse, true)
    this.panels.get('conditions')!.addEventListener('keydown', preventConditionCollapse, true)

    const basics = document.createElement('section')
    basics.className = 'sp-market-unified-basics'
    const itemSearch = document.createElement('div')
    itemSearch.className = 'sp-market-unified-item-search'
    const itemFilters = document.createElement('div')
    itemFilters.className = 'sp-market-unified-item-filters'
    const itemDetails = document.createElement('div')
    itemDetails.className = 'sp-market-unified-item-details'
    itemFilters.append(itemDetails)
    itemSearch.append(itemFilters)
    basics.append(itemSearch)
    this.panels.get('items')!.append(basics)
    this.basics = basics

    if (!hasStats) {
      const unavailable = document.createElement('p')
      unavailable.textContent = l('market.statsAreUnavailableOnThisPageRefreshAndRetry')
      this.panels.get('stats')!.append(unavailable)
    }

    const footer = document.createElement('div')
    footer.className = 'sp-market-picker-footer'
    const status = document.createElement('span')
    status.className = 'sp-market-picker-status'
    status.textContent = l('market.changesApplyImmediately')
    footer.append(
      status,
      this.button(l('market.backToOfficialSearch'),
        () => this.setMode('official'), 'sp-market-unified-done'),
      this.button(l('common.search'), () => this.runOfficialSearch(),
        'sp-market-picker-done sp-market-unified-search'),
    )
    this.footer = footer

    root.addEventListener('input', () => this.options.changed())
    root.addEventListener('change', () => this.options.changed())
    root.append(drawerBar, header, conditionNavigation, loading, body, footer)
    left.parentElement!.insertBefore(root, left)
    this.root = root
    this.syncTabVisibility()
  }

  setMode(mode: FilterMode, restoreFocus = true, presentation: FilterPresentation = 'drawer'): void {
    if (mode === 'enhanced') {
      this.presentation = presentation
      this.activate(restoreFocus)
      return
    }
    this.deactivate(restoreFocus, true)
  }

  private activate(restoreFocus: boolean): void {
    if (!this.sources.length) this.scan()
    if (!this.sources.length || !this.root || !this.body || !this.basics) return
    if (this.mode === 'enhanced') {
      this.applyPresentation()
      this.updateModeUi()
      this.focusActiveControl(restoreFocus)
      return
    }
    this.options.beforeOpen()
    this.mode = 'enhanced'
    this.preferredMode = 'enhanced'
    this.root.hidden = false
    this.root.inert = false
    this.root.removeAttribute('aria-hidden')
    this.root.setAttribute('data-superpoe-filter-active', 'true')
    this.root.setAttribute('data-superpoe-filter-loading', 'true')
    this.root.setAttribute('aria-busy', 'true')
    this.body.inert = true
    if (this.loading) this.loading.hidden = false
    this.layoutParent = this.sources[2]?.parentElement || undefined
    this.layoutParent?.classList.add('sp-market-unified-layout')
    const targets: HTMLElement[] = [
      this.basics.querySelector<HTMLElement>('.sp-market-unified-item-search')!,
      this.basics,
      this.panels.get('conditions')!,
      this.panels.get('stats')!,
    ]
    for (const [index, node] of this.sources.entries()) {
      if (!targets[index] || this.moved.some(({ node: moved }) => moved === node)) continue
      this.move(node, targets[index])
    }
    this.statReadOnly = new MarketStatReadOnly(this.panels.get('stats')!)
    this.applyPresentation()
    this.syncTabVisibility()
    this.updateModeUi()
    this.options.changed()
    this.focusActiveControl(restoreFocus)
  }

  private deactivate(restoreFocus: boolean, remember: boolean): void {
    if (this.mode === 'official') {
      if (remember) this.preferredMode = 'official'
      this.updateModeUi()
      return
    }
    if (this.body) this.scroll.set(this.activeTab, this.body.scrollTop)
    this.mode = 'official'
    if (remember) this.preferredMode = 'official'
    this.options.closePicker()
    this.cleanupEnhanced()
    for (const { node, placeholder } of [...this.moved].reverse()) {
      if (placeholder.isConnected) placeholder.replaceWith(node)
      else node.remove()
      delete node.dataset.superpoeOfficialSource
    }
    this.moved = []
    this.layoutParent?.classList.remove('sp-market-unified-layout')
    this.layoutParent = undefined
    if (this.root) {
      this.root.hidden = true
      this.root.inert = true
      this.root.setAttribute('aria-hidden', 'true')
      this.root.removeAttribute('data-superpoe-filter-active')
    }
    if (this.toolbar) this.toolbar.hidden = false
    if (this.footer) this.footer.hidden = false
    this.updateModeUi()
    this.options.changed()
    if (restoreFocus) this.modeButtons.get('official')?.focus({ preventScroll: true })
  }

  private applyPresentation(): void {
    const drawer = this.presentation === 'drawer'
    if (!this.root) return
    this.root.classList.toggle('sp-market-filter-drawer', drawer)
    this.root.dataset.superpoeFilterPresentation = this.presentation
    this.root.setAttribute('role', drawer ? 'dialog' : 'region')
    if (drawer) this.root.setAttribute('aria-modal', 'true')
    else this.root.removeAttribute('aria-modal')
    this.drawerBack?.setAttribute('aria-label', this.options.text('market.backToOfficialSearch'))
    if (this.drawerBar) this.drawerBar.hidden = !drawer
    if (this.footer) this.footer.hidden = drawer
    if (this.toolbar) this.toolbar.hidden = drawer
  }

  private focusActiveControl(restoreFocus: boolean): void {
    if (!restoreFocus) return
    if (this.presentation !== 'inline') this.drawerBack?.focus({ preventScroll: true })
    else this.tabs.get(this.activeTab)?.focus({ preventScroll: true })
  }

  private runOfficialSearch(): void {
    if (this.presentation !== 'inline') this.close(false)
    document.querySelector<HTMLButtonElement>('button.search-btn')?.click()
  }

  private cleanupEnhanced(): void {
    this.statTiers?.dispose()
    this.statTiers = undefined
    this.statReadOnly?.dispose()
    this.statReadOnly = undefined
    this.statScope?.remove()
    this.statScope = undefined
    this.statScopeSignature = ''
    for (const row of this.panels.get('stats')?.querySelectorAll<HTMLElement>('.sp-market-stat-outside') || []) {
      row.classList.remove('sp-market-stat-outside')
    }
    this.panels.get('stats')?.querySelectorAll('.sp-market-stat-outside-note').forEach((node) => node.remove())
    this.conditionLayoutObserver?.disconnect()
    this.conditionLayoutObserver = undefined
    for (const group of this.conditionGroups) group.style.removeProperty('--sp-market-condition-span')
    for (const [header, attributes] of this.conditionHeaders) {
      for (const [name, value] of attributes) {
        if (value === null) header.removeAttribute(name)
        else header.setAttribute(name, value)
      }
    }
    for (const button of this.conditionLinks.values()) button.remove()
    this.conditionHeaders.clear()
    this.conditionLinks.clear()
    this.conditionGroups = []
    this.activeConditionGroup = undefined
    this.conditionNavigation?.replaceChildren()
  }

  private updateModeUi(): void {
    for (const [mode, button] of this.modeButtons) {
      button.setAttribute('aria-pressed', String(this.mode === mode))
    }
    if (this.toolbar) this.toolbar.dataset.mode = this.mode
    if (this.toolbarDetail) {
      this.toolbarDetail.textContent = this.mode === 'enhanced'
        ? this.options.text('market.enhancedFiltersAreOpenOfficialQueryFieldsAre')
        : this.options.text('market.showingTheOriginalMarketplaceSearchFields')
    }
  }

  open(presentation: FilterPresentation = 'drawer'): boolean {
    this.presentation = presentation
    this.scan()
    if (!this.sources.length) return false
    if (this.mode === 'enhanced') {
      this.applyPresentation()
      this.focusActiveControl(true)
    } else {
      this.setMode('enhanced', true, presentation)
    }
    return this.isOpen
  }

  close(restoreFocus = true): void {
    this.deactivate(restoreFocus, true)
  }

  private disposeLayout(): void {
    this.deactivate(false, false)
    this.toolbar?.remove()
    this.root?.remove()
    this.toolbar = undefined
    this.toolbarDetail = undefined
    this.modeButtons.clear()
    this.root = undefined
    this.body = undefined
    this.loading = undefined
    this.footer = undefined
    this.drawerBar = undefined
    this.drawerBack = undefined
    this.basics = undefined
    this.sources = []
    this.moved = []
    this.layoutParent = undefined
    this.panels.clear()
    this.tabs.clear()
    this.conditionNavigation = undefined
    this.conditionLinks.clear()
    this.conditionGroups = []
    this.activeConditionGroup = undefined
  }

  dispose(): void {
    this.disposeLayout()
    this.mode = 'official'
    this.preferredMode = 'official'
    this.presentation = 'drawer'
    this.activeTab = 'items'
    this.scroll.clear()
  }
}
