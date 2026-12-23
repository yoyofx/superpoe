import { decodeCodeToXml, encodeXmlToCode } from './buildCode.js'

/**
 * The item lines observed in WeGame exports that need PoB compatibility
 * handling. Keep this list intentionally narrow and evidence based.
 */
export const POB_ITEM_COMPATIBILITY_RULES = [
  { id: 'legacy-fire-resistance', source: 'Fire Resistance is +X%', target: '+X% to Fire Resistance' },
  { id: 'legacy-cold-resistance', source: 'Cold Resistance is +X%', target: '+X% to Cold Resistance' },
  { id: 'legacy-lightning-resistance', source: 'Lightning Resistance is +X%', target: '+X% to Lightning Resistance' },
  { id: 'legacy-chaos-resistance', source: 'Chaos Resistance is +X%', target: '+X% to Chaos Resistance' },
  { id: 'legacy-maximum-runic-ward', source: '+X to maximum Runic Ward', target: '+X to maximum Ward' },
  { id: 'legacy-increased-runic-ward', source: 'X% increased Runic Ward', target: 'X% increased Ward' },
  { id: 'prefix-effect-parser-bridge', source: 'X% increased Effect of Prefixes', target: 'Lua LocalPrefixEffect bridge' },
  { id: 'suffix-effect-parser-bridge', source: 'X% increased Effect of Suffixes', target: 'Lua LocalSuffixEffect bridge' },
  { id: 'unbound-mana-flask-slot-binding', source: 'Unreferenced mana flask with empty Flask 2', target: 'Bind to Flask 2 in active ItemSet' },
] as const

export type PobItemCompatibilityRuleId = typeof POB_ITEM_COMPATIBILITY_RULES[number]['id']

export interface PobItemCompatibilityResult {
  raw: string
  changed: boolean
  matchedRules: PobItemCompatibilityRuleId[]
}

export interface PobBuildCompatibilityResult {
  xml: string
  changed: boolean
  matchedRules: PobItemCompatibilityRuleId[]
}

const markerPrefix = /^(?:(?:\{[^}\r\n]+\})+)/

function getXmlAttribute(attributes: string, name: string): string | undefined {
  const attribute = new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'i')
  return attributes.match(attribute)?.[2]
}

function upsertXmlAttribute(attributes: string, name: string, value: string): string {
  const escapedValue = value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  const attribute = new RegExp(`(\\b${name}\\s*=\\s*)(["'])(.*?)\\2`, 'i')
  if (attribute.test(attributes)) {
    return attributes.replace(attribute, (_match, prefix: string, quote: string) => `${prefix}${quote}${escapedValue}${quote}`)
  }
  return `${attributes} ${name}="${escapedValue}"`
}

function isManaFlaskItemRaw(raw: string): boolean {
  const headerLines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
  return headerLines.some((line) => /\b(?:Mana|Anemic) Flask\b/i.test(line))
}

/**
 * Some imported builds keep the mana flask Raw in <Items> but leave Flask 2
 * unbound. Only repair the unambiguous case: exactly one mana flask is
 * referenced by no slot, and the active ItemSet has an empty Flask 2 slot.
 * Items already used by another slot or weapon set are never duplicated.
 */
function bindUnboundManaFlask(xml: string): { xml: string; changed: boolean } {
  const itemsMatch = xml.match(/<Items\b[^>]*>[\s\S]*?<\/Items>/i)
  if (!itemsMatch || itemsMatch.index == null) return { xml, changed: false }

  const originalBlock = itemsMatch[0]
  const itemsTag = originalBlock.match(/^<Items\b[^>]*>/i)?.[0] || ''
  const itemSetIds = Array.from(originalBlock.matchAll(/<ItemSet\b([^>]*)>/gi))
    .map((match) => getXmlAttribute(match[1], 'id'))
    .filter((id): id is string => Boolean(id))
  const activeItemSetId = getXmlAttribute(itemsTag, 'activeItemSet') || itemSetIds[0]
  if (!activeItemSetId) return { xml, changed: false }

  const items = new Map<string, string>()
  for (const match of originalBlock.matchAll(/<Item\b([^>]*)>([\s\S]*?)<\/Item>/gi)) {
    const itemId = getXmlAttribute(match[1], 'id')
    if (itemId) items.set(itemId, match[2])
  }
  if (!items.size) return { xml, changed: false }

  const referencedItemIds = new Set<string>()
  for (const match of originalBlock.matchAll(/<Slot\b([^>]*)>/gi)) {
    const itemId = getXmlAttribute(match[1], 'itemId')
    if (itemId && itemId !== '0') referencedItemIds.add(itemId)
  }

  const candidates = [...items.entries()].filter(([itemId, raw]) => (
    !referencedItemIds.has(itemId) && isManaFlaskItemRaw(raw)
  ))
  if (candidates.length !== 1) return { xml, changed: false }
  const [manaFlaskId] = candidates[0]

  let changed = false
  const updatedBlock = originalBlock.replace(/<ItemSet\b([^>]*)>([\s\S]*?)<\/ItemSet>/gi, (full, attributes: string, body: string) => {
    if (getXmlAttribute(attributes, 'id') !== activeItemSetId) return full
    let bound = false
    const updatedBody = body.replace(/<Slot\b([^>]*)>/gi, (slotTag, slotAttributes: string) => {
      if (getXmlAttribute(slotAttributes, 'name')?.trim() !== 'Flask 2') return slotTag
      const currentItemId = getXmlAttribute(slotAttributes, 'itemId')
      if (currentItemId && currentItemId !== '0') return slotTag
      bound = true
      return `<Slot${upsertXmlAttribute(slotAttributes, 'itemId', manaFlaskId)}>`
    })
    if (!bound) return full
    changed = true
    return `<ItemSet${attributes}>${updatedBody}</ItemSet>`
  })
  if (!changed) return { xml, changed: false }

  return {
    xml: `${xml.slice(0, itemsMatch.index)}${updatedBlock}${xml.slice(itemsMatch.index + originalBlock.length)}`,
    changed: true,
  }
}

function normalizeItemLine(line: string): { line: string; rule?: PobItemCompatibilityRuleId } {
  const marker = line.match(markerPrefix)?.[0] || ''
  const body = line.slice(marker.length)
  let match = body.match(/^(Fire|Cold|Lightning|Chaos) Resistance is ([+\-]?\d+(?:\.\d+)?)%$/)
  if (match) {
    return {
      line: `${marker}${match[2]}% to ${match[1]} Resistance`,
      rule: `legacy-${match[1].toLowerCase()}-resistance` as PobItemCompatibilityRuleId,
    }
  }
  match = body.match(/^([+\-]?\d+(?:\.\d+)?) to maximum Runic Ward$/)
  if (match) return { line: `${marker}${match[1]} to maximum Ward`, rule: 'legacy-maximum-runic-ward' }
  match = body.match(/^(\d+(?:\.\d+)?)% increased Runic Ward$/)
  if (match) return { line: `${marker}${match[1]}% increased Ward`, rule: 'legacy-increased-runic-ward' }
  // This line is valid PoB2 item text. It is kept unchanged and handled by
  // the project-owned Lua parser bridge because the bundled parser has no
  // generic entry for the stat descriptor.
  if (/^\d+(?:\.\d+)?% increased Effect of Prefixes$/.test(body)) {
    return { line, rule: 'prefix-effect-parser-bridge' }
  }
  if (/^\d+(?:\.\d+)?% increased Effect of Suffixes$/.test(body)) {
    return { line, rule: 'suffix-effect-parser-bridge' }
  }
  return { line }
}

export function normalizePobItemRaw(raw: string): PobItemCompatibilityResult {
  const matched = new Set<PobItemCompatibilityRuleId>()
  // Keep the original line endings. Item Raw is part of the PoB payload and
  // a compatibility migration must not create unrelated XML/code churn.
  const normalized = raw.split(/(\r\n|\n|\r)/).map((part, index) => {
    if (index % 2 === 1) return part
    const result = normalizeItemLine(part)
    if (result.rule) matched.add(result.rule)
    return result.line
  }).join('')
  return { raw: normalized, changed: normalized !== raw, matchedRules: [...matched] }
}

/** Normalize known item text and incomplete equipment-slot bindings without rebuilding the XML. */
export function normalizePobBuildXml(xml: string): PobBuildCompatibilityResult {
  const matched = new Set<PobItemCompatibilityRuleId>()
  let changed = false
  const normalizedItemsXml = xml.replace(/(<Item\b[^>]*>)([\s\S]*?)(<\/Item>)/gi, (_full, open: string, body: string, close: string) => {
    const result = normalizePobItemRaw(body)
    for (const rule of result.matchedRules) matched.add(rule)
    if (result.raw !== body) changed = true
    return `${open}${result.raw}${close}`
  })
  const binding = bindUnboundManaFlask(normalizedItemsXml)
  if (binding.changed) {
    changed = true
    matched.add('unbound-mana-flask-slot-binding')
  }
  return { xml: binding.xml, changed, matchedRules: [...matched] }
}

export function normalizePobBuildCode(code: string): string {
  return normalizePobBuildCodeResult(code).code
}

export function normalizePobBuildCodeResult(code: string): PobBuildCompatibilityResult & { code: string } {
  const xml = decodeCodeToXml(code)
  const result = normalizePobBuildXml(xml)
  return { ...result, code: result.changed ? encodeXmlToCode(result.xml) : code.trim() }
}
