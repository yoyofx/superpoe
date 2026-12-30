import { fetchPlannerAsset, loadGameTranslations } from './plannerAsset'
import { computed, host, signal, Text, View } from 'nsh'
import { encodeXmlToCode } from '@/engine/buildCode'
import { cleanAttributeSelections } from '@/engine/attributeNodes'
import { generateGameBuildPlanner, hasGameBuildPlannerErrors, type GameBuildPlannerExport } from '@/engine/gameBuildPlanner'
import { validateGameBuildPayload } from '@/engine/gameBuildPlannerFile'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import { translateGameText, type Language } from '@/i18n/translationLoader'
import { Caption, row } from './controls'
import { slotLabel } from './PaperDoll'
import { Button } from 'nsh/base'
import { Command, focusRing, Icon } from './WorkbenchShell'
import type { Translate } from '@/i18n/desktop'
import { projectPassiveTree } from './treeEdits'

export function PlannerPage(props: {
  session: ActiveBuildSession
  revision: number
  name: string
  sourceUrl?: string
  language: Language
  locked: boolean
  t: Translate
  runFileAction: (action: () => Promise<void>) => Promise<void>
}) {
  const t = props.t
  const draft = signal<{
    session: ActiveBuildSession; revision: number; name: string; language: Language; sourceUrl?: string; result: GameBuildPlannerExport
  } | null>(null)
  const saved = signal(false)
  const installed = signal('')
  const confirmInstall = signal(false)
  const generating = signal(false)
  const expanded = signal(false)

  const planner = computed(() => {
    const value = draft()
    return value?.session === props.session && value.revision === props.revision && value.name === props.name
      && value.language === props.language && value.sourceUrl === props.sourceUrl ? value.result : null
  })

  function generate() {
    void props.runFileAction(async () => {
      generating.set(true)
      expanded.set(false)
      draft.set(null)
      saved.set(false)
      installed.set('')
      confirmInstall.set(false)
      const { session, name, language, sourceUrl } = props
      const snapshot = session.object.snapshot()
      const tree = session.object.getTreeState()
      const treeVersion = tree.treeVersion
      const text = await host.call<string>('tree.data', { version: treeVersion })
      const treeData = parseTreeDataResource(JSON.parse(text), treeVersion)
      if (treeData.version.version !== treeVersion) throw new Error('Passive tree version does not match the active spec')
      const { context, allocated, weapon, attributes } = projectPassiveTree(treeData, tree)
      const ascendancy = tree.ascendancyInternalId || tree.ascendClassId
      if (ascendancy && !['0', 'nil'].includes(ascendancy.toLowerCase()) && !context.selectedAscendancyId) {
        throw new Error(`The imported ascendancy "${ascendancy}" could not be resolved`)
      }
      await loadGameTranslations(language).ready
      const result = await generateGameBuildPlanner({
        name, sourceUrl, language, treeVersion, ...context,
        allocatedNodes: allocated, nodeWeaponSets: weapon, nodeAttributeSelections: cleanAttributeSelections(treeData.nodes, allocated, attributes),
        importedBuildCode: encodeXmlToCode(snapshot.xml),
      }, fetchPlannerAsset)
      draft.set({ session, revision: snapshot.revision, name, language, sourceUrl, result })
    }).finally(() => generating.set(false))
  }

  function save() {
    void props.runFileAction(async () => {
      const build = planner()
      if (!build || hasGameBuildPlannerErrors(build)) return
      saved.set(false)
      const payload = validateGameBuildPayload({ content: build.json, fileName: build.fileName })
      saved.set(await host.call<boolean>('build.exportPlanner', payload, { timeout: 0 }))
    })
  }

  function install() {
    if (!confirmInstall()) {
      confirmInstall.set(true)
      return
    }
    void props.runFileAction(async () => {
      const build = planner()
      if (!build || hasGameBuildPlannerErrors(build)) return
      installed.set('')
      const payload = validateGameBuildPayload({ content: build.json, fileName: build.fileName })
      installed.set(await host.call<string>('build.installPlanner', payload, { timeout: 0 }))
      confirmInstall.set(false)
    })
  }

  const stats = () => planner()?.stats
  const skippedSkills = computed(() => [...new Set(planner()?.skippedSkills.map(item => translateGameText(item.name, props.language)))])
  const omittedSlots = computed(() => [...new Set(planner()?.omittedInventorySlots.map(name => slotLabel(name, t)))])
  const skipped = () => skippedSkills().length + omittedSlots().length
  const summary = () => t('build.unsupportedSkipped', { count: skipped() })
  const stat = (label: string, value: number | undefined) => <View style={{ flexGrow: 1, minWidth: 90,
    alignItems: 'center', gap: 4, paddingVertical: 12, paddingHorizontal: 6, backgroundColor: '#141612', borderWidth: 1, borderColor: '#403c32' }}>
    <Text style={{ color: '#d8c78e', fontSize: 17 }}>{String(value ?? 0)}</Text>
    <Text style={{ color: '#99907f', fontSize: 11 }}>{label}</Text>
  </View>
  return <View style={{ gap: 14, width: '100%', maxWidth: 660, padding: 18, borderWidth: 1, borderColor: '#403c31', backgroundColor: '#10120f' }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderWidth: 1,
      borderColor: '#403c31', backgroundColor: '#161813' }}>
      <View style={{ width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
        borderColor: '#65583d', backgroundColor: '#201d15' }}><Icon name="NotebookText" size={19} /></View>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text style={{ color: '#ddceaa', fontSize: 15 }}>{t('common.gamePlanner')}</Text>
        <Caption value={t('build.generateABuildFileForTheInGameBuildPlanner')} />
      </View>
    </View>
    <If when={!planner()}>
      <Command icon="RefreshCw" label={generating() ? t('build.generatingProgress')
        : t('build.generatePlannerFile')}
        primary onPress={generate} disabled={props.locked || generating()} />
    </If>
    <If when={planner()}>
      <View style={{ ...row, gap: 0, alignItems: 'stretch' }}>
        {stat(t('build.passives'), stats()?.passives)}
        {stat(t('build.weaponSetPassives'), stats()?.weaponSetPassives)}
        {stat(t('stats.skills'), stats()?.skills)}
        {stat(t('build.supports'), stats()?.supports)}
        {stat(t('build.equipmentHints'), stats()?.inventorySlots)}
      </View>
      <If when={planner()?.missingPassiveIds.length || planner()?.missingSkills.length}>
        <View style={{ gap: 6, padding: 10, borderWidth: 1, borderColor: '#80463c', backgroundColor: '#291713' }}>
          <If when={planner()?.missingPassiveIds.length}>
            <Caption color="#e2a494" value={t('build.unmappedPassivesLabel') + planner()?.missingPassiveIds.slice(0, 8).join(', ')} />
          </If>
          <If when={planner()?.missingSkills.length}>
            <Caption color="#e2a494" value={t('build.unmappedSkillsLabel') + planner()?.missingSkills.join(', ')} />
          </If>
        </View>
      </If>
      <If when={skipped() > 0}>
        <View style={{ borderWidth: 1, borderColor: '#70583a', backgroundColor: '#241c12' }}>
          <Button accessibilityLabel={summary()} onPress={() => expanded.set(!expanded())} focusVisibleStyle={focusRing}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10 }}>
            <Text style={{ flex: 1, fontSize: 12, color: '#e2bc7b' }}>{summary()}</Text>
            <Text style={{ color: '#e2bc7b' }}>{expanded() ? '▴' : '▾'}</Text>
          </Button>
          <If when={expanded()}>
            <View style={{ gap: 6, borderTopWidth: 1, borderColor: '#563f24', padding: 10 }}>
              <If when={skippedSkills().length}><Caption color="#e2bc7b" value={t('build.skippedSkillsLabel') + skippedSkills().join(', ')} /></If>
              <If when={omittedSlots().length}><Caption color="#e2bc7b" value={t('build.omittedSlotsLabel') + omittedSlots().join(', ')} /></If>
            </View>
          </If>
        </View>
      </If>
      <View style={{ ...row, justifyContent: 'flex-end' }}>
        <Command icon="RefreshCw" label={t('build.generateAgain')} onPress={generate} disabled={props.locked} />
        <Command icon="Save" primary label={t('build.saveBuildProgress')} onPress={save}
          disabled={props.locked || !planner() || hasGameBuildPlannerErrors(planner()!)} />
        <Command icon="Save" label={confirmInstall()
          ? t('build.confirmInstall')
          : t('build.installToGame')}
          onPress={install} disabled={props.locked || !planner() || hasGameBuildPlannerErrors(planner()!)} />
      </View>
      <If when={confirmInstall()}><Caption color="#e2bc7b" value={t('build.installingReplacesAnExistingPlannerFileWith')} /></If>
      <If when={saved()}><Caption color="#94bb90" value={t('build.savedGameBuildPlannerFile')} /></If>
      <If when={installed()}><Caption color="#94bb90" value={t('build.installedLabel') + installed()} /></If>
    </If>
  </View>
}
