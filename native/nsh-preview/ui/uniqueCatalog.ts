import catalogData from '../../../public/data/poe2db-unique-catalog.json'

export const uniqueModifierGroups = ['implicit', 'explicit', 'mutated'] as const
export type UniqueModifierGroup = typeof uniqueModifierGroups[number]
export interface UniqueCard {
  name: string
  base: string
  requirements: string[]
  modifiers: Record<UniqueModifierGroup, string[]>
}
export interface UniqueCatalogEntry {
  id: string
  en: UniqueCard
  zhCN: UniqueCard | null
  pobRaw?: string
}

export const uniqueCatalogEntries: UniqueCatalogEntry[] = catalogData.schemaVersion === 1 && Array.isArray(catalogData.entries)
  ? catalogData.entries as UniqueCatalogEntry[] : []

function cardText(card: UniqueCard | null) {
  return card ? [card.name, card.base, ...card.requirements, ...uniqueModifierGroups.flatMap(group => card.modifiers[group])] : []
}

export function indexUniqueCatalog(entries: UniqueCatalogEntry[]) {
  return entries.map(entry => ({
    entry, text: [...cardText(entry.en), ...cardText(entry.zhCN)].join('\n').normalize('NFKC').toLowerCase(),
  }))
}

export function searchUniqueCatalog(index: ReturnType<typeof indexUniqueCatalog>, query: string) {
  const words = query.normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean)
  return index.filter(({ text }) => words.every(word => text.includes(word))).map(({ entry }) => entry)
}

export function uniqueCard(entry: UniqueCatalogEntry, locale: 'en' | 'zhCN') {
  return (locale === 'zhCN' ? entry.zhCN : null) ?? entry.en
}

export function uniquePobRaw(entry: UniqueCatalogEntry) {
  return typeof entry.pobRaw === 'string' && entry.pobRaw.trim() ? entry.pobRaw.trim() : null
}

export function uniquePreviewMatches(entry: UniqueCatalogEntry, preview: { summary: { name: string; baseType: string; rarity: string }; raw: string }) {
  const raw = uniquePobRaw(entry)
  if (!raw || preview.summary.name !== entry.en.name || preview.summary.baseType !== entry.en.base || preview.summary.rarity !== 'UNIQUE') return false
  const lines = (text: string) => text.split(/[\r\n]+/).map(line => line.trim()).filter(Boolean).sort()
  const before = lines(raw), after = lines(preview.raw)
  return before.length === after.length && before.every((line, index) => line === after[index])
}

export async function saveVerifiedUniqueEntry<T>(
  entry: UniqueCatalogEntry,
  previewItem: (raw: string) => Promise<{ summary: { name: string; baseType: string; rarity: string }; raw: string }>,
  saveItem: (raw: string) => Promise<T>,
): Promise<T> {
  const raw = uniquePobRaw(entry)
  if (!raw) throw new Error('This catalog item is view only.')
  const preview = await previewItem(raw)
  if (!uniquePreviewMatches(entry, preview)) throw new Error('The PoB preview does not match the verified catalog item.')
  return saveItem(preview.raw)
}
