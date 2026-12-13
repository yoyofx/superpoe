import { ItemTranslationCatalog, detectItemRawLanguage, itemTranslationFiles } from '@/engine/itemTranslationCatalog'
import { looksLikeGameClipboardItem, parseXiletradeItemText } from '../../../electron/xiletradeItemParser'

type ReadAsset = (path: string) => Promise<string | null>
let cached: { language: string; catalog: ItemTranslationCatalog } | undefined

async function translations(language: string, read: ReadAsset) {
  if (language === 'en') return undefined
  if (cached?.language === language) return cached.catalog
  const files = new Map<string, string>()
  for (const file of itemTranslationFiles) {
    const content = await read(`/data/Translate/${language}/${file}`)
    if (content) files.set(file, content)
  }
  const catalog = new ItemTranslationCatalog(file => files.get(file))
  cached = { language, catalog }
  return catalog
}

export async function prepareCustomItem(raw: string, read: ReadAsset) {
  if (raw.length > 100_000) throw new Error('Item exceeds the supported size')
  if (!looksLikeGameClipboardItem(raw)) return { raw }
  const language = detectItemRawLanguage(raw)
  const catalog = await translations(language, read)
  const parsed = parseXiletradeItemText(raw, {
    strict: true,
    language: {
      locale: language === 'zh-rCN' ? 'zh-CN' : language === 'zh-rTW' ? 'zh-TW' : language,
      toEnglish: text => catalog?.toEnglish(text),
      statToEnglish: text => catalog?.statToEnglish(text),
    },
  })
  return { raw: parsed.raw, clipboard: true }
}
