import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { ItemTranslationCatalog } from '../src/engine/itemTranslationCatalog.js'
export { detectItemRawLanguage, type ItemRawLanguage } from '../src/engine/itemTranslationCatalog.js'

export type MarketItemReference = {
  lookup?: Record<string, Record<string, string>>
  categories?: Record<string, Record<string, string>>
}

export function readMarketItemReference(dataRoot: string): MarketItemReference {
  try {
    return JSON.parse(readFileSync(path.join(dataRoot, 'market-item-localizations.json'), 'utf8'))
  } catch {
    return {}
  }
}

export class ItemTranslationIndex extends ItemTranslationCatalog {
  constructor(root: string, reference = readMarketItemReference(path.join(root, '..', '..'))) {
    const locale = path.basename(root)
    const read = (file: string) => existsSync(file) ? readFileSync(file, 'utf8') : undefined
    let supplemental: string | undefined
    try { supplemental = read(path.join(root, '..', '..', 'poe2db-item-localizations.json')) }
    catch { /* Optional presentation data. */ }
    super(file => read(path.join(root, file)), supplemental, { locale, marketNames: reference.lookup?.[locale] })
  }
}
