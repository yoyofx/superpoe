import { cleanup, effect, host, Scroll, signal, Text, View } from 'nsh'
import { Button } from 'nsh/base'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import { translateClassName } from '@/i18n/classNames'
import type { Language } from '@/i18n/translationLoader'
import type { BuildRealm, TreeData } from '@/types/tree'
import versions from '../../../public/data/tree-versions.json'
import type { NewBuildInput } from './builds'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { InterfaceDialog as Dialog } from './interfaceScale'
import { Command, focusRing } from './WorkbenchShell'
import { Portrait, portraitSource } from './Portrait'

export function NewBuildDialog(props: {
  t: Translate
  language: Language
  defaultRealm: BuildRealm
  defaultVersion?: string
  locked: boolean
  onCancel: () => void
  onCreate: (tree: TreeData, input: NewBuildInput) => void
}) {
  const { t } = props
  const className = (value?: string) => value ? translateClassName(value, props.language) : ''
  const version = signal(versions.find(item => item === props.defaultVersion) ?? versions[0])
  const tree = signal<TreeData | null>(null)
  const error = signal('')
  const selectedClass = signal('')
  const ascendancyId = signal('')
  const step = signal(1)
  const name = signal('')
  const realm = signal(props.defaultRealm)
  let request = 0
  cleanup(() => { request += 1 })

  effect(() => {
    const target = version()
    const loading = ++request
    tree.set(null)
    error.set('')
    void host.call<string>('tree.data', { version: target }).then(value => {
      if (loading !== request) return
      const data = parseTreeDataResource(JSON.parse(value), target)
      if (data.version.version !== target) throw new Error('Passive tree version does not match the selected version')
      if (!selectedClass()) selectedClass.set(Object.values(data.constants.classes)[0]?.name ?? '')
      tree.set(data)
    }).catch((reason: unknown) => {
      if (loading === request) error.set(String(reason))
    })
  })

  function VersionChoices() {
    return <View style={row}>{versions.map(item => <Action label={item.replace('_', '.')} selected={version() === item}
      onPress={() => version.set(item)} />)}</View>
  }
  const activeTree = () => {
    const data = tree()
    return data?.version.version === version() ? data : null
  }
  // Class numbers are local to the tree version (e.g. Witch: 0 in 1.0, 5 in 0.5).
  const classId = () => Object.entries(activeTree()?.constants.classes ?? {}).find(([, cls]) => cls.name === selectedClass())?.[0] ?? ''
  const player = () => activeTree()?.constants.classes[classId()]
  const validChoice = () => !!player()?.ascendancies.some(asc => (asc.id || asc.name) === ascendancyId())
  const canContinue = () => !props.locked && !!player() && (step() === 1 || (validChoice() && (step() === 2 || !!name().trim())))
  const title = () => t('New build', '新建构筑', '新增構築', '새 빌드')
  const heading = () => step() === 1 ? t('Choose a class', '选择职业', '選擇職業', '클래스 선택')
    : step() === 2 ? t('Choose an ascendancy', '选择升华', '選擇昇華', '전직 선택')
      : t('Build details', '基础信息', '基本資訊', '빌드 정보')
  const selectClass = (value: string) => {
    selectedClass.set(value)
    ascendancyId.set('')
  }
  const create = () => {
    const data = activeTree()
    if (data && step() === 3 && canContinue()) {
      props.onCreate(data, { name: name(), realm: realm(), classId: classId(), ascendancyId: ascendancyId() })
    }
  }
  const choice = (label: string, description: string, selected: boolean, choose: () => void, wide = false, source?: string) =>
    <Button accessibilityLabel={label} selected={selected} onPress={choose} focusVisibleStyle={focusRing}
      hoverStyle={{ borderColor: '#806d4a', backgroundColor: '#202020' }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 76, padding: 9,
        flexGrow: 1, width: wide ? '100%' : '30%', minWidth: wide ? 0 : 170,
        borderWidth: 1, borderColor: selected ? '#8d7748' : '#3f3b33', backgroundColor: selected ? '#1d1b14' : '#141613' }}>
      <Portrait source={source} label={label} size={52} round />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text style={{ color: '#d5c7a9', fontSize: 13, numberOfLines: 1 }}>{label}</Text>
        <Text style={{ color: '#827a6b', fontSize: 11, numberOfLines: 1 }}>{description}</Text>
      </View>
      <If when={selected}><Text style={{ color: '#c7a967', fontSize: 16 }}>✓</Text></If>
    </Button>

  return <Dialog open role="dialog" accessibilityLabel={title()} animation="none" closeOnBackdropPress={false}
    onOpenChange={({ open }) => { if (!open) props.onCancel() }} backdropStyle={{ backgroundColor: '#000000bb' }}
    style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: 720, maxHeight: '100%', borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: '#333333', backgroundColor: '#101010' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18,
        paddingVertical: 12, borderBottomWidth: 1, borderColor: '#403b30', backgroundColor: '#161616' }}>
        <View style={{ gap: 3 }}><Text style={{ color: '#8a8170', fontSize: 11 }}>{title()}</Text>
          <Text style={{ color: '#f1f1f1', fontFamily: 'Georgia', fontSize: 18 }}>{heading()}</Text></View>
        <Command icon="X" compact label={t('Close', '关闭', '關閉', '닫기')} onPress={props.onCancel} />
      </View>
      <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: '#39362e' }}>
        {[t('Class', '职业', '職業', '클래스'), t('Ascendancy', '升华', '昇華', '전직'), t('Details', '基础信息', '基本資訊', '정보')].map((label, index) =>
          <View style={{ flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
            backgroundColor: step() === index + 1 ? '#202020' : '#101010' }}>
            <View style={{ width: 21, height: 21, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
              borderColor: step() === index + 1 ? '#8f7847' : '#333333' }}>
              <Text style={{ color: step() > index + 1 ? '#8ca98c' : '#c4ad78', fontSize: 11 }}>{step() > index + 1 ? '✓' : String(index + 1)}</Text>
            </View>
            <Text style={{ color: step() === index + 1 ? '#d0bd8b' : '#827c70', fontSize: 12 }}>{label}</Text>
          </View>)}
      </View>
      <Scroll style={{ flexShrink: 1 }} contentStyle={{ padding: 18, gap: 12 }}>
        <If when={step() === 1}>
          <If when={error()}><VersionChoices /></If>
          <If when={activeTree()} else={<Caption value={error() || t('Loading passive tree…', '正在读取天赋树…', '正在讀取天賦樹…', '패시브 트리 불러오는 중…')} />}>
            <View style={{ ...row, alignItems: 'stretch' }}>
              {Object.entries(activeTree()?.constants.classes ?? {}).map(([id, cls]) => choice(className(cls.displayName || cls.name),
                t(`${cls.ascendancies.length} ascendancies`, `${cls.ascendancies.length} 个升华`, `${cls.ascendancies.length} 個昇華`, `전직 ${cls.ascendancies.length}개`),
                classId() === id, () => selectClass(cls.name), false, portraitSource(version(), cls.background?.image)))}
            </View>
          </If>
        </If>
        <If when={step() === 2}>
          <View style={{ width: '100%', maxWidth: 540, alignSelf: 'center', gap: 7 }}>
            {(player()?.ascendancies ?? []).map(asc => choice(className(asc.displayName || asc.name), className(player()?.displayName || player()?.name),
              ascendancyId() === (asc.id || asc.name), () => ascendancyId.set(asc.id || asc.name), true, portraitSource(version(), asc.background?.image)))}
          </View>
        </If>
        <If when={step() === 3}>
          <View style={{ width: '100%', maxWidth: 540, alignSelf: 'center', gap: 10 }}>
            <Caption value={t('Build name', '构筑名称', '構築名稱', '빌드 이름')} />
            <Field label={t('New build name', '新构筑名称', '新構築名稱', '새 빌드 이름')} value={name()} onChange={name.set} onSubmit={create} />
            <Caption value={t('Game realm', '游戏区域', '遊戲區域', '게임 리전')} />
            <View style={row}>
              <Action label={t('Tencent CN', '腾讯服（国服）', '騰訊服（中國服）', 'Tencent 중국')} selected={realm() === 'cn'} onPress={() => realm.set('cn')} />
              <Action label={t('Global', '国际服', '國際服', '글로벌')} selected={realm() === 'global'} onPress={() => realm.set('global')} />
            </View>
            <Caption color="#8d8370" value={t('The realm is stored permanently with this build.', '区域会随构筑永久保存。', '區域會隨構築永久儲存。', '리전은 빌드에 영구 저장됩니다.')} />
            <Caption value={t('Passive tree version', '天赋树版本', '天賦樹版本', '패시브 트리 버전')} />
            <VersionChoices />
            <If when={activeTree()} else={<Caption value={error() || t('Loading passive tree…', '正在读取天赋树…', '正在讀取天賦樹…', '패시브 트리 불러오는 중…')} />}>
              <If when={validChoice()} else={<Caption color="#e0b06b" value={t('This class or ascendancy is unavailable. Change version or go back and choose again.', '此版本不支持所选职业或升华，请切换版本或返回重选。', '此版本不支援所選職業或昇華，請切換版本或返回重選。', '선택한 직업 또는 전직을 지원하지 않습니다. 버전을 변경하거나 돌아가서 다시 선택하세요.')} />}>
                <Caption value={className(selectedClass()) + ' · ' + className(ascendancyId())} />
                <Caption color="#8d8370" value={t('Start with an empty passive tree. Class and ascendancy roots cost no points.', '从空白天赋盘开始，职业和升华起点不消耗天赋点。', '從空白天賦盤開始，職業和昇華起點不消耗天賦點。', '빈 트리에서 시작합니다. 직업과 전직 시작점은 포인트를 소모하지 않습니다.')} />
              </If>
            </If>
          </View>
        </If>
      </Scroll>
      <View style={{ ...row, paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: 1, borderColor: '#403b30' }}>
        <Command icon={step() > 1 ? 'ArrowLeft' : undefined} label={step() === 1 ? t('Cancel', '取消', '取消', '취소') : t('Back', '上一步', '上一步', '이전')}
          disabled={props.locked} onPress={() => { if (step() === 1) props.onCancel(); else step.set(player() ? step() - 1 : 1) }} />
        <View style={{ flexGrow: 1 }} />
        <Command primary label={step() === 3 ? t('Create build', '创建构筑', '建立構築', '빌드 생성') : t('Next', '下一步', '下一步', '다음')}
          disabled={!canContinue()}
          onPress={() => { if (step() === 3) create(); else if (canContinue()) step.set(step() + 1) }} />
      </View>
    </View>
  </Dialog>
}
