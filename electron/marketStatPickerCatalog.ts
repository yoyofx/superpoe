import { readFileSync } from 'node:fs'
import path from 'node:path'
import { buildMarketStatAffixIndex, type MarketStatPickerData } from '../src/engine/marketStatPicker.js'
import type { XiletradeDataCatalog } from './xiletradeDataCatalog.js'
import type { UiLanguage } from './uiLocale.js'
import { loadMarketStatScopes } from './marketStatScopeCatalog.js'
import type { MarketStatScopeData } from '../src/engine/marketStatScope.js'
import {
  buildMarketNamedStatDescriptions,
  normalizeMarketNamedStatKey,
  type MarketNamedStatLocale,
  type Poe2dbNamedModifiersCatalog,
} from '../src/engine/marketNamedStats.js'
import {
  findMarketPassiveStatDescription,
  type PoE2PassiveModifiersCatalog,
} from '../src/engine/marketPassiveStats.js'

export class MarketStatPickerCatalog {
  private affixes?: MarketStatPickerData['affixes']
  private cache = new Map<UiLanguage, MarketStatPickerData>()
  private scopes?: Promise<MarketStatScopeData>
  private scopeDescriptorKey?: string
  private namedCatalog?: Poe2dbNamedModifiersCatalog
  private passiveCatalog?: PoE2PassiveModifiersCatalog

  constructor(private readonly catalog: XiletradeDataCatalog, private readonly dataRoot: string,
    private readonly localizers: Array<(name: string) => string> = [],
    private readonly uniqueCatalogFile?: string,
    private readonly namedModifierFile?: string,
    private readonly passiveModifierFile?: string) {}

  private getNamedCatalog(): Poe2dbNamedModifiersCatalog {
    if (this.namedCatalog) return this.namedCatalog
    const file = this.namedModifierFile
      || path.resolve(this.dataRoot, '../../data/poe2db-named-modifiers.json')
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as Poe2dbNamedModifiersCatalog
      this.namedCatalog = parsed && typeof parsed === 'object' && parsed.entries ? parsed : { entries: {} }
    } catch {
      this.namedCatalog = { entries: {} }
    }
    return this.namedCatalog
  }

  private getPassiveCatalog(): PoE2PassiveModifiersCatalog {
    if (this.passiveCatalog) return this.passiveCatalog
    const file = this.passiveModifierFile
      || path.resolve(this.dataRoot, '../../data/poe2-passive-modifiers.json')
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as PoE2PassiveModifiersCatalog
      this.passiveCatalog = parsed && typeof parsed === 'object' && Array.isArray(parsed.entries) ? parsed : { entries: [] }
    } catch {
      this.passiveCatalog = { entries: [] }
    }
    return this.passiveCatalog
  }

  async getWithScopes(language: UiLanguage, scopeEntries = this.get('en').entries): Promise<MarketStatPickerData> {
    const data = this.get(language)
    const descriptorKey = scopeEntries.map(([id]) => id).join('\u0000')
    if (!this.scopes || this.scopeDescriptorKey !== descriptorKey) {
      this.scopeDescriptorKey = descriptorKey
      this.scopes = loadMarketStatScopes(this.dataRoot,
        scopeEntries.map(([id, source]) => [id, source]), this.localizers, this.uniqueCatalogFile)
        .catch((error) => { this.scopes = undefined; this.scopeDescriptorKey = undefined; throw error })
    }
    try { return { ...data, scopes: await this.scopes } }
    catch { return { ...data, scopeError: true } }
  }

  async getWithOfficialStats(language: UiLanguage, entries: MarketStatPickerData['entries']): Promise<MarketStatPickerData> {
    const data = await this.getWithScopes(language, entries)
    return { ...data, entries }
  }

  get(language: UiLanguage): MarketStatPickerData {
    const existing = this.cache.get(language)
    if (existing) return existing
    this.affixes ??= buildMarketStatAffixIndex(['ModItem', 'ModJewel', 'ModFlask', 'ModCharm', 'ModVeiled'].map((file) =>
      readFileSync(path.join(this.dataRoot, `${file}.lua`), 'utf8')))
    const canonical = new Map(this.catalog.get('en-US').entries.map((entry) => [entry.id, entry.text]))
    const locale = language === 'zh-rCN' ? 'zh-CN' : language === 'zh-rTW' ? 'zh-TW' : language === 'ko-KR' ? 'ko-KR' : 'en-US'
    const localized = new Map(this.catalog.get(locale).entries.map((entry) => [entry.id, entry.text]))
    const ids = new Set([...canonical.keys(), ...localized.keys()])
    const namedLocale: MarketNamedStatLocale = language === 'zh-rCN' ? 'zh-CN'
      : language === 'zh-rTW' ? 'zh-TW' : language === 'ko-KR' ? 'ko-KR' : 'en'
    const named = buildMarketNamedStatDescriptions(this.getNamedCatalog(), namedLocale, this.localizers)
    const entries: MarketStatPickerData['entries'] = [...ids].map((id) => [id, canonical.get(id) || localized.get(id)!,
      localized.get(id) || canonical.get(id)!])
    const passiveCatalog = this.getPassiveCatalog()
    for (const [, source, text] of entries) {
      const description = findMarketPassiveStatDescription(passiveCatalog, namedLocale, [source, text])
      if (!description) continue
      for (const value of [source, text]) {
        const key = normalizeMarketNamedStatKey(value)
        if (key && !(key in named)) named[key] = description
      }
    }
    const data: MarketStatPickerData = { entries, affixes: this.affixes,
      ...(Object.keys(named).length ? { named } : {}) }
    this.cache.set(language, data)
    return data
  }
}
