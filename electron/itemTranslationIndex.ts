import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { ItemTranslationCatalog } from '../src/engine/itemTranslationCatalog.js'
export { detectItemRawLanguage, type ItemRawLanguage } from '../src/engine/itemTranslationCatalog.js'

export class ItemTranslationIndex extends ItemTranslationCatalog {
  constructor(translationRoot?: string) {
    const root = translationRoot || (app.isPackaged
      ? path.join(app.getAppPath(), 'dist', 'data', 'Translate', 'zh-rCN')
      : path.join(app.getAppPath(), 'public', 'data', 'Translate', 'zh-rCN'))
    const read = (file: string) => existsSync(file) ? readFileSync(file, 'utf8') : undefined
    let supplemental: string | undefined
    try { supplemental = read(path.join(root, '..', '..', 'poe2db-item-localizations.json')) }
    catch { /* Optional presentation data. */ }
    super(file => read(path.join(root, file)), supplemental)
  }
}
