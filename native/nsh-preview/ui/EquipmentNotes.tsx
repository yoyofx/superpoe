import { View } from 'nsh'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'

export function EquipmentNoteAction(props: { t: Translate; locked: boolean; onEdit: () => void }) {
  return <Action label={props.t('Edit equipment note…', '编辑装备备注…', '編輯裝備備註…', '장비 메모 편집…')}
    disabled={props.locked} onPress={props.onEdit} />
}

export function EquipmentNoteEditor(props: {
  t: Translate; name: string; text: string; locked: boolean; failed: boolean
  onChange: (text: string) => void; onSave: () => void; onCancel: () => void
}) {
  const { t } = props
  return <>
    <Caption value={t('Editing note: ', '编辑备注：', '編輯備註：', '메모 편집: ') + props.name} />
    <Caption value={t('Up to 4,000 characters. Save an empty note to remove it.', '最多 4,000 个字符。清空并保存可移除备注。', '最多 4,000 個字元。清空並儲存可移除備註。', '최대 4,000자입니다. 비워 두고 저장하면 메모가 삭제됩니다.')} />
    <Field label={t('Equipment note', '装备备注', '裝備備註', '장비 메모')}
      value={props.text} disabled={props.locked} multiline autoFocus onChange={props.onChange} />
    <View style={row}>
      <Action label={t('Save equipment note', '保存装备备注', '儲存裝備備註', '장비 메모 저장')} disabled={props.locked} onPress={props.onSave} />
      <Action label={t('Cancel note editing', '取消编辑备注', '取消編輯備註', '메모 편집 취소')} disabled={props.locked} onPress={props.onCancel} />
    </View>
    <If when={props.failed}>
      <Caption value={t('Could not save equipment note.', '无法保存装备备注。', '無法儲存裝備備註。', '장비 메모를 저장할 수 없습니다.')} />
    </If>
  </>
}
