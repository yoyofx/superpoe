import { cleanup, computed, effect, host, List, Scroll, signal, Text, View, type KeyEvent, type ListRef, type ScrollEvent } from 'nsh'
import { CurrencyArt } from './CurrencyArt'
import { Button } from 'nsh/base'
import { localizePoe2Category, localizePoe2ItemName } from '@/engine/poe2CurrencyLocalization'
import { formatNumber, formatPercent, formatPrice, formatRaw } from '@/components/market/currency/currencyMarketFormat'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { Command, focusRing, Icon } from './WorkbenchShell'

interface Quote {
  id: string
  name: string
  category: string
  exalted: number | null
  original: number | null
  unit: string
  anomalous: boolean
  sourceDetails?: {
    kind: 'cn'
    updatedAt: string | null
    latestBuy: number | null
    latestSell: number | null
    averageBuy: number | null
    averageSell: number | null
    average12hBuy: number | null
    average12hSell: number | null
    average24hBuy: number | null
    average24hSell: number | null
    averageYesterdayBuy: number | null
    averageYesterdaySell: number | null
    buyChangePercent: number | null
    sellChangePercent: number | null
    previousBuy: number | null
    previousBuyAt: string | null
    anomalyCount: number | null
    errorInfo: string | null
  } | {
    kind: 'scout'
    pair: string | null
    valueTraded: number | null
    volumeTraded: number | null
    stockValue: number | null
    highestStock: number | null
  }
}

function validExaltedPrice(quote: Quote): number | null {
  const amount = quote.exalted
  return amount !== null && Number.isFinite(amount) && amount > 0 ? amount : null
}

interface MarketState {
  snapshot: {
    realm: MarketRealm
    league: string | null
    leagueSlug?: string
    fetchedAtMs: number
    divineInExalted: number | null
    rows: Quote[]
  }
  status: 'fresh' | 'cached' | 'stale'
  error?: string
  cacheWriteFailed?: boolean
}

interface CurrencySeason { slug: string; name: string }
type SeasonSelection = { mode: 'auto' } | { mode: 'manual'; slug: string }
type SortKey = 'name' | 'category' | 'price' | 'quality' | 'updated'
export type CurrencyResponse = Omit<MarketState, 'snapshot' | 'status'> & {
  snapshot: MarketState['snapshot'] | null
  status: MarketState['status'] | 'failed'
  leagues?: CurrencySeason[]
  selectedLeague?: string | null
}

export function CurrencyPage(props: {
  realm: MarketRealm
  onLeague: (value: {realm: MarketRealm; league: string} | null) => void
  t: Translate
}) {
  const { t } = props
  const loaded = signal<MarketState | null>(null)
  const state = () => loaded()?.snapshot.realm === props.realm ? loaded() : null
  const loading = signal(false)
  const error = signal('')
  const search = signal('')
  const category = signal<string | null>(null)
  const categoriesOpen = signal(false)
  const seasons = signal<CurrencySeason[]>([])
  const selectedSeason = signal<string | null>(null)
  const seasonsOpen = signal(false)
  const preferDivine = signal(true)
  const hasRate = () => (state()?.snapshot.divineInExalted ?? 0) > 0
  const divine = () => preferDivine() && hasRate()
  const sortKey = signal<SortKey>('price')
  const ascending = signal(false)
  const selectedQuoteId = signal<string | null>(null)
  const detailOpen = signal(true)
  const width = signal(1100)
  const wide = () => width() >= 950
  const tableWidth = () => width() - (wide() && detailOpen() && selectedQuote() ? 310 : 0)
  const language = t.language
  const name = (quote: Quote) => props.realm === 'global' ? localizePoe2ItemName(quote.name, language()) ?? quote.name : quote.name
  const categoryName = (value: string) => props.realm === 'global' ? localizePoe2Category(value, language()) ?? value : value
  let request = 0
  let loadedLeague: string | null = null
  let loadedRealm: MarketRealm | null = null
  let list: ListRef | undefined
  let scrollY = 0
  let viewportHeight = 0
  cleanup(() => { request += 1 })

  async function load(realm: MarketRealm, force: boolean, selection?: SeasonSelection) {
    const current = ++request
    if (selection || loadedRealm !== realm) {
      loaded.set(null)
      props.onLeague(null)
    }
    error.set('')
    loading.set(true)
    try {
      const result = await host.call('currencyMarket.read', { realm, force, ...(selection ? { selection } : {}) }) as CurrencyResponse
      if (current !== request || props.realm !== realm) return
      if (realm === 'global') {
        seasons.set(result.leagues ?? [])
        selectedSeason.set(result.selectedLeague ?? null)
      }
      if (!result.snapshot || result.status === 'failed') {
        error.set(result.error ?? '')
        return
      }
      if (result.snapshot.realm !== realm) return
      const { league, leagueSlug, rows } = result.snapshot
      props.onLeague(league ? { realm, league } : null)
      const scope = leagueSlug ?? league
      const selected = category()
      if (loadedLeague !== scope) selectedQuoteId.set(null)
      if (loadedLeague !== scope || !rows.some(quote => quote.category === selected)) category.set(null)
      loadedLeague = scope
      loadedRealm = realm
      loaded.set({ ...result, snapshot: result.snapshot, status: result.status })
    } catch (cause) {
      if (current === request) error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (current === request) loading.set(false)
    }
  }
  effect(() => {
    const realm = props.realm
    category.set(null)
    selectedQuoteId.set(null)
    detailOpen.set(true)
    categoriesOpen.set(false)
    seasonsOpen.set(false)
    void load(realm, false)
  })

  const quotes = () => state()?.snapshot.rows ?? []
  const categories = computed(() => {
    const counts = new Map<string, number>()
    for (const quote of quotes()) counts.set(quote.category, (counts.get(quote.category) ?? 0) + 1)
    return [...counts].sort(([left], [right]) => categoryName(left).localeCompare(categoryName(right)))
  })
  const rows = computed(() => {
    const term = search().trim().toLowerCase()
    const selected = category()
    const lowToHigh = ascending()
    const key = sortKey()
    return quotes().filter(quote => (selected === null || quote.category === selected)
      && (!term || [name(quote), quote.name, categoryName(quote.category), quote.category, quote.id].some(text => text.toLowerCase().includes(term))))
      .sort((left, right) => {
        if (key !== 'price') {
          let comparison = 0
          if (key === 'name') comparison = name(left).localeCompare(name(right))
          else if (key === 'category') comparison = categoryName(left.category).localeCompare(categoryName(right.category))
          else if (key === 'quality') comparison = qualityRank(left) - qualityRank(right)
          else comparison = updatedAt(left).localeCompare(updatedAt(right))
          return lowToHigh ? comparison : -comparison
        }
        const a = validExaltedPrice(left)
        const b = validExaltedPrice(right)
        if (a === null) return b === null ? 0 : 1
        if (b === null) return -1
        // Both display currencies use the same positive conversion factor for the snapshot.
        return lowToHigh ? a - b : b - a
      })
  })
  const selectedQuote = computed(() => rows().find(quote => quote.id === selectedQuoteId()) ?? rows()[0])
  const allCategories = () => t('common.allCategories')
  const automaticSeason = () => t('currency.automaticSeason')
  const selectedSeasonName = () => seasons().find(season => season.slug === selectedSeason())?.name ?? selectedSeason() ?? automaticSeason()
  function selectSeason(selection: SeasonSelection) {
    seasonsOpen.set(false)
    category.set(null)
    selectedQuoteId.set(null)
    detailOpen.set(true)
    categoriesOpen.set(false)
    void load('global', false, selection)
  }
  function selectCategory(value: string | null) {
    category.set(value)
    categoriesOpen.set(false)
  }
  function changeSort(key: SortKey) {
    if (sortKey() === key) ascending.set(!ascending())
    else { sortKey.set(key); ascending.set(key === 'name' || key === 'category') }
  }
  function moveSelection({ key, defaultPrevented }: KeyEvent) {
    if (!defaultPrevented || (key !== 'ArrowUp' && key !== 'ArrowDown')) return
    const index = rows().findIndex(quote => quote.id === selectedQuote()?.id)
    const next = Math.max(0, Math.min(rows().length - 1, index + (key === 'ArrowUp' ? -1 : 1)))
    const quote = rows()[next]
    if (!quote) return
    list?.focus()
    selectedQuoteId.set(quote.id)
    detailOpen.set(true)
    const top = next * 48
    if (top < scrollY) list?.scrollToIndex({ index: next, animated: false })
    else if (top + 48 > scrollY + viewportHeight) list?.scrollToIndex({ index: next, viewPosition: 1, animated: false })
  }
  function qualityRank(quote: Quote) { return quote.anomalous ? 0 : validExaltedPrice(quote) === null ? 1 : 2 }
  function quality(quote: Quote) {
    return quote.anomalous ? t('currency.providerFlagged')
      : validExaltedPrice(quote) === null ? t('currency.noPrice') : t('currency.normal')
  }
  function updatedAt(quote: Quote) {
    if (quote.sourceDetails?.kind === 'cn' && quote.sourceDetails.updatedAt) return quote.sourceDetails.updatedAt
    const time = state()?.snapshot.fetchedAtMs
    return time ? new Date(time).toISOString() : ''
  }
  function updatedTime(quote: Quote) {
    const value = updatedAt(quote)
    const date = new Date(value.includes('T') ? value : value.replace(' ', 'T'))
    return value && Number.isFinite(date.getTime()) ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'
  }
  const provider = () => props.realm === 'cn' ? 'poecurrency.top' : 'poe2scout'
  const status = () => {
    if (loading()) return t('currency.loadingReferencePricesProgress')
    if (error()) return error()
    switch (state()?.status) {
      case 'stale': return t('currency.refreshFailedShowingLastSavedPrices')
      case 'cached': return t('currency.recentCachedPrices')
      case 'fresh': return t('currency.referencePricesLoaded')
      default: return ''
    }
  }
  function price(quote: Quote, inDivine: boolean) {
    const factor = inDivine ? state()?.snapshot.divineInExalted : 1
    const exalted = validExaltedPrice(quote)
    const amount = exalted !== null && factor ? exalted / factor : null
    return formatPrice(amount, language()) + (inDivine ? ' D' : ' E')
  }
  function detailLines(quote: Quote | undefined) {
    if (!quote) return []
    const snapshot = state()?.snapshot
    const unit = quote.unit.toUpperCase()
    const raw = (value: number | null) => formatRaw(value, unit, language())
    const rate = snapshot?.divineInExalted
    const entries: Array<[label: string, value: string, color?: string]> = [
      [t('currency.quoteSource'), provider()],
      [t('currency.sourceSeason'), snapshot?.league ?? t('currency.currentCnMarket')],
      [t('currency.originalQuote'), quote.original === null ? '--' : `${quote.original} ${unit}`],
      [t('currency.referencePrice'), price(quote, divine())],
      [t('currency.converted'), price(quote, !divine())],
      [t('currency.divineRate'), formatRaw(rate, 'E', language())],
    ]
    const details = quote.sourceDetails
    if (snapshot?.realm === 'cn' && details?.kind === 'cn') {
      if (details.updatedAt) entries.push([t('currency.sourceDataTime'), details.updatedAt])
      if (details.latestBuy !== null || details.latestSell !== null) entries.push(
        [t('currency.latestBuy'), raw(details.latestBuy)],
        [t('currency.latestSell'), raw(details.latestSell)],
      )
      if (details.averageBuy !== null || details.averageSell !== null) entries.push(
        [t('currency.averageBuy'), raw(details.averageBuy)],
        [t('currency.averageSell'), raw(details.averageSell)],
      )
      if (details.average12hBuy !== null || details.average12hSell !== null) entries.push(
        [t('currency.base12hAverageBuy'), raw(details.average12hBuy)],
        [t('currency.base12hAverageSell'), raw(details.average12hSell)],
      )
      if (details.average24hBuy !== null || details.average24hSell !== null) entries.push(
        [t('currency.base24hAverageBuy'), raw(details.average24hBuy)],
        [t('currency.base24hAverageSell'), raw(details.average24hSell)],
      )
      if (details.averageYesterdayBuy !== null || details.averageYesterdaySell !== null) entries.push(
        [t('currency.yesterdayAverageBuy'), raw(details.averageYesterdayBuy)],
        [t('currency.yesterdayAverageSell'), raw(details.averageYesterdaySell)],
      )
      if (details.buyChangePercent !== null || details.sellChangePercent !== null) {
        const changes = [
          [t('currency.buyChange'), details.buyChangePercent],
          [t('currency.sellChange'), details.sellChangePercent],
        ] as const
        for (const [label, value] of changes) {
          const sign = Math.sign(value ?? 0)
          const color = sign > 0 ? '#84e1a8' : sign < 0 ? '#ff9c9c' : undefined
          entries.push([label, formatPercent(value, language()), color])
        }
      }
      if (details.previousBuy !== null || details.previousBuyAt !== null) entries.push(
        [t('currency.previousBuy'), raw(details.previousBuy)],
        [t('currency.previousBuyTime'), details.previousBuyAt ?? '—'],
      )
      if (details.anomalyCount !== null || details.errorInfo !== null) entries.push(
        [t('currency.anomalyCount'), details.anomalyCount === null ? '—' : String(details.anomalyCount)],
        [t('currency.providerErrorDetails'), details.errorInfo ?? '—'],
      )
    }
    if (snapshot?.realm === 'global' && details?.kind === 'scout') {
      entries.push(details.pair === null
        ? [t('currency.quoteType'), t('currency.referenceCurrency')]
        : [t('currency.selectedPair'), details.pair])
      const activity = [
        [t('currency.valueTraded'), details.valueTraded],
        [t('currency.volumeTraded'), details.volumeTraded],
        [t('currency.stockValue'), details.stockValue],
        [t('currency.highestStock'), details.highestStock],
      ] as const
      for (const [label, value] of activity) if (value !== null) entries.push([label, formatNumber(value, language())])
    }
    return entries.map(([label, value, color]) => ({ label, value, color }))
  }
  function fetchedAt() {
    const time = state()?.snapshot.fetchedAtMs
    return time ? new Date(time).toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : ''
  }

  function sortHeader(label: string, key: SortKey, fixedWidth?: number) {
    const accessible = key === 'price' ? (ascending()
      ? t('currency.priceLowToHigh')
      : t('currency.priceHighToLow')) : label
    return <Button accessibilityLabel={accessible} onPress={() => changeSort(key)} focusVisibleStyle={focusRing}
      style={{ flex: fixedWidth ? undefined : 1, width: fixedWidth, minWidth: 0, paddingHorizontal: 8, height: 34, justifyContent: 'center' }}
      hoverStyle={{ backgroundColor: '#202020' }}>
      <Text style={{ color: sortKey() === key ? '#cbb27c' : '#827b6d', fontSize: 11, numberOfLines: 1 }}>
        {label + (sortKey() === key ? (ascending() ? ' ↑' : ' ↓') : '')}
      </Text>
    </Button>
  }

  return <View style={{ flex: 1, minHeight: 0, overflow: 'hidden', borderWidth: 1, borderRadius: 18, borderColor: '#262626', backgroundColor: '#0b0b0b' }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
    <View style={{ ...row, gap: 6, paddingHorizontal: 10, paddingVertical: 7, borderBottomWidth: 1, borderColor: '#333333', backgroundColor: '#101010' }}>
      <If when={state()}>
        <View style={{ width: wide() ? 220 : 170 }}>
          <Field label={t('currency.searchCurrencies')} value={search()} onChange={search.set} />
        </View>
        <If when={search()}><Command compact icon="X" label={t('currency.clearSearch')} onPress={() => search.set('')} /></If>
        <Action label={(category() ? categoryName(category()!) : allCategories()) + ' ▾'}
          accessibilityLabel={t('currency.filterByCategory')}
          selected={categoriesOpen()} onPress={() => categoriesOpen.set(!categoriesOpen())} />
        <Action label={t('currency.exaltedOrb')} selected={!divine()} onPress={() => preferDivine.set(false)} />
        <Action label={t('currency.divineOrb')} selected={divine()}
          disabled={!hasRate()} onPress={() => preferDivine.set(true)} />
      </If>
      <View style={{ flexGrow: 1 }} />
      <If when={props.realm === 'global'}>
        <Action label={selectedSeasonName() + ' ▾'} accessibilityLabel={t('currency.chooseCurrencySeason')}
          disabled={loading() || !seasons().length} selected={seasonsOpen()} onPress={() => seasonsOpen.set(!seasonsOpen())} />
      </If>
      <Command icon="RefreshCw" compact={width() < 1200} label={t('currency.refreshCurrencyPrices')}
        disabled={loading()} onPress={() => void load(props.realm, true)} />
    </View>
    <If when={props.realm === 'global' && seasonsOpen()}>
      <Scroll style={{ height: 90, backgroundColor: '#161616' }} contentStyle={{ ...row, padding: 8 }}>
        <Action label={automaticSeason()} selected={selectedSeason() === null} disabled={loading()} onPress={() => selectSeason({ mode: 'auto' })} />
        {seasons().map(season => <Action label={t('currency.seasonLabel') + season.name}
          selected={selectedSeason() === season.slug} disabled={loading()} onPress={() => selectSeason({ mode: 'manual', slug: season.slug })} />)}
      </Scroll>
    </If>
    <If when={categoriesOpen() && state()}>
      <Scroll style={{ height: 82, backgroundColor: '#161616' }} contentStyle={{ ...row, padding: 8 }}>
        <Action label={`${allCategories()} (${quotes().length})`} selected={category() === null} onPress={() => selectCategory(null)} />
        {categories().map(([value, count]) => <Action label={`${categoryName(value)} (${count})`}
          selected={category() === value} onPress={() => selectCategory(value)} />)}
      </Scroll>
    </If>
    <View style={{ ...row, minHeight: 29, paddingHorizontal: 11, paddingVertical: 4, gap: 12, borderBottomWidth: 1, borderColor: '#262626', backgroundColor: '#161616' }}>
      <Text style={{ color: '#aea183', fontSize: 11 }}>{provider()}</Text>
      <If when={state()?.snapshot.league}><Text style={{ color: '#8e897c', fontSize: 11 }}>{state()?.snapshot.league}</Text></If>
      <Text style={{ color: error() || state()?.status === 'stale' ? '#d08c81' : '#8b9d81', fontSize: 11, flexGrow: 1 }}>{status()}</Text>
      <If when={state()}><Text style={{ color: '#777269', fontSize: 10 }}>{t('currency.fetched') + ': ' + fetchedAt()}</Text></If>
    </View>
    <If when={state()?.error || state()?.cacheWriteFailed}>
      <View style={{ paddingHorizontal: 11, paddingVertical: 6, backgroundColor: '#281816', borderBottomWidth: 1, borderColor: '#70453f' }}>
        <Caption color="#d08c81" value={state()?.error || t('currency.pricesCouldNotBeSavedToTheCache')} />
      </View>
    </If>
    <If when={!state()}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
        <Icon name="ChartNoAxesCombined" size={32} />
        <Text style={{ color: '#aaa18f', fontSize: 13 }}>{loading() ? t('currency.loadingQuotesProgress') : t('currency.currencyMarketUnavailable')}</Text>
        <If when={!loading()}><Command icon="RefreshCw" label={t('common.retry')} onPress={() => void load(props.realm, true)} /></If>
      </View>
    </If>
    <If when={state()}>
      <View style={{ flex: 1, minHeight: 0, flexDirection: wide() ? 'row' : 'column' }}>
        <View style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: '#0a0a0a' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', height: 34, borderBottomWidth: 1, borderColor: '#333333', backgroundColor: '#161616' }}>
            {sortHeader(t('currency.currency'), 'name')}
            <If when={tableWidth() >= 550}>{sortHeader(t('common.category'), 'category', 100)}</If>
            {sortHeader(t('currency.currentPrice'), 'price', 112)}
            <If when={tableWidth() >= 720}><View style={{ width: 105, paddingHorizontal: 8 }}><Text style={{ color: '#827b6d', fontSize: 11 }}>
              {divine() ? t('currency.inExalted') : t('currency.inDivine')}
            </Text></View></If>
            <If when={tableWidth() >= 650}>{sortHeader(t('common.status'), 'quality', 106)}</If>
            <If when={tableWidth() >= 850}>{sortHeader(t('currency.updated'), 'updated', 74)}</If>
          </View>
          <If when={!rows().length}>
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <Icon name="Search" size={28} />
              <Text style={{ color: '#aaa18f', fontSize: 12 }}>{t('currency.noCurrenciesMatchTheSearchAndCategory')}</Text>
            </View>
          </If>
          <If when={rows().length}>
            <List each={rows()} ref={view => { list = view }} keyExtractor={(quote: Quote) => quote.id} estimatedItemSize={48}
              accessibilityLabel={t('currency.currencyQuotes')} focusable captureKeys={['up', 'down']}
              onKeyDown={moveSelection} onLayout={({ bounds }) => { viewportHeight = bounds.size.height }}
              onScroll={({ offset }: ScrollEvent) => { scrollY = offset.y }} focusVisibleStyle={focusRing} style={{ flex: 1, minHeight: 0 }}>
              {(quote: () => Quote) => <Button accessibilityLabel={quote().name} selected={selectedQuote()?.id === quote().id && detailOpen()}
                onPress={() => { selectedQuoteId.set(quote().id); detailOpen.set(true) }} focusVisibleStyle={focusRing}
                style={{ flexDirection: 'row', alignItems: 'center', height: 48, borderBottomWidth: 1, borderColor: '#292b27' }}
                hoverStyle={{ backgroundColor: '#161616' }} selectedStyle={{ backgroundColor: '#202020', borderLeftWidth: 2, borderColor: '#909090' }}>
                <View tooltip={name(quote())} style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8 }}>
                  <CurrencyArt id={quote().id} name={quote().name} size={32} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: '#d2c7af', fontSize: 12, numberOfLines: 1 }}>{name(quote())}</Text>
                    <If when={name(quote()) !== quote().name}><Text style={{ color: '#777168', fontSize: 10, numberOfLines: 1 }}>{quote().name}</Text></If>
                  </View>
                </View>
                <If when={tableWidth() >= 550}><View style={{ width: 100, paddingHorizontal: 8 }}><Text style={{ color: '#918b80', fontSize: 11, numberOfLines: 1 }}>{categoryName(quote().category)}</Text></View></If>
                <View style={{ width: 112, paddingHorizontal: 8 }}><Text style={{ color: '#ded1ab', fontSize: 11, numberOfLines: 1 }}>{price(quote(), divine())}</Text></View>
                <If when={tableWidth() >= 720}><View style={{ width: 105, paddingHorizontal: 8 }}><Text style={{ color: '#858076', fontSize: 10, numberOfLines: 1 }}>{price(quote(), !divine())}</Text></View></If>
                <If when={tableWidth() >= 650}><View style={{ width: 106, paddingHorizontal: 8 }}><Text style={{ color: quote().anomalous ? '#d47a70' : validExaltedPrice(quote()) === null ? '#777168' : '#79937a', fontSize: 10, numberOfLines: 1 }}>{quality(quote())}</Text></View></If>
                <If when={tableWidth() >= 850}><View style={{ width: 74, paddingHorizontal: 8 }}><Text style={{ color: '#777168', fontSize: 10 }}>{updatedTime(quote())}</Text></View></If>
              </Button>}
            </List>
          </If>
        </View>
        <If when={detailOpen() && selectedQuote()}>
          <View style={wide() ? { width: 310, minHeight: 0, borderLeftWidth: 1, borderColor: '#333333', backgroundColor: '#101010' }
            : { height: 238, borderTopWidth: 1, borderColor: '#333333', backgroundColor: '#101010' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, padding: 10, borderBottomWidth: 1, borderColor: '#262626', backgroundColor: '#161616' }}>
              <CurrencyArt id={selectedQuote()!.id} name={selectedQuote()!.name} size={32} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: '#d4c8ae', fontSize: 14, numberOfLines: 1 }}>{name(selectedQuote()!)}</Text>
                <Text style={{ color: '#858074', fontSize: 11, numberOfLines: 1 }}>{categoryName(selectedQuote()!.category)}</Text>
              </View>
              <Command compact icon="X" label={t('currency.closeQuoteDetails')} onPress={() => detailOpen.set(false)} />
            </View>
            <Scroll style={{ flex: 1, minHeight: 0 }}>
              <View style={{ padding: 12, gap: 5, borderBottomWidth: 1, borderColor: '#302e29' }}>
                <Text style={{ color: '#e2d3a9', fontSize: 21 }}>{price(selectedQuote()!, divine())}</Text>
                <Text style={{ color: '#8a8478', fontSize: 11 }}>{t('currency.convertedLabel') + price(selectedQuote()!, !divine())}</Text>
                <Text style={{ color: selectedQuote()!.anomalous ? '#d47a70' : '#79937a', fontSize: 11 }}>{quality(selectedQuote()!)}</Text>
              </View>
              <View style={{ padding: 12, gap: 7 }}>
                <Text style={{ color: '#bbaa87', fontSize: 12 }}>{t('currency.quoteDetails')}</Text>
                {detailLines(selectedQuote()).map(line => <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 24 }}>
                  <Text style={{ flex: 1, color: '#8a8377', fontSize: 11 }}>{line.label}</Text>
                  <Text style={{ flex: 1, color: line.color ?? '#c0b7a4', fontSize: 11, textAlign: 'right' }}>{line.value}</Text>
                </View>)}
              </View>
            </Scroll>
          </View>
        </If>
      </View>
    </If>
  </View>
}
