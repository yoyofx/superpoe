import type { MarketNamedStatLocale } from './marketNamedStats.js'

export type MarketPassiveStatLocale = MarketNamedStatLocale

export interface PoE2PassiveModifierEntry {
  id?: string
  type?: string
  ascendancy?: string
  name?: Partial<Record<MarketPassiveStatLocale, string>>
  aliases?: string[]
  stats?: string[] | Partial<Record<MarketPassiveStatLocale, string[]>>
}

export interface PoE2PassiveModifiersCatalog {
  schemaVersion?: number
  treeVersion?: string
  entries?: PoE2PassiveModifierEntry[]
}

interface PassiveDescriptionIndex {
  descriptions: Map<string, string>
  namesByLength: string[]
}

const indexCache = new WeakMap<PoE2PassiveModifiersCatalog, Map<MarketPassiveStatLocale, PassiveDescriptionIndex>>()

export function normalizeMarketPassiveNameKey(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[’‘`]/g, "'")
    .toLocaleLowerCase()
    .replace(/[\s\u3000.,:;'"`()[\]{}·•—–_\-]+/g, '')
    .trim()
}

function displayPassiveText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\[([^|\]\r\n]+)\|([^\]\r\n]*)\]/g, (_match, key: string, label: string) => label || key)
    .replace(/\[([^\]\r\n]+)\]/g, '$1')
    .replace(/<<[^>]+>>/g, '')
    .trim()
}

function buildIndex(catalog: PoE2PassiveModifiersCatalog | undefined, language: MarketPassiveStatLocale): PassiveDescriptionIndex {
  if (!catalog?.entries?.length) return { descriptions: new Map(), namesByLength: [] }
  const descriptions = new Map<string, string>()
  const blocked = new Set<string>()
  const add = (value: string | undefined, description: string): void => {
    if (!value) return
    const key = normalizeMarketPassiveNameKey(value)
    if (!key || blocked.has(key)) return
    const existing = descriptions.get(key)
    if (existing != null && existing !== description) {
      descriptions.delete(key)
      blocked.add(key)
      return
    }
    descriptions.set(key, description)
  }
  for (const entry of catalog.entries) {
    const localizedStats = Array.isArray(entry.stats)
      ? entry.stats
      : entry.stats?.[language] || entry.stats?.en || []
    const description = localizedStats
      .map((stat) => displayPassiveText(stat))
      .filter(Boolean)
      .join('\n')
    if (!description) continue
    for (const value of Object.values(entry.name || {})) add(value, description)
    for (const alias of entry.aliases || []) add(alias, description)
  }
  return {
    descriptions,
    namesByLength: [...descriptions.keys()].sort((left, right) => right.length - left.length),
  }
}

function indexFor(
  catalog: PoE2PassiveModifiersCatalog | undefined,
  language: MarketPassiveStatLocale,
): PassiveDescriptionIndex {
  if (!catalog) return { descriptions: new Map(), namesByLength: [] }
  let byLanguage = indexCache.get(catalog)
  if (!byLanguage) {
    byLanguage = new Map()
    indexCache.set(catalog, byLanguage)
  }
  let index = byLanguage.get(language)
  if (!index) {
    index = buildIndex(catalog, language)
    byLanguage.set(language, index)
  }
  return index
}

function referencedPassiveNames(value: string): string[] {
  const text = displayPassiveText(value)
  if (!text) return []
  const candidates: string[] = []
  const add = (candidate: string | undefined): void => {
    const cleaned = candidate?.replace(/\s+/g, ' ').replace(/[。；;]+$/u, '').trim()
    if (cleaned) candidates.push(cleaned)
  }

  const allocated = text.match(/\bAllocates\s+([\s\S]+?)(?=\s+if you have\b|\s+if\b|\s+when\b|\n|[—–]|\s+-\s|$)/i)
  add(allocated?.[1])

  const localizedAllocated = text.match(/(?:^|\n)\s*配置\s+([\s\S]+?)(?=\s*(?:\n|[—–]|数值不可调整|數值不可調整|수치를 조정할 수 없음|$))/u)
  add(localizedAllocated?.[1])

  const koreanForbidden = text.match(/경우\s+([\s\S]+?)\s+할당(?:\s|$)/u)
  add(koreanForbidden?.[1])
  const koreanAllocated = text.match(/^\s*([\s\S]+?)\s+할당(?:\s|$)/u)
  add(koreanAllocated?.[1])

  const radius = text.match(/Passives in Radius of\s+([\s\S]+?)\s+can be Allocated/i)
  add(radius?.[1])
  const localizedRadius = text.match(/^\s*([\s\S]+?)范围内的天赋可以在/u)
  add(localizedRadius?.[1])
  const traditionalRadius = text.match(/^\s*([\s\S]+?)(?:範圍內的天賦|範圍內的技能)/u)
  add(traditionalRadius?.[1])
  const koreanRadius = text.match(/^\s*반경\s+([\s\S]+?)\s+내\s+패시브/u)
  add(koreanRadius?.[1])

  return candidates
}

function findPassiveBySubstring(index: PassiveDescriptionIndex, text: string): string | undefined {
  const key = normalizeMarketPassiveNameKey(text)
  if (!key) return undefined
  for (const candidate of index.namesByLength) {
    if (candidate.length >= 2 && key.includes(candidate)) return index.descriptions.get(candidate)
  }
  return undefined
}

export function findMarketPassiveStatDescription(
  catalog: PoE2PassiveModifiersCatalog | undefined,
  language: MarketPassiveStatLocale,
  values: ReadonlyArray<string | undefined | null>,
): string | undefined {
  const index = indexFor(catalog, language)
  if (!index.descriptions.size) return undefined
  for (const value of values) {
    if (typeof value !== 'string' || !value.trim()) continue
    const direct = index.descriptions.get(normalizeMarketPassiveNameKey(displayPassiveText(value)))
    if (direct) return direct
    for (const name of referencedPassiveNames(value)) {
      const description = index.descriptions.get(normalizeMarketPassiveNameKey(name))
      if (description) return description
    }
    const text = displayPassiveText(value)
    if (/(?:Allocates|配置|할당|Passives in Radius|范围内的天赋|範圍內的天賦|範圍內的技能|패시브 스킬|반경)/iu.test(text)) {
      const description = findPassiveBySubstring(index, text)
      if (description) return description
    }
  }
  return undefined
}
