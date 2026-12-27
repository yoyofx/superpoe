import type { TrialContext } from './BuildEquipmentTryOn'
import { cleanup, effect, signal, View } from 'nsh'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import { MarketFavoriteLibrary, readMarketFavorites, type MarketFavorites, type MarketFavoriteSourceTarget } from './MarketFavoriteLibrary'
import type { EquipmentDetailTarget } from './EquipmentDetailWindow'
import type { EquipmentSimilarDraft } from './EquipmentSimilarSearch'
import type { EquipmentSearch } from './equipmentSearch'

export function MarketEquipmentFavorites(props: {
  search: EquipmentSearch
  t: Translate; realm: MarketRealm; onRealmChange: (realm: MarketRealm) => void; initialListingId?: string
  locked: boolean; onPin: (target: EquipmentDetailTarget) => void
  onWriting: (writing: boolean) => void
  onOpenSource: (target: MarketFavoriteSourceTarget) => void
  onFindSimilar: (draft: EquipmentSimilarDraft) => void
  trial?: Omit<TrialContext, 'locked'>
  onPrice?: (draft: EquipmentSimilarDraft) => void
}) {
  const { t } = props
  const library = signal<MarketFavorites | null>(null)
  const failed = signal(false)
  let request = 0
  cleanup(() => { request += 1 })

  async function load(selected: MarketRealm) {
    const id = ++request
    library.set(null)
    failed.set(false)
    try {
      const result = await readMarketFavorites(selected)
      if (id !== request) return
      library.set(result)
    } catch { if (id === request) failed.set(true) }
  }

  effect(() => { void load(props.realm) })

  return <View style={{ flex: 1, gap: 8, padding: 14, backgroundColor: '#101010', borderWidth: 1, borderColor: '#262626', borderRadius: 16 }}>
    <View style={row}>
      <Action label={t('China realm', '国服', '國服', '중국 서버')} selected={props.realm === 'cn'}
        disabled={props.locked} onPress={() => props.onRealmChange('cn')} />
      <Action label={t('Global realm', '国际服', '國際服', '글로벌 서버')} selected={props.realm === 'global'}
        disabled={props.locked} onPress={() => props.onRealmChange('global')} />
    </View>
    <If when={failed()}>
      <Caption value={t('Could not read marketplace favorites.', '无法读取集市收藏。', '無法讀取市集收藏。', '거래소 즐겨찾기를 읽을 수 없습니다.')} />
      <Action label={t('Retry', '重试', '重試', '다시 시도')} disabled={props.locked} onPress={() => void load(props.realm)} />
    </If>
    <If when={!failed() && !library()}>
      <Caption value={t('Loading marketplace favorites…', '正在读取集市收藏…', '正在讀取市集收藏…', '거래소 즐겨찾기를 읽는 중…')} />
    </If>
    <If when={library()?.realm === props.realm}>
      <MarketFavoriteLibrary search={props.search} t={t} library={library()!} locked={props.locked} workbench initialListingId={props.initialListingId} onPin={props.onPin}
        onWriting={props.onWriting} onOpenSource={props.onOpenSource} onFindSimilar={props.onFindSimilar} onPrice={props.onPrice} trial={props.trial} />
    </If>
  </View>
}
