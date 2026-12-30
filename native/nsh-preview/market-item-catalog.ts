import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ItemTranslationIndex, readMarketItemReference } from '../../electron/itemTranslationIndex.js'
import { buildMarketPageTranslation } from '../../electron/marketPageTranslationCatalog.js'
import type { XiletradeDataCatalog } from '../../electron/xiletradeDataCatalog.js'
import { buildOfficialItemCategoryPairs, mergeOfficialItemCategoryPairs } from '../../src/engine/marketOfficialSuggestions.js'
import { PRICE_CURRENCY_OPTIONS } from '../../src/priceCheck/priceFormatting.js'
import { marketFilterMessages } from '../../src/i18n/market.js'
import { marketFormLabels } from '../../src/i18n/marketForm.js'
import type { MarketLabels } from './market-labels.js'

export interface MarketItemCatalog {
  categories: Array<[string, string]>
  names: Array<[source: string, simplified: string, traditional: string, ...aliases: string[]]>
}

// Build once in Node. Only the small form dictionary is needed by ordinary dropdowns.
export function buildMarketItemCatalog(catalog: XiletradeDataCatalog, canonical: Record<string, string>) {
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
  const ui: MarketLabels = {}
  const items: Record<string, string> = {}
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
    const names = new Map([...(payload.itemPairs || []), ...itemNames])
    const labels = Object.fromEntries(payload.uiPairs.map(([key, text]) => [key.toLowerCase(), text]))
    for (const group of catalog.get('en-US').items || []) {
      if (group.label && names.has(group.label)) labels[group.label.toLowerCase()] = names.get(group.label)!
    }
    for (const { text } of catalog.get('en-US').currencies || []) {
      if (typeof text === 'string' && names.has(text)) labels[text.toLowerCase()] = names.get(text)!
    }
    for (const currency of PRICE_CURRENCY_OPTIONS) {
      for (const alias of currency.aliases) labels[alias] = currency.label[language]
    }
    for (const [key, ...aliases] of marketFormLabels) {
      const message = marketFilterMessages[key]
      labels[message.en.toLowerCase()] = message[language]
      for (const alias of aliases) labels[alias.toLowerCase()] = message[language]
    }
    ui[language] = labels
    items[language] = JSON.stringify(Object.fromEntries([...(payload.filterPairs || []), ...names].map(([key, text]) => [key.toLowerCase(), text])))
    return names
  })
  return {
    ui, items,
    categories: mergeOfficialItemCategoryPairs([...categories], reference.categories, reference.lookup),
    names: [...aliases].map(([source, names]): MarketItemCatalog['names'][number] => {
      const simplified = cn.get(source) || ''
      const traditional = tw.get(source) || ''
      names.delete(simplified)
      names.delete(traditional)
      return [source, simplified, traditional, ...names]
    }),
  }
}
