export type MarketNamedStatLocale = 'en' | 'zh-CN' | 'zh-TW' | 'ko-KR'

export interface Poe2dbNamedModifierEntry {
  family: string
  source: string
  names?: Partial<Record<MarketNamedStatLocale, string>>
  descriptions?: Partial<Record<MarketNamedStatLocale, string>>
}

export interface Poe2dbNamedModifiersCatalog {
  schemaVersion?: number
  entries?: Record<string, Poe2dbNamedModifierEntry>
}

const GRANT_PREFIX = /^(?:grantsarandom|grantarandom|grants?|获得|獲得|賦予|赋予|부여)/u

/** Match the same official stat when its display text adds a "Grants" verb or spacing changes. */
export function normalizeMarketNamedStatKey(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[’‘`]/g, "'")
    .toLocaleLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/：/g, ':')
    .trim()
}

function lookupKeys(value: string): string[] {
  const base = normalizeMarketNamedStatKey(value)
  if (!base) return []
  const stripped = base.replace(GRANT_PREFIX, '')
  return stripped && stripped !== base ? [base, stripped] : [base]
}

export function buildMarketNamedStatDescriptions(
  catalog: Poe2dbNamedModifiersCatalog | undefined,
  language: MarketNamedStatLocale,
  localizers: ReadonlyArray<(value: string) => string> = [],
): Record<string, string> {
  const result: Record<string, string> = {}
  for (const entry of Object.values(catalog?.entries || {})) {
    if (!entry || typeof entry.source !== 'string') continue
    const description = entry.descriptions?.[language] || entry.descriptions?.en
    if (!description) continue
    const values = new Set<string>()
    const addValue = (value: unknown) => {
      if (typeof value !== 'string' || !value.trim()) return
      values.add(value)
      for (const localize of localizers) {
        try {
          const localized = localize(value)
          if (localized) values.add(localized)
        } catch {
          // Optional presentation localizers must not disable the bundled catalog.
        }
      }
    }
    addValue(entry.source)
    for (const name of Object.values(entry.names || {})) addValue(name)
    for (const value of [...values]) {
      // PoE2DB zh-CN calls a Mage's Legacy "遗产", while the CN trade site
      // labels the same stat "<token> 继承" via the Legacy of {0} template.
      if (value.endsWith('遗产')) addValue(`${value.slice(0, -2)}继承`)
    }
    for (const value of values) {
      for (const key of lookupKeys(value)) {
        if (!(key in result)) result[key] = description
      }
    }
  }
  return result
}

export function findMarketNamedStatDescription(
  descriptions: Record<string, string> | undefined,
  values: ReadonlyArray<string | undefined | null>,
): string | undefined {
  if (!descriptions) return undefined
  for (const value of values) {
    if (typeof value !== 'string' || !value) continue
    for (const key of lookupKeys(value)) {
      const description = descriptions[key]
      if (description) return description
    }
  }
  return undefined
}
