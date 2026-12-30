import { currentWindow, Window } from 'nsh/desktop'
import { Button } from 'nsh/base'
import { interfaceScale } from './interfaceScale'
import type { QueueCommand } from './MarketOpportunityWindow'
import type { AffixTierLabels } from '@/engine/marketAffixTierDisplay'
import { MARKET_AFFIX_TIER_PALETTE } from '@/engine/marketAffixTierPalette'
import { listingSeller, listingTime, matchesPriceDraft, priceResultForAgent, type VerifiedPriceResult } from './agentTrade'
import { marketItem, marketModifier, marketPrice, marketQuote } from './marketTranslation'
import { cleanup, computed, effect, host, List, nativeComponent, Scroll, signal, Text, View, type NativeComponentRef } from 'nsh'
import type { MarketRealm } from '@/types/market'
import type { MarketFilterTab } from '@/types/marketFilter'
import type { Language } from '@/i18n/translationLoader'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { reviewPriceAffixes, type PriceAffixDraft, type PriceAffixReview, type PriceAffixSelection } from './priceAffixes'
import { PriceAffixEditor } from './PriceAffixEditor'
import { showPriceSetup, widePriceLayout } from './PriceCheckLayout'
import { PriceListingDetails } from './PriceListingDetails'
import { FindBetterPanel, type FindBetterDraft, type FindBetterResult } from './FindBetterPanel'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { PriceItemStateFilters, type PriceItemStates } from './PriceItemStateFilters'
import { emptyPriceItemDraft, PriceItemFilterEditor, readPriceItemFilters, type PriceItemDraft } from './PriceItemFilterEditor'
import { emptyPriceTradeFilterDraft, PriceTradeFilterEditor, readPriceTradeFilters, type PriceTradeFilterDraft } from './PriceTradeFilterEditor'
import type { LiveAlerts } from './MarketAlertSound'
import { liveActive, MarketLivePanel, type LiveState } from './MarketLivePanel'
import { MarketOpportunityHistory } from './MarketOpportunityHistory'
import { MarketFavoriteLibrary, type MarketFavorites, type MarketFavoriteSourceTarget } from './MarketFavoriteLibrary'
import type { EquipmentSimilarDraft } from './EquipmentSimilarSearch'
import { AgentPriceDraftIdentity, type AgentPriceDraft } from './AgentSlotTradeDraft'
import { MarketFilterPanel, type FilterReply } from './MarketFilterPanel'
import { marketModifierDescription } from './marketModifierDescription'
import { canProbeInitialFilter, canSendOfficialFilter, isMarketShortcut, shortcutLoadCommand, type MarketPanel, type MarketShortcutTab } from './MarketShortcutModel'
import { MarketSavedSearches, savedSearchLabel, type SavedSearchSummary, type SavedSearchLibrary } from './MarketSavedSearches'
import { Command } from './WorkbenchShell'

declare const __SUPERPOE_NSH_WINDOWS__: boolean

type StatusCode = 'filter-monitor-created' | 'filter-monitor-failed' | 'filter-updating' | 'filter-ready' | 'filter-unavailable' | 'filter-submitted' | 'filter-rejected'
  | 'ready' | 'unavailable' | 'popup-active' | 'popup-failed' | 'navigation-failed' | 'external-failed' | 'clearing' | 'cleared' | 'clear-failed'
  | 'cache-clearing' | 'cache-cleared' | 'cache-clear-failed' | 'browser-failed' | 'recovering' | 'resetting' | 'reset-complete' | 'reset-failed'
  | 'no-captured-search' | 'search-saved' | 'save-search-failed' | 'no-saved-search' | 'restore-page'
  | 'saved-search-list-failed'
  | 'restoring-search' | 'restore-search-failed' | 'restore-fetch-failed' | 'restored' | 'restored-empty'
  | 'search-conditions-unavailable' | 'search-code-only' | 'search-code-opened' | 'search-code-saved' | 'search-code-refreshed' | 'refresh-search-code-failed'
  | 'search-replaced' | 'search-replaced-code-only' | 'replace-search-failed'
  | 'visiting-hideout' | 'hideout-sent' | 'hideout-unavailable' | 'hideout-game-offline' | 'hideout-auth-required'
  | 'hideout-rate-limited' | 'hideout-verify-failed' | 'hideout-unconfirmed' | 'hideout-selection-unavailable' | 'hideout-wrong-client'
  | 'price-hideout-stale' | 'find-better-hideout-stale'
  | 'favorite-page' | 'reading-listings' | 'listing-options' | 'listing-focused' | 'favorite-no-listings' | 'favorite-fetching'
  | 'favorite-normalizing' | 'favorite-normalized' | 'favorite-saved' | 'favorite-fetch-failed' | 'favorite-write-failed' | 'favorite-read-failed'
  | 'favorite-source-unavailable' | 'favorite-source-opened'
  | 'price-favorite-stale' | 'find-better-favorite-stale'
  | 'price-market-stale' | 'price-market-open-failed' | 'price-market-opened'
  | 'find-better-market-stale' | 'find-better-market-opened'
  | 'price-wrong-realm' | 'price-invalid-item' | 'price-invalid-trade-filters' | 'price-unsupported-item' | 'price-invalid-league' | 'price-page'
  | 'price-unique-unverified' | 'price-page-stale'
  | 'price-parsing' | 'price-searching' | 'price-leagues-failed' | 'price-items-failed' | 'price-search-failed' | 'price-fetch-failed' | 'price-empty' | 'price-ready'
  | 'price-affixes-ready' | 'price-affixes-invalid' | 'price-affixes-unavailable'
  | 'favorite-price-ready' | 'favorite-price-unavailable'
  | 'find-better-searching' | 'find-better-invalid-league' | 'find-better-failed' | 'find-better-ready'
  | 'find-better-fetching-page' | 'find-better-page-failed'
interface BrowserStatus { realm: MarketRealm; state: StatusCode; ready: boolean; busy: boolean }
interface ListingOption {
  position: number; listingId: string
  preview?: { name: string; baseType: string; price: string; mods: string[] }
}
type PriceListing = VerifiedPriceResult['listings'][number] & { position: number }
interface FavoritePriceDraft { realm: MarketRealm; league: string; text: string }
interface NavigationState { realm: MarketRealm; back: boolean; forward: boolean; loading: boolean; external: boolean; stalled?: boolean; failure?: 'load' | 'renderer' | 'unresponsive' | 'browser' | null }
interface BrowserEvents {
  priceLeagues: { realm: MarketRealm; ids: string[] }
  navigation: NavigationState
  status: BrowserStatus
  listingOptions: { realm: MarketRealm; options: ListingOption[] }
  favorites: MarketFavorites
  filterView: { realm: MarketRealm; id: number; snapshot: FilterReply['snapshot'] }
  savedSearches: SavedSearchLibrary
  priceResult: VerifiedPriceResult
  priceAffixDraft: PriceAffixDraft | (Pick<PriceAffixDraft, 'realm' | 'league' | 'id'> & { previousId: number })
  favoritePriceDraft: FavoritePriceDraft
  findBetterResult: FindBetterResult
  liveState: LiveState
}
const events = ['priceLeagues', 'status', 'navigation', 'filterView', 'listingOptions', 'favorites', 'savedSearches', 'priceResult', 'priceAffixDraft', 'favoritePriceDraft', 'findBetterResult', 'liveState'] as const
interface BrowserProps {
  tradeActive: boolean; shown: boolean
  affixLabels: AffixTierLabels & { language: Language; idle: string; pending: string; saved: string; failed: string }
}
const China = nativeComponent<BrowserProps, BrowserEvents>('superpoe.market-cn', { props: ['shown', 'tradeActive', 'affixLabels'], events: [...events] })
const Global = nativeComponent<BrowserProps, BrowserEvents>('superpoe.market-global', { props: ['shown', 'tradeActive', 'affixLabels'], events: [...events] })

function AffixLegend(props: { t: Translate }) {
  const palette = MARKET_AFFIX_TIER_PALETTE
  return <View style={{ gap: 6, padding: 8, borderRadius: 3, borderWidth: 1, borderColor: '#333333', backgroundColor: '#161616' }}>
    <View style={row}>
      {palette.map(({ color }, tier) => <View style={{ borderWidth: 1, borderColor: color, borderRadius: 4, paddingHorizontal: 7, paddingVertical: 3 }}>
        <Caption color={color} value={'T' + tier + (tier === palette.length - 1 ? '+' : '')} />
      </View>)}
    </View>
    <View style={row}>
      <Caption color={palette[4].color} value={props.t('common.prefix') + ' T4 T5'} />
      <Caption color={palette[4].color} value="[57—66]" />
      <Caption color={palette[5].color} value="[159—178]" />
      <Caption value={props.t('marketplace.rollRangesFollowTheOrderOfTheTiersInTheBadge')} />
    </View>
  </View>
}

function statusLabel(state: StatusCode | undefined, t: Translate, namedUnique = false): string {
  switch (state) {
    case 'filter-monitor-created': return t('marketplace.monitoringTargetCreatedCheckItsConnectionBelow')
    case 'filter-monitor-failed': return t('marketplace.couldNotSaveTheMonitoringTarget')
    case 'filter-ready': return t('marketplace.officialFiltersSynced')
    case 'filter-updating': return t('marketplace.updatingOfficialFiltersProgress')
    case 'filter-submitted': return t('marketplace.searchSubmittedOnTheMarketplace')
    case 'filter-unavailable': return t('marketplace.openTheOfficialSearchFormAndRefreshFilters')
    case 'filter-rejected': return t('marketplace.theFormCouldNotConfirmThisActionRefresh')
    case 'ready': return t('marketplace.marketplaceBrowserReadySignInOnTheOfficialWebsite')
    case 'unavailable': return t('marketplace.theMarketplaceBrowserCouldNotStart')
    case 'browser-failed': return t('marketplace.marketplaceBrowserStoppedRecreateItToTryAgain')
    case 'recovering': return t('marketplace.startingThisRealmBrowserProgress')
    case 'resetting': return t('marketplace.resettingThisRealmSiteDataProgress')
    case 'reset-complete': return t('marketplace.siteDataResetReturningToTheMarketplace')
    case 'reset-failed': return t('marketplace.couldNotConfirmTheResetPleaseRetry')
    case 'popup-active': return t('marketplace.closeTheExistingLoginPopupFirst')
    case 'popup-failed': return t('marketplace.theLoginPopupCouldNotStart')
    case 'external-failed': return t('marketplace.couldNotOpenThisMarketplacePageInTheBrowser')
    case 'navigation-failed': return t('marketplace.couldNotNavigateTheOfficialPage')
    case 'cache-clearing': return t('marketplace.clearingThisRealmDiskCacheProgress')
    case 'cache-cleared': return t('marketplace.diskCacheClearedThePageIsReloading')
    case 'cache-clear-failed': return t('marketplace.couldNotClearTheDiskCacheOrReloadPleaseRetry')
    case 'clearing': return t('marketplace.clearingThisRealmProgress')
    case 'cleared': return t('marketplace.clearedThisRealmSession')
    case 'clear-failed': return t('marketplace.couldNotClearThisRealmRetryToConfirmThe')
    case 'search-conditions-unavailable':
    case 'no-captured-search': return t('marketplace.runASearchOnTheMarketplaceFirstThenSaveIts')
    case 'search-saved': return t('marketplace.savedSearchForThisRealm')
    case 'search-code-opened': return t('marketplace.openingTheSavedResultsRunTheSearchAgainTo')
    case 'search-code-only': return t('marketplace.onlyTheCodeWasSavedRunTheSearchAgainOnThe')
    case 'search-code-saved': return t('marketplace.savedTheMarketplaceResultCode')
    case 'search-code-refreshed': return t('marketplace.savedSearchCodeRefreshed')
    case 'search-replaced': return t('marketplace.savedSearchConditionsUpdated')
    case 'search-replaced-code-only': return t('marketplace.savedSearchUpdatedWithTheResultCodeOnly')
    case 'replace-search-failed': return t('marketplace.couldNotUpdateTheSavedSearchCheckForA')
    case 'refresh-search-code-failed': return t('marketplace.couldNotUpdateTheSavedSearchCodeCheckThe')
    case 'save-search-failed': return t('marketplace.couldNotSaveTheMarketplaceSearch')
    case 'no-saved-search': return t('marketplace.noUsableSavedSearchForThisRealm')
    case 'saved-search-list-failed': return t('marketplace.couldNotReadThisRealmSavedSearches')
    case 'restore-page': return t('marketplace.openThisRealmMarketplaceToRestoreItsSearch')
    case 'restoring-search': return t('marketplace.restoringThisRealmSearchProgress')
    case 'restore-search-failed': return t('marketplace.searchRequestFailedCheckTheOfficialPageAndSignIn')
    case 'restore-fetch-failed': return t('marketplace.searchSucceededButFetchDidNotVerifyAListing')
    case 'visiting-hideout': return t('marketplace.recheckingThisListingProgress')
    case 'hideout-sent': return t('marketplace.hideoutRequestSent')
    case 'hideout-unavailable': return t('marketplace.theListingCouldNotBeVerifiedItMayNoLongerBe')
    case 'hideout-game-offline': return t('marketplace.openTheGameAndEnterAHideoutThenTryAgain')
    case 'hideout-auth-required': return t('marketplace.signInToThisMarketplaceAndTryAgain')
    case 'hideout-rate-limited': return t('marketplace.theMarketplaceLimitedThisRequestTryAgainLater')
    case 'hideout-verify-failed': return t('marketplace.theListingCouldNotBeRecheckedTryAgain')
    case 'hideout-unconfirmed': return t('marketplace.couldNotConfirmTheHideoutRequestCheckTheGame')
    case 'price-hideout-stale': return t('marketplace.runThePriceCheckAgainToVisitThisListing')
    case 'find-better-hideout-stale': return t('marketplace.thisCandidateCanNoLongerBeUsedForAHideoutRequest')
    case 'hideout-selection-unavailable': return t('marketplace.thisOpportunityCanNoLongerBeUsedForAHideout')
    case 'hideout-wrong-client': return t('marketplace.theRunningGameClientBelongsToTheOtherRealm')
    case 'restored': return t('marketplace.searchRestoredFetchVerifiedOneListing')
    case 'restored-empty': return t('marketplace.searchRestoredWithNoMatchingListings')
    case 'favorite-page': return t('marketplace.readListingsFromTheCurrentResultsPageFirst')
    case 'reading-listings': return t('marketplace.readingListingReferencesProgress')
    case 'listing-options': return t('marketplace.selectACardToLocateItOnTheResultsPage')
    case 'listing-focused': return t('marketplace.listingLocated')
    case 'favorite-no-listings': return t('marketplace.noEligibleListingsOnThisPage')
    case 'favorite-fetching': return t('marketplace.verifyingThisListingWithTheOfficialMarketplaceProgress')
    case 'favorite-normalizing': return t('marketplace.normalizingTheVerifiedListingWithPoBProgress')
    case 'favorite-normalized': return t('marketplace.savedAsANormalizedPoBItem')
    case 'favorite-saved': return t('marketplace.verifiedListingSavedPoBConversionIsPending')
    case 'favorite-fetch-failed': return t('marketplace.theOfficialFetchCouldNotVerifyThisListing')
    case 'favorite-write-failed': return t('marketplace.couldNotWriteTheEquipmentLibrary')
    case 'favorite-read-failed': return t('marketplace.couldNotReadTheEquipmentLibrary')
    case 'favorite-source-unavailable': return t('marketplace.theSavedMarketplaceSourceIsNoLongerAvailable')
    case 'favorite-source-opened': return t('marketplace.openingTheSavedMarketplaceResults')
    case 'price-favorite-stale': return t('marketplace.runThePriceCheckAgainToFavoriteThisListing')
    case 'find-better-favorite-stale': return t('marketplace.searchWeightedCandidatesAgainToSaveThisListing')
    case 'price-market-stale': return t('marketplace.runThePriceCheckAgainToOpenThisListingInMarket')
    case 'find-better-market-stale': return t('marketplace.searchWeightedCandidatesAgainToOpenThis')
    case 'price-market-open-failed': return t('marketplace.couldNotOpenTheSearchInMarket')
    case 'find-better-market-opened':
    case 'price-market-opened': return t('marketplace.openingTheResultPageInMarket')
    case 'find-better-searching': return t('marketplace.searchingThisRealmForWeightedCandidatesProgress')
    case 'find-better-invalid-league': return t('marketplace.theCandidateLeagueIsNotAvailableInThisRealm')
    case 'find-better-failed': return t('marketplace.couldNotVerifyTheWeightedCandidateSearch')
    case 'find-better-ready': return t('marketplace.weightedCandidateSearchComplete')
    case 'find-better-fetching-page': return t('marketplace.fetchingTheNextCandidatePageProgress')
    case 'find-better-page-failed': return t('marketplace.couldNotLoadTheNextCandidatePageRetryOr')
    case 'price-wrong-realm': return t('marketplace.priceCheckRejectedTheDraftBelongsToAnotherRealm')
    case 'price-invalid-item': return t('marketplace.pobCouldNotParseThisEquipmentText')
    case 'price-invalid-trade-filters': return t('marketplace.thePriceOrListingTimeFiltersAreInvalid')
    case 'price-unsupported-item': return t('marketplace.thisItemIsNotSupportedForBasePriceChecksIn')
    case 'price-unique-unverified': return t('marketplace.couldNotVerifyTheIdentifiedUniqueNameAndBase')
    case 'price-invalid-league': return t('marketplace.thisLeagueIsNotAvailableInTheCurrentRealm')
    case 'price-page-stale': return t('marketplace.thisPricePageExpiredSearchAgain')
    case 'price-page': return t('marketplace.openTheCurrentRealmMarketplaceBeforeChecking')
    case 'price-parsing': return t('marketplace.parsingTheEquipmentWithPoBProgress')
    case 'price-searching': return t('marketplace.checkingTheLeagueAndFetchingOfficialPricesProgress')
    case 'price-leagues-failed': return t('marketplace.couldNotLoadThisRealmLeagues')
    case 'price-items-failed': return t('marketplace.couldNotVerifyThisRealmBaseItemCatalog')
    case 'price-search-failed': return t('marketplace.priceSearchFailedCheckTheOfficialMarketplace')
    case 'price-fetch-failed': return t('marketplace.fetchReturnedNoVerifiablePricesForThisSearch')
    case 'price-empty': return namedUnique
      ? t('marketplace.noListingsMatchedThisUniqueNameAndBase')
      : t('marketplace.noListingsMatchedTheBaseItemAndRarity')
    case 'price-ready': return namedUnique
      ? t('marketplace.verifiedPricesForMatchingUniqueNameAndBase')
      : t('marketplace.verifiedPricesForMatchingBaseAndRarity')
    case 'price-affixes-ready': return t('marketplace.reviewTheIdentifiedAffixesBeforeSearching')
    case 'price-affixes-invalid': return t('marketplace.parseTheCurrentEquipmentAffixesAgain')
    case 'price-affixes-unavailable': return t('marketplace.thisRealmCouldNotVerifyTheSelectedAffixesNo')
    case 'favorite-price-ready': return t('marketplace.equipmentLibraryItemLoadedIntoPriceCheck')
    case 'favorite-price-unavailable': return t('marketplace.thisRealmSavedItemIsUnavailableOrStill')
    default: return t('marketplace.startingTheMarketplaceBrowserProgress')
  }
}

export function MarketPage(props: {
  hidden: boolean; onBusy: (busy: boolean) => void; t: Translate; realm: MarketRealm; language: Language;
  onRealmChange: (realm: MarketRealm) => void; capturedFromGame: boolean; capturedText: string | null; onCaptureUsed: () => void;
  visible: boolean; minimized: boolean; trading: boolean; onTrading: (active: boolean) => void; showMarketplace: () => void
  connectQueue: (handler: QueueCommand) => () => void
  onLiveRunning: (running: boolean) => void;
  onLiveState: (state: LiveState) => void; alerts: LiveAlerts;
  onPriceResult: (result: VerifiedPriceResult | null) => void;
  findBetterDraft: FindBetterDraft | null; session: ActiveBuildSession | null; revision: number; buildRealm: MarketRealm;
  favoriteSource: MarketFavoriteSourceTarget | null; onFavoriteSourceUsed: () => void;
  similarDraft: EquipmentSimilarDraft | null; onSimilarDraftUsed: () => void;
  agentPriceDraft: AgentPriceDraft | null; onAgentPriceDraftUsed: () => void;
}) {
  const fromGame = signal(false)
  const leagues = signal<string[]>([])
  let leagueRequest: { realm: MarketRealm; panel: 'price' | 'find-better'; draft: FindBetterDraft | null } | null = null
  const realm = () => props.realm
  const width = signal(1100)
  const tradeWidth = signal(980)
  const priceSetupOpen = signal(true)
  const priceTextOpen = signal(true)
  const widePrice = () => widePriceLayout(__SUPERPOE_NSH_WINDOWS__, tradeWidth())
  const confirm = signal(false)
  const confirmReset = signal(false)
  const legend = signal(false)
  const affixLabels = computed(() => ({
    language: props.language,
    idle: props.t('marketplace.saveListingToEquipmentLibrary'),
    pending: props.t('marketplace.verifyingListingProgress'),
    saved: props.t('marketplace.listingSavedToEquipmentLibrary'),
    failed: props.t('marketplace.retrySavingListing'),
    prefix: props.t('common.prefix'),
    suffix: props.t('common.suffix'),
  }))
  const navigation = signal<Partial<Record<MarketRealm, NavigationState>>>({})
  const nav = () => navigation()[realm()]
  const navigationFailure = () => {
    switch (nav()?.failure) {
      case 'load': return props.t('marketplace.thePageCouldNotLoadCheckYourConnectionThen')
      case 'renderer': return props.t('marketplace.thePageProcessExitedRecreateTheBrowserToRecover')
      case 'unresponsive': return props.t('marketplace.thePageIsNotRespondingRecreateTheBrowserToRecover')
      case 'browser': return props.t('marketplace.theBrowserProcessExitedRecreateTheBrowserTo')
      default: return nav()?.stalled ? props.t('marketplace.thePageIsTakingLongerThanExpectedYouCanStop') : ''
    }
  }
  function receiveNavigation(event: NavigationState) {
    if (event.realm === realm() && event.loading && !navigation()[event.realm]?.loading) {
      listings.set([])
      listingsRequested.set(false)
      selectedListing.set('')
    }
    navigation.set({ ...navigation(), [event.realm]: event })
  }
  const statuses = signal<Partial<Record<MarketRealm, BrowserStatus>>>({})
  const state = () => statuses()[realm()]
  const panel = signal<MarketPanel>('listings')
  const shortcutTab = signal<MarketShortcutTab>('listings')
  const shortcutsOpen = () => isMarketShortcut(panel())
  const initialWorkspace = () => canProbeInitialFilter(panel())
  const findBetterResult = signal<FindBetterResult | null>(null)
  let openedDraft: FindBetterDraft | null = null
  const savedSearches = signal<SavedSearchLibrary | null>(null)
  const monitoring = () => panel() === 'live' || panel() === 'opportunity-history'
  const monitorSubmitted = signal(false)
  let monitorExpiry: ReturnType<typeof setTimeout> | undefined
  cleanup(() => clearTimeout(monitorExpiry))
  const choosingLiveSearch = signal(false)
  const liveStates = signal<Partial<Record<MarketRealm, LiveState>>>({})
  const live = () => liveStates()[realm()] ?? null
  const listings = signal<ListingOption[]>([])
  const listingsRequested = signal(false)
  const selectedListing = signal('')
  const favorites = signal<BrowserEvents['favorites'] | null>(null)
  const currentFavorites = computed(() => {
    const list = favorites()
    return list?.realm === realm() ? list : null
  })
  const priceRealm = signal<MarketRealm>('global')
  const priceLeague = signal('')
  const priceText = signal('')
  const similarSearch = signal(false)
  const agentPriceSource = signal<AgentPriceDraft | null>(null)
  const priceResult = signal<VerifiedPriceResult | null>(null)
  const selectedPriceId = signal<string | null>(null)
  const selectedPrice = computed(() => {
    const result = priceResult()
    if (!result || !matchesPriceDraft(result, realm(), priceRealm(), priceLeague())) return undefined
    return result.listings.find(item => item.id === selectedPriceId() && item.detail)
  })
  const affixes = signal<PriceAffixReview | null>(null)
  const priceItemStates = signal<PriceItemStates>({})
  const itemStatesOpen = signal(false)
  const priceItemDraft = signal<PriceItemDraft>(emptyPriceItemDraft)
  const itemFiltersOpen = signal(false)
  const priceItemFilters = computed(() => readPriceItemFilters(priceItemDraft()))
  const itemFilterCount = () => {
    const item = priceItemFilters()
    return item ? Object.keys(item.ranges).length + Number(!!item.rarity) + Number(!item.matchBase) : 0
  }
  const priceTradeDraft = signal<PriceTradeFilterDraft>(emptyPriceTradeFilterDraft)
  const tradeFiltersOpen = signal(false)
  const priceTradeFilters = computed(() => readPriceTradeFilters(priceTradeDraft()))
  const queryFilters = () => {
    const trade = priceTradeFilters()
    const item = priceItemFilters()
    return trade && item ? { ...trade, ...(itemFilterCount() ? { item } : {}) } : null
  }
  const panes: Record<MarketRealm, NativeComponentRef | null> = { cn: null, global: null }
  const pane = () => panes[realm()]
  function requestLeagues(owner: 'price' | 'find-better') {
    if (unavailable() || panel() !== owner || !pane()) return
    leagues.set([])
    leagueRequest = { realm: realm(), panel: owner, draft: owner === 'find-better' ? props.findBetterDraft : null }
    pane()?.command('price-leagues', null)
  }

  function receivePriceLeagues(event: BrowserEvents['priceLeagues']) {
    const request = leagueRequest
    if (!request || event.realm !== request.realm || request.realm !== realm() || request.panel !== panel()
      || (request.panel === 'find-better' && request.draft !== props.findBetterDraft)) return
    leagueRequest = null
    leagues.set(event.ids)
  }
  const sendingFilter = signal<MarketRealm | null>(null)
  const busy = () => state()?.busy === true || sendingFilter() === realm()
  const active = () => props.visible || props.trading
  const locked = () => !active() || (props.hidden && !props.trading) || busy()
  cleanup(props.connectQueue((key, name, args) => {
    const target = liveStates()[key]?.targets.find(entry => entry.id === args.targetId)
    if (!target || !panes[key] || (statuses()[key]?.busy && name !== 'live-stop')) return false
    if (name === 'visit-live-opportunity' && !target.opportunities.some(entry => entry.id === args.opportunityId && entry.canVisit)) return false
    panes[key]!.command(name, args)
    return true
  }))
  const unavailable = () => locked() || !state()?.ready
  const liveCommand = (name: string, args: unknown = null) => pane()?.command(name, args)
  const realms = ['cn', 'global'] as const
  const liveTimer = setInterval(() => {
    if (__SUPERPOE_NSH_WINDOWS__ && props.visible && !props.hidden && nav()?.loading) pane()?.command('navigation-poll', null)
    for (const key of realms) {
      if (liveActive(liveStates()[key])) panes[key]?.command('live-poll', null)
    }
  }, 400)
  cleanup(() => clearInterval(liveTimer))

  effect(() => {
    const draft = props.findBetterDraft
    if (!draft && openedDraft) {
      openedDraft = null
      findBetterResult.set(null)
      if (panel() === 'find-better') panel.set(null)
    }
    if (!active() || !draft || draft === openedDraft) return
    openedDraft = draft
    leagueRequest = null
    leagues.set([])
    clearPriceListings()
    findBetterResult.set(null)
    showTrade('find-better')
  })

  const filterReply = signal<FilterReply | null>(null)
  let filterTab: MarketFilterTab = 'items'
  let filtersOpened = false
  let filterId = 0
  let filterAction = ''
  let nextFilters: Record<string, unknown>[] = []
  let confirmedFilter = 0
  // A WebView can become ready before Vue mounts, or show login instead. Probe
  // silently; only a real form may claim an otherwise unused workspace entry.
  let entryRealm: MarketRealm | undefined
  let initialProbe = 0
  let probesLeft = 0
  function cancelInitialFilters() {
    initialProbe = 0
    probesLeft = 0
  }
  effect(() => {
    const next = props.visible ? realm() : undefined
    if (next !== entryRealm) {
      entryRealm = next
      filtersOpened = false
      filterTab = 'items'
      sendingFilter.set(null)
      nextFilters = []
      filterId++
      initialProbe = 0
      probesLeft = __SUPERPOE_NSH_WINDOWS__ && next ? 20 : 0
      if (!next && panel() === 'filters') panel.set(null)
    }
    if (!initialWorkspace() || props.favoriteSource || props.similarDraft || props.agentPriceDraft || props.findBetterDraft || props.capturedText !== null) {
      cancelInitialFilters()
    }
  })
  if (__SUPERPOE_NSH_WINDOWS__) {
    const probe = setInterval(() => {
      if (!probesLeft || unavailable() || !initialWorkspace() || !nav()?.external) return
      probesLeft--
      initialProbe = ++filterId
      pane()?.command('official-filter', { realm: realm(), id: initialProbe, command: { action: 'poll' } })
    }, 750)
    cleanup(() => clearInterval(probe))
  }
  function sendFilter(command: Record<string, unknown>, after: Record<string, unknown>[] = []) {
    const browser = pane()
    if (!browser || !canSendOfficialFilter(panel()) || unavailable()) return
    if (command.action === 'monitor') {
      if (!__SUPERPOE_NSH_WINDOWS__) return
      cancelInitialFilters()
      clearTimeout(monitorExpiry)
      monitorSubmitted.set(true)
      monitorExpiry = setTimeout(() => monitorSubmitted.set(false), 60000)
      command = { action: 'search' }
    }
    filterAction = String(command.action)
    nextFilters = after
    // Block another action or a poll before the native busy status arrives.
    if (filterAction !== 'poll') sendingFilter.set(realm())
    browser.command('official-filter', { realm: realm(), id: ++filterId, command })
  }
  function receiveFilter(event: BrowserEvents['filterView']) {
    if (realm() !== event.realm || event.id !== filterId) return
    if (event.id === initialProbe) {
      if (initialWorkspace() && !unavailable() && nav()?.external && event.snapshot.rows.length) showFilters()
      return
    }
    if (panel() !== 'filters') return
    if (filterAction === 'open' || filterAction === 'view') filtersOpened = true
    if (nextFilters.length) {
      confirmedFilter = event.id
      return
    }
    filterReply.set({ action: filterAction, snapshot: event.snapshot })
  }
  function showFilters() {
    monitorSubmitted.set(false)
    cancelInitialFilters()
    if (panel() === 'price') setPriceResult(null)
    filterReply.set(null)
    const restoreBrowser = monitoring()
    const selectedRealm = realm()
    panel.set('filters')
    // Reopening from results must not reset the user's trade status to instant buyout.
    const load = () => {
      if (realm() === selectedRealm && panel() === 'filters') sendFilter({ action: filtersOpened ? 'view' : 'open' })
    }
    if (restoreBrowser) setTimeout(load, 0)
    else load()
  }
  function signIn() {
    cancelInitialFilters()
    if (panel() === 'filters') panel.set(null)
    const current = state()
    if (current?.state.startsWith('filter-')) {
      statuses.set({ ...statuses(), [current.realm]: { ...current, state: 'ready' } })
    }
    pane()?.command('login', null)
  }
  function receiveLive(event: LiveState) {
    const next = { ...liveStates(), [event.realm]: event }
    liveStates.set(next)
    props.onLiveState(event)
    props.onLiveRunning(realms.some(key => liveActive(next[key])))
  }

  function receive(status: BrowserStatus) {
    statuses.set({ ...statuses(), [status.realm]: status })
    if (status.realm === sendingFilter() && (status.state.startsWith('filter-') || !status.ready)) sendingFilter.set(null)
    if (active() && status.realm === realm()) {
      props.onBusy(status.busy)
      // Only continue a user submission after the matching edit was read back and the form unlocked.
      if (nextFilters.length && !status.busy) {
        const [next, ...rest] = nextFilters
        nextFilters = []
        if (status.state === 'filter-ready' && confirmedFilter === filterId && panel() === 'filters') {
          sendFilter(next, rest)
          return
        }
      }
      if (status.state === 'favorite-page') selectedListing.set('')
      if (status.state === 'filter-monitor-created') { monitorSubmitted.set(false); panel.set('live') }
      if (status.state === 'restoring-search' || status.state === 'search-code-opened') monitorSubmitted.set(false)
      if (status.state === 'filter-rejected' || status.state === 'filter-unavailable') monitorSubmitted.set(false)
      if (status.state === 'filter-submitted') {
        if (!__SUPERPOE_NSH_WINDOWS__) {
          listings.set([])
          listingsRequested.set(false)
        }
        if (panel() === 'filters') selectShortcut('listings', false)
      }
      if (status.state === 'price-affixes-invalid' && panel() === 'price') affixes.set(null)
      if (status.state === 'price-page-stale' && panel() === 'price') setPriceResult(null)
      if (status.state === 'price-market-opened' && panel() === 'price') {
        setPriceResult(null)
        props.showMarketplace()
        panel.set(null)
      }
      if (status.state === 'find-better-market-opened' && panel() === 'find-better') {
        findBetterResult.set(null)
        props.showMarketplace()
        panel.set(null)
      }
      const target = props.favoriteSource
      if (target?.realm !== status.realm) return
      if (status.state === 'unavailable') props.onFavoriteSourceUsed()
      const view = pane()
      if (view && status.ready && !status.busy && !props.hidden) {
        props.onFavoriteSourceUsed()
        panel.set(null)
        setPriceResult(null)
        view.command('open-favorite-source', target)
      }
    }
  }

  function selectRealm(next: MarketRealm) {
    if (locked() || next === realm()) return
    monitorSubmitted.set(false)
    confirm.set(false)
    confirmReset.set(false)
    if (panel() !== 'price' && panel() !== 'find-better') {
      if (shortcutsOpen() || panel() === 'filters') {
        shortcutTab.set('listings')
        panel.set('listings')
      } else panel.set(null)
    }
    findBetterResult.set(null)
    setPriceResult(null)
    affixes.set(null)
    resetPriceFilters()
    listings.set([])
    listingsRequested.set(false)
    selectedListing.set('')
    favorites.set(null)
    savedSearches.set(null)
    choosingLiveSearch.set(false)
    leagues.set([])
    leagueRequest = null
    props.onRealmChange(next)
  }

  function receiveListings(event: BrowserEvents['listingOptions']) {
    if (realm() !== event.realm) return
    if (!event.options.some(item => item.listingId === selectedListing())) selectedListing.set('')
    listingsRequested.set(true)
    listings.set(event.options)
  }

  function receiveFavorites(event: BrowserEvents['favorites']) {
    if (realm() === event.realm) favorites.set(event)
  }

  function receiveSavedSearches(event: BrowserEvents['savedSearches']) {
    if (realm() === event.realm && (panel() === 'searches' || (panel() === 'live' && choosingLiveSearch()))) {
      savedSearches.set(event)
    }
  }

  function receiveFindBetter(result: FindBetterResult) {
    if (panel() === 'find-better' && result.realm === realm() && result.revision === props.revision) findBetterResult.set(result)
  }

  function setPriceResult(result: VerifiedPriceResult | null) {
    if (result === null) clearPriceListings()
    selectedPriceId.set(null)
    priceResult.set(result)
    props.onPriceResult(result ? priceResultForAgent(result) : null)
  }

  function clearPriceListings() {
    const key: MarketRealm = priceResult()?.realm ?? realm()
    panes[key]?.command('clear-price-listings', null)
  }

  function usePriceListing(id: string, command: 'favorite-price-listing' | 'open-price-listing' | 'visit-price-listing') {
    const result = priceResult()
    const listing = result?.listings.find(item => item.id === id)
    const batch = result?.listingBatch
    if (!result || !listing || batch === undefined || unavailable() || panel() !== 'price'
      || !matchesPriceDraft(result, realm(), priceRealm(), priceLeague())
      || (command === 'visit-price-listing' && listing.hideoutAvailable !== true)) return
    pane()?.command(command, { batch, id: listing.id })
  }

  function useSelectedPrice(command: 'favorite-price-listing' | 'open-price-listing' | 'visit-price-listing') {
    const listing = selectedPrice()
    if (listing) usePriceListing(listing.id, command)
  }

  function turnPricePage(delta: number) {
    const result = priceResult()
    if (!result?.page || !result.pageCount || result.listingBatch === undefined || unavailable()
      || panel() !== 'price' || !matchesPriceDraft(result, realm(), priceRealm(), priceLeague())) return
    const page = result.page + delta
    if (page >= 1 && page <= result.pageCount) pane()?.command('price-page', { batch: result.listingBatch, page })
  }

  function receivePrices(event: VerifiedPriceResult) {
    if (panel() === 'price' && matchesPriceDraft(event, realm(), priceRealm(), priceLeague())) {
      setPriceResult(event)
      priceSetupOpen.set(false)
    }
  }

  function receivePriceAffixes(draft: BrowserEvents['priceAffixDraft']) {
    if (realm() === draft.realm && priceRealm() === draft.realm && priceLeague().trim() === draft.league && panel() === 'price') {
      if ('previousId' in draft) {
        affixes.update(review => review?.id === draft.previousId ? { ...review, id: draft.id } : review)
        return
      }
      affixes.set(reviewPriceAffixes(draft))
      priceSetupOpen.set(true)
      priceTextOpen.set(false)
    }
  }

  function receiveFavoritePriceDraft(draft: FavoritePriceDraft) {
    if (realm() !== draft.realm || panel() !== 'favorites') return
    openPriceDraft(draft)
  }

  function openPriceDraft(draft: FavoritePriceDraft) {
    bindPriceRealm()
    fromGame.set(false)
    priceLeague.set(draft.league)
    priceText.set(draft.text)
    showTrade('price')
  }

  function bindPriceRealm() {
    priceSetupOpen.set(true)
    priceTextOpen.set(true)
    leagues.set([])
    similarSearch.set(false)
    agentPriceSource.set(null)
    priceRealm.set(realm())
    priceLeague.set('')
    setPriceResult(null)
    affixes.set(null)
    resetPriceFilters()
  }

  function resetPriceFilters() {
    priceItemDraft.set(emptyPriceItemDraft)
    itemFiltersOpen.set(false)
    priceItemStates.set({})
    itemStatesOpen.set(false)
    priceTradeDraft.set(emptyPriceTradeFilterDraft)
    tradeFiltersOpen.set(false)
  }

  function showPriceCheck() {
    fromGame.set(false)
    if (panel() !== 'price') bindPriceRealm()
    showTrade('price')
  }

  effect(() => {
    const draft = props.similarDraft
    if (!active() || props.hidden || draft?.realm !== realm()) return
    openPriceDraft(draft)
    similarSearch.set(draft.similar !== false)
    props.onSimilarDraftUsed()
  })

  const currentAgentPrice = (draft: AgentPriceDraft) =>
    realm() === draft.realm && props.buildRealm === draft.realm && props.session === draft.session && props.revision === draft.revision

  effect(() => {
    const draft = props.agentPriceDraft
    if (!active() || props.hidden || !draft) return
    if (currentAgentPrice(draft)) {
      openPriceDraft({ realm: draft.realm, league: '', text: draft.text })
      if (draft.maxPrice || draft.currency) {
        priceTradeDraft.set({ min: '', max: draft.maxPrice?.toString() ?? '', currency: draft.currency ?? '' })
        tradeFiltersOpen.set(true)
      }
      agentPriceSource.set(draft)
    }
    props.onAgentPriceDraftUsed()
  })

  effect(() => {
    const source = agentPriceSource()
    if (!source || (active() && panel() === 'price' && currentAgentPrice(source))) return
    bindPriceRealm()
    priceText.set('')
    if (panel() === 'price') panel.set(null)
  })

  effect(() => {
    if (!similarSearch() || (active() && realm() === priceRealm() && panel() === 'price')) return
    bindPriceRealm()
    priceText.set('')
    if (panel() === 'price') panel.set(null)
  })

  effect(() => {
    const text = props.capturedText
    if (text === null || locked()) return
    fromGame.set(props.capturedFromGame)
    bindPriceRealm()
    priceText.set(text)
    showTrade('price')
    props.onCaptureUsed()
  })

  const canPrice = () => {
    const source = agentPriceSource()
    return !unavailable() && (!source || currentAgentPrice(source)) && !!priceLeague().trim() && !!priceText().trim()
  }

  function checkPrice(command: 'price-check' | 'prepare-price-affixes') {
    if (!canPrice()) return
    const tradeFilters = queryFilters()
    if (command === 'price-check' && !tradeFilters) return
    setPriceResult(null)
    affixes.set(null)
    pane()?.command(command, { realm: priceRealm(), league: priceLeague(), text: priceText(),
      ...(command === 'price-check' ? { itemStates: priceItemStates(), tradeFilters } : {}) })
  }

  function submitAffixes(selections: PriceAffixSelection[]) {
    const review = affixes()
    const tradeFilters = queryFilters()
    if (!review || !canPrice() || priceRealm() !== realm() || !selections.length || !tradeFilters) return
    setPriceResult(null)
    pane()?.command('submit-price-affixes', { id: review.id, realm: priceRealm(), selections, itemStates: priceItemStates(), tradeFilters })
  }

  function selectShortcut(next: MarketShortcutTab, refresh = true) {
    const restoreBrowser = monitoring()
    const selectedRealm = realm()
    cancelInitialFilters()
    shortcutTab.set(next)
    panel.set(next)
    if (!refresh) return
    if (next === 'listings') listingsRequested.set(true)
    else if (next === 'favorites') favorites.set(null)
    else savedSearches.set(null)
    const load = () => {
      if (realm() !== selectedRealm || panel() !== next || unavailable()) return
      pane()?.command(shortcutLoadCommand(next), null)
    }
    if (restoreBrowser) setTimeout(load, 0)
    else load()
  }

  function readListings() { selectShortcut('listings') }
  function showFavorites() { selectShortcut('favorites') }
  function showSavedSearches() { selectShortcut('searches') }

  function showShortcutPanel() {
    const next = shortcutTab()
    selectShortcut(next, next === 'favorites' ? currentFavorites() === null : next === 'searches' ? savedSearches() === null : false)
  }

  function shortcutFilter(action: 'search' | 'clear') {
    if (unavailable()) return
    cancelInitialFilters()
    monitorSubmitted.set(false)
    sendFilter({ action })
  }

  function saveShortcutSearch() {
    if (unavailable()) return
    showSavedSearches()
    pane()?.command('save-search', null)
  }

  function chooseLiveSearch() {
    choosingLiveSearch.set(!choosingLiveSearch())
    if (choosingLiveSearch()) {
      savedSearches.set(null)
      pane()?.command('list-searches', null)
    }
  }

  function clearRealm() {
    const view = pane()
    if (!view || unavailable()) return
    confirm.set(false)
    setPriceResult(null)
    receive({ realm: realm(), state: 'clearing', ready: true, busy: true })
    view.command('clear', null)
  }

  function resetBrowser() {
    const view = pane()
    if (!view || unavailable()) return
    confirmReset.set(false)
    setPriceResult(null)
    view.command('reset-browser', null)
  }

  const shown = (key: MarketRealm) => props.visible && !monitoring() && !props.minimized && realm() === key && (!props.hidden || busy())
  // Settings saves and minimization hide the child window temporarily. Keep its
  // document and history until the workspace or realm actually changes.
  const retained = (key: MarketRealm) => (active() && realm() === key) || liveActive(liveStates()[key])
  const panelTitle = () => {
    switch (panel()) {
      case 'filters': return props.t('marketplace.advancedFilters')
      case 'listings':
      case 'favorites':
      case 'searches': return props.t('marketplace.marketplaceShortcuts')
      case 'price': return props.t('common.priceCheck')
      case 'find-better': return props.t('marketplace.findBetterEquipment')
      case 'live': return props.t('marketplace.liveMonitoring')
      case 'opportunity-history': return props.t('marketplace.opportunityHistory')
      default: return ''
    }
  }

  const isTrade = () => panel() === 'price' || panel() === 'find-better'
  const tradeId = 'market-trade'
  const detailId = 'price-listing-detail'
  function ListingDetails() {
    return <View style={{ gap: 6 }}>
            <If when={!!selectedPrice()}>
              <PriceListingDetails t={props.t} language={props.language} detail={selectedPrice()!.detail!} base={priceResult()!.base}
                quote={marketPrice(props.t, selectedPrice()!)} onClose={() => selectedPriceId.set(null)}
                actions={priceResult()?.listingBatch !== undefined && selectedPrice()!.id.length >= 4 ? {
                  locked: unavailable(), canVisit: selectedPrice()!.hideoutAvailable === true,
                  onFavorite: () => useSelectedPrice('favorite-price-listing'),
                  onOpenMarket: () => useSelectedPrice('open-price-listing'), onVisit: () => useSelectedPrice('visit-price-listing'),
                } : undefined} />
            </If>
    </View>
  }
  function PriceSetup() {
    return <View style={{ gap: 6 }}>
            <If when={__SUPERPOE_NSH_WINDOWS__ || !selectedPrice()}>
              <View style={{ gap: 5 }}>
                <If when={similarSearch()}><Caption value={props.t('marketplace.similarEquipmentSearch')} /></If>
                <If when={agentPriceSource()?.text === priceText()}>
                  <AgentPriceDraftIdentity draft={agentPriceSource()!} t={props.t} />
                </If>
                <Caption value={props.t('marketplace.directChecksUseBaseRarityAndSelectedFilters')} />
                <View style={row}>
                  <Caption value={priceRealm() === 'cn'
                    ? props.t('common.draftChina')
                    : props.t('common.draftGlobal')} />
                  <Field label={props.t('marketplace.leagueId')} value={priceLeague()} onChange={(value) => { priceLeague.set(value); affixes.set(null); setPriceResult(null) }} disabled={unavailable()} />
                  <If when={__SUPERPOE_NSH_WINDOWS__}>
                    <Action label={props.t('common.selectLeague')} disabled={unavailable()} onPress={() => requestLeagues('price')} />
                    {leagues().map(id => <Action label={id} selected={priceLeague() === id} disabled={unavailable()} onPress={() => {
                      priceLeague.set(id); leagues.set([]); affixes.set(null); setPriceResult(null)
                    }} />)}
                  </If>
                  <If when={priceRealm() !== realm()}>
                    <Action label={props.t('marketplace.useCurrentRealmForPriceCheck')} onPress={bindPriceRealm} disabled={unavailable()} />
                  </If>
                  <Action label={props.t('marketplace.checkOfficialPrices')}
                    onPress={() => checkPrice('price-check')} disabled={!canPrice() || !queryFilters()} />
                  <Action label={props.t('marketplace.reviewPriceAffixes')}
                    onPress={() => checkPrice('prepare-price-affixes')} disabled={!canPrice()} />
                </View>
                <If when={__SUPERPOE_NSH_WINDOWS__ && affixes() !== null}>
                  <Action label={priceTextOpen() ? props.t('marketplace.hideEquipmentText')
                    : props.t('marketplace.editEquipmentText')}
                    selected={priceTextOpen()} onPress={() => priceTextOpen.set(!priceTextOpen())} />
                </If>
                <If when={!__SUPERPOE_NSH_WINDOWS__ || affixes() === null || priceTextOpen()}>
                  <Field label={props.t('marketplace.equipmentText')}
                    value={priceText()} onChange={(value) => { priceText.set(value); affixes.set(null); setPriceResult(null) }}
                    disabled={unavailable()} minHeight={affixes() ? 58 : undefined} multiline />
                </If>
                <If when={affixes() !== null}>
                  <PriceAffixEditor review={affixes()!} t={props.t} locked={unavailable()} submitDisabled={!queryFilters()} onSubmit={submitAffixes}
                    onChange={filters => { affixes.update(review => review && { ...review, filters }); if (priceResult()) setPriceResult(null) }} />
                </If>
                <View style={row}>
                  <Action label={props.t('common.itemFilters')}
                    onPress={() => itemFiltersOpen.set(!itemFiltersOpen())} selected={itemFiltersOpen()} disabled={unavailable()} />
                  <Caption value={props.t('marketplace.itemFiltersSelectedLabel') + itemFilterCount()} />
                  <Action label={props.t('marketplace.itemStateFilters')}
                    onPress={() => itemStatesOpen.set(!itemStatesOpen())} selected={itemStatesOpen()} disabled={unavailable()} />
                  <Caption value={props.t('marketplace.itemStateFiltersSelectedLabel') + Object.keys(priceItemStates()).length} />
                  <Action label={props.t('marketplace.priceAndListingTime')}
                    onPress={() => tradeFiltersOpen.set(!tradeFiltersOpen())} selected={tradeFiltersOpen()} disabled={unavailable()} />
                  <Caption value={props.t('marketplace.tradeFiltersSelectedLabel') + Object.keys(priceTradeFilters() ?? {}).length} />
                </View>
                <If when={itemFiltersOpen()}>
                  <PriceItemFilterEditor t={props.t} draft={priceItemDraft()} locked={unavailable() || priceRealm() !== realm()}
                    onChange={draft => { priceItemDraft.set(draft); setPriceResult(null) }} />
                </If>
                <If when={!priceItemFilters()}>
                  <Caption value={props.t('marketplace.enterNonNegativeItemRangesInOrder')} />
                </If>
                <If when={itemStatesOpen()}>
                  <PriceItemStateFilters t={props.t} states={priceItemStates()} locked={unavailable() || priceRealm() !== realm()}
                    onChange={states => { priceItemStates.set(states); setPriceResult(null) }} />
                </If>
                <If when={tradeFiltersOpen()}>
                  <PriceTradeFilterEditor t={props.t} draft={priceTradeDraft()} locked={unavailable() || priceRealm() !== realm()}
                    onChange={draft => { priceTradeDraft.set(draft); setPriceResult(null) }} />
                </If>
                <If when={!priceTradeFilters()}>
                  <Caption value={props.t('marketplace.enterANonNegativePriceRangeInOrderAndAValid')} />
                </If>

              </View>
            </If>
    </View>
  }
  function PriceResults() {
    return <View style={{ gap: 8 }}>
      <Text style={{ color: '#e3cc9d', fontSize: 15 }}>{props.t('marketplace.listings')}</Text>
      <If when={widePrice() && !priceResult()}>
        <Caption value={props.t('marketplace.pricesAppearHereAfterASearch')} />
      </If>
            <If when={priceResult() !== null}>
              <Caption value={`${marketItem(props.t, priceResult()?.name, priceResult()?.base, priceResult()?.category)} · ${priceResult()?.league} · ${priceResult()?.total}`} />
              <If when={priceResult()?.rarity === 'uniquefoil'}>
                <Caption value={props.t('market.uniquefoil')} />
              </If>
              <If when={!!priceResult()?.affixCount}>
                <Caption value={props.t('common.affixFilters') + ': ' + priceResult()?.affixCount} />
              </If>
              <If when={(priceResult()?.pageCount ?? 0) > 1 && (__SUPERPOE_NSH_WINDOWS__ || !selectedPrice())}>
                <View style={row}>
                  <Action label={props.t('marketplace.previousPrices')}
                    disabled={unavailable() || priceResult()!.page === 1} onPress={() => turnPricePage(-1)} />
                  <Caption value={props.t('marketplace.pricePagePrefix') + priceResult()!.page + ' / ' + priceResult()!.pageCount} />
                  <Action label={props.t('marketplace.nextPrices')}
                    disabled={unavailable() || priceResult()!.page === priceResult()!.pageCount} onPress={() => turnPricePage(1)} />
                  <If when={!priceResult()?.listings.length}>
                    <Caption value={props.t('marketplace.noVerifiedPricesOnThisPage')} />
                  </If>
                </View>
              </If>
              <If when={!priceResult()?.listings.length && (priceResult()?.pageCount ?? 0) <= 1}>
                <Caption value={props.t('marketplace.noVerifiedPricesOnThisPage')} />
              </If>
              <List each={priceResult()?.listings.map((item, index) => ({ ...item, position: ((priceResult()?.page ?? 1) - 1) * 10 + index + 1 })) ?? []}
                keyExtractor={(item: PriceListing) => item.id} estimatedItemSize={74} style={{ height: Math.min(460, Math.max(80, (priceResult()?.listings.length ?? 0) * 74)) }}>
                {(item: () => PriceListing) => <View style={{ ...row, padding: 5, borderBottomWidth: 1, borderColor: '#262626' }}>
                  <Text style={{ color: '#e6cb91', fontSize: 14 }}>{marketPrice(props.t, item())}</Text>
                  <View style={{ flex: 1, minWidth: 100 }}>
                    <Caption value={marketItem(props.t, item().detail?.name, item().detail?.baseType) || ('#' + item().position)} />
                    <Text style={{ color: '#c8bb9f', fontSize: 11 }}>{listingSeller(props.t, item().detail)}</Text>
                    <Text style={{ color: '#a69b84', fontSize: 11 }}>{listingTime(props.t, item().detail?.indexedAt)}</Text>
                  </View>
                  <If when={!!item().detail}>
                    <Action label={props.t('common.viewDetails') + ' #' + item().position}
                      selected={selectedPriceId() === item().id} disabled={unavailable()} onPress={() => showDetails(item().id)} />
                  </If>
                  <Action label={props.t('marketplace.hideout')}
                    accessibilityLabel={props.t('common.visitHideoutLabel') + '#' + item().position}
                    disabled={unavailable() || !item().hideoutAvailable || priceResult()?.listingBatch === undefined}
                    onPress={() => usePriceListing(item().id, 'visit-price-listing')} />
                </View>}
              </List>
            </If>
            <If when={!__SUPERPOE_NSH_WINDOWS__}><ListingDetails /></If>
    </View>
  }
  function TradeContent() {
    return <View style={widePrice() && panel() === 'price' ? { flex: 1, minHeight: 0, gap: 8 } : { gap: 8 }}>
      <If when={panel() === 'find-better' && props.findBetterDraft !== null}>
        <FindBetterPanel t={props.t} draft={props.findBetterDraft!} session={props.session} revision={props.revision}
          realm={realm()} locked={unavailable()} result={findBetterResult()}
          leagues={leagues()} onLoadLeagues={() => requestLeagues('find-better')}
          onSearch={({ body, ...scope }) => pane()?.command('find-better-search', { body, scope })}
          onNext={request => pane()?.command('find-better-next', request)}
          onVisit={request => pane()?.command('find-better-visit', request)}
          onFavorite={request => pane()?.command('find-better-favorite', request)}
          onOpenMarket={request => pane()?.command('find-better-open', request)}
          onClear={sourceRealm => panes[sourceRealm]?.command('clear-find-better', null)} />
      </If>
      <If when={panel() === 'price'}>
        <If when={widePrice()} else={<View style={{ gap: 8 }}>
          <If when={__SUPERPOE_NSH_WINDOWS__ && !!priceResult()}>
            <Action label={priceSetupOpen() ? props.t('marketplace.hideSearchConditions')
              : props.t('marketplace.editSearchConditions')}
              selected={priceSetupOpen()} onPress={() => priceSetupOpen.set(!priceSetupOpen())} />
          </If>
          <If when={showPriceSetup(__SUPERPOE_NSH_WINDOWS__, !!priceResult(), priceSetupOpen())}><PriceSetup /></If>
          <PriceResults />
        </View>}>
          <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 10 }}>
            <Scroll style={{ flex: 3, minWidth: 0, minHeight: 0 }} contentStyle={{ gap: 8, padding: 4 }}><PriceSetup /></Scroll>
            <Scroll style={{ flex: 2, minWidth: 0, minHeight: 0, borderWidth: 1, borderColor: '#333333', backgroundColor: '#161616' }}
              contentStyle={{ gap: 8, padding: 9 }}><PriceResults /></Scroll>
          </View>
        </If>
      </If>
    </View>
  }
  function TradeWindow() {
    const win = currentWindow()
    effect(() => win.set({ title: 'SuperPoE2 · ' + panelTitle() }))
    cleanup(win.on('closePress', closeTrade))
    return <View onLayout={({ bounds }) => tradeWidth.set(bounds.size.width)} style={{ flex: 1, padding: 12, gap: 8, backgroundColor: '#101010' }}>
      <View style={row}>
        <Text style={{ color: '#e3cc9d', fontSize: 16 }}>{panelTitle()}</Text>
        <If when={panel() === 'price'}>
          <Action label={props.t('common.chinaRealm')} selected={realm() === 'cn'} disabled={locked()} onPress={() => selectRealm('cn')} />
          <Action label={props.t('common.globalRealm')} selected={realm() === 'global'} disabled={locked()} onPress={() => selectRealm('global')} />
        </If>
        <Action label={props.t('marketplace.openMarketplace')} onPress={props.showMarketplace} />
        <If when={fromGame() && panel() === 'price'}>
          <Action label={props.t('marketplace.returnToGame')} onPress={() => {
            void host.call('price.returnToGame').catch(() => {})
            closeTrade()
          }} />
        </If>
      </View>
      <Caption value={statusLabel(state()?.state, props.t, !!priceResult()?.name)} />
      <If when={panel() === 'price' && widePrice()}
        else={<Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: 4 }}><TradeContent /></Scroll>}>
        <TradeContent />
      </If>
    </View>
  }
  function showTrade(next: 'price' | 'find-better') {
    const changingMode = isTrade() && panel() !== next
    if (panel() !== next) { leagueRequest = null; leagues.set([]) }
    panel.set(next)
    if (!__SUPERPOE_NSH_WINDOWS__) return
    props.onTrading(true)
    const size = next === 'price' ? { width: 980, height: 740 } : { width: 1020, height: 740 }
    const win = Window.get(tradeId) ?? Window.open(TradeWindow, {
      id: tradeId, kind: 'normal', level: 'floating', taskbar: false, closeOnPress: false,
      defaultSize: size, defaultPosition: 'center',
    })
    if (changingMode) win.setBounds({ size })
    win.focus()
  }
  function closeTrade() {
    leagueRequest = null
    leagues.set([])
    if (panel() === 'price') setPriceResult(null)
    if (isTrade()) panel.set(null)
  }
  function showDetails(id: string) {
    selectedPriceId.set(id)
    if (!__SUPERPOE_NSH_WINDOWS__) return
    const win = Window.get(detailId) ?? Window.open(() => {
      const detail = currentWindow()
      effect(() => detail.set({ title: props.t('common.listingDetails') }))
      cleanup(detail.on('closePress', () => selectedPriceId.set(null)))
      return <Scroll style={{ flex: 1, backgroundColor: '#101010' }} contentStyle={{ padding: 12 }}><ListingDetails /></Scroll>
    }, { id: detailId, kind: 'panel', parent: tradeId, level: 'floating', closeOnPress: false,
      title: props.t('common.listingDetails'), defaultSize: { width: 470, height: 580 } })
    win.focus()
  }
  function closeWindows() {
    Window.get(detailId)?.close()
    Window.get(tradeId)?.close()
  }
  cleanup(closeWindows)
  effect(() => {
    if (!selectedPrice() || panel() !== 'price') Window.get(detailId)?.close()
  })
  let hadTrade = false
  effect(() => {
    if (!__SUPERPOE_NSH_WINDOWS__) return
    if (isTrade()) { hadTrade = true; return }
    if (!hadTrade) return
    hadTrade = false
    closeWindows()
    if (!props.visible) props.onBusy(false)
    props.onTrading(false)
  })
  const panelPercent = signal(30)
  let start: { id: number; x: number; percent: number } | undefined
  const resize = (next: number) => panelPercent.set(Math.max(30, Math.min(75, Math.round(next))))
  return <View onLayout={({ bounds }) => width.set(bounds.size.width)} style={props.visible ? { flex: 1, minHeight: 0, gap: 6, padding: 8, backgroundColor: '#0a0a0a' } : { height: 0 }}>
    <If when={props.visible}>
      <View style={{ gap: 6 }}>
        <Scroll horizontal style={{ flexShrink: 0 }} contentStyle={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <If when={__SUPERPOE_NSH_WINDOWS__}>
            <Command compact icon="ChevronLeft" label={props.t('common.back')} disabled={unavailable() || !nav()?.back} onPress={() => pane()?.command('back', null)} />
            <Command compact icon="ChevronRight" label={props.t('common.forward')} disabled={unavailable() || !nav()?.forward} onPress={() => pane()?.command('forward', null)} />
          </If>
          <Command compact icon={nav()?.loading ? 'CircleStop' : 'RefreshCw'} label={nav()?.loading ? props.t('marketplace.stopLoading') : props.t('marketplace.reloadMarketplace')}
            disabled={unavailable()} onPress={() => pane()?.command(nav()?.loading ? 'stop' : 'reload', null)} />
          <Command compact icon="Store" label={props.t('marketplace.marketplaceHome')} disabled={unavailable()} onPress={() => pane()?.command('home', null)} />
          <View style={{ justifyContent: 'center', height: 32, minWidth: 164, paddingHorizontal: 10, borderWidth: 1, borderColor: '#262626', backgroundColor: '#101010' }}>
            <Text style={{ color: '#b7ad97', fontSize: 12 }}>{realm() === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'}</Text>
          </View>
          <Action label={props.t('common.chinaRealm')} selected={realm() === 'cn'} disabled={locked()} onPress={() => selectRealm('cn')} />
          <Action label={props.t('common.globalRealm')} selected={realm() === 'global'} disabled={locked()} onPress={() => selectRealm('global')} />
          <Action label={props.t('marketplace.officialSignIn')} disabled={unavailable()} onPress={signIn} />
          <Action label={props.t('marketplace.affixLegend')} selected={legend()} onPress={() => legend.set(!legend())} />
          <If when={__SUPERPOE_NSH_WINDOWS__}>
            <Action label={props.t('marketplace.openInBrowser')} disabled={unavailable() || !nav()?.external} onPress={() => pane()?.command('open-external', null)} />
          </If>
        </Scroll>
        <If when={monitorSubmitted() && (!panel() || shortcutsOpen())}>
          <View style={row}>
            <Caption value={props.t('marketplace.verifyTheResultsBeforeStartingLiveMonitoring')} />
            <Action label={props.t('marketplace.monitorTheseResults')} disabled={unavailable()} onPress={() => liveCommand('monitor-filter')} />
            <Action label={props.t('common.cancel')} onPress={() => monitorSubmitted.set(false)} />
          </View>
        </If>
        <If when={legend()}><AffixLegend t={props.t} /></If>
        <If when={!!navigationFailure()}><Caption value={navigationFailure()} /></If>
        <If when={__SUPERPOE_NSH_WINDOWS__ && !!state() && !state()?.ready && !busy()}>
          <Action label={props.t('marketplace.recreateBrowser')} disabled={locked()} onPress={() => pane()?.command('recover-browser', null)} />
        </If>
        <Scroll horizontal style={{ flexShrink: 0 }} contentStyle={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Action label={props.t('marketplace.marketplaceShortcuts')} selected={shortcutsOpen() || panel() === 'filters'} disabled={locked()} onPress={() => {
            if (shortcutsOpen() || panel() === 'filters') { cancelInitialFilters(); panel.set(null) }
            else showShortcutPanel()
          }} />
          <Action label={props.t('marketplace.advancedFilters')} selected={panel() === 'filters'} disabled={unavailable() || panel() === 'filters'} onPress={showFilters} />
          <Action label={props.t('marketplace.saveCurrentSearch')} disabled={unavailable()} onPress={() => pane()?.command('save-search', null)} />
          <Action label={props.t('marketplace.restoreSavedSearch')} disabled={unavailable()} onPress={() => pane()?.command('restore-search', null)} />
          <Action label={props.t('marketplace.savedSearches')} selected={panel() === 'searches'} disabled={unavailable()} onPress={showSavedSearches} />
          <If when={state()?.state === 'search-conditions-unavailable'}>
            <Action label={props.t('marketplace.saveResultCodeOnly')}
              disabled={unavailable()} onPress={() => pane()?.command('save-search-code', null)} />
          </If>
          <Action label={props.t('marketplace.readCurrentListings')} selected={panel() === 'listings'} disabled={unavailable()} onPress={readListings} />
          <Action label={props.t('marketplace.equipmentLibrary')} selected={panel() === 'favorites'} disabled={unavailable()} onPress={showFavorites} />
          <Action label={props.t('common.priceCheck')} selected={panel() === 'price'} disabled={unavailable()} onPress={showPriceCheck} />
          <Action label={props.t('marketplace.liveMonitoring')}
            selected={panel() === 'live'} disabled={unavailable()} onPress={() => { choosingLiveSearch.set(false); panel.set('live'); liveCommand('live-read') }} />
          <Action label={props.t('marketplace.opportunityHistory')}
            selected={panel() === 'opportunity-history'} disabled={unavailable()} onPress={() => { panel.set('opportunity-history'); liveCommand('live-read') }} />
          <If when={__SUPERPOE_NSH_WINDOWS__}>
            <Action label={props.t('marketplace.clearDiskCache')} disabled={unavailable()} onPress={() => pane()?.command('clear-cache', null)} />
            <Action label={props.t('marketplace.resetSiteDataProgress')} disabled={unavailable()} onPress={() => { confirm.set(false); confirmReset.set(!confirmReset()) }} />
          </If>
          <Action label={props.t('marketplace.clearThisRealmProgress')} disabled={unavailable()} onPress={() => { confirmReset.set(false); confirm.set(!confirm()) }} />
        </Scroll>
        <Caption value={priceResult()?.category && state()?.state === 'price-ready'
          ? props.t('marketplace.verifiedPricesForMatchingItems')
          : statusLabel(state()?.state, props.t, !!priceResult()?.name)} />
        <If when={confirm()}>
          <View style={row}>
            <Caption value={props.t('marketplace.signOutAndClearSiteDataForThisRealmOnly')} />
            <Action label={props.t('marketplace.confirmRealmClear')} disabled={unavailable()} onPress={clearRealm} />
            <Action label={props.t('marketplace.cancelRealmClear')} onPress={() => confirm.set(false)} />
          </View>
        </If>
        <If when={confirmReset()}>
          <View style={row}>
            <Caption value={props.t('marketplace.clearThisRealmSiteStorageAndCacheWhile')} />
            <Action label={props.t('marketplace.confirmReset')} disabled={unavailable()} onPress={resetBrowser} />
            <Action label={props.t('marketplace.cancelReset')} onPress={() => confirmReset.set(false)} />
          </View>
        </If>
      </View>
    </If>
    <View style={props.visible ? { flex: 1, minHeight: 0, gap: 8, flexDirection: width() < 800 ? 'column' : 'row' } : { height: 0 }}>
      <View style={monitoring() ? { width: 0, height: 0 } : { flex: 1, minWidth: 0, minHeight: 0 }}>
        <If when={retained('cn')}><China affixLabels={affixLabels()} shown={shown('cn')} tradeActive={props.trading && realm() === 'cn'} ref={(view) => { panes.cn = view }} onPriceLeagues={receivePriceLeagues} onNavigation={receiveNavigation} onStatus={receive} onFilterView={receiveFilter} onListingOptions={receiveListings} onFavorites={receiveFavorites} onSavedSearches={receiveSavedSearches} onPriceResult={receivePrices} onPriceAffixDraft={receivePriceAffixes} onFavoritePriceDraft={receiveFavoritePriceDraft} onFindBetterResult={receiveFindBetter} onLiveState={receiveLive} style={shown('cn') ? { flex: 1 } : { height: 0 }} /></If>
        <If when={retained('global')}><Global affixLabels={affixLabels()} shown={shown('global')} tradeActive={props.trading && realm() === 'global'} ref={(view) => { panes.global = view }} onPriceLeagues={receivePriceLeagues} onNavigation={receiveNavigation} onStatus={receive} onFilterView={receiveFilter} onListingOptions={receiveListings} onFavorites={receiveFavorites} onSavedSearches={receiveSavedSearches} onPriceResult={receivePrices} onPriceAffixDraft={receivePriceAffixes} onFavoritePriceDraft={receiveFavoritePriceDraft} onFindBetterResult={receiveFindBetter} onLiveState={receiveLive} style={shown('global') ? { flex: 1 } : { height: 0 }} /></If>
      </View>
      <If when={props.visible && panel() !== null && (!__SUPERPOE_NSH_WINDOWS__ || !isTrade())}>
        <If when={!monitoring() && width() >= 800}>
          <View role="adjustable" focusable captureKeys={['left', 'right']} accessibilityLabel={props.t('marketplace.panelWidth')}
            accessibilityValue={{ min: 30, max: 75, now: panelPercent() }} style={{ width: 10, cursor: 'col-resize', backgroundColor: '#202020' }}
            hoverStyle={{ backgroundColor: '#626262' }} onKeyDown={({ key }) => { if (key === 'ArrowLeft' || key === 'ArrowRight') resize(panelPercent() + (key === 'ArrowLeft' ? 2 : -2)) }}
            onStartShouldSetResponder={event => { start = { id: event.identifier, x: event.pageX, percent: panelPercent() }; return true }}
            onResponderMove={event => { if (start?.id === event.identifier) resize(start.percent + 100 * (start.x - event.pageX) / interfaceScale() / width()) }}
            onResponderRelease={() => { start = undefined }} onResponderTerminate={() => { start = undefined }} />
        </If>
        <View style={{ flex: monitoring() ? 1 : undefined, width: monitoring() || width() < 800 ? '100%' : width() * panelPercent() / 100,
          height: !monitoring() && width() < 800 ? (panel() === 'filters' ? '80%' : '45%') : undefined,
          minHeight: 0, borderWidth: 1, borderColor: '#333333', backgroundColor: '#101010' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10, paddingVertical: 7, borderBottomWidth: 1, borderColor: '#333333', backgroundColor: '#202020' }}>
            <If when={shortcutsOpen() || panel() === 'filters'} else={<Text style={{ color: '#e3cc9d', fontSize: 15 }}>{panelTitle()}</Text>}>
              <Scroll horizontal accessibilityLabel={panelTitle()} style={{ flex: 1, minWidth: 0, height: 32 }} contentStyle={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <Action label={props.t('marketplace.marketplace')} selected={panel() === 'listings' || panel() === 'filters'} disabled={unavailable()} onPress={readListings} />
                <Action label={props.t('marketplace.equipmentFavorites')} selected={panel() === 'favorites'} disabled={unavailable()} onPress={showFavorites} />
                <Action label={props.t('marketplace.searchFavorites')} selected={panel() === 'searches'} disabled={unavailable()} onPress={showSavedSearches} />
              </Scroll>
            </If>
            <Command compact icon="X" label={props.t('marketplace.closePanel')} onPress={() => {
              if (panel() === 'price') setPriceResult(null)
              if (panel() === 'filters') panel.set(shortcutTab())
              else { cancelInitialFilters(); panel.set(null) }
            }} />
          </View>
          <If when={panel() === 'filters'}>
            <MarketFilterPanel t={props.t} language={props.language} locked={unavailable()} reply={filterReply()} send={sendFilter} canMonitor={__SUPERPOE_NSH_WINDOWS__}
              initialTab={filterTab} onTab={next => { filterTab = next }} close={() => panel.set(shortcutTab())} />
          </If>
          <If when={panel() !== 'filters'}>
          <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: 8, padding: 10 }}>
        <If when={monitoring()}>
          <View style={{ flexDirection: width() > 920 ? 'row' : 'column', gap: 12 }}>
            <If when={panel() === 'live'}><View style={{ flex: width() > 920 ? 1 : undefined, minWidth: 0 }}>
              <MarketLivePanel t={props.t} alerts={props.alerts} state={live()} unavailable={unavailable()} command={liveCommand} chooseSearch={chooseLiveSearch} />
            </View></If>
            <View style={{ flex: width() > 920 ? 1 : undefined, minWidth: 0 }}>
              <MarketOpportunityHistory t={props.t} state={live()} unavailable={unavailable()}
                onVisit={(targetId, opportunityId) => pane()?.command('visit-live-opportunity', { targetId, opportunityId })} />
            </View>
          </View>
        </If>
        <If when={panel() === 'searches' && savedSearches() !== null}>
          <MarketSavedSearches t={props.t} library={savedSearches()!} locked={locked()} restoreUnavailable={unavailable()} onUpdated={receiveSavedSearches}
            onRestore={(searchRealm, { league, id }) => pane()?.command('restore-search', { realm: searchRealm, league, id })}
            onRefreshCode={(searchRealm, { league, id }) => pane()?.command('refresh-search-code', { realm: searchRealm, league, id })}
            onReplace={(searchRealm, { league, id, revision }) => pane()?.command('replace-search', { realm: searchRealm, league, id, revision })} />
        </If>
        <If when={panel() === 'live' && choosingLiveSearch() && savedSearches()?.searches.length === 0}>
          <Caption value={statusLabel('no-saved-search', props.t)} />
        </If>
        <If when={panel() === 'live' && choosingLiveSearch() && (savedSearches()?.searches.length ?? 0) > 0}>
          <List each={savedSearches()?.searches ?? []} keyExtractor={(item: SavedSearchSummary) => JSON.stringify([item.league, item.id])} estimatedItemSize={42} style={{ height: 128 }}>
            {(item: () => SavedSearchSummary) => <View style={row}>
              <Action label={savedSearchLabel(item(), props.t)}
                disabled={unavailable() || !item().hasConditions} onPress={() => {
                  const { league, id } = item()
                  pane()?.command('live-create', { realm: realm(), league, id })
                  choosingLiveSearch.set(false)
                }} />
            </View>}
          </List>
        </If>
        <If when={panel() === 'listings'}>
          <Action label={props.t('marketplace.showEnhancedFilters')} disabled={unavailable()} onPress={showFilters} />
          <View style={row}>
            <Action label={props.t('common.search')} disabled={unavailable()} onPress={() => shortcutFilter('search')} />
            <If when={__SUPERPOE_NSH_WINDOWS__}><Action label={props.t('marketplace.liveMonitor')} disabled={unavailable()} onPress={() => sendFilter({ action: 'monitor' })} /></If>
            <Action label={props.t('common.clearFilters')} disabled={unavailable()} onPress={() => shortcutFilter('clear')} />
            <Action label={props.t('marketplace.favoriteCurrentSearch')} disabled={unavailable()} onPress={saveShortcutSearch} />
          </View>
          <View style={row}>
            <Text style={{ color: '#e3cc9d', fontSize: 15 }}>{props.t('marketplace.itemsOnThisPage') + ' · ' + listings().length}</Text>
            <Action label={props.t('marketplace.refreshListings')} disabled={unavailable()} onPress={readListings} />
          </View>
          <If when={!listings().length}>
            <Caption value={state()?.state === 'reading-listings'
              ? props.t('marketplace.readingListingsProgress')
              : !listingsRequested()
                ? __SUPERPOE_NSH_WINDOWS__
                  ? props.t('marketplace.listingsAppearHereWhenSearchResultsLoad')
                  : props.t('marketplace.openASearchResultPageAndRefreshToReadItsListings')
                : props.t('marketplace.noListingsHaveBeenReadCheckTheCurrentResult')} />
          </If>
          <If when={listings().length > 0}>
            <Caption value={__SUPERPOE_NSH_WINDOWS__
              ? props.t('marketplace.selectAListingToLocateItSavingVerifiesItAgain')
              : props.t('marketplace.refreshAfterThePageChangesListingsAre')} />
          </If>
          <If when={listings().length > 0}>
            <List each={listings()} keyExtractor={(item: ListingOption) => item.listingId} estimatedItemSize={126} style={{ height: 360 }}>
              {(item: () => ListingOption) => <View style={{ marginBottom: 6, padding: 7, gap: 5, backgroundColor: '#161616', borderWidth: 1,
                borderRadius: 12, borderColor: selectedListing() === item().listingId ? '#909090' : '#262626' }}>
                <Button accessibilityLabel={props.t('marketplace.locateListing') + ' #' + item().position}
                  disabled={unavailable()} selected={selectedListing() === item().listingId}
                  onPress={() => { selectedListing.set(item().listingId); pane()?.command('focus-listing', item().listingId) }}
                  style={{ gap: 4, padding: 4 }} hoverStyle={{ backgroundColor: '#202020' }} focusVisibleStyle={{ outlineWidth: 1, outlineColor: '#f1f1f1' }}>
                  <Text style={{ color: '#f1f1f1', fontSize: 14, numberOfLines: 2 }}>{'#' + item().position + '  ' +
                    (marketItem(props.t, item().preview?.name, item().preview?.baseType) || item().listingId)}</Text>
                  {(item().preview?.mods ?? []).map(mod => {
                    const description = () => marketModifierDescription(props.language, mod)
                    return <View style={{ gap: 2 }}>
                      <Text style={{ color: '#95ace2', fontSize: 12 }}>{marketModifier(props.t, mod)}</Text>
                      <If when={description()}><Text style={{ color: '#bababa', fontSize: 12 }}>{description()}</Text></If>
                    </View>
                  })}
                </Button>
                <View style={{ ...row, justifyContent: 'space-between' }}>
                  <Text style={{ color: '#e6bf78', fontSize: 14, flex: 1, numberOfLines: 1 }}>{marketQuote(props.t, item().preview?.price ?? '')}</Text>
                  <Action label={props.t('marketplace.favorite')} disabled={unavailable()} onPress={() => pane()?.command('favorite-listing', item().listingId)} />
                </View>
              </View>}
            </List>
          </If>
        </If>
        <If when={panel() === 'favorites' && currentFavorites() !== null}>
          <MarketFavoriteLibrary t={props.t} library={currentFavorites()!} locked={locked()} priceUnavailable={unavailable()}
            onPriceCheck={(listingId) => pane()?.command('price-draft-from-favorite', listingId)}
            onFavoriteDeleted={(deletedRealm, listingId) => {
              if (__SUPERPOE_NSH_WINDOWS__ && realm() === deletedRealm) pane()?.command('favorite-deleted', listingId)
            }} />
        </If>
        <If when={!__SUPERPOE_NSH_WINDOWS__ && isTrade()}><TradeContent /></If>
          </Scroll>
          </If>
        </View>
      </If>
    </View>
  </View>
}
