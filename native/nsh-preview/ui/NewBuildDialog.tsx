import { cleanup, effect, host, signal, View } from 'nsh'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import type { BuildRealm, TreeData } from '@/types/tree'
import versions from '../../../public/data/tree-versions.json'
import type { NewBuildInput } from './builds'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { InterfaceDialog as Dialog } from './interfaceScale'

export function NewBuildDialog(props: {
  t: Translate
  defaultRealm: BuildRealm
  locked: boolean
  onCancel: () => void
  onCreate: (tree: TreeData, input: NewBuildInput) => void
}) {
  const { t } = props
  const version = signal(versions[0])
  const tree = signal<TreeData | null>(null)
  const error = signal('')
  const classId = signal('')
  const ascendancyId = signal('')
  const details = signal(false)
  const name = signal('')
  const realm = signal(props.defaultRealm)
  let request = 0
  cleanup(() => { request += 1 })

  effect(() => {
    const target = version()
    const loading = ++request
    tree.set(null)
    error.set('')
    classId.set('')
    ascendancyId.set('')
    void host.call<string>('tree.data', { version: target }).then(value => {
      if (loading !== request) return
      const data = parseTreeDataResource(JSON.parse(value), target)
      if (data.version.version !== target) throw new Error('Passive tree version does not match the selected version')
      tree.set(data)
    }).catch((reason: unknown) => {
      if (loading === request) error.set(String(reason))
    })
  })

  const activeTree = () => {
    const data = tree()
    return data?.version.version === version() ? data : null
  }
  const player = () => activeTree()?.constants.classes[classId()]
  const title = () => t('New build', '新建构筑', '新增構築', '새 빌드')
  const selectClass = (id: string) => {
    if (classId() === id) return
    classId.set(id)
    ascendancyId.set('')
  }
  const create = () => {
    const data = activeTree()
    if (data && player() && name().trim() && !props.locked) {
      props.onCreate(data, { name: name(), realm: realm(), classId: classId(), ascendancyId: ascendancyId() })
    }
  }

  return <Dialog open role="dialog" accessibilityLabel={title()} animation="none" closeOnBackdropPress={false}
    onOpenChange={({ open }) => { if (!open) props.onCancel() }} backdropStyle={{ backgroundColor: '#101822aa' }}
    style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: 560, gap: 12, padding: 16, borderRadius: 6, backgroundColor: '#192536' }}>
      <Caption value={title()} />
      <If when={!details()}>
        <Caption value={t('Passive tree version', '天赋树版本', '天賦樹版本', '패시브 트리 버전')} />
        <View style={row}>
          {versions.map(item => <Action label={item.replace('_', '.')} selected={version() === item}
            onPress={() => version.set(item)} />)}
        </View>
        <Caption value={t('Choose a class', '选择职业', '選擇職業', '클래스 선택')} />
        <If when={activeTree()} else={<Caption value={error() || t('Loading passive tree…', '正在读取天赋树…', '正在讀取天賦樹…', '패시브 트리 불러오는 중…')} />}>
          <View style={row}>
            {Object.entries(activeTree()?.constants.classes ?? {}).map(([id, cls]) => <Action label={cls.displayName || cls.name}
              selected={classId() === id} onPress={() => selectClass(id)} />)}
          </View>
        </If>
      </If>
      <If when={details()}>
        <Caption value={t('Choose an ascendancy', '选择升华', '選擇昇華', '전직 선택')} />
        <View style={row}>
          <Action label={t('No ascendancy', '未选择升华', '未選擇昇華', '전직 없음')} selected={!ascendancyId()} onPress={() => ascendancyId.set('')} />
          {(player()?.ascendancies ?? []).map(asc => <Action label={asc.displayName || asc.name}
            selected={ascendancyId() === (asc.id || asc.name)} onPress={() => ascendancyId.set(asc.id || asc.name)} />)}
        </View>
        <Field label={t('New build name', '新构筑名称', '新構築名稱', '새 빌드 이름')} value={name()} onChange={name.set} onSubmit={create} />
        <Caption value={t('Game realm', '游戏区域', '遊戲區域', '게임 리전')} />
        <View style={row}>
          <Action label={t('Global', '国际服', '國際服', '글로벌')} selected={realm() === 'global'} onPress={() => realm.set('global')} />
          <Action label={t('Tencent CN', '腾讯服（国服）', '騰訊服（中國服）', 'Tencent 중국')} selected={realm() === 'cn'} onPress={() => realm.set('cn')} />
        </View>
      </If>
      <View style={row}>
        <Action label={t('Cancel', '取消', '取消', '취소')} onPress={props.onCancel} />
        <If when={details()} else={<Action label={t('Next', '下一步', '下一步', '다음')} disabled={!player()}
          onPress={() => { if (player()) details.set(true) }} />}>
          <Action label={t('Back', '上一步', '上一步', '이전')} onPress={() => details.set(false)} />
          <Action label={t('Create build', '创建构筑', '建立構築', '빌드 생성')} disabled={props.locked || !player() || !name().trim()} onPress={create} />
        </If>
      </View>
    </View>
  </Dialog>
}
