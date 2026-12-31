import type { Entity } from './catalog.ts'
import type { Input, KnowledgeInputs } from './extract.ts'

interface Group { id: string; label: string; entries: { id: string; text: string }[] }

function* lines(file: Input) {
  let count = 0
  for (const raw of file.text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('--') || line === 'return {' || line === '}') continue
    count++
    yield line
  }
  if (!count) throw new Error('Empty item table: ' + file.path)
}

function quoted(value: string) {
  return Array.from(value.matchAll(/"([^"]*)"/g), m => m[1])
}

// Generated PoB tables only. Preserve original ranges, ordered weights and raw IDs.
const pattern = /^\["([^"]+)"\] = \{ (?:type = "([^"]+)", )?affix = "([^"]*)", (.*?), statOrder = \{.*?\}, level = (\d+), group = "([^"]+)", weightKey = \{(.*?)\}, weightVal = \{([^}]*)\}, (?:tags = \{[^}]*\}, )?modTags = \{(.*?)\}, .*?tradeHashes = \{(.*)\} \},$/

export function* itemKnowledge(input: KnowledgeInputs, unchanged?: ReadonlyMap<string,Entity>): Generator<Entity> {
  const version = input.manifest.commit
  const filters = new Map<string, Set<string>>()
  for (const group of JSON.parse(input.filtersZh.text).result as Group[]) {
    for (const { id, text } of group.entries) {
      if (!text || !id.startsWith('explicit.stat_')) continue
      if (!filters.has(id)) filters.set(id, new Set())
      filters.get(id)!.add(text)
    }
  }
  for (const { path, digest, text } of input.modifier) {
    const table = path.split('/').pop()!.replace('.lua', '')
    for (const line of lines({ path, digest, text })) {
      if(unchanged){
        const key=/^\["([^"]+)"\]/.exec(line)?.[1]
        const previous=key&&unchanged.get(table+':'+key)
        if(previous&&previous.evidence.digest===digest&&previous.ref.version===version){yield previous;continue}
      }
      const match = pattern.exec(line)
      if (!match) throw new Error('Unrecognized modifier in ' + path + ' ' + line.slice(0, 60))
      const [, id, type, affix, sourceStats, level, group, keys, values, tags, trade] = match
      const stats = quoted(sourceStats)
      const labels = quoted(keys)
      const weights = values.split(',').map(v => v.trim()).filter(Boolean).map(Number)
      if (!stats.length || labels.length !== weights.length || weights.some(n => !Number.isFinite(n))) {
        throw new Error('Invalid modifier fields: ' + id)
      }
      const tradeIds = Array.from(trade.matchAll(/\[(\d+)\] =/g), m => 'explicit.stat_' + m[1])
      // Translation is a search template. Never infer roll bounds or tier from it.
      const translated = tradeIds.flatMap(key => {
        const candidates = filters.get(key)
        return candidates?.size === 1 ? [...candidates] : []
      })
      const zhCN = translated.length && translated.length === tradeIds.length ? translated.join(' / ') : undefined
      const ref = { kind: 'modifier', source: 'pob', version, id: table + ':' + id } as const
      yield {
        ref, name: stats.join(' / '), zhCN, aliases: [id, affix, group, ...tradeIds, ...translated],
        stats, tags: quoted(tags), modifier: {
          table, type: type || (table === 'ModVeiled' ? 'Desecrated' : 'Exclusive'), affix, level: Number(level), group, tradeIds,
          weights: labels.map((key, i) => [key, weights[i]]),
        },
        evidence: { source: 'catalog', subject: ref, path, digest, warnings: zhCN ? [] : ['missing-zhCN'] },
      }
    }
  }

  const groups = JSON.parse(input.currencyEn.text).result as Group[]
  const localized = JSON.parse(input.currencyZh.text).result as Group[]
  const matches = new Map<string, { category: string; tradeId: string; zhCN?: string }[]>()
  for (const group of groups) {
    const zh = localized.find(g => g.id === group.id)
    for (const { id, text } of group.entries) {
      if (!text || id === 'sep') continue
      const entry = { category: zh?.label || group.label, tradeId: id, zhCN: zh?.entries.find(e => e.id === id)?.text }
      if (!matches.has(text)) matches.set(text, [])
      matches.get(text)!.push(entry)
    }
  }
  const { path, digest } = input.currency
  for (const line of lines(input.currency)) {
    const match = /^\["([^"]+)"\] = "([^"]+)",$/.exec(line)
    if (!match) throw new Error('Unrecognized currency in ' + path)
    const [, id, name] = match
    const candidates = matches.get(name)
    const mapped = candidates?.length === 1 ? candidates[0] : undefined
    const category = mapped?.category || 'PoB 通货目录'
    const ref = { kind: 'currency', source: 'pob', version, id } as const
    yield {
      ref, name, zhCN: mapped?.zhCN, aliases: mapped ? [mapped.tradeId, category] : [],
      stats: [], tags: [category], currency: { category, tradeId: mapped?.tradeId },
      evidence: { source: 'catalog', subject: ref, path, digest, warnings: mapped?.zhCN ? [] : ['missing-zhCN'] },
    }
  }
}

