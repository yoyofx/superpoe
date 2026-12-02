import { matchesPriceDraft, type VerifiedPriceResult } from './agentTrade'
import { cleanup, effect, List, nativeComponent, signal, View, type NativeComponentRef } from 'nsh'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { reviewPriceAffixes, type PriceAffixDraft, type PriceAffixReview } from './priceAffixes'
import { liveActive, MarketLivePanel, type LiveState } from './MarketLivePanel'

declare const __SUPERPOE_NSH_WINDOWS__: boolean

type StatusCode = 'ready' | 'unavailable' | 'popup-active' | 'popup-failed' | 'navigation-failed' | 'clearing' | 'cleared' | 'clear-failed'
  | 'no-captured-search' | 'search-saved' | 'save-search-failed' | 'no-saved-search' | 'restore-page'
  | 'restoring-search' | 'restore-search-failed' | 'restore-fetch-failed' | 'restored' | 'restored-empty'
  | 'favorite-page' | 'reading-listings' | 'listing-options' | 'favorite-no-listings' | 'favorite-fetching'
  | 'favorite-normalizing' | 'favorite-normalized' | 'favorite-saved' | 'favorite-fetch-failed' | 'favorite-write-failed' | 'favorite-read-failed'
  | 'price-wrong-realm' | 'price-invalid-item' | 'price-unsupported-item' | 'price-invalid-league' | 'price-page'
  | 'price-parsing' | 'price-searching' | 'price-leagues-failed' | 'price-items-failed' | 'price-search-failed' | 'price-fetch-failed' | 'price-empty' | 'price-ready'
  | 'price-affixes-ready' | 'price-affixes-invalid' | 'price-affixes-unavailable' | 'price-localized-affixes-unavailable'
  | 'favorite-price-ready' | 'favorite-price-unavailable'
interface BrowserStatus { realm: MarketRealm; state: StatusCode; ready: boolean; busy: boolean }
interface ListingOption { position: number; listingId: string }
interface Favorite { listingId: string; name: string; baseType: string; normalized: boolean; price: { amount: number; currency: string } | null }
type PriceListing = VerifiedPriceResult['listings'][number]
interface FavoritePriceDraft { realm: MarketRealm; league: string; text: string }
interface BrowserEvents {
  status: BrowserStatus
  listingOptions: { realm: MarketRealm; options: ListingOption[] }
  favorites: { realm: MarketRealm; items: Favorite[] }
  priceResult: VerifiedPriceResult
  priceAffixDraft: PriceAffixDraft
  favoritePriceDraft: FavoritePriceDraft
  liveState: LiveState
}
const events = ['status', 'listingOptions', 'favorites', 'priceResult', 'priceAffixDraft', 'favoritePriceDraft', 'liveState'] as const
const China = nativeComponent<{ shown: boolean }, BrowserEvents>('superpoe.market-cn', { props: ['shown'], events: [...events] })
const Global = nativeComponent<{ shown: boolean }, BrowserEvents>('superpoe.market-global', { props: ['shown'], events: [...events] })

function statusLabel(state: StatusCode | undefined, t: Translate): string {
  switch (state) {
    case 'ready': return t('Marketplace browser ready. Sign in on the official website.', '集市浏览器已就绪。请在官方网页登录。', '市集瀏覽器已就緒。請在官方網頁登入。', '거래소 브라우저가 준비되었습니다. 공식 웹사이트에서 로그인하세요.')
    case 'unavailable': return t('The marketplace browser could not start.', '无法启动集市浏览器。', '無法啟動市集瀏覽器。', '거래소 브라우저를 시작할 수 없습니다.')
    case 'popup-active': return t('Close the existing login popup first.', '请先关闭现有登录弹窗。', '請先關閉現有登入彈出視窗。', '기존 로그인 팝업을 먼저 닫으세요.')
    case 'popup-failed': return t('The login popup could not start.', '无法打开登录弹窗。', '無法開啟登入彈出視窗。', '로그인 팝업을 열 수 없습니다.')
    case 'navigation-failed': return t('Could not navigate the official page.', '无法打开官方页面。', '無法開啟官方頁面。', '공식 페이지로 이동할 수 없습니다.')
    case 'clearing': return t('Clearing this realm…', '正在清理本区…', '正在清理本區…', '이 서버의 데이터를 지우는 중…')
    case 'cleared': return t('Cleared this realm’s session.', '已清理本区会话。', '已清理本區工作階段。', '이 서버의 세션을 지웠습니다.')
    case 'clear-failed': return t('Could not clear this realm. Retry to confirm the session is cleared.', '未能确认本区已清理，请重试。', '未能確認本區已清理，請重試。', '이 서버를 지우지 못했습니다. 다시 시도하세요.')
    case 'no-captured-search': return t('Run a search on the marketplace first, then save its results page.', '请先在官网运行搜索，再保存当前结果页。', '請先在官網執行搜尋，再儲存目前結果頁。', '거래소에서 검색한 후 결과 페이지를 저장하세요.')
    case 'search-saved': return t('Saved search for this realm.', '已保存本区搜索。', '已儲存本區搜尋。', '이 서버의 검색을 저장했습니다.')
    case 'save-search-failed': return t('Could not save the marketplace search.', '无法保存集市搜索。', '無法儲存市集搜尋。', '거래소 검색을 저장할 수 없습니다.')
    case 'no-saved-search': return t('No usable saved search for this realm.', '本区没有可恢复的搜索。', '本區沒有可還原的搜尋。', '이 서버에 복원할 검색이 없습니다.')
    case 'restore-page': return t('Open this realm’s marketplace to restore its search.', '请在本区集市页面恢复搜索。', '請在本區市集頁面還原搜尋。', '이 서버의 거래소에서 검색을 복원하세요.')
    case 'restoring-search': return t('Restoring this realm’s search…', '正在恢复本区搜索…', '正在還原本區搜尋…', '이 서버의 검색을 복원하는 중…')
    case 'restore-search-failed': return t('Search request failed. Check the official page and sign-in.', '搜索请求失败，请检查官网页面和登录状态。', '搜尋請求失敗，請檢查官網頁面和登入狀態。', '검색 요청에 실패했습니다. 공식 페이지와 로그인 상태를 확인하세요.')
    case 'restore-fetch-failed': return t('Search succeeded, but Fetch did not verify a listing.', '搜索成功，但 Fetch 未能核实挂单。', '搜尋成功，但 Fetch 未能核實刊登項目。', '검색은 성공했지만 Fetch에서 매물을 확인하지 못했습니다.')
    case 'restored': return t('Search restored. Fetch verified one listing.', '已恢复搜索，Fetch 已核实一条挂单。', '已還原搜尋，Fetch 已核實一筆刊登項目。', '검색을 복원했고 Fetch로 매물 하나를 확인했습니다.')
    case 'restored-empty': return t('Search restored with no matching listings.', '已恢复搜索，没有匹配挂单。', '已還原搜尋，沒有符合的刊登項目。', '검색을 복원했으며 일치하는 매물이 없습니다.')
    case 'favorite-page': return t('Read listings from the current results page first.', '请先读取当前搜索结果页。', '請先讀取目前搜尋結果頁。', '먼저 현재 검색 결과 페이지를 읽으세요.')
    case 'reading-listings': return t('Reading listing references…', '正在读取挂单引用…', '正在讀取刊登參照…', '매물 참조를 읽는 중…')
    case 'listing-options': return t('Choose a listing by its order on the results page.', '按结果页上的顺序选择挂单。', '按結果頁上的順序選擇刊登項目。', '결과 페이지 순서대로 매물을 선택하세요.')
    case 'favorite-no-listings': return t('No eligible listings on this page.', '此页没有可收藏的挂单。', '此頁沒有可收藏的刊登項目。', '이 페이지에 저장할 수 있는 매물이 없습니다.')
    case 'favorite-fetching': return t('Verifying this listing with the official marketplace…', '正在通过官方集市核验挂单…', '正在透過官方市集核實刊登項目…', '공식 거래소에서 매물을 확인하는 중…')
    case 'favorite-normalizing': return t('Normalizing the verified listing with PoB…', '正在用 PoB 规范化已核验挂单…', '正在用 PoB 正規化已核實刊登…', '확인된 매물을 PoB로 정규화하는 중…')
    case 'favorite-normalized': return t('Saved as a normalized PoB item.', '已保存为规范化的 PoB 装备。', '已儲存為正規化的 PoB 裝備。', '정규화된 PoB 장비로 저장했습니다.')
    case 'favorite-saved': return t('Verified listing saved; PoB conversion is pending.', '已保存核验来源，待转换为 PoB 装备。', '已儲存核實來源，待轉換為 PoB 裝備。', '확인된 매물을 저장했습니다. PoB 변환 대기 중입니다.')
    case 'favorite-fetch-failed': return t('The official Fetch could not verify this listing.', '官方 Fetch 未能核验这条挂单。', '官方 Fetch 未能核實此刊登項目。', '공식 Fetch로 이 매물을 확인할 수 없습니다.')
    case 'favorite-write-failed': return t('Could not write the equipment library.', '无法写入装备仓库。', '無法寫入裝備庫。', '장비 보관함에 저장할 수 없습니다.')
    case 'favorite-read-failed': return t('Could not read the equipment library.', '无法读取装备仓库。', '無法讀取裝備庫。', '장비 보관함을 읽을 수 없습니다.')
    case 'price-wrong-realm': return t('Price check rejected: the draft belongs to another realm.', '已拒绝查价：草稿属于另一服。', '已拒絕查價：草稿屬於另一區服。', '가격 확인 거부: 다른 서버의 초안입니다.')
    case 'price-invalid-item': return t('PoB could not parse this equipment text.', 'PoB 无法解析这段装备文本。', 'PoB 無法解析這段裝備文字。', 'PoB에서 장비 텍스트를 읽을 수 없습니다.')
    case 'price-unsupported-item': return t('This item is not supported for base-price checks in this realm.', '此物品暂不支持在本区按底材查价。', '此物品暫不支援在本區按基底查價。', '이 서버의 베이스 가격 확인에서 지원하지 않는 아이템입니다.')
    case 'price-invalid-league': return t('This league is not available in the current realm.', '当前区服没有这个赛季。', '目前區服沒有此賽季。', '현재 서버에 해당 리그가 없습니다.')
    case 'price-page': return t('Open the current realm’s marketplace before checking prices.', '请先打开本区集市页面。', '請先開啟本區市集頁面。', '가격을 확인하려면 현재 서버의 거래소를 여세요.')
    case 'price-parsing': return t('Parsing the equipment with PoB…', '正在用 PoB 解析装备…', '正在用 PoB 解析裝備…', 'PoB로 장비를 읽는 중…')
    case 'price-searching': return t('Checking the league and fetching official prices…', '正在校验赛季并获取官方挂单报价…', '正在核對賽季並取得官方刊登價格…', '리그를 확인하고 공식 매물 가격을 가져오는 중…')
    case 'price-leagues-failed': return t('Could not load this realm’s leagues.', '无法读取本区赛季列表。', '無法讀取本區賽季清單。', '이 서버의 리그를 불러올 수 없습니다.')
    case 'price-items-failed': return t('Could not verify this realm’s base item catalog.', '无法校验本区底材目录。', '無法驗證本區基底目錄。', '이 서버의 베이스 목록을 확인할 수 없습니다.')
    case 'price-search-failed': return t('Price Search failed. Check the official marketplace and sign-in.', '查价搜索失败，请检查官网页面和登录状态。', '查價搜尋失敗，請檢查官網頁面與登入狀態。', '가격 검색에 실패했습니다. 공식 거래소와 로그인 상태를 확인하세요.')
    case 'price-fetch-failed': return t('Fetch returned no verifiable prices for this search.', 'Fetch 未返回可核验的挂单报价。', 'Fetch 未傳回可核實的刊登價格。', 'Fetch에서 확인 가능한 매물 가격을 반환하지 않았습니다.')
    case 'price-empty': return t('No listings matched the base item and rarity.', '没有匹配底材和稀有度的挂单。', '沒有符合基底和稀有度的刊登。', '베이스와 희귀도가 일치하는 매물이 없습니다.')
    case 'price-ready': return t('Verified prices for matching base and rarity.', '已核验匹配底材和稀有度的挂单报价。', '已核實符合基底和稀有度的刊登價格。', '베이스와 희귀도가 일치하는 매물 가격을 확인했습니다.')
    case 'price-affixes-ready': return t('Review the identified affixes before searching.', '请确认已识别词缀，再提交搜索。', '請確認已識別詞綴，再提交搜尋。', '검색 전에 식별된 속성을 확인하세요.')
    case 'price-localized-affixes-unavailable': return t('Chinese affix filters are not available. Use Check official prices for base and rarity.', '暂不支持筛选中文词缀。可用「查询官方报价」按底材和稀有度查价。', '暫不支援篩選中文詞綴。可用「查詢官方價格」按基底和稀有度查價。', '중국어 속성 필터는 지원되지 않습니다. 공식 가격 확인에서 베이스와 희귀도로 검색할 수 있습니다.')
    case 'price-affixes-invalid': return t('Parse the current equipment affixes again.', '请重新解析当前装备词缀。', '請重新解析目前裝備詞綴。', '현재 장비 속성을 다시 읽으세요.')
    case 'price-affixes-unavailable': return t('This realm could not verify the selected affixes. No Search was sent.', '本区未能核验所选词缀，未提交搜索。', '本區未能核實所選詞綴，未提交搜尋。', '현재 서버에서 속성을 확인하지 못해 검색을 보내지 않았습니다.')
    case 'favorite-price-ready': return t('Equipment library item loaded into price check.', '已从装备仓库载入查价草稿。', '已從裝備庫載入查價草稿。', '장비 보관함에서 가격 확인 초안을 불러왔습니다.')
    case 'favorite-price-unavailable': return t('This realm’s saved item is unavailable or still awaiting PoB conversion.', '本区收藏不可用或仍待 PoB 转换。', '本區收藏無法使用或仍待 PoB 轉換。', '현재 서버의 저장된 장비를 사용할 수 없거나 PoB 변환 대기 중입니다.')
    default: return t('Starting the marketplace browser…', '正在启动集市浏览器…', '正在啟動市集瀏覽器…', '거래소 브라우저를 시작하는 중…')
  }
}

export function MarketPage(props: {
  hidden: boolean; onBusy: (busy: boolean) => void; t: Translate; realm: MarketRealm;
  onRealmChange: (realm: MarketRealm) => void; capturedText: string | null; onCaptureUsed: () => void;
  visible: boolean;
  onLiveRunning: (running: boolean) => void;
  onLiveState: (state: LiveState) => void;
  onPriceResult: (result: VerifiedPriceResult | null) => void;
}) {
  const realm = () => props.realm
  const confirm = signal(false)
  const statuses = signal<Partial<Record<MarketRealm, BrowserStatus>>>({})
  const state = () => statuses()[realm()]
  const panel = signal<'listings' | 'favorites' | 'price' | 'live' | null>(null)
  const liveStates = signal<Partial<Record<MarketRealm, LiveState>>>({})
  const live = () => liveStates()[realm()] ?? null
  const listings = signal<ListingOption[]>([])
  const favorites = signal<Favorite[] | null>(null)
  const priceRealm = signal<MarketRealm>('global')
  const priceLeague = signal('')
  const priceText = signal('')
  const priceResult = signal<VerifiedPriceResult | null>(null)
  const affixes = signal<PriceAffixReview | null>(null)
  const panes: Record<MarketRealm, NativeComponentRef | null> = { cn: null, global: null }
  const pane = () => panes[realm()]
  const busy = () => state()?.busy === true
  const locked = () => !props.visible || props.hidden || busy()
  const unavailable = () => locked() || !state()?.ready
  const liveCommand = (name: string) => pane()?.command(name, null)
  const realms = ['cn', 'global'] as const
  const liveTimer = setInterval(() => {
    for (const key of realms) {
      if (liveActive(liveStates()[key])) panes[key]?.command('live-poll', null)
    }
  }, 400)
  cleanup(() => clearInterval(liveTimer))

  function receiveLive(event: LiveState) {
    const next = { ...liveStates(), [event.realm]: event }
    liveStates.set(next)
    props.onLiveState(event)
    props.onLiveRunning(realms.some(key => liveActive(next[key])))
  }

  function receive(status: BrowserStatus) {
    statuses.set({ ...statuses(), [status.realm]: status })
    if (props.visible && status.realm === realm()) props.onBusy(status.busy)
  }

  function selectRealm(next: MarketRealm) {
    if (locked() || next === realm()) return
    confirm.set(false)
    if (panel() !== 'price') panel.set(null)
    setPriceResult(null)
    affixes.set(null)
    listings.set([])
    favorites.set(null)
    props.onRealmChange(next)
  }

  function receiveListings(event: BrowserEvents['listingOptions']) {
    if (realm() === event.realm) listings.set(event.options)
  }

  function receiveFavorites(event: BrowserEvents['favorites']) {
    if (realm() === event.realm) favorites.set(event.items)
  }

  function setPriceResult(result: VerifiedPriceResult | null) {
    priceResult.set(result)
    props.onPriceResult(result)
  }

  function receivePrices(event: VerifiedPriceResult) {
    if (matchesPriceDraft(event, realm(), priceRealm(), priceLeague())) setPriceResult(event)
  }

  function receivePriceAffixes(draft: PriceAffixDraft) {
    if (realm() === draft.realm && panel() === 'price') affixes.set(reviewPriceAffixes(draft))
  }

  function receiveFavoritePriceDraft(draft: FavoritePriceDraft) {
    if (realm() !== draft.realm || panel() !== 'favorites') return
    bindPriceRealm()
    priceLeague.set(draft.league)
    priceText.set(draft.text)
    panel.set('price')
  }

  function bindPriceRealm() {
    priceRealm.set(realm())
    priceLeague.set('')
    setPriceResult(null)
    affixes.set(null)
  }

  function showPriceCheck() {
    if (panel() !== 'price') bindPriceRealm()
    panel.set('price')
  }

  effect(() => {
    const text = props.capturedText
    if (text === null || locked()) return
    bindPriceRealm()
    priceText.set(text)
    panel.set('price')
    props.onCaptureUsed()
  })

  const canPrice = () => !unavailable() && !!priceLeague().trim() && !!priceText().trim()

  function checkPrice(command: 'price-check' | 'prepare-price-affixes') {
    setPriceResult(null)
    affixes.set(null)
    pane()?.command(command, { realm: priceRealm(), league: priceLeague(), text: priceText() })
  }

  function submitAffixes() {
    const review = affixes()
    if (!review?.filters.length) return
    affixes.set(null)
    pane()?.command('submit-price-affixes', { id: review.id, realm: priceRealm(), selections: review.filters.map(({ id, index }) => ({ id, index })) })
  }

  function readListings() {
    listings.set([])
    panel.set('listings')
    pane()?.command('read-listings', null)
  }

  function showFavorites() {
    favorites.set(null)
    panel.set('favorites')
    pane()?.command('list-favorites', null)
  }

  function clearRealm() {
    const view = pane()
    if (!view || unavailable()) return
    confirm.set(false)
    setPriceResult(null)
    receive({ realm: realm(), state: 'clearing', ready: true, busy: true })
    view.command('clear', null)
  }

  const shown = (key: MarketRealm) => props.visible && realm() === key && (!props.hidden || busy())
  const retained = (key: MarketRealm) => shown(key) || liveActive(liveStates()[key])

  return <View style={props.visible ? { flex: 1, gap: 8, padding: 12, backgroundColor: '#192536', borderRadius: 6 } : { height: 0 }}>
    <If when={props.visible}>
      <View style={{ gap: 8 }}>
        <View style={row}>
          <Action label={props.t('China realm', '国服', '國服', '중국 서버')} selected={realm() === 'cn'} disabled={locked()} onPress={() => selectRealm('cn')} />
          <Action label={props.t('Global realm', '国际服', '國際服', '글로벌 서버')} selected={realm() === 'global'} disabled={locked()} onPress={() => selectRealm('global')} />
          <Caption value={realm() === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'} />
        </View>
        <View style={row}>
          <Action label={props.t('Marketplace home', '集市主页', '市集首頁', '거래소 홈')} disabled={unavailable()} onPress={() => pane()?.command('home', null)} />
          <Action label={props.t('Official sign-in', '官网登录', '官網登入', '공식 로그인')} disabled={unavailable()} onPress={() => pane()?.command('login', null)} />
          <Action label={props.t('Reload marketplace', '刷新集市', '重新載入市集', '거래소 새로고침')} disabled={unavailable()} onPress={() => pane()?.command('reload', null)} />
          <Action label={props.t('Clear this realm…', '清理本区…', '清理本區…', '이 서버 지우기…')} disabled={unavailable()} onPress={() => confirm.set(!confirm())} />
        </View>
        <View style={row}>
          <Action label={props.t('Save current search', '保存当前搜索', '儲存目前搜尋', '현재 검색 저장')} disabled={unavailable()} onPress={() => pane()?.command('save-search', null)} />
          <Action label={props.t('Restore saved search', '恢复已保存搜索', '還原已儲存搜尋', '저장한 검색 복원')} disabled={unavailable()} onPress={() => pane()?.command('restore-search', null)} />
        </View>
        <View style={row}>
          <Action label={props.t('Read current listings', '读取当前挂单', '讀取目前刊登', '현재 매물 읽기')} disabled={unavailable()} onPress={readListings} />
          <Action label={props.t('Equipment library', '装备仓库', '裝備庫', '장비 보관함')} disabled={unavailable()} onPress={showFavorites} />
          <Action label={props.t('Price check', '查价', '查價', '가격 확인')} disabled={unavailable()} onPress={showPriceCheck} />
          <Action label={props.t('Live monitoring', '实时监控', '即時監控', '실시간 감시')}
            disabled={unavailable()} onPress={() => { panel.set('live'); liveCommand('live-read') }} />
          <If when={panel() !== null}>
            <Action label={props.t('Close listing panel', '关闭挂单面板', '關閉刊登面板', '매물 패널 닫기')} onPress={() => panel.set(null)} />
          </If>
        </View>
        <If when={panel() === 'live'}><MarketLivePanel t={props.t} state={live()} unavailable={unavailable()} command={liveCommand} /></If>
        <If when={panel() === 'listings' && listings().length > 0}>
          <List each={listings()} keyExtractor={(item: ListingOption) => item.listingId} estimatedItemSize={42} style={{ height: 128 }}>
            {(item: () => ListingOption) => <View style={row}>
              <Action label={props.t('Favorite listing', '收藏挂单', '收藏刊登', '매물 저장') + ' #' + item().position}
                disabled={unavailable()} onPress={() => pane()?.command('favorite-listing', item().position)} />
              <Caption value={item().listingId} />
            </View>}
          </List>
        </If>
        <If when={panel() === 'favorites' && favorites() !== null}>
          <If when={(favorites()?.length ?? 0) > 0} else={<Caption value={props.t('No saved market listings in this realm.', '本区没有已收藏的挂单。', '本區沒有已收藏的刊登項目。', '이 서버에 저장된 매물이 없습니다.')} />}>
            <List each={favorites() ?? []} keyExtractor={(item: Favorite) => item.listingId} estimatedItemSize={42} style={{ height: 128 }}>
              {(item: () => Favorite) => <View style={row}>
                <Caption value={item().name || item().baseType} />
                <Caption value={item().normalized
                  ? props.t('PoB item', 'PoB 装备', 'PoB 裝備', 'PoB 장비')
                  : props.t('Awaiting PoB conversion', '待 PoB 转换', '待 PoB 轉換', 'PoB 변환 대기')} />
                <If when={!!item().price}><Caption value={item().price?.amount + ' ' + item().price?.currency} /></If>
                <If when={item().normalized}>
                  <Action label={props.t('Price check this item', '查价此装备', '查價此裝備', '이 장비 가격 확인')}
                    disabled={unavailable()} onPress={() => pane()?.command('price-draft-from-favorite', item().listingId)} />
                </If>
              </View>}
            </List>
          </If>
        </If>
        <If when={panel() === 'price'}>
          <View style={{ gap: 5 }}>
            <Caption value={props.t('Base-only search excludes modifiers.', '直接查价按底材和稀有度，词缀不参与查询。', '直接查價按基底和稀有度，詞綴不參與查詢。', '베이스와 희귀도만 비교하며 속성은 제외됩니다.')} />
            <View style={row}>
              <Caption value={priceRealm() === 'cn'
                ? props.t('Draft: China', '草稿：国服', '草稿：國服', '초안: 중국 서버')
                : props.t('Draft: Global', '草稿：国际服', '草稿：國際服', '초안: 글로벌 서버')} />
              <Field label={props.t('League ID', '赛季 ID', '賽季 ID', '리그 ID')} value={priceLeague()} onChange={(value) => { priceLeague.set(value); affixes.set(null); setPriceResult(null) }} disabled={unavailable()} />
              <If when={priceRealm() !== realm()}>
                <Action label={props.t('Use current realm for price check', '改用当前区服查价', '改用目前區服查價', '현재 서버에서 가격 확인')} onPress={bindPriceRealm} disabled={unavailable()} />
              </If>
              <Action label={props.t('Check official prices', '查询官方报价', '查詢官方價格', '공식 가격 확인')} onPress={() => checkPrice('price-check')} disabled={!canPrice()} />
              <Action label={props.t('Review price affixes', '识别查价词缀', '識別查價詞綴', '가격 확인 속성 읽기')}
                onPress={() => checkPrice('prepare-price-affixes')} disabled={!canPrice()} />
            </View>
            <Field label={props.t('Equipment text', '装备文本', '裝備文字', '장비 텍스트')}
              value={priceText()} onChange={(value) => { priceText.set(value); affixes.set(null); setPriceResult(null) }} disabled={unavailable()} multiline />
            <If when={affixes() !== null}>
              <Caption value={props.t('Omitted affixes', '未加入的词缀', '未加入的詞綴', '제외된 속성') + ': ' + affixes()?.omitted} />
              <If when={!!affixes()?.filters.length} else={<Caption value={props.t('No unambiguous numeric affixes were found.', '没有可明确匹配的数值词缀。', '沒有可明確匹配的數值詞綴。', '명확하게 일치하는 수치 속성이 없습니다.')} />}>
                <List each={affixes()?.filters ?? []} keyExtractor={(filter: PriceAffixReview['filters'][number]) => filter.id} estimatedItemSize={22} style={{ height: 49 }}>
                  {(filter: () => PriceAffixReview['filters'][number]) => <Caption value={filter().text + ' · ≥ ' + filter().min} />}
                </List>
                <Action label={props.t('Search with reviewed affixes', '按已确认词缀查询', '按已確認詞綴查詢', '확인한 속성으로 검색')}
                  disabled={unavailable()} onPress={submitAffixes} />
              </If>
            </If>
            <If when={!!priceResult()?.listings.length}>
              <Caption value={priceResult()?.base + ' · ' + priceResult()?.league + ' · ' + priceResult()?.total} />
              <If when={!!priceResult()?.affixCount}>
                <Caption value={props.t('Affix filters', '词缀筛选数', '詞綴篩選數', '속성 필터') + ': ' + priceResult()?.affixCount} />
              </If>
              <List each={priceResult()?.listings ?? []} keyExtractor={(item: PriceListing) => item.id} estimatedItemSize={23} style={{ height: 74 }}>
                {(item: () => PriceListing) => <Caption value={item().amount + ' ' + item().currency} />}
              </List>
            </If>
          </View>
        </If>
        <Caption value={statusLabel(state()?.state, props.t)} />
        <If when={confirm()}>
          <View style={row}>
            <Caption value={props.t('Sign out and clear site data for this realm only?', '退出本区并清除本区站点数据？', '登出本區並清除本區網站資料？', '이 서버만 로그아웃하고 사이트 데이터를 지울까요?')} />
            <Action label={props.t('Confirm realm clear', '确认清理本区', '確認清理本區', '서버 데이터 삭제 확인')} disabled={unavailable()} onPress={clearRealm} />
            <Action label={props.t('Cancel realm clear', '取消清理', '取消清理', '삭제 취소')} onPress={() => confirm.set(false)} />
          </View>
        </If>
      </View>
    </If>
    <If when={retained('cn')}><China shown={shown('cn')} ref={(view) => { panes.cn = view }} onStatus={receive} onListingOptions={receiveListings} onFavorites={receiveFavorites} onPriceResult={receivePrices} onPriceAffixDraft={receivePriceAffixes} onFavoritePriceDraft={receiveFavoritePriceDraft} onLiveState={receiveLive} style={shown('cn') ? { flex: 1 } : { height: 0 }} /></If>
    <If when={retained('global')}><Global shown={shown('global')} ref={(view) => { panes.global = view }} onStatus={receive} onListingOptions={receiveListings} onFavorites={receiveFavorites} onPriceResult={receivePrices} onPriceAffixDraft={receivePriceAffixes} onFavoritePriceDraft={receiveFavoritePriceDraft} onLiveState={receiveLive} style={shown('global') ? { flex: 1 } : { height: 0 }} /></If>
  </View>
}
