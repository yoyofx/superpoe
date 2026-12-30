import { host, signal, View } from 'nsh'
import { compareEquipmentCandidates } from '@/agent/core/skills/compareEquipment'
import { isPobItemClipboard, MAX_AGENT_ITEM_LENGTH } from '@/agent/core/pobItemInput'
import { tryOnEquipment, type EquipmentToolDependencies } from '@/agent/core/tools/tryOnEquipment'
import { parseEquipmentXml } from '@/engine/equipment'
import type { EquipmentDifferenceResult } from '@/equipmentDifference/types'
import type { AgentBuildSnapshot, AgentEquipmentResult } from '@/types/agent'
import type { CalcResult } from '@/types/calc'
import { Action, Caption, Field, row } from './controls'
import type { DesktopMessageKey, Translate } from '@/i18n/desktop'

export function agentEquipmentTools(): EquipmentToolDependencies {
  const normalize: EquipmentToolDependencies['normalize'] = (raw) => host.call('build.normalizeEquipment', { raw }, { timeout: 0 }) as ReturnType<EquipmentToolDependencies['normalize']>
  return {
    normalize,
    compare: ({ context, candidate, sourceSlotName }) => host.call('build.compareEquipment', {
      xml: context.xml, raw: candidate.raw, ...(sourceSlotName ? { slotName: sourceSlotName } : {}),
    }, { timeout: 0 }) as Promise<EquipmentDifferenceResult>,
    calculate: async (request) => ({ success: true, data: await host.call('build.calculate', request, { timeout: 0 }) as CalcResult }),
  }
}

export function snapshotEquipmentComparison(xml: string, revision: number, name: string) {
  const equipment = parseEquipmentXml(xml)
  const itemSet = equipment?.itemSets.find(({ id }) => id === equipment.activeItemSetId)
  const build: AgentBuildSnapshot = {
    xml, revision, name, weaponSet: itemSet?.useSecondWeaponSet ? 2 : 1, configOverrides: {},
    slots: itemSet?.slots.map(({ name, itemId }) => {
      const item = equipment?.itemsById[itemId]
      return { name, itemId, itemSetId: itemSet.id, itemName: item?.name ?? '', raw: item?.raw ?? '' }
    }),
  }
  const dependencies = agentEquipmentTools()
  const { normalize } = dependencies
  async function compare(raw: string, signal: AbortSignal, slot?: string) {
    let canonicalRaw: string | undefined
    const observed = await tryOnEquipment(build, raw, {
      ...dependencies,
      async normalize(text) {
        const result = await normalize(text)
        canonicalRaw = result.item?.raw
        return result
      },
    }, signal, undefined, slot)
    return { observed, canonicalRaw }
  }
  return { compare, itemSet }
}

export async function compareSnapshotEquipment(xml: string, revision: number, name: string, slotName: string, candidates: string[],
  signal = new AbortController().signal) {
  const { compare } = snapshotEquipmentComparison(xml, revision, name)
  return await compareEquipmentCandidates(candidates, slotName, signal, async (candidate, slot) => {
    if (candidate.length > MAX_AGENT_ITEM_LENGTH || !isPobItemClipboard(candidate)) {
      return { status: 'equipment-error', reason: 'invalid-item' }
    }
    return (await compare(candidate, signal, slot)).observed
  }) ?? []
}

export function AgentEquipmentSlotPicker(props: { t: Translate; slots: string[]; slot: string; disabled: boolean; select: (slot: string) => void; label?: (slot: string) => string }) {
  return <View style={row}>
    {props.slots.map(name => <Action label={props.label?.(name) ?? props.t('agent.compareInPrefix') + name}
      selected={props.slot === name} disabled={props.disabled} onPress={() => props.select(name)} />)}
  </View>
}

export function AgentEquipmentForm(props: { t: Translate; slots: string[]; disabled: boolean; submit: (slot: string, candidates: string[]) => void }) {
  const { t } = props
  const slot = signal('')
  const first = signal('')
  const second = signal('')
  const third = signal('')
  return <View style={{ gap: 5 }}>
    <Caption value={t('agent.chooseOneSlotAndPasteTwoOrThreeEnglishPoB')} />
    <AgentEquipmentSlotPicker t={t} slots={props.slots} slot={slot()} disabled={props.disabled} select={slot.set} />
    <View style={row}>
      <Field label={t('agent.candidate1')} multiline value={first()} onChange={first.set} disabled={props.disabled} />
      <Field label={t('agent.candidate2')} multiline value={second()} onChange={second.set} disabled={props.disabled} />
      <Field label={t('agent.candidate3Optional')} multiline value={third()} onChange={third.set} disabled={props.disabled} />
    </View>
    <Action label={t('agent.runEquipmentComparison')}
      disabled={props.disabled || !props.slots.includes(slot()) || !first().trim() || !second().trim()}
      onPress={() => props.submit(slot(), [first(), second(), third()].map((value) => value.trim()).filter(Boolean))} />
  </View>
}

export interface AgentCandidateOrigin { name: string; source: string }

const failureLabels = {
  'invalid-item': 'agent.invalidPoBItemText',
  'no-valid-slot': 'agent.cannotEquipInThisSlot',
  'unsupported-slot': 'agent.noReplacementCouldBeCalculated',
  'calculation-failed': 'agent.pob2CalculationFailed',
} as const
const metricLabels: Partial<Record<string, DesktopMessageKey>> = {
  FullDPS: 'agent.fullDps', TotalDPS: 'agent.skillDps', CombinedDPS: 'agent.combinedDps',
  AverageDamage: 'common.averageDamage', TotalEHP: 'agent.ehp',
}

export function AgentEquipmentReport(props: { t: Translate; slot: string; candidates: AgentEquipmentResult[]; single?: boolean; origins?: AgentCandidateOrigin[] }) {
  const { t } = props
  return <View style={{ gap: 5 }}>
    <Caption value={t('agent.comparisonSlotLabel') + props.slot} />
    {props.candidates.map((result, index) => {
      const label = props.single ? '' : t('agent.candidatePrefix') + (index + 1) + ': '
      const origin = props.origins?.[index]
      if (result.status === 'equipment-error') return <View style={{ gap: 3 }}>
        <Caption value={label + (origin ? origin.name + ' · ' : '') + t(failureLabels[result.reason])} />
        {origin && <Caption value={t('agent.candidateSourceLabel') + origin.source} />}
      </View>
      const { itemName, unsupportedModifiers, slots: [slot] } = result.evidence
      return <View style={{ gap: 3 }}>
        <Caption value={label + itemName} />
        {origin && <Caption value={t('agent.candidateSourceLabel') + origin.source} />}
        <If when={slot.replacedItem}><Caption value={t('agent.replacesLabel') + slot.replacedItem} /></If>
        <If when={unsupportedModifiers > 0}><Caption value={t('agent.unsupportedModifiersLabel') + unsupportedModifiers} /></If>
        <If when={!slot.metrics.length}><Caption value={t('agent.pob2ReturnedNoComparableMetrics')} /></If>
        <View style={row}>
          {slot.metrics.map(({ key, before, after, delta }) => <Caption value={
            (metricLabels[key] ? t(metricLabels[key]) : key) + ': ' + before.toFixed(2) + ' → ' + after.toFixed(2) + ' (' + (delta > 0 ? '+' : '') + delta.toFixed(2) + ')'
          } />)}
        </View>
      </View>
    })}
  </View>
}
