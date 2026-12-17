import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { LibraryTextLocale } from '../src/types/market.js'
import type { XiletradeParsingRule } from './xiletradeItemParser.js'
import {
  findCurrency, normalizedKey, resolveItemContext,
  type XiletradeBaseEntry, type XiletradeCatalog, type XiletradeCatalogBundle, type XiletradeFilterEntry,
  type XiletradeItemClassEntry, type XiletradeItemContext, type XiletradeItemContextInput,
  type XiletradeItemGroup, type XiletradeLocale, type XiletradeWordEntry,
} from '../src/engine/xiletradeModifierMatcher.js'

export * from '../src/engine/xiletradeModifierMatcher.js'

interface Manifest {
  schemaVersion: number
  upstreamCommit: string
}

const localeMap: Record<LibraryTextLocale, XiletradeLocale> = {
  en: 'en-US',
  'zh-CN': 'zh-CN',
  'zh-TW': 'zh-TW',
  'ko-KR': 'ko-KR',
  unknown: 'en-US',
}

function parseJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as T
}

export class XiletradeDataCatalog {
  private readonly catalogs = new Map<XiletradeLocale, XiletradeCatalog>()
  private readonly manifest: Manifest

  constructor(private readonly root: string) {
    this.manifest = parseJson<Manifest>(path.join(root, 'manifest.json'))
    if (this.manifest.schemaVersion !== 2 || !this.manifest.upstreamCommit) throw new Error('Unsupported Xiletrade data manifest')
  }

  get(locale: LibraryTextLocale | XiletradeLocale): XiletradeCatalog {
    const key = locale in localeMap ? localeMap[locale as LibraryTextLocale] : locale as XiletradeLocale
    const existing = this.catalogs.get(key)
    if (existing) return existing
    const filters = parseJson<{ result?: Array<{ entries?: XiletradeFilterEntry[] }> }>(path.join(this.root, key, 'FiltersTwo.json'))
    const parsing = parseJson<{ mods?: XiletradeParsingRule[] }>(path.join(this.root, key, 'ParsingRules.json'))
    const bases = parseJson<{ result?: Array<{ data?: XiletradeBaseEntry[] }> }>(path.join(this.root, key, 'BasesTwo.json'))
    const words = parseJson<{ result?: Array<{ data?: XiletradeWordEntry[] }> }>(path.join(this.root, key, 'WordsTwo.json'))
    const items = parseJson<{ result?: XiletradeItemGroup[] }>(path.join(this.root, key, 'ItemsTwo.json'))
    const mods = parseJson<{ result?: Array<{ data?: Array<Record<string, unknown>> }> }>(path.join(this.root, key, 'ModsTwo.json'))
    const currencies = parseJson<{ result?: Array<{ id?: string; entries?: Array<{ id?: string; text?: string; image?: string }> }> }>(path.join(this.root, key, 'CurrencyTwo.json'))
    const itemClassesFile = path.join(this.root, key, 'ItemClassTwo.json')
    const itemClasses = existsSync(itemClassesFile)
      ? parseJson<{ item_class?: XiletradeItemClassEntry[] }>(itemClassesFile).item_class
      : undefined
    const catalog = {
      locale: key,
      upstreamCommit: this.manifest.upstreamCommit,
      entries: (filters.result || []).flatMap((group) => group.entries || []),
      rules: (parsing.mods || []).filter((rule) => !rule.disabled),
      bases: (bases.result || []).flatMap((group) => group.data || []),
      words: (words.result || []).flatMap((group) => group.data || []),
      items: items.result || [],
      ...(itemClasses ? { itemClasses } : {}),
      mods: (mods.result || []).flatMap((group) => group.data || []),
      currencies: (currencies.result || []).flatMap((group) => (group.entries || []).flatMap((entry) => {
        if (!entry.id || !entry.text) return []
        return [{
          id: entry.id,
          text: entry.text,
          ...(group.id ? { groupId: group.id } : {}),
          ...(entry.image ? { image: entry.image } : {}),
        }]
      })),
    }
    this.catalogs.set(key, catalog)
    return catalog
  }

  bundle(locale: LibraryTextLocale): XiletradeCatalogBundle {
    return { display: this.get(locale), canonical: this.get('en-US') }
  }

  /** Resolves a localized base name through the stable Xiletrade base ID. */
  resolveBaseType(locale: LibraryTextLocale, value: string, options: { allowContains?: boolean } = {}): string | undefined {
    const normalized = normalizedKey(value)
    if (!normalized) return undefined
    const preferred = locale in localeMap ? localeMap[locale as LibraryTextLocale] : locale as XiletradeLocale
    const locales: XiletradeLocale[] = [preferred, 'zh-CN', 'zh-TW', 'ko-KR', 'en-US']
    const canonicalBases = this.get('en-US').bases || []
    const candidateLocales = [...new Set(locales)]
    for (const candidateLocale of candidateLocales) {
      const displayBases = this.get(candidateLocale).bases || []
      const displayBase = displayBases.find((entry) => (
        normalizedKey(entry.name) === normalized || normalizedKey(entry.name_en) === normalized
      ))
      if (!displayBase) continue
      return canonicalBases.find((entry) => entry.id === displayBase.id)?.name_en || displayBase.name_en
    }
    // ItemsTwo has no stable ID for ordinary bases and localized files can
    // have different ordering. Never translate a base by array position.
    const canonicalCurrencies = this.get('en-US').currencies || []
    for (const candidateLocale of candidateLocales) {
      const currency = findCurrency(this.get(candidateLocale).currencies, value)
      if (!currency) continue
      return canonicalCurrencies.find((entry) => entry.id === currency.id)?.text || currency.text
    }
    if (options.allowContains) {
      const canonicalById = new Map(canonicalBases.map((entry) => [entry.id, entry]))
      for (const candidateLocale of candidateLocales) {
        const displayBases = this.get(candidateLocale).bases || []
        let match: XiletradeBaseEntry | undefined
        let matchLength = 0
        for (const entry of displayBases) {
          if (!entry.name || /^Gems/u.test(entry.id)) continue
          const candidate = normalizedKey(entry.name)
          if (!candidate || entry.name.length <= matchLength || !normalized.includes(candidate)) continue
          match = entry
          matchLength = entry.name.length
        }
        if (match) return canonicalById.get(match.id)?.name_en || match.name_en
      }
    }
    return undefined
  }

  resolveItemContext(locale: LibraryTextLocale, input: XiletradeItemContextInput): XiletradeItemContext {
    return resolveItemContext(this.bundle(locale), input)
  }
}
