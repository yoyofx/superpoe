import { randomUUID } from 'node:crypto'
import type {
  CanonicalItemDisplayStat, LibraryModifierGroup, LibraryModifierTag, MarketRealm, PriceCheckContextState, PriceCheckListingReference, PriceCheckListingView, PriceCheckOpenRequest,
  TradePriceCheckCriteria, TradePriceCheckDraft, TradeSearchResult, LibraryItemSnapshot,
} from '../../src/types/market.js'
import type { MarketStatTextResolution } from '../marketListing.js'
import type { TradeSearchListingReference } from '../tradeService.js'

type SearchOutput = TradeSearchResult & { listingIds: string[]; listingReferences?: TradeSearchListingReference[] }

interface CoordinatorServices {
  context: () => { realm: MarketRealm; language: PriceCheckContextState['language'] }
  prepare: (realm: MarketRealm, source: PriceCheckOpenRequest['source']) => Promise<{ draft: TradePriceCheckDraft; item: LibraryItemSnapshot }>
  leagues: (realm: MarketRealm) => Promise<Array<{ id: string; text: string }>>
  search: (realm: MarketRealm, item: LibraryItemSnapshot, leagueId: string, criteria: TradePriceCheckCriteria, mode: PriceCheckContextState['mode'], buildContext?: PriceCheckOpenRequest['buildContext']) => Promise<SearchOutput>
  fetch: (realm: MarketRealm, ids: string[], searchId: string) => Promise<unknown>
  rankListings?: (
    listings: PriceCheckListingView[],
    criteria: TradePriceCheckCriteria,
    buildContext: PriceCheckOpenRequest['buildContext'] | undefined,
    sourceSlotName: string | undefined,
    realm: MarketRealm,
  ) => Promise<PriceCheckListingView[]>
  resolveListingStatText?: (realm: MarketRealm, queryStatId: string) => Promise<MarketStatTextResolution | undefined>
  resolveListingItemText?: (realm: MarketRealm, value: string) => { canonicalText?: string }
  visitHideout: (realm: MarketRealm, listingId: string, searchId: string, sourceUrl: string) => Promise<{ ok: true } | { ok: false; reason: 'game-offline' }>
  changed: (state: PriceCheckContextState) => void
}

interface SearchContext {
  id: string
  generation: number
  realm: MarketRealm
  search: TradeSearchResult
  ids: string[]
  references: TradeSearchListingReference[]
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function text(value: unknown): string | undefined {
  const result = typeof value === 'string' ? value.replace(/<<[^>]+>>/g, '').trim() : ''
  return result || undefined
}

function sellerStatus(value: unknown): PriceCheckListingView['seller']['status'] {
  if (value === true) return 'online'
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'afk') return 'afk'
    if (normalized === 'online' || normalized === 'true') return 'online'
    return 'offline'
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const status = text(record(value).status)?.toLowerCase()
    if (status === 'afk') return 'afk'
    if (status === 'offline' || status === 'false') return 'offline'
    // The official API uses an object containing only `league` for online sellers.
    return 'online'
  }
  return 'offline'
}

function displayStats(value: unknown): CanonicalItemDisplayStat[] | undefined {
  if (!Array.isArray(value)) return undefined
  const stats = value.flatMap((raw) => {
    const entry = record(raw)
    const key = text(entry.name) || text(entry.key)
    if (!key) return []
    const values = Array.isArray(entry.values)
      ? entry.values.flatMap((candidate) => Array.isArray(candidate) ? [candidate[0]] : [candidate]).filter((candidate): candidate is string | number => typeof candidate === 'string' || typeof candidate === 'number').map(String)
      : []
    return values.length ? [{ key, values }] : []
  })
  return stats.length ? stats : undefined
}

function socketText(value: unknown): string | undefined {
  if (!Array.isArray(value) || !value.length) return undefined
  const sockets = value.map((raw) => {
    const socket = record(raw)
    return text(socket.sColour) || text(socket.colour) || text(socket.attr) || 'S'
  })
  return sockets.join(' ')
}

function hashesByIndex(hashes: unknown): Map<number, string[]> {
  const result = new Map<number, string[]>()
  if (!Array.isArray(hashes)) return result
  for (const tuple of hashes) {
    if (!Array.isArray(tuple) || typeof tuple[0] !== 'string' || !Array.isArray(tuple[1])) continue
    for (const index of tuple[1]) {
      if (typeof index !== 'number' || !Number.isInteger(index)) continue
      const current = result.get(index) || []
      current.push(tuple[0])
      result.set(index, current)
    }
  }
  return result
}

function hasPlaceholderText(value: string): boolean {
  return /(?:\?{2,}|\uFFFD)/u.test(value)
}

function directStatId(value: unknown): string | undefined {
  const hash = text(record(value).hash)
  return hash?.replace(/^stat\.(?=(?:explicit|implicit|enchant|rune|fractured|crafted|desecrated)\.)/, '')
}

function comparableStatTemplate(value: string, realm: MarketRealm): string {
  return value
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, (_match, global: string, cn: string) => realm === 'cn' ? cn : global)
    .replace(/[-+]?\d+(?:\.\d+)?/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase()
}

function fillStatTemplate(template: string, source: string): string {
  const values = [...source.matchAll(/[-+]?\d+(?:\.\d+)?%?/g)].map((match) => match[0])
  let next = 0
  return template.replace(/#|\{(\d+)\}/g, (_match, index: string | undefined, offset: number) => {
    let value = values[index == null ? next++ : Number(index)]
    const preceding = template[offset - 1]
    const following = template[offset + 1]
    if (value && (preceding === '+' || preceding === '-') && value.startsWith(preceding)) value = value.slice(1)
    if (value && following === '%' && value.endsWith('%')) value = value.slice(0, -1)
    return value ?? _match
  })
}

async function listingView(
  value: unknown,
  realm: MarketRealm,
  resolveListingStatText?: CoordinatorServices['resolveListingStatText'],
  resolveListingItemText?: CoordinatorServices['resolveListingItemText'],
): Promise<PriceCheckListingView | null> {
  const root = record(value)
  const id = text(root.id)
  const item = record(root.item)
  const listing = record(root.listing)
  const extended = record(item.extended)
  const hashGroups = record(extended.hashes)
  const baseType = text(item.baseType) || text(item.typeLine)
  if (!id || !baseType) return null
  const price = record(listing.price)
  const amount = typeof price.amount === 'number' && Number.isFinite(price.amount) ? price.amount : undefined
  const currency = text(price.currency)
  const account = record(listing.account)
  const groups = ['enchant', 'rune', 'implicit', 'explicit', 'fractured', 'crafted', 'desecrated']
  let displayOrder = 0
  const modifiers = groups.flatMap((group) => {
    const values = Array.isArray(item[`${group}Mods`]) ? item[`${group}Mods`] as unknown[] : []
    return values.flatMap((raw, index) => {
      const rawLine = typeof raw === 'string' ? text(raw) : text(record(raw).text) || text(record(raw).description)
      const canonicalGroup: LibraryModifierGroup = group === 'enchant' || group === 'rune' || group === 'implicit' ? group : 'explicit'
      const indexedStatIds = hashesByIndex(hashGroups[group]).get(index) || []
      const statIds = [...new Set([directStatId(raw), ...indexedStatIds].filter((id): id is string => Boolean(id)))]
      return rawLine ? [{
        id: `${group}-${index}`,
        displayOrder: displayOrder++,
        group: canonicalGroup,
        sourceTags: [group as LibraryModifierTag],
        text: rawLine,
        ...(realm === 'cn' && !hasPlaceholderText(rawLine) ? { localized: { 'zh-CN': rawLine } } : {}),
        tradeStatIds: statIds,
      }] : []
    })
  })
  // Official listing text is authoritative for display. Catalog text may
  // supply canonical English only when its localized template matches the
  // listing line; one stat ID can have multiple context-dependent templates.
  if (resolveListingStatText) {
    const resolvedModifiers = await Promise.all(modifiers.map(async (modifier) => {
      const [group, indexText] = modifier.id.split('-')
      const index = Number(indexText)
      const rawValues = Array.isArray(item[`${group}Mods`]) ? item[`${group}Mods`] as unknown[] : []
      const statIds = [...new Set([
        directStatId(rawValues[index]),
        ...(hashesByIndex(hashGroups[group]).get(index) || []),
      ].filter((id): id is string => Boolean(id)))]
      for (const queryStatId of statIds) {
        const resolved = await resolveListingStatText(realm, queryStatId)
        if (resolved) {
          const placeholder = hasPlaceholderText(modifier.text)
          const displayMatches = resolved.displayText
            ? comparableStatTemplate(resolved.displayText, realm) === comparableStatTemplate(modifier.text, realm)
            : false
          if (!placeholder && !displayMatches) continue
          const canonicalText = resolved.canonicalText && !hasPlaceholderText(resolved.canonicalText)
            ? fillStatTemplate(resolved.canonicalText, modifier.text)
            : modifier.text
          const displayText = resolved.displayText && !hasPlaceholderText(resolved.displayText)
            ? (placeholder ? fillStatTemplate(resolved.displayText, modifier.text) : modifier.text)
            : undefined
          return {
            ...modifier,
            text: canonicalText,
            tradeStatIds: statIds,
            ...(displayText
              ? { localized: { 'zh-CN': displayText } }
              : {}),
          }
        }
      }
      return modifier
    }))
    modifiers.splice(0, modifiers.length, ...resolvedModifiers)
  }
  const resolvedName = text(item.name) && resolveListingItemText ? resolveListingItemText(realm, text(item.name)!) : undefined
  const resolvedBaseType = resolveListingItemText ? resolveListingItemText(realm, baseType) : undefined
  const properties = displayStats(item.properties)?.map((stat) => ({
    ...stat,
    key: resolveListingItemText?.(realm, stat.key)?.canonicalText || stat.key,
  }))
  const requirements = displayStats(item.requirements)?.map((stat) => ({
    ...stat,
    key: resolveListingItemText?.(realm, stat.key)?.canonicalText || stat.key,
  }))
  const rawLines = [`Rarity: ${text(item.rarity) || 'RARE'}`]
  const canonicalName = resolvedName?.canonicalText || text(item.name)
  const canonicalBaseType = resolvedBaseType?.canonicalText || baseType
  if (canonicalName && canonicalName !== canonicalBaseType && ['RARE', 'UNIQUE'].includes((text(item.rarity) || '').toUpperCase())) {
    rawLines.push(canonicalName)
  }
  rawLines.push(canonicalBaseType)
  const limitedTo = typeof item.limit === 'number' && Number.isFinite(item.limit)
    ? item.limit
    : typeof item.limitedTo === 'number' && Number.isFinite(item.limitedTo)
      ? item.limitedTo
      : undefined
  const radius = properties?.find((stat) => /^(?:radius|范围|範圍)$/i.test(stat.key))?.values[0]
  if (limitedTo != null) rawLines.push(`Limited to: ${limitedTo}`)
  if (radius) rawLines.push(`Radius: ${radius}`)
  if (typeof item.ilvl === 'number' && Number.isFinite(item.ilvl)) rawLines.push(`Item Level: ${item.ilvl}`)
  const quality = properties?.find((stat) => /quality|品质|品質/i.test(stat.key))?.values[0]
  if (quality) rawLines.push(`Quality: ${quality}`)
  const sockets = socketText(item.sockets)
  if (sockets) rawLines.push(`Sockets: ${sockets}`)
  const implicitModifiers = modifiers.filter((modifier) => ['rune', 'enchant', 'implicit'].includes(modifier.group))
  rawLines.push(`Implicits: ${implicitModifiers.length}`)
  for (const modifier of modifiers) {
    const tags = (modifier.sourceTags || []).filter((tag) => ['rune', 'enchant', 'fractured', 'crafted', 'desecrated', 'mutated'].includes(tag))
    rawLines.push(`${tags.map((tag) => `{${tag}}`).join('')}${modifier.text}`)
  }
  if (item.corrupted === true) rawLines.push('Corrupted')
  return {
    id,
    ...(amount != null && currency ? { price: { amount, currency, display: `${amount} ${currency}` } } : {}),
    seller: {
      accountName: text(account.name) || text(account.lastCharacterName),
      status: sellerStatus(account.online),
    },
    item: {
      rarity: text(item.rarity) || 'UNKNOWN',
      name: resolvedName?.canonicalText || text(item.name) || baseType,
      baseType: resolvedBaseType?.canonicalText || baseType,
      iconUrl: text(item.icon),
      itemLevel: typeof item.ilvl === 'number' ? item.ilvl : undefined,
      corrupted: item.corrupted === true,
      identified: item.identified !== false,
      sockets: socketText(item.sockets),
      modifiers,
      properties,
      requirements,
    },
    listedAt: text(listing.indexed),
    whisper: text(listing.whisper),
    hideoutAvailable: Boolean(text(listing.hideout_token)),
    raw: rawLines.join('\n'),
  }
}

export class PriceCheckCoordinator {
  private generation = 0
  private source?: PriceCheckOpenRequest['source']
  private buildContext?: PriceCheckOpenRequest['buildContext']
  private criteria?: TradePriceCheckCriteria
  private preparedItem?: LibraryItemSnapshot
  private searchContext?: SearchContext
  private state: PriceCheckContextState

  constructor(private readonly services: CoordinatorServices) {
    const context = services.context()
    this.state = { generation: 0, ...context, mode: 'price-check', phase: 'idle', leagues: [], listings: [] }
  }

  snapshot(): PriceCheckContextState { return structuredClone(this.state) }

  async open(request: PriceCheckOpenRequest): Promise<PriceCheckContextState> {
    const generation = ++this.generation
    this.source = structuredClone(request.source)
    this.buildContext = request.buildContext ? structuredClone(request.buildContext) : undefined
    this.criteria = undefined
    this.preparedItem = undefined
    this.searchContext = undefined
    const context = this.services.context()
    const mode = request.mode || 'price-check'
    this.set({
      generation,
      ...context,
      mode,
      ...(request.slotName ? { slotName: request.slotName } : {}),
      ...(request.buildContext ? { buildContext: request.buildContext } : {}),
      phase: 'parsing',
      leagues: [],
      listings: [],
      initialLeagueId: request.initialLeagueId,
      initialPrice: request.initialPrice && Number.isFinite(request.initialPrice.max) && request.initialPrice.max > 0
        && ['divine', 'exalted', 'chaos'].includes(request.initialPrice.currency) ? request.initialPrice : undefined,
      ...(request.captureWarnings?.length ? { captureWarnings: [...new Set(request.captureWarnings)].slice(0, 20) } : {}),
    })
    try {
      const [prepared, leagues] = await Promise.all([
        this.services.prepare(context.realm, request.source),
        this.services.leagues(context.realm),
      ])
      if (generation !== this.generation) return this.snapshot()
      this.preparedItem = prepared.item
      this.set({ ...this.state, phase: 'configuring', draft: prepared.draft, leagues })
    } catch (error) {
      if (generation === this.generation) this.fail(error)
    }
    return this.snapshot()
  }

  async search(leagueId: string, criteria: TradePriceCheckCriteria): Promise<PriceCheckContextState> {
    if (!this.source || !this.preparedItem) throw new Error('No price check item is active')
    const generation = this.generation
    const { realm } = this.state
    this.criteria = structuredClone(criteria)
    this.set({
      ...this.state,
      phase: 'searching',
      searchedLeagueId: leagueId,
      listings: [],
      search: undefined,
      error: undefined,
      ...(criteria.findBetter
        ? { findBetterComparison: { runeBehavior: criteria.findBetter.runeBehavior, anointBehavior: criteria.findBetter.anointBehavior } }
        : { findBetterComparison: undefined }),
    })
    try {
      const result = await this.services.search(realm, this.preparedItem, leagueId, criteria, this.state.mode, this.buildContext)
      if (generation !== this.generation) return this.snapshot()
      const { listingIds, listingReferences, ...search } = result
      const references = listingReferences?.length
        ? listingReferences
        : listingIds.map((listingId) => ({ listingId, queryId: search.searchId }))
      this.searchContext = { id: randomUUID(), generation, realm, search, ids: references.map((reference) => reference.listingId), references }
      return this.fetchPage(1)
    } catch (error) {
      if (generation === this.generation) this.fail(error)
      return this.snapshot()
    }
  }

  async fetchPage(page: number): Promise<PriceCheckContextState> {
    const context = this.searchContext
    if (!context || context.generation !== this.generation) throw new Error('Price check search has expired')
    const pageCount = Math.max(1, Math.ceil(context.references.length / 10))
    const safePage = Math.max(1, Math.min(Math.trunc(page), pageCount))
    const pageReferences = context.references.slice((safePage - 1) * 10, safePage * 10)
    this.set({ ...this.state, phase: 'fetching-page', error: undefined })
    try {
      const findBetter = this.criteria?.findBetter
      // PoB2 evaluates and sorts the complete bounded candidate batch, then
      // displays a page. Fetching only the visible page would make page two
      // independently sorted and could put a better candidate behind it.
      const fetchReferences = findBetter ? context.references : pageReferences
      const fetchedResults: unknown[] = []
      const groupedReferences = new Map<string, string[]>()
      for (const reference of fetchReferences) {
        const ids = groupedReferences.get(reference.queryId) || []
        if (!ids.includes(reference.listingId)) ids.push(reference.listingId)
        groupedReferences.set(reference.queryId, ids)
      }
      for (const [queryId, queryIds] of groupedReferences) {
        for (let offset = 0; offset < queryIds.length; offset += 10) {
          const batch = queryIds.slice(offset, offset + 10)
          if (!batch.length) continue
          const payload = await this.services.fetch(context.realm, batch, queryId)
          const batchResults = Array.isArray(record(payload).result) ? record(payload).result as unknown[] : []
          fetchedResults.push(...batchResults)
        }
      }
      if (context.generation !== this.generation) return this.snapshot()
      const results = fetchedResults
      let listings = (await Promise.all(results.map((value) => listingView(value, context.realm, this.services.resolveListingStatText, this.services.resolveListingItemText))))
        .filter((value): value is PriceCheckListingView => Boolean(value))
      const criteria = this.criteria
      if (findBetter?.sortBy === 'price' && this.services.rankListings) {
        try {
          listings = await this.services.rankListings(listings, criteria!, this.buildContext, this.state.slotName, context.realm)
        } catch (error) {
          if (error instanceof Error && error.message === 'MissingConversionRates') {
            console.warn('[PriceCheck] currency conversion unavailable; falling back to PoB2 Stat Value sort')
            const fallbackCriteria = {
              ...criteria!,
              findBetter: { ...criteria!.findBetter!, sortBy: 'stat-value' as const },
            }
            try {
              listings = await this.services.rankListings(listings, fallbackCriteria, this.buildContext, this.state.slotName, context.realm)
            } catch (fallbackError) {
              console.warn('[PriceCheck] candidate Stat Value fallback failed; keeping trade order', fallbackError)
            }
          } else {
            console.warn('[PriceCheck] candidate price ranking failed; keeping amount order', error)
            listings = [...listings].sort((left, right) => (left.price?.amount ?? Number.POSITIVE_INFINITY) - (right.price?.amount ?? Number.POSITIVE_INFINITY))
          }
        }
      } else if (findBetter?.sortBy === 'price') {
        listings = [...listings].sort((left, right) => (left.price?.amount ?? Number.POSITIVE_INFINITY) - (right.price?.amount ?? Number.POSITIVE_INFINITY))
      } else if (findBetter && this.services.rankListings) {
        // PoB2 performs these two sorts after fetching the result page. A
        // failed local calculation must not make the official search unusable.
        try {
          listings = await this.services.rankListings(listings, criteria!, this.buildContext, this.state.slotName, context.realm)
        } catch (error) {
          if (criteria!.findBetter?.sortBy === 'stat-value-price' && error instanceof Error && error.message === 'MissingConversionRates') {
            console.warn('[PriceCheck] currency conversion unavailable; falling back to PoB2 Stat Value sort')
            const fallbackCriteria = {
              ...criteria!,
              findBetter: { ...criteria!.findBetter!, sortBy: 'stat-value' as const },
            }
            try {
              listings = await this.services.rankListings(listings, fallbackCriteria, this.buildContext, this.state.slotName, context.realm)
            } catch (fallbackError) {
              console.warn('[PriceCheck] candidate Stat Value fallback failed; keeping trade order', fallbackError)
            }
          } else {
            console.warn('[PriceCheck] candidate ranking failed; keeping trade order', error)
          }
        }
      }
      if (findBetter) {
        listings = listings.slice((safePage - 1) * 10, safePage * 10)
      }
      this.set({
        ...this.state,
        phase: 'results',
        listings,
        search: { ...context.search, contextId: context.id, page: safePage, pageCount },
      })
    } catch (error) { this.fail(error) }
    return this.snapshot()
  }

  async visitHideout(listingId: string): Promise<{ ok: true } | { ok: false; reason: 'game-offline' }> {
    const context = this.searchContext
    if (!context || context.generation !== this.generation || !context.ids.includes(listingId)) {
      throw new Error('Price check listing has expired')
    }
    const reference = context.references.find((candidate) => candidate.listingId === listingId)
    if (!reference) throw new Error('Price check listing has expired')
    return this.services.visitHideout(context.realm, listingId, reference.queryId, context.search.url)
  }

  listingReference(listingId: string): PriceCheckListingReference {
    const context = this.searchContext
    if (!context || context.generation !== this.generation || !context.ids.includes(listingId)) {
      throw new Error('Price check listing has expired')
    }
    const listing = this.state.listings.find((candidate) => candidate.id === listingId)
    return {
      realm: context.realm,
      listingId,
      queryId: context.references.find((reference) => reference.listingId === listingId)?.queryId || context.search.searchId,
      sourceUrl: context.search.url,
      ...(this.state.slotName ? { slotName: this.state.slotName } : {}),
      ...(this.state.findBetterComparison ? this.state.findBetterComparison : {}),
      ...(listing?.raw ? { candidateRaw: listing.raw } : {}),
    }
  }

  updateApplicationContext(): void {
    const context = this.services.context()
    if (context.realm === this.state.realm && context.language === this.state.language) return
    this.generation += 1
    this.source = undefined
    this.buildContext = undefined
    this.criteria = undefined
    this.searchContext = undefined
    this.set({ generation: this.generation, ...context, mode: 'price-check', phase: 'idle', leagues: [], listings: [] })
  }

  reportError(error: unknown): PriceCheckContextState {
    this.generation += 1
    this.source = undefined
    this.buildContext = undefined
    this.criteria = undefined
    this.searchContext = undefined
    const context = this.services.context()
    this.set({
      generation: this.generation,
      ...context,
      mode: 'price-check',
      phase: 'error',
      leagues: [],
      listings: [],
      error: error instanceof Error ? error.message : String(error),
    })
    return this.snapshot()
  }

  private fail(error: unknown): void {
    this.set({ ...this.state, phase: 'error', error: error instanceof Error ? error.message : String(error) })
  }

  private set(state: PriceCheckContextState): void {
    this.state = state
    this.services.changed(this.snapshot())
  }
}
