import { View } from 'nsh'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'

export function EquipmentNoteAction(props: { t: Translate; locked: boolean; onEdit: () => void }) {
  return <Action label={props.t('equipment.editEquipmentNoteProgress')}
    disabled={props.locked} onPress={props.onEdit} />
}

export function EquipmentNoteEditor(props: {
  t: Translate; name: string; text: string; locked: boolean; failed: boolean
  onChange: (text: string) => void; onSave: () => void; onCancel: () => void
}) {
  const { t } = props
  return <>
    <Caption value={t('common.editingNoteLabel') + props.name} />
    <Caption value={t('common.upTo4000CharactersSaveAnEmptyNoteToRemoveIt')} />
    <Field label={t('equipment.equipmentNote')}
      value={props.text} disabled={props.locked} multiline autoFocus onChange={props.onChange} />
    <View style={row}>
      <Action label={t('equipment.saveEquipmentNote')} disabled={props.locked} onPress={props.onSave} />
      <Action label={t('common.cancelNoteEditing')} disabled={props.locked} onPress={props.onCancel} />
    </View>
    <If when={props.failed}>
      <Caption value={t('equipment.couldNotSaveEquipmentNote')} />
    </If>
  </>
}
