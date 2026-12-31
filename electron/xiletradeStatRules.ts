import type { XiletradeFilterEntry, XiletradeItemContext } from './xiletradeDataCatalog.js'

/** PoE2 StatRulesTwo.json, evaluated in file order on the current ID. */
export interface XiletradeStatRule {
  match?: {
    minLength?: number
    ids?: string[]
    suffix?: string[]
    contains?: string[]
    notContains?: string[]
    stat?: string[]
  }
  when?: string[]
  id?: string
  suffixId?: string
  skip?: boolean
  mode?: 'first' | 'all'
  rules?: XiletradeStatRule[]
}

function matchesId(match: XiletradeStatRule['match'], id: string): boolean {
  if (!match) return true
  if (match.minLength && id.length < match.minLength) return false
  if (match.ids && !match.ids.includes(id)) return false
  if (match.suffix && !match.suffix.some((suffix) => id.endsWith(suffix))) return false
  if (match.contains && !match.contains.some((part) => id.includes(part))) return false
  if (match.notContains?.some((part) => id.includes(part))) return false
  return !match.stat || match.stat.includes(id.split('.')[1])
}

function matchesItem(condition: string, context: XiletradeItemContext, entryType: string): boolean {
  const negated = condition.startsWith('!')
  const [key, value] = (negated ? condition.slice(1) : condition).split(':', 2)
  const { flags, tradeCategory } = context
  let result: boolean
  switch (key) {
    case 'unique': result = value ? context.canonicalName === value : flags.unique; break
    case 'typeEn': result = context.canonicalBaseType === value; break
    case 'entryType': result = entryType === value; break
    case 'armour': result = flags.armourPiece; break
    case 'cluster': result = tradeCategory === 'jewel.cluster'; break
    case 'tincture': result = tradeCategory === 'tincture'; break
    case 'chronicle': result = context.canonicalBaseType === 'Chronicle of Atzoatl'; break
    case 'sanctumRelic': result = tradeCategory === 'sanctum.relic'; break
    default: result = flags[key as keyof typeof flags] === true
  }
  return negated ? !result : result
}

export function resolveXiletradeStatId(
  root: XiletradeStatRule | undefined, entry: XiletradeFilterEntry, context: XiletradeItemContext,
): string | undefined {
  let id = entry.id
  const apply = (rule: XiletradeStatRule): boolean => {
    if (!matchesId(rule.match, id) || rule.when?.some((condition) => !matchesItem(condition, context, entry.type))) return false
    if (rule.id) id = rule.id
    if (rule.suffixId) id = id.slice(0, id.indexOf('.') + 1) + rule.suffixId
    if (rule.skip) id = ''
    for (const child of rule.rules || []) {
      const applied = apply(child)
      if (!id || (applied && rule.mode === 'first')) break
    }
    return true
  }
  if (root) apply(root)
  return id || undefined
}
