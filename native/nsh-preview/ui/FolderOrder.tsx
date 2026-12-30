import { computed, List, signal, View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'

interface Folder { id: string; name: string }

export function FolderOrder(props: {
  t: Translate; folders: Folder[]; locked: boolean; kind?: 'folders' | 'searches' | 'route'
  onSave: (beforeIds: string[], orderedIds: string[]) => Promise<boolean>; onCancel: () => void
}) {
  const { t } = props
  const before = props.folders.map(({ id }) => id)
  const folders = signal(props.folders)
  const changed = computed(() => folders().some(({ id }, index) => id !== before[index]))
  const failed = signal(false)
  const indexOf = (id: string) => folders().findIndex((folder) => folder.id === id)
  const copy = computed(() => {
    switch (props.kind) {
      case 'route': return {
        title: t('equipment.reorderTheMainRoute'),
        save: t('equipment.saveRouteOrder'),
        cancel: t('equipment.cancelRouteOrder'),
        failed: t('equipment.couldNotSaveRouteOrder'),
      }
      case 'searches': return {
        title: t('equipment.reorderSearchesInThisView'),
        save: t('equipment.saveSearchOrder'),
        cancel: t('equipment.cancelSearchOrder'),
        failed: t('equipment.couldNotSaveSearchOrder'),
      }
      default: return {
        title: t('equipment.reorderFoldersInThisDirectory'),
        save: t('equipment.saveFolderOrder'),
        cancel: t('equipment.cancelFolderOrder'),
        failed: t('equipment.couldNotSaveFolderOrder'),
      }
    }
  })

  function shift(id: string, direction: -1 | 1) {
    const index = indexOf(id)
    const next = index + direction
    if (props.locked || index < 0 || next < 0 || next >= folders().length) return
    const reordered = folders().slice()
    const [folder] = reordered.splice(index, 1)
    reordered.splice(next, 0, folder)
    folders.set(reordered)
    failed.set(false)
  }

  async function save() {
    if (props.locked || !changed()) return
    failed.set(false)
    if (!await props.onSave(before, folders().map(({ id }) => id))) failed.set(true)
  }

  return <View style={{ gap: 8 }}>
    <Caption value={copy().title} />
    <List each={folders()} keyExtractor={(folder: Folder) => folder.id} estimatedItemSize={40} style={{ height: 170 }}>
      {(folder: () => Folder) => <View style={row}>
        <Caption value={folder().name} />
        <Action label={t('equipment.moveUpLabel') + folder().name}
          disabled={props.locked || indexOf(folder().id) === 0} onPress={() => shift(folder().id, -1)} />
        <Action label={t('equipment.moveDownLabel') + folder().name}
          disabled={props.locked || indexOf(folder().id) === folders().length - 1} onPress={() => shift(folder().id, 1)} />
      </View>}
    </List>
    <View style={row}>
      <Action label={copy().save} disabled={props.locked || !changed()} onPress={() => void save()} />
      <Action label={copy().cancel} disabled={props.locked} onPress={props.onCancel} />
    </View>
    <If when={failed()}><Caption value={copy().failed} /></If>
  </View>
}
