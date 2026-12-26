import type { OfficialMarketCandidate } from './marketOfficialSuggestions.js'
import { findMarketNamedStatDescription } from './marketNamedStats.js'
import type { MarketStatScopeData } from './marketStatScope.js'

export type MarketStatAffix = 'prefix' | 'suffix'

export interface MarketStatPickerData {
  /** Official ID, canonical English text, localized text. */
  entries: Array<[string, string, string]>
  affixes: Array<[string, MarketStatAffix[]]>
  /** Localized descriptions for name-only official stats (Affinity, Mage's Legacy, …). */
  named?: Record<string, string>
  scopes?: MarketStatScopeData
  scopeError?: boolean
}

interface OfficialStatEntry {
  id?: unknown
  text?: unknown
}

interface OfficialStatGroup {
  entries?: unknown
}

interface OfficialStatsPayload {
  result?: unknown
}

function officialStatGroups(value: unknown): OfficialStatGroup[] {
  if (!value || typeof value !== 'object') return []
  const result = (value as OfficialStatsPayload).result
  return Array.isArray(result) ? result.filter((group): group is OfficialStatGroup => Boolean(group && typeof group === 'object')) : []
}

function normalizeOfficialStatText(value: string): string {
  return value.replace(/[\s\u3000]+/g, ' ').trim()
}

/** Builds the picker entries from the official Trade2 stats endpoint. */
export function buildOfficialMarketStatEntries(
  payload: unknown,
  localize: (source: string) => string,
): MarketStatPickerData['entries'] {
  const entries: MarketStatPickerData['entries'] = []
  const seen = new Set<string>()
  for (const group of officialStatGroups(payload)) {
    if (!Array.isArray(group.entries)) continue
    for (const raw of group.entries) {
      if (!raw || typeof raw !== 'object') continue
      const entry = raw as OfficialStatEntry
      const id = typeof entry.id === 'string' ? entry.id.trim() : ''
      const source = typeof entry.text === 'string' ? normalizeOfficialStatText(entry.text) : ''
      if (!id || !source || seen.has(id)) continue
      seen.add(id)
      entries.push([id, source, localize(source) || source])
    }
  }
  return entries
}

/** PoB exports the actual trade hashes alongside each modifier's generation type. */
export function buildMarketStatAffixIndex(sources: readonly string[]): MarketStatPickerData['affixes'] {
  const kinds = new Map<string, Set<MarketStatAffix>>()
  for (const source of sources) {
    for (const line of source.split(/\r?\n/)) {
      const type = line.match(/\btype\s*=\s*"(Prefix|Suffix)"/)?.[1]
      const start = line.indexOf('tradeHashes')
      if (!type || start < 0) continue
      for (const match of line.slice(start).matchAll(/\[(\d+)\]\s*=/g)) {
        const values = kinds.get(match[1]) || new Set<MarketStatAffix>()
        values.add(type === 'Prefix' ? 'prefix' : 'suffix')
        kinds.set(match[1], values)
      }
    }
  }
  return [...kinds].map(([id, values]) => [id, (['prefix', 'suffix'] as const).filter((kind) => values.has(kind))])
}

/** Only enrich currently selectable official rows; never manufacture a query ID. */
export function enrichMarketStatCandidates(candidates: readonly OfficialMarketCandidate[], data: MarketStatPickerData,
  localize: (source: string) => string): OfficialMarketCandidate[] {
  const labels = new Map(data.entries.map(([id, source, text]) => [id, { source, text }]))
  const affixes = new Map(data.affixes)
  return candidates.map((candidate) => {
    if (candidate.field !== 'stats') return candidate
    const id = String(candidate.value ?? '')
    const label = labels.get(id)
    // Implicits, runes and pseudo totals do not acquire a generation type just
    // because they share a hash/text with an explicit affix.
    const hash = id.match(/^(?:explicit|fractured|crafted|desecrated)\.stat_(\d+)$/)?.[1]
    const text = label?.text || localize(candidate.source)
    const description = findMarketNamedStatDescription(data.named,
      [id, label?.source, label?.text, candidate.source, candidate.text, text, localize(candidate.source)])
    return { ...candidate, text,
      ...(description ? { description } : {}),
      aliases: label ? [label.source, label.text] : [], affixes: hash ? affixes.get(hash) || [] : [] }
  })
}
