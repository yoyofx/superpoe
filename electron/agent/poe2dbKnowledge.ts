import type { AgentContext } from '../../src/types/agent.js'
import { readBoundedText } from './modelProvider.js'

const topics = {
  Deflect: 'Deflect', Evasion: 'Evasion', Armour: 'Armour', Block: 'Block', Energy_Shield: 'Energy Shield',
  Hit_Damage: 'Hit Damage', Shock: 'Shock', Chill: 'Chill', Ignite: 'Ignite', Stun: 'Stun',
} as const

export type KnowledgeTopic = keyof typeof topics
export const KNOWLEDGE_TOPICS = Object.keys(topics) as KnowledgeTopic[]
const locales = { en: 'us', 'zh-rCN': 'cn', 'zh-rTW': 'tw', 'ko-KR': 'kr' }
const entityMap: Record<string, string> = { amp: '&', lt: '<', gt: '>', apos: "'", quot: '"', nbsp: ' ' }
const cache = new Map<string, { evidence: { title: string; url: string; description: string }; expiresAt: number }>()
type SearchEntry = { label: string; value: string; desc?: string }
const searchIndex = new Map<string, { entries: SearchEntry[]; expiresAt: number }>()
const dbOrigin = 'https://poe2db.tw'
const cdnOrigin = 'https://cdn.poe2db.tw'

function cleanText(html: string): string {
  return html.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '').replace(/<[^>]*>/g, ' ')
    .replace(/&(#\d+|#x[\da-f]+|[a-z]+);/gi, (match: string, entity: string) => {
      if (entity[0] !== '#') return entityMap[entity] ?? match
      const code = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1))
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }).replace(/\s+/g, ' ').replace(/\s+([.,!?;])/g, '$1').trim()
}

export function extractMechanicDescription(html: string): string | undefined {
  const match = html.match(/<div\s+class=["']keyword-body["'][^>]*>\s*<div\s+class=["']ItemRareSeparator["'][^>]*>\s*<\/div>([\s\S]*?)<\/div>/i)
  if (!match) return undefined
  const description = cleanText(match[1])
  return description.length >= 20 ? description.slice(0, 2400) : undefined
}

export async function lookupPoe2dbMechanic(topic: KnowledgeTopic, language: AgentContext['language'], signal: AbortSignal, fetchImpl = fetch) {
  const locale = locales[language]
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
  for (const route of new Set([locale, 'us'])) {
    const url = `https://poe2db.tw/${route}/${topic}`
    const cached = cache.get(url)
    if (cached && cached.expiresAt > Date.now()) return cached.evidence
    try {
      const response = await fetchImpl(url, { signal: requestSignal, redirect: 'error' })
      if (!response.ok) {
        void response.body?.cancel().catch(() => {})
        continue
      }
      const description = extractMechanicDescription(await readBoundedText(response, 3_000_000))
      if (!description) continue
      const evidence = { title: topics[topic], url, description }
      cache.set(url, { evidence, expiresAt: Date.now() + 60 * 60_000 })
      return evidence
    } catch {
      requestSignal.throwIfAborted()
    }
  }
  return undefined
}

async function dbText(url: string, limit: number, signal: AbortSignal, fetchImpl: typeof fetch): Promise<string> {
  const response = await fetchImpl(url, { signal, redirect: 'error' })
  if (!response.ok) {
    void response.body?.cancel().catch(() => {})
    throw new Error('PoE2DB request failed')
  }
  return readBoundedText(response, limit)
}

async function loadSearchIndex(locale: string, signal: AbortSignal, fetchImpl: typeof fetch): Promise<SearchEntry[]> {
  const current = searchIndex.get(locale)
  if (current && current.expiresAt > Date.now()) return current.entries
  const home = await dbText(`${dbOrigin}/${locale}/`, 2_000_000, signal, fetchImpl)
  const script = home.match(/https:\/\/cdn\.poe2db\.tw\/js\/poedb_header\.[a-f0-9]+\.js/i)?.[0]
  if (!script) throw new Error('PoE2DB search script not found')
  const source = await dbText(script, 512_000, signal, fetchImpl)
  const filename = source.match(new RegExp(`['"]autocomplete_${locale}\\.json['"]\\s*:\\s*['"](autocomplete_${locale}\\.[a-f0-9]+\\.json)['"]`, 'i'))?.[1]
  if (!filename) throw new Error('PoE2DB search catalog not found')
  const payload: unknown = JSON.parse(await dbText(`${cdnOrigin}/json/${filename}`, 4_000_000, signal, fetchImpl))
  if (!Array.isArray(payload)) throw new Error('Invalid PoE2DB catalog')
  const entries = payload.filter((entry): entry is SearchEntry => typeof entry?.label === 'string' && typeof entry.value === 'string' && entry.value.length < 160)
  searchIndex.set(locale, { entries, expiresAt: Date.now() + 6 * 60 * 60_000 })
  return entries
}

function normalizeSearchPart(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/[_\s]+/g, ' ')
}

export async function searchPoe2db(query: string, language: AgentContext['language'], signal: AbortSignal, fetchImpl = fetch) {
  const requested = normalizeSearchPart(query)
  const articles: { title: string; url: string; description: string; category?: string }[] = []
  for (const locale of new Set([locales[language], 'us'])) {
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(12_000)])
    try {
      const entries = await loadSearchIndex(locale, requestSignal, fetchImpl)
      const matches = entries.map((entry) => {
        const names = [entry.label, entry.value].map(normalizeSearchPart)
        return { entry, rank: names.includes(requested) ? 2 : names.some((name) => name.includes(requested)) ? 1 : 0 }
      }).filter(({ rank, entry }) => rank > 0 && /^[\w%().,'!~*-]+$/u.test(entry.value)).sort((left, right) => right.rank - left.rank)
      const bestRank = matches[0]?.rank
      const selected = [...new Map(matches.filter(({ rank }) => rank === bestRank).map(({ entry }) => [entry.value, entry])).values()].slice(0, 3)
      const found = await Promise.all(selected.map(async (entry) => {
        const url = `${dbOrigin}/${locale}/${entry.value}`
        try {
          const html = await dbText(url, 3_000_000, requestSignal, fetchImpl)
          const meta = html.match(/<meta\s+property=["']og:description["']\s+content="([^"]*)"/i)?.[1]
          const body = html.match(/<div\b[^>]*class=["'][^"']*\bmarkdown-body\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1]
          const description = extractMechanicDescription(html) ?? cleanText([meta, body].filter(Boolean).join(' ')).slice(0, 2200)
          return { title: cleanText(entry.label), url, description, category: typeof entry.desc === 'string' ? cleanText(entry.desc) : undefined }
        } catch {
          return undefined
        }
      }))
      articles.push(...found.filter((article): article is NonNullable<typeof article> => Boolean(article)))
      if (articles.length) break
    } catch {
      signal.throwIfAborted()
    }
  }
  signal.throwIfAborted()
  return articles
}
