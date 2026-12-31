import { ipcRenderer, webFrame } from 'electron'
import { captureOfficialSearch } from './marketSearchCapture.js'
import { MarketFilterPicker } from './marketFilterPicker.js'
import { parseLiveResult } from './marketLive.js'
import superpoe2MarketLogoDataUrl from '../website/assets/superpoe2-icon.webp'
import { marketLiveEndpoint } from '../src/engine/marketLiveEndpoint.js'
import { MARKET_AFFIX_TIER_PALETTE } from '../src/engine/marketAffixTierPalette.js'
import { MAX_ACTIVE_PURCHASE_TARGETS, type MarketListingAffixGroupKind, type MarketPageAffixGroup, type MarketPageDefenseStats, type MarketPageListingRarity, type MarketPageListingSummary, type MarketPageWeaponStats } from '../src/types/market.js'
import { desktopText, isUiLanguage, type UiLanguage } from './uiLocale.js'
import {
  MarketPageTranslator,
  normalizeMarketText,
  type MarketPageTranslationPayload,
  type MarketTranslationPair,
} from '../src/engine/marketPageTranslation.js'
import {
  buildOfficialMarketSuggestionCatalogAsync,
  type OfficialMarketSuggestionCatalog,
} from '../src/engine/marketOfficialSuggestions.js'
import { parseOfficialCacheValue } from '../src/engine/officialTradeCache.js'

let language: UiLanguage = 'en'
const l = (en: string, zhCN: string, zhTW: string, koKR: string) => desktopText(language, en, zhCN, zhTW, koKR)

const DISABLED_MARKET_TRANSLATION: MarketPageTranslationPayload = {
  schemaVersion: 1,
  language: 'en',
  enabled: false,
  source: 'disabled',
  uiPairs: [],
  gamePairs: [],
}
let marketTranslationPayload = DISABLED_MARKET_TRANSLATION
let marketPageTranslator = new MarketPageTranslator(DISABLED_MARKET_TRANSLATION)
let marketTranslationConfigured = false
const originalTextByNode = new WeakMap<Text, string>()
const renderedTextByNode = new WeakMap<Text, string>()
const trackedTextNodes = new Set<Text>()
const originalAttributesByElement = new WeakMap<Element, Map<string, { source: string | null; rendered: string | null }>>()
const trackedAttributeElements = new Set<Element>()
const originalOptionLabels = new WeakMap<HTMLOptionElement, string>()
const renderedOptionLabels = new WeakMap<HTMLOptionElement, string>()
const originalOptionLabelAttributes = new WeakMap<HTMLOptionElement, string | null>()
const trackedOptionElements = new Set<HTMLOptionElement>()
const TRANSLATABLE_ATTRIBUTES = [
  'placeholder', 'title', 'aria-label', 'data-tooltip', 'label', 'data-placeholder', 'data-label', 'data-text',
] as const
const TRANSLATABLE_ATTRIBUTE_SELECTOR = TRANSLATABLE_ATTRIBUTES.map((attribute) => `[${attribute}]`).join(',')
const EXCLUDED_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'INPUT'])
const GAME_CONTEXT_SELECTOR = [
  '[data-id]', '[data-listing-id]', '[data-result-id]',
  '.resultset', '.search-results',
  '[class*="item"]', '[class*="result"]', '[class*="listing"]',
  '[class*="mod"]', '[class*="stat"]', '[class*="property"]',
  '[class*="detail"]', '[class*="requirement"]', '[class*="filter"]',
  '[class*="search"]', '[class*="category"]', '[class*="currency"]',
  '[class*="sort"]', '[class*="option"]', '[class*="choice"]',
].join(',')
const FILTER_CONTEXT_SELECTOR = [
  'select', 'option', '[role="listbox"]', '[role="option"]',
  '[role="combobox"]', '[aria-haspopup="listbox"]', '[aria-expanded="true"]',
  '[class*="dropdown"]', '[class*="select-menu"]', '[class*="multiselect"]',
  '[class*="autocomplete"]', '[class*="select2"]', '[class*="popover"]',
  '[class*="popup"]', '[class*="menu"]', '[class*="options"]', '[class*="choices"]',
  '[data-testid*="filter"]', '[data-testid*="option"]',
].join(',')
const SUGGESTION_CONTAINER_SELECTOR = [
  '[role="listbox"]', '[aria-autocomplete="list"]',
  '.multiselect__content-wrapper', '.select2-results', '.select2-container',
  '[class*="autocomplete"]', '[class*="suggest"]', '[class*="dropdown"]',
  '[class*="select-menu"]', '[class*="options"]', '[class*="choices"]',
].join(',')
const SUGGESTION_OPTION_SELECTOR = [
  'option', '[role="option"]', '.multiselect__option', '.select2-results__option',
  'li[class*="option"]', 'li[class*="choice"]', 'button[class*="option"]',
].join(',')
const BILINGUAL_SOURCE_CLASS = 'superpoe-market-source-label'
const USER_CONTENT_SELECTOR = [
  '[data-seller]', '[data-character]', '[data-username]',
  '[class*="seller"]', '[class*="profile"]', '[class*="character"]',
  '[class*="username"]', '[class*="comment"]', '[class*="message"]',
  '[class*="note"]', '[class*="whisper"]',
].join(',')
let translationTimer: ReturnType<typeof setTimeout> | undefined
let applyingMarketTranslation = false
let originalDocumentTitle: string | undefined
let renderedDocumentTitle: string | undefined
const translationObservers = new WeakMap<Node, MutationObserver>()
const observedMarketRoots = new Set<ParentNode>()
let suggestionDecorationTimer: ReturnType<typeof setTimeout> | undefined
const LOCALIZED_SUGGESTION_CLASS = 'superpoe-market-localized-suggestions'
const LOCALIZED_SUGGESTION_ROW_CLASS = 'superpoe-market-localized-suggestion'
const LOCALIZED_FILTER_INPUT_ACTIVE_CLASS = 'superpoe-market-localized-input-active'
const OFFICIAL_SELECTION_COMMITTING_CLASS = 'superpoe-market-official-selection-committing'
let localizedSuggestionPanel: HTMLDivElement | undefined
let localizedSuggestionList: HTMLUListElement | undefined
let localizedSuggestionInput: HTMLInputElement | undefined
let localizedSuggestionCandidates: Array<readonly [source: string, target: string]> = []
let localizedSuggestionHighlightIndex = 0
let localizedSuggestionSelectionTimer: ReturnType<typeof setTimeout> | undefined
let localizedSuggestionRequestId = 0
let officialSelectionInput: HTMLInputElement | undefined
let localizedSuggestionPendingInput: HTMLInputElement | undefined
type OfficialSuggestionDataKind = 'items' | 'filters' | 'stats'
const officialSuggestionDataPromises = new Map<OfficialSuggestionDataKind, Promise<unknown>>()
const officialSuggestionCatalogPromises = new Map<OfficialSuggestionDataKind, Promise<OfficialMarketSuggestionCatalog | undefined>>()
const originalFilterInputValues = new WeakMap<HTMLInputElement, string>()
const renderedFilterInputValues = new WeakMap<HTMLInputElement, string>()
const trackedFilterInputs = new Set<HTMLInputElement>()

const marketFilterPicker = new MarketFilterPicker({
  execute: (source) => webFrame.executeJavaScript(source),
  localize: (source) => marketPageTranslator.translate(source, true),
  itemAliases: (source) => marketPageTranslator.getItemSearchAliases(source),
  text: l,
  statData: () => ipcRenderer.invoke('market-filter-picker:stats', language),
  beforeOpen: () => removeLocalizedSuggestionPanel(),
  modalState: (open, presentation, reason) => ipcRenderer.send('market-filter-picker:state', { open, presentation, reason }),
  itemData: async () => {
    const [catalog, categories] = await Promise.all([
      getOfficialSuggestionData('items'), ipcRenderer.invoke('market-filter-picker:item-categories').catch(() => []),
    ])
    return { catalog, categories: Array.isArray(categories) ? categories : [] }
  },
  labels: async () => {
    const data = await getOfficialSuggestionData('filters') as { result?: Array<{ filters?: Array<{ id?: string; text?: string; label?: string }> }> } | undefined
    return (data?.result || []).flatMap((group) => (group.filters || []).flatMap((filter): Array<[string, string]> => {
      const label = filter.text || filter.label
      if (!filter.id || !label) return []
      return [[filter.id, label], [filter.id, marketPageTranslator.translate(label, true)]]
    }))
  },
})

function isSupportedMarketHost(): boolean {
  return window.location.hostname === 'www.pathofexile.com'
    || window.location.hostname === 'pathofexile.com'
    || window.location.hostname === 'poe.game.qq.com'
}

function isCloudflareChallengePage(): boolean {
  const title = document.title.trim().toLocaleLowerCase()
  return /(?:just a moment|attention required|access denied|请稍候|正在进行安全验证)/i.test(title)
    || Boolean(document.querySelector([
      '#challenge-form',
      '#challenge-running',
      '.cf-browser-verification',
      'script[src*="/cdn-cgi/challenge-platform/"]',
      'iframe[src*="challenges.cloudflare.com"]',
    ].join(',')))
}

function isMarketTranslationEnabled(): boolean {
  return isSupportedMarketHost() && !isCloudflareChallengePage() && marketTranslationPayload.enabled
}

function isOwnedElement(element: Element | null): boolean {
  const owner = element?.closest('[data-superpoe-market-owned="true"]')
  const official = element?.closest('[data-superpoe-official-source="true"]')
  // Moved official form nodes still need translation. Our controls nested
  // inside them already own their labels and must not be translated twice.
  return Boolean(owner && (!official || official.contains(owner)))
}

function isGameContext(element: Element | null): boolean {
  if (!element || isOwnedElement(element) || isUserContent(element)) return false
  return element.tagName === 'OPTION'
    || Boolean(element.closest(GAME_CONTEXT_SELECTOR))
    || Boolean(element.closest(FILTER_CONTEXT_SELECTOR))
}

function isUserContent(element: Element | null): boolean {
  if (!element || isOwnedElement(element)) return false
  return Boolean(element.closest(USER_CONTENT_SELECTOR))
}

function originalAttributeValue(element: Element, attribute: string): string {
  const record = originalAttributesByElement.get(element)?.get(attribute)
  return record?.source ?? element.getAttribute(attribute) ?? ''
}

function localizedFilterInputDescriptor(input: HTMLInputElement, context: Element): string {
  const inputAttributes = ['name', 'id', 'class', 'placeholder', 'aria-label']
    .map((attribute) => attribute === 'placeholder' || attribute === 'aria-label'
      ? originalAttributeValue(input, attribute)
      : input.getAttribute(attribute) || '')
  const contextAttributes = ['class', 'id', 'data-testid', 'aria-label', 'placeholder']
    .map((attribute) => attribute === 'aria-label' || attribute === 'placeholder'
      ? originalAttributeValue(context, attribute)
      : context.getAttribute(attribute) || '')
  return [...inputAttributes, ...contextAttributes].filter(Boolean).join(' ').toLocaleLowerCase()
}

const OFFICIAL_TRADE_DATA_PATHS = {
  items: '/api/trade2/data/items',
  filters: '/api/trade2/data/filters',
  stats: '/api/trade2/data/stats',
} as const

function readOfficialCache(key: string): unknown {
  try {
    const storage = window.localStorage
    return parseOfficialCacheValue(storage?.getItem(key), storage?.getItem(`${key}-cacheexpiration`))
  } catch {
    return undefined
  }
}

async function fetchOfficialTradeData(path: string): Promise<unknown> {
  const response = await fetch(path, { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`Official trade data request failed: ${response.status}`)
  return response.json()
}

async function readOrFetchOfficialData(key: string, path: string): Promise<unknown> {
  const cached = readOfficialCache(key)
  if (cached !== undefined) return cached
  try { return await fetchOfficialTradeData(path) } catch { return undefined }
}

function localizeOfficialSuggestion(source: string): string {
  return marketPageTranslator.translate(source, true)
}

function officialDataCacheKey(kind: OfficialSuggestionDataKind): string {
  return `lscache-trade2${kind}`
}

function getOfficialSuggestionData(kind: OfficialSuggestionDataKind): Promise<unknown> {
  const existing = officialSuggestionDataPromises.get(kind)
  if (existing) return existing
  const promise = readOrFetchOfficialData(officialDataCacheKey(kind), OFFICIAL_TRADE_DATA_PATHS[kind])
  officialSuggestionDataPromises.set(kind, promise)
  void promise.then((data) => { if (data === undefined) officialSuggestionDataPromises.delete(kind) })
  return promise
}

async function loadOfficialSuggestionCatalog(
  kind: OfficialSuggestionDataKind,
): Promise<OfficialMarketSuggestionCatalog | undefined> {
  if (!isMarketTranslationEnabled()) return undefined
  const data = await getOfficialSuggestionData(kind)
  return buildOfficialMarketSuggestionCatalogAsync(
    kind === 'items' ? data : undefined,
    kind === 'filters' ? data : undefined,
    kind === 'stats' ? data : undefined,
    localizeOfficialSuggestion,
    200,
    (localized) => kind === 'items'
      ? marketPageTranslator.findItemSource(localized)
      : marketPageTranslator.findSource(localized, true),
  )
}

function getOfficialSuggestionCatalog(
  kind: OfficialSuggestionDataKind,
): Promise<OfficialMarketSuggestionCatalog | undefined> {
  const existing = officialSuggestionCatalogPromises.get(kind)
  if (existing) return existing
  const promise = loadOfficialSuggestionCatalog(kind).catch(() => undefined)
  officialSuggestionCatalogPromises.set(kind, promise)
  return promise
}

function resetOfficialSuggestionCatalog(): void {
  officialSuggestionDataPromises.clear()
  officialSuggestionCatalogPromises.clear()
}

function directSourceText(element: Element): string {
  return normalizeMarketText(Array.from(element.childNodes)
    .filter((node): node is Text => node.nodeType === Node.TEXT_NODE)
    .map((node) => originalText(node))
    .join(' '))
}

function officialFilterLabel(input: HTMLInputElement): string {
  const title = input.closest('.filter-body')?.querySelector(':scope > .filter-title')
  return title ? directSourceText(title) : ''
}

function officialOptionSource(option: Element): string {
  const markedSource = option.getAttribute('data-superpoe-market-source')
  if (markedSource) return normalizeMarketText(markedSource)
  const walker = document.createTreeWalker(option, NodeFilter.SHOW_TEXT)
  const parts: string[] = []
  let node: Node | null = walker.nextNode()
  while (node) {
    const textNode = node as Text
    // Stat options render their category (for example "综合") in a
    // separate .mutate-type element. It is presentation-only and is not part
    // of the value exposed by vue-multiselect.
    if (!textNode.parentElement?.closest('.mutate-type')
      && !isOwnedElement(textNode.parentElement) && !isUserContent(textNode.parentElement)) {
      parts.push(originalText(textNode))
    }
    node = walker.nextNode()
  }
  return normalizeMarketText(parts.join(' '))
}

interface OfficialVueMultiselect {
  filteredOptions?: unknown[]
  select?: (option: unknown, event?: KeyboardEvent) => void
}

function officialVueMultiselect(container: Element | null): OfficialVueMultiselect | undefined {
  if (!container) return undefined
  return (container as Element & { __vue__?: OfficialVueMultiselect }).__vue__
}

function officialOptionData(container: Element | null, option: Element, expected: string[]): unknown {
  const component = officialVueMultiselect(container)
  if (!component?.select || !Array.isArray(component.filteredOptions)) return undefined
  const optionText = normalizeMarketText(officialOptionSource(option)).toLocaleLowerCase()
  return component.filteredOptions.find((candidate) => {
    if (!candidate || typeof candidate !== 'object') return false
    const record = candidate as Record<string, unknown>
    if (record.$isLabel || record.$isDisabled) return false
    const text = typeof record.text === 'string'
      ? normalizeMarketText(record.text).toLocaleLowerCase()
      : ''
    return Boolean(text) && (expected.includes(text) || text === optionText)
  })
}

function officialPairsFromContainer(container: Element): MarketTranslationPair[] {
  const pairs: MarketTranslationPair[] = []
  for (const option of Array.from(container.querySelectorAll(SUGGESTION_OPTION_SELECTOR))) {
    if (option.classList.contains('multiselect__option--disabled')) continue
    const source = officialOptionSource(option)
    if (!source || /No elements found|Consider changing the search query/i.test(source)) continue
    const target = localizeOfficialSuggestion(source)
    if (pairs.some(([candidate]) => candidate === source)) continue
    pairs.push([source, target])
  }
  return pairs
}

function officialSuggestionDataKindForInput(input: HTMLInputElement): OfficialSuggestionDataKind | undefined {
  const multiselect = input.closest('.multiselect')
  if (!multiselect || multiselect.classList.contains('filter-group-select')) return undefined
  if (multiselect.classList.contains('search-select')) return 'items'
  if (multiselect.classList.contains('filter-select-mutate')) return 'stats'
  return 'filters'
}

function officialSuggestionPairsForInput(
  input: HTMLInputElement,
  catalog?: OfficialMarketSuggestionCatalog,
): MarketTranslationPair[] {
  const multiselect = input.closest('.multiselect')
  if (!multiselect) return []
  if (multiselect.classList.contains('filter-group-select')) return officialPairsFromContainer(multiselect)
  if (!catalog) return []
  if (multiselect.classList.contains('search-select')) {
    return catalog.itemPairs.length ? catalog.itemPairs : marketPageTranslator.getSuggestionPairs('items')
  }
  if (multiselect.classList.contains('filter-select-mutate')) {
    return catalog.statPairs.length ? catalog.statPairs : marketPageTranslator.getSuggestionPairs('filters')
  }

  const label = officialFilterLabel(input)
  const descriptor = localizedFilterInputDescriptor(input, multiselect)
  for (const [id, officialLabel] of catalog.filterLabelsById) {
    if (normalizeMarketText(officialLabel).toLocaleLowerCase() !== label.toLocaleLowerCase()) continue
    return catalog.filterPairsById.get(id) || []
  }
  // The CN status filter has no label in /data/filters. Its option list is
  // still keyed by `status`, so use the field descriptor when the title is
  // absent or differs from the data endpoint's localized wording.
  const statusPairs = catalog.filterPairsById.get('status')
  if (statusPairs && (!label || /status|listed|状态|上架|可交易/u.test(`${label} ${descriptor}`))) return statusPairs
  return []
}

function isFilterSuggestion(element: Element | null): boolean {
  if (!element || isOwnedElement(element) || isUserContent(element)) return false
  if (element.tagName === 'OPTION' || element.getAttribute('role') === 'option') return true
  if (!element.matches(SUGGESTION_OPTION_SELECTOR)) return false
  return Boolean(element.closest(SUGGESTION_CONTAINER_SELECTOR))
}

function isLocalizedFilterInput(element: Element | null): element is HTMLInputElement {
  if (!(element instanceof HTMLInputElement) || element.disabled || element.readOnly) return false
  if (element.type !== 'text' && element.type !== 'search') return false
  if (isOwnedElement(element) || isUserContent(element)) return false
  const context = element.closest(FILTER_CONTEXT_SELECTOR)
  if (!context) return false
  const descriptor = localizedFilterInputDescriptor(element, context)
  if (/seller|account|character|username|whisper|message|comment|currency|price|league|profile|owner/u.test(descriptor)) return false
  return /search|item|stat|mod|filter|autocomplete|multiselect|select2|choice|option/u.test(descriptor)
}

function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  if (setter) setter.call(input, value)
  else input.value = value
}

function removeLocalizedSuggestionPanel(): void {
  localizedSuggestionRequestId += 1
  if (localizedSuggestionSelectionTimer) clearTimeout(localizedSuggestionSelectionTimer)
  localizedSuggestionSelectionTimer = undefined
  officialSelectionInput = undefined
  document.documentElement?.classList.remove(OFFICIAL_SELECTION_COMMITTING_CLASS)
  localizedSuggestionPendingInput = undefined
  localizedSuggestionInput?.classList.remove(LOCALIZED_FILTER_INPUT_ACTIVE_CLASS)
  localizedSuggestionPanel?.remove()
  localizedSuggestionPanel = undefined
  localizedSuggestionList = undefined
  localizedSuggestionInput = undefined
  localizedSuggestionCandidates = []
  localizedSuggestionHighlightIndex = 0
}

function restoreFilterInputValues(): void {
  for (const input of trackedFilterInputs) {
    if (!input.isConnected) {
      trackedFilterInputs.delete(input)
      continue
    }
    const source = originalFilterInputValues.get(input)
    const rendered = renderedFilterInputValues.get(input)
    if (source == null || rendered == null || input.value !== rendered || input.value === source) continue
    setNativeInputValue(input, source)
  }
  trackedFilterInputs.clear()
}

function translateFilterInputValues(): void {
  if (!isMarketTranslationEnabled()) return
  for (const element of queryMarketElements('input')) {
    if (!isLocalizedFilterInput(element)) continue
    const input = element
    if (officialSelectionInput === input) continue
    const current = input.value
    const rendered = renderedFilterInputValues.get(input)
    const source = !originalFilterInputValues.has(input) || rendered !== current
      ? current
      : originalFilterInputValues.get(input) || current
    originalFilterInputValues.set(input, source)
    trackedFilterInputs.add(input)
    const translated = /[A-Za-z]/u.test(source) ? marketPageTranslator.translate(source, true) : source
    renderedFilterInputValues.set(input, translated)
    if (translated === current) continue
    const focused = document.activeElement === input
    setNativeInputValue(input, translated)
    if (focused) {
      const caret = translated.length
      try { input.setSelectionRange(caret, caret) } catch { /* Some browser-controlled inputs reject selection updates. */ }
    }
  }
}

function positionLocalizedSuggestionPanel(): void {
  if (!localizedSuggestionPanel || !localizedSuggestionInput?.isConnected) return
  const inputRect = localizedSuggestionInput.getBoundingClientRect()
  const anchorRect = localizedSuggestionInput.closest('.multiselect')?.getBoundingClientRect() || inputRect
  const viewportPadding = 8
  const availableWidth = Math.max(0, window.innerWidth - viewportPadding * 2)
  const width = Math.min(Math.max(0, Math.round(anchorRect.width)), availableWidth)
  const left = Math.min(
    Math.max(viewportPadding, Math.round(anchorRect.left)),
    Math.max(viewportPadding, window.innerWidth - width - viewportPadding),
  )
  localizedSuggestionPanel.style.left = `${Math.round(left + window.scrollX)}px`
  localizedSuggestionPanel.style.top = `${Math.round(inputRect.bottom + window.scrollY + 3)}px`
  localizedSuggestionPanel.style.width = `${width}px`
  localizedSuggestionPanel.style.minWidth = '0px'
  localizedSuggestionPanel.style.maxWidth = `${availableWidth}px`
}

function selectLocalizedSuggestion(index: number): void {
  const input = localizedSuggestionInput
  const pair = localizedSuggestionCandidates[index]
  if (!input || !pair) return
  const officialContainer = input.closest('.multiselect')
  const expected = [pair[0], pair[1]]
    .map((value) => normalizeMarketText(value).toLocaleLowerCase())
    .filter(Boolean)
  const findOfficialOption = (): Element | undefined => {
    if (!input.isConnected || (officialContainer && !officialContainer.isConnected)) return undefined
    const scopedOptions = officialContainer
      ? Array.from(officialContainer.querySelectorAll(SUGGESTION_OPTION_SELECTOR))
      : []
    const allOptions = queryMarketElements(SUGGESTION_OPTION_SELECTOR)
    const options = [...new Set([...scopedOptions, ...allOptions])]
      .filter((candidate) => !isOwnedElement(candidate) && isFilterSuggestion(candidate))
    const matchingOptions = options.filter((candidate) => {
      const normalized = normalizeMarketText(officialOptionSource(candidate)).toLocaleLowerCase()
      return expected.includes(normalized)
    })
    return matchingOptions.find(isVisibleOfficialControl) || matchingOptions[0]
  }
  const commitOfficialOption = (option: Element): void => {
    officialSelectionInput = input
    document.documentElement?.classList.add(OFFICIAL_SELECTION_COMMITTING_CLASS)
    try {
      if (option instanceof HTMLOptionElement && option.parentElement instanceof HTMLSelectElement) {
        const select = option.parentElement
        select.value = option.value
        select.dispatchEvent(new Event('change', { bubbles: true }))
      } else if (officialContainer?.classList.contains('filter-select-mutate')) {
        // The stat selector handles its custom rendered options through the
        // Vue component. Dispatching a DOM click only changes the highlight;
        // select() emits the value that creates the filter row.
        const optionData = officialOptionData(officialContainer, option, expected)
        const component = officialVueMultiselect(officialContainer)
        if (optionData && component?.select) component.select(optionData)
        else {
          const click = new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            composed: true,
            view: window,
          })
          option.dispatchEvent(click)
        }
      } else {
        // vue-multiselect commits through the option's click handler. A
        // mousedown is used by the component to prevent focus changes and
        // does not select the option by itself.
        const click = new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          composed: true,
          view: window,
        })
        option.dispatchEvent(click)
      }
    } finally {
      officialSelectionInput = undefined
      document.documentElement?.classList.remove(OFFICIAL_SELECTION_COMMITTING_CLASS)
    }
    scheduleMarketTranslation(true)
  }

  // Use an already-rendered official option directly. This keeps the native
  // control from opening a second, intermediate suggestion state.
  const existingOption = findOfficialOption()
  if (existingOption) {
    removeLocalizedSuggestionPanel()
    commitOfficialOption(existingOption)
    return
  }

  removeLocalizedSuggestionPanel()
  officialSelectionInput = input
  document.documentElement?.classList.add(OFFICIAL_SELECTION_COMMITTING_CLASS)
  const officialValue = window.location.hostname === 'poe.game.qq.com' ? pair[1] : pair[0]
  setNativeInputValue(input, officialValue)
  input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: officialValue }))

  // Some fuzzy candidates are not in the official list for the partial query.
  // In that case, let the official control render the canonical option and
  // select it as soon as it becomes available.
  let attempts = 0
  const selectOfficialOption = () => {
    attempts += 1
    if (officialSelectionInput !== input) return
    const option = findOfficialOption()
    if (option) {
      commitOfficialOption(option)
      return
    }
    if (attempts < 30) localizedSuggestionSelectionTimer = setTimeout(selectOfficialOption, 50)
    else {
      officialSelectionInput = undefined
      document.documentElement?.classList.remove(OFFICIAL_SELECTION_COMMITTING_CLASS)
    }
  }
  localizedSuggestionSelectionTimer = setTimeout(selectOfficialOption, 50)
}

function setLocalizedSuggestionHighlight(index: number): void {
  if (!localizedSuggestionCandidates.length) return
  const count = localizedSuggestionCandidates.length
  localizedSuggestionHighlightIndex = (index + count) % count
  const rows = localizedSuggestionList
    ? Array.from(localizedSuggestionList.querySelectorAll(`.${LOCALIZED_SUGGESTION_ROW_CLASS}`))
    : []
  rows.forEach((row, rowIndex) => {
    const highlighted = rowIndex === localizedSuggestionHighlightIndex
    row.classList.toggle('multiselect__option--highlight', highlighted)
    row.setAttribute('aria-selected', highlighted ? 'true' : 'false')
    if (highlighted) (row as HTMLElement).scrollIntoView({ block: 'nearest' })
  })
}

function queryMarketElements(selector: string): Element[] {
  const result: Element[] = []
  for (const root of observedMarketRoots) result.push(...Array.from(root.querySelectorAll(selector)))
  return result
}

async function showLocalizedSuggestionPanel(input: HTMLInputElement, value: string): Promise<void> {
  if (localizedSuggestionInput && localizedSuggestionInput !== input) removeLocalizedSuggestionPanel()
  localizedSuggestionPendingInput = input
  const requestId = ++localizedSuggestionRequestId
  if (localizedSuggestionSelectionTimer) clearTimeout(localizedSuggestionSelectionTimer)
  localizedSuggestionSelectionTimer = undefined
  officialSelectionInput = undefined
  const dataKind = officialSuggestionDataKindForInput(input)
  const catalog = dataKind ? await getOfficialSuggestionCatalog(dataKind) : undefined
  if (requestId !== localizedSuggestionRequestId || input.value !== value) {
    if (localizedSuggestionPendingInput === input) localizedSuggestionPendingInput = undefined
    return
  }
  const pairs = catalog ? officialSuggestionPairsForInput(input, catalog) : []
  const candidates = marketPageTranslator.findMatchesInPairs(value, pairs, 40, dataKind === 'items' ? dataKind : undefined)
  if (!candidates.length) {
    removeLocalizedSuggestionPanel()
    return
  }
  if (!localizedSuggestionPanel) {
    localizedSuggestionPanel = document.createElement('div')
    localizedSuggestionPanel.className = `${LOCALIZED_SUGGESTION_CLASS} multiselect__content-wrapper`
    localizedSuggestionPanel.dataset.superpoeMarketOwned = 'true'
    localizedSuggestionPanel.setAttribute('role', 'listbox')
    localizedSuggestionList = document.createElement('ul')
    localizedSuggestionList.className = 'multiselect__content'
    localizedSuggestionPanel.appendChild(localizedSuggestionList)
    document.body.appendChild(localizedSuggestionPanel)
  }
  if (localizedSuggestionInput && localizedSuggestionInput !== input) {
    localizedSuggestionInput.classList.remove(LOCALIZED_FILTER_INPUT_ACTIVE_CLASS)
  }
  localizedSuggestionInput = input
  input.classList.add(LOCALIZED_FILTER_INPUT_ACTIVE_CLASS)
  localizedSuggestionCandidates = candidates
  localizedSuggestionHighlightIndex = 0
  localizedSuggestionList?.replaceChildren()
  for (let index = 0; index < candidates.length; index += 1) {
    const [source, target] = candidates[index]
    const row = document.createElement('li')
    row.className = 'multiselect__element'
    const option = document.createElement('span')
    option.className = `multiselect__option ${LOCALIZED_SUGGESTION_ROW_CLASS}${index === 0 ? ' multiselect__option--highlight' : ''}`
    option.setAttribute('role', 'option')
    option.setAttribute('aria-selected', index === 0 ? 'true' : 'false')
    const targetLabel = document.createElement('span')
    targetLabel.className = 'superpoe-market-localized-target'
    targetLabel.textContent = target
    const sourceLabel = document.createElement('span')
    sourceLabel.className = 'superpoe-market-localized-source'
    sourceLabel.textContent = ` (${source})`
    option.append(targetLabel, sourceLabel)
    row.appendChild(option)
    option.addEventListener('mousedown', (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
    option.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      selectLocalizedSuggestion(index)
    })
    localizedSuggestionList?.appendChild(row)
  }
  positionLocalizedSuggestionPanel()
  if (localizedSuggestionPendingInput === input) localizedSuggestionPendingInput = undefined
}

function handleLocalizedFilterInput(event: Event): void {
  if (!isMarketTranslationEnabled()) return
  const input = (event.composedPath?.()[0] || event.target) as Element | null
  if (marketFilterPicker.isManaged(input)) return
  if (!isLocalizedFilterInput(input)) return
  if (event instanceof InputEvent && event.isComposing) return
  const value = input.value
  // A localized candidate selection writes the official value back into the
  // same input and dispatches an input event. Do not replace its pending
  // official-option selection with a new localized suggestion request.
  if (officialSelectionInput === input) {
    scheduleMarketTranslation()
    return
  }
  if (!/[\u0080-\uFFFF]/u.test(value)) {
    if (officialSelectionInput !== input) removeLocalizedSuggestionPanel()
    scheduleMarketTranslation()
    return
  }
  void showLocalizedSuggestionPanel(input, value)
  scheduleMarketTranslation()
}

function decorateBilingualSuggestion(element: Element): void {
  if (!isFilterSuggestion(element)) return
  const source = element.getAttribute('data-superpoe-market-source')
  if (!source) return
  const translated = marketPageTranslator.translate(source, true)
  if (!translated || translated === source) return
  if (element.querySelector(`:scope > .${BILINGUAL_SOURCE_CLASS}`)) return
  const label = document.createElement('span')
  label.className = BILINGUAL_SOURCE_CLASS
  label.dataset.superpoeMarketOwned = 'true'
  label.textContent = ` (${source})`
  element.appendChild(label)
}

function decorateBilingualSuggestions(root: ParentNode = document): void {
  if (root instanceof Element && isFilterSuggestion(root)) decorateBilingualSuggestion(root)
  const elements = root === document
    ? queryMarketElements('[data-superpoe-market-source]')
    : Array.from(root.querySelectorAll('[data-superpoe-market-source]'))
  for (const element of elements) decorateBilingualSuggestion(element)
}

function scheduleSuggestionDecoration(): void {
  if (suggestionDecorationTimer) clearTimeout(suggestionDecorationTimer)
  suggestionDecorationTimer = setTimeout(() => {
    suggestionDecorationTimer = undefined
    decorateBilingualSuggestions()
  }, 90)
}

function isExcludedTextNode(node: Text): boolean {
  const parent = node.parentElement
  if (!parent || isOwnedElement(parent) || isUserContent(parent)) return true
  return Boolean(parent.closest([...EXCLUDED_TAGS].map((tag) => tag.toLowerCase()).join(',')))
}

function originalText(node: Text): string {
  const current = node.nodeValue || ''
  if (!originalTextByNode.has(node)) {
    originalTextByNode.set(node, current)
    trackedTextNodes.add(node)
    return current
  }
  const rendered = renderedTextByNode.get(node)
  if (rendered !== undefined && current !== rendered) {
    originalTextByNode.set(node, current)
  }
  return originalTextByNode.get(node) || ''
}

function restoreMarketTranslations(): void {
  restoreFilterInputValues()
  for (const node of trackedTextNodes) {
    if (!node.isConnected) {
      trackedTextNodes.delete(node)
      continue
    }
    const source = originalTextByNode.get(node)
    const rendered = renderedTextByNode.get(node)
    if (source != null && rendered != null && node.nodeValue === rendered && node.nodeValue !== source) {
      applyingMarketTranslation = true
      node.nodeValue = source
      applyingMarketTranslation = false
    }
  }
  for (const element of trackedAttributeElements) {
    if (!element.isConnected) {
      trackedAttributeElements.delete(element)
      continue
    }
    const attributes = originalAttributesByElement.get(element)
    if (!attributes) continue
    for (const [attribute, record] of attributes) {
      if (element.getAttribute(attribute) !== record.rendered) continue
      if (record.source == null) element.removeAttribute(attribute)
      else element.setAttribute(attribute, record.source)
    }
  }
  for (const option of trackedOptionElements) {
    if (!option.isConnected) {
      trackedOptionElements.delete(option)
      continue
    }
    const source = originalOptionLabelAttributes.get(option)
    applyingMarketTranslation = true
    if (source == null) option.removeAttribute('label')
    else option.setAttribute('label', source)
    applyingMarketTranslation = false
    renderedOptionLabels.delete(option)
  }
  if (originalDocumentTitle !== undefined && renderedDocumentTitle !== undefined && document.title === renderedDocumentTitle) {
    document.title = originalDocumentTitle
  }
  renderedDocumentTitle = undefined
  removeLocalizedSuggestionPanel()
  for (const element of queryMarketElements('[data-superpoe-market-source]')) {
    element.removeAttribute('data-superpoe-market-source')
    element.querySelector(`:scope > .${BILINGUAL_SOURCE_CLASS}`)?.remove()
  }
}

function translateTextNode(node: Text): void {
  if (isExcludedTextNode(node)) return
  const source = originalText(node)
  if (!source.trim()) return
  const translated = marketPageTranslator.translate(source, isGameContext(node.parentElement))
  const suggestion = node.parentElement?.closest(SUGGESTION_OPTION_SELECTOR)
  if (suggestion && isFilterSuggestion(suggestion) && translated !== source) {
    suggestion.setAttribute('data-superpoe-market-source', source)
  } else if (suggestion && isFilterSuggestion(suggestion)
    && suggestion.getAttribute('data-superpoe-market-source') === source) {
    suggestion.removeAttribute('data-superpoe-market-source')
    suggestion.querySelector(`:scope > .${BILINGUAL_SOURCE_CLASS}`)?.remove()
  }
  const current = node.nodeValue || ''
  renderedTextByNode.set(node, translated)
  if (translated === current) return
  applyingMarketTranslation = true
  node.nodeValue = translated
  applyingMarketTranslation = false
}

function translateElementAttributes(element: Element): void {
  if (isOwnedElement(element) || isUserContent(element)) return
  const records = originalAttributesByElement.get(element) || new Map<string, { source: string | null; rendered: string | null }>()
  originalAttributesByElement.set(element, records)
  trackedAttributeElements.add(element)
  for (const attribute of TRANSLATABLE_ATTRIBUTES) {
    if (element instanceof HTMLOptionElement && attribute === 'label') continue
    const current = element.getAttribute(attribute)
    if (current == null && !records.has(attribute)) continue
    const previous = records.get(attribute)
    const source = !previous || element.getAttribute(attribute) !== previous.rendered ? current : previous.source
    const translated = source == null ? null : marketPageTranslator.translate(source, isGameContext(element))
    records.set(attribute, { source, rendered: translated })
    if (translated === current || translated == null) continue
    applyingMarketTranslation = true
    element.setAttribute(attribute, translated)
    applyingMarketTranslation = false
  }
}

function translateSelectOptions(select: HTMLSelectElement): void {
  for (const option of Array.from(select.options)) {
    const current = option.textContent || ''
    const rendered = renderedOptionLabels.get(option)
    if (rendered !== undefined && current !== rendered) originalOptionLabels.set(option, current)
    if (!originalOptionLabels.has(option)) originalOptionLabels.set(option, current)
    const source = originalOptionLabels.get(option) || current
    const translated = marketPageTranslator.translate(source, isGameContext(option))
    renderedOptionLabels.set(option, translated)
    if (translated === source) continue
    if (!originalOptionLabelAttributes.has(option)) {
      originalOptionLabelAttributes.set(option, option.getAttribute('label'))
      trackedOptionElements.add(option)
    }
    if (option.getAttribute('label') === translated) continue
    applyingMarketTranslation = true
    // Chromium may paint the selected label from the option attribute rather
    // than its text node. Keep only the display label translated without
    // changing the option text, value, or identity.
    option.setAttribute('label', translated)
    applyingMarketTranslation = false
  }
}

function walkMarketDocument(root: Node, onText: (node: Text) => void, onElement: (element: Element) => void): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  let current: Node | null = walker.nextNode()
  while (current) {
    if (current.nodeType === Node.TEXT_NODE) onText(current as Text)
    else if (current.nodeType === Node.ELEMENT_NODE) {
      const element = current as Element
      onElement(element)
      if (element instanceof HTMLSelectElement) translateSelectOptions(element)
      if (element.shadowRoot) walkMarketDocument(element.shadowRoot, onText, onElement)
    }
    current = walker.nextNode()
  }
}

function observeMarketRoot(root: ParentNode): void {
  if (translationObservers.has(root)) return
  const observer = new MutationObserver((records) => {
    marketFilterPicker.guardMutations(records)
    const contentChanged = records.some((record) => record.type !== 'attributes' || record.attributeName !== 'class')
    if (contentChanged) {
      scheduleScan()
      if (!applyingMarketTranslation) scheduleMarketTranslation()
    }
    // Official Vue controls replace their classes after selection. Restore the
    // enhanced field without rescanning translations for our own class updates.
    if (records.some((record) => record.attributeName === 'class'
      && record.target instanceof Element
      && record.target.hasAttribute('data-superpoe-picker-token')
      && record.oldValue?.split(/\s+/).includes('sp-market-filter-managed')
      && !record.target.classList.contains('sp-market-filter-managed'))) marketFilterPicker.schedule()
  })
  observer.observe(root, {
    attributes: true,
    attributeFilter: [...TRANSLATABLE_ATTRIBUTES, 'class'],
    attributeOldValue: true,
    characterData: true,
    childList: true,
    subtree: true,
  })
  translationObservers.set(root, observer)
  observedMarketRoots.add(root)
}

function translateMarketDocument(): void {
  if (!document.documentElement) return
  if (!isMarketTranslationEnabled()) return
  const root = document.body || document.documentElement
  walkMarketDocument(root, translateTextNode, (element) => {
    if (element.matches(TRANSLATABLE_ATTRIBUTE_SELECTOR)) translateElementAttributes(element)
    if (element.shadowRoot) observeMarketRoot(element.shadowRoot)
  })
  translateFilterInputValues()
  scheduleSuggestionDecoration()
  if (originalDocumentTitle === undefined || document.title !== renderedDocumentTitle) originalDocumentTitle = document.title
  const translatedTitle = marketPageTranslator.translate(originalDocumentTitle || '')
  renderedDocumentTitle = translatedTitle
  if (translatedTitle !== document.title) document.title = translatedTitle
}

function scheduleMarketTranslation(force = false): void {
  if (!isSupportedMarketHost() || isCloudflareChallengePage()) return
  const activeInput = localizedSuggestionPendingInput || localizedSuggestionInput
  if (!force && activeInput && /[\u0080-\uFFFF]/u.test(activeInput.value)) return
  if (translationTimer) clearTimeout(translationTimer)
  translationTimer = setTimeout(() => {
    translationTimer = undefined
    if (isMarketTranslationEnabled()) translateMarketDocument()
    // Publish after the translation pass so the shortcut never receives an
    // English snapshot and then immediately replaces it with Chinese.
    scan(document)
  }, 80)
}

function setMarketTranslation(value: unknown): void {
  marketFilterPicker.reset()
  restoreMarketTranslations()
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const payload = value as Partial<MarketPageTranslationPayload>
    if (payload.schemaVersion === 1 && isUiLanguage(payload.language) && typeof payload.enabled === 'boolean') {
      marketTranslationPayload = payload as MarketPageTranslationPayload
      marketPageTranslator = new MarketPageTranslator(marketTranslationPayload)
      marketTranslationConfigured = true
      resetOfficialSuggestionCatalog()
      scheduleMarketTranslation()
      return
    }
  }
  marketTranslationPayload = DISABLED_MARKET_TRANSLATION
  marketPageTranslator = new MarketPageTranslator(DISABLED_MARKET_TRANSLATION)
  marketTranslationConfigured = true
  resetOfficialSuggestionCatalog()
  scheduleMarketTranslation()
}

interface MonitorConfig {
  searchId: string
  realm: 'cn' | 'global'
  liveUrl: string
}

type MonitorTransportStatus = 'closed' | 'connecting' | 'open' | 'error'
type MonitorAuthenticationStatus = 'unknown' | 'pending' | 'authenticated' | 'rejected'

interface LiveConnection {
  config: MonitorConfig
  socket?: WebSocket
  transportStatus: MonitorTransportStatus
  authenticationStatus: MonitorAuthenticationStatus
  retryAttempt: number
  retryCount: number
  retryTimer?: ReturnType<typeof setTimeout>
  stopped: boolean
}

const liveConnections = new Map<string, LiveConnection>()
const retryDelays = [1_000, 2_000, 5_000, 10_000, 30_000, 60_000]
const MAX_LIVE_SEARCH_CODE_LENGTH = 8_192

function sendMonitorState(connection: LiveConnection, connectionStatus: string, extra: Record<string, unknown> = {}): void {
  ipcRenderer.send('market-monitor:state', {
    searchId: connection.config.searchId,
    connectionStatus,
    transportStatus: connection.transportStatus,
    authenticationStatus: connection.authenticationStatus,
    retryAttempt: connection.retryAttempt,
    retryCount: connection.retryCount,
    ...extra,
  })
}

function sendMonitorFrame(
  connection: LiveConnection,
  frame: {
    receivedAt: string
    parsed: boolean
    listingCount?: number
    tokenCount?: number
    payloadLength?: number
    parseError?: 'unsupported-frame' | 'frame-too-large' | 'invalid-json'
    messageKeys?: string[]
    auth?: boolean
    count?: number
    resultType?: 'array' | 'string' | 'object' | 'other'
    resultLength?: number
  },
): void {
  ipcRenderer.send('market-monitor:telemetry', { searchId: connection.config.searchId, ...frame })
}

function validLiveUrl(config: MonitorConfig): boolean {
  try {
    const url = new URL(config.liveUrl)
    const endpoint = new URL(marketLiveEndpoint(config.realm))
    return url.origin === endpoint.origin && !url.username && !url.password && !url.search && !url.hash
      && new RegExp(`^${endpoint.pathname}/[^/]+/[A-Za-z0-9_-]{1,${MAX_LIVE_SEARCH_CODE_LENGTH}}$`).test(url.pathname)
  } catch {
    return false
  }
}

function stopLive(connection: LiveConnection): void {
  connection.stopped = true
  if (connection.retryTimer) clearTimeout(connection.retryTimer)
  connection.socket?.close(1000, 'monitor stopped')
  connection.socket = undefined
  connection.transportStatus = 'closed'
  connection.authenticationStatus = 'unknown'
  sendMonitorState(connection, 'disabled')
}

function scheduleReconnect(connection: LiveConnection): void {
  if (connection.stopped || connection.retryTimer) return
  const delay = retryDelays[Math.min(connection.retryAttempt, retryDelays.length - 1)]
  connection.retryAttempt += 1
  connection.retryCount += 1
  const nextRetryAt = new Date(Date.now() + delay).toISOString()
  sendMonitorState(connection, 'reconnecting', { nextRetryAt })
  connection.retryTimer = setTimeout(() => {
    connection.retryTimer = undefined
    connectLive(connection)
  }, delay)
}

function connectLive(connection: LiveConnection): void {
  if (connection.stopped || connection.socket) return
  connection.transportStatus = 'connecting'
  connection.authenticationStatus = 'pending'
  if (!validLiveUrl(connection.config)) {
    connection.transportStatus = 'closed'
    connection.authenticationStatus = 'unknown'
    sendMonitorState(connection, 'invalid-search', { lastErrorCode: 'invalid-live-url', lastErrorAt: new Date().toISOString() })
    return
  }
  sendMonitorState(connection, connection.retryAttempt ? 'reconnecting' : 'connecting', { nextRetryAt: undefined })
  let socket: WebSocket
  try {
    socket = new WebSocket(connection.config.liveUrl)
  } catch {
    connection.transportStatus = 'error'
    sendMonitorState(connection, 'error', { lastErrorCode: 'websocket-constructor-failed', lastErrorAt: new Date().toISOString() })
    scheduleReconnect(connection)
    return
  }
  connection.socket = socket
  socket.addEventListener('open', () => {
    if (connection.socket !== socket) return
    connection.retryAttempt = 0
    connection.transportStatus = 'open'
    connection.authenticationStatus = 'pending'
    sendMonitorState(connection, 'connecting')
  })
  socket.addEventListener('message', (event) => {
    if (connection.socket !== socket) return
    const receivedAt = new Date().toISOString()
    if (typeof event.data !== 'string' || event.data.length > 1_000_000) {
      sendMonitorFrame(connection, {
        receivedAt,
        parsed: false,
        payloadLength: typeof event.data === 'string' ? event.data.length : undefined,
        parseError: typeof event.data === 'string' ? 'frame-too-large' : 'unsupported-frame',
      })
      return
    }
    let payload: unknown
    try {
      payload = JSON.parse(event.data) as unknown
    } catch {
      sendMonitorFrame(connection, { receivedAt, parsed: false, payloadLength: event.data.length, parseError: 'invalid-json' })
      return
    }
    const result = parseLiveResult(payload)
    const message = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as { auth?: unknown; count?: unknown; result?: unknown; new?: unknown }
      : undefined
    const resultValue = message?.result
    const resultType = Array.isArray(resultValue) ? 'array'
      : typeof resultValue === 'string' ? 'string'
        : resultValue && typeof resultValue === 'object' ? 'object' : 'other'
    sendMonitorFrame(connection, {
      receivedAt,
      parsed: true,
      listingCount: result.listingIds.length,
      tokenCount: result.resultTokens.length,
      payloadLength: event.data.length,
      messageKeys: message ? Object.keys(message).slice(0, 12) : [],
      ...(typeof message?.auth === 'boolean' ? { auth: message.auth } : {}),
      ...(Number.isFinite(Number(message?.count)) ? { count: Number(message?.count) } : {}),
      resultType,
      ...(typeof resultValue === 'string' ? { resultLength: resultValue.length } : Array.isArray(resultValue) ? { resultLength: resultValue.length } : {}),
    })
    try {
      if (payload && typeof payload === 'object') {
        const message = payload as { auth?: unknown; count?: unknown; result?: unknown; new?: unknown }
        if (message.auth === true) {
          connection.authenticationStatus = 'authenticated'
          sendMonitorState(connection, 'connected', { connectedAt: receivedAt })
        }
        ipcRenderer.send('market-monitor:frame', {
          searchId: connection.config.searchId,
          keys: Object.keys(message).slice(0, 12),
          auth: message.auth === true,
          count: Number.isFinite(Number(message.count)) ? Number(message.count) : undefined,
          resultCount: Array.isArray(message.result) ? message.result.length : Array.isArray(message.new) ? message.new.length : undefined,
          resultType: Array.isArray(message.result) ? 'array' : typeof message.result,
          resultLength: typeof message.result === 'string' ? message.result.length : undefined,
          resultKeys: message.result && typeof message.result === 'object' && !Array.isArray(message.result) ? Object.keys(message.result).slice(0, 12) : undefined,
          invalidCharacters: typeof message.result === 'string' ? message.result.replace(/[A-Za-z0-9_-]/g, '').slice(0, 40) : undefined,
        })
        if (result.listingIds.length || result.resultTokens.length) {
          ipcRenderer.send('market-monitor:result', { searchId: connection.config.searchId, ...result })
        }
      }
    } catch { /* Keep diagnostic telemetry separate from result handling. */ }
  })
  socket.addEventListener('error', () => {
    if (connection.socket !== socket) return
    connection.transportStatus = 'error'
    sendMonitorState(connection, 'error', { lastErrorCode: 'websocket-error', lastErrorAt: new Date().toISOString() })
  })
  socket.addEventListener('close', (event) => {
    if (connection.socket !== socket || connection.stopped) return
    connection.socket = undefined
    connection.transportStatus = 'closed'
    connection.authenticationStatus = event.code === 4001 || event.code === 4401 ? 'rejected' : 'unknown'
    const closeDetails = { lastCloseCode: event.code, lastCloseReason: event.reason.slice(0, 120) }
    if (event.code === 1008 || event.code === 4004) {
      sendMonitorState(connection, 'invalid-search', { ...closeDetails, lastErrorCode: `close-${event.code}`, lastErrorAt: new Date().toISOString() })
      return
    }
    if (event.code === 1013) {
      sendMonitorState(connection, 'error', { ...closeDetails, lastErrorCode: 'rate-limited', lastErrorAt: new Date().toISOString() })
      return
    }
    if (event.code === 4001 || event.code === 4401) {
      sendMonitorState(connection, 'auth-required', { ...closeDetails, lastErrorCode: `close-${event.code}`, lastErrorAt: new Date().toISOString() })
      return
    }
    sendMonitorState(connection, 'reconnecting', closeDetails)
    scheduleReconnect(connection)
  })
}

ipcRenderer.on('market-monitor:handshake-unauthorized', (_event, liveUrl: unknown) => {
  for (const connection of liveConnections.values()) {
    if (connection.stopped || connection.config.liveUrl !== liveUrl) continue
    if (connection.transportStatus === 'open' || (!connection.socket && !connection.retryTimer)) continue
    connection.stopped = true
    if (connection.retryTimer) clearTimeout(connection.retryTimer)
    connection.retryTimer = undefined
    const socket = connection.socket
    connection.socket = undefined
    socket?.close()
    connection.transportStatus = 'closed'
    connection.authenticationStatus = 'rejected'
    sendMonitorState(connection, 'auth-required', { lastErrorCode: 'http-401', lastErrorAt: new Date().toISOString() })
  }
})

ipcRenderer.on('market-monitor:sync', (_event, value: unknown) => {
  const configs = Array.isArray(value) ? value.filter((entry): entry is MonitorConfig => {
    if (!entry || typeof entry !== 'object') return false
    const config = entry as Partial<MonitorConfig>
    return typeof config.searchId === 'string' && (config.realm === 'cn' || config.realm === 'global') && typeof config.liveUrl === 'string'
  }).slice(0, MAX_ACTIVE_PURCHASE_TARGETS) : []
  const wanted = new Set(configs.map((config) => config.searchId))
  for (const [searchId, connection] of liveConnections) {
    if (!wanted.has(searchId)) {
      stopLive(connection)
      liveConnections.delete(searchId)
    }
  }
  for (const config of configs) {
    const existing = liveConnections.get(config.searchId)
    if (existing && existing.config.liveUrl === config.liveUrl) continue
    if (existing) stopLive(existing)
    const connection: LiveConnection = {
      config, transportStatus: 'closed', authenticationStatus: 'unknown', retryAttempt: 0, retryCount: 0, stopped: false,
    }
    liveConnections.set(config.searchId, connection)
    connectLive(connection)
  }
})

ipcRenderer.send('market-monitor:ready')

type FavoriteVisualState = 'idle' | 'pending' | 'active' | 'error'

interface ListingRef {
  realm: 'cn' | 'global'
  listingId: string
  queryId?: string
  sourceUrl: string
}

const BUTTON_CLASS = 'superpoe-market-favorite'
const TRY_ON_BUTTON_CLASS = 'superpoe-market-try-on'
const COPY_POB_BUTTON_CLASS = 'superpoe-market-copy-pob'
const ACTIONS_CLASS = 'superpoe-market-actions'
const AFFIX_TIER_BADGE_CLASS = 'superpoe-market-affix-tier-badge'
const AFFIX_TIER_GROUP_CLASS = 'superpoe-market-affix-tier-group'
const AFFIX_TIER_RANGE_CLASS = 'superpoe-market-affix-tier-range'
const AFFIX_SOURCE_BADGE_CLASS = 'superpoe-market-affix-source-badge'
const AFFIX_ADD_BUTTON_CLASS = 'superpoe-market-affix-add'
const AFFIX_TIER_ROW_MARKER = 'data-superpoe-affix-tier-row'
const AFFIX_TIER_SELECTOR = '.item-mod > .lc.l.pr, .item-mod > .lc.l.su'
const AFFIX_SOURCE_SELECTOR = '.item-mod > .lc.l'
const CARD_MARKER = 'data-superpoe-market-listing'
const RESULT_CARD_SELECTORS = [
  '.resultset .row[data-id]',
  '.search-results .row[data-id]',
  '.row[data-listing-id]',
  '.row[data-result-id]',
  '[data-listing-id][class*="result"]',
  '[data-result-id][class*="result"]',
].join(',')
const PAGE_COMMAND_CONTROL_SELECTOR = 'button, [role="button"], input[type="submit"], input[type="button"]'
const buttonsByListing = new Map<string, Set<HTMLButtonElement>>()
const stateByListing = new Map<string, FavoriteVisualState>()
const tryOnButtonsByListing = new Map<string, Set<HTMLButtonElement>>()
const tryOnStateByListing = new Map<string, FavoriteVisualState>()
type CopyPobState = 'idle' | 'pending' | 'copied' | 'error'
const copyPobButtonsByListing = new Map<string, Set<HTMLButtonElement>>()
const copyPobStateByListing = new Map<string, CopyPobState>()
const copyPobResetTimers = new Map<string, ReturnType<typeof setTimeout>>()
let scanTimer: ReturnType<typeof setTimeout> | undefined
let statusTimer: ReturnType<typeof setTimeout> | undefined
let pageListingsSignature = ''

function migrateTencentTradeState(): void {
  if (window.location.hostname !== 'poe.game.qq.com') return
  try {
    const key = 'lscache-trade2state'
    const current = localStorage.getItem(key)
    const parsed = current ? JSON.parse(current) as unknown : {}
    const state = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
    if (state.status === 'securable') return
    localStorage.setItem(key, JSON.stringify({ ...state, realm: 'poe2', status: 'securable' }))
  } catch {
    // The official page remains usable if storage is unavailable or malformed.
  }
}

migrateTencentTradeState()

function safeId(value: string | null | undefined): string | undefined {
  const normalized = value?.trim()
  return normalized && /^[A-Za-z0-9_-]{4,160}$/.test(normalized) ? normalized : undefined
}

function safeSearchCode(value: string | null | undefined): string | undefined {
  const normalized = value?.trim()
  return normalized && /^[A-Za-z0-9_-]{1,8192}$/.test(normalized) ? normalized : undefined
}

function queryIdFromUrl(value: string): string | undefined {
  try {
    const url = new URL(value, window.location.href)
    const query = safeSearchCode(url.searchParams.get('query'))
    if (query) return query
    const parts = url.pathname.split('/').filter(Boolean)
    const searchIndex = parts.indexOf('search')
    if (searchIndex >= 0) return safeSearchCode(parts[searchIndex + 3])
    return undefined
  } catch {
    return undefined
  }
}

function extractRef(card: Element): ListingRef | null {
  const element = card as HTMLElement
  const listingId = safeId(
    element.dataset.listingId
    || element.dataset.resultId
    || element.dataset.id
    || element.getAttribute('data-listing-id')
    || element.getAttribute('data-result-id')
    || element.getAttribute('data-id'),
  )
  if (!listingId) return null
  const queryId = safeSearchCode(element.dataset.queryId || element.dataset.query)
    || queryIdFromUrl(element.querySelector<HTMLAnchorElement>('a[href*="query="]')?.href || '')
    || queryIdFromUrl(window.location.href)
  const realm = window.location.hostname === 'poe.game.qq.com' ? 'cn' : 'global'
  return { realm, listingId, queryId, sourceUrl: window.location.href.slice(0, 8_192) }
}

function sourceTextFromElement(element: Element | null): string {
  if (!element) return ''
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const parts: string[] = []
  let node: Node | null = walker.nextNode()
  while (node) {
    const textNode = node as Text
    if (!isOwnedElement(textNode.parentElement) && !isUserContent(textNode.parentElement)) parts.push(originalText(textNode))
    node = walker.nextNode()
  }
  return normalizeMarketText(parts.join(' '))
}

function displayTextFromElement(element: Element | null): string {
  if (!element) return ''
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const parts: string[] = []
  let node: Node | null = walker.nextNode()
  while (node) {
    const textNode = node as Text
    if (!isOwnedElement(textNode.parentElement) && !isUserContent(textNode.parentElement)) {
      parts.push(textNode.nodeValue || '')
    }
    node = walker.nextNode()
  }
  return normalizeMarketText(parts.join(' '))
}

function sourceAttributeFromElement(element: Element | null, attribute: string): string {
  if (!element) return ''
  return normalizeMarketText(originalAttributeValue(element, attribute))
}

function firstCardDisplayText(card: Element, selectors: string[]): string {
  for (const selector of selectors) {
    const value = displayTextFromElement(card.querySelector(selector))
    if (value) return value
  }
  return ''
}

function cardName(card: Element): string {
  const name = firstCardDisplayText(card, [
    '.item-popup__header--item .item-popup__header-line:first-of-type',
    '.item-name .name',
    '.item-name [class~="name"]',
    '.item-name',
    '[data-item-name]',
    '[data-name]',
    '[class~="name"]',
    '.name',
    'h1', 'h2', 'h3',
  ])
  if (name && !/^Item\s+[A-Za-z0-9_-]{4,160}$/u.test(name) && !/^(?:Verified|Asking Price|Price)$/iu.test(name)) return name
  const generic = Array.from(card.querySelectorAll('[class*="name"], [data-item-name], [data-name], h1, h2, h3'))
    .filter((element) => !/account|seller|character|profile|username|player/u.test(element.getAttribute('class') || ''))
    .map((element) => displayTextFromElement(element))
    .find((value) => value && !/^(?:Verified|Asking Price|Price)$/iu.test(value))
  return generic || ''
}

function cardRarity(card: Element): MarketPageListingRarity {
  const classes = Array.from(card.querySelectorAll('.item-popup, [class*="item-popup"]'))
    .flatMap((element) => Array.from(element.classList))
  if (classes.includes('item-popup--unique')) return 'unique'
  if (classes.includes('item-popup--rare')) return 'rare'
  if (classes.includes('item-popup--magic')) return 'magic'
  if (classes.includes('item-popup--normal')) return 'normal'
  return 'other'
}

function cardIconUrl(card: Element): string | undefined {
  const image = card.querySelector<HTMLImageElement>([
    'img[src*="/gen/image/"]',
    '.item-popup__header--item img',
    '.item-popup__icon img',
    '.item-popup img.item-icon',
    '.item-popup img[src*="/image/"]',
  ].join(', '))
  const source = image?.currentSrc || image?.getAttribute('src') || ''
  return /^https?:\/\//iu.test(source) ? source.slice(0, 4_096) : undefined
}

function cardPropertyTexts(card: Element): string[] {
  const selectors = [
    '.item-popup__property',
    '.item-popup__properties > *',
    '.item-popup .properties .property',
    '.item-popup .properties > div',
    '.item-popup [class~="property"]',
  ]
  const lines: string[] = []
  const seen = new Set<string>()
  for (const selector of selectors) {
    for (const element of Array.from(card.querySelectorAll(selector))) {
      const value = displayTextFromElement(element)
      if (!value || seen.has(value)) continue
      seen.add(value)
      lines.push(value)
    }
  }
  return lines
}

function averageDamageFromProperty(value: string, label: RegExp): number | undefined {
  if (!label.test(value)) return undefined
  const ranges = Array.from(value.matchAll(/(-?\d+(?:[.,]\d+)?)\s*(?:-|–|—|到|至)\s*(-?\d+(?:[.,]\d+)?)/gu))
    .map((match) => [Number(match[1].replace(',', '.')), Number(match[2].replace(',', '.'))])
    .filter(([min, max]) => Number.isFinite(min) && Number.isFinite(max))
  if (!ranges.length) return undefined
  return ranges.reduce((total, [min, max]) => total + (min + max) / 2, 0)
}

function roundedDps(value: number): number {
  return Math.round(value * 100) / 100
}

function cardWeaponStats(properties: string[]): MarketPageWeaponStats | undefined {
  const attackProperty = properties.find((value) => /(?:attacks?\s*per\s*second|攻击(?:速度|每秒)|每秒攻击)/iu.test(value))
  const attackSpeed = attackProperty
    ? Array.from(attackProperty.matchAll(/(\d+(?:[.,]\d+)?)/gu))
      .map((match) => Number(match[1].replace(',', '.')))
      .find((value) => Number.isFinite(value) && value > 0)
    : undefined
  if (!attackSpeed) return undefined

  const totalAverageFor = (label: RegExp): number | undefined => {
    let total = 0
    let found = false
    for (const value of properties) {
      const average = averageDamageFromProperty(value, label)
      if (average === undefined) continue
      total += average
      found = true
    }
    return found ? total : undefined
  }
  const physicalAverage = totalAverageFor(/(?:physical\s+damage|物理伤害)/iu)
  const elementalAverage = totalAverageFor(/(?:elemental\s+damage|元素伤害)/iu)
  const chaosAverage = totalAverageFor(/(?:chaos\s+damage|混沌伤害)/iu)
  const physicalDps = physicalAverage === undefined ? undefined : roundedDps(physicalAverage * attackSpeed)
  const elementalDps = elementalAverage === undefined ? undefined : roundedDps(elementalAverage * attackSpeed)
  const chaosDps = chaosAverage === undefined ? undefined : roundedDps(chaosAverage * attackSpeed)
  const roundedTotalDps = roundedDps(((physicalAverage || 0) + (elementalAverage || 0) + (chaosAverage || 0)) * attackSpeed)
  if (!roundedTotalDps) return undefined
  return {
    totalDps: roundedTotalDps,
    ...(physicalDps !== undefined ? { physicalDps } : {}),
    ...(elementalDps !== undefined ? { elementalDps } : {}),
    ...(chaosDps !== undefined ? { chaosDps } : {}),
  }
}

const defensePropertyLabels: ReadonlyArray<readonly [keyof MarketPageDefenseStats, RegExp]> = [
  ['armour', /^(?:armou?r(?:\s+rating)?|[护護]甲值?|방어도)$/iu],
  ['evasion', /^(?:evasion(?:\s+rating)?|[闪閃]避值?|회피(?:\s+등급)?)$/iu],
  ['energyShield', /^(?:energy\s+shield|能量[护護]盾|에너지\s+보호막)$/iu],
  ['runicWard', /^(?:(?:runic\s+)?ward|[灵靈]能[护護]盾|符文[护護]盾|[结結]界|룬\s+방벽)$/iu],
  ['block', /^(?:block(?:\s+chance)?|格[挡擋](?:[几機]?率)?|막기(?:\s+확률)?)$/iu],
  ['spirit', /^(?:spirit|精神|정신)$/iu],
]

function splitDefenseProperties(properties: string[]): { defenseStats: MarketPageDefenseStats; otherProperties: string[] } {
  const defenseStats: MarketPageDefenseStats = {}
  const otherProperties: string[] = []
  for (const property of properties) {
    const match = property.match(/^(.+?)(?:[:：]\s*|\s+)\+?(\d+(?:,\d{3})*(?:\.\d+)?|\d+,\d{1,2})\s*%?$/u)
    const stat = match && defensePropertyLabels.find(([, label]) => label.test(match[1].trim()))
    if (!match || !stat) {
      otherProperties.push(property)
      continue
    }
    const amount = match[2]
    const normalized = /,\d{1,2}$/u.test(amount) ? amount.replace(',', '.') : amount.replace(/,/gu, '')
    defenseStats[stat[0]] ??= Number(normalized)
  }
  return { defenseStats, otherProperties }
}

interface CardPrice {
  text: string
  amount?: string
  currency?: string
  iconUrl?: string
}

function cardPrice(card: Element): CardPrice {
  const priceElement = card.querySelector('.right .price [data-field="price"], .price [data-field="price"]')
  if (priceElement) {
    const currencyElement = priceElement.querySelector('.currency-image')
    const currency = displayTextFromElement(currencyElement)
    const localizedCurrency = currency ? marketPageTranslator.translate(currency, true) : ''
    const amount = Array.from(priceElement.children)
      .map((child) => displayTextFromElement(child))
      .find((value) => /^\d[\d,.]*$/u.test(value))
    const icon = currencyElement?.querySelector('img')?.getAttribute('src') || undefined
    const text = [amount, localizedCurrency || currency].filter(Boolean).join(' × ')
    if (text) return {
      text,
      ...(amount ? { amount } : {}),
      ...((localizedCurrency || currency) ? { currency: localizedCurrency || currency } : {}),
      ...(icon ? { iconUrl: icon.slice(0, 4_096) } : {}),
    }
  }
  const priceContainer = card.querySelector('.right .price, .price')
  if (priceContainer) {
    const value = displayTextFromElement(priceContainer)
      .replace(/^(?:Asking Price|要价)\s*[:：]?\s*/iu, '')
      .replace(/\s+(?:Fee|费用)\s*[:：]?.*$/iu, '')
      .trim()
    if (value && /\d/u.test(value)) return { text: value }
  }
  const text = displayTextFromElement(card)
  const buyout = text.match(/~\s*b\s*\/\s*o\s+.+?(?=\s+Asking\s+Price\b|$)/iu)?.[0]?.trim()
  if (buyout) return { text: buyout }
  for (const selector of [
    '.price .value', '.price .amount', '[class*="price"] .value', '[class*="price"] .amount',
  ]) {
    const value = displayTextFromElement(card.querySelector(selector))
    if (value && !/asking|price|fee/iu.test(value) && /\d/u.test(value)) return { text: value }
  }
  return { text: '' }
}

function cardAffixGroupKind(candidate: Element): MarketListingAffixGroupKind {
  if (candidate.classList.contains('item-mod--implicit')) return 'implicit'
  const tier = candidate.matches('[data-superpoe-affix-tier], .pr, .su')
    ? candidate
    : candidate.querySelector('[data-superpoe-affix-tier], .pr, .su')
  const kind = tier?.getAttribute('data-superpoe-affix-kind')
  if (kind === 'prefix' || kind === 'suffix') return kind
  if (tier?.classList.contains('pr')) return 'prefix'
  if (tier?.classList.contains('su')) return 'suffix'
  if (candidate.classList.contains('item-mod--prefix')) return 'prefix'
  if (candidate.classList.contains('item-mod--suffix')) return 'suffix'
  return 'other'
}

function cardAffixTierRank(candidate: Element): number | null {
  const tier = candidate.matches('[data-superpoe-affix-tier], .pr, .su')
    ? candidate
    : candidate.querySelector('[data-superpoe-affix-tier], .pr, .su')
  const rawRank = tier?.getAttribute('data-superpoe-affix-tier')
  if (rawRank != null) {
    const rank = Number(rawRank)
    if (Number.isInteger(rank) && rank >= 0) return rank
  }
  const badge = tier?.querySelector(`.${AFFIX_TIER_BADGE_CLASS}`)
  const badgeRank = badge?.textContent?.match(/\bT\s*(\d+)\b/iu)?.[1]
  if (badgeRank == null) return null
  const rank = Number(badgeRank)
  return Number.isInteger(rank) && rank >= 0 ? rank : null
}

function cardAffixGroups(card: Element): { affixes: string[]; groups: MarketPageAffixGroup[] } {
  const candidates = Array.from(card.querySelectorAll('.item-mod, [class*="item-mod"]'))
  const valuesByKind = new Map<MarketListingAffixGroupKind, Array<{ value: string; tierRank: number | null }>>()
  const seen = new Set<string>()
  const affixes: string[] = []
  for (const candidate of candidates) {
    if (candidate.classList.contains('item-mod--pseudo')) continue
    const value = displayTextFromElement(
      candidate.querySelector('[data-field^="stat."], .s.lc') || candidate,
    )
    if (!value || seen.has(value)) continue
    seen.add(value)
    affixes.push(value)
    const kind = cardAffixGroupKind(candidate)
    const entries = valuesByKind.get(kind) || []
    entries.push({ value, tierRank: cardAffixTierRank(candidate) })
    valuesByKind.set(kind, entries)
  }
  const order: MarketListingAffixGroupKind[] = ['implicit', 'prefix', 'suffix', 'other']
  const groups = order
    .map((kind) => {
      const entries = valuesByKind.get(kind) || []
      return {
        kind,
        values: entries.map((entry) => entry.value),
        tierRanks: entries.map((entry) => entry.tierRank),
      }
    })
    .filter((group) => group.values.length)
  return { affixes: affixes.slice(0, 32), groups }
}

function cardDetailLines(card: Element, baseType: string, affixes: string[]): string[] {
  const lines: string[] = []
  const seen = new Set<string>()
  const add = (value: string): void => {
    if (!value || seen.has(value)) return
    seen.add(value)
    lines.push(value)
  }
  add(baseType)
  const selectors = [
    '.itemLevel', '.item-level', '[class*="itemLevel"]', '[class*="item-level"]',
    '.requirements', '[class*="requirement"]',
    '.item-property', '.item-popup__property',
    '.properties .property', '.properties > div', '[class~="property"]',
  ]
  for (const selector of selectors) {
    for (const element of Array.from(card.querySelectorAll(selector))) add(displayTextFromElement(element))
  }
  affixes.forEach(add)
  return lines.slice(0, 64)
}

function cardSummaryStats(properties: string[], baseType: string, affixes: string[], weaponStats: MarketPageWeaponStats | undefined): string[] {
  const excluded = new Set([baseType, ...affixes].filter(Boolean))
  const metadataPattern = /(?:item\s*level|requires?|quality|sockets?|corrupted|unidentified|identified|物品等级|要求|品质|插槽|损坏|未鉴定|已鉴定)/iu
  const weaponPropertyPattern = /(?:physical\s+damage|elemental\s+damage|chaos\s+damage|attacks?\s*per\s*second|物理伤害|元素伤害|混沌伤害|攻击(?:速度|每秒)|每秒攻击)/iu
  return properties.filter((value) => !excluded.has(value)
    && !metadataPattern.test(value)
    && !(weaponStats && weaponPropertyPattern.test(value))).slice(0, 8)
}

function currentPageListingSummary(card: Element, ref: ListingRef): MarketPageListingSummary {
  const name = cardName(card)
  const baseType = firstCardDisplayText(card, [
    '.item-popup__header--item .item-popup__header-line:nth-of-type(2)',
    '.item-name .typeLine',
    '.item-name .type-line',
    '.typeLine',
    '.type-line',
    '[class*="typeLine"]',
  ])
  const price = cardPrice(card)
  const seller = firstCardDisplayText(card, [
    '.account-name',
    '.account',
    '.seller',
    '[class*="account"]',
    '[class*="seller"]',
    'a[href*="/account/view-profile/"]',
  ])
  const { affixes, groups: affixGroups } = cardAffixGroups(card)
  const iconUrl = cardIconUrl(card)
  const properties = cardPropertyTexts(card)
  const weaponStats = cardWeaponStats(properties)
  const { defenseStats, otherProperties } = splitDefenseProperties(properties)
  const summaryStats = cardSummaryStats(otherProperties, baseType, affixes, weaponStats)
  const detailLines = cardDetailLines(card, baseType, affixes)
  return {
    realm: ref.realm,
    listingId: ref.listingId,
    ...(ref.queryId ? { queryId: ref.queryId } : {}),
    name: name || `Item ${ref.listingId}`,
    ...(baseType && baseType !== name ? { baseType } : {}),
    rarity: cardRarity(card),
    ...(iconUrl ? { iconUrl } : {}),
    ...(weaponStats ? { weaponStats } : {}),
    ...(Object.keys(defenseStats).length ? { defenseStats } : {}),
    ...(price.text ? { price: price.text } : {}),
    ...(price.amount ? { priceAmount: price.amount } : {}),
    ...(price.currency ? { priceCurrency: price.currency } : {}),
    ...(price.iconUrl ? { priceIconUrl: price.iconUrl } : {}),
    ...(seller ? { seller } : {}),
    ...(affixes.length ? { affixes } : {}),
    ...(affixGroups.length ? { affixGroups } : {}),
    ...(summaryStats.length ? { summaryStats } : {}),
    ...(detailLines.length ? { detailLines } : {}),
  }
}

function currentPageCards(): Element[] {
  const seen = new Set<Element>()
  const cards: Element[] = []
  for (const card of Array.from(document.querySelectorAll(RESULT_CARD_SELECTORS))) {
    if (seen.has(card)) continue
    seen.add(card)
    cards.push(card)
  }
  return cards
}

function publishCurrentPageListings(): void {
  if (!marketTranslationConfigured || (isMarketTranslationEnabled() && translationTimer)) return
  const listings = currentPageCards()
    .map((card) => {
      const ref = extractRef(card)
      return ref ? currentPageListingSummary(card, ref) : undefined
    })
    .filter((listing): listing is MarketPageListingSummary => Boolean(listing))
    .slice(0, 20)
  const signature = JSON.stringify(listings)
  if (signature === pageListingsSignature) return
  pageListingsSignature = signature
  ipcRenderer.send('market-page:listings', { listings })
}

function findPageCard(listingId: string): Element | undefined {
  return currentPageCards().find((card) => extractRef(card)?.listingId === listingId)
}

function focusPageListing(listingId: string): void {
  const card = findPageCard(listingId)
  if (!card) return
  card.scrollIntoView({ behavior: 'smooth', block: 'center' })
  card.classList.remove('superpoe-market-page-focus')
  requestAnimationFrame(() => {
    card.classList.add('superpoe-market-page-focus')
    window.setTimeout(() => card.classList.remove('superpoe-market-page-focus'), 1_800)
  })
}

function findOfficialHideoutControl(root: ParentNode, visibleOnly: boolean): HTMLElement | undefined {
  const hideoutWords = [
    'travel to hideout', 'visit hideout', 'go to hideout',
    '前往藏身处', '前往藏身處', '进入藏身处', '進入藏身處', '은신처로 이동',
  ]
  return Array.from(root.querySelectorAll('button, [role="button"], a'))
    .filter((element) => !isOwnedElement(element) && (!visibleOnly || isVisibleOfficialControl(element)))
    .map((element) => ({ element, label: officialControlLabel(element) }))
    .filter(({ label }) => hideoutWords.some((word) => label.includes(word)))
    .sort((left, right) => {
      const leftScore = left.element.tagName === 'BUTTON' ? 2 : 0
      const rightScore = right.element.tagName === 'BUTTON' ? 2 : 0
      return rightScore - leftScore
    })
    .map(({ element }) => element as HTMLElement)[0]
}

function clickOfficialHideout(listingId: string): void {
  const card = findPageCard(listingId)
  if (!card) return
  focusPageListing(listingId)
  const click = (): boolean => {
    const target = findOfficialHideoutControl(card, true) || findOfficialHideoutControl(card, false)
    if (!(target instanceof HTMLElement)) return false
    target.click()
    return true
  }
  if (click()) return
  card.scrollIntoView({ behavior: 'smooth', block: 'center' })
  const hoverTarget = card.querySelector('.item-popup, .item, .item-container') || card
  if (typeof PointerEvent !== 'undefined') {
    hoverTarget.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, composed: true, pointerType: 'mouse' }))
    hoverTarget.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, composed: true, pointerType: 'mouse' }))
  }
  hoverTarget.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, composed: true }))
  hoverTarget.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, composed: true }))
  hoverTarget.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, composed: true }))
  let attempts = 0
  const retry = (): void => {
    if (click() || attempts >= 8) return
    attempts += 1
    window.setTimeout(retry, 120)
  }
  window.setTimeout(retry, 80)
}

function officialControlLabel(element: Element): string {
  const text = sourceTextFromElement(element)
  const attributes = ['aria-label', 'title', 'data-label', 'value']
    .map((attribute) => sourceAttributeFromElement(element, attribute))
    .filter(Boolean)
  return normalizeMarketText([text, ...attributes].join(' ')).toLocaleLowerCase()
}

function isVisibleOfficialControl(element: Element): boolean {
  if (element instanceof HTMLButtonElement && element.disabled) return false
  if (element instanceof HTMLInputElement && element.disabled) return false
  const html = element as HTMLElement
  if (html.hidden || html.getAttribute('aria-hidden') === 'true') return false
  const style = window.getComputedStyle(html)
  return style.display !== 'none' && style.visibility !== 'hidden' && html.getClientRects().length > 0
}

function officialCommandWords(command: 'search' | 'clear'): Set<string> {
  return command === 'search'
    ? new Set(['search', '搜索', '搜尋', '검색'])
    : new Set(['clear', 'reset', 'clear all', '清空', '清除', '重置'])
}

function matchesOfficialCommandControl(element: Element, command: 'search' | 'clear'): boolean {
  if (!element.matches(PAGE_COMMAND_CONTROL_SELECTOR) || isOwnedElement(element) || !isVisibleOfficialControl(element)) return false
  const commandWords = officialCommandWords(command)
  const label = officialControlLabel(element)
  const tokens = label.split(/\s+/u).filter(Boolean)
  return tokens.length === 1 ? commandWords.has(tokens[0]) : commandWords.has(label)
}

function officialPageCommandControl(command: 'search' | 'clear'): HTMLElement | undefined {
  const commandWords = officialCommandWords(command)
  const candidates = Array.from(document.querySelectorAll(PAGE_COMMAND_CONTROL_SELECTOR))
    .filter((element) => matchesOfficialCommandControl(element, command))
    .map((element) => {
      const inSearchContext = Boolean(element.closest('form, .search, [class*="search"], [class*="filter"], [class*="query"]'))
      const score = (inSearchContext ? 10 : 0)
        + (element instanceof HTMLButtonElement && element.type === (command === 'search' ? 'submit' : 'button') ? 3 : 0)
        + (element.tagName === 'BUTTON' ? 2 : 0)
      return { element, score }
    })
    .sort((left, right) => right.score - left.score)
  const target = candidates[0]?.element
  if (target instanceof HTMLElement) return target
  if (command !== 'search') return
  return Array.from(document.forms).find((candidate) => {
    const controls = Array.from(candidate.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"]'))
    return controls.some((control) => !isOwnedElement(control) && isVisibleOfficialControl(control) && commandWords.has(officialControlLabel(control)))
  })
}

function clickOfficialPageCommand(command: 'search' | 'clear'): void {
  const control = officialPageCommandControl(command)
  if (control instanceof HTMLFormElement) control.requestSubmit()
  else control?.click()
}

function applyButtonState(button: HTMLButtonElement, state: FavoriteVisualState): void {
  button.dataset.state = state
  button.disabled = state === 'pending'
  button.textContent = state === 'active' ? '★' : state === 'pending' ? '…' : '☆'
  button.title = state === 'active'
    ? l('Remove the market favorite source from the SuperPoE2 equipment library', '从 SuperPoE2 装备仓库移除市场收藏来源', '從 SuperPoE2 裝備倉庫移除市集收藏來源', 'SuperPoE2 장비 보관함에서 거래소 즐겨찾기 출처 제거')
    : state === 'error'
      ? l('Save failed; click to retry', '收藏失败，点击重试', '收藏失敗，點擊重試', '저장 실패, 클릭하여 다시 시도')
      : l('Save to the SuperPoE2 equipment library', '收藏到 SuperPoE2 装备仓库', '收藏至 SuperPoE2 裝備倉庫', 'SuperPoE2 장비 보관함에 저장')
  button.dataset.tooltip = button.title
  button.setAttribute('aria-label', button.title)
}

function setListingState(listingId: string, state: FavoriteVisualState): void {
  stateByListing.set(listingId, state)
  for (const button of buttonsByListing.get(listingId) || []) applyButtonState(button, state)
}

function applyTryOnButtonState(button: HTMLButtonElement, state: FavoriteVisualState): void {
  button.dataset.state = state
  button.disabled = state === 'pending'
  button.textContent = state === 'pending' ? '…' : '👕'
  button.title = state === 'error'
    ? l('Try-on failed; click to retry', '试穿失败，点击重试', '試穿失敗，點擊重試', '시험 착용 실패, 클릭하여 다시 시도')
    : l('Try on this item in SuperPoE2', '在 SuperPoE2 中试穿这件装备', '在 SuperPoE2 中試穿這件裝備', 'SuperPoE2에서 이 장비 시험 착용')
  button.dataset.tooltip = button.title
  button.setAttribute('aria-label', button.title)
}

function setTryOnState(listingId: string, state: FavoriteVisualState): void {
  tryOnStateByListing.set(listingId, state)
  for (const button of tryOnButtonsByListing.get(listingId) || []) applyTryOnButtonState(button, state)
}

function applyCopyPobButtonState(button: HTMLButtonElement, state: CopyPobState): void {
  button.dataset.state = state
  button.disabled = state === 'pending'
  button.textContent = state === 'pending' ? '…' : state === 'copied' ? '✓' : '⧉'
  button.title = state === 'copied'
    ? l('PoB item text copied', 'PoB 词条已复制', 'PoB 詞綴已複製', 'PoB 아이템 속성을 복사했습니다')
    : state === 'error'
      ? l('Copy failed; click to retry', '复制失败，点击重试', '複製失敗，點擊重試', '복사 실패, 클릭하여 다시 시도')
      : l('Copy PoB item text', '复制 PoB 词条', '複製 PoB 詞綴', 'PoB 아이템 속성 복사')
  button.dataset.tooltip = button.title
  button.setAttribute('aria-label', button.title)
}

function setCopyPobState(listingId: string, state: CopyPobState): void {
  const existingTimer = copyPobResetTimers.get(listingId)
  if (existingTimer) clearTimeout(existingTimer)
  copyPobResetTimers.delete(listingId)
  copyPobStateByListing.set(listingId, state)
  for (const button of copyPobButtonsByListing.get(listingId) || []) applyCopyPobButtonState(button, state)
  if (state === 'copied') {
    const timer = setTimeout(() => {
      copyPobResetTimers.delete(listingId)
      setCopyPobState(listingId, 'idle')
    }, 2_000)
    copyPobResetTimers.set(listingId, timer)
  }
}

function scheduleStatusRequest(): void {
  if (statusTimer) clearTimeout(statusTimer)
  statusTimer = setTimeout(() => {
    const listingIds = [...buttonsByListing.keys()].slice(0, 250)
    if (listingIds.length) ipcRenderer.send('market-enhancement:status-request', { listingIds })
  }, 120)
}

function affixTierBand(tier: number): string {
  return String(Math.min(tier, MARKET_AFFIX_TIER_PALETTE.length - 1))
}

function affixSourceLabels(row: Element): Array<{ key: string; label: string }> {
  const classes = new Set(Array.from(row.classList))
  const has = (name: string): boolean => classes.has(name) || classes.has(`item-mod--${name}`)
  const sources: Array<{ key: string; label: string }> = []
  const add = (key: string, label: string): void => {
    if (!sources.some((source) => source.key === key)) sources.push({ key, label })
  }
  if (has('implicit')) add('implicit', l('Implicit', '固有', '固有', '고유'))
  if (has('crafted')) add('crafted', l('Crafted', '工艺', '工藝', '제작'))
  if (has('fractured')) add('fractured', l('Fractured', '裂界', '裂界', '분열'))
  if (has('desecrated')) add('desecrated', l('Desecrated', '亵渎', '褻瀆', '모독'))
  if (has('corrupted')) add('corrupted', l('Corrupted', '腐化', '腐化', '타락'))
  if (has('mutated')) add('mutated', l('Mutated', '变异', '變異', '변이'))
  if (has('rune')) add('rune', l('Rune', '符文', '符文', '룬'))
  if (has('enchant') || has('enchantment')) add('enchant', l('Enchant', '附魔', '附魔', '부여'))
  return sources
}

function decorateAffixSource(element: Element): void {
  const row = element.parentElement
  if (!row?.classList.contains('item-mod')) return
  const detail = row.querySelector<HTMLElement>(':scope > .lc.r')
  const existing = detail?.querySelector<HTMLElement>(`:scope > .${AFFIX_SOURCE_BADGE_CLASS}`)
  element.querySelector<HTMLElement>(`:scope > .${AFFIX_SOURCE_BADGE_CLASS}`)?.remove()
  const sources = affixSourceLabels(row)
  if (!sources.length) {
    existing?.remove()
    element.removeAttribute('data-superpoe-affix-source')
    return
  }
  if (!detail) return
  const signature = sources.map((source) => source.key).join('+')
  element.setAttribute('data-superpoe-affix-source', signature)
  if (existing?.dataset.superpoeAffixSource === signature) return
  const badge = existing || document.createElement('span')
  badge.className = AFFIX_SOURCE_BADGE_CLASS
  badge.dataset.superpoeAffixSource = signature
  badge.dataset.superpoeAffixSourcePrimary = sources[0].key
  badge.textContent = sources.map((source) => source.label).join(' · ')
  badge.title = sources.map((source) => source.label).join(' / ')
  badge.setAttribute('aria-hidden', 'true')
  if (badge.parentElement !== detail) detail.append(badge)
}

function decorateAffixSources(root: ParentNode = document): void {
  if (root instanceof Element && root.matches(AFFIX_SOURCE_SELECTOR)) decorateAffixSource(root)
  for (const element of Array.from(root.querySelectorAll(AFFIX_SOURCE_SELECTOR))) decorateAffixSource(element)
}

function affixRowStatHint(row: Element): string | undefined {
  const elements = [row, ...Array.from(row.querySelectorAll('[data-stat-id], [data-field], [data-id]'))]
  for (const candidate of elements) {
    for (const attribute of ['data-stat-id', 'data-field', 'data-id']) {
      const value = candidate.getAttribute(attribute)?.trim()
      if (value && (attribute === 'data-stat-id' || value.includes('.'))) return value
    }
  }
  return undefined
}

function affixRowText(row: Element): string {
  const detail = row.querySelector('.lc.r')
  if (!detail) return normalizeMarketText(row.textContent || '')
  return normalizeMarketText(Array.from(detail.childNodes)
    .filter((node) => !(node instanceof Element && node.matches(`.${AFFIX_SOURCE_BADGE_CLASS}, .${AFFIX_ADD_BUTTON_CLASS}`)))
    .map((node) => node.textContent || '').join(' '))
}

function decorateAffixAddButton(row: Element): void {
  const detail = row.querySelector<HTMLElement>(':scope > .lc.r')
  if (!detail) return
  row.removeAttribute('title')
  row.removeAttribute('data-tooltip')
  row.querySelectorAll<HTMLElement>(':scope [title], :scope [data-tooltip]').forEach((element) => {
    if (!element.classList.contains(AFFIX_ADD_BUTTON_CLASS)) {
      element.removeAttribute('title')
      element.removeAttribute('data-tooltip')
    }
  })
  detail.querySelectorAll<HTMLElement>(`.${AFFIX_ADD_BUTTON_CLASS}`).forEach((button) => button.remove())
  if (row.querySelector(`:scope > .${AFFIX_ADD_BUTTON_CLASS}`)) return
  const button = document.createElement('button')
  button.type = 'button'
  button.className = AFFIX_ADD_BUTTON_CLASS
  const icon = document.createElement('span')
  icon.className = 'superpoe-market-affix-add-icon'
  icon.textContent = '+'
  const label = document.createElement('span')
  label.className = 'superpoe-market-affix-add-label'
  label.textContent = l('Add filter', '加入筛选', '加入篩選', '필터 추가')
  button.append(icon, label)
  button.title = l('Add this stat to the market filter', '将该词缀加入集市筛选', '將該詞綴加入市集篩選', '이 속성을 거래소 필터에 추가')
  button.setAttribute('aria-label', button.title)
  button.dataset.state = 'idle'
  button.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
    if (button.dataset.state === 'pending') return
    button.dataset.state = 'pending'
    icon.textContent = '…'
    label.textContent = l('Adding', '添加中', '加入中', '추가 중')
    void ipcRenderer.invoke('market-enhancement:add-affix-filter', {
      text: affixRowText(row).slice(0, 2_048),
      statId: affixRowStatHint(row),
    }).then((result: unknown) => {
      const ok = result && typeof result === 'object' && (result as { ok?: unknown }).ok === true
      button.dataset.state = ok ? 'added' : 'error'
      icon.textContent = ok ? '✓' : '!'
      if (ok) {
        label.textContent = l('Added', '已加入', '已加入', '추가됨')
        button.title = l('Added to the market filter', '已加入集市筛选', '已加入市集篩選', '거래소 필터에 추가됨')
      } else {
        label.textContent = l('Not matched', '未匹配', '未配對', '일치하지 않음')
        button.title = l('This stat could not be matched', '未能匹配该词缀', '未能配對該詞綴', '속성을 찾지 못함')
      }
      setTimeout(() => {
        if (!button.isConnected) return
        button.dataset.state = 'idle'
        icon.textContent = '+'
        label.textContent = l('Add filter', '加入筛选', '加入篩選', '필터 추가')
        button.title = l('Add this stat to the market filter', '将该词缀加入集市筛选', '將該詞綴加入市集篩選', '이 속성을 거래소 필터에 추가')
      }, 1_800)
    }).catch(() => {
      button.dataset.state = 'error'
      icon.textContent = '!'
      label.textContent = l('Failed', '添加失败', '加入失敗', '추가 실패')
      setTimeout(() => {
        if (!button.isConnected) return
        button.dataset.state = 'idle'
        icon.textContent = '+'
        label.textContent = l('Add filter', '加入筛选', '加入篩選', '필터 추가')
      }, 1_800)
    })
  }, true)
  row.prepend(button)
}

function decorateAffixAddButtons(root: ParentNode = document): void {
  if (root instanceof Element && root.matches('.item-mod')) decorateAffixAddButton(root)
  for (const row of Array.from(root.querySelectorAll('.item-mod'))) decorateAffixAddButton(row)
}

function decorateAffixTier(element: Element): void {
  const existing = element.querySelector<HTMLElement>(
    `:scope > :is(.${AFFIX_TIER_BADGE_CLASS}, .${AFFIX_TIER_GROUP_CLASS})`,
  )
  const ranges = Array.from(element.querySelectorAll(':scope > .d'), (range) =>
    normalizeMarketText(range.textContent || ''))
  const label = normalizeMarketText(Array.from(element.childNodes)
    .filter((node) => node !== existing && !(node instanceof Element && node.matches(`.d, .${AFFIX_SOURCE_BADGE_CLASS}`)))
    .map((node) => node.textContent).join(''))
  const matches = label.split(/\s*\+\s*/u).map((part) => part.match(/^([PS])?\s*(\d{1,3})$/iu))
  const compound = matches.length > 1
  const row = element.parentElement
  const elementStyle = (element as HTMLElement).style
  if (matches.some((match) => !match) || (compound && ranges.length > 0 && ranges.length !== matches.length)) {
    element.removeAttribute('data-superpoe-affix-tier')
    element.removeAttribute('data-superpoe-affix-tier-band')
    element.removeAttribute('data-superpoe-affix-kind')
    element.removeAttribute('data-superpoe-affix-tier-compound')
    existing?.remove()
    if (!row?.querySelector(':scope > .lc.l[data-superpoe-affix-tier]')) {
      row?.removeAttribute(AFFIX_TIER_ROW_MARKER)
      row?.removeAttribute('data-superpoe-affix-kind')
      row?.removeAttribute('data-superpoe-affix-tier-band')
      row?.style.removeProperty('--superpoe-affix-tier-color')
      row?.style.removeProperty('--superpoe-affix-tier-bg')
      row?.style.removeProperty('--superpoe-affix-tier-border')
      row?.style.removeProperty('--superpoe-affix-tier-glow')
      elementStyle.removeProperty('--superpoe-affix-kind-color')
    }
    return
  }
  const parts = matches.map((match, index) => {
    const [, marker, number] = match!
    const tier = Number(number)
    const prefix = marker ? marker.toUpperCase() === 'P' : element.classList.contains('pr')
    const kindLabel = prefix ? l('Prefix', '前', '前', '접두') : l('Suffix', '后', '後', '접미')
    return { tier, kind: prefix ? 'prefix' : 'suffix', kindLabel, range: ranges[index] || '' }
  })
  const first = parts[0]
  element.setAttribute('data-superpoe-affix-tier', String(first.tier))
  element.setAttribute('data-superpoe-affix-tier-band', affixTierBand(first.tier))
  element.setAttribute('data-superpoe-affix-kind', first.kind)
  element.toggleAttribute('data-superpoe-affix-tier-compound', compound)
  row?.setAttribute(AFFIX_TIER_ROW_MARKER, 'true')
  row?.setAttribute('data-superpoe-affix-kind', first.kind)
  row?.setAttribute('data-superpoe-affix-tier-band', affixTierBand(first.tier))
  elementStyle.setProperty('--superpoe-affix-kind-color', first.kind === 'prefix' ? '#d0a274' : '#aac486')

  const signature = JSON.stringify(parts)
  if (existing?.dataset.superpoeAffixDisplay === signature) return
  const group = document.createElement('span')
  const badges: Array<{ kind: string; tier: number; label: string }> = []
  for (const part of parts) {
    const previous = badges.at(-1)
    if (previous?.kind === part.kind) {
      previous.label += ` T${part.tier}`
    } else {
      badges.push({ kind: part.kind, tier: part.tier, label: `${part.kindLabel} T${part.tier}` })
    }
  }
  for (const { tier, label } of badges) {
    const badge = compound ? document.createElement('span') : group
    badge.className = AFFIX_TIER_BADGE_CLASS
    badge.textContent = label
    badge.title = label
    if (compound) {
      badge.dataset.superpoeAffixTierBand = affixTierBand(tier)
      group.append(badge)
    }
  }
  if (compound) {
    group.className = AFFIX_TIER_GROUP_CLASS
    for (const part of parts) {
      if (!part.range) continue
      const range = document.createElement('span')
      range.className = AFFIX_TIER_RANGE_CLASS
      range.dataset.superpoeAffixTierBand = affixTierBand(part.tier)
      range.textContent = part.range
      group.append(range)
    }
  }
  group.dataset.superpoeMarketOwned = 'true'
  group.dataset.superpoeAffixDisplay = signature
  group.setAttribute('aria-hidden', 'true')
  if (existing) existing.replaceWith(group)
  else element.append(group)
}

function decorateAffixTiers(root: ParentNode = document): void {
  if (root instanceof Element && root.matches(AFFIX_TIER_SELECTOR)) decorateAffixTier(root)
  for (const element of Array.from(root.querySelectorAll(AFFIX_TIER_SELECTOR))) decorateAffixTier(element)
}

function decorateCard(card: Element): void {
  if (card.hasAttribute(CARD_MARKER)) return
  const ref = extractRef(card)
  if (!ref) return
  card.setAttribute(CARD_MARKER, ref.listingId)
  const button = document.createElement('button')
  button.type = 'button'
  button.className = BUTTON_CLASS
  button.dataset.listingId = ref.listingId
  applyButtonState(button, stateByListing.get(ref.listingId) || 'idle')
  button.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
    setListingState(ref.listingId, 'pending')
    ipcRenderer.send('market-enhancement:favorite-toggle', {
      requestId: crypto.randomUUID(),
      ref: { ...ref, sourceUrl: window.location.href.slice(0, 2_048) },
    })
  }, true)
  const tryOnButton = document.createElement('button')
  tryOnButton.type = 'button'
  tryOnButton.className = TRY_ON_BUTTON_CLASS
  tryOnButton.dataset.listingId = ref.listingId
  applyTryOnButtonState(tryOnButton, tryOnStateByListing.get(ref.listingId) || 'idle')
  tryOnButton.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
    const requestId = crypto.randomUUID()
    setTryOnState(ref.listingId, 'pending')
    ipcRenderer.send('market-enhancement:try-on', {
      requestId,
      ref: { ...ref, sourceUrl: window.location.href.slice(0, 2_048) },
    })
  }, true)
  const copyPobButton = document.createElement('button')
  copyPobButton.type = 'button'
  copyPobButton.className = COPY_POB_BUTTON_CLASS
  copyPobButton.dataset.listingId = ref.listingId
  applyCopyPobButtonState(copyPobButton, copyPobStateByListing.get(ref.listingId) || 'idle')
  copyPobButton.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
    setCopyPobState(ref.listingId, 'pending')
    ipcRenderer.send('market-enhancement:copy-pob', {
      requestId: crypto.randomUUID(),
      ref: { ...ref, sourceUrl: window.location.href.slice(0, 2_048) },
    })
  }, true)
  const target = card.querySelector('.left, .item, .item-container, [class*="item"]') || card
  const actions = document.createElement('span')
  actions.className = ACTIONS_CLASS
  actions.dataset.superpoeMarketOwned = 'true'
  actions.append(button, tryOnButton, copyPobButton)
  target.insertBefore(actions, target.firstChild)
  const buttons = buttonsByListing.get(ref.listingId) || new Set<HTMLButtonElement>()
  buttons.add(button)
  buttonsByListing.set(ref.listingId, buttons)
  const tryOnButtons = tryOnButtonsByListing.get(ref.listingId) || new Set<HTMLButtonElement>()
  tryOnButtons.add(tryOnButton)
  tryOnButtonsByListing.set(ref.listingId, tryOnButtons)
  const copyPobButtons = copyPobButtonsByListing.get(ref.listingId) || new Set<HTMLButtonElement>()
  copyPobButtons.add(copyPobButton)
  copyPobButtonsByListing.set(ref.listingId, copyPobButtons)
}

function scan(root: ParentNode = document): void {
  if (!isSupportedMarketHost() || isCloudflareChallengePage()) return
  marketFilterPicker.schedule()
  const listingIds = new Set([
    ...buttonsByListing.keys(),
    ...tryOnButtonsByListing.keys(),
    ...copyPobButtonsByListing.keys(),
  ])
  for (const listingId of listingIds) {
    const buttons = buttonsByListing.get(listingId)
    const tryOnButtons = tryOnButtonsByListing.get(listingId)
    const copyPobButtons = copyPobButtonsByListing.get(listingId)
    for (const button of buttons || []) {
      if (!button.isConnected) buttons?.delete(button)
    }
    for (const button of tryOnButtons || []) {
      if (!button.isConnected) tryOnButtons?.delete(button)
    }
    for (const button of copyPobButtons || []) {
      if (!button.isConnected) copyPobButtons?.delete(button)
    }
    if (!buttons?.size) {
      buttonsByListing.delete(listingId)
      stateByListing.delete(listingId)
    }
    if (!tryOnButtons?.size) {
      tryOnButtonsByListing.delete(listingId)
      tryOnStateByListing.delete(listingId)
    }
    if (!copyPobButtons?.size) {
      copyPobButtonsByListing.delete(listingId)
      copyPobStateByListing.delete(listingId)
      const timer = copyPobResetTimers.get(listingId)
      if (timer) clearTimeout(timer)
      copyPobResetTimers.delete(listingId)
    }
  }
  if (root instanceof Element && root.matches(RESULT_CARD_SELECTORS)) decorateCard(root)
  for (const card of root.querySelectorAll(RESULT_CARD_SELECTORS)) decorateCard(card)
  decorateAffixTiers(root)
  decorateAffixSources(root)
  decorateAffixAddButtons(root)
  publishCurrentPageListings()
  scheduleStatusRequest()
}

function scheduleScan(): void {
  if (scanTimer) clearTimeout(scanTimer)
  scanTimer = setTimeout(() => scan(document), 80)
}

function installStyle(): void {
  if (document.getElementById('superpoe-market-style')) return
  const style = document.createElement('style')
  style.id = 'superpoe-market-style'
  style.textContent = `
    @keyframes superpoe-market-page-focus {
      0%, 100% { box-shadow: inset 0 0 0 1px rgba(180, 180, 180, .16); }
      35% { box-shadow: inset 0 0 0 2px rgba(243, 243, 243, .86), 0 0 26px rgba(180, 180, 180, .26); }
    }
    :root {
      scrollbar-color: #232323 #060606 !important;
      scrollbar-width: thin !important;
    }
    *::-webkit-scrollbar { width: 9px !important; height: 9px !important; }
    *::-webkit-scrollbar-track { background: #060606 !important; }
    *::-webkit-scrollbar-corner { background: #060606 !important; }
    *::-webkit-scrollbar-thumb {
      border: 2px solid #060606 !important;
      border-radius: 2px !important;
      background: #232323 !important;
      background-clip: padding-box !important;
    }
    *::-webkit-scrollbar-thumb:hover { background-color: #5e5e5e !important; }
    .logo a {
      background-image: url("${superpoe2MarketLogoDataUrl}") !important;
      background-position: center !important;
      background-repeat: no-repeat !important;
      background-size: contain !important;
    }
    .logo a img {
      opacity: 0 !important;
      pointer-events: none !important;
    }
    .${BILINGUAL_SOURCE_CLASS} {
      display: inline !important;
      margin-left: 6px !important;
      color: #a4a4a4 !important;
      font-size: .92em !important;
      font-style: normal !important;
      opacity: .9 !important;
      pointer-events: none !important;
    }
    .${LOCALIZED_SUGGESTION_CLASS} {
      position: absolute !important;
      z-index: 2147483646 !important;
      max-height: min(420px, 60vh) !important;
      box-sizing: border-box !important;
      overflow-y: auto !important;
      overflow-x: hidden !important;
      padding: 0 !important;
      border: 1px solid #494949 !important;
      border-radius: 4px !important;
      background: linear-gradient(180deg, #101010, #040404) !important;
      box-shadow: 0 18px 46px rgba(0, 0, 0, .88), inset 0 1px rgba(249, 249, 249, .09) !important;
    }
    input.${LOCALIZED_FILTER_INPUT_ACTIVE_CLASS} {
      border-color: #6b6b6b !important;
      background: #090909 !important;
      color: #f3f3f3 !important;
      box-shadow: 0 0 0 2px rgba(180, 180, 180, .13), inset 0 1px rgba(249, 249, 249, .08) !important;
      transition: background-color .18s ease, border-color .18s ease, box-shadow .18s ease !important;
    }
    .${LOCALIZED_SUGGESTION_CLASS} .multiselect__content {
      display: block !important;
      min-width: 100% !important;
      margin: 0 !important;
      padding: 0 !important;
      list-style: none !important;
    }
    .${LOCALIZED_SUGGESTION_CLASS} .multiselect__element {
      display: block !important;
      margin: 0 !important;
      padding: 0 !important;
      list-style: none !important;
    }
    .${LOCALIZED_SUGGESTION_CLASS} .${LOCALIZED_SUGGESTION_ROW_CLASS} {
      display: block !important;
      width: 100% !important;
      box-sizing: border-box !important;
      white-space: normal !important;
      overflow-wrap: anywhere !important;
      padding: 8px 12px !important;
      border: 0 !important;
      border-bottom: 1px solid rgba(195, 195, 195, .10) !important;
      background: linear-gradient(180deg, #101010, #060606) !important;
      color: #c5c5c5 !important;
      font: 14px/1.35 Arial, sans-serif !important;
      text-align: left !important;
      cursor: pointer !important;
      transition: background .18s ease, color .18s ease, box-shadow .18s ease !important;
    }
    .${LOCALIZED_SUGGESTION_CLASS} .multiselect__element:last-child .${LOCALIZED_SUGGESTION_ROW_CLASS} { border-bottom: 0 !important; }
    .${LOCALIZED_SUGGESTION_CLASS} .${LOCALIZED_SUGGESTION_ROW_CLASS}:hover,
    .${LOCALIZED_SUGGESTION_CLASS} .${LOCALIZED_SUGGESTION_ROW_CLASS}:focus-visible,
    .${LOCALIZED_SUGGESTION_CLASS} .multiselect__option--highlight {
      outline: 0 !important;
      background: linear-gradient(90deg, rgba(38, 38, 38, .98), rgba(12, 12, 12, .98) 58%, rgba(4, 4, 4, .98)) !important;
      color: #f3f3f3 !important;
      box-shadow: inset 3px 0 #b4b4b4, inset 0 1px rgba(255, 255, 255, .07) !important;
    }
    html.${OFFICIAL_SELECTION_COMMITTING_CLASS} .multiselect__content-wrapper:not(.${LOCALIZED_SUGGESTION_CLASS}),
    html.${OFFICIAL_SELECTION_COMMITTING_CLASS} [role="listbox"]:not(.${LOCALIZED_SUGGESTION_CLASS}),
    html.${OFFICIAL_SELECTION_COMMITTING_CLASS} .select2-results {
      visibility: hidden !important;
      pointer-events: none !important;
    }
    .superpoe-market-localized-source {
      margin-left: 6px !important;
      color: #a4a4a4 !important;
      font-size: .9em !important;
    }
    .superpoe-market-page-focus {
      animation: superpoe-market-page-focus 1.8s ease-in-out !important;
    }
    .item-popup .item-name,
    .item-popup .item-name .name,
    .item-popup .item-name .typeLine,
    .item-popup .item-name .type-line,
    .item-popup .itemLevel,
    .item-popup .item-level,
    .item-popup .requirements,
    .item-popup .property,
    .item-popup .properties > div,
    .item-popup .item-popup__property,
    .item-popup .item-mod > .lc.l,
    .item-popup .item-mod > .lc.r {
      font-family: "Segoe UI", "Microsoft YaHei", Arial, sans-serif !important;
      font-size: 12px !important;
      line-height: 1.45 !important;
      letter-spacing: .08px !important;
      text-rendering: geometricPrecision !important;
    }
    .item-popup .item-name .name {
      font-size: 15px !important;
      font-weight: 700 !important;
    }
    .item-popup .item-name .typeLine,
    .item-popup .item-name .type-line {
      font-size: 12.5px !important;
      font-weight: 600 !important;
    }
    .item-mod[${AFFIX_TIER_ROW_MARKER}] {
      position: relative !important;
    }
    .item-mod[${AFFIX_TIER_ROW_MARKER}] > .lc.l,
    .item-mod[${AFFIX_TIER_ROW_MARKER}] > .lc.r {
      top: 0 !important;
    }
    .item-mod[${AFFIX_TIER_ROW_MARKER}]::after {
      content: "" !important;
      position: absolute !important;
      left: 0 !important;
      right: 0 !important;
      bottom: 0 !important;
      height: 1px !important;
      background: linear-gradient(90deg, transparent, rgba(195, 195, 195, .13) 10%, rgba(195, 195, 195, .13) 90%, transparent) !important;
      pointer-events: none !important;
    }
    .item-mod > .lc.r {
      color: #d4d4d4 !important;
      font: 500 12px/1.4 "Segoe UI", "Microsoft YaHei", Arial, sans-serif !important;
      letter-spacing: .08px !important;
      text-rendering: geometricPrecision !important;
    }
    .item-mod > .lc.l.pr[data-superpoe-affix-tier],
    .item-mod > .lc.l.su[data-superpoe-affix-tier] {
      display: block !important;
      width: 170px !important;
      min-width: 170px !important;
      max-width: 170px !important;
      height: 100% !important;
      padding: 0 !important;
      border: 0 !important;
      background: none !important;
      color: transparent !important;
      font-size: 0 !important;
      line-height: 1 !important;
      letter-spacing: 0 !important;
      text-shadow: none !important;
      white-space: nowrap !important;
      overflow: visible !important;
      transition: none !important;
    }
    .${AFFIX_SOURCE_BADGE_CLASS} {
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      position: static !important;
      width: auto !important;
      max-width: 120px !important;
      height: 17px !important;
      box-sizing: border-box !important;
      margin-left: 10px !important;
      padding: 0 6px !important;
      overflow: hidden !important;
      border: 1px solid rgba(151, 151, 151, .42) !important;
      border-radius: 3px !important;
      background: rgba(95, 95, 95, .16) !important;
      color: #c2c2c2 !important;
      font: 700 8.5px/1 "Segoe UI", Arial, sans-serif !important;
      letter-spacing: .1px !important;
      text-overflow: ellipsis !important;
      white-space: nowrap !important;
      vertical-align: middle !important;
      pointer-events: none !important;
    }
    .${AFFIX_SOURCE_BADGE_CLASS}[data-superpoe-affix-source-primary=crafted] {
      border-color: rgba(142, 196, 170, .62) !important;
      background: rgba(74, 132, 104, .2) !important;
      color: #a8d8bd !important;
    }
    .${AFFIX_SOURCE_BADGE_CLASS}[data-superpoe-affix-source-primary=fractured] {
      border-color: rgba(201, 161, 93, .62) !important;
      background: rgba(151, 105, 43, .2) !important;
      color: #e0bd7e !important;
    }
    .${AFFIX_SOURCE_BADGE_CLASS}[data-superpoe-affix-source-primary=desecrated],
    .${AFFIX_SOURCE_BADGE_CLASS}[data-superpoe-affix-source-primary=corrupted] {
      border-color: rgba(215, 134, 125, .62) !important;
      background: rgba(143, 62, 55, .2) !important;
      color: #e5a09a !important;
    }
    .${AFFIX_SOURCE_BADGE_CLASS}[data-superpoe-affix-source-primary=implicit],
    .${AFFIX_SOURCE_BADGE_CLASS}[data-superpoe-affix-source-primary=enchant],
    .${AFFIX_SOURCE_BADGE_CLASS}[data-superpoe-affix-source-primary=rune] {
      border-color: rgba(154, 187, 218, .58) !important;
      background: rgba(74, 112, 150, .18) !important;
      color: #b8d2eb !important;
    }
    .${AFFIX_ADD_BUTTON_CLASS} {
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      box-sizing: border-box !important;
      width: 30px !important;
      min-width: 30px !important;
      height: 18px !important;
      margin: 0 8px 0 0 !important;
      padding: 0 4px !important;
      border: 1px solid rgba(201, 171, 104, .62) !important;
      border-radius: 3px !important;
      background: linear-gradient(135deg, rgba(75, 64, 36, .94), rgba(31, 27, 18, .96)) !important;
      color: #f6e5ac !important;
      font: 800 14px/16px "Segoe UI", Arial, sans-serif !important;
      gap: 3px !important;
      vertical-align: middle !important;
      cursor: pointer !important;
      pointer-events: auto !important;
      opacity: .58 !important;
      visibility: visible !important;
      position: absolute !important;
      left: 0 !important;
      top: 50% !important;
      transform: translateY(-50%) translateX(0) scale(1) !important;
      transition: opacity .16s ease, visibility .16s ease, transform .16s ease, border-color .16s ease, box-shadow .16s ease !important;
    }
    .${AFFIX_ADD_BUTTON_CLASS} .superpoe-market-affix-add-icon {
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      width: 12px !important;
      flex: 0 0 12px !important;
    }
    .${AFFIX_ADD_BUTTON_CLASS} .superpoe-market-affix-add-label {
      display: none !important;
      overflow: hidden !important;
      max-width: 0 !important;
      white-space: nowrap !important;
      font-size: 10px !important;
      line-height: 1 !important;
      transition: max-width .16s ease !important;
    }
    .item-mod:hover > .${AFFIX_ADD_BUTTON_CLASS},
    .${AFFIX_ADD_BUTTON_CLASS}:focus-visible {
      opacity: 1 !important;
      visibility: visible !important;
      transform: translateY(-50%) translateX(0) scale(1) !important;
    }
    .item-mod:hover > .${AFFIX_ADD_BUTTON_CLASS} {
      width: auto !important;
      min-width: 68px !important;
      padding: 0 6px !important;
    }
    .item-mod:hover > .${AFFIX_ADD_BUTTON_CLASS} .superpoe-market-affix-add-label,
    .${AFFIX_ADD_BUTTON_CLASS}:focus-visible .superpoe-market-affix-add-label {
      display: inline-block !important;
      max-width: 72px !important;
    }
    .${AFFIX_ADD_BUTTON_CLASS}:hover {
      border-color: #fff0b8 !important;
      background: radial-gradient(circle at 35% 30%, #5d5031, #1e1a12 72%) !important;
      color: #fff3bd !important;
      box-shadow: 0 0 0 2px rgba(201, 171, 104, .12), 0 0 12px rgba(201, 171, 104, .28) !important;
    }
    .${AFFIX_ADD_BUTTON_CLASS}[data-state=added] {
      border-color: #83c8a0 !important;
      color: #a8e0bd !important;
    }
    .${AFFIX_ADD_BUTTON_CLASS}[data-state=error] {
      border-color: #c77d73 !important;
      color: #e4a098 !important;
    }
    .item-mod[data-superpoe-affix-tier-band="1"] > .${AFFIX_ADD_BUTTON_CLASS} {
      border-color: #ff8f82 !important;
      background: linear-gradient(135deg, rgba(127, 41, 34, .96), rgba(70, 20, 20, .94)) !important;
      color: #fff0eb !important;
      box-shadow: inset 0 1px rgba(255, 226, 220, .16), 0 0 10px rgba(255, 91, 79, .2) !important;
    }
    .item-mod {
      position: relative !important;
      overflow: visible !important;
    }
    .item-mod > .${AFFIX_ADD_BUTTON_CLASS} {
      left: -96px !important;
      width: 30px !important;
      min-width: 30px !important;
    }
    .item-mod:hover > .${AFFIX_ADD_BUTTON_CLASS} {
      width: 68px !important;
      min-width: 68px !important;
    }
    ${MARKET_AFFIX_TIER_PALETTE.map(({ color, background, border, glow }, band) => `
    .item-mod > .lc.l.pr[data-superpoe-affix-tier-band="${band}"],
    .item-mod > .lc.l.su[data-superpoe-affix-tier-band="${band}"],
    .${AFFIX_TIER_GROUP_CLASS} > [data-superpoe-affix-tier-band="${band}"] {
      --superpoe-affix-tier-color: ${color};
      --superpoe-affix-tier-bg: ${background};
      --superpoe-affix-tier-border: ${border};
      --superpoe-affix-tier-glow: ${glow};
    }`).join('\n')}
    .${AFFIX_TIER_BADGE_CLASS} {
      display: inline-flex !important;
      align-items: center !important;
      justify-content: center !important;
      position: absolute !important;
      left: 0 !important;
      top: 50% !important;
      right: auto !important;
      bottom: auto !important;
      box-sizing: border-box !important;
      min-width: 64px !important;
      width: 64px !important;
      height: 22px !important;
      min-height: 22px !important;
      box-sizing: border-box !important;
      padding: 0 6px !important;
      border: 1px solid var(--superpoe-affix-tier-border) !important;
      border-left: 3px solid var(--superpoe-affix-kind-color, var(--superpoe-affix-tier-border)) !important;
      border-radius: 4px !important;
      background: var(--superpoe-affix-tier-bg) !important;
      color: var(--superpoe-affix-tier-color) !important;
      font: 700 11px/1 "Segoe UI", Arial, sans-serif !important;
      letter-spacing: .15px !important;
      text-shadow: 0 0 7px var(--superpoe-affix-tier-glow) !important;
      box-shadow: inset 0 1px rgba(255, 255, 255, .06), 0 0 7px var(--superpoe-affix-tier-glow) !important;
      white-space: nowrap !important;
      transform: translateY(-50%) !important;
    }
    .item-mod > .lc.l[data-superpoe-affix-tier]:not([data-superpoe-affix-tier-compound]) > .d {
      display: inline-block !important;
      position: absolute !important;
      left: 64px !important;
      top: 50% !important;
      right: auto !important;
      bottom: auto !important;
      width: auto !important;
      min-width: 0 !important;
      height: 22px !important;
      min-height: 22px !important;
      box-sizing: border-box !important;
      margin: 0 !important;
      padding: 0 8px !important;
      border: 1px solid var(--superpoe-affix-tier-border) !important;
      border-left: 0 !important;
      border-radius: 0 4px 4px 0 !important;
      background: var(--superpoe-affix-tier-bg) !important;
      overflow: visible !important;
      color: var(--superpoe-affix-tier-color) !important;
      font: 700 11px/20px "Segoe UI", Arial, sans-serif !important;
      letter-spacing: 0 !important;
      text-shadow: none !important;
      white-space: nowrap !important;
      visibility: visible !important;
      opacity: 1 !important;
      box-shadow: 0 0 7px var(--superpoe-affix-tier-glow) !important;
      transform: translateY(-50%) !important;
      transition: none !important;
    }
    .item-mod[data-superpoe-affix-tier-band="1"] > .lc.r {
      position: relative !important;
      z-index: 1 !important;
      min-height: 25px !important;
      padding: 3px 8px 3px 10px !important;
      border: 1px solid rgba(255, 126, 113, .46) !important;
      border-left: 3px solid #ff8f82 !important;
      border-radius: 4px !important;
      background: linear-gradient(90deg, rgba(105, 33, 29, .68), rgba(65, 20, 20, .38) 70%, transparent) !important;
      color: #ffe5df !important;
      font: 700 12.5px/1.35 "Segoe UI", "Microsoft YaHei", Arial, sans-serif !important;
      letter-spacing: .12px !important;
      text-shadow: 0 0 8px rgba(255, 91, 79, .42) !important;
      box-shadow: inset 0 1px rgba(255, 220, 214, .08), 0 0 12px rgba(255, 91, 79, .16) !important;
    }
    .item-mod > .lc.l[data-superpoe-affix-tier-band="1"] > .${AFFIX_TIER_BADGE_CLASS} {
      min-width: 70px !important;
      width: 70px !important;
      height: 23px !important;
      min-height: 23px !important;
      border-color: #ff8f82 !important;
      background: linear-gradient(135deg, rgba(127, 41, 34, .96), rgba(70, 20, 20, .94)) !important;
      color: #fff0eb !important;
      font-size: 12px !important;
      font-weight: 800 !important;
      letter-spacing: .25px !important;
      text-shadow: 0 0 8px rgba(255, 91, 79, .48) !important;
      box-shadow: inset 0 1px rgba(255, 226, 220, .16), 0 0 12px rgba(255, 91, 79, .24) !important;
    }
    .item-mod > .lc.l[data-superpoe-affix-tier-band="1"] > .d {
      left: 70px !important;
      min-height: 23px !important;
      height: 23px !important;
      box-sizing: border-box !important;
      padding: 3px 9px !important;
      border-color: #ff8f82 !important;
      background: linear-gradient(90deg, rgba(127, 41, 34, .72), rgba(70, 20, 20, .52)) !important;
      color: #fff0eb !important;
      font-size: 12px !important;
      font-weight: 800 !important;
      line-height: 15px !important;
      text-shadow: 0 0 7px rgba(255, 91, 79, .36) !important;
      box-shadow: 0 0 10px rgba(255, 91, 79, .2) !important;
    }
    .item-mod > .lc.l[data-superpoe-affix-tier]:not([data-superpoe-affix-tier-compound]) > .${AFFIX_TIER_BADGE_CLASS} {
      border-radius: 4px 0 0 4px !important;
    }
    .item-mod > .lc.l[data-superpoe-affix-tier-compound] > .d {
      display: none !important;
    }
    .${AFFIX_TIER_GROUP_CLASS} {
      position: absolute !important;
      left: 0 !important;
      top: 50% !important;
      transform: translateY(-50%) !important;
      display: inline-flex !important;
      align-items: center !important;
      gap: 6px !important;
      white-space: nowrap !important;
    }
    .${AFFIX_TIER_RANGE_CLASS} {
      color: var(--superpoe-affix-tier-color) !important;
      font: 500 10.5px/1 "Segoe UI", Arial, sans-serif !important;
    }
    .${AFFIX_TIER_GROUP_CLASS} .${AFFIX_TIER_BADGE_CLASS} {
      position: static !important;
      transform: none !important;
      padding: 0 4px !important;
      min-width: 24px !important;
      border-left-width: 2px !important;
    }
    .${ACTIONS_CLASS} {
      display: inline-flex !important;
      flex-direction: column !important;
      align-items: center !important;
      vertical-align: top !important;
      position: relative !important;
      z-index: 20 !important;
    }
    .${BUTTON_CLASS}, .${TRY_ON_BUTTON_CLASS}, .${COPY_POB_BUTTON_CLASS} {
      box-sizing: border-box !important;
      width: 32px !important;
      height: 32px !important;
      min-width: 32px !important;
      margin: 4px 7px 4px 2px !important;
      padding: 0 !important;
      border: 1px solid #484848 !important;
      border-radius: 4px !important;
      background: linear-gradient(135deg, #141414, #070707) !important;
      color: #a4a4a4 !important;
      font: 20px/30px Arial, sans-serif !important;
      text-align: center !important;
      cursor: pointer !important;
      vertical-align: top !important;
      position: relative !important;
      z-index: 20 !important;
      transition: transform .2s ease, color .2s ease, border-color .2s ease, box-shadow .2s ease !important;
    }
    .${BUTTON_CLASS}:hover, .${TRY_ON_BUTTON_CLASS}:hover, .${COPY_POB_BUTTON_CLASS}:hover { border-color: #b4b4b4 !important; color: #f3f3f3 !important; transform: scale(1.05); box-shadow: 0 0 0 1px rgba(195,195,195,.16), 0 4px 12px rgba(0,0,0,.5) !important; z-index: 2147483647 !important; }
    .${BUTTON_CLASS}[data-state="active"] { color: #f3f3f3 !important; border-color: #b4b4b4 !important; background: linear-gradient(135deg, #262626, #121212) !important; box-shadow: inset 0 1px rgba(255,255,255,.10), 0 0 0 1px rgba(195,195,195,.16) !important; }
    .${BUTTON_CLASS}[data-state="pending"], .${TRY_ON_BUTTON_CLASS}[data-state="pending"], .${COPY_POB_BUTTON_CLASS}[data-state="pending"] { cursor: wait !important; color: #b1b1b1 !important; }
    .${BUTTON_CLASS}[data-state="error"], .${TRY_ON_BUTTON_CLASS}[data-state="error"], .${COPY_POB_BUTTON_CLASS}[data-state="error"] { color: #d88678 !important; border-color: #9b5047 !important; }
    .${COPY_POB_BUTTON_CLASS}[data-state="copied"] { color: #86c49a !important; border-color: #6a9d76 !important; }
    .${BUTTON_CLASS}::after, .${TRY_ON_BUTTON_CLASS}::after, .${COPY_POB_BUTTON_CLASS}::after { content: attr(data-tooltip); position: absolute; right: 0; bottom: 125%; width: max-content; max-width: 260px; padding: 7px 10px; border: 1px solid #5b5b5b; border-left: 3px solid #b4b4b4; border-radius: 4px; background: #070707; color: #ebebeb; font: 600 12px/1.35 Arial, sans-serif; white-space: normal; opacity: 0; visibility: hidden; pointer-events: none; transform: translateY(8px); transition: opacity .18s ease, transform .18s ease; box-shadow: 0 5px 20px rgba(0,0,0,.8); }
    .${BUTTON_CLASS}:hover::after, .${TRY_ON_BUTTON_CLASS}:hover::after, .${COPY_POB_BUTTON_CLASS}:hover::after { opacity: 1; visibility: visible; transform: translateY(0); }
  `
  document.head.appendChild(style)
}

ipcRenderer.on('market-enhancement:status-result', (_event, payload: unknown) => {
  if (!payload || typeof payload !== 'object' || !Array.isArray((payload as { states?: unknown }).states)) return
  for (const state of (payload as { states: Array<{ listingId?: unknown; active?: unknown }> }).states) {
    const listingId = typeof state.listingId === 'string' ? state.listingId : undefined
    const currentState = listingId ? stateByListing.get(listingId) : undefined
    if (listingId && typeof state.active === 'boolean' && currentState !== 'pending' && currentState !== 'error') {
      setListingState(listingId, state.active ? 'active' : 'idle')
    }
  }
})

ipcRenderer.on('market-enhancement:favorite-result', (_event, payload: unknown) => {
  if (!payload || typeof payload !== 'object') return
  const result = payload as { listingId?: unknown; active?: unknown; error?: unknown }
  if (typeof result.listingId !== 'string') return
  setListingState(result.listingId, result.error ? 'error' : result.active ? 'active' : 'idle')
  if (typeof result.error === 'string') {
    const message = result.error.slice(0, 240)
    for (const button of buttonsByListing.get(result.listingId) || []) {
      button.title = `${l('Save failed', '收藏失败', '收藏失敗', '저장 실패')}：${message}`
      button.setAttribute('aria-label', button.title)
    }
  }
})

ipcRenderer.on('market-enhancement:try-on-result', (_event, payload: unknown) => {
  if (!payload || typeof payload !== 'object') return
  const result = payload as { listingId?: unknown; error?: unknown }
  if (typeof result.listingId !== 'string') return
  setTryOnState(result.listingId, result.error ? 'error' : 'idle')
  if (typeof result.error === 'string') {
    const message = result.error.slice(0, 240)
    for (const button of tryOnButtonsByListing.get(result.listingId) || []) {
      button.title = `${l('Try-on failed', '试穿失败', '試穿失敗', '시험 착용 실패')}：${message}`
      button.dataset.tooltip = button.title
      button.setAttribute('aria-label', button.title)
    }
  }
})

ipcRenderer.on('market-enhancement:copy-pob-result', (_event, payload: unknown) => {
  if (!payload || typeof payload !== 'object') return
  const result = payload as { listingId?: unknown; error?: unknown }
  if (typeof result.listingId !== 'string') return
  setCopyPobState(result.listingId, result.error ? 'error' : 'copied')
  if (typeof result.error === 'string') {
    const message = result.error.slice(0, 240)
    for (const button of copyPobButtonsByListing.get(result.listingId) || []) {
      button.title = `${l('Copy failed', '复制失败', '複製失敗', '복사 실패')}：${message}`
      button.dataset.tooltip = button.title
      button.setAttribute('aria-label', button.title)
    }
  }
})

ipcRenderer.on('market-page:command', (_event, value: unknown) => {
  if (value === 'open-filter-drawer') {
    marketFilterPicker.openFilters('drawer')
    return
  }
  if (value !== 'search' && value !== 'clear') return
  clickOfficialPageCommand(value)
})

ipcRenderer.on('market-page:capture-search', async (_event, requestId: number) => {
  // Finish any pending native-page edit before selecting the submit control.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  const control = officialPageCommandControl('search')
  if (!control) {
    ipcRenderer.send('market-page:captured-search', requestId, null, 'The official search button is unavailable.')
    return
  }
  const marker = 'data-sp-capture-search'
  control.setAttribute(marker, String(requestId))
  try {
    const selector = `[${marker}="${requestId}"]`
    const search = await webFrame.executeJavaScript(`(${captureOfficialSearch.toString()})(${JSON.stringify(selector)})`)
    ipcRenderer.send('market-page:captured-search', requestId, search)
  } catch (error) {
    ipcRenderer.send('market-page:captured-search', requestId, null, error instanceof Error ? error.message : String(error))
  } finally {
    control.removeAttribute(marker)
  }
})

ipcRenderer.on('market-page:focus-listing', (_event, value: unknown) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) return
  focusPageListing(value)
})

ipcRenderer.on('market-page:visit-hideout', (_event, value: unknown) => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) return
  clickOfficialHideout(value)
})

ipcRenderer.on('market-enhancement:set-language', (_event, value: unknown) => {
  const nextLanguage = value && typeof value === 'object' && !Array.isArray(value)
    ? (value as { language?: unknown }).language
    : value
  if (!isUiLanguage(nextLanguage)) return
  language = nextLanguage
  setMarketTranslation(value)
  for (const [listingId, buttons] of buttonsByListing) {
    const state = stateByListing.get(listingId) || 'idle'
    for (const button of buttons) applyButtonState(button, state)
  }
  for (const [listingId, buttons] of tryOnButtonsByListing) {
    const state = tryOnStateByListing.get(listingId) || 'idle'
    for (const button of buttons) applyTryOnButtonState(button, state)
  }
  for (const [listingId, buttons] of copyPobButtonsByListing) {
    const state = copyPobStateByListing.get(listingId) || 'idle'
    for (const button of buttons) applyCopyPobButtonState(button, state)
  }
})

window.addEventListener('DOMContentLoaded', () => {
  // Let Cloudflare own its challenge document. Market translation, list scans,
  // and injected controls must wait for the real trade page.
  if (!isSupportedMarketHost() || isCloudflareChallengePage()) return
  installStyle()
  scan(document)
  observeMarketRoot(document.documentElement)
  scheduleMarketTranslation()
  document.addEventListener('input', handleLocalizedFilterInput, true)
  document.addEventListener('compositionend', handleLocalizedFilterInput, true)
  document.addEventListener('focusout', (event) => {
    const related = event.relatedTarget as Node | null
    if (related && localizedSuggestionPanel?.contains(related)) return
    if (event.target === localizedSuggestionInput) {
      setTimeout(() => {
        if (!localizedSuggestionPanel?.matches(':hover')) removeLocalizedSuggestionPanel()
      }, 120)
    }
  }, true)
  document.addEventListener('keydown', (event) => {
    if (marketFilterPicker.isOpen) return
    if (event.key === 'Escape' && localizedSuggestionPanel) removeLocalizedSuggestionPanel()
    if (event.isComposing || !localizedSuggestionPanel || event.target !== localizedSuggestionInput) return
    if (!localizedSuggestionCandidates.length) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      const direction = event.key === 'ArrowDown' ? 1 : -1
      setLocalizedSuggestionHighlight(localizedSuggestionHighlightIndex + direction)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      selectLocalizedSuggestion(localizedSuggestionHighlightIndex)
    }
  }, true)
  document.addEventListener('mousedown', (event) => {
    const target = event.target as Node | null
    if (target && (target === localizedSuggestionInput || localizedSuggestionPanel?.contains(target))) return
    removeLocalizedSuggestionPanel()
  }, true)
  window.addEventListener('resize', positionLocalizedSuggestionPanel)
  window.addEventListener('scroll', positionLocalizedSuggestionPanel, true)
  window.addEventListener('beforeunload', () => {
    marketFilterPicker.close(false)
    pageListingsSignature = ''
    ipcRenderer.send('market-page:listings', { listings: [] })
  })
  window.addEventListener('popstate', () => { marketFilterPicker.close(false); scheduleScan() })
  window.addEventListener('hashchange', () => { marketFilterPicker.close(false); scheduleScan() })
})

ipcRenderer.on('market-filter-picker:close', () => marketFilterPicker.close(false))
