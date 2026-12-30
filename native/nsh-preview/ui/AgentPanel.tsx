import { cleanup, effect, host, Scroll, signal, Text, View } from 'nsh'
import { Command, Icon } from './WorkbenchShell'
import { inspectBuildHealth, inspectCurrentSkill } from '@/agent/core/tools/buildSummary'
import { AgentEquipmentForm, AgentEquipmentReport, compareSnapshotEquipment, type AgentCandidateOrigin } from './AgentEquipmentComparison'
import { AgentEquipmentLibrary } from './AgentEquipmentLibrary'
import { AgentSlotTradeDraft, type AgentFindBetterDraft, type AgentPriceDraft, type AgentSlotTradeContext } from './AgentSlotTradeDraft'
import { parseEquipmentObject } from '@/engine/equipment'
import type { AgentEquipmentResult } from '@/types/agent'
import { parseSkillsXml } from '@/engine/skills'
import { AgentQuestions, AgentScopeControl, type AgentConversation } from './AgentQuestions'
import { AgentSkillReport } from './AgentSkillReport'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { CalcResult } from '@/types/calc'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'

declare const __SUPERPOE_NSH_MARKET__: boolean

type BuildRevision = { session: ActiveBuildSession; revision: number }
type TradeMode = 'price' | 'weighted'
type Report = {
  session: ActiveBuildSession
  revision: number
  name: string
  data: { task: 'health'; health: ReturnType<typeof inspectBuildHealth> }
    | { task: 'equipment'; slot: string; candidates: AgentEquipmentResult[]; origins?: AgentCandidateOrigin[] }
    | { task: 'skill'; skill: ReturnType<typeof inspectCurrentSkill>; configured: boolean }
}

const value = (n: number | null | undefined, unit = '') =>
  typeof n === 'number' && Number.isFinite(n) ? n.toFixed(2) + unit : '—'

export function AgentPanel(props: {
  sideBySide: boolean; settings: () => void; open: boolean; session: ActiveBuildSession | null; revision: number; buildName: string; locked: boolean
  tradeRealm: AgentSlotTradeContext['realm']; openPriceCheck: (draft: AgentPriceDraft) => void; openFindBetter: (draft: AgentFindBetterDraft) => void
  canPreviewUpdate: boolean; openUpdatePreview: () => void
  t: Translate; conversation: AgentConversation; questionsOpen: boolean; toggleQuestions: () => void; close: () => void; openEquipment: () => void; openSkills: (groupId?: string) => void
}) {
  const { t } = props
  const report = signal<Report | null>(null)
  const running = signal(false)
  const failed = signal(false)
  const equipmentFormOpen = signal(false)
  const libraryForm = signal<BuildRevision | null>(null)
  const tradeForm = signal<(AgentSlotTradeContext & { mode: TradeMode }) | null>(null)
  const matchesBuild = (target: BuildRevision | null) => !!target && target.session === props.session && target.revision === props.revision
  const libraryFormOpen = () => matchesBuild(libraryForm())
  const tradeMode = () => matchesBuild(tradeForm()) && tradeForm()?.realm === props.tradeRealm ? tradeForm()?.mode : undefined
  effect(() => { if (!props.open || !tradeMode()) tradeForm.set(null) })
  function toggleTradeForm(mode: TradeMode) {
    const session = props.session
    equipmentFormOpen.set(false)
    libraryForm.set(null)
    tradeForm.set(!session || tradeMode() === mode ? null : { session, revision: props.revision, realm: props.tradeRealm, mode })
  }
  let libraryTrial: (BuildRevision & { controller: AbortController }) | undefined
  effect(() => {
    const { open, session, revision } = props
    if (libraryTrial && (!open || session !== libraryTrial.session || revision !== libraryTrial.revision)) libraryTrial.controller.abort()
  })
  cleanup(() => { libraryTrial?.controller.abort() })
  const equipmentReport = () => {
    const data = report()?.data
    return data?.task === 'equipment' ? data : undefined
  }
  const equipmentSlots = () => {
    const session = props.session
    props.revision
    const equipment = session && parseEquipmentObject(session.object)
    return equipment ? equipment.itemSets.find(({ id }) => id === equipment.activeItemSetId)?.slots.map(({ name }) => name) ?? [] : []
  }
  const health = () => {
    const data = report()?.data
    return data?.task === 'health' ? data.health : undefined
  }
  const skillReport = () => {
    const data = report()?.data
    return data?.task === 'skill' ? data : undefined
  }
  const stale = () => {
    const current = report()
    return current !== null && (current.session !== props.session || current.revision !== props.revision)
  }
  const resistLabel = (type: 'Fire' | 'Cold' | 'Lightning') => ({
    Fire: t('agent.fireResistance'),
    Cold: t('agent.coldResistance'),
    Lightning: t('agent.lightningResistance'),
  })[type]

  async function runTask(task: 'health' | 'skill' | 'equipment', slot = '', candidates: string[] = [], origins?: AgentCandidateOrigin[]) {
    const session = props.session
    if (!session || running() || props.locked || (origins && !libraryFormOpen())) return
    const snapshot = session.object.snapshot()
    const name = props.buildName
    const trial = origins && { session, revision: snapshot.revision, controller: new AbortController() }
    if (trial) { libraryTrial = trial; report.set(null) }
    equipmentFormOpen.set(false)
    libraryForm.set(null)
    tradeForm.set(null)
    running.set(true)
    failed.set(false)
    try {
      const calculate = (characterOnly: boolean) =>
        host.call('build.calculate', { xml: snapshot.xml, characterOnly }, { timeout: 0 }) as Promise<CalcResult>
      const context = { session, revision: snapshot.revision, name }
      if (task === 'health') {
        const [attack, defence] = await Promise.all([calculate(false), calculate(true)])
        report.set({ ...context, data: { task, health: inspectBuildHealth(attack, defence) } })
      } else if (task === 'equipment') {
        const results = await compareSnapshotEquipment(snapshot.xml, snapshot.revision, name, slot, candidates, trial?.controller.signal)
        if (trial && (trial.controller.signal.aborted || !props.open || !matchesBuild(trial))) return
        report.set({ ...context, data: { task, slot, candidates: results, origins } })
      } else {
        const skills = parseSkillsXml(snapshot.xml)
        const group = skills.groups.find((item) => item.id === skills.activeGroupId)
        const skill = group ? inspectCurrentSkill(await calculate(false), group.id) : null
        report.set({ ...context, data: { task, skill, configured: group?.includeInFullDps ?? false } })
      }
    } catch {
      if (!trial?.controller.signal.aborted) failed.set(true)
    } finally {
      if (trial) libraryTrial = undefined
      running.set(false)
    }
  }

  const toggleLabel = () => props.questionsOpen ? t('agent.offlineTasks')
    : t('agent.askTheModel')
  return <View style={props.open ? { width: props.sideBySide ? '24%' : '100%', height: props.sideBySide ? '100%' : '40%',
    maxWidth: props.sideBySide ? 396 : undefined, borderLeftWidth: props.sideBySide ? 1 : 0, borderTopWidth: props.sideBySide ? 0 : 1,
    borderColor: '#3c3426', backgroundColor: '#131512', flexShrink: 0 } : { width: 0, height: 0 }}>
  <If when={props.open}>
    <View style={{ ...row, paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderColor: '#3c3426' }}>
      <Icon name="Bot" size={20} />
      <Text style={{ flex: 1, fontSize: 15, color: '#e6dcc6' }}>{t('common.poe2Assistant')}</Text>
      <Command compact icon="Settings" label={t('agent.assistantSettings')} onPress={props.settings} />
      <Command compact icon="X" label={t('agent.closeAssistant')} onPress={() => { libraryForm.set(null); props.close() }} />
    </View>
    <View style={{ ...row, paddingHorizontal: 12, paddingVertical: 7, borderBottomWidth: 1, borderColor: '#3c3426' }}>
      <AgentScopeControl t={t} conversation={props.conversation} />
      <Command primary icon={props.questionsOpen ? 'Layers' : 'Sparkles'} label={toggleLabel()} onPress={props.toggleQuestions} />
    </View>
  </If>
  <Scroll style={{ flex: 1, minHeight: 0 }}>
  <If when={props.open && !props.questionsOpen}>
    <View style={{ gap: 10, padding: 12 }}>
      <View style={row}>
        <Caption value={t('agent.poe2AssistantOfflineTasks')} />
        <Action label={t('agent.runBuildHealthCheck')}
          disabled={!props.session || props.locked || running()} onPress={() => void runTask('health')} />
        <Action label={t('agent.explainCurrentSkill')}
          disabled={!props.session || props.locked || running()} onPress={() => void runTask('skill')} />
        <Action label={t('agent.compareSelectedEquipment')}
          disabled={!props.session || props.locked || running()} selected={equipmentFormOpen()}
          onPress={() => { libraryForm.set(null); tradeForm.set(null); equipmentFormOpen.set(!equipmentFormOpen()) }} />
        <If when={__SUPERPOE_NSH_MARKET__}>
          <Action label={t('agent.tryOnFromEquipmentLibrary')}
            disabled={!props.session || props.locked || running()} selected={libraryFormOpen()}
            onPress={() => {
              const session = props.session
              equipmentFormOpen.set(false)
              tradeForm.set(null)
              libraryForm.set(!session || libraryFormOpen() ? null : { session, revision: props.revision })
            }} />
          <Action label={t('agent.draftPriceCheckForBuildSlot')}
            disabled={!props.session || props.locked || running()} selected={tradeMode() === 'price'} onPress={() => toggleTradeForm('price')} />
          <Action label={t('agent.draftFindBetterForBuildSlot')}
            disabled={!props.session || props.locked || running()} selected={tradeMode() === 'weighted'} onPress={() => toggleTradeForm('weighted')} />
        </If>
        <Action label={t('agent.openBuildUpdatePreview')}
          disabled={!props.canPreviewUpdate || props.locked || running()} onPress={props.openUpdatePreview} />
      </View>
      <Caption value={props.session
        ? t('common.currentBuildLabel') + props.buildName
        : t('agent.openABuildToRunTheHealthCheck')} />
      <If when={running()}><Caption value={t('agent.readingTheBuildSnapshotProgress')} /></If>
      <If when={failed()}><Caption value={t('agent.pob2CouldNotCalculateThisSnapshotTryAgain')} /></If>
      <If when={equipmentFormOpen() && props.session}>
        <AgentEquipmentForm t={t} slots={equipmentSlots()} disabled={props.locked || running()}
          submit={(slot, candidates) => void runTask('equipment', slot, candidates)} />
      </If>
      <If when={libraryFormOpen()}>
        <AgentEquipmentLibrary t={t} slots={equipmentSlots()} disabled={props.locked || running()}
          submit={(slot, candidates, origins) => void runTask('equipment', slot, candidates, origins)} />
      </If>
      {(['price', 'weighted'] as const).map(mode => <If when={tradeMode() === mode}>
        <AgentSlotTradeDraft t={t} context={tradeForm()!} locked={props.locked || running()}
          openPriceCheck={props.openPriceCheck} openFindBetter={props.openFindBetter} />
      </If>)}
      <If when={report() && !equipmentFormOpen() && !libraryFormOpen() && !tradeMode()}>
        <Caption value={t('agent.observedPoB2SnapshotLabel')
          + report()?.name + ' · r' + report()?.revision} />
        <If when={stale()}><Caption value={t('agent.basedOnAPreviousBuildRevision')} /></If>
        <If when={equipmentReport()}>
          <AgentEquipmentReport t={t} slot={equipmentReport()?.slot ?? ''} candidates={equipmentReport()?.candidates ?? []}
            origins={equipmentReport()?.origins} />
        </If>
        <If when={skillReport()}>
          <AgentSkillReport skill={skillReport()?.skill ?? null} configured={skillReport()?.configured ?? false}
            disabled={stale() || props.locked} t={t} openSkills={() => props.openSkills(skillReport()?.skill?.groupId)} />
        </If>
        <If when={health()}>
          <View style={row}>
            <Caption value={t('agent.ehp') + ': ' + value(health()?.ehp)} />
            <Caption value={t('agent.fullDps') + ': ' + value(health()?.fullDps)} />
            <Caption value={t('agent.fullDpsEntries') + ': ' + health()?.fullDpsCount} />
            <Caption value={t('agent.unreservedMana') + ': ' + value(health()?.resources.unreservedMana)} />
            <Caption value={t('agent.unreservedLife') + ': ' + value(health()?.resources.unreservedLife)} />
            <Caption value={t('common.spirit') + ': ' + value(health()?.resources.spirit)} />
          </View>
          <View style={row}>
            {health()?.resistance.map(({ type, current, cap, gap }) => <Caption value={resistLabel(type) + ': '
              + value(current, '%') + ' / ' + value(cap, '%') + ' · '
              + t('agent.gap') + ' ' + value(gap, ' pp')} />)}
          </View>
          <Caption value={t('agent.usesTheConditionsInThisSnapshotTheseResults')} />
          <View style={row}>
            <Action label={t('agent.reviewEquipment')} disabled={stale() || props.locked} onPress={props.openEquipment} />
            <Action label={t('agent.reviewSkills')} disabled={stale() || props.locked} onPress={() => props.openSkills()} />
          </View>
        </If>
      </If>
    </View>
  </If>
  <AgentQuestions open={props.open && props.questionsOpen} t={t} conversation={props.conversation} />
  </Scroll>
  </View>
}
