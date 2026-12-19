import { cleanup, effect, host, List, Scroll, signal, Text, View } from 'nsh'
import { parseEquipmentXml } from '@/engine/equipment'
import { ItemTranslationCatalog, itemTranslationFiles } from '@/engine/itemTranslationCatalog'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { MarketRealm } from '@/types/market'
import type { Language } from '@/i18n/translationLoader'
import { EquipmentArt } from './EquipmentGrid'
import { EquipmentChanges } from './EquipmentDetails'
import { candidateSummary, type Comparison } from './candidateComparison'
import { listingSeller, listingTime, type PriceListingDetail } from './agentTrade'
import { Action, Caption, Field, row } from './controls'
import { FindBetterQueryPreview, type FindBetterQuery } from './FindBetterQueryPreview'
import { conversionRates, defaultOptions, fetchPageCount, queryOptions, rankPage, searchBody, selectedLeague, type CurrencySnapshot, type OptionsDraft, type QueryOptions, type SortMode } from './FindBetterOptions'
import type { CurrencyResponse } from './CurrencyPage'
import { FindBetterOptionsEditor } from './FindBetterOptionsEditor'
import { PriceListingDetails } from './PriceListingDetails'
import type { Translate } from './editors'
import { Command } from './WorkbenchShell'
import { previewPlatform } from './platform'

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
  const language = () => t('en', 'zh-rCN', 'zh-rTW', 'ko-KR') as Language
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
        error.set(t('The equipped base type cannot be identified for this realm; search was not submitted.',
          '无法确认当前区服的装备底材，未提交搜索。', '無法確認目前區服的裝備基底，未送出搜尋。', '이 서버의 장비 베이스를 확인할 수 없어 검색하지 않았습니다.'))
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
    const text = candidate.name + ' · ' + candidate.amount + ' ' + candidate.currency
    const status = summary ? '' : comparison?.state === 'unrepresentable'
      ? t('No complete PoB item for comparison.', '缺少完整的 PoB 装备，无法复算。', '缺少完整的 PoB 裝備，無法複算。', '비교할 완전한 PoB 아이템이 없습니다.')
      : comparison?.state === 'failed'
        ? t('PoB2 could not compare this candidate in the selected slot.', 'PoB2 无法在所选槽位复算此候选。', 'PoB2 無法在所選欄位複算此候選。', '선택한 슬롯에서 이 후보를 비교할 수 없습니다.')
        : t('Comparing with PoB2…', '正在用 PoB2 复算…', '正在用 PoB2 複算…', 'PoB2로 비교하는 중…')
    return { ...candidate, text, position: (page() - 1) * 10 + index + 1, summary, status }
  })
  type CandidateRow = ReturnType<typeof candidateRows>[number]

  return <View style={{ gap: 9 }}>
    <View style={{ gap: 5, padding: 9, borderWidth: 1, borderColor: '#333333', backgroundColor: '#1a1b15' }}>
      <Text style={{ color: '#ead5a9', fontSize: 16 }}>{t('Find better candidates', '找到更好的候选', '尋找更好的候選', '더 나은 장비 후보')}</Text>
      <Caption value={props.draft.buildName + ' · ' + props.draft.slotName + ' · '
        + t('Build revision: ', '构筑版本：', '構築版本：', '빌드 리비전: ') + props.draft.revision} />
    </View>
    <If when={props.draft.prepared && current()}>
      <Caption value={t('Original draft; search regenerates it with the settings below.', '原始草稿；搜索时按下方设置重新生成。', '原始草稿；搜尋時按下方設定重新產生。', '원본 초안입니다. 검색하면 아래 설정으로 다시 생성합니다.')} />
      <FindBetterQueryPreview t={t} realm={props.draft.prepared!.realm} body={props.draft.prepared!.body} />
    </If>
    <If when={!current()}><Caption value={t('The build changed. Open Find better from the equipped slot again.',
      '构筑已更改，请从装备槽位重新打开「找到更好」。', '構築已變更，請從裝備欄位重新開啟「尋找更好」。', '빌드가 바뀌었습니다. 장비 슬롯에서 다시 열어 주세요.')} /></If>
    <FindBetterOptionsEditor t={t} draft={options()} disabled={props.locked || weighting() || !current()}
      onChange={value => { resetRun(); options.set(value) }} />
    <If when={!queryOptions(options())}><Caption color="#ffac98" value={t(
      'Check weights, pages (1–10), price, currency, required level and sockets. Enable at least one weight.',
      '请检查权重、抓取页数（1–10）、价格、货币、需求等级和孔数，至少启用一项权重。',
      '請檢查權重、擷取頁數（1–10）、價格、貨幣、需求等級和孔數，至少啟用一項權重。',
      '가중치, 가격, 화폐, 요구 레벨, 홈 수를 확인하고 하나 이상의 가중치를 활성화하세요.')} /></If>
    <View style={{ ...row, padding: 9, borderWidth: 1, borderColor: '#333333', backgroundColor: '#161616' }}>
      <Field label={t('Candidate league ID', '候选赛季 ID', '候選賽季 ID', '후보 리그 ID')} value={leagueEdited() ? league() : currentLeague()}
        disabled={props.locked || weighting() || !current()} onChange={value => { resetRun(); league.set(value); leagueEdited.set(true) }} />
      <If when={previewPlatform === 'win32'}><Action label={t('Select league', '选择赛季', '選擇賽季', '리그 선택')}
        disabled={props.locked || weighting() || !current()} onPress={() => { resetRun(); props.onLoadLeagues() }} /></If>
      <Command icon="Search" primary label={t('Search weighted candidates', '搜索加权候选', '搜尋加權候選', '가중 후보 검색')}
        disabled={props.locked || weighting() || !current() || !currentLeague() || !queryOptions(options())} onPress={() => void search()} />
    </View>
    <If when={props.leagues.length > 0}><View style={row}>{props.leagues.map(id => <Action label={id}
      selected={currentLeague() === id} disabled={props.locked || weighting() || !current()}
      onPress={() => { resetRun(); league.set(id); leagueEdited.set(true) }} />)}</View></If>
    <If when={weighting()}><Caption value={t('Calculating PoB2 search weights…', '正在计算 PoB2 搜索权重…', '正在計算 PoB2 搜尋權重…', 'PoB2 검색 가중치 계산 중…')} /></If>
    <If when={!!error()}><Caption value={error()} /></If>
    <If when={!!result()}>
      <Text style={{ color: '#e3cca0', fontSize: 14 }}>{t('Verified candidates: ', '已核验候选：', '已核實候選：', '확인된 후보: ')
        + ranked().candidates.length + ' / ' + result()?.total}</Text>
      <Caption value={t('Fetched pages / target: ', '已抓取页数 / 目标：', '已擷取頁數 / 目標：', '가져온 페이지 / 목표: ')
        + pages().length + ' / ' + Math.min(run()?.fetchPages ?? 1, result()?.pageCount ?? 1)
        + t(' · Rankings include fetched candidates only.', ' · 排名仅包含已抓取候选。', ' · 排名僅包含已擷取候選。', ' · 가져온 후보만 순위에 포함됩니다.')} />
      <If when={!!pendingPage()}><Caption value={t('Fetching another candidate page…', '正在抓取下一页候选…', '正在擷取下一頁候選…', '다음 후보 페이지를 가져오는 중…')} /></If>
      <If when={fetchFailed()}><View style={row}><Caption color="#ffac98" value={t('Page fetch failed or timed out; ranking is partial.', '候选页抓取失败或超时；当前排名不完整。', '候選頁擷取失敗或逾時；目前排名不完整。', '페이지 가져오기에 실패하여 순위가 부분적입니다.')} />
        <Action label={t('Retry page', '重试抓取', '重試擷取', '페이지 다시 시도')} disabled={props.locked} onPress={() => fetchFailed.set(false)} /></View></If>
      <If when={ranked().candidates.some(candidate => !comparisons()[candidate.id])}><Caption value={t('PoB comparison is running; ranking may change.', 'PoB 复算进行中，排名可能变化。', 'PoB 複算進行中，排名可能變化。', 'PoB 비교 중이며 순위가 바뀔 수 있습니다.')} /></If>
      <Caption value={t('Sort fetched candidates', '已抓取候选排序', '已擷取候選排序', '가져온 후보 정렬')} />
      <View style={row}>
        {([
          ['stat-value', t('Stat value', '属性价值', '屬性價值', '능력치 가치')],
          ['stat-value-price', t('Stat value / price', '属性价值 / 价格', '屬性價值 / 價格', '능력치 가치 / 가격')],
          ['price', t('Lowest price', '最低价格', '最低價格', '최저 가격')],
          ['weight', t('Trade weight', '交易加权', '交易加權', '거래 가중치')],
        ] as [SortMode, string][]).map(([value, label]) => <Action label={label} selected={sort() === value} onPress={() => { sort.set(value); showPage(1) }} />)}
      </View>
      <If when={(sort() === 'price' || sort() === 'stat-value-price') && !ranked().missingConversion
        && new Set(ranked().candidates.map(candidate => candidate.currency)).size > 1}>
        <Caption value={t('Cross-currency ordering uses approximate market rates.', '跨币种排序使用行情估算汇率。', '跨幣種排序使用行情估算匯率。', '화폐 간 정렬은 대략적인 시장 환율을 사용합니다.')} />
      </If>
      <If when={ranked().missingConversion}><Caption color="#ffac98" value={t(
        'A price or matching, fresh currency rate is unavailable. Falling back to non-price ordering.',
        '价格或同区同赛季的新鲜换算数据不可用，已回退为不含价格的排序。',
        '價格或同區同賽季的新鮮換算資料不可用，已回退為不含價格的排序。',
        '다른 화폐의 환산 정보가 없어 가격을 제외한 순서로 표시합니다.')} /></If>
      <If when={displayPageCount() > 1}>
        <View style={row}>
          <Action label={t('Previous candidate page', '上一页候选', '上一頁候選', '이전 후보 페이지')}
            disabled={props.locked || page() <= 1} onPress={() => showPage(page() - 1)} />
          <Caption value={t('Candidate page ', '候选页 ', '候選頁 ', '후보 페이지 ') + page() + ' / ' + displayPageCount()} />
          <Action label={t('Next candidate page', '下一页候选', '下一頁候選', '다음 후보 페이지')}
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
                <Caption color="#dbbf80" value={t('Score ', '评分 ', '評分 ', '점수 ') + item().summary!.score
                  + t(' · Weapon DPS ', ' · 武器 DPS ', ' · 武器 DPS ', ' · 무기 DPS ') + item().summary!.weapon} />
                <Caption value={(item().summary!.combined ? t('Combined DPS ', '综合 DPS ', '綜合 DPS ', '종합 DPS ')
                  : t('Final DPS ', '最终 DPS ', '最終 DPS ', '최종 DPS ')) + item().summary!.damage
                  + t(' · Final EHP ', ' · 最终 EHP ', ' · 最終 EHP ', ' · 최종 EHP ') + item().summary!.ehp} />
              </If>
              <If when={!item().summary}><Caption color="#aead9d" value={item().status} /></If>
              <View style={row}>
                <If when={!!item().detail || !!item().summary}>
                  <Action label={t('View equipment details', '查看装备详情', '查看裝備詳情', '장비 상세 보기')}
                    accessibilityLabel={t('View equipment details: ', '查看装备详情：', '查看裝備詳情：', '장비 상세 보기: ') + item().text}
                    selected={selectedId() === item().id} disabled={props.locked} onPress={() => showDetails(item().id)} />
                </If>
                <Action label={t('Save to equipment library', '收藏到装备仓库', '收藏到裝備倉庫', '장비 라이브러리에 저장')}
                  accessibilityLabel={t('Save to equipment library: ', '收藏到装备仓库：', '收藏到裝備倉庫：', '장비 라이브러리에 저장: ') + item().text}
                  disabled={props.locked} onPress={() => useCandidate(item().id, 'onFavorite')} />
                <Action label={t('Open in Market', '在集市打开', '在市集開啟', '거래소에서 열기')}
                  accessibilityLabel={t('Open in Market: ', '在集市打开：', '在市集開啟：', '거래소에서 열기: ') + item().text}
                  disabled={props.locked} onPress={() => useCandidate(item().id, 'onOpenMarket')} />
                <Action label={t('Visit hideout', '前往藏身处', '前往藏身處', '은신처 방문')}
                  accessibilityLabel={t('Visit hideout: ', '前往藏身处：', '前往藏身處：', '은신처 방문: ') + item().text}
                  disabled={props.locked || !item().hideoutAvailable} onPress={() => useCandidate(item().id, 'onVisit')} />
              </View>
            </View>}
          </List>
        </View>
        <If when={!!selected()}><View style={{ minWidth: 220, flexGrow: 1, flexBasis: '45%', gap: 8 }}>
          <If when={!!selected()?.detail}>
            <PriceListingDetails t={t} language={language()} detail={selected()!.detail!} base={selected()!.detail!.baseType ?? ''}
              quote={selected()!.amount + ' ' + selected()!.currency} onClose={() => selectedId.set(null)} />
          </If>
          <If when={!selected()?.detail}>
            <View style={row}><Caption value={selected()!.name} />
              <Action label={t('Clear selection', '清除选择', '清除選擇', '선택 지우기')} onPress={() => selectedId.set(null)} /></View>
          </If>
          <If when={!!selectedComparison()}>
            <Caption color="#d7c18d" value={t('Equipment difference', '装备差异', '裝備差異', '장비 차이')} />
            <Scroll style={{ height: 174, backgroundColor: '#101010' }} contentStyle={{ padding: 9, gap: 6 }}>
              <EquipmentChanges stats={selectedComparison()!.changedStats} t={t} />
              <Caption color="#d7c18d" value={t('Weighted stats', '加权指标', '加權指標', '가중 능력치')} />
              {selectedComparison()!.metrics.map(metric => <Text style={{ color: '#c8bb9f', fontSize: 12 }}>
                {(metric.key === 'FullDPS' ? 'Full DPS' : metric.key === 'TotalEHP' ? 'EHP' : metric.key) + ': '
                  + metric.before.toFixed(2) + ' → ' + metric.after.toFixed(2) + ' (' + (metric.delta > 0 ? '+' : '') + metric.delta.toFixed(2) + ')'}
              </Text>)}
            </Scroll>
          </If>
        </View></If>
      </View>
    </If>
  </View>
}
