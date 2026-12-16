export function normalizeEquipmentSlotName(slotName: string): string {
  return slotName.trim().replace(/\s+/g, ' ').toLowerCase()
}

export function equipmentSlotNamesEqual(left: string, right: string): boolean {
  return normalizeEquipmentSlotName(left) === normalizeEquipmentSlotName(right)
}
