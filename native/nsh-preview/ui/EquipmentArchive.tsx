import { Action } from './controls'
import type { Translate } from './editors'

export function EquipmentArchiveAction(props: { t: Translate; archived: boolean; locked: boolean; onToggle: () => void }) {
  return <Action label={props.archived ? props.t('Unarchive equipment', '取消归档装备', '取消歸檔裝備', '장비 보관 해제')
    : props.t('Archive equipment', '归档装备', '歸檔裝備', '장비 보관')}
    disabled={props.locked} onPress={props.onToggle} />
}

export function EquipmentArchiveVisibility(props: { t: Translate; shown: boolean; locked: boolean; onToggle: () => void }) {
  return <Action label={props.shown ? props.t('Hide archived equipment', '隐藏归档装备', '隱藏歸檔裝備', '보관된 장비 숨기기')
    : props.t('Show archived equipment', '显示归档装备', '顯示歸檔裝備', '보관된 장비 표시')}
    disabled={props.locked} selected={props.shown} onPress={props.onToggle} />
}
