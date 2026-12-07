import { cleanup, effect, host, signal, View } from 'nsh'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import { MarketFavoriteLibrary, type MarketFavorites, type MarketFavoriteSourceTarget } from './MarketFavoriteLibrary'
import type { EquipmentDetailTarget } from './EquipmentDetailWindow'
import type { EquipmentSimilarDraft } from './EquipmentSimilarSearch'

export function MarketEquipmentFavorites(props: {
  t: Translate; defaultRealm: MarketRealm; locked: boolean; onPin: (target: EquipmentDetailTarget) => void
  onWriting: (writing: boolean) => void
  onOpenSource: (target: MarketFavoriteSourceTarget) => void
  onFindSimilar: (draft: EquipmentSimilarDraft) => void
}) {
  const { t } = props
  const realm = signal(props.defaultRealm)
  const library = signal<MarketFavorites | null>(null)
  const failed = signal(false)
  let request = 0
  cleanup(() => { request += 1 })

  async function load(selected: MarketRealm) {
    const id = ++request
    library.set(null)
    failed.set(false)
    try {
      const result = await host.call('equipment.market.list', { realm: selected }) as MarketFavorites
      if (id !== request) return
      if (result.realm !== selected) throw new Error('Wrong marketplace realm')
      library.set(result)
    } catch { if (id === request) failed.set(true) }
  }

  effect(() => { void load(realm()) })

  return <View style={{ flex: 1, gap: 8, padding: 14, backgroundColor: '#192536', borderRadius: 6 }}>
    <View style={row}>
      <Action label={t('China realm', '国服', '國服', '중국 서버')} selected={realm() === 'cn'}
        disabled={props.locked} onPress={() => realm.set('cn')} />
      <Action label={t('Global realm', '国际服', '國際服', '글로벌 서버')} selected={realm() === 'global'}
        disabled={props.locked} onPress={() => realm.set('global')} />
    </View>
    <If when={failed()}>
      <Caption value={t('Could not read marketplace favorites.', '无法读取集市收藏。', '無法讀取市集收藏。', '거래소 즐겨찾기를 읽을 수 없습니다.')} />
      <Action label={t('Retry', '重试', '重試', '다시 시도')} disabled={props.locked} onPress={() => void load(realm())} />
    </If>
    <If when={!failed() && !library()}>
      <Caption value={t('Loading marketplace favorites…', '正在读取集市收藏…', '正在讀取市集收藏…', '거래소 즐겨찾기를 읽는 중…')} />
    </If>
    <If when={library()?.realm === realm()}>
      <MarketFavoriteLibrary t={t} library={library()!} locked={props.locked} workbench onPin={props.onPin}
        onWriting={props.onWriting} onOpenSource={props.onOpenSource} onFindSimilar={props.onFindSimilar} />
    </If>
  </View>
}
