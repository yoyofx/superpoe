import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ItemTranslationIndex, readMarketItemReference } from '../../electron/itemTranslationIndex.js'
import { buildMarketPageTranslation } from '../../electron/marketPageTranslationCatalog.js'
import type { XiletradeDataCatalog } from '../../electron/xiletradeDataCatalog.js'
import { buildOfficialItemCategoryPairs, mergeOfficialItemCategoryPairs } from '../../src/engine/marketOfficialSuggestions.js'

export interface MarketItemCatalog {
  categories: Array<[string, string]>
  names: Array<[source: string, simplified: string, traditional: string, ...aliases: string[]]>
}

// Build once in Node. Neither the conversion library nor the stat and page dictionaries enter the WebView.
export function buildMarketItemCatalog(catalog: XiletradeDataCatalog, canonical: Record<string, string>): MarketItemCatalog {
  const root = fileURLToPath(new URL('../../public/data/', import.meta.url))
  const reference = readMarketItemReference(root)
  const indexes = ['zh-rCN', 'zh-rTW', 'ko-KR'].map(locale =>
    new ItemTranslationIndex(path.join(root, 'Translate', locale), reference))
  const bases = JSON.parse(readFileSync(path.join(root, 'item-bases.json'), 'utf8')).bases
  const categories = new Map(buildOfficialItemCategoryPairs(bases, indexes.map(index =>
    name => index.getItemNames().get(name) || index.toChinese(name) || name)))
  for (const [alias, name] of Object.entries(canonical)) {
    const category = categories.get(name)
    if (category) categories.set(alias, category)
  }

  const aliases = new Map<string, Set<string>>()
  const [cn, tw] = (['zh-rCN', 'zh-rTW'] as const).map((language, i) => {
    const itemNames = indexes[i].getItemNames()
    const payload = buildMarketPageTranslation(catalog, language, {
      itemNames, extraItemAliases: Object.entries(reference.lookup?.[language] || {}),
    })
    for (const [source, alias] of payload.itemAliasPairs || []) {
      const names = aliases.get(source) ?? new Set<string>()
      names.add(alias)
      aliases.set(source, names)
    }
    return new Map([...(payload.itemPairs || []), ...itemNames])
  })
  return {
    categories: mergeOfficialItemCategoryPairs([...categories], reference.categories, reference.lookup),
    names: [...aliases].map(([source, names]) => {
      const simplified = cn.get(source) || ''
      const traditional = tw.get(source) || ''
      names.delete(simplified)
      names.delete(traditional)
      return [source, simplified, traditional, ...names]
    }),
  }
}
