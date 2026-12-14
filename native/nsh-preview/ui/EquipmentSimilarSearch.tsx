import type { MarketRealm } from '@/types/market'
import { Action } from './controls'
import type { Translate } from './editors'

export interface EquipmentSimilarDraft { similar?: boolean; realm: MarketRealm; league: string; text: string }

export function EquipmentSimilarSearchAction(props: { t: Translate; locked: boolean; onOpen: () => void }) {
  return <Action label={props.t('Find similar on market', '集市找相似', '市集找相似', '거래소에서 유사 장비 찾기')}
    disabled={props.locked} onPress={props.onOpen} />
}
