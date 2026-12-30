import { View } from 'nsh'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'

export function EquipmentTagActions(props: { t: Translate; tags: string[]; locked: boolean; onEdit: () => void }) {
  const { t } = props
  const joined = () => props.tags.join(' · ')
  return <>
    <Action label={t('equipment.editEquipmentTagsProgress')}
      disabled={props.locked} onPress={props.onEdit} />
    <If when={joined()}>
      <Caption value={t('equipment.tagsLabel') + (joined().length > 96 ? joined().slice(0, 96) + '…' : joined())} />
    </If>
  </>
}

export function EquipmentTagEditor(props: {
  t: Translate; name: string; text: string; locked: boolean; failed: boolean
  onChange: (text: string) => void; onSave: () => void; onCancel: () => void
}) {
  const { t } = props
  return <>
    <Caption value={t('common.editingTagsLabel') + props.name} />
    <Caption value={t('common.oneTagPerLineUpTo32TagsOf64CharactersEach')} />
    <Field label={t('equipment.equipmentTagsOnePerLine')}
      value={props.text} disabled={props.locked} multiline autoFocus onChange={props.onChange} />
    <View style={row}>
      <Action label={t('equipment.saveEquipmentTags')} disabled={props.locked} onPress={props.onSave} />
      <Action label={t('common.cancelTagEditing')} disabled={props.locked} onPress={props.onCancel} />
    </View>
    <If when={props.failed}>
      <Caption value={t('equipment.couldNotSaveEquipmentTags')} />
    </If>
  </>
}
