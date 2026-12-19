import { cleanup, computed, effect, host, List, Scroll, signal, Text, View, type KeyEvent, type ListRef, type ScrollEvent } from 'nsh'
import { CurrencyArt } from './CurrencyArt'
import { Button } from 'nsh/base'
import { localizePoe2Category, localizePoe2ItemName } from '@/engine/poe2CurrencyLocalization'
import type { Language } from '@/i18n/translationLoader'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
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
  const language = () => t('en', 'zh-rCN', 'zh-rTW', 'ko-KR') as Language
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
    if (selection || loadedRealm !== realm) loaded.set(null)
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
  effect(() => {
    if (state() && selectedQuoteId() !== null && !rows().some(quote => quote.id === selectedQuoteId())) selectedQuoteId.set(rows()[0]?.id ?? null)
  })
  const allCategories = () => t('All categories', '全部分类', '全部分類', '모든 분류')
  const automaticSeason = () => t('Automatic season', '自动选择赛季', '自動選擇賽季', '리그 자동 선택')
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
    return quote.anomalous ? t('Provider flagged', '来源标记异常', '來源標記異常', '제공처 이상 표시')
      : validExaltedPrice(quote) === null ? t('No price', '无报价', '無報價', '가격 없음') : t('Normal', '正常', '正常', '정상')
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
    if (loading()) return t('Loading reference prices…', '正在读取参考价…', '正在讀取參考價…', '참고 가격을 불러오는 중…')
    if (error()) return error()
    switch (state()?.status) {
      case 'stale': return t('Refresh failed · showing last saved prices', '刷新失败 · 显示上次保存的参考价', '重新整理失敗 · 顯示上次儲存的參考價', '새로 고침 실패 · 마지막 저장 시세')
      case 'cached': return t('Recent cached prices', '近期缓存参考价', '近期快取參考價', '최근 캐시 시세')
      case 'fresh': return t('Reference prices loaded', '已载入参考价', '已載入參考價', '참고 가격을 불러왔습니다')
      default: return ''
    }
  }
  function price(quote: Quote, inDivine: boolean) {
    const factor = inDivine ? state()?.snapshot.divineInExalted : 1
    const exalted = validExaltedPrice(quote)
    if (exalted === null || !factor) return '—'
    const amount = exalted / factor
    if (!Number.isFinite(amount) || amount <= 0) return '—'
    const unit = inDivine ? t('divine', '神圣石', '神聖石', '신성한 오브') : t('exalted', '崇高石', '崇高石', '엑잘티드 오브')
    return Number(amount.toPrecision(5)) + ' ' + unit
  }
  function detailLines(quote: Quote | undefined) {
    if (!quote) return []
    const snapshot = state()?.snapshot
    const unit = quote.unit.toUpperCase()
    const raw = (value: number | null) => value === null ? '—' : `${value} ${unit}`
    const rate = snapshot?.divineInExalted
    const entries: Array<[label: string, value: string, color?: string]> = [
      [t('Quote source', '报价来源', '報價來源', '시세 출처'), provider()],
      [t('Source season', '来源赛季', '來源賽季', '출처 리그'), snapshot?.league ?? t('Current CN market', '国服当前行情', '國服目前行情', '현재 중국 시세')],
      [t('Original quote', '原始报价', '原始報價', '원본 시세'), raw(quote.original === null ? null : Number(quote.original.toPrecision(15)))],
      [t('Reference price', '参考价', '參考價', '참고 가격'), price(quote, divine())],
      [t('Converted', '折算', '換算', '환산'), price(quote, !divine())],
      [t('Divine rate', '神圣石汇率', '神聖石匯率', '디바인 환율'), rate ? `1 D = ${rate} E` : '—'],
    ]
    const details = quote.sourceDetails
    if (snapshot?.realm === 'cn' && details?.kind === 'cn') {
      if (details.updatedAt) entries.push([t('Source data time', '来源数据时间', '來源資料時間', '출처 데이터 시각'), details.updatedAt])
      if (details.latestBuy !== null || details.latestSell !== null) entries.push(
        [t('Latest buy', '最新买入', '最新買入', '최근 매수'), raw(details.latestBuy)],
        [t('Latest sell', '最新卖出', '最新賣出', '최근 매도'), raw(details.latestSell)],
      )
      if (details.averageBuy !== null || details.averageSell !== null) entries.push(
        [t('Average buy', '买入均价', '買入均價', '평균 매수'), raw(details.averageBuy)],
        [t('Average sell', '卖出均价', '賣出均價', '평균 매도'), raw(details.averageSell)],
      )
      if (details.average12hBuy !== null || details.average12hSell !== null) entries.push(
        [t('12h average buy', '12 小时买入均价', '12 小時買入均價', '12시간 평균 매수'), raw(details.average12hBuy)],
        [t('12h average sell', '12 小时卖出均价', '12 小時賣出均價', '12시간 평균 매도'), raw(details.average12hSell)],
      )
      if (details.average24hBuy !== null || details.average24hSell !== null) entries.push(
        [t('24h average buy', '24 小时买入均价', '24 小時買入均價', '24시간 평균 매수'), raw(details.average24hBuy)],
        [t('24h average sell', '24 小时卖出均价', '24 小時賣出均價', '24시간 평균 매도'), raw(details.average24hSell)],
      )
      if (details.averageYesterdayBuy !== null || details.averageYesterdaySell !== null) entries.push(
        [t('Yesterday average buy', '昨日买入均价', '昨日買入均價', '어제 평균 매수'), raw(details.averageYesterdayBuy)],
        [t('Yesterday average sell', '昨日卖出均价', '昨日賣出均價', '어제 평균 매도'), raw(details.averageYesterdaySell)],
      )
      if (details.buyChangePercent !== null || details.sellChangePercent !== null) {
        const changes = [
          [t('Buy change', '买入涨跌', '買入漲跌', '매수 변동'), details.buyChangePercent],
          [t('Sell change', '卖出涨跌', '賣出漲跌', '매도 변동'), details.sellChangePercent],
        ] as const
        for (const [label, value] of changes) {
          const sign = Math.sign(value ?? 0)
          const color = sign > 0 ? '#84e1a8' : sign < 0 ? '#ff9c9c' : undefined
          entries.push([label, value === null ? '—' : `${sign > 0 ? '+' : ''}${value}%`, color])
        }
      }
      if (details.previousBuy !== null || details.previousBuyAt !== null) entries.push(
        [t('Previous buy', '前次买入价', '前次買入價', '이전 매수 가격'), raw(details.previousBuy)],
        [t('Previous buy time', '前次买入时间', '前次買入時間', '이전 매수 시각'), details.previousBuyAt ?? '—'],
      )
      if (details.anomalyCount !== null || details.errorInfo !== null) entries.push(
        [t('Anomaly count', '异常次数', '異常次數', '이상 횟수'), details.anomalyCount === null ? '—' : String(details.anomalyCount)],
        [t('Provider error details', '来源错误说明', '來源錯誤說明', '제공처 오류 설명'), details.errorInfo ?? '—'],
      )
    }
    if (snapshot?.realm === 'global' && details?.kind === 'scout') {
      entries.push(details.pair === null
        ? [t('Quote type', '报价类型', '報價類型', '시세 유형'), t('Reference currency', '基准通货', '基準通貨', '기준 통화')]
        : [t('Selected pair', '采用报价对', '採用報價對', '선택된 거래쌍'), details.pair])
      const activity = [
        [t('Value traded', '成交价值', '成交價值', '거래 가치'), details.valueTraded],
        [t('Volume traded', '成交数量', '成交數量', '거래량'), details.volumeTraded],
        [t('Stock value', '当前库存', '目前庫存', '현재 재고'), details.stockValue],
        [t('Highest stock', '最高库存', '最高庫存', '최고 재고'), details.highestStock],
      ] as const
      for (const [label, value] of activity) if (value !== null) entries.push([label, String(value)])
    }
    return entries.map(([label, value, color]) => ({ label, value, color }))
  }
  function fetchedAt() {
    const time = state()?.snapshot.fetchedAtMs
    return time ? new Date(time).toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : ''
  }

  function sortHeader(label: string, key: SortKey, fixedWidth?: number) {
    const accessible = key === 'price' ? (ascending()
      ? t('Price: low to high', '价格：从低到高', '價格：從低到高', '가격: 낮은 순')
      : t('Price: high to low', '价格：从高到低', '價格：從高到低', '가격: 높은 순')) : label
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
          <Field label={t('Search currencies', '搜索通货', '搜尋通貨', '통화 검색')} value={search()} onChange={search.set} />
        </View>
        <If when={search()}><Command compact icon="X" label={t('Clear search', '清除搜索', '清除搜尋', '검색 지우기')} onPress={() => search.set('')} /></If>
        <Action label={(category() ? categoryName(category()!) : allCategories()) + ' ▾'}
          accessibilityLabel={t('Filter by category', '按分类筛选', '按分類篩選', '분류 필터')}
          selected={categoriesOpen()} onPress={() => categoriesOpen.set(!categoriesOpen())} />
        <Action label={t('Exalted Orb', '崇高石', '崇高石', '엑잘티드 오브')} selected={!divine()} onPress={() => preferDivine.set(false)} />
        <Action label={t('Divine Orb', '神圣石', '神聖石', '신성한 오브')} selected={divine()}
          disabled={!hasRate()} onPress={() => preferDivine.set(true)} />
      </If>
      <View style={{ flexGrow: 1 }} />
      <If when={props.realm === 'global'}>
        <Action label={selectedSeasonName() + ' ▾'} accessibilityLabel={t('Choose currency season', '选择通货行情赛季', '選擇通貨行情賽季', '시세 리그 선택')}
          disabled={loading() || !seasons().length} selected={seasonsOpen()} onPress={() => seasonsOpen.set(!seasonsOpen())} />
      </If>
      <Command icon="RefreshCw" compact={width() < 1200} label={t('Refresh currency prices', '刷新通货行情', '更新通貨行情', '통화 시세 새로 고침')}
        disabled={loading()} onPress={() => void load(props.realm, true)} />
    </View>
    <If when={props.realm === 'global' && seasonsOpen()}>
      <Scroll style={{ height: 90, backgroundColor: '#161616' }} contentStyle={{ ...row, padding: 8 }}>
        <Action label={automaticSeason()} selected={selectedSeason() === null} disabled={loading()} onPress={() => selectSeason({ mode: 'auto' })} />
        {seasons().map(season => <Action label={t('Season: ', '赛季：', '賽季：', '리그: ') + season.name}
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
      <If when={state()}><Text style={{ color: '#777269', fontSize: 10 }}>{t('Fetched', '获取时间', '取得時間', '조회 시각') + ': ' + fetchedAt()}</Text></If>
    </View>
    <If when={state()?.error || state()?.cacheWriteFailed}>
      <View style={{ paddingHorizontal: 11, paddingVertical: 6, backgroundColor: '#281816', borderBottomWidth: 1, borderColor: '#70453f' }}>
        <Caption color="#d08c81" value={state()?.error || t('Prices could not be saved to the cache.', '无法保存本次行情缓存。', '無法儲存本次行情快取。', '현재 시세를 캐시에 저장할 수 없습니다.')} />
      </View>
    </If>
    <If when={!state()}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
        <Icon name="ChartNoAxesCombined" size={32} />
        <Text style={{ color: '#aaa18f', fontSize: 13 }}>{loading() ? t('Loading quotes…', '正在载入行情…', '正在載入行情…', '시세 불러오는 중…') : t('Currency market unavailable', '暂时无法读取通货行情', '暫時無法讀取通貨行情', '화폐 시세를 사용할 수 없습니다')}</Text>
        <If when={!loading()}><Command icon="RefreshCw" label={t('Retry', '重试', '重試', '다시 시도')} onPress={() => void load(props.realm, true)} /></If>
      </View>
    </If>
    <If when={state()}>
      <View style={{ flex: 1, minHeight: 0, flexDirection: wide() ? 'row' : 'column' }}>
        <View style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: '#0a0a0a' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', height: 34, borderBottomWidth: 1, borderColor: '#333333', backgroundColor: '#161616' }}>
            {sortHeader(t('Currency', '通货', '通貨', '화폐'), 'name')}
            <If when={tableWidth() >= 550}>{sortHeader(t('Category', '分类', '分類', '분류'), 'category', 100)}</If>
            {sortHeader(t('Current price', '当前价格', '目前價格', '현재 가격'), 'price', 112)}
            <If when={tableWidth() >= 720}><View style={{ width: 105, paddingHorizontal: 8 }}><Text style={{ color: '#827b6d', fontSize: 11 }}>
              {divine() ? t('In exalted', '崇高石折算', '崇高石換算', '엑잘티드 환산') : t('In divine', '神圣石折算', '神聖石換算', '디바인 환산')}
            </Text></View></If>
            <If when={tableWidth() >= 650}>{sortHeader(t('Status', '状态', '狀態', '상태'), 'quality', 106)}</If>
            <If when={tableWidth() >= 850}>{sortHeader(t('Updated', '更新时间', '更新時間', '업데이트'), 'updated', 74)}</If>
          </View>
          <If when={!rows().length}>
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <Icon name="Search" size={28} />
              <Text style={{ color: '#aaa18f', fontSize: 12 }}>{t('No currencies match the search and category.', '没有符合搜索及分类条件的通货。', '沒有符合搜尋及分類條件的通貨。', '검색 및 분류에 맞는 통화가 없습니다.')}</Text>
            </View>
          </If>
          <If when={rows().length}>
            <List each={rows()} ref={view => { list = view }} keyExtractor={(quote: Quote) => quote.id} estimatedItemSize={48}
              accessibilityLabel={t('Currency quotes', '通货报价', '通貨報價', '화폐 시세')} focusable captureKeys={['up', 'down']}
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
              <Command compact icon="X" label={t('Close quote details', '关闭报价详情', '關閉報價詳情', '시세 상세 닫기')} onPress={() => detailOpen.set(false)} />
            </View>
            <Scroll style={{ flex: 1, minHeight: 0 }}>
              <View style={{ padding: 12, gap: 5, borderBottomWidth: 1, borderColor: '#302e29' }}>
                <Text style={{ color: '#e2d3a9', fontSize: 21 }}>{price(selectedQuote()!, divine())}</Text>
                <Text style={{ color: '#8a8478', fontSize: 11 }}>{t('Converted: ', '折算：', '換算：', '환산: ') + price(selectedQuote()!, !divine())}</Text>
                <Text style={{ color: selectedQuote()!.anomalous ? '#d47a70' : '#79937a', fontSize: 11 }}>{quality(selectedQuote()!)}</Text>
              </View>
              <View style={{ padding: 12, gap: 7 }}>
                <Text style={{ color: '#bbaa87', fontSize: 12 }}>{t('Quote details', '报价详情', '報價詳情', '시세 상세')}</Text>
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
