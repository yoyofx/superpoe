import { cleanup, computed, effect, host, List, Scroll, signal, View } from 'nsh'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'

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
export type CurrencyResponse = Omit<MarketState, 'snapshot' | 'status'> & {
  snapshot: MarketState['snapshot'] | null
  status: MarketState['status'] | 'failed'
  leagues?: CurrencySeason[]
  selectedLeague?: string | null
}

export function CurrencyPage(props: {
  realm: MarketRealm
  onRealmChange: (realm: MarketRealm) => void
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
  const divine = signal(false)
  const ascending = signal(false)
  const selectedQuoteId = signal<string | null>(null)
  let request = 0
  let loadedLeague: string | null = null
  cleanup(() => { request += 1 })

  async function load(realm: MarketRealm, force: boolean, selection?: SeasonSelection) {
    const current = ++request
    loaded.set(null)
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
      const scope = leagueSlug ?? league
      const selected = category()
      if (loadedLeague !== scope) selectedQuoteId.set(null)
      if (loadedLeague !== scope || !rows.some(quote => quote.category === selected)) category.set(null)
      loadedLeague = scope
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
    categoriesOpen.set(false)
    seasonsOpen.set(false)
    void load(realm, false)
  })

  const quotes = () => state()?.snapshot.rows ?? []
  const categories = computed(() => {
    const counts = new Map<string, number>()
    for (const quote of quotes()) counts.set(quote.category, (counts.get(quote.category) ?? 0) + 1)
    return [...counts].sort(([left], [right]) => left.localeCompare(right))
  })
  const rows = computed(() => {
    const term = search().trim().toLowerCase()
    const selected = category()
    const lowToHigh = ascending()
    return quotes().filter(quote => (selected === null || quote.category === selected)
      && (!term || [quote.name, quote.category, quote.id].some(text => text.toLowerCase().includes(term))))
      .sort((left, right) => {
        const a = validExaltedPrice(left)
        const b = validExaltedPrice(right)
        if (a === null) return b === null ? 0 : 1
        if (b === null) return -1
        // Both display currencies use the same positive conversion factor for the snapshot.
        return lowToHigh ? a - b : b - a
      })
  })
  const selectedQuote = computed(() => rows().find(quote => quote.id === selectedQuoteId()))
  effect(() => {
    if (state() && selectedQuoteId() !== null && !selectedQuote()) selectedQuoteId.set(rows()[0]?.id ?? null)
  })
  const allCategories = () => t('All categories', '全部分类', '全部分類', '모든 분류')
  const automaticSeason = () => t('Automatic season', '自动选择赛季', '自動選擇賽季', '리그 자동 선택')
  const selectedSeasonName = () => seasons().find(season => season.slug === selectedSeason())?.name ?? selectedSeason() ?? automaticSeason()
  function selectSeason(selection: SeasonSelection) {
    seasonsOpen.set(false)
    category.set(null)
    selectedQuoteId.set(null)
    categoriesOpen.set(false)
    void load('global', false, selection)
  }
  function selectCategory(value: string | null) {
    category.set(value)
    categoriesOpen.set(false)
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
    return entries.map(([label, value, color]) => ({ text: `${label}: ${value}`, color }))
  }
  function fetchedAt() {
    const time = state()?.snapshot.fetchedAtMs
    return time ? new Date(time).toISOString().slice(0, 19).replace('T', ' ') + ' UTC' : ''
  }

  return <View style={{ flex: 1, gap: 9, padding: 12, backgroundColor: '#192536', borderRadius: 6 }}>
    <View style={row}>
      <Action label={t('China realm', '国服', '國服', '중국 서버')} selected={props.realm === 'cn'} onPress={() => props.onRealmChange('cn')} />
      <Action label={t('Global realm', '国际服', '國際服', '글로벌 서버')} selected={props.realm === 'global'} onPress={() => props.onRealmChange('global')} />
      <Action label={t('Refresh currency prices', '刷新通货行情', '更新通貨行情', '통화 시세 새로 고침')} disabled={loading()} onPress={() => void load(props.realm, true)} />
      <Caption value={t('Third-party source', '第三方来源', '第三方來源', '외부 데이터 출처') + ': ' + provider()} />
      <Caption value={state()?.snapshot.league ?? ''} />
      <If when={props.realm === 'global'}>
        <Action label={t('Choose currency season', '选择通货行情赛季', '選擇通貨行情賽季', '시세 리그 선택')}
          disabled={loading() || !seasons().length} selected={seasonsOpen()} onPress={() => seasonsOpen.set(!seasonsOpen())} />
        <Caption value={t('Season selection: ', '赛季选择：', '賽季選擇：', '리그 선택: ') + selectedSeasonName()} />
      </If>
    </View>
    <If when={props.realm === 'global' && seasonsOpen()}>
      <Scroll style={{ height: 98 }}>
        <View style={row}>
          <Action label={automaticSeason()} selected={selectedSeason() === null} disabled={loading()} onPress={() => selectSeason({ mode: 'auto' })} />
          {seasons().map(season => <Action label={t('Season: ', '赛季：', '賽季：', '리그: ') + season.name}
            selected={selectedSeason() === season.slug} disabled={loading()} onPress={() => selectSeason({ mode: 'manual', slug: season.slug })} />)}
        </View>
      </Scroll>
    </If>
    <Caption value={status()} />
    <If when={state()?.error}><Caption value={state()?.error ?? ''} /></If>
    <If when={state()?.cacheWriteFailed}>
      <Caption value={t('Prices could not be saved to the cache.', '无法保存本次行情缓存。', '無法儲存本次行情快取。', '현재 시세를 캐시에 저장할 수 없습니다.')} />
    </If>
    <If when={state()}>
      <Caption value={t('Fetched', '获取时间', '取得時間', '조회 시각') + ': ' + fetchedAt()} />
      <View style={row}>
        <Field label={t('Search currencies', '搜索通货', '搜尋通貨', '통화 검색')} value={search()} onChange={search.set} />
        <Action label={t('Filter by category', '按分类筛选', '按分類篩選', '분류 필터')}
          selected={categoriesOpen()} onPress={() => categoriesOpen.set(!categoriesOpen())} />
        <Caption value={t('Category: ', '分类：', '分類：', '분류: ') + (category() ?? allCategories())} />
        <Action label={ascending() ? t('Price ↑', '价格 ↑', '價格 ↑', '가격 ↑') : t('Price ↓', '价格 ↓', '價格 ↓', '가격 ↓')}
          accessibilityLabel={ascending()
            ? t('Price: low to high', '价格：从低到高', '價格：從低到高', '가격: 낮은 순')
            : t('Price: high to low', '价格：从高到低', '價格：從高到低', '가격: 높은 순')}
          onPress={() => ascending.set(!ascending())} />
        <Action label={t('Exalted Orb', '崇高石', '崇高石', '엑잘티드 오브')} selected={!divine()} onPress={() => divine.set(false)} />
        <Action label={t('Divine Orb', '神圣石', '神聖石', '신성한 오브')} selected={divine()} disabled={!state()?.snapshot.divineInExalted} onPress={() => divine.set(true)} />
      </View>
      <If when={categoriesOpen()}>
        <Scroll style={{ height: 76 }}>
          <View style={row}>
            <Action label={`${allCategories()} (${quotes().length})`} selected={category() === null} onPress={() => selectCategory(null)} />
            {categories().map(([name, count]) => <Action label={`${name} (${count})`}
              selected={category() === name} onPress={() => selectCategory(name)} />)}
          </View>
        </Scroll>
      </If>
      <If when={!rows().length}>
        <Caption value={t('No currencies match the search and category.', '没有符合搜索及分类条件的通货。', '沒有符合搜尋及分類條件的通貨。', '검색 및 분류에 맞는 통화가 없습니다.')} />
      </If>
      <If when={selectedQuote()}>
        <View style={{ gap: 6, padding: 8, backgroundColor: '#141e2a', borderRadius: 5 }}>
          <View style={row}>
            <Caption value={t('Quote details: ', '报价详情：', '報價詳情：', '시세 상세: ') + (selectedQuote()?.name ?? '')} />
            <Action label={t('Close quote details', '关闭报价详情', '關閉報價詳情', '시세 상세 닫기')} onPress={() => selectedQuoteId.set(null)} />
          </View>
          <Scroll style={{ height: 94 }}>
            <View style={row}>
              {detailLines(selectedQuote()).map(line => <Caption value={line.text} color={line.color} />)}
            </View>
          </Scroll>
        </View>
      </If>
      <List each={rows()} keyExtractor={(quote: Quote) => quote.id} estimatedItemSize={36} style={{ flex: 1 }}>
        {(quote: () => Quote) => <View style={{ ...row, paddingVertical: 2 }}>
          <Action label={quote().name} selected={selectedQuoteId() === quote().id} onPress={() => selectedQuoteId.set(quote().id)} />
          <Caption value={quote().category} />
          <Caption value={price(quote(), divine())} />
          <If when={quote().anomalous}><Caption value={t('Provider flagged', '来源标记异常', '來源標記異常', '제공처 이상 표시')} /></If>
        </View>}
      </List>
    </If>
  </View>
}
