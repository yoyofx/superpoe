import { View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

export function EquipmentDeleteAction(props: { t: Translate; locked: boolean; onStart: () => void }) {
  return <Action label={props.t('Delete equipment…', '删除装备…', '刪除裝備…', '장비 삭제…')}
    disabled={props.locked} onPress={props.onStart} />
}

export function EquipmentDeleteConfirmation(props: {
  t: Translate; name: string; scope: 'build' | 'custom' | 'cn' | 'global'; locked: boolean; failed: boolean
  onConfirm: () => void; onCancel: () => void
}) {
  const { t } = props
  const description = () => {
    switch (props.scope) {
      case 'build': return t('This removes the library entry and its metadata. The original build is unchanged. This cannot be undone.', '将删除装备库条目及其附属数据。原构筑不变，此操作无法撤销。', '將刪除裝備庫條目及其附屬資料。原構築不變，此操作無法復原。', '보관함 항목과 관련 데이터가 삭제됩니다. 원본 빌드는 유지되며, 이 작업은 되돌릴 수 없습니다.')
      case 'custom': return t('This removes the custom equipment entry and its metadata. This cannot be undone.', '将删除自定义装备条目及其附属数据，此操作无法撤销。', '將刪除自訂裝備條目及其附屬資料，此操作無法復原。', '사용자 지정 장비 항목과 관련 데이터가 삭제되며, 이 작업은 되돌릴 수 없습니다.')
      case 'cn': return t('This removes the saved entry and its metadata from the China realm. This cannot be undone.', '将删除国服收藏条目及其附属数据，此操作无法撤销。', '將刪除國服收藏條目及其附屬資料，此操作無法復原。', '중국 서버의 즐겨찾기 항목과 관련 데이터가 삭제되며, 이 작업은 되돌릴 수 없습니다.')
      case 'global': return t('This removes the saved entry and its metadata from the Global realm. This cannot be undone.', '将删除国际服收藏条目及其附属数据，此操作无法撤销。', '將刪除國際服收藏條目及其附屬資料，此操作無法復原。', '글로벌 서버의 즐겨찾기 항목과 관련 데이터가 삭제되며, 이 작업은 되돌릴 수 없습니다.')
    }
  }
  return <>
    <Caption value={t('Delete from equipment library: ', '从装备库删除：', '從裝備庫刪除：', '장비 보관함에서 삭제: ') + props.name} />
    <Caption value={description()} />
    <View style={row}>
      <Action label={t('Confirm equipment deletion', '确认删除装备', '確認刪除裝備', '장비 삭제 확인')}
        disabled={props.locked} onPress={props.onConfirm} />
      <Action label={t('Cancel equipment deletion', '取消删除装备', '取消刪除裝備', '장비 삭제 취소')}
        disabled={props.locked} onPress={props.onCancel} />
    </View>
    <If when={props.failed}><Caption value={t('Could not delete equipment.', '无法删除装备。', '無法刪除裝備。', '장비를 삭제할 수 없습니다.')} /></If>
  </>
}
