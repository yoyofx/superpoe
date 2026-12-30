import { marketFilterTitleKey, marketStatGroups } from '@/i18n/market'
import catalog from '@price-affix-catalog'
import { MarketPageTranslator, type MarketTranslationPair } from '@/engine/marketPageTranslation'
import { localizeOfficialItemLabel } from '@/engine/marketOfficialSuggestions'
import { localizeMarketCategory } from '@/engine/marketCategoryTranslation'
import type { MarketStatContext } from '@/engine/marketStatScope'
import type { MarketStatTier } from '@/engine/marketStatTiers'
import { templateKind, type XiletradeCatalog } from '@/engine/xiletradeModifierMatcher'
import type { FilterOption, FilterRow } from '../market-filter-page'
import { lookupMarketLabel } from '../market-labels'
import type { Translate } from '@/i18n/desktop'

interface MarketDisplay {
  language: 'zh-rCN' | 'zh-rTW'
  text: (source: string) => string
  stat: (id: string) => string | undefined
  modifier: (source: string) => string
}

// The form is polled every 2.6 s. Keep display indexes here, never in the form
// snapshot or the official site's query. Only build numeric templates for listings.
function display(language: MarketDisplay['language']): MarketDisplay {
  const ui = catalog.market.ui[language]
  let items: Record<string, string> | undefined
  let stats: Map<string, string> | undefined
  const modifiers = new Map<string, MarketTranslationPair[] | MarketPageTranslator>()
  function stat(id: string) {
    const localized: XiletradeCatalog = catalog.localized[language === 'zh-rCN' ? 0 : 1]
    stats ??= new Map(localized.entries.map(entry => [entry.id, entry.text]))
    return stats.get(id)
  }
  function text(source: string) {
    const label = lookupMarketLabel(ui, source)
    if (label !== source || !/[a-z]/i.test(source)) return label
    items ??= JSON.parse(catalog.market.items[language])
    return lookupMarketLabel(items, source)
  }
  function modifier(source: string) {
    if (!/[a-z]/i.test(source)) return source
    if (!/\d/.test(source)) return text(source)
    // Compiling every trade pattern on the first listing exceeds NSH's JS budget.
    // Use the packaged keys to compile only matching patterns, including fixed numbers.
    if (!modifiers.size) {
      const { entries, templateKeys }: XiletradeCatalog & { templateKeys: string[] } = catalog.english
      for (const [i, entry] of entries.entries()) {
        const target = stat(entry.id)
        if (!target || target === entry.text) continue
        const key = templateKeys[i].replaceAll('-#', '#')
        const group = modifiers.get(key)
        if (Array.isArray(group)) group.push([entry.text, target])
        else modifiers.set(key, [[entry.text, target]])
      }
    }
    const key = templateKind(source)
    let group = modifiers.get(key)
    if (!group) return source
    if (Array.isArray(group)) {
      group = new MarketPageTranslator({ schemaVersion: 1, language, enabled: true, source: 'xiletrade', uiPairs: [], gamePairs: group })
      modifiers.set(key, group)
    }
    return group.translate(source, true)
  }
  return { language, text, stat, modifier }
}

let active: MarketDisplay | undefined
function labels(t: Translate) {
  const language = t.language()
  if (!catalog.market || (language !== 'zh-rCN' && language !== 'zh-rTW')) return
  if (active?.language !== language) active = display(language)
  return active
}

export function marketText(t: Translate, source?: string | null) {
  return source ? labels(t)?.text(source) ?? source : ''
}

export function marketModifier(t: Translate, source: string) {
  return labels(t)?.modifier(source) ?? source
}

export function marketStat(t: Translate, id: string, source = id) {
  const label = labels(t)?.stat(id)
  return label && /[\u3400-\u9fff]/.test(label) ? label : marketText(t, source)
}

export function marketItem(t: Translate, name?: string, base?: string, category?: string) {
  if (category) return localizeMarketCategory(category, category, t.language())
  return [marketText(t, name), marketText(t, base)].filter(Boolean).join(' · ')
}

export function marketPrice(t: Translate, price: { amount: number; currency: string }) {
  return `${price.amount} ${marketText(t, price.currency)}`
}

export function marketListing(t: Translate, listing: { name: string; amount: number; currency: string }) {
  return `${marketText(t, listing.name)} · ${marketPrice(t, listing)}`
}

export function marketQuote(t: Translate, source: string) {
  return source.replace(/^(\d[\d.,]*\s+(?:×\s+)?)(.+)$/, (_, amount, currency) => amount + marketText(t, currency))
}

export function marketProperty(t: Translate, source: string) {
  const match = source.match(/^(.+?)(:?\s+[+−-]?\d.*)$/)
  return match ? marketText(t, match[1]) + match[2] : marketText(t, source)
}

export function marketCategory(t: Translate, context?: MarketStatContext, value?: string) {
  const source = value || context?.categoryLabel || context?.category || ''
  return localizeMarketCategory(context?.category ?? '', marketText(t, source), t.language())
}

export function marketSelection(t: Translate, context?: MarketStatContext, value?: string) {
  const item = context?.item
  const source = value || context?.selectionLabel || [item?.name, item?.type].filter(Boolean).join(' ')
  return localizeOfficialItemLabel(source, item, name => marketText(t, name))
}

export function filterTitle(t: Translate, row: FilterRow) {
  const prefix = row.label.match(/^#\d+ · /)?.[0] ?? ''
  const source = row.label.slice(prefix.length)
  const key = marketFilterTitleKey(row.field, source)
  return prefix + (key ? t(key) : row.statId ? marketStat(t, row.statId, source) : marketText(t, source))
}

export function marketGroup(t: Translate, group?: string) {
  const key = group && marketStatGroups.get(group.toLowerCase())
  return key ? t(key) : marketText(t, group)
}

export function filterOption(t: Translate, option: FilterOption) {
  const group = marketGroup(t, option.group)
  const label = option.statId ? marketStat(t, option.statId, option.label) : marketText(t, option.label)
  return group && group !== label ? `${group} · ${label}` : label
}

export function tierText(t: Translate, tier: MarketStatTier) {
  const names = tier.statIds.map(id => labels(t)?.stat(id)).filter(Boolean)
  return ([...new Set(names)].join(' / ') || tier.text).replace(/\s*\n\s*/g, ' / ')
}
