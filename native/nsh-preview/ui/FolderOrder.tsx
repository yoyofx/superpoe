import { computed, List, signal, View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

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
        title: t('Reorder the main route', '调整主线路线顺序', '調整主線路線順序', '주 경로 순서 바꾸기'),
        save: t('Save route order', '保存路线顺序', '儲存路線順序', '경로 순서 저장'),
        cancel: t('Cancel route order', '取消路线排序', '取消路線排序', '경로 순서 변경 취소'),
        failed: t('Could not save route order.', '无法保存路线顺序。', '無法儲存路線順序。', '경로 순서를 저장할 수 없습니다.'),
      }
      case 'searches': return {
        title: t('Reorder searches in this view', '调整此视图中的搜索顺序', '調整此檢視中的搜尋順序', '이 보기의 검색 순서 바꾸기'),
        save: t('Save search order', '保存搜索顺序', '儲存搜尋順序', '검색 순서 저장'),
        cancel: t('Cancel search order', '取消调整搜索顺序', '取消調整搜尋順序', '검색 순서 변경 취소'),
        failed: t('Could not save search order.', '无法保存搜索顺序。', '無法儲存搜尋順序。', '검색 순서를 저장할 수 없습니다.'),
      }
      default: return {
        title: t('Reorder folders in this directory', '调整当前目录下的同级顺序', '調整目前目錄下的同層順序', '이 디렉터리의 폴더 순서 바꾸기'),
        save: t('Save folder order', '保存目录顺序', '儲存目錄順序', '폴더 순서 저장'),
        cancel: t('Cancel folder order', '取消调整顺序', '取消調整順序', '순서 변경 취소'),
        failed: t('Could not save folder order.', '无法保存目录顺序。', '無法儲存目錄順序。', '폴더 순서를 저장할 수 없습니다.'),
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
        <Action label={t('Move up: ', '上移：', '上移：', '위로 이동: ') + folder().name}
          disabled={props.locked || indexOf(folder().id) === 0} onPress={() => shift(folder().id, -1)} />
        <Action label={t('Move down: ', '下移：', '下移：', '아래로 이동: ') + folder().name}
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
