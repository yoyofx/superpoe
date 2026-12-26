import { equipmentFolderPath, type EquipmentFolder } from './equipmentLocation'

export const MAX_MARKET_FOLDER_DEPTH = 3

export function canMoveMarketFolder(folders: EquipmentFolder[], id: string, destination: string | null): boolean {
  const source = equipmentFolderPath(folders, id)
  const target = equipmentFolderPath(folders, destination)
  if (!source || !target || target.some(folder => folder.id === id)) return false
  const pending = [{ id, depth: 1 }]
  const seen = new Set<string>()
  let height = 0
  while (pending.length) {
    const current = pending.pop()!
    if (seen.has(current.id)) return false
    seen.add(current.id)
    height = Math.max(height, current.depth)
    for (const folder of folders) {
      if (folder.parentId === current.id) pending.push({ id: folder.id, depth: current.depth + 1 })
    }
  }
  const newDepth = target.length + height
  const oldDepth = source.length + height - 1
  return newDepth <= MAX_MARKET_FOLDER_DEPTH || (oldDepth > MAX_MARKET_FOLDER_DEPTH && newDepth < oldDepth)
}

export function visibleMarketFolders(folders: EquipmentFolder[], expanded: ReadonlySet<string>) {
  const rows: { folder: EquipmentFolder; path: EquipmentFolder[]; hasChildren: boolean }[] = []
  const seen = new Set<string>()
  const visit = (parent: string | undefined, path: EquipmentFolder[]) => {
    for (const folder of folders.filter(candidate => candidate.parentId === parent)) {
      if (seen.has(folder.id)) continue
      seen.add(folder.id)
      const next = [...path, folder]
      const hasChildren = folders.some(candidate => candidate.parentId === folder.id)
      rows.push({ folder, path: next, hasChildren })
      if (hasChildren && expanded.has(folder.id)) visit(folder.id, next)
    }
  }
  visit(undefined, [])
  return rows
}

export type MarketShortcutTab = 'listings' | 'favorites' | 'searches'
export type MarketPanel = 'filters' | MarketShortcutTab | 'price' | 'find-better' | 'live' | 'opportunity-history' | null

export function isMarketShortcut(panel: MarketPanel): panel is MarketShortcutTab {
  return panel === 'listings' || panel === 'favorites' || panel === 'searches'
}

export function canProbeInitialFilter(panel: MarketPanel): boolean {
  return panel === null || panel === 'listings'
}

export function canSendOfficialFilter(panel: MarketPanel): boolean {
  return panel === 'filters' || panel === 'listings'
}

export function shortcutLoadCommand(tab: MarketShortcutTab): 'read-listings' | 'list-favorites' | 'list-searches' {
  switch (tab) {
    case 'listings': return 'read-listings'
    case 'favorites': return 'list-favorites'
    case 'searches': return 'list-searches'
  }
}
