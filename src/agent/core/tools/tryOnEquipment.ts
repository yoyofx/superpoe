import type {
  EquipmentDifferenceRequest,
  EquipmentDifferenceResult,
  EquipmentSlotDiff,
} from '../../../equipmentDifference/types.js'
import type { AgentBuildSnapshot, AgentEquipmentResult } from '../../../types/agent.js'
import type { CanonicalEquipmentItem, CanonicalItemView } from '../../../types/market.js'
import { createLab, unresolvedModifiers } from '../lab.js'
import { PobBuildObject } from '../../../engine/pobBuildObject.js'
import { getPowerStatValue } from '../../../engine/calculationMetrics.js'
import type { CharacterCalculation } from './buildSummary.js'

export interface EquipmentToolDependencies {
  normalize(raw: string): Promise<{ success: boolean; item?: CanonicalEquipmentItem; view?: CanonicalItemView }>
  compare(request: EquipmentDifferenceRequest): Promise<EquipmentDifferenceResult>
  calculate?: CharacterCalculation
}

export async function calculateSlotChange(
  build: AgentBuildSnapshot,
  tools: EquipmentToolDependencies,
  slotName: string,
  itemName: string,
  signal: AbortSignal,
  raw?: string,
  unsupportedModifiers = 0,
  version?: string,
  includeResistance = false,
  sharedLab?: ReturnType<typeof createLab>,
  unparsed?: {text:string;group:string}[],
): Promise<AgentEquipmentResult> {
  const resistance = includeResistance ? ['FireResist','FireResistTotal','MissingFireResist','MissingColdResist','MissingLightningResist','MissingChaosResist','ColdResist','LightningResist','ChaosResist'] : []
  const slot = build.slots?.find((entry) => entry.name === slotName)
  if (!slot || !tools.calculate) return { status: 'equipment-error', reason: 'no-valid-slot' }
  const object = PobBuildObject.fromXml(build.xml)
  let xml: string
  try {
    const jewelNode = /^Jewel (\d+)$/.exec(slotName)?.[1]
    if (jewelNode && !raw) object.apply({ type: 'set-tree-jewel-socket', nodeId: jewelNode })
    else if (raw) object.apply({ type: 'replace-equipment-slot-raw', itemSetId: slot.itemSetId, slotName, raw })
    else object.apply({ type: 'set-equipment-slot', itemSetId: slot.itemSetId, slotName, itemId: '0' })
    xml = object.toXml()
  } catch {
    return { status: 'equipment-error', reason: 'no-valid-slot' }
  } finally {
    object.dispose()
  }
  signal.throwIfAborted()
  if (build.damageBasis) {
    const read = sharedLab ?? createLab(build, tools.calculate, signal, includeResistance)
    const group = build.damageBasis.slice(6)
    const key = group ? 'SkillDPS' : 'FullDPS'
    const before = await read(build.xml, group)
    const after = await read(xml, group)
    const metrics = [key, 'TotalEHP', ...(sharedLab ? ['Spirit','SpiritUnreserved','RequirementsMet','MovementSpeed'] : []), ...resistance].flatMap((metric) => {
      const a = before[metric],
        b = after[metric]
      if (a == null || b == null) return []
      return [{ key: metric, before: a, after: b, delta: b - a, percent: a > 0 ? ((b - a) / a) * 100 : undefined }]
    })
    return {
      status: 'equipment',
      evidence: {
        itemName,
        unsupportedModifiers:unparsed?unresolvedModifiers(after,slotName,unparsed):unsupportedModifiers,
        version,
        slots: [{ id: slotName, label: slotName, replacedItem: raw ? slot.itemName : undefined, metrics }],
      },
    }
  }
  const base = await tools.calculate({ xml: build.xml, characterOnly: false, calcMode:'COMBAT', configOverrides: build.configOverrides })
  signal.throwIfAborted()
  const changed = await tools.calculate({ xml, characterOnly: false, calcMode:'COMBAT', configOverrides: build.configOverrides })
  signal.throwIfAborted()
  if (!base.success || !changed.success || !base.data || !changed.data)
    return { status: 'equipment-error', reason: 'calculation-failed' }
  const hasFull = [base.data,changed.data].every(r=>r.FullSkillDPS?.some(s=>s.dps>0)&&r.FullDPS!>0)
  const metrics = [hasFull?'FullDPS':'TotalDPS', 'TotalEHP', ...resistance].flatMap((key) => {
    const before = getPowerStatValue(base.data, key)
    const after = getPowerStatValue(changed.data, key)
    if (before === null || after === null) return []
    const delta = after - before
    return [{ key, before, after, delta, percent: before > 0 ? (delta / before) * 100 : undefined }]
  })
  return {
    status: 'equipment',
    evidence: {
      itemName,
      unsupportedModifiers,
      version,
      slots: [{ id: slotName, label: slotName, replacedItem: raw ? slot.itemName || undefined : undefined, metrics }],
    },
  }
}

function slotMetrics(slot: EquipmentSlotDiff) {
  const attackKeys = slot.sort.fullDps !== undefined ? ['FullDPS'] : ['CombinedDPS', 'TotalDPS', 'AverageDamage']
  return [...attackKeys, 'TotalEHP'].flatMap((key) => {
    const stat = slot.changedStats.find((entry) => entry.key === key && entry.actor === 'player')
    if (stat) {
      const percent = stat.baseValue > 0 ? (stat.delta / stat.baseValue) * 100 : undefined
      return [{ key, before: stat.baseValue, after: stat.candidateValue, delta: stat.delta, percent }]
    }
    // Other damage rows can be hidden by PoB2 display conditions. Their absence does not prove zero change.
    const value = key === 'FullDPS' ? slot.sort.fullDps : key === 'TotalEHP' ? slot.sort.totalEhp : undefined
    if (typeof value !== 'number' || !Number.isFinite(value)) return []
    return [{ key, before: value, after: value, delta: 0, percent: value === 0 ? undefined : 0 }]
  })
}

export async function tryOnEquipment(
  build: AgentBuildSnapshot,
  itemText: string,
  tools: EquipmentToolDependencies,
  signal: AbortSignal,
  version?: string,
  slotName?: string,
): Promise<AgentEquipmentResult> {
  signal.throwIfAborted()
  const normalized = await tools.normalize(itemText)
  signal.throwIfAborted()
  if (!normalized.success || !normalized.item || !normalized.view)
    return { status: 'equipment-error', reason: 'invalid-item' }
  const { item, view } = normalized
  const itemCategory = `${view.tradeCategory ?? ''} ${view.itemClass ?? ''}`
  const unsupportedModifiers = view.modifiers.filter(({ unsupported }) => unsupported).length
  if (/flask|charm/i.test(itemCategory)) {
    const slotPattern = /charm/i.test(itemCategory)
      ? /^Charm \d+$/i
      : /mana/i.test(`${itemCategory} ${view.baseType}`)
        ? /^(?:Flask 2|Mana Flask)$/i
        : /^(?:Flask 1|Life Flask)$/i
    const slots = (build.slots ?? []).filter(
      (slot) => slotPattern.test(slot.name) && (!slotName || slotName === slot.name),
    )
    const resultSlots: AgentEquipmentEvidenceSlots = []
    for (const slot of slots) {
      const result = await calculateSlotChange(
        build,
        tools,
        slot.name,
        view.name || view.baseType,
        signal,
        item.raw,
        unsupportedModifiers,
        version,
      )
      if (result.status === 'equipment') resultSlots.push(...result.evidence.slots)
    }
    return resultSlots.length
      ? {
          status: 'equipment',
          evidence: { itemName: view.name || view.baseType, unsupportedModifiers, version, slots: resultSlots },
        }
      : { status: 'equipment-error', reason: slots.length ? 'calculation-failed' : 'no-valid-slot' }
  }

  const result = await tools.compare({
    context: {
      xml: build.xml,
      buildRevision: build.revision,
      activeItemSetId: '', // The active item set is already serialized in the snapshot XML.
      activeWeaponSet: build.weaponSet,
      configOverrides: build.configOverrides,
    },
    candidate: { raw: item.raw, source: 'custom', runeBehavior: 'keep', anointBehavior: 'keep' },
    ...(slotName ? { sourceSlotName: slotName, slotOnlyTooltips: true } : {}),
  })
  signal.throwIfAborted()
  if (!result.success || !result.groups?.length) {
    const code = result.error?.code
    return {
      status: 'equipment-error',
      reason: code === 'invalid-item' || code === 'no-valid-slot' ? code : 'calculation-failed',
    }
  }
  const slots: AgentEquipmentEvidenceSlots = result.groups
    .filter(({ operation }) => operation === 'equip')
    .map((slot) => ({
      id: slot.slotName,
      label: slot.slotLabel,
      replacedItem: slot.replacedItemName,
      metrics: slotMetrics(slot),
    }))
    .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }))
  if (!slots.length) return { status: 'equipment-error', reason: 'unsupported-slot' }
  if (build.damageBasis) {
    for (const slot of slots) {
      signal.throwIfAborted()
      const trial = await calculateSlotChange(
        build,
        tools,
        slot.id,
        view.name || view.baseType,
        signal,
        item.raw,
        unsupportedModifiers,
        version,
      )
      if (trial.status !== 'equipment') return trial
      slot.metrics = trial.evidence.slots[0].metrics
    }
  }
  return {
    status: 'equipment',
    evidence: {
      itemName: view.name || view.baseType,
      version,
      unsupportedModifiers,
      slots,
    },
  }
}

type AgentEquipmentEvidenceSlots = Extract<AgentEquipmentResult, { status: 'equipment' }>['evidence']['slots']
