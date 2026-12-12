// Bundled as a local function in the official document. Keep the query in the site's own form.
import { runOfficialFilterCommand, type OfficialFilterCommand } from '../../electron/marketFilterAdapter'
import { enrichOfficialItemCandidates, filterOfficialMarketCandidates, type OfficialMarketCandidate } from '../../src/engine/marketOfficialSuggestions'
import { enrichMarketStatCandidates, type MarketStatPickerData } from '../../src/engine/marketStatPicker'
import type { MarketStatContext } from '../../src/engine/marketStatScope'
import type { MarketFilterTab, MarketFilterView } from '../../src/types/marketFilter'

export interface FilterRow {
  kind: 'choice' | 'select' | 'text' | 'toggle' | 'range' | 'stat' | 'group' | 'section'
  tab: MarketFilterTab; token: string; label: string; field?: string; value?: string; disabled?: boolean
  rangeToken?: string; min?: string; max?: string; weight?: string; removable?: boolean; checked?: boolean
  statId?: string
}
export interface FilterOption { key: string; label: string; selected?: boolean; disabled?: boolean }
export type StatSection = 'prefix' | 'suffix' | 'other' | 'unique' | 'implicit'
export interface FilterSnapshot {
  rows: FilterRow[]; options: FilterOption[]; total: number; context?: MarketStatContext
  counts?: Record<StatSection, number>
}

type Options = { action: 'options'; token: string; term: string; offset: number; picker: 'stats' | 'items' | 'other'
  section: 'all' | StatSection; ids: string[] | null; chinese: boolean }
type Catalog = MarketStatPickerData | Array<[string, string]>
type Request = OfficialFilterCommand | Options
  | { action: 'search' | 'clear' | 'open' | 'poll' }

function clickFormButton(action: 'search' | 'clear') {
  const words = action === 'search' ? ['search', '搜索', '搜尋', '검색'] : ['clear', 'clear all', 'reset', '清空', '清除', '重置', '초기화']
  const buttons = Array.from(document.querySelectorAll<HTMLElement>('button, [role="button"], input[type="submit"], input[type="button"]'))
    .filter(button => button.closest('form, .search, [class*="search"], [class*="filter"], [class*="query"]')
      && !button.matches(':disabled, [aria-disabled="true"]') && button.getClientRects().length && getComputedStyle(button).visibility !== 'hidden')
  const target = buttons.find(button => {
    const text = button instanceof HTMLInputElement ? button.value : button.textContent?.trim()
    return words.includes((text || button.getAttribute('aria-label') || button.title).trim().toLowerCase())
  })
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
      if (group) rows.push({ kind: 'section', tab, token: group.token, label: group.label, disabled: group.disabled })
      sections.add(groupToken)
    }
    const range = 'range' in control ? control.range : undefined
    rows.push({ token, field, kind, label, tab, disabled,
      ...(!range || range.disabled ? {} : { rangeToken: range.token, min: range.min, max: range.max }),
      ...(kind === 'choice' ? { value: control.selectionLabel } : {}),
      ...(kind === 'text' || kind === 'select' ? { value: control.value } : {}),
      ...(kind === 'toggle' ? { checked: control.checked } : {}),
    })
  }
  for (const [index, group] of view.statGroups.entries()) {
    const prefix = `#${index + 1} · `
    rows.push({ kind: 'group', tab: 'stats', token: group.token, label: prefix + group.type.toUpperCase(),
      disabled: group.disabled, removable: group.removable,
      ...(group.hasRange ? { rangeToken: group.token, min: group.min, max: group.max } : {}) })
    for (const stat of view.selectedStats.filter(s => s.groupToken === group.token)) {
      rows.push({ kind: 'stat', tab: 'stats', token: stat.token, statId: stat.id, label: prefix + stat.label, disabled: stat.disabled,
        ...(stat.weight ? { weight: stat.weight.value } : { rangeToken: stat.range.token, min: stat.min, max: stat.max }) })
    }
    const add = view.controls.find(c => c.field === 'stats' && c.groupToken === group.token)
    if (add) rows.push({ kind: 'choice', tab: 'stats', token: add.token, label: prefix + add.label, field: 'stats', disabled: add.disabled })
  }
  return { rows, options, total: options.length, context: view.statContext }
}

function inSection(candidate: OfficialMarketCandidate, section: StatSection): boolean {
  if (section === 'unique') return String(candidate.value).startsWith('explicit.')
  if (section === 'implicit') return /^(implicit|skill)\./.test(String(candidate.value))
  if (section === 'other') return !candidate.affixes?.length
  return !!candidate.affixes?.includes(section)
}

async function choose(request: Options, catalog?: Catalog): Promise<FilterSnapshot | null> {
  const { token, term, offset, section } = request
  const picker = await runOfficialFilterCommand({ action: 'read', token })
  let options: FilterOption[]
  if (picker && typeof picker === 'object' && 'candidates' in picker) {
    let candidates = picker.candidates
    let counts: FilterSnapshot['counts']
    if (picker.field === 'stats' && catalog && !Array.isArray(catalog)) {
      const allowed = request.ids && new Set(request.ids)
      if (allowed) candidates = candidates.filter(c => allowed.has(String(c.value)))
      const enriched = enrichMarketStatCandidates(candidates, catalog, source => source)
      // Keep the official key and exact site wording searchable in either realm.
      const han = /[\u3400-\u9fff]/
      const chinese = request.chinese || han.test(term)
      candidates = filterOfficialMarketCandidates(enriched.map(c => ({ ...c,
        text: chinese && han.test(c.text) ? c.text : c.source,
      })), term)
      counts = { prefix: 0, suffix: 0, other: 0, unique: 0, implicit: 0 }
      for (const part of Object.keys(counts) as StatSection[]) {
        counts[part] = candidates.reduce((n, c) => n + Number(inSection(c, part)), 0)
      }
      if (section !== 'all') candidates = candidates.filter(c => inSection(c, section))
    } else if (picker.field === 'items' && Array.isArray(catalog)) {
      const scope = picker.itemScope
      candidates = filterOfficialMarketCandidates(enrichOfficialItemCandidates(candidates, null, catalog), term, '', scope && {
        category: scope.category === 'any' ? '' : scope.category, rarity: scope.rarity,
      })
    } else candidates = filterOfficialMarketCandidates(candidates, term)
    options = candidates.slice(offset, offset + 30).map(c => ({ key: c.key, label: c.group && c.group !== c.text ? `${c.group} · ${c.text}` : c.text,
      selected: picker.selected.includes(c.key), disabled: c.disabled }))
    return { rows: [], options, total: candidates.length, counts }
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
  } else if (request.action !== 'view' && request.action !== 'poll') {
    if (!await runOfficialFilterCommand(request as OfficialFilterCommand)) return null
  }
  const view = await runOfficialFilterCommand({ action: 'view', compact: true })
  if (!view || typeof view !== 'object' || !('controls' in view) || !view.controls.length) return null
  return project(view)
}
