import { currentWindow, Window } from 'nsh/desktop'
import { Button } from 'nsh/base'
import { interfaceScale } from './interfaceScale'
import type { QueueCommand } from './MarketOpportunityWindow'
import type { AffixTierLabels } from '@/engine/marketAffixTierDisplay'
import { MARKET_AFFIX_TIER_PALETTE } from '@/engine/marketAffixTierPalette'
import { listingSeller, listingTime, matchesPriceDraft, priceItemLabel, priceResultForAgent, type VerifiedPriceResult } from './agentTrade'
import { cleanup, computed, effect, host, List, nativeComponent, Scroll, signal, Text, View, type NativeComponentRef } from 'nsh'
import type { MarketRealm } from '@/types/market'
import type { Language } from '@/i18n/translationLoader'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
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
interface BrowserProps { tradeActive: boolean; shown: boolean; affixLabels: AffixTierLabels }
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
      <Caption color={palette[4].color} value={props.t('Prefix', '前缀', '前綴', '접두') + ' T4 T5'} />
      <Caption color={palette[4].color} value="[57—66]" />
      <Caption color={palette[5].color} value="[159—178]" />
      <Caption value={props.t('Roll ranges follow the order of the tiers in the badge.', '数值范围从左到右对应徽章里的各个等级。', '數值範圍從左到右對應徽章裡的各個等級。', '수치 범위는 배지의 등급 순서대로 표시됩니다.')} />
    </View>
  </View>
}

function statusLabel(state: StatusCode | undefined, t: Translate, namedUnique = false): string {
  switch (state) {
    case 'filter-monitor-created': return t('Monitoring target created. Check its connection below.', '已添加监控目标，请查看连接状态。', '已新增監控目標，請查看連線狀態。', '감시 대상이 추가되었습니다. 연결을 확인하세요.')
    case 'filter-monitor-failed': return t('Could not save the monitoring target.', '无法保存监控目标。', '無法儲存監控目標。', '감시 대상을 저장하지 못했습니다.')
    case 'filter-ready': return t('Official filters synced.', '官网筛选已同步。', '官網篩選已同步。', '공식 필터를 동기화했습니다.')
    case 'filter-updating': return t('Updating official filters…', '正在同步官网筛选…', '正在同步官網篩選…', '공식 필터 동기화 중…')
    case 'filter-submitted': return t('Search submitted on the marketplace.', '已在官网集市提交搜索。', '已在官網市集送出搜尋。', '거래소에서 검색을 요청했습니다.')
    case 'filter-unavailable': return t('Open the official search form and refresh filters.', '请打开官网搜索表单后刷新筛选。', '請開啟官網搜尋表單後重新整理篩選。', '공식 검색 양식을 열고 필터를 새로고침하세요.')
    case 'filter-rejected': return t('The form could not confirm this action. Refresh filters and try again.', '官网表单未确认此操作，请刷新筛选后重试。', '官網表單未確認此操作，請重新整理篩選後重試。', '공식 양식에서 확인하지 못했습니다. 필터를 새로고침하세요.')
    case 'ready': return t('Marketplace browser ready. Sign in on the official website.', '集市浏览器已就绪。请在官方网页登录。', '市集瀏覽器已就緒。請在官方網頁登入。', '거래소 브라우저가 준비되었습니다. 공식 웹사이트에서 로그인하세요.')
    case 'unavailable': return t('The marketplace browser could not start.', '无法启动集市浏览器。', '無法啟動市集瀏覽器。', '거래소 브라우저를 시작할 수 없습니다.')
    case 'browser-failed': return t('Marketplace browser stopped. Recreate it to try again.', '集市浏览器已停止，可重新创建后重试。', '市集瀏覽器已停止，可重新建立後重試。', '거래소 브라우저가 중지되었습니다. 다시 생성해 보세요.')
    case 'recovering': return t('Starting this realm’s browser…', '正在启动本区浏览器…', '正在啟動本區瀏覽器…', '이 서버의 브라우저를 시작하는 중…')
    case 'resetting': return t('Resetting this realm’s site data…', '正在重置本区站点数据…', '正在重設本區網站資料…', '이 서버의 사이트 데이터를 초기화하는 중…')
    case 'reset-complete': return t('Site data reset; returning to the marketplace.', '站点数据已重置，正在返回集市。', '網站資料已重設，正在返回市集。', '사이트 데이터를 초기화하고 거래소로 돌아갑니다.')
    case 'reset-failed': return t('Could not confirm the reset. Please retry.', '未能确认重置完成，请重试。', '未能確認重設完成，請重試。', '초기화를 확인하지 못했습니다. 다시 시도하세요.')
    case 'popup-active': return t('Close the existing login popup first.', '请先关闭现有登录弹窗。', '請先關閉現有登入彈出視窗。', '기존 로그인 팝업을 먼저 닫으세요.')
    case 'popup-failed': return t('The login popup could not start.', '无法打开登录弹窗。', '無法開啟登入彈出視窗。', '로그인 팝업을 열 수 없습니다.')
    case 'external-failed': return t('Could not open this marketplace page in the browser.', '无法在系统浏览器打开当前集市页面。', '無法在系統瀏覽器開啟目前市集頁面。', '브라우저에서 현재 거래소 페이지를 열 수 없습니다.')
    case 'navigation-failed': return t('Could not navigate the official page.', '无法打开官方页面。', '無法開啟官方頁面。', '공식 페이지로 이동할 수 없습니다.')
    case 'cache-clearing': return t('Clearing this realm’s disk cache…', '正在清理本区磁盘缓存…', '正在清理本區磁碟快取…', '이 서버의 디스크 캐시를 지우는 중…')
    case 'cache-cleared': return t('Disk cache cleared; the page is reloading.', '磁盘缓存已清理，正在刷新页面。', '磁碟快取已清理，正在重新載入頁面。', '디스크 캐시를 지우고 페이지를 새로고침합니다.')
    case 'cache-clear-failed': return t('Could not clear the disk cache or reload. Please retry.', '磁盘缓存清理或页面刷新失败，请重试。', '磁碟快取清理或頁面重新載入失敗，請重試。', '디스크 캐시 삭제 또는 새로고침에 실패했습니다. 다시 시도하세요.')
    case 'clearing': return t('Clearing this realm…', '正在清理本区…', '正在清理本區…', '이 서버의 데이터를 지우는 중…')
    case 'cleared': return t('Cleared this realm’s session.', '已清理本区会话。', '已清理本區工作階段。', '이 서버의 세션을 지웠습니다.')
    case 'clear-failed': return t('Could not clear this realm. Retry to confirm the session is cleared.', '未能确认本区已清理，请重试。', '未能確認本區已清理，請重試。', '이 서버를 지우지 못했습니다. 다시 시도하세요.')
    case 'search-conditions-unavailable':
    case 'no-captured-search': return t('Run a search on the marketplace first, then save its results page.', '请先在官网运行搜索，再保存当前结果页。', '請先在官網執行搜尋，再儲存目前結果頁。', '거래소에서 검색한 후 결과 페이지를 저장하세요.')
    case 'search-saved': return t('Saved search for this realm.', '已保存本区搜索。', '已儲存本區搜尋。', '이 서버의 검색을 저장했습니다.')
    case 'search-code-opened': return t('Opening the saved results. Run the search again to save its filters.', '正在打开已保存的结果页，重新搜索后可保存筛选条件。', '正在開啟已儲存的結果頁，重新搜尋後可儲存篩選條件。', '저장한 결과를 여는 중입니다. 검색을 다시 실행하면 필터를 저장할 수 있습니다.')
    case 'search-code-only': return t('Only the code was saved. Run the search again on the official marketplace, then choose Save current search.', '只有搜索码。请在官网集市重新执行搜索，再点「保存当前搜索」。', '只有搜尋碼。請在官網市集重新執行搜尋，再選「儲存目前搜尋」。', '코드만 저장되어 있습니다. 공식 거래소에서 검색을 다시 실행한 다음 현재 검색 저장을 선택하세요.')
    case 'search-code-saved': return t('Saved the marketplace result code.', '已保存集市结果页的搜索码。', '已儲存市集結果頁的搜尋碼。', '거래소 결과의 검색 코드를 저장했습니다.')
    case 'search-code-refreshed': return t('Saved search code refreshed.', '已更新保存的搜索码。', '已更新儲存的搜尋碼。', '저장된 검색 코드를 갱신했습니다.')
    case 'search-replaced': return t('Saved search conditions updated.', '已更新保存的搜索条件。', '已更新儲存的搜尋條件。', '저장된 검색 조건을 업데이트했습니다.')
    case 'search-replaced-code-only': return t('Saved search updated with the result code only.', '已更新为当前搜索码，未保存查询条件。', '已更新為目前搜尋碼，未儲存查詢條件。', '현재 결과 코드만 저장했습니다.')
    case 'replace-search-failed': return t('Could not update the saved search. Check for a duplicate or reopen the search and try again.',
      '无法更新保存的搜索。请检查是否已收藏当前搜索，或重新打开目标后重试。',
      '無法更新儲存的搜尋。請檢查是否已收藏目前搜尋，或重新開啟目標後再試。',
      '저장된 검색을 업데이트할 수 없습니다. 중복을 확인하거나 검색을 다시 열어 시도하세요.')
    case 'refresh-search-code-failed': return t('Could not update the saved search code. Check the saved search and try again.', '无法更新保存的搜索码，请核对已保存搜索后重试。', '無法更新已儲存的搜尋碼，請核對已儲存的搜尋後重試。', '저장된 검색 코드를 갱신할 수 없습니다. 저장된 검색을 확인한 후 다시 시도하세요.')
    case 'save-search-failed': return t('Could not save the marketplace search.', '无法保存集市搜索。', '無法儲存市集搜尋。', '거래소 검색을 저장할 수 없습니다.')
    case 'no-saved-search': return t('No usable saved search for this realm.', '本区没有可恢复的搜索。', '本區沒有可還原的搜尋。', '이 서버에 복원할 검색이 없습니다.')
    case 'saved-search-list-failed': return t('Could not read this realm’s saved searches.', '无法读取本区已保存搜索。', '無法讀取本區已儲存搜尋。', '이 서버의 저장된 검색을 읽을 수 없습니다.')
    case 'restore-page': return t('Open this realm’s marketplace to restore its search.', '请在本区集市页面恢复搜索。', '請在本區市集頁面還原搜尋。', '이 서버의 거래소에서 검색을 복원하세요.')
    case 'restoring-search': return t('Restoring this realm’s search…', '正在恢复本区搜索…', '正在還原本區搜尋…', '이 서버의 검색을 복원하는 중…')
    case 'restore-search-failed': return t('Search request failed. Check the official page and sign-in.', '搜索请求失败，请检查官网页面和登录状态。', '搜尋請求失敗，請檢查官網頁面和登入狀態。', '검색 요청에 실패했습니다. 공식 페이지와 로그인 상태를 확인하세요.')
    case 'restore-fetch-failed': return t('Search succeeded, but Fetch did not verify a listing.', '搜索成功，但 Fetch 未能核实挂单。', '搜尋成功，但 Fetch 未能核實刊登項目。', '검색은 성공했지만 Fetch에서 매물을 확인하지 못했습니다.')
    case 'visiting-hideout': return t('Rechecking this listing…', '正在重新核验该挂单…', '正在重新核實該刊登項目…', '이 매물을 다시 확인하는 중…')
    case 'hideout-sent': return t('Hideout request sent.', '已发送藏身处请求。', '已送出藏身處請求。', '은신처 요청을 보냈습니다.')
    case 'hideout-unavailable': return t('The listing could not be verified. It may no longer be available.', '未能核验该挂单，可能已被其他玩家抢先。', '未能核實該刊登項目，可能已被其他玩家搶先。', '매물을 확인하지 못했습니다. 더 이상 이용할 수 없을 수 있습니다.')
    case 'hideout-game-offline': return t('Open the game and enter a hideout, then try again.', '请打开游戏并进入藏身处后重试。', '請開啟遊戲並進入藏身處後再試。', '게임을 열고 은신처에 들어간 뒤 다시 시도하세요.')
    case 'hideout-auth-required': return t('Sign in to this marketplace and try again.', '请登录本区集市后重试。', '請登入本區市集後再試。', '이 서버의 거래소에 로그인한 뒤 다시 시도하세요.')
    case 'hideout-rate-limited': return t('The marketplace limited this request. Try again later.', '集市限制了本次请求，请稍后重试。', '市集限制了本次請求，請稍後再試。', '거래소에서 이 요청을 제한했습니다. 나중에 다시 시도하세요.')
    case 'hideout-verify-failed': return t('The listing could not be rechecked. Try again.', '未能重新核验挂单，请重试。', '未能重新核實刊登項目，請再試。', '매물을 다시 확인하지 못했습니다. 다시 시도하세요.')
    case 'hideout-unconfirmed': return t('Could not confirm the hideout request. Check the game.', '未能确认藏身处请求结果，请检查游戏。', '未能確認藏身處請求結果，請查看遊戲。', '은신처 요청을 확인하지 못했습니다. 게임을 확인하세요.')
    case 'price-hideout-stale': return t('Run the price check again to visit this listing.', '请重新查价后再前往此挂单的藏身处。', '請重新查價後再前往此刊登的藏身處。', '가격을 다시 확인한 후 이 매물의 은신처로 이동하세요.')
    case 'find-better-hideout-stale': return t('This candidate can no longer be used for a hideout request.', '此候选已无法用于发送藏身处请求。', '此候選已無法用於送出藏身處請求。', '이 후보로 더 이상 은신처 요청을 보낼 수 없습니다.')
    case 'hideout-selection-unavailable': return t('This opportunity can no longer be used for a hideout request.', '此机会已无法用于发送藏身处请求。', '此機會已無法用於送出藏身處請求。', '이 기회로 더 이상 은신처 요청을 보낼 수 없습니다.')
    case 'hideout-wrong-client': return t('The running game client belongs to the other realm.', '正在运行的游戏客户端属于另一服。', '正在執行的遊戲客戶端屬於另一伺服器。', '실행 중인 게임 클라이언트가 다른 서버에 속합니다.')
    case 'restored': return t('Search restored. Fetch verified one listing.', '已恢复搜索，Fetch 已核实一条挂单。', '已還原搜尋，Fetch 已核實一筆刊登項目。', '검색을 복원했고 Fetch로 매물 하나를 확인했습니다.')
    case 'restored-empty': return t('Search restored with no matching listings.', '已恢复搜索，没有匹配挂单。', '已還原搜尋，沒有符合的刊登項目。', '검색을 복원했으며 일치하는 매물이 없습니다.')
    case 'favorite-page': return t('Read listings from the current results page first.', '请先读取当前搜索结果页。', '請先讀取目前搜尋結果頁。', '먼저 현재 검색 결과 페이지를 읽으세요.')
    case 'reading-listings': return t('Reading listing references…', '正在读取挂单引用…', '正在讀取刊登參照…', '매물 참조를 읽는 중…')
    case 'listing-options': return t('Select a card to locate it on the results page.', '点击挂单卡片可在官网结果页定位。', '點擊刊登卡片可在官網結果頁定位。', '카드를 선택해 결과 페이지에서 매물을 찾으세요.')
    case 'listing-focused': return t('Listing located.', '已定位挂单。', '已定位刊登。', '매물을 찾았습니다.')
    case 'favorite-no-listings': return t('No eligible listings on this page.', '此页没有可收藏的挂单。', '此頁沒有可收藏的刊登項目。', '이 페이지에 저장할 수 있는 매물이 없습니다.')
    case 'favorite-fetching': return t('Verifying this listing with the official marketplace…', '正在通过官方集市核验挂单…', '正在透過官方市集核實刊登項目…', '공식 거래소에서 매물을 확인하는 중…')
    case 'favorite-normalizing': return t('Normalizing the verified listing with PoB…', '正在用 PoB 规范化已核验挂单…', '正在用 PoB 正規化已核實刊登…', '확인된 매물을 PoB로 정규화하는 중…')
    case 'favorite-normalized': return t('Saved as a normalized PoB item.', '已保存为规范化的 PoB 装备。', '已儲存為正規化的 PoB 裝備。', '정규화된 PoB 장비로 저장했습니다.')
    case 'favorite-saved': return t('Verified listing saved; PoB conversion is pending.', '已保存核验来源，待转换为 PoB 装备。', '已儲存核實來源，待轉換為 PoB 裝備。', '확인된 매물을 저장했습니다. PoB 변환 대기 중입니다.')
    case 'favorite-fetch-failed': return t('The official Fetch could not verify this listing.', '官方 Fetch 未能核验这条挂单。', '官方 Fetch 未能核實此刊登項目。', '공식 Fetch로 이 매물을 확인할 수 없습니다.')
    case 'favorite-write-failed': return t('Could not write the equipment library.', '无法写入装备仓库。', '無法寫入裝備庫。', '장비 보관함에 저장할 수 없습니다.')
    case 'favorite-read-failed': return t('Could not read the equipment library.', '无法读取装备仓库。', '無法讀取裝備庫。', '장비 보관함을 읽을 수 없습니다.')
    case 'favorite-source-unavailable': return t('The saved marketplace source is no longer available.', '已保存的集市来源不可用。', '已儲存的市集來源無法使用。', '저장된 거래소 출처를 사용할 수 없습니다.')
    case 'favorite-source-opened': return t('Opening the saved marketplace results.', '正在打开已保存的集市结果。', '正在開啟已儲存的市集結果。', '저장된 거래소 결과를 여는 중입니다.')
    case 'price-favorite-stale': return t('Run the price check again to favorite this listing.', '请重新查价后再收藏这条挂单。', '請重新查價後再收藏這筆刊登。', '이 매물을 저장하려면 가격을 다시 확인하세요.')
    case 'find-better-favorite-stale': return t('Search weighted candidates again to save this listing.', '请重新搜索加权候选后再收藏这条挂单。', '請重新搜尋加權候選後再收藏這筆刊登。', '이 매물을 저장하려면 가중 후보를 다시 검색하세요.')
    case 'price-market-stale': return t('Run the price check again to open this listing in Market.', '请重新查价后再在集市打开这条挂单。', '請重新查價後再在市集開啟這筆刊登。', '거래소에서 이 매물을 열려면 가격을 다시 확인하세요.')
    case 'find-better-market-stale': return t('Search weighted candidates again to open this listing in Market.', '请重新搜索加权候选后再在集市打开这条挂单。', '請重新搜尋加權候選後再在市集開啟這筆刊登。', '거래소에서 이 매물을 열려면 가중 후보를 다시 검색하세요.')
    case 'price-market-open-failed': return t('Could not open the search in Market.', '无法在集市打开这次搜索。', '無法在市集開啟這次搜尋。', '거래소에서 이 검색을 열 수 없습니다.')
    case 'find-better-market-opened':
    case 'price-market-opened': return t('Opening the result page in Market.', '正在集市打开结果页。', '正在市集開啟結果頁。', '거래소에서 결과 페이지를 여는 중입니다.')
    case 'find-better-searching': return t('Searching this realm for weighted candidates…', '正在本区查找加权候选…', '正在本區尋找加權候選…', '이 서버에서 가중 후보를 검색 중…')
    case 'find-better-invalid-league': return t('The candidate league is not available in this realm.', '本区没有该候选赛季。', '本區沒有該候選賽季。', '이 서버에 해당 후보 리그가 없습니다.')
    case 'find-better-failed': return t('Could not verify the weighted candidate search.', '未能核验加权候选搜索。', '未能核實加權候選搜尋。', '가중 후보 검색을 확인하지 못했습니다.')
    case 'find-better-ready': return t('Weighted candidate search complete.', '加权候选搜索已完成。', '加權候選搜尋已完成。', '가중 후보 검색을 완료했습니다.')
    case 'find-better-fetching-page': return t('Fetching the next candidate page…', '正在读取下一页候选…', '正在讀取下一頁候選…', '다음 후보 페이지를 불러오는 중…')
    case 'find-better-page-failed': return t('Could not load the next candidate page. Retry or search again.', '无法读取下一页候选，请重试或重新搜索。', '無法讀取下一頁候選，請重試或重新搜尋。', '다음 후보 페이지를 불러오지 못했습니다. 다시 시도하거나 검색하세요.')
    case 'price-wrong-realm': return t('Price check rejected: the draft belongs to another realm.', '已拒绝查价：草稿属于另一服。', '已拒絕查價：草稿屬於另一區服。', '가격 확인 거부: 다른 서버의 초안입니다.')
    case 'price-invalid-item': return t('PoB could not parse this equipment text.', 'PoB 无法解析这段装备文本。', 'PoB 無法解析這段裝備文字。', 'PoB에서 장비 텍스트를 읽을 수 없습니다.')
    case 'price-invalid-trade-filters': return t('The price or listing time filters are invalid.', '价格或上架时间筛选无效。', '價格或上架時間篩選無效。', '가격 또는 등록 기간 필터가 올바르지 않습니다.')
    case 'price-unsupported-item': return t('This item is not supported for base-price checks in this realm.', '此物品暂不支持在本区按底材查价。', '此物品暫不支援在本區按基底查價。', '이 서버의 베이스 가격 확인에서 지원하지 않는 아이템입니다.')
    case 'price-unique-unverified': return t('Could not verify the identified unique name and base in this realm.', '无法在本区核对已鉴定传奇的名称和底材。', '無法在本區核對已鑑定傳奇的名稱與基底。', '현재 서버에서 감정된 고유 아이템의 이름과 베이스를 확인할 수 없습니다.')
    case 'price-invalid-league': return t('This league is not available in the current realm.', '当前区服没有这个赛季。', '目前區服沒有此賽季。', '현재 서버에 해당 리그가 없습니다.')
    case 'price-page-stale': return t('This price page expired. Search again.', '报价页已失效，请重新查询。', '報價頁已失效，請重新查詢。', '가격 페이지가 만료되었습니다. 다시 검색하세요.')
    case 'price-page': return t('Open the current realm’s marketplace before checking prices.', '请先打开本区集市页面。', '請先開啟本區市集頁面。', '가격을 확인하려면 현재 서버의 거래소를 여세요.')
    case 'price-parsing': return t('Parsing the equipment with PoB…', '正在用 PoB 解析装备…', '正在用 PoB 解析裝備…', 'PoB로 장비를 읽는 중…')
    case 'price-searching': return t('Checking the league and fetching official prices…', '正在校验赛季并获取官方挂单报价…', '正在核對賽季並取得官方刊登價格…', '리그를 확인하고 공식 매물 가격을 가져오는 중…')
    case 'price-leagues-failed': return t('Could not load this realm’s leagues.', '无法读取本区赛季列表。', '無法讀取本區賽季清單。', '이 서버의 리그를 불러올 수 없습니다.')
    case 'price-items-failed': return t('Could not verify this realm’s base item catalog.', '无法校验本区底材目录。', '無法驗證本區基底目錄。', '이 서버의 베이스 목록을 확인할 수 없습니다.')
    case 'price-search-failed': return t('Price Search failed. Check the official marketplace and sign-in.', '查价搜索失败，请检查官网页面和登录状态。', '查價搜尋失敗，請檢查官網頁面與登入狀態。', '가격 검색에 실패했습니다. 공식 거래소와 로그인 상태를 확인하세요.')
    case 'price-fetch-failed': return t('Fetch returned no verifiable prices for this search.', 'Fetch 未返回可核验的挂单报价。', 'Fetch 未傳回可核實的刊登價格。', 'Fetch에서 확인 가능한 매물 가격을 반환하지 않았습니다.')
    case 'price-empty': return namedUnique
      ? t('No listings matched this unique name and base.', '没有匹配此传奇名称和底材的挂单。', '沒有符合此傳奇名稱與基底的刊登。', '이 고유 아이템의 이름과 베이스에 일치하는 매물이 없습니다.')
      : t('No listings matched the base item and rarity.', '没有匹配底材和稀有度的挂单。', '沒有符合基底和稀有度的刊登。', '베이스와 희귀도가 일치하는 매물이 없습니다.')
    case 'price-ready': return namedUnique
      ? t('Verified prices for matching unique name and base.', '已核验匹配传奇名称和底材的挂单报价。', '已核實符合傳奇名稱與基底的刊登價格。', '고유 아이템의 이름과 베이스가 일치하는 매물 가격을 확인했습니다.')
      : t('Verified prices for matching base and rarity.', '已核验匹配底材和稀有度的挂单报价。', '已核實符合基底和稀有度的刊登價格。', '베이스와 희귀도가 일치하는 매물 가격을 확인했습니다.')
    case 'price-affixes-ready': return t('Review the identified affixes before searching.', '请确认已识别词缀，再提交搜索。', '請確認已識別詞綴，再提交搜尋。', '검색 전에 식별된 속성을 확인하세요.')
    case 'price-affixes-invalid': return t('Parse the current equipment affixes again.', '请重新解析当前装备词缀。', '請重新解析目前裝備詞綴。', '현재 장비 속성을 다시 읽으세요.')
    case 'price-affixes-unavailable': return t('This realm could not verify the selected affixes. No Search was sent.', '本区未能核验所选词缀，未提交搜索。', '本區未能核實所選詞綴，未提交搜尋。', '현재 서버에서 속성을 확인하지 못해 검색을 보내지 않았습니다.')
    case 'favorite-price-ready': return t('Equipment library item loaded into price check.', '已从装备仓库载入查价草稿。', '已從裝備庫載入查價草稿。', '장비 보관함에서 가격 확인 초안을 불러왔습니다.')
    case 'favorite-price-unavailable': return t('This realm’s saved item is unavailable or still awaiting PoB conversion.', '本区收藏不可用或仍待 PoB 转换。', '本區收藏無法使用或仍待 PoB 轉換。', '현재 서버의 저장된 장비를 사용할 수 없거나 PoB 변환 대기 중입니다.')
    default: return t('Starting the marketplace browser…', '正在启动集市浏览器…', '正在啟動市集瀏覽器…', '거래소 브라우저를 시작하는 중…')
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
    prefix: props.t('Prefix', '前缀', '前綴', '접두'),
    suffix: props.t('Suffix', '后缀', '後綴', '접미'),
  }))
  const navigation = signal<Partial<Record<MarketRealm, NavigationState>>>({})
  const nav = () => navigation()[realm()]
  const navigationFailure = () => {
    switch (nav()?.failure) {
      case 'load': return props.t('The page could not load. Check your connection, then reload or open the marketplace home.', '页面加载失败。请检查网络，然后刷新或返回集市主页。', '頁面載入失敗。請檢查網路，然後重新載入或返回市集首頁。', '페이지를 불러오지 못했습니다. 연결을 확인한 후 새로고침하거나 거래소 홈을 여세요.')
      case 'renderer': return props.t('The page process exited. Recreate the browser to recover.', '页面进程已退出，可重新创建浏览器以恢复。', '頁面處理程序已結束，可重新建立瀏覽器以恢復。', '페이지 프로세스가 종료되었습니다. 브라우저를 다시 생성하세요.')
      case 'unresponsive': return props.t('The page is not responding. Recreate the browser to recover.', '页面无响应，可重新创建浏览器以恢复。', '頁面沒有回應，可重新建立瀏覽器以恢復。', '페이지가 응답하지 않습니다. 브라우저를 다시 생성하세요.')
      case 'browser': return props.t('The browser process exited. Recreate the browser to recover.', '浏览器进程已退出，可重新创建浏览器以恢复。', '瀏覽器處理程序已結束，可重新建立瀏覽器以恢復。', '브라우저 프로세스가 종료되었습니다. 브라우저를 다시 생성하세요.')
      default: return nav()?.stalled ? props.t('The page is taking longer than expected. You can stop loading or reload.', '页面加载时间较长，可停止加载后刷新。', '頁面載入時間較長，可停止載入後重新載入。', '페이지 로딩이 오래 걸립니다. 중지한 후 새로고침할 수 있습니다.') : ''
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
    if (!__SUPERPOE_NSH_WINDOWS__) return
    const next = props.visible ? realm() : undefined
    if (next !== entryRealm) {
      entryRealm = next
      sendingFilter.set(null)
      nextFilters = []
      filterId++
      initialProbe = 0
      probesLeft = next ? 20 : 0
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
    shortcutTab.set('listings')
    panel.set('filters')
    if (restoreBrowser) setTimeout(() => {
      if (realm() === selectedRealm && panel() === 'filters') sendFilter({ action: 'open' })
    }, 0)
    else sendFilter({ action: 'open' })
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
        if (panel() === 'filters') panel.set(shortcutTab())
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
      case 'filters': return props.t('Advanced filters', '高级筛选', '進階篩選', '고급 필터')
      case 'listings':
      case 'favorites':
      case 'searches': return props.t('Marketplace shortcuts', '集市快捷栏', '市集快捷欄', '거래소 바로가기')
      case 'price': return props.t('Price check', '查价', '查價', '가격 확인')
      case 'find-better': return props.t('Find better equipment', '寻找更好装备', '尋找更好裝備', '더 나은 장비 찾기')
      case 'live': return props.t('Live monitoring', '实时监控', '即時監控', '실시간 감시')
      case 'opportunity-history': return props.t('Opportunity history', '机会历史', '機會歷史', '기회 기록')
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
                quote={selectedPrice()!.amount + ' ' + selectedPrice()!.currency} onClose={() => selectedPriceId.set(null)}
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
                <If when={similarSearch()}><Caption value={props.t('Similar equipment search', '相似装备搜索', '相似裝備搜尋', '유사 장비 검색')} /></If>
                <If when={agentPriceSource()?.text === priceText()}>
                  <AgentPriceDraftIdentity draft={agentPriceSource()!} t={props.t} />
                </If>
                <Caption value={props.t('Direct checks use base, rarity and selected filters. Unique items also use their name.', '直接查价使用底材、稀有度和已选筛选条件；传奇还会按名称查询。', '直接查價使用基底、稀有度和已選篩選條件；傳奇也會按名稱查詢。', '직접 검색은 베이스, 희귀도와 선택한 필터를 사용합니다. 고유 아이템은 이름도 사용합니다.')} />
                <View style={row}>
                  <Caption value={priceRealm() === 'cn'
                    ? props.t('Draft: China', '草稿：国服', '草稿：國服', '초안: 중국 서버')
                    : props.t('Draft: Global', '草稿：国际服', '草稿：國際服', '초안: 글로벌 서버')} />
                  <Field label={props.t('League ID', '赛季 ID', '賽季 ID', '리그 ID')} value={priceLeague()} onChange={(value) => { priceLeague.set(value); affixes.set(null); setPriceResult(null) }} disabled={unavailable()} />
                  <If when={__SUPERPOE_NSH_WINDOWS__}>
                    <Action label={props.t('Select league', '选择赛季', '選擇賽季', '리그 선택')} disabled={unavailable()} onPress={() => requestLeagues('price')} />
                    {leagues().map(id => <Action label={id} selected={priceLeague() === id} disabled={unavailable()} onPress={() => {
                      priceLeague.set(id); leagues.set([]); affixes.set(null); setPriceResult(null)
                    }} />)}
                  </If>
                  <If when={priceRealm() !== realm()}>
                    <Action label={props.t('Use current realm for price check', '改用当前区服查价', '改用目前區服查價', '현재 서버에서 가격 확인')} onPress={bindPriceRealm} disabled={unavailable()} />
                  </If>
                  <Action label={props.t('Check official prices', '查询官方报价', '查詢官方價格', '공식 가격 확인')}
                    onPress={() => checkPrice('price-check')} disabled={!canPrice() || !queryFilters()} />
                  <Action label={props.t('Review price affixes', '识别查价词缀', '識別查價詞綴', '가격 확인 속성 읽기')}
                    onPress={() => checkPrice('prepare-price-affixes')} disabled={!canPrice()} />
                </View>
                <If when={__SUPERPOE_NSH_WINDOWS__ && affixes() !== null}>
                  <Action label={priceTextOpen() ? props.t('Hide equipment text', '收起装备文本', '收起裝備文字', '장비 텍스트 숨기기')
                    : props.t('Edit equipment text', '编辑装备文本', '編輯裝備文字', '장비 텍스트 편집')}
                    selected={priceTextOpen()} onPress={() => priceTextOpen.set(!priceTextOpen())} />
                </If>
                <If when={!__SUPERPOE_NSH_WINDOWS__ || affixes() === null || priceTextOpen()}>
                  <Field label={props.t('Equipment text', '装备文本', '裝備文字', '장비 텍스트')}
                    value={priceText()} onChange={(value) => { priceText.set(value); affixes.set(null); setPriceResult(null) }}
                    disabled={unavailable()} minHeight={affixes() ? 58 : undefined} multiline />
                </If>
                <If when={affixes() !== null}>
                  <PriceAffixEditor review={affixes()!} t={props.t} locked={unavailable()} submitDisabled={!queryFilters()} onSubmit={submitAffixes}
                    onChange={filters => { affixes.update(review => review && { ...review, filters }); if (priceResult()) setPriceResult(null) }} />
                </If>
                <View style={row}>
                  <Action label={props.t('Item filters', '物品筛选', '物品篩選', '아이템 필터')}
                    onPress={() => itemFiltersOpen.set(!itemFiltersOpen())} selected={itemFiltersOpen()} disabled={unavailable()} />
                  <Caption value={props.t('Item filters selected: ', '已选物品筛选：', '已選物品篩選：', '선택한 아이템 필터: ') + itemFilterCount()} />
                  <Action label={props.t('Item state filters', '装备状态筛选', '裝備狀態篩選', '아이템 상태 필터')}
                    onPress={() => itemStatesOpen.set(!itemStatesOpen())} selected={itemStatesOpen()} disabled={unavailable()} />
                  <Caption value={props.t('Item state filters selected: ', '已选装备状态：', '已選裝備狀態：', '선택한 상태 필터: ') + Object.keys(priceItemStates()).length} />
                  <Action label={props.t('Price and listing time', '价格与上架时间', '價格與上架時間', '가격과 등록 기간')}
                    onPress={() => tradeFiltersOpen.set(!tradeFiltersOpen())} selected={tradeFiltersOpen()} disabled={unavailable()} />
                  <Caption value={props.t('Trade filters selected: ', '已选交易筛选：', '已選交易篩選：', '선택한 거래 필터: ') + Object.keys(priceTradeFilters() ?? {}).length} />
                </View>
                <If when={itemFiltersOpen()}>
                  <PriceItemFilterEditor t={props.t} draft={priceItemDraft()} locked={unavailable() || priceRealm() !== realm()}
                    onChange={draft => { priceItemDraft.set(draft); setPriceResult(null) }} />
                </If>
                <If when={!priceItemFilters()}>
                  <Caption value={props.t('Enter non-negative item ranges in order.', '请输入下限不高于上限的非负物品范围。', '請輸入下限不高於上限的非負物品範圍。', '0 이상의 아이템 범위를 순서대로 입력하세요.')} />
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
                  <Caption value={props.t('Enter a non-negative price range in order and a valid currency ID.', '请输入顺序正确的非负价格范围和有效货币 ID。', '請輸入順序正確的非負價格範圍和有效貨幣 ID。', '0 이상의 올바른 가격 범위와 유효한 화폐 ID를 입력하세요.')} />
                </If>

              </View>
            </If>
    </View>
  }
  function PriceResults() {
    return <View style={{ gap: 8 }}>
      <Text style={{ color: '#e3cc9d', fontSize: 15 }}>{props.t('Listings', '价格列表', '價格列表', '가격 목록')}</Text>
      <If when={widePrice() && !priceResult()}>
        <Caption value={props.t('Prices appear here after a search.', '查询后在此查看报价。', '查詢後在此查看報價。', '검색 후 여기에 가격이 표시됩니다.')} />
      </If>
            <If when={priceResult() !== null}>
              <Caption value={`${priceItemLabel(priceResult()!)} · ${priceResult()?.league} · ${priceResult()?.total}`} />
              <If when={priceResult()?.rarity === 'uniquefoil'}>
                <Caption value={props.t('Foil Unique', '闪光传奇', '閃金傳奇', '포일 고유')} />
              </If>
              <If when={!!priceResult()?.affixCount}>
                <Caption value={props.t('Affix filters', '词缀筛选数', '詞綴篩選數', '속성 필터') + ': ' + priceResult()?.affixCount} />
              </If>
              <If when={(priceResult()?.pageCount ?? 0) > 1 && (__SUPERPOE_NSH_WINDOWS__ || !selectedPrice())}>
                <View style={row}>
                  <Action label={props.t('Previous prices', '上一页报价', '上一頁報價', '이전 가격')}
                    disabled={unavailable() || priceResult()!.page === 1} onPress={() => turnPricePage(-1)} />
                  <Caption value={props.t('Price page ', '报价页 ', '報價頁 ', '가격 페이지 ') + priceResult()!.page + ' / ' + priceResult()!.pageCount} />
                  <Action label={props.t('Next prices', '下一页报价', '下一頁報價', '다음 가격')}
                    disabled={unavailable() || priceResult()!.page === priceResult()!.pageCount} onPress={() => turnPricePage(1)} />
                  <If when={!priceResult()?.listings.length}>
                    <Caption value={props.t('No verified prices on this page.', '本页没有可核验的报价。', '本頁沒有可核實的報價。', '이 페이지에는 확인된 가격이 없습니다.')} />
                  </If>
                </View>
              </If>
              <If when={!priceResult()?.listings.length && (priceResult()?.pageCount ?? 0) <= 1}>
                <Caption value={props.t('No verified prices on this page.', '本页没有可核验的报价。', '本頁沒有可核實的報價。', '이 페이지에는 확인된 가격이 없습니다.')} />
              </If>
              <List each={priceResult()?.listings.map((item, index) => ({ ...item, position: ((priceResult()?.page ?? 1) - 1) * 10 + index + 1 })) ?? []}
                keyExtractor={(item: PriceListing) => item.id} estimatedItemSize={74} style={{ height: Math.min(460, Math.max(80, (priceResult()?.listings.length ?? 0) * 74)) }}>
                {(item: () => PriceListing) => <View style={{ ...row, padding: 5, borderBottomWidth: 1, borderColor: '#262626' }}>
                  <Text style={{ color: '#e6cb91', fontSize: 14 }}>{item().amount + ' ' + item().currency}</Text>
                  <View style={{ flex: 1, minWidth: 100 }}>
                    <Caption value={[item().detail?.name, item().detail?.baseType].filter(Boolean).join(' · ') || ('#' + item().position)} />
                    <Text style={{ color: '#c8bb9f', fontSize: 11 }}>{listingSeller(props.t, item().detail)}</Text>
                    <Text style={{ color: '#a69b84', fontSize: 11 }}>{listingTime(props.t, item().detail?.indexedAt)}</Text>
                  </View>
                  <If when={!!item().detail}>
                    <Action label={props.t('View details', '查看详情', '查看詳情', '상세 보기') + ' #' + item().position}
                      selected={selectedPriceId() === item().id} disabled={unavailable()} onPress={() => showDetails(item().id)} />
                  </If>
                  <Action label={props.t('Hideout', '藏身处', '藏身處', '은신처')}
                    accessibilityLabel={props.t('Visit hideout: ', '前往藏身处：', '前往藏身處：', '은신처 방문: ') + '#' + item().position}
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
            <Action label={priceSetupOpen() ? props.t('Hide search conditions', '收起搜索条件', '收起搜尋條件', '검색 조건 숨기기')
              : props.t('Edit search conditions', '修改搜索条件', '修改搜尋條件', '검색 조건 수정')}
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
          <Action label={props.t('China realm', '国服', '國服', '중국 서버')} selected={realm() === 'cn'} disabled={locked()} onPress={() => selectRealm('cn')} />
          <Action label={props.t('Global realm', '国际服', '國際服', '글로벌 서버')} selected={realm() === 'global'} disabled={locked()} onPress={() => selectRealm('global')} />
        </If>
        <Action label={props.t('Marketplace', '前往集市', '前往市集', '거래소')} onPress={props.showMarketplace} />
        <If when={fromGame() && panel() === 'price'}>
          <Action label={props.t('Return to game', '返回游戏', '返回遊戲', '게임으로 돌아가기')} onPress={() => {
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
      cleanup(detail.on('closePress', () => selectedPriceId.set(null)))
      return <Scroll style={{ flex: 1, backgroundColor: '#101010' }} contentStyle={{ padding: 12 }}><ListingDetails /></Scroll>
    }, { id: detailId, kind: 'panel', parent: tradeId, level: 'floating', closeOnPress: false,
      title: props.t('Listing details', '挂单详情', '刊登詳情', '매물 상세'), defaultSize: { width: 470, height: 580 } })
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
            <Command compact icon="ChevronLeft" label={props.t('Back', '后退', '上一頁', '뒤로')} disabled={unavailable() || !nav()?.back} onPress={() => pane()?.command('back', null)} />
            <Command compact icon="ChevronRight" label={props.t('Forward', '前进', '下一頁', '앞으로')} disabled={unavailable() || !nav()?.forward} onPress={() => pane()?.command('forward', null)} />
          </If>
          <Command compact icon={nav()?.loading ? 'CircleStop' : 'RefreshCw'} label={nav()?.loading ? props.t('Stop loading', '停止加载', '停止載入', '중지') : props.t('Reload marketplace', '刷新集市', '重新載入市集', '거래소 새로고침')}
            disabled={unavailable()} onPress={() => pane()?.command(nav()?.loading ? 'stop' : 'reload', null)} />
          <Command compact icon="Store" label={props.t('Marketplace home', '集市主页', '市集首頁', '거래소 홈')} disabled={unavailable()} onPress={() => pane()?.command('home', null)} />
          <View style={{ justifyContent: 'center', height: 32, minWidth: 164, paddingHorizontal: 10, borderWidth: 1, borderColor: '#262626', backgroundColor: '#101010' }}>
            <Text style={{ color: '#b7ad97', fontSize: 12 }}>{realm() === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'}</Text>
          </View>
          <Action label={props.t('China realm', '国服', '國服', '중국 서버')} selected={realm() === 'cn'} disabled={locked()} onPress={() => selectRealm('cn')} />
          <Action label={props.t('Global realm', '国际服', '國際服', '글로벌 서버')} selected={realm() === 'global'} disabled={locked()} onPress={() => selectRealm('global')} />
          <Action label={props.t('Official sign-in', '官网登录', '官網登入', '공식 로그인')} disabled={unavailable()} onPress={signIn} />
          <Action label={props.t('Affix legend', '词缀图例', '詞綴圖例', '속성 범례')} selected={legend()} onPress={() => legend.set(!legend())} />
          <If when={__SUPERPOE_NSH_WINDOWS__}>
            <Action label={props.t('Open in browser', '在系统浏览器打开', '在系統瀏覽器開啟', '브라우저에서 열기')} disabled={unavailable() || !nav()?.external} onPress={() => pane()?.command('open-external', null)} />
          </If>
        </Scroll>
        <If when={monitorSubmitted() && (!panel() || shortcutsOpen())}>
          <View style={row}>
            <Caption value={props.t('Verify the results before starting live monitoring.', '核对官网结果后，确认监控本次搜索。', '核對官網結果後，確認監控本次搜尋。', '실시간 감시를 시작하기 전에 검색 결과를 확인하세요.')} />
            <Action label={props.t('Monitor these results', '监控本次搜索', '監控本次搜尋', '결과 감시')} disabled={unavailable()} onPress={() => liveCommand('monitor-filter')} />
            <Action label={props.t('Cancel', '取消', '取消', '취소')} onPress={() => monitorSubmitted.set(false)} />
          </View>
        </If>
        <If when={legend()}><AffixLegend t={props.t} /></If>
        <If when={!!navigationFailure()}><Caption value={navigationFailure()} /></If>
        <If when={__SUPERPOE_NSH_WINDOWS__ && !!state() && !state()?.ready && !busy()}>
          <Action label={props.t('Recreate browser', '重新创建浏览器', '重新建立瀏覽器', '브라우저 다시 생성')} disabled={locked()} onPress={() => pane()?.command('recover-browser', null)} />
        </If>
        <Scroll horizontal style={{ flexShrink: 0 }} contentStyle={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Action label={props.t('Marketplace shortcuts', '集市快捷栏', '市集快捷欄', '거래소 바로가기')} selected={shortcutsOpen() || panel() === 'filters'} disabled={locked()} onPress={() => {
            if (shortcutsOpen() || panel() === 'filters') { cancelInitialFilters(); panel.set(null) }
            else showShortcutPanel()
          }} />
          <Action label={props.t('Advanced filters', '高级筛选', '進階篩選', '고급 필터')} selected={panel() === 'filters'} disabled={unavailable()} onPress={showFilters} />
          <Action label={props.t('Save current search', '保存当前搜索', '儲存目前搜尋', '현재 검색 저장')} disabled={unavailable()} onPress={() => pane()?.command('save-search', null)} />
          <Action label={props.t('Restore saved search', '恢复已保存搜索', '還原已儲存搜尋', '저장한 검색 복원')} disabled={unavailable()} onPress={() => pane()?.command('restore-search', null)} />
          <Action label={props.t('Saved searches', '已保存搜索', '已儲存搜尋', '저장된 검색')} selected={panel() === 'searches'} disabled={unavailable()} onPress={showSavedSearches} />
          <If when={state()?.state === 'search-conditions-unavailable'}>
            <Action label={props.t('Save result code only', '仅保存结果页搜索码', '僅儲存結果頁搜尋碼', '결과 코드만 저장')}
              disabled={unavailable()} onPress={() => pane()?.command('save-search-code', null)} />
          </If>
          <Action label={props.t('Read current listings', '读取当前挂单', '讀取目前刊登', '현재 매물 읽기')} selected={panel() === 'listings'} disabled={unavailable()} onPress={readListings} />
          <Action label={props.t('Equipment library', '装备仓库', '裝備庫', '장비 보관함')} selected={panel() === 'favorites'} disabled={unavailable()} onPress={showFavorites} />
          <Action label={props.t('Price check', '查价', '查價', '가격 확인')} selected={panel() === 'price'} disabled={unavailable()} onPress={showPriceCheck} />
          <Action label={props.t('Live monitoring', '实时监控', '即時監控', '실시간 감시')}
            selected={panel() === 'live'} disabled={unavailable()} onPress={() => { choosingLiveSearch.set(false); panel.set('live'); liveCommand('live-read') }} />
          <Action label={props.t('Opportunity history', '机会历史', '機會歷史', '기회 기록')}
            selected={panel() === 'opportunity-history'} disabled={unavailable()} onPress={() => { panel.set('opportunity-history'); liveCommand('live-read') }} />
          <If when={__SUPERPOE_NSH_WINDOWS__}>
            <Action label={props.t('Clear disk cache', '清理磁盘缓存', '清理磁碟快取', '디스크 캐시 지우기')} disabled={unavailable()} onPress={() => pane()?.command('clear-cache', null)} />
            <Action label={props.t('Reset site data…', '重置站点数据…', '重設網站資料…', '사이트 데이터 초기화…')} disabled={unavailable()} onPress={() => { confirm.set(false); confirmReset.set(!confirmReset()) }} />
          </If>
          <Action label={props.t('Clear this realm…', '清理本区…', '清理本區…', '이 서버 지우기…')} disabled={unavailable()} onPress={() => { confirmReset.set(false); confirm.set(!confirm()) }} />
        </Scroll>
        <Caption value={priceResult()?.category && state()?.state === 'price-ready'
          ? props.t('Verified prices for matching items.', '已核验匹配物品的挂单报价。', '已核實符合條件的刊登價格。', '일치하는 아이템의 가격을 확인했습니다.')
          : statusLabel(state()?.state, props.t, !!priceResult()?.name)} />
        <If when={confirm()}>
          <View style={row}>
            <Caption value={props.t('Sign out and clear site data for this realm only?', '退出本区并清除本区站点数据？', '登出本區並清除本區網站資料？', '이 서버만 로그아웃하고 사이트 데이터를 지울까요?')} />
            <Action label={props.t('Confirm realm clear', '确认清理本区', '確認清理本區', '서버 데이터 삭제 확인')} disabled={unavailable()} onPress={clearRealm} />
            <Action label={props.t('Cancel realm clear', '取消清理', '取消清理', '삭제 취소')} onPress={() => confirm.set(false)} />
          </View>
        </If>
        <If when={confirmReset()}>
          <View style={row}>
            <Caption value={props.t('Clear this realm’s site storage and cache while keeping cookies? Some sites may require sign-in again.', '清除本区站点存储和缓存并保留 Cookie？部分网站可能需要重新登录。', '清除本區網站儲存資料和快取並保留 Cookie？部分網站可能需要重新登入。', '이 서버의 사이트 저장소와 캐시를 지우고 쿠키는 유지할까요? 일부 사이트는 다시 로그인해야 할 수 있습니다.')} />
            <Action label={props.t('Confirm reset', '确认重置', '確認重設', '초기화 확인')} disabled={unavailable()} onPress={resetBrowser} />
            <Action label={props.t('Cancel reset', '取消重置', '取消重設', '초기화 취소')} onPress={() => confirmReset.set(false)} />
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
          <View role="adjustable" focusable captureKeys={['left', 'right']} accessibilityLabel={props.t('Panel width', '面板宽度', '面板寬度', '패널 너비')}
            accessibilityValue={{ min: 30, max: 75, now: panelPercent() }} style={{ width: 10, cursor: 'col-resize', backgroundColor: '#202020' }}
            hoverStyle={{ backgroundColor: '#626262' }} onKeyDown={({ key }) => { if (key === 'ArrowLeft' || key === 'ArrowRight') resize(panelPercent() + (key === 'ArrowLeft' ? 2 : -2)) }}
            onStartShouldSetResponder={event => { start = { id: event.identifier, x: event.pageX, percent: panelPercent() }; return true }}
            onResponderMove={event => { if (start?.id === event.identifier) resize(start.percent + 100 * (start.x - event.pageX) / interfaceScale() / width()) }}
            onResponderRelease={() => { start = undefined }} onResponderTerminate={() => { start = undefined }} />
        </If>
        <View style={{ flex: monitoring() ? 1 : undefined, width: monitoring() || width() < 800 ? '100%' : width() * panelPercent() / 100, height: !monitoring() && width() < 800 ? '45%' : undefined,
          minHeight: 0, borderWidth: 1, borderColor: '#333333', backgroundColor: '#101010' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10, paddingVertical: 7, borderBottomWidth: 1, borderColor: '#333333', backgroundColor: '#202020' }}>
            <Text style={{ color: '#e3cc9d', fontSize: 15 }}>{panelTitle()}</Text>
            <Command compact icon="X" label={props.t('Close panel', '关闭面板', '關閉面板', '패널 닫기')} onPress={() => {
              if (panel() === 'price') setPriceResult(null)
              if (panel() === 'filters') panel.set(shortcutTab())
              else { cancelInitialFilters(); panel.set(null) }
            }} />
          </View>
          <If when={shortcutsOpen() || panel() === 'filters'}>
            <View style={{ ...row, paddingHorizontal: 10, paddingVertical: 7, borderBottomWidth: 1, borderColor: '#333333' }}>
              <Action label={props.t('Marketplace', '集市', '市集', '거래소')} selected={panel() === 'listings' || panel() === 'filters'} disabled={unavailable()} onPress={readListings} />
              <Action label={props.t('Equipment favorites', '装备收藏', '裝備收藏', '장비 즐겨찾기')} selected={panel() === 'favorites'} disabled={unavailable()} onPress={showFavorites} />
              <Action label={props.t('Search favorites', '搜索收藏', '搜尋收藏', '검색 즐겨찾기')} selected={panel() === 'searches'} disabled={unavailable()} onPress={showSavedSearches} />
            </View>
          </If>
          <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: 8, padding: 10 }}>
        <If when={panel() === 'filters'}>
          <MarketFilterPanel t={props.t} language={props.language} locked={unavailable()} reply={filterReply()} send={sendFilter} canMonitor={__SUPERPOE_NSH_WINDOWS__}
            close={() => panel.set(shortcutTab())} />
        </If>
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
          <Action label={props.t('Show enhanced filters', '显示增强筛选', '顯示增強篩選', '강화 필터 표시')} disabled={unavailable()} onPress={showFilters} />
          <View style={row}>
            <Action label={props.t('Search', '搜索', '搜尋', '검색')} disabled={unavailable()} onPress={() => shortcutFilter('search')} />
            <If when={__SUPERPOE_NSH_WINDOWS__}><Action label={props.t('Live monitor', '实时监控', '即時監控', '실시간 감시')} disabled={unavailable()} onPress={() => sendFilter({ action: 'monitor' })} /></If>
            <Action label={props.t('Clear filters', '清空筛选', '清除篩選', '필터 초기화')} disabled={unavailable()} onPress={() => shortcutFilter('clear')} />
            <Action label={props.t('Save current search', '收藏当前搜索', '收藏目前搜尋', '현재 검색 저장')} disabled={unavailable()} onPress={saveShortcutSearch} />
          </View>
          <View style={row}>
            <Text style={{ color: '#e3cc9d', fontSize: 15 }}>{props.t('Items on this page', '本页物品', '本頁物品', '이 페이지의 아이템') + ' · ' + listings().length}</Text>
            <Action label={props.t('Refresh listings', '刷新本页物品', '重新整理本頁物品', '매물 새로고침')} disabled={unavailable()} onPress={readListings} />
          </View>
          <If when={!listings().length}>
            <Caption value={state()?.state === 'reading-listings'
              ? props.t('Reading listings…', '正在读取挂单…', '正在讀取刊登…', '매물 불러오는 중…')
              : !listingsRequested()
                ? __SUPERPOE_NSH_WINDOWS__
                  ? props.t('Listings appear here when search results load.', '搜索结果加载后，本页挂单会自动显示在这里。', '搜尋結果載入後，本頁刊登會自動顯示在這裡。', '검색 결과가 로드되면 매물이 여기에 표시됩니다.')
                  : props.t('Open a search result page and refresh to read its listings.', '打开搜索结果页后，刷新以读取本页挂单。', '開啟搜尋結果頁後，重新整理以讀取本頁刊登。', '검색 결과 페이지를 열고 새로고침하여 매물을 불러오세요.')
                : props.t('No listings have been read. Check the current result page and refresh.', '尚未读取到挂单，请检查当前结果页并刷新。', '尚未讀取到刊登，請檢查目前結果頁並重新整理。', '불러온 매물이 없습니다. 결과 페이지를 확인하고 새로고침하세요.')} />
          </If>
          <If when={listings().length > 0}>
            <Caption value={__SUPERPOE_NSH_WINDOWS__
              ? props.t('Select a listing to locate it. Saving verifies it again.', '点击挂单可定位到官网卡片，收藏时会重新核验。', '點擊刊登可定位到官網卡片，收藏時會再次核實。', '매물을 선택해 위치를 확인하세요. 저장할 때 다시 확인합니다.')
              : props.t('Refresh after the page changes. Listings are verified again when saved.', '页面变化后请刷新；收藏时会重新核验挂单。', '頁面變化後請重新整理；收藏時會再次核實刊登。', '페이지가 변경되면 새로고침하세요. 저장할 때 매물을 다시 확인합니다.')} />
          </If>
          <If when={listings().length > 0}>
            <List each={listings()} keyExtractor={(item: ListingOption) => item.listingId} estimatedItemSize={126} style={{ height: 360 }}>
              {(item: () => ListingOption) => <View style={{ marginBottom: 6, padding: 7, gap: 5, backgroundColor: '#161616', borderWidth: 1,
                borderRadius: 12, borderColor: selectedListing() === item().listingId ? '#909090' : '#262626' }}>
                <Button accessibilityLabel={props.t('Locate listing', '定位挂单', '定位刊登', '매물 찾기') + ' #' + item().position}
                  disabled={unavailable()} selected={selectedListing() === item().listingId}
                  onPress={() => { selectedListing.set(item().listingId); pane()?.command('focus-listing', item().listingId) }}
                  style={{ gap: 4, padding: 4 }} hoverStyle={{ backgroundColor: '#202020' }} focusVisibleStyle={{ outlineWidth: 1, outlineColor: '#f1f1f1' }}>
                  <Text style={{ color: '#f1f1f1', fontSize: 14, numberOfLines: 2 }}>{'#' + item().position + '  ' +
                    ([item().preview?.name, item().preview?.baseType].filter(Boolean).join(' · ') || item().listingId)}</Text>
                  {(item().preview?.mods ?? []).map(mod => {
                    const description = () => marketModifierDescription(props.language, mod)
                    return <View style={{ gap: 2 }}>
                      <Text style={{ color: '#95ace2', fontSize: 12 }}>{mod}</Text>
                      <If when={description()}><Text style={{ color: '#bababa', fontSize: 12 }}>{description()}</Text></If>
                    </View>
                  })}
                </Button>
                <View style={{ ...row, justifyContent: 'space-between' }}>
                  <Text style={{ color: '#e6bf78', fontSize: 14, flex: 1, numberOfLines: 1 }}>{item().preview?.price ?? ''}</Text>
                  <Action label={props.t('Favorite', '收藏', '收藏', '저장')} disabled={unavailable()} onPress={() => pane()?.command('favorite-listing', item().listingId)} />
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
        </View>
      </If>
    </View>
  </View>
}
