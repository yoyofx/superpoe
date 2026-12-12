import { parseEquipmentObject } from '@/engine/equipment'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'

export interface EquipmentTrialTarget {
  session: ActiveBuildSession
  revision: number
  itemSetId: string
  slotName: string
  raw: string
}

export function applyEquipmentTrial(session: ActiveBuildSession, target: EquipmentTrialTarget) {
  if (session !== target.session || session.revision !== target.revision) {
    throw new Error('The build changed after the equipment try-on')
  }
  const equipment = parseEquipmentObject(session.object)
  const itemSet = equipment?.itemSets.find(({ id }) => id === equipment.activeItemSetId)
  if (itemSet?.id !== target.itemSetId || !itemSet.slots.some(({ name }) => name === target.slotName)) {
    throw new Error('The target is not a slot in the active equipment set')
  }
  return session.apply({ type: 'replace-equipment-slot-raw', itemSetId: target.itemSetId,
    slotName: target.slotName, raw: target.raw, section: 'items' })
}
