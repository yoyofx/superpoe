import { View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'

export function EquipmentDeleteAction(props: { t: Translate; locked: boolean; onStart: () => void }) {
  return <Action label={props.t('equipment.deleteEquipmentProgress')}
    disabled={props.locked} onPress={props.onStart} />
}

export function EquipmentDeleteConfirmation(props: {
  t: Translate; name: string; scope: 'build' | 'custom' | 'cn' | 'global'; locked: boolean; failed: boolean
  onConfirm: () => void; onCancel: () => void
}) {
  const { t } = props
  const description = () => {
    switch (props.scope) {
      case 'build': return t('equipment.thisRemovesTheLibraryEntryAndItsMetadataThe')
      case 'custom': return t('equipment.thisRemovesTheCustomEquipmentEntryAndIts')
      case 'cn': return t('equipment.deleteChinaWarning')
      case 'global': return t('equipment.deleteGlobalWarning')
    }
  }
  return <>
    <Caption value={t('equipment.deleteFromEquipmentLibraryLabel') + props.name} />
    <Caption value={description()} />
    <View style={row}>
      <Action label={t('equipment.confirmEquipmentDeletion')}
        disabled={props.locked} onPress={props.onConfirm} />
      <Action label={t('equipment.cancelEquipmentDeletion')}
        disabled={props.locked} onPress={props.onCancel} />
    </View>
    <If when={props.failed}><Caption value={t('equipment.couldNotDeleteEquipment')} /></If>
  </>
}
