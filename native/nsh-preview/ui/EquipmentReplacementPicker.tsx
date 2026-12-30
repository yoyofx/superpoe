import { cleanup, computed, signal, View } from 'nsh'
import { matchesEquipmentLibrarySearch, normalizeEquipmentLibraryQuery } from '@/engine/equipmentLibrarySearch'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { MarketRealm } from '@/types/market'
import type { AgentEquipmentResult } from '@/types/agent'
import { AgentEquipmentReport, snapshotEquipmentComparison } from './AgentEquipmentComparison'
import { folderName, readCandidate, readLibrary } from './AgentEquipmentLibrary'
import { readSearchIndex } from './equipmentSearch'
import type { EquipmentTrialTarget } from './equipmentTrial'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { slotLabel } from './PaperDoll'
import { marketItem } from './marketTranslation'

type Scope = Parameters<typeof readLibrary>[0]
type Candidate = Parameters<typeof readCandidate>[1]
type Catalog = { scope: Scope; items: Candidate[]; index: Map<string, string[]>; folders: Awaited<ReturnType<typeof readLibrary>>['folders'] }
type Preview = { item: Candidate; raw: string; result?: AgentEquipmentResult; target?: EquipmentTrialTarget }

export interface ReplacementContext {
  session: ActiveBuildSession
  realm: MarketRealm
  name: string
  onApply: (target: EquipmentTrialTarget) => boolean
}

type JewelContext = Omit<ReplacementContext, 'onApply'> & { onBindJewel: (raw: string) => boolean }

export function EquipmentReplacementPicker(props: {
  t: Translate; context: ReplacementContext | JewelContext; slot: string; locked: boolean; close: () => void
}) {
  const { t, slot, context } = props
  const { session, realm } = context
  const jewel = 'onBindJewel' in context
  const revision = session.revision
  const scope = signal<Scope>('build')
  const catalog = signal<Catalog | null>(null)
  const query = signal('')
  const offset = signal(0)
  const preview = signal<Preview | null>(null)
  const pending = signal(false)
  const error = signal('')
  const pageSize = 8
  let request: AbortController | undefined
  const sources = [
    ['build', 'equipment.buildItems'],
    ['custom', 'common.customItems'],
    [realm, realm === 'cn' ? 'common.chinaFavorites' : 'common.globalFavorites'],
  ] as const
  cleanup(() => request?.abort())
  const matches = computed(() => {
    const data = catalog()
    const term = normalizeEquipmentLibraryQuery(query())
    return data?.items.filter(item => matchesEquipmentLibrarySearch(data.index.get(item.id) ?? [], term)) ?? []
  })
  const locked = () => props.locked || pending()
  const current = () => session === props.context.session && props.context.realm === realm && slot === props.slot && session.revision === revision
  const changed = () => t('equipment.buildOrCandidateChangedChooseAgain')

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    request?.abort()
    const task = new AbortController()
    request = task
    error.set('')
    pending.set(true)
    try { await action(task.signal) } catch {
      if (!task.signal.aborted) {
        preview.set(null)
        error.set(changed())
      }
    } finally { if (!task.signal.aborted) pending.set(false) }
  }

  function load(next: Scope) {
    scope.set(next)
    catalog.set(null)
    preview.set(null)
    offset.set(0)
    void run(async signal => {
      const { items, folders } = await readLibrary(next)
      if (signal.aborted) return
      const index = await readSearchIndex({ items, folders,
        scope: next === 'build' || next === 'custom' ? { root: next } : { root: 'market', realm: next },
      }, () => !signal.aborted, jewel ? 'Jewel Socket' : slot, t)
      if (!signal.aborted) catalog.set({ scope: next, items: items.filter(item => index.has(item.id)), index, folders })
    })
  }
  load('build')

  function select(item: Candidate) {
    const data = catalog()
    if (!data || locked() || !current()) return
    preview.set(null)
    void run(async signal => {
      const { raw } = await readCandidate(data.scope, item)
      if (signal.aborted || !current()) return
      if (jewel) {
        preview.set({ item, raw })
        return
      }
      const { compare, itemSet } = snapshotEquipmentComparison(session.object.toXml(), revision, context.name)
      const { observed, canonicalRaw } = await compare(raw, signal, slot)
      if (signal.aborted || !current()) return
      const eligible = observed.status === 'equipment' && observed.evidence.slots.find(entry => entry.id === slot)
      if (eligible && observed.status === 'equipment' && canonicalRaw && itemSet) {
        preview.set({ item, raw, result: { ...observed, evidence: { ...observed.evidence, slots: [eligible] } },
          target: { session, revision, slotName: slot, itemSetId: itemSet.id, raw: canonicalRaw } })
      } else {
        preview.set({ item, raw, result: observed.status === 'equipment-error' ? observed : { status: 'equipment-error', reason: 'no-valid-slot' } })
      }
    })
  }

  function confirm() {
    const selected = preview()
    const target = selected?.target
    if (!selected || (!jewel && !target) || locked() || !current()) return
    void run(async signal => {
      const { raw } = await readCandidate(scope(), selected.item)
      if (signal.aborted || !current() || props.locked) return
      const applied = raw === selected.raw && (jewel ? context.onBindJewel(raw) : target && context.onApply(target))
      if (!applied) {
        preview.set(null)
        error.set(changed())
      } else props.close()
    })
  }

  return <View style={{ gap: 8, backgroundColor: '#191a14', padding: 10, borderRadius: 6 }}>
    <View style={row}>
      <Caption value={t('equipment.replaceInPrefix') + context.name + ' · ' + slotLabel(slot, t)} />
      <Action label={t('equipment.cancelReplacement')} onPress={props.close} />
    </View>
    <View style={row}>
      {sources.map(([key, label]) => <Action label={t(label)} selected={scope() === key} disabled={props.locked} onPress={() => load(key)} />)}
      <Field label={t('equipment.searchReplacements')} value={query()} disabled={locked()}
        onChange={text => { query.set(text); offset.set(0); preview.set(null) }} />
    </View>
    <If when={pending()}><Caption value={t('equipment.checkingEquipmentProgress')} /></If>
    <If when={error()}><Caption color="#fed394" value={error()} /></If>
    <If when={catalog()}>
      <View style={row}>
        <Caption value={t('equipment.slotMatchesLabel') + matches().length} />
        <If when={matches().length > pageSize}>
          <Action label={t('equipment.previousItems')} disabled={locked() || offset() === 0} onPress={() => { offset.set(offset() - pageSize); preview.set(null) }} />
          <Action label={t('equipment.nextItems')} disabled={locked() || offset() + pageSize >= matches().length} onPress={() => { offset.set(offset() + pageSize); preview.set(null) }} />
        </If>
      </View>
      <View style={row}>
        {matches().slice(offset(), offset() + pageSize).map(item => <Action disabled={locked()} selected={preview()?.item.id === item.id}
          label={[marketItem(t, item.name, item.baseType), folderName(catalog()?.folders ?? [], item.folderId)].filter(Boolean).join(' · ')} onPress={() => select(item)} />)}
      </View>
    </If>
    <If when={preview()}>
      <If when={preview()?.result}><AgentEquipmentReport t={t} slot={slot} candidates={[preview()!.result!]} single /></If>
      <If when={jewel || preview()?.target}>
        <Caption value={t('equipment.onlyTheCurrentDraftChangesSaveTheBuildSeparately')} />
        <Action label={jewel ? t('equipment.confirmJewelBinding') : t('equipment.confirmSlotReplacement')} onPress={confirm} disabled={locked()} />
      </If>
      <Caption value={preview()?.raw ?? ''} />
    </If>
  </View>
}
