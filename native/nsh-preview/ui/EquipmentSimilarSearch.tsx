import type { MarketRealm } from '@/types/market'
import { Action } from './controls'
import type { Translate } from '@/i18n/desktop'

export interface EquipmentSimilarDraft { similar?: boolean; realm: MarketRealm; league: string; text: string }

export function EquipmentSimilarSearchAction(props: { t: Translate; locked: boolean; onOpen: () => void }) {
  return <Action label={props.t('equipment.findSimilarOnMarket')}
    disabled={props.locked} onPress={props.onOpen} />
}
