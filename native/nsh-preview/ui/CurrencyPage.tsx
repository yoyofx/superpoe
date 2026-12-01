import { cleanup, computed, effect, host, List, signal, View } from 'nsh'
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
}

interface MarketState {
  snapshot: {
    realm: MarketRealm
    league: string | null
    fetchedAtMs: number
    divineInExalted: number | null
    rows: Quote[]
  }
  source: string
  status: 'fresh' | 'cached' | 'stale'
  error?: string
  cacheWriteFailed?: boolean
}

export function CurrencyPage(props: {
  realm: MarketRealm
  onRealmChange: (realm: MarketRealm) => void
  t: Translate
}) {
  const { t } = props
  const state = signal<MarketState | null>(null)
  const loading = signal(false)
  const error = signal('')
  const search = signal('')
  const divine = signal(false)
  let request = 0
  cleanup(() => { request += 1 })

  async function load(realm: MarketRealm, force: boolean) {
    const current = ++request
    state.set(null)
    error.set('')
    loading.set(true)
    try {
      const result = await host.call('currencyMarket.read', { realm, force }) as MarketState
      if (current === request && props.realm === realm && result.snapshot.realm === realm) state.set(result)
    } catch (cause) {
      if (current === request) error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (current === request) loading.set(false)
    }
  }
  effect(() => { void load(props.realm, false) })

  const rows = computed(() => {
    const term = search().trim().toLowerCase()
    return (state()?.snapshot.rows ?? []).filter((quote) =>
      !term || [quote.name, quote.category, quote.id].some((text) => text.toLowerCase().includes(term)))
  })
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
  function price(quote: Quote) {
    const factor = divine() ? state()?.snapshot.divineInExalted : 1
    if (quote.exalted == null || !factor) return '—'
    const amount = quote.exalted / factor
    if (!Number.isFinite(amount) || amount <= 0) return '—'
    const unit = divine() ? t('divine', '神圣石', '神聖石', '신성한 오브') : t('exalted', '崇高石', '崇高石', '엑잘티드 오브')
    return Number(amount.toPrecision(5)) + ' ' + unit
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
    </View>
    <Caption value={status()} />
    <If when={state()?.error}><Caption value={state()?.error ?? ''} /></If>
    <If when={state()?.cacheWriteFailed}>
      <Caption value={t('Prices could not be saved to the cache.', '无法保存本次行情缓存。', '無法儲存本次行情快取。', '현재 시세를 캐시에 저장할 수 없습니다.')} />
    </If>
    <If when={state()}>
      <Caption value={t('Fetched', '获取时间', '取得時間', '조회 시각') + ': ' + fetchedAt()} />
      <View style={row}>
        <Field label={t('Search currencies', '搜索通货', '搜尋通貨', '통화 검색')} value={search()} onChange={search.set} />
        <Action label={t('Exalted Orb', '崇高石', '崇高石', '엑잘티드 오브')} selected={!divine()} onPress={() => divine.set(false)} />
        <Action label={t('Divine Orb', '神圣石', '神聖石', '신성한 오브')} selected={divine()} disabled={!state()?.snapshot.divineInExalted} onPress={() => divine.set(true)} />
      </View>
      <List each={rows()} keyExtractor={(quote: Quote) => quote.id} estimatedItemSize={36} style={{ flex: 1 }}>
        {(quote: () => Quote) => <View style={{ ...row, paddingVertical: 6 }}>
          <Caption value={quote().name} />
          <Caption value={quote().category} />
          <Caption value={price(quote())} />
          <If when={quote().anomalous}><Caption value={t('Provider flagged', '来源标记异常', '來源標記異常', '제공처 이상 표시')} /></If>
        </View>}
      </List>
    </If>
  </View>
}
