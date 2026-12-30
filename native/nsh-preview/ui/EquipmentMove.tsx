import { View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'

export function EquipmentMoveAction(props: { t: Translate; locked: boolean; onStart: () => void }) {
  return <Action label={props.t('equipment.moveToFolderProgress')}
    disabled={props.locked} onPress={props.onStart} />
}

export function EquipmentMoveControls(props: {
  t: Translate; name?: string; canMove: boolean; locked: boolean; onConfirm: () => void; onCancel: () => void
}) {
  const { t } = props
  return <View style={row}>
    <If when={props.name}>
      <Caption value={t('equipment.movingEquipmentLabel') + props.name} />
    </If>
    <Action label={t('equipment.moveHere')} disabled={!props.canMove} onPress={props.onConfirm} />
    <Action label={t('equipment.cancelMove')} disabled={props.locked} onPress={props.onCancel} />
  </View>
}
