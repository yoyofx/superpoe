import { Action } from './controls'
import type { Translate } from '@/i18n/desktop'

export function EquipmentOpenSourceAction(props: { t: Translate; name: string; locked: boolean; onOpen: () => void }) {
  return <Action label={props.t('common.openSourceLabel') + props.name}
    disabled={props.locked} onPress={props.onOpen} />
}
