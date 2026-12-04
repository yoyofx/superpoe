export interface MarketPobStatForm {
  text: string
  limits: Array<[number | '#' | '!', number | '#']>
  rules: Array<{ k: string; v: number }>
}

export interface MarketPobDataRequest {
  statHashes: string[]
  optionIds: string[]
  socketedItemRaw?: string
}

export interface MarketPobData {
  forms: Record<string, MarketPobStatForm[]>
  options: Record<string, string>
  runeLines?: string[]
}

export function listingStatHash(id: string): string | undefined {
  return id.match(/(?:^|\.)stat_(\d+)(?:\||$)/)?.[1]
}

const numberPattern = /[+-]?\d+(?:\.\d+)?/g

function marketRollText(text: string): string {
  return text.replace(/(\d)\s*[(\uFF08]\s*[+-]?\d+(?:\.\d+)?(?:\s*[-\u2013\u2014]\s*[+-]?\d+(?:\.\d+)?)?\s*[)\uFF09]/gu, '$1')
}

function rollNumbers(text: string): number[] {
  return [...text.replace(/(?<=\d)\s*[-\u2013\u2014]\s*(?=\d)/gu, ' ').matchAll(numberPattern)]
    .map(([value]) => Number(value))
}

export function marketRollValues(text: string): number[] {
  const rolled = marketRollText(text)
  // Any remaining numeric parenthesized range is missing its displayed roll.
  if (/[(\uFF08]\s*[+-]?\d+(?:\.\d+)?\s*[-\u2013\u2014]\s*[+-]?\d+(?:\.\d+)?\s*[)\uFF09]/u.test(rolled)) return []
  return rollNumbers(rolled)
}

function inverseScale(value: number, rule: string): number | undefined {
  if (rule === 'negate') return -value
  if (rule === 'negate_and_double') return -value / 2
  if (rule === 'invert_chance') return 100 - value
  if (rule === 'deciseconds_to_seconds') return value * 10
  const divider = /^divide_by_(two|three|four|five|six|ten|twelve|fifteen|twenty|fifty|one_hundred|one_thousand|ten_thousand)(?:_\d+dp(?:_if_required)?)?$/.exec(rule)
  const divisors: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, twelve: 12, fifteen: 15, twenty: 20, fifty: 50, one_hundred: 100, one_thousand: 1000, ten_thousand: 10000 }
  if (divider) return value * divisors[divider[1]]
  if (/^per_minute_to_per_second(?:_\d+dp(?:_if_required)?)?$/.test(rule)) return value * 60
  if (/^milliseconds_to_seconds(?:_\d+dp(?:_if_required)?)?$/.test(rule)) return value * 1000
  return undefined
}

function fitStatForm(
  form: MarketPobStatForm,
  description: string,
  contributions: Array<Array<{ min: number; max: number }>>,
): { text: string; negated: boolean } | undefined {
  const values = marketRollValues(description)
  if (/[?\uFFFD]/u.test(description) && values.length === 0 && !contributions.length) return undefined
  const token = /\{(\d*)(?::([+-]?)d)?\}/g
  const parts = [...form.text.matchAll(token)]
  const literalDigits = rollNumbers(form.text.replace(token, '')).length
  if (parts.length && values.length !== parts.length + literalDigits) return undefined
  if (!parts.length && values.length !== literalDigits) return undefined
  if (!parts.length && values.some((value, i) => value !== rollNumbers(form.text)[i])) return undefined

  const statValues: Array<number | undefined> = []
  let consumed = 0
  let end = 0
  let valid = true
  const text = form.text.replace(token, (match, index: string, sign: string | undefined, offset: number) => {
    const literal = rollNumbers(form.text.slice(end, offset))
    if (literal.some((value, i) => value !== values[consumed + i])) valid = false
    consumed += literal.length
    end = offset + match.length
    const value = values[consumed++]
    const slot = Number(index || '0')
    if (statValues[slot] != null && statValues[slot] !== value) valid = false
    statValues[slot] = value
    const literalSign = form.text[offset - 1]
    if (literalSign === '-' || literalSign === '+') return String(Math.abs(value))
    return (sign === '+' && value >= 0 ? '+' : '') + String(value)
  })
  if (!valid || /[{}]/.test(text) || rollNumbers(form.text.slice(end)).some((value, i) => value !== values[consumed + i])) return undefined

  const comparable = contributions.length && contributions.every((ranges) => ranges.length === form.limits.length)
  for (const [index, limit] of form.limits.entries()) {
    let value = statValues[index]
    for (const rule of [...form.rules].reverse()) {
      if (rule.v === index + 1 && value != null) {
        value = inverseScale(value, rule.k)
        if (value == null) return undefined
      }
    }
    const [lower, upper] = limit
    if (value != null) {
      if (lower === '!' ? value === upper : (typeof lower === 'number' && value < lower) || (typeof upper === 'number' && value > upper)) return undefined
    }
    if (comparable) {
      const min = contributions.reduce((sum, ranges) => sum + ranges[index].min, 0)
      const max = contributions.reduce((sum, ranges) => sum + ranges[index].max, 0)
      if (value != null && (value < min - 1e-8 || value > max + 1e-8)) return undefined
      if (value == null && (lower === '!' ? min === max && min === upper : (typeof lower === 'number' && max < lower) || (typeof upper === 'number' && min > upper))) return undefined
    }
  }
  return { text: text.replace(/%%/g, '%').replace(/\\n/g, '\n'), negated: form.rules.some((rule) => rule.k === 'negate' && rule.v === 1) }
}

export function resolveMarketPobStat(
  data: MarketPobData,
  id: string,
  description: string,
  contributions: Array<Array<{ min: number; max: number }>>,
  englishDescription: string,
): { text: string; negated: boolean } | undefined {
  if (id.includes('|')) {
    const option = data.options[id]
    if (!option) return undefined
    const text = fillMarketStatOption(option, description)
    return text ? { text, negated: false } : undefined
  }
  const hash = listingStatHash(id)
  const forms = hash ? data.forms[hash] || [] : []
  const candidates = new Map<string, { text: string; negated: boolean }>()
  for (const form of forms) {
    const candidate = fitStatForm(form, description, contributions)
    if (candidate) candidates.set(candidate.text, candidate)
  }
  const shown = marketRollText(englishDescription).replace(/\s+/g, ' ').toLowerCase()
  if (shown) {
    const matching = [...candidates.values()].find(({ text }) => text.replace(/\s+/g, ' ').toLowerCase() === shown)
    if (matching) return matching
  }
  if (candidates.size === 1) return candidates.values().next().value
  // The translated descriptions can distinguish opposite forms without a tier range.
  const direction = /\b(reduced|less)\b|\u964d\u4f4e|\u51cf\u5c11/u.test(description)
    ? 'negative'
    : /\b(increased|more)\b|\u63d0\u9ad8|\u589e\u52a0/u.test(description) ? 'positive' : undefined
  if (direction) {
    const matching = [...candidates.values()].filter(({ text }) => direction === 'negative'
      ? /\b(reduced|less)\b/i.test(text) : /\b(increased|more)\b/i.test(text))
    if (matching.length === 1) return matching[0]
  }
  return undefined
}

export function fillMarketStatOption(template: string, description: string): string | undefined {
  const placeholders = template.match(/#/g)?.length ?? 0
  if (!placeholders) return template
  const values = marketRollValues(description)
  if (rollNumbers(template.replace(/#/g, '')).length || values.length !== placeholders) return undefined
  let index = 0
  return template.replace(/#/g, (_match, offset: number) => /[+-]/.test(template[offset - 1] || '')
    ? String(Math.abs(values[index++])) : String(values[index++]))
}
