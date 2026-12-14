export interface EquipmentSelectionModifiers { toggle: boolean; range: boolean }

export function selectEquipment(ids: string[], current: string[], anchor: string | null, id: string, modifiers: EquipmentSelectionModifiers): string[] {
  if (!ids.includes(id)) return current
  if (modifiers.range && anchor && ids.includes(anchor)) {
    const first = ids.indexOf(anchor), last = ids.indexOf(id)
    const range = ids.slice(Math.min(first, last), Math.max(first, last) + 1)
    return modifiers.toggle ? [...new Set([...current, ...range])] : range
  }
  if (modifiers.toggle) return current.includes(id) ? current.filter(entry => entry !== id) : [...current, id]
  return [id]
}

export async function moveEquipmentSequentially<T>(ids: readonly string[], move: (id: string) => Promise<T>, onMoved: (id: string, result: T) => void): Promise<void> {
  for (const id of ids) onMoved(id, await move(id))
}
