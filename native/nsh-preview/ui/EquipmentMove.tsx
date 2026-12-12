import { View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

export function EquipmentMoveAction(props: { t: Translate; locked: boolean; onStart: () => void }) {
  return <Action label={props.t('Move to folder…', '移动到目录…', '移動到目錄…', '폴더로 이동…')}
    disabled={props.locked} onPress={props.onStart} />
}

export function EquipmentMoveControls(props: {
  t: Translate; name?: string; canMove: boolean; locked: boolean; onConfirm: () => void; onCancel: () => void
}) {
  const { t } = props
  return <View style={row}>
    <If when={props.name}>
      <Caption value={t('Moving equipment: ', '移动装备：', '移動裝備：', '장비 이동: ') + props.name} />
    </If>
    <Action label={t('Move here', '移动到此处', '移動到這裡', '여기로 이동')} disabled={!props.canMove} onPress={props.onConfirm} />
    <Action label={t('Cancel move', '取消移动', '取消移動', '이동 취소')} disabled={props.locked} onPress={props.onCancel} />
  </View>
}
