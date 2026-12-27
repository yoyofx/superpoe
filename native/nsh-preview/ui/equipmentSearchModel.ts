import { matchesEquipmentLibrarySearch } from '@/engine/equipmentLibrarySearch'

interface LocalSearchItem { id: string; folderId: string | null; archived: boolean }

export function filterLocalEquipment<T extends LocalSearchItem>(
  items: readonly T[], folderId: string | null, includeArchived: boolean, query: string,
  index: ReadonlyMap<string, readonly string[]> | null | undefined,
): T[] {
  return items.filter(item => {
    if ((item.folderId ?? null) !== folderId || (!includeArchived && item.archived)) return false
    if (!query) return true
    const values = index?.get(item.id)
    return values !== undefined && matchesEquipmentLibrarySearch(values, query)
  })
}
