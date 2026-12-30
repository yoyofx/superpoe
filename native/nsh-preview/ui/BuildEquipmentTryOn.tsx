import { currentWindow, Window } from 'nsh/desktop'
import { cleanup, effect, Scroll, signal, View } from 'nsh'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { AgentEquipmentResult } from '@/types/agent'
import { AgentEquipmentReport, snapshotEquipmentComparison } from './AgentEquipmentComparison'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import type { EquipmentTrialTarget } from './equipmentTrial'
import type { EquipmentSet } from '@/types/equipment'

interface Trial { session: ActiveBuildSession; revision: number; name: string; candidate: string; itemSet?: EquipmentSet }

export interface TrialContext {
  session: ActiveBuildSession | null; revision: number; buildName: string; locked: boolean;
  onApply: (target: EquipmentTrialTarget) => boolean
}

export function BuildEquipmentTryOn(props: TrialContext & { t: Translate; raw: string; read?: (key: string) => Promise<string | undefined | null> }) {
  const { t } = props
  const windowId = 'equipment-try-on'
  const title = () => t('build.tryOnCurrentBuild')
  const trial = signal<Trial | null>(null)
  const result = signal<AgentEquipmentResult | null>(null)
  const selectedSlot = signal('')
  const canonicalRaw = signal<string | undefined>(undefined)
  const confirmation = signal<EquipmentTrialTarget | null>(null)
  const applyFailed = signal(false)
  let controller: AbortController | undefined
  const stale = () => {
    const snapshot = trial()
    return !!snapshot && (snapshot.session !== props.session || snapshot.revision !== props.revision || snapshot.candidate !== props.raw)
  }
  const slots = () => {
    const observed = result()
    return observed?.status === 'equipment' ? observed.evidence.slots : []
  }
  const report = () => {
    const observed = result()
    if (stale() || !observed) return []
    if (observed.status === 'equipment-error') return [observed]
    const selected = observed.evidence.slots.find(({ id }) => id === selectedSlot())
    return selected ? [{ ...observed, evidence: { ...observed.evidence, slots: [selected] } }] : []
  }

  const replacement = (): EquipmentTrialTarget | null => {
    const snapshot = trial()
    const raw = canonicalRaw()
    const slotName = selectedSlot()
    if (!snapshot?.itemSet || !raw || stale() || !slots().some(({ id }) => id === slotName)
      || !snapshot.itemSet.slots.some(({ name }) => name === slotName)) return null
    return { session: snapshot.session, revision: snapshot.revision, itemSetId: snapshot.itemSet.id, slotName, raw }
  }

  function confirmReplacement() {
    const target = confirmation()
    if (!target || props.locked || stale()) return
    confirmation.set(null)
    if (!props.onApply(target)) applyFailed.set(true)
  }

  function cancel() {
    Window.get(windowId)?.close()
    controller?.abort()
    controller = undefined
    trial.set(null)
    result.set(null)
    selectedSlot.set('')
    canonicalRaw.set(undefined)
    confirmation.set(null)
    applyFailed.set(false)
  }
  cleanup(() => {
    controller?.abort()
    if (trial()) Window.get(windowId)?.close()
  })

  async function start() {
    const session = props.session
    if (!session || props.locked || trial()) return
    const snapshot = session.object.snapshot()
    const name = props.buildName
    const request = new AbortController()
    controller = request
    const candidate = props.raw
    trial.set({ session, revision: snapshot.revision, name, candidate })
    try {
      const win = Window.open(TrialWindow, { id: windowId, title: title(), kind: 'normal', level: 'floating',
        taskbar: false, closeOnPress: false, defaultPosition: 'center', defaultSize: { width: 680, height: 600 } })
      win.focus()
      const raw = props.read ? await props.read(candidate) : candidate
      if (request.signal.aborted || stale()) return
      if (!raw) throw new Error('Equipment unavailable')
      const { compare, itemSet } = snapshotEquipmentComparison(snapshot.xml, snapshot.revision, name)
      const compared = await compare(raw, request.signal)
      if (!request.signal.aborted) {
        trial.set({ session, revision: snapshot.revision, name, candidate, itemSet })
        canonicalRaw.set(compared.canonicalRaw)
        result.set(compared.observed)
      }
    } catch {
      if (!request.signal.aborted) result.set({ status: 'equipment-error', reason: 'calculation-failed' })
    } finally {
      if (controller === request) controller = undefined
    }
  }

  function TrialWindow() {
    const win = currentWindow()
    effect(() => win.set({ title: title() }))
    cleanup(win.on('closePress', cancel))
    return <Scroll style={{ flex: 1, backgroundColor: '#10120f' }} contentStyle={{ padding: 14, gap: 8 }}>
      <View style={row}>
        <Caption value={t('build.tryOnSnapshotLabel') + trial()?.name + ' · r' + trial()?.revision} />
        <Action label={t('build.cancelTryOn')} onPress={cancel} />
      </View>
      <If when={stale()} else={<>
        <If when={!result()}><Caption value={t('build.calculatingEligibleSlotsWithPoB2Progress')} /></If>
        <If when={slots().length}>
          <Caption value={t('build.chooseATargetSlot')} />
          <View style={row}>
            {slots().map(({ id, label }) => <Action label={t('build.tryOnSlotLabel') + label}
              selected={selectedSlot() === id} disabled={props.locked || !!confirmation()} onPress={() => selectedSlot.set(id)} />)}
          </View>
        </If>
        <If when={report().length}><AgentEquipmentReport t={t} slot={selectedSlot()} candidates={report()} single /></If>
        <If when={replacement() && !confirmation()}>
          <Action label={t('build.replaceSelectedSlotProgress')}
            disabled={props.locked} onPress={() => { applyFailed.set(false); confirmation.set(replacement()) }} />
        </If>
        <If when={confirmation()}>
          <Caption value={t('build.replaceInCurrentBuildOnlyLabel')
            + trial()?.name + ' · ' + confirmation()?.slotName} />
          <Caption value={t('build.saveTheBuildSeparatelyToKeepThisChange')} />
          <View style={row}>
            <Action label={t('build.confirmSlotReplacement')}
              disabled={props.locked} onPress={confirmReplacement} />
            <Action label={t('build.cancelSlotReplacement')} onPress={() => confirmation.set(null)} />
          </View>
        </If>
        <If when={applyFailed()}><Caption value={t('build.couldNotReplaceTheSlotTryOnTheItemAgain')} /></If>
      </>}>
        <Caption value={t('build.theBuildChangedStartANewTryOn')} />
      </If>
    </Scroll>
  }
  return <View style={row}>
    <Action label={title()} disabled={!props.session || props.locked || !props.raw} onPress={() => {
      if (trial() && !stale() && Window.get(windowId)) return Window.get(windowId)?.focus()
      if (trial()) cancel()
      void start()
    }} />
    <If when={!props.session}><Caption value={t('build.openABuildToTryOnThisItem')} /></If>
  </View>
}
