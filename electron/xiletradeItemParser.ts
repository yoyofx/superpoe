import { CLIPBOARD_RUNE_TAG, UNKNOWN_RUNE_SOCKET } from '../src/engine/clipboardRunes.js'
import type {
  CanonicalItemView, ItemParseEvidence, LibraryModifierGroup, LibraryModifierTag, LibraryTextLocale,
  ParsedItemModifierEvidence,
} from '../src/types/market.js'

export const XILETRADE_UPSTREAM_COMMIT = '7f3041dcc4631f704f7387263054bc3f8edb2dc6'

export interface CanonicalStatMatch {
  canonicalText: string
  sourceLocale?: LibraryTextLocale
  queryStatId?: string
  candidateStatIds?: string[]
  matchAnyCandidate?: boolean
  tradeValue?: number | null
}

export function modifierTextLocale(text: string, preferred: LibraryTextLocale = 'en'): LibraryTextLocale {
  if (/[\uac00-\ud7af]/u.test(text)) return 'ko-KR'
  if (/[\u3400-\u9fff]/u.test(text)) return preferred === 'zh-TW' ? preferred : 'zh-CN'
  return 'en'
}

export interface XiletradeItemParserLanguage {
  locale: LibraryTextLocale
  toEnglish(value: string): string | undefined
  statToEnglish(value: string): string | undefined
}

export interface XiletradeItemParserOptions {
  strict?: boolean
  language: XiletradeItemParserLanguage
  /** Resolves localized base types from the vendored Xiletrade base catalog. */
  resolveBaseType?: (value: string) => string | undefined
  /** Resolves a base embedded in a magic display name, matching Xiletrade's magic-item path. */
  resolveBaseTypeFromName?: (value: string) => string | undefined
  canonicalizeStat?: (value: string, group: LibraryModifierGroup, context?: CanonicalStatContext, nextLine?: string) => CanonicalStatMatch | undefined
  parsingRules?: XiletradeParsingRule[]
  upstreamCommit?: string
  now?: () => string
}

export interface CanonicalStatContext {
  itemClass?: string
  rarity?: string
  name?: string
  baseType?: string
  tradeCategory?: string
}

export interface XiletradeParsingRule {
  replace: 'equals' | 'contains'
  old: string
  new: string
  disabled?: boolean
}

export interface XiletradeItemParseResult {
  raw: string
  unresolved: string[]
  evidence: ItemParseEvidence
  localized: { name: string; baseType: string }
  /** Direct trade snapshot; ordinary price checks do not need PoB Lua. */
  view: CanonicalItemView
}

interface ParsedModifier {
  canonicalText: string
  evidence: ParsedItemModifierEvidence
  implicit: boolean
}

export function parsedTradeValue(evidence: ParsedItemModifierEvidence): { tradeValue?: number } {
  const tradeValue = evidence.tradeValue === undefined ? evidence.currentValues[0] : evidence.tradeValue
  return tradeValue == null ? {} : { tradeValue }
}

/** Merge parser evidence into the Lua-normalized display projection. */
export function applyXiletradeParseEvidence(view: CanonicalItemView, evidence: ItemParseEvidence | undefined): CanonicalItemView {
  if (!evidence) return view
  if (evidence.itemClass) view.itemClass = evidence.itemClass
  const claimed = new Set<number>()
  for (const parsed of evidence.modifiers) {
    if (!parsed.canonicalText || parsed.status === 'unresolved') continue
    const canonicalLines = parsed.canonicalText.split('\n').map((line) => line.trim()).filter(Boolean)
    const modifierIndex = view.modifiers.findIndex((modifier, index) => (
      !claimed.has(index) && (modifier.text === parsed.canonicalText || canonicalLines.includes(modifier.text))
    ))
    if (modifierIndex < 0) continue
    claimed.add(modifierIndex)
    const modifier = view.modifiers[modifierIndex]
    const statIds = parsed.queryStatId ? [parsed.queryStatId] : parsed.candidateStatIds
    view.modifiers[modifierIndex] = {
      ...modifier,
      group: parsed.group,
      sourceTags: parsed.sourceTags,
      ...(parsed.affixKind ? { affixKind: parsed.affixKind } : {}),
      localized: { ...modifier.localized, [parsed.original.locale]: parsed.original.displayText },
      tradeStatIds: [...new Set(statIds)],
      ...parsedTradeValue(parsed),
    }
  }
  return view
}

const ITEM_CLASS_LINE = /^(?:Item\s*Class|物品\s*类\s*别|物品\s*類\s*別|物品\s*種\s*類|아이템\s*종류)\s*[：:]/imu
const RARITY_LINE = /^(?:Rarity|稀\s*有\s*度|희\s*귀\s*도)\s*[：:]/imu
const ITEM_LEVEL_LINE = /^(?:Item\s*Level|物品\s*等\s*级|物品\s*等\s*級|아이템\s*레벨)\s*[：:]/imu
const FIELD_LINE = /^(?:物品类别|物品類別|物品種類|아이템 종류|稀有度|稀\s*有\s*度|Rarity|品质|品質|Quality|物理伤害|物理傷害|Physical Damage|元素伤害|元素傷害|Elemental Damage|暴击率|暴擊率|Critical Hit Chance|每秒攻击次数|每秒攻擊次數|Attacks per Second|需求|Requirements?|插槽|Sockets?|物品等级|物品等級|Item Level|仅限|僅限|Limited to|范围|範圍|Radius|품질|소켓|요구|아이템 레벨|물리 피해|원소 피해|치명타 확률|초당 공격 횟수)\s*[：:]/iu
const HEADER_FIELD_LINE = /^[^：:\n]{1,80}[：:]/u
const FOOTER_LINE = /^(?:Corrupted|Twice Corrupted|Sanctified|Sanctified Item|已腐化|已污染|被腐化|双重腐化|雙重腐化|圣化|聖化|圣化物品|Split|分裂|分裂之物|引路石掉落|Waystone Drop|타락|이중 타락|분열|웨이스톤 드롭)$/iu
const PROPERTY_LINE = /^(?:Requirements?|Sockets?|Quality|Physical Damage|Elemental Damage|Critical Hit Chance|Attacks per Second|Weapon Range|Armour|Evasion|Energy Shield|Ward|Spirit|Charm Slots|Requires)\s*:/i

const CLIPBOARD_DIVIDER = /^[ \t]*-{8,}[ \t]*$/m
const BASE_QUALIFIER = /(?:Superior|Exceptional|精良的|卓越|상급|특출난)/giu

export function looksLikeGameClipboardItem(value: string): boolean {
  const normalized = value.replace(/\r\n?/g, '\n').trimStart()
  if (!RARITY_LINE.test(normalized)) return false
  // Explicit PoB metadata carries socket identities that must survive a paste.
  if (/^(?:Implicits|Rune)[ \t]*:/im.test(normalized)) return false
  const hasItemClass = ITEM_CLASS_LINE.test(normalized)
  const startsWithRarity = RARITY_LINE.test(normalized.trimStart().split('\n', 1)[0] || '')
  return hasItemClass || (startsWithRarity && CLIPBOARD_DIVIDER.test(normalized))
}

function unique<T>(values: T[]): T[] { return [...new Set(values)] }

function escapeRegex(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

function stripBaseQualifiers(value: string): string {
  return value.replace(BASE_QUALIFIER, '').replace(/\s+/g, ' ').trim()
}

function isInteractionHintLine(line: string): boolean {
  return /^(?:使用|放置到|右键点击|按住|Use|Place|Right[- ]click|Hold)\b/iu.test(line)
}

function isFlavorStart(lines: string[], index: number): boolean {
  if (index >= lines.length || FOOTER_LINE.test(lines[index]) || /^\{.*\}$/u.test(lines[index]) || isInteractionHintLine(lines[index])) return false
  if (!/[，。！？；、——…]$/u.test(lines[index])) return false
  const next = lines[index + 1]
  return !!next && /[，。！？；、——…]$/u.test(next) && !FOOTER_LINE.test(next)
}

/** Split newer CN clipboard output that omits the visual separator rows. */
function splitCompactClipboardSections(lines: string[]): string[][] {
  const itemLevelIndex = lines.findIndex((line) => ITEM_LEVEL_LINE.test(line))
  if (itemLevelIndex < 0) return [lines]
  const sections: string[][] = []
  const header = lines.slice(0, itemLevelIndex)
  if (header.length) sections.push(header)
  let cursor = itemLevelIndex
  const isBoundary = (index: number) => /^\{.*\}$/u.test(lines[index])
    || FOOTER_LINE.test(lines[index]) || isInteractionHintLine(lines[index]) || isFlavorStart(lines, index)
  while (cursor < lines.length) {
    const start = cursor
    if (/^\{.*\}$/u.test(lines[cursor])) {
      cursor += 1
      while (cursor < lines.length && !isBoundary(cursor)) cursor += 1
    } else if (FOOTER_LINE.test(lines[cursor])) {
      while (cursor < lines.length && FOOTER_LINE.test(lines[cursor])) cursor += 1
    } else if (isInteractionHintLine(lines[cursor])) {
      cursor += 1
      while (cursor < lines.length && !isBoundary(cursor)) cursor += 1
    } else if (isFlavorStart(lines, cursor)) {
      cursor += 1
      while (cursor < lines.length && /[，。！？；、——…]$/u.test(lines[cursor])) cursor += 1
    } else {
      while (cursor < lines.length && !isBoundary(cursor)) cursor += 1
    }
    if (cursor > start) sections.push(lines.slice(start, cursor))
  }
  return sections
}

export function applyXiletradeParsingRules(value: string, rules: XiletradeParsingRule[] = []): string {
  const result = value
  for (const rule of rules) {
    if (rule.disabled || !rule.old || !rule.new || (rule.replace !== 'equals' && rule.replace !== 'contains')) continue
    let captures = 0
    const pattern = escapeRegex(rule.old).replace(/#/g, () => { captures += 1; return '([-+]?\\d+(?:\\.\\d+)?)' })
    const regex = new RegExp(rule.replace === 'equals' ? `^${pattern}$` : pattern, 'iu')
    const match = result.match(regex)
    if (!match) continue
    let captureIndex = 1
    const replacement = rule.new.replace(/#/g, () => match[captureIndex++] || '#')
    return rule.replace === 'equals' ? replacement : result.replace(regex, replacement)
  }
  return result
}

// ItemModifier.ParseTierValues removes only the parenthesized spans. Spaces
// outside them still participate in the exact and edit-distance lookups.
export function parseTierAnnotations(value: string) {
  const ranges: Array<{ min: number; max: number }> = []
  let count = 0
  const stripped = value.replace(/\(([^)]*)\)/g, (span, content: string) => {
    if (count++ >= 10) return span
    const match = /^\s*([+]?\d+(?:\.\d+)?)(?:\s*-\s*([-+]?\d+(?:\.\d+)?))?\s*$/.exec(content)
    if (match) ranges.push({ min: Number(match[1]), max: Number(match[2] ?? match[1]) })
    return ''
  })
  const separator = stripped.indexOf('—')
  return { text: separator < 0 ? stripped : stripped.slice(0, separator).trim(), ranges }
}

export function tierRanges(value: string) {
  return parseTierAnnotations(value).ranges
}

function sourceTags(marker: string, rune: boolean): LibraryModifierTag[] {
  const tags: LibraryModifierTag[] = []
  if (/(?:基底属性|基底屬性|Base Properties|기본 속성)/iu.test(marker)) tags.push('implicit')
  if (/(?:腐化强化|腐化強化|强化|強化|강화|Enhance)/iu.test(marker)) tags.push('enchant')
  if (/(?:破碎的|碎裂的|Fractured|분열된)/iu.test(marker)) tags.push('fractured')
  if (/(?:打造的|製作的|Crafted|제작된)/iu.test(marker)) tags.push('crafted')
  if (/(?:亵渎的|褻瀆的|Desecrated|모독된)/iu.test(marker)) tags.push('desecrated')
  if (rune) tags.push('rune')
  return unique(tags)
}

function groupFor(tags: LibraryModifierTag[]): LibraryModifierGroup {
  if (tags.includes('rune')) return 'rune'
  if (tags.includes('enchant')) return 'enchant'
  if (tags.includes('implicit')) return 'implicit'
  return 'explicit'
}

function localizedRadius(value: string): string {
  const normalized: Record<string, string> = {
    '变量': 'Variable', '變數': 'Variable', '极小': 'Very Small', '極小': 'Very Small',
    '小': 'Small', '小型': 'Small', '中小': 'Medium-Small', '中小型': 'Medium-Small',
    '中': 'Medium', '中型': 'Medium', '大': 'Large', '大型': 'Large',
    '极大': 'Very Large', '極大': 'Very Large', '巨大': 'Massive',
  }
  return normalized[value] || value
}

/**
 * Parses advanced PoE2 clipboard text using Xiletrade's section-first model:
 * headers establish item context, descriptor rows establish affix source, and
 * stat matching happens only after tier ranges and presentation suffixes are separated.
 */
export function parseXiletradeItemText(value: string, options: XiletradeItemParserOptions): XiletradeItemParseResult {
  const normalized = value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\[([^\]|]*\|)?([^\]]+)\]/g, '$2')
    .trim()
  const separatedSections = normalized.split(CLIPBOARD_DIVIDER)
    .map((section) => section.split('\n').map((line) => line.trim()).filter(Boolean))
    .filter((section) => section.length)
  const sections = separatedSections.length > 1
    ? separatedSections
    : splitCompactClipboardSections(separatedSections[0] || [])
  if (sections.length < 2) throw new Error('Clipboard does not contain a supported Path of Exile 2 item')

  const allLines = sections.flat()
  const itemClass = allLines.find((line) => ITEM_CLASS_LINE.test(line))
    ?.split(/[：:]/u).slice(1).join(':').trim() || ''
  const raritySectionIndex = sections.findIndex((section) => section.some((line) => RARITY_LINE.test(line)))
  const headerSection = sections[raritySectionIndex >= 0 ? raritySectionIndex : 0]
  const rarityIndex = headerSection.findIndex((line) => RARITY_LINE.test(line))
  const rarityLine = rarityIndex >= 0 ? headerSection[rarityIndex] : allLines.find((line) => RARITY_LINE.test(line)) || ''
  const rarityValue = rarityLine.split(/[：:]/u).slice(1).join(':')
  const rarity = /unique|傳奇|传奇|유니크|고유/i.test(rarityValue) ? 'UNIQUE'
    : /rare|稀有|희귀/i.test(rarityValue) ? 'RARE'
      : /magic|魔法|마법/i.test(rarityValue) ? 'MAGIC' : 'NORMAL'
  const nameNoise = /^(?:You cannot use|你无法使用|您无法使用|你無法使用|사용할 수 없는|이 아이템을 사용할 수 없습니다)/iu
  const expectedNameCount = rarity === 'RARE' || rarity === 'UNIQUE' ? 2 : 1
  const collectHeaderNames = (lines: string[]): string[] => {
    const names: string[] = []
    for (const line of lines) {
      if (nameNoise.test(line)) continue
      if (HEADER_FIELD_LINE.test(line) || /^\{.*\}$/u.test(line) || FOOTER_LINE.test(line) || isInteractionHintLine(line)) break
      names.push(line)
      if (names.length >= expectedNameCount) break
    }
    return names
  }
  let names = rarityIndex >= 0 ? collectHeaderNames(headerSection.slice(rarityIndex + 1)) : []
  if (names.length === 0) {
    const nextSection = sections[(raritySectionIndex >= 0 ? raritySectionIndex : 0) + 1]
    if (nextSection) names = collectHeaderNames(nextSection)
  }
  const localizedName = names[0] || ''
  const baseCandidate = rarity === 'RARE' || rarity === 'UNIQUE' ? names[1] || names[0] || '' : names[0] || ''
  const localizedBaseType = rarity === 'NORMAL' ? stripBaseQualifiers(baseCandidate) || baseCandidate : baseCandidate
  const exactBaseType = (candidate: string) => options.resolveBaseType?.(candidate) || options.language.toEnglish(candidate)
  const asciiBaseType = (candidate: string) => /^[\x20-\x7e]+$/.test(candidate) ? candidate : ''
  // Mirrors Xiletrade ItemData.GetTypes: only magic items use the longest
  // known base contained in the display name. Rare/unique bases stay exact.
  const baseType = (rarity === 'MAGIC'
    ? options.resolveBaseTypeFromName?.(localizedBaseType)
      || exactBaseType(localizedBaseType)
      || asciiBaseType(localizedBaseType)
    : exactBaseType(localizedBaseType) || asciiBaseType(localizedBaseType))
    || localizedBaseType
  const name = options.language.toEnglish(localizedName) || (/^[\x20-\x7e]+$/.test(localizedName) ? localizedName : '')
  if (!baseType) throw new Error('Clipboard header does not contain an item base type')
  const itemContext: CanonicalStatContext = { itemClass, rarity, name, baseType }

  const metadata: string[] = []
  const itemLevel = allLines.find((line) => ITEM_LEVEL_LINE.test(line))?.match(/\d+/)?.[0]
  for (const line of allLines) {
    const cleaned = line.replace(/\s*\((?:augmented|强化|強化)\)\s*$/iu, '').trim()
    const limited = cleaned.match(/^(?:Limited to|仅限|僅限)\s*[：:]\s*(\d+)(?:\s+Historic)?$/iu)
    if (limited) metadata.push(`Limited to: ${limited[1]}${/\s+Historic$/iu.test(cleaned) ? ' Historic' : ''}`)
    const radius = cleaned.match(/^(?:Radius|范围|範圍)\s*[：:]\s*(.+)$/iu)
    if (radius) metadata.push(`Radius: ${localizedRadius(radius[1])}`)
  }
  const quality = allLines.find((line) => /^(?:Quality|品质|品質|품질)\s*[：:]/iu.test(line))?.match(/([+-]?\d+(?:\.\d+)?)\s*%/u)?.[1]
  if (quality) metadata.push(`Quality: ${quality}`)
  const displayProperties: Array<[string, RegExp]> = [
    ['Armour', /^(?:Armour|护甲|護甲|방어도)\s*[：:]/iu],
    ['Evasion', /^(?:Evasion|闪避值|閃避值|회피)\s*[：:]/iu],
    ['Energy Shield', /^(?:Energy Shield|能量护盾|能量護盾|에너지 보호막)\s*[：:]/iu],
    ['Ward', /^(?:Ward|Runic Ward|符文结界|符文結界|룬 보호막)\s*[：:]/iu],
    ['Spirit', /^(?:Spirit|精魂|정신력)\s*[：:]/iu],
    ['Charm Slots', /^(?:Charm Slots|护符栏位|護符欄位)\s*[：:]/iu],
  ]
  for (const [label, pattern] of displayProperties) {
    const property = allLines.find((line) => pattern.test(line))
    const amount = property?.split(/[：:]/u).slice(1).join(':').match(/[-+]?\d+(?:\.\d+)?/)?.[0]
    if (amount) metadata.push(`${label}: ${amount}`)
  }
  const sockets = allLines.flatMap((line) => {
    const field = /^(?:Sockets|插槽|소켓)\s*[：:]\s*(.*)$/iu.exec(line)
    return field?.[1].toUpperCase().match(/\b[SJ]\b/g) || []
  }).join(' ')
  if (sockets) metadata.push(`Sockets: ${sockets}`)
  const requirement = allLines.find((line) => /^(?:需求|Requirements?|요구)\s*[：:]/iu.test(line))
  const levelRequirement = requirement?.match(/(?:等级|等級|Level)\s*(\d+)/iu)?.[1]
  if (levelRequirement) metadata.push(`LevelReq: ${levelRequirement}`)

  const parsedModifiers: ParsedModifier[] = []
  const unresolved: string[] = []
  const unresolvedEvidence: ParsedItemModifierEvidence[] = []
  let footerMode = false
  let pendingMarker = ''
  const startSection = Math.max(1, sections.findIndex((section) => section.some((line) => ITEM_LEVEL_LINE.test(line))) + 1)

  const bondedPrefix = /^(?:Bonded|羁绊|羈絆|결속)\s*[:：]\s*/iu
  const addModifier = (originalLines: string[], marker: string, rune: boolean, match?: CanonicalStatMatch) => {
    const cleanedLines = originalLines.map((line) => line.replace(/\s*\((?:rune|符文)\)\s*$/iu, '').trim())
    const displayText = cleanedLines.join('\n')
    const annotations = parseTierAnnotations(displayText)
    const currentValues = [...annotations.text.matchAll(/[-+]?\d+(?:\.\d+)?/g)].map(([value]) => Number(value))
    const matchText = options.canonicalizeStat ? displayText : applyXiletradeParsingRules(displayText, options.parsingRules)
    const tags = sourceTags(marker, rune)
    const group = groupFor(tags)
    const resolved = match || options.canonicalizeStat?.(matchText, group, itemContext)
    const bonded = rune && bondedPrefix.test(matchText)
    const body = bonded ? matchText.replace(bondedPrefix, '') : matchText
    const bondedMatch = bonded && !resolved ? options.canonicalizeStat?.(body, group, itemContext) : undefined
    const fallback = cleanedLines.length === 1
      ? options.language.statToEnglish(body) || (/^[\x20-\x7e]+$/.test(body) ? body : undefined)
      : undefined
    const sourceLocale = resolved?.sourceLocale ?? bondedMatch?.sourceLocale ?? modifierTextLocale(displayText, options.language.locale)
    const englishRune = rune && sourceLocale === 'en' ? displayText : undefined
    const translated = englishRune || resolved?.canonicalText || bondedMatch?.canonicalText || fallback
    if (!translated && displayText) {
      unresolved.push(...originalLines)
      if (!rune) {
        unresolvedEvidence.push({
          displayOrder: parsedModifiers.length + unresolvedEvidence.length,
          group,
          sourceTags: tags.length ? tags : ['explicit'],
          original: { locale: sourceLocale, lines: originalLines, displayText },
          currentValues,
          tierRanges: annotations.ranges,
          candidateStatIds: [],
          status: 'unresolved',
        })
        return
      }
    }
    const effectText = resolved?.tradeValue === null && resolved.canonicalText.includes('#')
      ? displayText : translated || displayText
    const canonicalText = bonded && translated ? `Bonded: ${effectText.replace(bondedPrefix, '')}` : effectText
    if (!canonicalText || PROPERTY_LINE.test(canonicalText)) return
    const order = parsedModifiers.length
    const affixKind = /(?:前缀|前綴|Prefix|접두)/iu.test(marker) ? 'prefix'
      : /(?:后缀|後綴|Suffix|접미)/iu.test(marker) ? 'suffix' : undefined
    parsedModifiers.push({
      canonicalText,
      implicit: !rune && (tags.includes('implicit') || /^Grants Skill:/i.test(canonicalText)),
      evidence: {
        displayOrder: order,
        ...(affixKind ? { affixKind } : {}),
        group,
        sourceTags: tags.length ? tags : ['explicit'],
        original: { locale: sourceLocale, lines: originalLines, displayText },
        canonicalText,
        currentValues,
        tierRanges: annotations.ranges,
        ...(resolved?.tradeValue !== undefined ? { tradeValue: resolved.tradeValue } : {}),
        queryStatId: resolved?.queryStatId,
        candidateStatIds: resolved?.candidateStatIds || (resolved?.queryStatId ? [resolved.queryStatId] : []),
        status: resolved?.queryStatId ? 'resolved' : resolved?.candidateStatIds?.length ? 'ambiguous' : 'unresolved',
      },
    })
  }

  const processContent = (content: string[], marker: string) => {
    if (!content.length) return
    const isFlavor = content.some((line) => /^(?:[“"]|'.*')/u.test(line)) || content.every((line) => /[，。！？；、——…]$/u.test(line))
    const isHint = content.some((line) => /^(?:使用|放置到|右键点击|按住|Use|Place|Right[- ]click|Hold)\b/iu.test(line))
    if (isFlavor || isHint) return

    const candidateLines = content.filter((line) => !FIELD_LINE.test(line))
    if (!candidateLines.length) return
    const rune = candidateLines.every((line) => /\((?:rune|符文)\)\s*$/iu.test(line))
    const cleanLines = candidateLines.map((line) => line.replace(/\s*\((?:rune|符文)\)\s*$/iu, '').trim())
    const tags = sourceTags(marker, rune)
    const group = groupFor(tags)
    for (let index = 0; index < candidateLines.length; index += 1) {
      const line = candidateLines[index]
      const next = cleanLines[index + 1]
      const pair = next && options.canonicalizeStat?.(cleanLines[index] + '\n' + next, group, itemContext, next)
      if (pair) {
        addModifier(candidateLines.slice(index, index + 2), marker, rune, pair)
        index += 1
      } else {
        addModifier([line], marker, /\((?:rune|符文)\)\s*$/iu.test(line))
      }
    }
  }

  for (const section of sections.slice(startSection)) {
    if (footerMode) continue
    const hasDescriptors = section.some((line) => /^\{.*\}$/u.test(line))
    if (!hasDescriptors) {
      const footerAt = section.findIndex((line) => FOOTER_LINE.test(line))
      processContent(footerAt >= 0 ? section.slice(0, footerAt) : section, pendingMarker)
      pendingMarker = ''
      if (footerAt >= 0) footerMode = true
      continue
    }

    let marker = pendingMarker
    let content: string[] = []
    let processedContent = false
    const flush = () => {
      if (content.length) { processContent(content, marker); processedContent = true }
      content = []
    }
    for (const line of section) {
      if (FOOTER_LINE.test(line)) { flush(); footerMode = true; break }
      if (/^\{.*\}$/u.test(line)) {
        flush()
        marker = line
      } else {
        content.push(line)
      }
    }
    flush()
    pendingMarker = processedContent ? '' : marker
  }

  // Repeated identical lines are meaningful for socketed runes and must not
  // be collapsed. Their source order is the stable identity for persistence.
  const projected = parsedModifiers
  projected.forEach((modifier, index) => { modifier.evidence.displayOrder = index })
  const uniqueUnresolved = unique(unresolved)
  if (options.strict && uniqueUnresolved.length) throw new Error(`Unsupported item lines: ${uniqueUnresolved.join(' | ')}`)

  const implicitCount = projected.reduce((count, modifier) =>
    count + (modifier.implicit || modifier.evidence.group !== 'explicit' ? modifier.canonicalText.split('\n').length : 0), 0)
  const raw = [`Rarity: ${rarity}`]
  if ((rarity === 'RARE' || rarity === 'UNIQUE') && name && name !== baseType) raw.push(name)
  raw.push(baseType)
  if (itemLevel) raw.push(`Item Level: ${itemLevel}`)
  raw.push(...unique(metadata))
  if (projected.some((modifier) => modifier.evidence.group === 'rune')) {
    const augmentSockets = sockets.match(/\bS\b/g)?.length || 0
    raw.push(...Array.from({ length: augmentSockets }, () => `Rune: ${UNKNOWN_RUNE_SOCKET}`))
  }
  raw.push(`Implicits: ${implicitCount}`)
  raw.push(...projected.map((modifier) => {
    if (modifier.evidence.group === 'rune') {
      // The tooltip numbers include socketed augment effect. PoB scales {rune}
      // lines again, so store the observed numbers as fixed item enchants.
      const tags = `{tags:${CLIPBOARD_RUNE_TAG}}{enchant}{unscalable}`
      return modifier.canonicalText.split('\n').map((line) => tags + line).join('\n')
    }
    const tags = modifier.evidence.sourceTags.filter((tag) => tag !== 'implicit' && tag !== 'explicit' && tag !== 'unknown')
    return `${modifier.implicit ? '{implicit}' : ''}${tags.map((tag) => `{${tag}}`).join('')}${modifier.canonicalText}`
  }))
  if (allLines.some((line) => /^(?:Twice Corrupted|双重腐化|雙重腐化|이중 타락)$/iu.test(line))) raw.push('Twice Corrupted')
  else if (allLines.some((line) => /^(?:Corrupted|已腐化|已污染|被腐化|타락)$/iu.test(line))) raw.push('Corrupted')

  const itemLevelValue = itemLevel ? Number(itemLevel) : undefined
  const qualityValue = quality ? Number(quality) : undefined
  const corrupted = allLines.some((line) => /^(?:Twice Corrupted|雙重腐化|双重腐化|Corrupted|已腐化|已污染|被腐化|타락|이중 타락)$/iu.test(line))
  const propertyLabels = new Set(['Armour', 'Evasion', 'Energy Shield', 'Ward', 'Spirit', 'Charm Slots'])
  const properties = metadata.flatMap((line) => {
    const match = line.match(/^([^:]+):\s*(.+)$/u)
    return match && propertyLabels.has(match[1]) ? [{ key: match[1], values: [match[2]] }] : []
  })
  const requirements = metadata.flatMap((line) => {
    const match = line.match(/^LevelReq:\s*(.+)$/u)
    return match ? [{ key: 'Level', values: [match[1]] }] : []
  })
  const view: CanonicalItemView = {
    rarity,
    name,
    baseType,
    ...(itemLevelValue == null ? {} : { itemLevel: itemLevelValue }),
    ...(qualityValue == null ? {} : { quality: qualityValue }),
    ...(sockets ? { sockets } : {}),
    ...(corrupted ? { corrupted: true } : {}),
    identified: true,
    itemClass: itemClass || undefined,
    ...(properties.length ? { properties } : {}),
    ...(requirements.length ? { requirements } : {}),
    modifiers: projected.map((modifier) => ({
      id: `xiletrade-${modifier.evidence.displayOrder}`,
      displayOrder: modifier.evidence.displayOrder,
      group: modifier.evidence.group,
      sourceTags: modifier.evidence.sourceTags,
      ...(modifier.evidence.affixKind ? { affixKind: modifier.evidence.affixKind } : {}),
      text: modifier.canonicalText,
      localized: { [modifier.evidence.original.locale]: modifier.evidence.original.displayText },
      tradeStatIds: unique(modifier.evidence.queryStatId ? [modifier.evidence.queryStatId] : modifier.evidence.candidateStatIds),
      ...parsedTradeValue(modifier.evidence),
    })),
  }

  return {
    raw: raw.join('\n'), unresolved: uniqueUnresolved,
    localized: { name: localizedName, baseType: localizedBaseType },
    view,
    evidence: {
      parser: 'xiletrade-compatible', schemaVersion: 1, upstreamCommit: options.upstreamCommit || XILETRADE_UPSTREAM_COMMIT,
      parsedAt: options.now?.() || new Date().toISOString(), locale: options.language.locale,
      originalText: normalized,
      itemClass,
      modifiers: [
        ...projected.map((modifier) => modifier.evidence),
        ...unresolvedEvidence.map((modifier, index) => ({ ...modifier, displayOrder: projected.length + index })),
      ],
    },
  }
}
