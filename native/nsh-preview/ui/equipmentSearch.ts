import { cleanup, effect, host, signal } from 'nsh'
import { parseJewelCandidate } from './jewelCandidate'
import { fitsEquipmentLibrarySlot } from '@/engine/equipmentLibrarySlot'
import { buildOfficialItemCategoryPairs } from '@/engine/marketOfficialSuggestions'
import itemBaseData from '../../../public/data/item-bases.json'
import { deriveItemView, librarySearchValues } from '@/engine/equipmentLibrarySearch'
import type { MarketRealm } from '@/types/market'
import type { EquipmentFolder, LocalEquipmentScope } from './equipmentLocation'
import type { MarketFavorites } from './MarketFavoriteLibrary'
import type { Translate } from '@/i18n/desktop'
import { marketText } from './marketTranslation'

interface SearchItem { id: string; name: string; baseType: string; folderId: string | null }
export type EquipmentSearch = ReturnType<typeof signal<string>>
interface SearchFields { id: string; raw: string | null; tags: string[]; note: string; modifiers?: string[] }

export interface EquipmentSearchCollection {
  scope: { root: LocalEquipmentScope } | { root: 'market'; realm: MarketRealm }
  items: readonly SearchItem[]
  folders: readonly EquipmentFolder[]
}

export function marketSearchCollection(library: MarketFavorites): EquipmentSearchCollection {
  return { scope: { root: 'market', realm: library.realm }, folders: library.folders,
    items: library.items.map(item => ({ ...item, id: item.listingId })) }
}

const searchBatchSize = 32
const categories = new Map(buildOfficialItemCategoryPairs(itemBaseData.bases))
type SearchIndex = Map<string, string[]>

export async function readSearchIndex(source: EquipmentSearchCollection, active: () => boolean, slotName?: string, t?: Translate): Promise<SearchIndex> {
  const folderNames = new Map(source.folders.map(folder => [folder.id, folder.name]))
  const index: SearchIndex = new Map()
  for (let offset = 0; offset < source.items.length && active(); offset += searchBatchSize) {
    const batch = source.items.slice(offset, offset + searchBatchSize)
    const requested = new Map(batch.map(item => [item.id, item]))
    const fields = await host.call<SearchFields[]>('equipment.searchFields', { ...source.scope, ids: [...requested.keys()] })
    if (!active()) break
    for (const { id, raw, tags, note, modifiers } of fields) {
      const item = requested.get(id)
      if (!item) continue
      const { name, baseType, folderId } = item
      const view = raw ? deriveItemView({ format: 'pob2-item', raw }) : { name, baseType, rarity: '', modifiers: [] }
      if (slotName === 'Jewel Socket') {
        if (!raw || !parseJewelCandidate(raw)) continue
      } else if (slotName) {
        const tradeCategory = categories.get(view.baseType) ?? categories.get(baseType)
        if (!raw || !fitsEquipmentLibrarySlot({ item: { format: 'pob2-item', raw, tradeCategory }, view }, slotName)) continue
      }
      const display = { locale: 'unknown' as const, name, baseType, modifiers }
      const values = librarySearchValues({ view, sources: [{ display }], tags, note }, folderId === null ? undefined : folderNames.get(folderId))
      if (t) for (const source of [name, baseType]) {
        const label = marketText(t, source)
        if (label && label !== source) values.push(label.toLocaleLowerCase())
      }
      index.set(id, values)
    }
  }
  return index
}

export function createEquipmentSearchIndex(enabled: () => boolean, source: () => EquipmentSearchCollection | null, t: Translate) {
  const resolved = signal<{ source: EquipmentSearchCollection; index: SearchIndex | null } | null>(null)
  effect(() => {
    if (!enabled()) return
    const collection = source()
    resolved.set(null)
    if (!collection) return
    let current = true
    cleanup(() => { current = false })
    void readSearchIndex(collection, () => current, undefined, t).then(index => {
      if (current) resolved.set({ source: collection, index })
    }).catch(() => {
      if (current) resolved.set({ source: collection, index: null })
    })
  })
  return () => {
    const result = resolved()
    return result && result.source === source() ? result.index : undefined
  }
}
