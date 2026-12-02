import { readFileSync, writeFileSync } from 'node:fs'
import { parseCsvRows } from '../../src/engine/itemTranslationCsv.js'
import { XiletradeDataCatalog } from '../../electron/xiletradeDataCatalog.js'
import { fileURLToPath } from 'node:url'
import { templateKind } from '../../src/engine/xiletradeModifierMatcher.js'

const china = new Map<string, string>()
const candidates = new Map<string, Set<string>>()
for (const locale of ['zh-rCN', 'zh-rTW']) {
  const categories = ['Armour', 'Accessories', 'Weapons', 'Jewels']
  if (locale === 'zh-rCN') categories.unshift('Flasks')
  for (const category of categories) {
    const file = new URL(`../../public/data/Translate/${locale}/Items_${category}.txt.csv`, import.meta.url)
    for (const [source, display] of parseCsvRows(readFileSync(file, 'utf8'))) {
      const english = source?.trim()
      const chinese = display?.trim()
      if (!english || !chinese || english === chinese) continue
      if (locale === 'zh-rCN' && !china.has(english)) china.set(english, chinese)
      const matches = candidates.get(chinese) ?? new Set<string>()
      matches.add(english)
      candidates.set(chinese, matches)
    }
  }
}
const canonical = Object.fromEntries([...candidates].flatMap(([name, matches]) => matches.size === 1 ? [[name, [...matches][0]]] : []))
writeFileSync(process.argv[2], JSON.stringify({ china: Object.fromEntries(china), canonical }))

const catalog = new XiletradeDataCatalog(fileURLToPath(new URL('../../public/data/xiletrade', import.meta.url)))
const { locale, upstreamCommit, entries, rules, bases, items, itemClasses } = catalog.get('en-US')
const localized = (['zh-CN', 'zh-TW'] as const).map((language) => {
  const { locale, upstreamCommit, entries, rules } = catalog.get(language)
  return { locale, upstreamCommit, entries, rules, templateKeys: entries.map(({ text }) => templateKind(text)) }
})
writeFileSync(process.argv[3], JSON.stringify({
  english: { locale, upstreamCommit, entries, rules, bases, items, itemClasses, templateKeys: entries.map(({ text }) => templateKind(text)) },
  localized,
}))
