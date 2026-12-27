// Bundled as a local function in the official document. Keep the query in the site's own form.
import { runOfficialFilterCommand, type OfficialFilterCommand } from '../../electron/marketFilterAdapter'
import { enrichOfficialItemCandidates, filterOfficialMarketCandidates, localizeOfficialItemCandidate, officialItemCandidateRarity, type OfficialMarketCandidate } from '../../src/engine/marketOfficialSuggestions'
import { MarketItemAliases, normalizeMarketText, type MarketTranslationLanguage } from '../../src/engine/marketPageTranslation'
import { localizeMarketCategory } from '../../src/engine/marketCategoryTranslation'
import type { MarketItemCatalog } from './market-item-catalog'
import { enrichMarketStatCandidates, type MarketStatPickerData } from '../../src/engine/marketStatPicker'
import type { MarketStatContext } from '../../src/engine/marketStatScope'
import type { MarketFilterTab, MarketFilterView } from '../../src/types/marketFilter'

export interface FilterRow {
  kind: 'choice' | 'select' | 'text' | 'toggle' | 'range' | 'stat' | 'group' | 'section'
  tab: MarketFilterTab; token: string; label: string; field?: string; value?: string; disabled?: boolean
  rangeToken?: string; min?: string; max?: string; weight?: string; removable?: boolean; checked?: boolean
  statId?: string; selectedKey?: string; groupToken?: string; collapsed?: boolean
}
export interface FilterOption { key: string; label: string; description?: string; selected?: boolean; disabled?: boolean; statId?: string; rarity?: string }
export type StatSection = 'prefix' | 'suffix' | 'other' | 'unique' | 'implicit'
export interface FilterSnapshot {
  rows: FilterRow[]; options: FilterOption[]; total: number; context?: MarketStatContext
  active?: MarketFilterView['counts']
  groups?: string[]
  counts?: Record<StatSection, number>
}

type Options = { action: 'options'; token: string; term: string; offset: number; picker: 'stats' | 'items' | 'other'
  section: 'all' | StatSection; group?: string; ids: string[] | null; language: MarketTranslationLanguage }
type Catalog = (MarketStatPickerData & { namedByLanguage?: Partial<Record<MarketTranslationLanguage, Record<string, string>>> }) | MarketItemCatalog
type Request = OfficialFilterCommand | Options
  | { action: 'search' | 'clear' | 'open' | 'poll' }

function clickFormButton(action: 'search' | 'clear') {
  const words = action === 'search' ? ['search', '搜索', '搜尋', '검색'] : ['clear', 'clear all', 'reset', '清空', '清除', '重置', '초기화']
  let target: HTMLElement | undefined
  let best = -1
  for (const button of document.querySelectorAll<HTMLElement>('button, [role="button"], input[type="submit"], input[type="button"]')) {
    if (button.closest('[data-superpoe-market-owned="true"], [data-superpoe-market-favorite], [aria-hidden="true"], [hidden]')
      || button.matches(':disabled, [aria-disabled="true"]') || !button.getClientRects().length || getComputedStyle(button).visibility === 'hidden') continue
    const labels = [button.textContent, ...['aria-label', 'title', 'data-label', 'value'].map(key => button.getAttribute(key))]
    if (!labels.some(label => label && words.includes(normalizeMarketText(label).toLowerCase()))) continue
    const inSearch = button.closest('.search, [class*="search"], [class*="filter"], [class*="query"]')
    const type = (button as HTMLButtonElement).type
    const score = (inSearch ? 10 : button.closest('form') ? 5 : 0)
      + (type === (action === 'search' ? 'submit' : 'button') ? 3 : 0) + (button.tagName === 'BUTTON' ? 2 : 0)
    if (score > best) { target = button; best = score }
  }
  target?.click()
  return !!target
}

function project(view: MarketFilterView): FilterSnapshot {
  const rows: FilterRow[] = []
  const options = view.statGroupOptions.map(({ key, label, value }) => {
    const op = String(value).toUpperCase()
    return { key, label: op === label ? op : op + ' · ' + label }
  })
  const sections = new Set<string>()
  for (const control of view.controls) {
    if (control.tab === 'stats') continue
    const { token, field, kind, label, tab, disabled, groupToken } = control
    if (tab === 'conditions' && groupToken && !sections.has(groupToken)) {
      const group = view.groups.find(g => g.token === groupToken)
      if (group) rows.push({ kind: 'section', tab, token: group.token, label: group.label, disabled: group.disabled, collapsed: group.collapsed })
      sections.add(groupToken)
    }
    const range = 'range' in control ? control.range : undefined
    rows.push({ token, field, kind, label, tab, disabled, groupToken,
      ...(!range || range.disabled ? {} : { rangeToken: range.token, min: range.min, max: range.max }),
      ...(kind === 'choice' ? { value: control.selectionLabel, selectedKey: control.selected[0] } : {}),
      ...(kind === 'text' ? { value: control.value } : {}),
      ...(kind === 'select' ? { value: control.options.find(o => o.value === control.value)?.label ?? control.value } : {}),
      ...(kind === 'toggle' ? { checked: control.checked } : {}),
    })
  }
  for (const [index, group] of view.statGroups.entries()) {
    const prefix = `#${index + 1} · `
    rows.push({ kind: 'group', tab: 'stats', token: group.token, label: prefix + group.type.toUpperCase(),
      disabled: group.disabled, removable: group.removable, collapsed: group.collapsed,
      ...(group.hasRange ? { rangeToken: group.token, min: group.min, max: group.max } : {}) })
    for (const stat of view.selectedStats.filter(s => s.groupToken === group.token)) {
      rows.push({ kind: 'stat', tab: 'stats', token: stat.token, groupToken: group.token, statId: stat.id, label: prefix + stat.label, disabled: stat.disabled,
        ...(!stat.range.disabled ? { rangeToken: stat.range.token, min: stat.min, max: stat.max } : {}),
        ...(stat.weight && !stat.weight.disabled ? { weight: stat.weight.value } : {}) })
    }
    const add = view.controls.find(c => c.field === 'stats' && c.groupToken === group.token)
    if (add) rows.push({ kind: 'choice', tab: 'stats', token: add.token, groupToken: group.token, label: prefix + add.label, field: 'stats', disabled: add.disabled })
  }
  return { rows, options, total: options.length, context: view.statContext, active: view.counts }
}

function inSection(candidate: OfficialMarketCandidate, section: StatSection): boolean {
  if (section === 'unique') return String(candidate.value).startsWith('explicit.')
  if (section === 'implicit') return /^(implicit|skill)\./.test(String(candidate.value))
  if (section === 'other') return !candidate.affixes?.length
  return !!candidate.affixes?.includes(section)
}

function localizeItems(candidates: OfficialMarketCandidate[], catalog: MarketItemCatalog, language: MarketTranslationLanguage) {
  const names = new Map<string, string>()
  const aliases = new MarketItemAliases()
  const key = (value: string) => normalizeMarketText(value).toLocaleLowerCase()
  for (const [source, cn, tw, ...extra] of catalog.names) {
    const label = language === 'zh-rCN' ? cn : language === 'zh-rTW' ? tw : ''
    if (label) names.set(key(source), label)
    if (cn) aliases.add(source, cn)
    if (tw && tw !== cn) aliases.add(source, tw)
    for (const alias of extra) aliases.add(source, alias)
  }
  const localize = (value: string) => names.get(key(value)) || value
  return enrichOfficialItemCandidates(candidates, null, catalog.categories).map(candidate => ({
    ...candidate, ...localizeOfficialItemCandidate(candidate, localize, value => aliases.get(value)),
  }))
}

async function choose(request: Options, catalog?: Catalog): Promise<FilterSnapshot | null> {
  const { token, term, offset, section } = request
  const picker = await runOfficialFilterCommand({ action: 'read', token })
  let options: FilterOption[]
  if (picker && typeof picker === 'object' && 'candidates' in picker) {
    let candidates = picker.candidates
    const groups = picker.field === 'items' ? [] : [...new Set(candidates.map(c => c.group).filter(Boolean))]
    let counts: FilterSnapshot['counts']
    if (picker.field === 'stats' && catalog && 'entries' in catalog) {
      const allowed = request.ids && new Set(request.ids)
      if (allowed) candidates = candidates.filter(c => allowed.has(String(c.value)))
      const enriched = enrichMarketStatCandidates(candidates,
        { ...catalog, named: catalog.namedByLanguage?.[request.language] ?? catalog.named }, source => source)
      // Keep the official key and exact site wording searchable in either realm.
      const han = /[\u3400-\u9fff]/
      const chinese = request.language === 'zh-rCN' || han.test(term)
      candidates = filterOfficialMarketCandidates(enriched.map(c => ({ ...c,
        text: chinese && han.test(c.text) ? c.text : c.source,
      })), term, request.group)
      counts = { prefix: 0, suffix: 0, other: 0, unique: 0, implicit: 0 }
      for (const part of Object.keys(counts) as StatSection[]) {
        counts[part] = candidates.reduce((n, c) => n + Number(inSection(c, part)), 0)
      }
      if (section !== 'all') candidates = candidates.filter(c => inSection(c, section))
    } else if (picker.field === 'items') {
      const scope = picker.itemScope
      if (catalog && 'names' in catalog) candidates = localizeItems(candidates, catalog, request.language)
      candidates = filterOfficialMarketCandidates(candidates, term, '', scope && {
        category: scope.category === 'any' ? '' : scope.category, rarity: scope.rarity,
      })
    } else {
      if (picker.field === 'category') {
        candidates = candidates.map(c => ({ ...c, text: localizeMarketCategory(c.value, c.source,
          (en, cn, tw) => request.language === 'zh-rCN' ? cn : request.language === 'zh-rTW' ? tw : en) }))
      }
      candidates = filterOfficialMarketCandidates(candidates, term, request.group)
    }
    options = candidates.slice(offset, offset + 30).map(c => ({ key: c.key, label: c.group && c.group !== c.text ? `${c.group} · ${c.text}` : c.text,
      ...(picker.field === 'stats' && typeof c.value === 'string' ? { statId: c.value } : {}),
      ...(picker.field === 'items' ? { rarity: officialItemCandidateRarity(c, picker.itemScope) } : {}),
      ...(c.description ? { description: c.description } : {}), selected: picker.selected.includes(c.key), disabled: c.disabled }))
    return { rows: [], options, total: candidates.length, counts, groups }
  } else {
    const view = await runOfficialFilterCommand({ action: 'view', compact: true })
    if (!view || typeof view !== 'object' || !('controls' in view)) return null
    const control = view.controls.find(c => c.token === token)
    if (control?.kind !== 'select') return null
    options = control.options.filter(o => o.label.toLowerCase().includes(term.toLowerCase()))
      .map(o => ({ key: o.value, label: o.label, selected: o.value === control.value, disabled: o.disabled }))
  }
  return { rows: [], options: options.slice(offset, offset + 30), total: options.length }
}

export async function execute(page: string, request: Request, catalog?: Catalog) {
  if (window.top !== window || location.href !== page) return null
  if (request.action === 'options') return choose(request, catalog)
  if (request.action === 'search' || request.action === 'clear') {
    if (!clickFormButton(request.action)) return null
    if (request.action === 'search') return { rows: [], options: [], total: 0 }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  } else if (request.action === 'open') {
    await runOfficialFilterCommand({ action: 'ensure-instant-buyout' })
    const bar = document.querySelector<HTMLElement>('#trade .search-bar, .search-bar, [data-testid="search-bar"], .search-panel')
    if (bar?.getClientRects().length) window.scrollTo({
      top: Math.max(0, window.scrollY + bar.getBoundingClientRect().top - 12),
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    })
  } else if (request.action !== 'view' && request.action !== 'poll') {
    if (!await runOfficialFilterCommand(request as OfficialFilterCommand)) return null
  }
  const view = await runOfficialFilterCommand({ action: 'view', compact: true })
  if (!view || typeof view !== 'object' || !('controls' in view) || !view.controls.length) return null
  return project(view)
}
