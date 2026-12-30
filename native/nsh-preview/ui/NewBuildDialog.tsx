import { cleanup, effect, host, Scroll, signal, Text, View } from 'nsh'
import { Button } from 'nsh/base'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import { translateClassName } from '@/i18n/classNames'
import type { Language } from '@/i18n/translationLoader'
import type { BuildRealm, TreeData } from '@/types/tree'
import versions from '../../../public/data/tree-versions.json'
import type { NewBuildInput } from './builds'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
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
  const title = () => t('common.newBuild')
  const heading = () => step() === 1 ? t('build.chooseAClass')
    : step() === 2 ? t('build.chooseAnAscendancy')
      : t('build.buildDetails')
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
        <Command icon="X" compact label={t('common.close')} onPress={props.onCancel} />
      </View>
      <View style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: '#39362e' }}>
        {[t('build.class'), t('stats.ascendancy'), t('build.details')].map((label, index) =>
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
          <If when={activeTree()} else={<Caption value={error() || t('build.loadingPassiveTreeProgress')} />}>
            <View style={{ ...row, alignItems: 'stretch' }}>
              {Object.entries(activeTree()?.constants.classes ?? {}).map(([id, cls]) => choice(className(cls.displayName || cls.name),
                t('build.ascendancyCount', { count: cls.ascendancies.length }),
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
            <Caption value={t('build.buildName')} />
            <Field label={t('build.newBuildName')} value={name()} onChange={name.set} onSubmit={create} />
            <Caption value={t('build.gameRealm')} />
            <View style={row}>
              <Action label={t('common.tencentCn')} selected={realm() === 'cn'} onPress={() => realm.set('cn')} />
              <Action label={t('common.global')} selected={realm() === 'global'} onPress={() => realm.set('global')} />
            </View>
            <Caption color="#8d8370" value={t('build.theRealmIsStoredPermanentlyWithThisBuild')} />
            <Caption value={t('build.passiveTreeVersion')} />
            <VersionChoices />
            <If when={activeTree()} else={<Caption value={error() || t('build.loadingPassiveTreeProgress')} />}>
              <If when={validChoice()} else={<Caption color="#e0b06b" value={t('build.thisClassOrAscendancyIsUnavailableChange')} />}>
                <Caption value={className(selectedClass()) + ' · ' + className(ascendancyId())} />
                <Caption color="#8d8370" value={t('build.startWithAnEmptyPassiveTreeClassAnd')} />
              </If>
            </If>
          </View>
        </If>
      </Scroll>
      <View style={{ ...row, paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: 1, borderColor: '#403b30' }}>
        <Command icon={step() > 1 ? 'ArrowLeft' : undefined} label={step() === 1 ? t('common.cancel') : t('build.back')}
          disabled={props.locked} onPress={() => { if (step() === 1) props.onCancel(); else step.set(player() ? step() - 1 : 1) }} />
        <View style={{ flexGrow: 1 }} />
        <Command primary label={step() === 3 ? t('build.createBuild') : t('common.next')}
          disabled={!canContinue()}
          onPress={() => { if (step() === 3) create(); else if (canContinue()) step.set(step() + 1) }} />
      </View>
    </View>
  </Dialog>
}
