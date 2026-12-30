import { Action } from './controls'
import type { Translate } from '@/i18n/desktop'

export function EquipmentArchiveAction(props: { t: Translate; archived: boolean; locked: boolean; onToggle: () => void }) {
  return <Action label={props.archived ? props.t('equipment.unarchiveEquipment')
    : props.t('equipment.archiveEquipment')}
    disabled={props.locked} onPress={props.onToggle} />
}

export function EquipmentArchiveVisibility(props: { t: Translate; shown: boolean; locked: boolean; onToggle: () => void }) {
  return <Action label={props.shown ? props.t('equipment.hideArchivedEquipment')
    : props.t('equipment.showArchivedEquipment')}
    disabled={props.locked} selected={props.shown} onPress={props.onToggle} />
}
