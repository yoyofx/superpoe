import { cleanup, effect, host, List, Scroll, signal, Text, View } from 'nsh'
import { parseEquipmentXml } from '@/engine/equipment'
import { ItemTranslationCatalog, itemTranslationFiles } from '@/engine/itemTranslationCatalog'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { MarketRealm } from '@/types/market'
import { EquipmentArt } from './EquipmentGrid'
import { EquipmentChanges } from './EquipmentDetails'
import { candidateSummary, type Comparison } from './candidateComparison'
import { listingSeller, listingTime, type PriceListingDetail } from './agentTrade'
import { Action, Caption, Field, row } from './controls'
import { FindBetterQueryPreview, type FindBetterQuery } from './FindBetterQueryPreview'
import { WEIGHT_STATS, conversionRates, defaultOptions, fetchPageCount, queryOptions, rankPage, searchBody, selectedLeague, type CurrencySnapshot, type OptionsDraft, type QueryOptions, type SortMode } from './FindBetterOptions'
import type { CurrencyResponse } from './CurrencyPage'
import { FindBetterOptionsEditor } from './FindBetterOptionsEditor'
import { PriceListingDetails } from './PriceListingDetails'
import type { Translate } from '@/i18n/desktop'
import { Command } from './WorkbenchShell'
import { previewPlatform } from './platform'
import { slotLabel } from './PaperDoll'
import { marketListing, marketPrice, marketText } from './marketTranslation'

export interface FindBetterDraft {
  session: ActiveBuildSession
  revision: number
  buildName: string
  slotName: string
  itemId: string
  prepared?: { realm: MarketRealm; body: FindBetterQuery }
}

interface SearchScope { id: string; realm: MarketRealm; league: string; revision: number }
interface SearchRun { scope: SearchScope; draft: FindBetterDraft; xml: string; options: QueryOptions; fetchPages: number }
interface Candidate { id: string; name: string; amount: number; currency: string; hideoutAvailable?: boolean; snapshot?: { name?: string; baseType?: string }; detail?: PriceListingDetail }
interface CandidateSelection { searchId: string; listingId: string }
export interface FindBetterResult extends SearchScope { total: number; page: number; pageCount: number; candidates: Candidate[] }

export function FindBetterPanel(props: {
  t: Translate; draft: FindBetterDraft; session: ActiveBuildSession | null; revision: number; realm: MarketRealm;
  locked: boolean; result: FindBetterResult | null; onSearch: (request: SearchScope & { body: unknown; fetchPages: number }) => void;
  onNext: (request: { id: string; page: number }) => void; onClear: (realm: MarketRealm) => void;
  leagues: string[]; onLoadLeagues: () => void;
  onVisit: (request: CandidateSelection) => void; onFavorite: (request: CandidateSelection) => void;
  onOpenMarket: (request: CandidateSelection) => void;
}) {
  const { t } = props
  const language = t.language
  const league = signal('')
  const leagueEdited = signal(false)
  const currentLeague = () => selectedLeague(league(), props.leagues, leagueEdited())
  const run = signal<SearchRun | null>(null)
  const pages = signal<FindBetterResult[]>([])
  const page = signal(1)
  const selectedId = signal<string | null>(null)
  const comparisons = signal<Record<string, Comparison>>({})
  const weighting = signal(false)
  const pendingPage = signal<number | null>(null)
  const fetchFailed = signal(false)
  const rates = signal<Record<string, number> | null>(null)
  const error = signal('')
  const options = signal<OptionsDraft>(defaultOptions())
  const sort = signal<SortMode>('stat-value')
  const current = () => props.session === props.draft.session && props.revision === props.draft.revision
    && (!props.draft.prepared || props.realm === props.draft.prepared.realm)
  const result = () => {
    const active = run()
    return active && isCurrentRun(active) ? pages()[0] : undefined
  }
  const selected = () => selectedId() ? ranked().candidates.find(candidate => candidate.id === selectedId()) : undefined
  const selectedComparison = () => {
    const id = selectedId()
    const comparison = id ? comparisons()[id] : undefined
    return comparison?.state === 'ready' ? comparison : undefined
  }
  let nativeRealm: MarketRealm | null = null
  let comparisonsQueue = Promise.resolve()
  let pageTimeout: ReturnType<typeof setTimeout> | undefined
  let rateTimeout: ReturnType<typeof setTimeout> | undefined
  let observedBusy = false

  function isCurrentRun(active: SearchRun) {
    return active === run() && props.draft === active.draft && current()
      && props.realm === active.scope.realm && currentLeague() === active.scope.league
  }

  function resetRun() {
    if (nativeRealm !== null) props.onClear(nativeRealm)
    nativeRealm = null
    run.set(null)
    pages.set([])
    showPage(1)
    comparisons.set({})
    clearTimeout(pageTimeout)
    clearTimeout(rateTimeout)
    pendingPage.set(null)
    fetchFailed.set(false)
    rates.set(null)
    observedBusy = false
    error.set('')
    weighting.set(false)
    comparisonsQueue = Promise.resolve()
  }

  effect(() => {
    props.realm; props.draft; props.session; props.revision
    options.set(defaultOptions(props.draft.prepared?.body.query.filters.trade_filters?.filters.price))
    sort.set('stat-value')
    league.set('')
    leagueEdited.set(false)
    resetRun()
  })
  cleanup(resetRun)

  let requestedFor: { realm: MarketRealm; draft: FindBetterDraft } | undefined
  effect(() => {
    if (previewPlatform !== 'win32' || props.locked || !current() || leagueEdited() || props.leagues.length) return
    if (requestedFor?.realm === props.realm && requestedFor.draft === props.draft) return
    requestedFor = { realm: props.realm, draft: props.draft }
    props.onLoadLeagues()
  })

  effect(() => {
    const response = props.result
    const active = run()
    const loaded = pages()
    if (!response || !active || !isCurrentRun(active) || response.id !== active.scope.id
      || response.realm !== active.scope.realm || response.league !== active.scope.league
      || response.revision !== active.scope.revision || response.page !== loaded.length + 1) return
    pages.set([...loaded, response])
    if (pendingPage() === response.page) { clearTimeout(pageTimeout); pendingPage.set(null); observedBusy = false }
    fetchFailed.set(false)
    comparisonsQueue = comparisonsQueue.then(() => compareCandidates(active, response))
  })

  function showPage(number: number) {
    selectedId.set(null)
    page.set(number)
  }

  // A page is requested only once until the native response arrives or a timeout/failure is observed.
  effect(() => {
    const active = run()
    const loaded = pages()
    const pending = pendingPage()
    const locked = props.locked
    if (!active || !isCurrentRun(active) || !loaded.length) return
    if (pending !== null) {
      if (locked) observedBusy = true
      else if (observedBusy) {
        observedBusy = false
        clearTimeout(pageTimeout)
        pageTimeout = setTimeout(() => failPage(active, pending), 1000)
      }
      return
    }
    const maximum = Math.min(active.fetchPages, loaded[0].pageCount)
    if (locked || fetchFailed() || loaded.length >= maximum) return
    const next = loaded.length + 1
    pendingPage.set(next)
    observedBusy = false
    clearTimeout(pageTimeout)
    pageTimeout = setTimeout(() => failPage(active, next), 30_000)
    props.onNext({ id: active.scope.id, page: next })
  })

  function failPage(active: SearchRun, number: number) {
    if (!isCurrentRun(active) || pendingPage() !== number) return
    fetchFailed.set(true)
    pendingPage.set(null)
  }

  function nextPage() {
    if (!props.locked && page() < displayPageCount()) showPage(page() + 1)
  }

  function showDetails(listingId: string) {
    if (!props.locked && visibleCandidates().some(candidate => candidate.id === listingId)) {
      selectedId.set(listingId)
    }
  }

  function useCandidate(listingId: string, action: 'onVisit' | 'onFavorite' | 'onOpenMarket') {
    const response = result()
    const candidate = visibleCandidates().find(item => item.id === listingId)
    if (props.locked || !response || !candidate || (action === 'onVisit' && !candidate.hideoutAvailable)) return
    props[action]({ searchId: response.id, listingId })
  }

  async function compareCandidates(active: SearchRun, response: FindBetterResult) {
    for (const candidate of response.candidates) {
      if (!isCurrentRun(active)) return
      let comparison: Comparison = { state: 'unrepresentable' }
      if (candidate.snapshot) {
        try {
          comparison = await host.call('build.compareMarketCandidate', {
            xml: active.xml, slotName: active.draft.slotName, itemId: active.draft.itemId,
            id: candidate.id, league: response.league, snapshot: candidate.snapshot, options: active.options,
          }, { timeout: 0 }) as Comparison
        } catch {
          comparison = { state: 'failed' }
        }
      }
      if (!isCurrentRun(active)) return
      comparisons.update(items => ({ ...items, [candidate.id]: comparison }))
    }
  }

  async function search() {
    const draft = props.draft
    const draftOptions = options()
    const requestOptions = queryOptions(draftOptions)
    const fetchPages = fetchPageCount(draftOptions.fetchPages)
    const scope = { id: crypto.randomUUID(), realm: props.realm, league: currentLeague(), revision: draft.revision }
    if (props.locked || weighting() || !current() || !scope.league || !requestOptions || !fetchPages) return
    const snapshot = draft.session.object.snapshot()
    if (snapshot.revision !== scope.revision) return
    const active = { scope, draft, xml: snapshot.xml, options: requestOptions, fetchPages }
    resetRun()
    run.set(active)
    weighting.set(true)
    try {
      const generated = await host.call('build.generateTradeQuery', { xml: snapshot.xml, slotName: draft.slotName, options: requestOptions }, { timeout: 0 })
      let names: ReadonlyMap<string, string> = new Map()
      if (draftOptions.useBaseType && scope.realm === 'cn') {
        const files = itemTranslationFiles.slice(0, 9)
        const contents = await Promise.all(files.map(file => host.call<string | null>('build.plannerAsset', { path: `/data/Translate/zh-rCN/${file}` }).catch(() => null)))
        const dictionary = new Map(files.map((file, index) => [file, contents[index] ?? undefined]))
        names = new ItemTranslationCatalog(file => dictionary.get(file), undefined, { locale: 'zh-CN' }).getItemNames()
      }
      if (!isCurrentRun(active)) return
      const equipment = parseEquipmentXml(snapshot.xml)
      const set = equipment?.itemSets.find(entry => entry.id === equipment.activeItemSetId)
      const slot = set?.slots.find(entry => entry.active && entry.itemId === draft.itemId
        && (entry.name === draft.slotName || entry.name.replace(/\s+Swap$/, '') === draft.slotName.replace(/\s+Swap$/, '')))
      const item = slot ? equipment?.itemsById[draft.itemId] : undefined
      const body = searchBody(generated, draftOptions.listedStatus, draftOptions.useBaseType, item, scope.realm, names)
      if (!body) {
        error.set(t('findBetter.theEquippedBaseTypeCannotBeIdentifiedForThis'))
        return
      }
      if (isCurrentRun(active) && !props.locked) {
        void loadRates(active)
        nativeRealm = scope.realm
        props.onSearch({ ...scope, body, fetchPages })
      }
    } catch (failure) {
      if (isCurrentRun(active)) error.set(String(failure))
    } finally {
      if (run() === active) weighting.set(false)
    }
  }

  async function loadRates(active: SearchRun) {
    try {
      const result = await host.call<CurrencyResponse>('currencyMarket.read', { realm: active.scope.realm, force: false }, { timeout: 0 })
      if (!isCurrentRun(active)) return
      const converted = conversionRates(result.snapshot as CurrencySnapshot | null, result.status, active.scope.realm, active.scope.league)
      rates.set(converted)
      if (converted && result.snapshot) {
        const remaining = Math.max(0, result.snapshot.fetchedAtMs + 600_000 - Date.now())
        rateTimeout = setTimeout(() => { if (isCurrentRun(active)) rates.set(null) }, remaining)
      }
    } catch {
      if (isCurrentRun(active)) rates.set(null)
    }
  }

  const ranked = () => {
    const scores: Record<string, number> = {}
    for (const [id, comparison] of Object.entries(comparisons())) {
      if (comparison.state === 'ready') scores[id] = comparison.score
    }
    return rankPage(result() ? pages().flatMap(entry => entry.candidates) : [], sort(), scores, rates())
  }

  const displayPageCount = () => Math.max(1, Math.ceil(ranked().candidates.length / 10))
  const visibleCandidates = () => ranked().candidates.slice((page() - 1) * 10, page() * 10)
  const candidateRows = () => visibleCandidates().map((candidate, index) => {
    const comparison = comparisons()[candidate.id]
    const summary = comparison?.state === 'ready' ? candidateSummary(comparison, language()) : undefined
    const text = marketListing(t, candidate)
    const status = summary ? '' : comparison?.state === 'unrepresentable'
      ? t('findBetter.noCompletePoBItemForComparison')
      : comparison?.state === 'failed'
        ? t('findBetter.pob2CouldNotCompareThisCandidateInTheSelectedSlot')
        : t('findBetter.comparingWithPoB2Progress')
    return { ...candidate, text, position: (page() - 1) * 10 + index + 1, summary, status }
  })
  type CandidateRow = ReturnType<typeof candidateRows>[number]
  const metricLabel = (key: string) => {
    const stat = WEIGHT_STATS.find(entry => entry.stat === key)
    return stat ? t(stat.labelKey) : key
  }

  return <View style={{ gap: 9 }}>
    <View style={{ gap: 5, padding: 9, borderWidth: 1, borderColor: '#333333', backgroundColor: '#1a1b15' }}>
      <Text style={{ color: '#ead5a9', fontSize: 16 }}>{t('findBetter.findBetterCandidates')}</Text>
      <Caption value={props.draft.buildName + ' · ' + slotLabel(props.draft.slotName, t) + ' · '
        + t('findBetter.buildRevisionLabel') + props.draft.revision} />
    </View>
    <If when={props.draft.prepared && current()}>
      <Caption value={t('findBetter.originalDraftSearchRegeneratesItWithThe')} />
      <FindBetterQueryPreview t={t} realm={props.draft.prepared!.realm} body={props.draft.prepared!.body} />
    </If>
    <If when={!current()}><Caption value={t('findBetter.theBuildChangedOpenFindBetterFromTheEquipped')} /></If>
    <FindBetterOptionsEditor t={t} draft={options()} disabled={props.locked || weighting() || !current()}
      onChange={value => { resetRun(); options.set(value) }} />
    <If when={!queryOptions(options())}><Caption color="#ffac98" value={t('findBetter.checkWeightsPages110PriceCurrencyRequired')} /></If>
    <View style={{ ...row, padding: 9, borderWidth: 1, borderColor: '#333333', backgroundColor: '#161616' }}>
      <Field label={t('findBetter.candidateLeagueId')} value={leagueEdited() ? league() : currentLeague()}
        disabled={props.locked || weighting() || !current()} onChange={value => { resetRun(); league.set(value); leagueEdited.set(true) }} />
      <If when={previewPlatform === 'win32'}><Action label={t('common.selectLeague')}
        disabled={props.locked || weighting() || !current()} onPress={() => { resetRun(); props.onLoadLeagues() }} /></If>
      <Command icon="Search" primary label={t('findBetter.searchWeightedCandidates')}
        disabled={props.locked || weighting() || !current() || !currentLeague() || !queryOptions(options())} onPress={() => void search()} />
    </View>
    <If when={props.leagues.length > 0}><View style={row}>{props.leagues.map(id => <Action label={id}
      selected={currentLeague() === id} disabled={props.locked || weighting() || !current()}
      onPress={() => { resetRun(); league.set(id); leagueEdited.set(true) }} />)}</View></If>
    <If when={weighting()}><Caption value={t('common.calculatingPoB2SearchWeightsProgress')} /></If>
    <If when={!!error()}><Caption value={error()} /></If>
    <If when={!!result()}>
      <Text style={{ color: '#e3cca0', fontSize: 14 }}>{t('findBetter.verifiedCandidatesLabel')
        + ranked().candidates.length + ' / ' + result()?.total}</Text>
      <Caption value={t('findBetter.fetchedPagesTargetLabel')
        + pages().length + ' / ' + Math.min(run()?.fetchPages ?? 1, result()?.pageCount ?? 1)
        + t('findBetter.rankingsIncludeFetchedCandidatesOnlySuffix')} />
      <If when={!!pendingPage()}><Caption value={t('findBetter.fetchingAnotherCandidatePageProgress')} /></If>
      <If when={fetchFailed()}><View style={row}><Caption color="#ffac98" value={t('findBetter.pageFetchFailedOrTimedOutRankingIsPartial')} />
        <Action label={t('findBetter.retryPage')} disabled={props.locked} onPress={() => fetchFailed.set(false)} /></View></If>
      <If when={ranked().candidates.some(candidate => !comparisons()[candidate.id])}><Caption value={t('findBetter.pobComparisonIsRunningRankingMayChange')} /></If>
      <Caption value={t('findBetter.sortFetchedCandidates')} />
      <View style={row}>
        {([
          ['stat-value', t('findBetter.statValue')],
          ['stat-value-price', t('findBetter.statValuePrice')],
          ['price', t('findBetter.lowestPrice')],
          ['weight', t('findBetter.tradeWeight')],
        ] as [SortMode, string][]).map(([value, label]) => <Action label={label} selected={sort() === value} onPress={() => { sort.set(value); showPage(1) }} />)}
      </View>
      <If when={(sort() === 'price' || sort() === 'stat-value-price') && !ranked().missingConversion
        && new Set(ranked().candidates.map(candidate => candidate.currency)).size > 1}>
        <Caption value={t('findBetter.crossCurrencyOrderingUsesApproximateMarketRates')} />
      </If>
      <If when={ranked().missingConversion}><Caption color="#ffac98" value={t('findBetter.aPriceOrMatchingFreshCurrencyRateIs')} /></If>
      <If when={displayPageCount() > 1}>
        <View style={row}>
          <Action label={t('findBetter.previousCandidatePage')}
            disabled={props.locked || page() <= 1} onPress={() => showPage(page() - 1)} />
          <Caption value={t('findBetter.candidatePagePrefix') + page() + ' / ' + displayPageCount()} />
          <Action label={t('findBetter.nextCandidatePage')}
            disabled={props.locked || page() >= displayPageCount()} onPress={nextPage} />
        </View>
      </If>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'flex-start' }}>
        <View style={{ minWidth: 220, flexGrow: 1, flexBasis: '45%' }}>
          <List each={candidateRows()} keyExtractor={(item: CandidateRow) => item.id} estimatedItemSize={180} style={{ height: 390 }}>
            {(item: () => CandidateRow) => <View style={{ gap: 6, padding: 9, borderBottomWidth: 1, borderColor: '#333333', backgroundColor: selectedId() === item().id ? '#292929' : '#161616' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <EquipmentArt name={item().snapshot?.name || item().detail?.name || item().name}
                  baseType={item().snapshot?.baseType || item().detail?.baseType || ''} size={46} />
                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                  <Caption color="#e5d0a4" value={'#' + item().position + ' · ' + item().text} />
                  <Text style={{ color: '#c8bb9f', fontSize: 11 }}>{listingSeller(t, item().detail) + ' · ' + listingTime(t, item().detail?.indexedAt)}</Text>
                </View>
              </View>
              <If when={!!item().summary}>
                <Caption color="#dbbf80" value={t('findBetter.scorePrefix') + item().summary!.score
                  + t('findBetter.weaponDpsSuffix') + item().summary!.weapon} />
                <Caption value={(item().summary!.combined ? t('findBetter.combinedDpsPrefix')
                  : t('findBetter.finalDpsPrefix')) + item().summary!.damage
                  + t('findBetter.finalEhpSuffix') + item().summary!.ehp} />
              </If>
              <If when={!item().summary}><Caption color="#aead9d" value={item().status} /></If>
              <View style={row}>
                <If when={!!item().detail || !!item().summary}>
                  <Action label={t('findBetter.viewEquipmentDetails')}
                    accessibilityLabel={t('findBetter.viewEquipmentDetailsLabel') + item().text}
                    selected={selectedId() === item().id} disabled={props.locked} onPress={() => showDetails(item().id)} />
                </If>
                <Action label={t('findBetter.saveToEquipmentLibrary')}
                  accessibilityLabel={t('findBetter.saveToEquipmentLibraryLabel') + item().text}
                  disabled={props.locked} onPress={() => useCandidate(item().id, 'onFavorite')} />
                <Action label={t('common.openInMarket')}
                  accessibilityLabel={t('findBetter.openInMarketLabel') + item().text}
                  disabled={props.locked} onPress={() => useCandidate(item().id, 'onOpenMarket')} />
                <Action label={t('common.visitHideout')}
                  accessibilityLabel={t('common.visitHideoutLabel') + item().text}
                  disabled={props.locked || !item().hideoutAvailable} onPress={() => useCandidate(item().id, 'onVisit')} />
              </View>
            </View>}
          </List>
        </View>
        <If when={!!selected()}><View style={{ minWidth: 220, flexGrow: 1, flexBasis: '45%', gap: 8 }}>
          <If when={!!selected()?.detail}>
            <PriceListingDetails t={t} language={language()} detail={selected()!.detail!} base={selected()!.detail!.baseType ?? ''}
              quote={marketPrice(t, selected()!)} onClose={() => selectedId.set(null)} />
          </If>
          <If when={!selected()?.detail}>
            <View style={row}><Caption value={marketText(t, selected()!.name)} />
              <Action label={t('findBetter.clearSelection')} onPress={() => selectedId.set(null)} /></View>
          </If>
          <If when={!!selectedComparison()}>
            <Caption color="#d7c18d" value={t('common.equipmentDifference')} />
            <Scroll style={{ height: 174, backgroundColor: '#101010' }} contentStyle={{ padding: 9, gap: 6 }}>
              <EquipmentChanges stats={selectedComparison()!.changedStats} t={t} />
              <Caption color="#d7c18d" value={t('findBetter.weightedStats')} />
              {selectedComparison()!.metrics.map(metric => <Text style={{ color: '#c8bb9f', fontSize: 12 }}>
                {metricLabel(metric.key) + ': '
                  + metric.before.toFixed(2) + ' → ' + metric.after.toFixed(2) + ' (' + (metric.delta > 0 ? '+' : '') + metric.delta.toFixed(2) + ')'}
              </Text>)}
            </Scroll>
          </If>
        </View></If>
      </View>
    </If>
  </View>
}
