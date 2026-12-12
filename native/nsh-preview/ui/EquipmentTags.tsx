import { View } from 'nsh'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'

export function EquipmentTagActions(props: { t: Translate; tags: string[]; locked: boolean; onEdit: () => void }) {
  const { t } = props
  const joined = () => props.tags.join(' · ')
  return <>
    <Action label={t('Edit equipment tags…', '编辑装备标签…', '編輯裝備標籤…', '장비 태그 편집…')}
      disabled={props.locked} onPress={props.onEdit} />
    <If when={joined()}>
      <Caption value={t('Tags: ', '标签：', '標籤：', '태그: ') + (joined().length > 96 ? joined().slice(0, 96) + '…' : joined())} />
    </If>
  </>
}

export function EquipmentTagEditor(props: {
  t: Translate; name: string; text: string; locked: boolean; failed: boolean
  onChange: (text: string) => void; onSave: () => void; onCancel: () => void
}) {
  const { t } = props
  return <>
    <Caption value={t('Editing tags: ', '编辑标签：', '編輯標籤：', '태그 편집: ') + props.name} />
    <Caption value={t('One tag per line, up to 32 tags of 64 characters each.', '每行一个标签，最多 32 个，每个最多 64 个字符。', '每行一個標籤，最多 32 個，每個最多 64 個字元。', '한 줄에 태그 하나를 입력하세요. 최대 32개, 각 64자까지 가능합니다.')} />
    <Field label={t('Equipment tags, one per line', '装备标签，每行一个', '裝備標籤，每行一個', '장비 태그, 한 줄에 하나')}
      value={props.text} disabled={props.locked} multiline autoFocus onChange={props.onChange} />
    <View style={row}>
      <Action label={t('Save equipment tags', '保存装备标签', '儲存裝備標籤', '장비 태그 저장')} disabled={props.locked} onPress={props.onSave} />
      <Action label={t('Cancel tag editing', '取消编辑标签', '取消編輯標籤', '태그 편집 취소')} disabled={props.locked} onPress={props.onCancel} />
    </View>
    <If when={props.failed}>
      <Caption value={t('Could not save equipment tags.', '无法保存装备标签。', '無法儲存裝備標籤。', '장비 태그를 저장할 수 없습니다.')} />
    </If>
  </>
}
