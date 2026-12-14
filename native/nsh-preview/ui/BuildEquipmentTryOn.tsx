import { currentWindow, Window } from 'nsh/desktop'
import { cleanup, Scroll, signal, View } from 'nsh'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { AgentEquipmentResult } from '@/types/agent'
import { AgentEquipmentReport, snapshotEquipmentComparison } from './AgentEquipmentComparison'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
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
  const title = () => t('Try on current build', '在当前构筑试穿', '在目前構築試穿', '현재 빌드에 착용 비교')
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
    cleanup(currentWindow().on('closePress', cancel))
    return <Scroll style={{ flex: 1, backgroundColor: '#10120f' }} contentStyle={{ padding: 14, gap: 8 }}>
      <View style={row}>
        <Caption value={t('Try-on snapshot: ', '试穿快照：', '試穿快照：', '착용 비교 스냅샷: ') + trial()?.name + ' · r' + trial()?.revision} />
        <Action label={t('Cancel try-on', '取消试穿', '取消試穿', '착용 비교 취소')} onPress={cancel} />
      </View>
      <If when={stale()} else={<>
        <If when={!result()}><Caption value={t('Calculating eligible slots with PoB2…', '正在用 PoB2 计算可用槽位…', '正在用 PoB2 計算可用欄位…', 'PoB2에서 착용 가능한 슬롯 계산 중…')} /></If>
        <If when={slots().length}>
          <Caption value={t('Choose a target slot', '选择试穿槽位', '選擇試穿欄位', '대상 슬롯 선택')} />
          <View style={row}>
            {slots().map(({ id, label }) => <Action label={t('Try-on slot: ', '试穿槽位：', '試穿欄位：', '착용 비교 슬롯: ') + label}
              selected={selectedSlot() === id} disabled={props.locked || !!confirmation()} onPress={() => selectedSlot.set(id)} />)}
          </View>
        </If>
        <If when={report().length}><AgentEquipmentReport t={t} slot={selectedSlot()} candidates={report()} single /></If>
        <If when={replacement() && !confirmation()}>
          <Action label={t('Replace selected slot…', '替换所选槽位…', '替換所選欄位…', '선택한 슬롯 교체…')}
            disabled={props.locked} onPress={() => { applyFailed.set(false); confirmation.set(replacement()) }} />
        </If>
        <If when={confirmation()}>
          <Caption value={t('Replace in current build only: ', '仅替换当前构筑：', '僅替換目前構築：', '현재 빌드에서만 교체: ')
            + trial()?.name + ' · ' + confirmation()?.slotName} />
          <Caption value={t('Save the build separately to keep this change.', '请另外保存构筑以保留更改。', '請另外儲存構築以保留變更。', '변경을 유지하려면 빌드를 따로 저장하세요.')} />
          <View style={row}>
            <Action label={t('Confirm slot replacement', '确认替换槽位', '確認替換欄位', '슬롯 교체 확인')}
              disabled={props.locked} onPress={confirmReplacement} />
            <Action label={t('Cancel slot replacement', '取消替换槽位', '取消替換欄位', '슬롯 교체 취소')} onPress={() => confirmation.set(null)} />
          </View>
        </If>
        <If when={applyFailed()}><Caption value={t('Could not replace the slot. Try on the item again.', '未能替换槽位，请重新试穿。', '未能替換欄位，請重新試穿。', '슬롯을 교체할 수 없습니다. 착용 비교를 다시 시작하세요.')} /></If>
      </>}>
        <Caption value={t('The build changed. Start a new try-on.', '构筑已更改，请重新试穿。', '構築已變更，請重新試穿。', '빌드가 변경되었습니다. 착용 비교를 다시 시작하세요.')} />
      </If>
    </Scroll>
  }
  return <View style={row}>
    <Action label={title()} disabled={!props.session || props.locked || !props.raw} onPress={() => {
      if (trial() && !stale() && Window.get(windowId)) return Window.get(windowId)?.focus()
      if (trial()) cancel()
      void start()
    }} />
    <If when={!props.session}><Caption value={t('Open a build to try on this item.', '打开一个构筑后可试穿此装备。', '開啟構築後可試穿此裝備。', '착용 비교하려면 빌드를 여세요.')} /></If>
  </View>
}
