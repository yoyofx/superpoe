import type { MarketRealm } from '@/types/market'

export type LocalEquipmentScope = 'custom' | 'build'

export type EquipmentLocation = { source: LocalEquipmentScope; id: string }
  | { source: 'market'; realm: MarketRealm; id: string }

export interface EquipmentFolder { id: string; name: string; parentId?: string }

export function equipmentFolderPath(folders: EquipmentFolder[], id: string | null): EquipmentFolder[] | null {
  const path: EquipmentFolder[] = []
  const byId = new Map(folders.map(folder => [folder.id, folder]))
  const seen = new Set<string>()
  let current = id
  while (current !== null) {
    const folder = byId.get(current)
    if (!folder || seen.has(current)) return null
    seen.add(current)
    path.push(folder)
    current = folder.parentId ?? null
  }
  return path.reverse()
}
