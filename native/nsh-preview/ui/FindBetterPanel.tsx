import { cleanup, effect, host, List, signal, Text, View } from 'nsh'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { MarketRealm } from '@/types/market'
import type { PriceListingDetail } from './agentTrade'
import { Action, Caption, Field, row } from './controls'
import { FindBetterQueryPreview, FindBetterWeights, type FindBetterQuery } from './FindBetterQueryPreview'
import { PriceListingDetails } from './PriceListingDetails'
import type { Translate } from './editors'
import { Command } from './WorkbenchShell'

export interface FindBetterDraft {
  session: ActiveBuildSession
  revision: number
  buildName: string
  slotName: string
  itemId: string
  prepared?: { realm: MarketRealm; body: FindBetterQuery }
}

interface SearchScope { id: string; realm: MarketRealm; league: string; revision: number }
interface SearchRun { scope: SearchScope; draft: FindBetterDraft; xml: string }
interface Candidate { id: string; name: string; amount: number; currency: string; snapshot?: unknown; detail?: PriceListingDetail }
interface CandidateRow { id: string; text: string; listingId?: string; hasDetail?: boolean }
interface CandidateSelection { searchId: string; listingId: string }
interface Metric { key: 'FullDPS' | 'TotalEHP'; before: number; after: number; delta: number }
type Comparison = { state: 'ready'; metrics: Metric[] } | { state: 'unrepresentable' | 'failed' }
export interface FindBetterResult extends SearchScope { total: number; page: number; pageCount: number; candidates: Candidate[] }

export function FindBetterPanel(props: {
  t: Translate; draft: FindBetterDraft; session: ActiveBuildSession | null; revision: number; realm: MarketRealm;
  locked: boolean; result: FindBetterResult | null; onSearch: (request: SearchScope & { body: unknown }) => void;
  onNext: (request: { id: string; page: number }) => void; onClear: (realm: MarketRealm) => void;
  onVisit: (request: CandidateSelection) => void; onFavorite: (request: CandidateSelection) => void;
  onOpenMarket: (request: CandidateSelection) => void;
}) {
  const { t } = props
  const league = signal('')
  const run = signal<SearchRun | null>(null)
  const pages = signal<FindBetterResult[]>([])
  const page = signal(1)
  const selectedId = signal<string | null>(null)
  const comparisons = signal<Record<string, Comparison>>({})
  const weighting = signal(false)
  const error = signal('')
  const current = () => props.session === props.draft.session && props.revision === props.draft.revision
    && (!props.draft.prepared || props.realm === props.draft.prepared.realm)
  const result = () => {
    const active = run()
    return active && isCurrentRun(active) ? pages()[page() - 1] : undefined
  }
  const selected = () => result()?.candidates.find(candidate => candidate.id === selectedId() && candidate.detail)
  let nativeRealm: MarketRealm | null = null
  let comparisonsQueue = Promise.resolve()

  function isCurrentRun(active: SearchRun) {
    return active === run() && props.draft === active.draft && current()
      && props.realm === active.scope.realm && league().trim() === active.scope.league
  }

  function resetRun() {
    if (nativeRealm !== null) props.onClear(nativeRealm)
    nativeRealm = null
    run.set(null)
    pages.set([])
    showPage(1)
    comparisons.set({})
    error.set('')
    weighting.set(false)
    comparisonsQueue = Promise.resolve()
  }

  effect(() => {
    props.realm; props.draft; props.session; props.revision
    league.set('')
    resetRun()
  })
  cleanup(resetRun)

  effect(() => {
    const response = props.result
    const active = run()
    const loaded = pages()
    if (!response || !active || !isCurrentRun(active) || response.id !== active.scope.id
      || response.realm !== active.scope.realm || response.league !== active.scope.league
      || response.revision !== active.scope.revision || response.page !== loaded.length + 1) return
    pages.set([...loaded, response])
    showPage(response.page)
    comparisonsQueue = comparisonsQueue.then(() => compareCandidates(active, response))
  })

  function showPage(number: number) {
    selectedId.set(null)
    page.set(number)
  }

  function nextPage() {
    const response = result()
    if (props.locked || !response || response.page >= response.pageCount) return
    if (pages().length > response.page) showPage(response.page + 1)
    else props.onNext({ id: response.id, page: response.page + 1 })
  }

  function showDetails(listingId: string) {
    if (!props.locked && result()?.candidates.some(candidate => candidate.id === listingId && candidate.detail)) {
      selectedId.set(listingId)
    }
  }

  function useCandidate(listingId: string, action: (request: CandidateSelection) => void) {
    const response = result()
    if (props.locked || !response?.candidates.some(candidate => candidate.id === listingId)) return
    action({ searchId: response.id, listingId })
  }

  async function compareCandidates(active: SearchRun, response: FindBetterResult) {
    for (const candidate of response.candidates) {
      if (!isCurrentRun(active)) return
      let comparison: Comparison = { state: 'unrepresentable' }
      if (candidate.snapshot) {
        try {
          comparison = await host.call('build.compareMarketCandidate', {
            xml: active.xml, slotName: active.draft.slotName, itemId: active.draft.itemId,
            id: candidate.id, league: response.league, snapshot: candidate.snapshot,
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
    const scope = { id: crypto.randomUUID(), realm: props.realm, league: league().trim(), revision: draft.revision }
    if (props.locked || weighting() || !current() || !scope.league) return
    const snapshot = draft.session.object.snapshot()
    if (snapshot.revision !== scope.revision) return
    const active = { scope, draft, xml: snapshot.xml }
    resetRun()
    run.set(active)
    weighting.set(true)
    try {
      const body = draft.prepared?.body ?? await host.call('build.generateTradeQuery', { xml: snapshot.xml, slotName: draft.slotName }, { timeout: 0 })
      if (isCurrentRun(active) && !props.locked) {
        nativeRealm = scope.realm
        props.onSearch({ ...scope, body })
      }
    } catch (failure) {
      if (isCurrentRun(active)) error.set(String(failure))
    } finally {
      if (run() === active) weighting.set(false)
    }
  }

  const candidateRows = () => (result()?.candidates ?? []).flatMap<CandidateRow>(candidate => {
    const quote = { id: candidate.id, text: candidate.name + ' · ' + candidate.amount + ' ' + candidate.currency,
      listingId: candidate.id, hasDetail: !!candidate.detail }
    const comparison = comparisons()[candidate.id]
    if (comparison?.state === 'ready') return [quote, ...comparison.metrics.map(metric => ({
      id: candidate.id + ':' + metric.key,
      text: (metric.key === 'FullDPS' ? 'Full DPS' : 'EHP') + ': ' + metric.before.toFixed(2) + ' → ' + metric.after.toFixed(2)
        + ' (' + (metric.delta > 0 ? '+' : '') + metric.delta.toFixed(2) + ')',
    }))]
    const status = comparison?.state === 'unrepresentable'
      ? t('No complete PoB item for comparison.', '缺少完整的 PoB 装备，无法复算。', '缺少完整的 PoB 裝備，無法複算。', '비교할 완전한 PoB 아이템이 없습니다.')
      : comparison?.state === 'failed'
        ? t('PoB2 could not compare this candidate in the selected slot.', 'PoB2 无法在所选槽位复算此候选。', 'PoB2 無法在所選欄位複算此候選。', '선택한 슬롯에서 이 후보를 비교할 수 없습니다.')
        : t('Comparing with PoB2…', '正在用 PoB2 复算…', '正在用 PoB2 複算…', 'PoB2로 비교하는 중…')
    return [quote, { id: candidate.id + ':status', text: status }]
  })

  return <View style={{ gap: 9 }}>
    <View style={{ gap: 5, padding: 9, borderWidth: 1, borderColor: '#514433', backgroundColor: '#1a1b15' }}>
      <Text style={{ color: '#ead5a9', fontSize: 16 }}>{t('Find better candidates', '找到更好的候选', '尋找更好的候選', '더 나은 장비 후보')}</Text>
      <Caption value={props.draft.buildName + ' · ' + props.draft.slotName + ' · '
        + t('Build revision: ', '构筑版本：', '構築版本：', '빌드 리비전: ') + props.draft.revision} />
      <FindBetterWeights t={t} />
    </View>
    <If when={props.draft.prepared && current()}>
      <FindBetterQueryPreview t={t} realm={props.draft.prepared!.realm} body={props.draft.prepared!.body} />
    </If>
    <If when={!current()}><Caption value={t('The build changed. Open Find better from the equipped slot again.',
      '构筑已更改，请从装备槽位重新打开「找到更好」。', '構築已變更，請從裝備欄位重新開啟「尋找更好」。', '빌드가 바뀌었습니다. 장비 슬롯에서 다시 열어 주세요.')} /></If>
    <View style={{ ...row, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#171914' }}>
      <Field label={t('Candidate league ID', '候选赛季 ID', '候選賽季 ID', '후보 리그 ID')} value={league()}
        disabled={props.locked || weighting() || !current()} onChange={value => { resetRun(); league.set(value) }} />
      <Command icon="Search" primary label={t('Search weighted candidates', '搜索加权候选', '搜尋加權候選', '가중 후보 검색')}
        disabled={props.locked || weighting() || !current() || !league().trim()} onPress={() => void search()} />
    </View>
    <If when={weighting()}><Caption value={t('Calculating PoB2 search weights…', '正在计算 PoB2 搜索权重…', '正在計算 PoB2 搜尋權重…', 'PoB2 검색 가중치 계산 중…')} /></If>
    <If when={!!error()}><Caption value={error()} /></If>
    <If when={!!result()}>
      <Text style={{ color: '#e3cca0', fontSize: 14 }}>{t('Verified candidates: ', '已核验候选：', '已核實候選：', '확인된 후보: ')
        + result()?.candidates.length + ' / ' + result()?.total}</Text>
      <If when={(result()?.pageCount ?? 0) > 1}>
        <View style={row}>
          <Action label={t('Previous candidate page', '上一页候选', '上一頁候選', '이전 후보 페이지')}
            disabled={props.locked || page() <= 1} onPress={() => showPage(page() - 1)} />
          <Caption value={t('Candidate page ', '候选页 ', '候選頁 ', '후보 페이지 ') + page() + ' / ' + result()?.pageCount} />
          <Action label={t('Next candidate page', '下一页候选', '下一頁候選', '다음 후보 페이지')}
            disabled={props.locked || page() >= (result()?.pageCount ?? 0)} onPress={nextPage} />
        </View>
      </If>
      <If when={!selected()}>
        <List each={candidateRows()} keyExtractor={(item: CandidateRow) => item.id} estimatedItemSize={56} style={{ height: 260 }}>
          {(item: () => CandidateRow) => <View style={{ gap: 5, padding: 8, borderBottomWidth: 1, borderColor: '#37372d', backgroundColor: item().listingId !== undefined ? '#1b1b15' : '#11130f' }}>
            <Caption color={item().listingId !== undefined ? '#e5d0a4' : '#aead9d'} value={item().text} />
            <View style={row}>
              <If when={item().hasDetail}>
                <Action label={t('View equipment details', '查看装备详情', '查看裝備詳情', '장비 상세 보기')}
                  accessibilityLabel={t('View equipment details: ', '查看装备详情：', '查看裝備詳情：', '장비 상세 보기: ') + item().text}
                  disabled={props.locked} onPress={() => showDetails(item().listingId!)} />
              </If>
              <If when={item().listingId !== undefined}>
                <Action label={t('Save to equipment library', '收藏到装备仓库', '收藏到裝備倉庫', '장비 라이브러리에 저장')}
                  accessibilityLabel={t('Save to equipment library: ', '收藏到装备仓库：', '收藏到裝備倉庫：', '장비 라이브러리에 저장: ') + item().text}
                  disabled={props.locked} onPress={() => useCandidate(item().listingId!, props.onFavorite)} />
                <Action label={t('Open in Market', '在集市打开', '在市集開啟', '거래소에서 열기')}
                  accessibilityLabel={t('Open in Market: ', '在集市打开：', '在市集開啟：', '거래소에서 열기: ') + item().text}
                  disabled={props.locked} onPress={() => useCandidate(item().listingId!, props.onOpenMarket)} />
                <Action label={t('Visit hideout', '前往藏身处', '前往藏身處', '은신처 방문')}
                  accessibilityLabel={t('Visit hideout: ', '前往藏身处：', '前往藏身處：', '은신처 방문: ') + item().text}
                  disabled={props.locked} onPress={() => useCandidate(item().listingId!, props.onVisit)} />
              </If>
            </View>
          </View>}
        </List>
      </If>
      <If when={!!selected()}>
        <PriceListingDetails t={t} detail={selected()!.detail!} base={selected()!.detail!.baseType ?? ''}
          quote={selected()!.amount + ' ' + selected()!.currency} onClose={() => selectedId.set(null)} />
      </If>
    </If>
  </View>
}
