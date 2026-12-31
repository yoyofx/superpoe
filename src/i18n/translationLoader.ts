import type { TreeNode } from '@/types/tree'
import { getGrantedSkillInfo } from '@/i18n/grantedSkills'

export type Language = 'en' | 'zh-rCN' | 'zh-rTW' | 'ko-KR'

export const LANGUAGE_OPTIONS: Array<{ value: Language; label: string }> = [
  { value: 'en', label: 'English' },
  { value: 'zh-rCN', label: '简体中文' },
  { value: 'zh-rTW', label: '繁體中文' },
  { value: 'ko-KR', label: '한국어' },
]

const loadedLanguages = new Set<Language>()
const dictionaries = new Map<Language, Map<string, string>>()
const numericDictionaries = new Map<Language, Map<string, string>>()
const templateDictionaries = new Map<Language, TranslationTemplate[]>()
const templateIndexDictionaries = new Map<Language, TranslationTemplateIndex>()
const templateKeys = new Map<Language, Set<string>>()
const searchTextCaches = new Map<Language, WeakMap<TreeNode, string>>()
const translationResultCaches = new Map<Language, Map<string, string>>()
const MAX_TRANSLATION_CACHE_ENTRIES = 20_000

const TRANSLATION_MANIFEST = '/data/Translate/translation-files.json'

interface TranslationManifest {
  schemaVersion: number
  languages: Partial<Record<Language, string[]>>
}

interface TranslationTemplate {
  pattern: RegExp
  translated: string
  placeholderCount: number
  literalLength: number
  words: string[]
  order: number
}

interface TranslationTemplateIndex {
  byAnchorWord: Map<string, TranslationTemplate[]>
  fallback: TranslationTemplate[]
}

interface NumericPattern {
  key: string
  values: string[]
}

export interface LocalizedNodeDisplay {
  name: string
  stats: string[]
  grantedSkills: LocalizedGrantedSkill[]
  reminderText?: string[]
  flavourText?: string[]
  recipe?: string[]
}

export interface LocalizedGrantedSkill {
  sourceStat: string
  skillId: string
  name: string
  description: string
  tags?: string
  weaponRequirements?: string
  gemType?: string
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    const next = text[i + 1]

    if (quoted) {
      if (char === '"' && next === '"') {
        field += '"'
        i += 1
      } else if (char === '"') {
        quoted = false
      } else {
        field += char
      }
      continue
    }

    if (char === '"') {
      quoted = true
    } else if (char === ',') {
      row.push(field)
      field = ''
    } else if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (char !== '\r') {
      field += char
    }
  }

  if (field || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  return rows
}

function normalizeKey(value: string): string {
  return value.trim()
}

/**
 * Some PoB item/stat payloads contain HTML entities because they originated
 * from a web-facing item renderer. Decode them before dictionary lookup so
 * `Sorceress&apos;s` matches the catalog's `Sorceress's` entry.
 */
export function decodeDisplayEntities(value: string): string {
  const named: Record<string, string> = {
    amp: '&',
    apos: "'",
    gt: '>',
    hellip: '…',
    lt: '<',
    mdash: '—',
    nbsp: ' ',
    ndash: '–',
    quot: '"',
  }
  return value
    .replace(/&([a-z]+);/gi, (match, name: string) => named[name.toLowerCase()] ?? match)
    .replace(/&#(x[\da-f]+|\d+);/gi, (match, code: string) => {
      const value = code.toLowerCase().startsWith('x') ? Number.parseInt(code.slice(1), 16) : Number.parseInt(code, 10)
      return Number.isFinite(value) && value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : match
    })
}

export function normalizeDisplayTags(value: string): string {
  return decodeDisplayEntities(value)
    // PoB stat descriptions use markup such as [Attack|攻击] and
    // <colour>{...}. Keep the localized label and remove the internal key
    // and formatting wrapper before text reaches the user-facing UI.
    .replace(/\[([^|\]\r\n]+)\|([^\]\r\n]*)\]/g, (_match, key: string, label: string) => label || key)
    .replace(/\[([A-Za-z][A-Za-z0-9_]*)\]/g, '$1')
    .replace(/<[^>]+>\{([^}]*)\}/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+\n/g, '\n')
    .replace(/\n\s+/g, '\n')
    .replace(/\s+([，。；：！？、])/g, '$1')
    .replace(/([，。；：！？、])\s+/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function compileTemplate(source: string, translated: string): TranslationTemplate | null {
  if (source === translated) return null
  const signedInteger = /\{(\d+):\+d\}/g
  source = source.replace(signedInteger, '{$1}')
  translated = translated.replace(signedInteger, '{$1}')
  let pattern = '^'
  let placeholderCount = 0

  for (let i = 0; i < source.length; i += 1) {
    const rest = source.slice(i)
    const numbered = rest.match(/^\{(\d+)\}/)
    if (numbered) {
      pattern += '(.+?)'
      placeholderCount = Math.max(placeholderCount, Number(numbered[1]) + 1)
      i += numbered[0].length - 1
      continue
    }

    if (source[i] === '#') {
      pattern += '(.+?)'
      placeholderCount += 1
      continue
    }

    pattern += escapeRegExp(source[i])
  }

  if (placeholderCount === 0) return null
  const words = [...new Set((source.replace(/\{\d+\}|#/g, ' ').match(/[A-Za-z][A-Za-z0-9_]{2,}/g) || [])
    .map((word) => word.toLowerCase()))]
  return {
    pattern: new RegExp(`${pattern}$`, 'i'),
    translated,
    placeholderCount,
    literalLength: source.replace(/\{\d+\}|#/g, '').length,
    words,
    order: 0,
  }
}

function compileNumericPattern(value: string): NumericPattern | null {
  const numberPattern = /[+-]?\d+(?:\.\d+)?%?/g
  const values = value.match(numberPattern)
  if (!values?.length || values.length > 4 || value.length > 220) return null
  let index = 0
  return {
    key: value.replace(numberPattern, () => `{${index++}}`),
    values,
  }
}

function addNumericEntry(dictionary: Map<string, string>, source: string, translated: string): void {
  if (/\{\d+\}/.test(source)) {
    const normalizeTemplateNumbers = (value: string) => value.replace(/\{(\d+)\}%?/g, '{$1}')
    dictionary.set(normalizeTemplateNumbers(source), normalizeTemplateNumbers(translated))
    return
  }
  const sourcePattern = compileNumericPattern(source)
  const translatedPattern = compileNumericPattern(translated)
  if (!sourcePattern || !translatedPattern) return
  if (sourcePattern.values.length !== translatedPattern.values.length) return
  dictionary.set(sourcePattern.key, translatedPattern.key)
}

function applyNumericEntry(dictionary: Map<string, string> | undefined, source: string): string | null {
  const sourcePattern = compileNumericPattern(source)
  if (!sourcePattern) return null
  const translatedPattern = dictionary?.get(sourcePattern.key)
  if (!translatedPattern) return null
  return translatedPattern.replace(/\{(\d+)\}/g, (_, index: string) => sourcePattern.values[Number(index)] ?? '')
}

function addTemplate(
  language: Language,
  templates: TranslationTemplate[],
  source: string,
  translated: string,
  compiler: (source: string, translated: string) => TranslationTemplate | null,
): void {
  const key = `${source}\u0000${compiler.name}`
  const keys = templateKeys.get(language) || new Set<string>()
  templateKeys.set(language, keys)
  if (keys.has(key)) return
  const template = compiler(source, translated)
  if (!template) return
  keys.add(key)
  templates.push(template)
}

function applyTemplate(
  template: TranslationTemplate,
  source: string,
  translateValue?: (value: string) => string,
): string | null {
  const match = source.match(template.pattern)
  if (!match) return null

  const values = match.slice(1).map((value) => translateValue?.(value) ?? value)
  let nextHash = 0
  return template.translated.replace(/\{(\d+)\}|#/g, (token, index: string) =>
    values[token === '#' ? nextHash++ : Number(index)] ?? '',
  )
}

function buildTemplateIndex(templates: TranslationTemplate[]): TranslationTemplateIndex {
  const frequencies = new Map<string, number>()
  for (const template of templates) {
    for (const word of template.words) frequencies.set(word, (frequencies.get(word) || 0) + 1)
  }
  const byAnchorWord = new Map<string, TranslationTemplate[]>()
  const fallback: TranslationTemplate[] = []
  for (const [order, template] of templates.entries()) {
    template.order = order
    if (!template.words.length) {
      fallback.push(template)
      continue
    }
    const anchor = template.words.reduce((best, word) => {
      const frequency = frequencies.get(word) || 0
      const bestFrequency = frequencies.get(best) || 0
      return frequency < bestFrequency || (frequency === bestFrequency && word < best) ? word : best
    })
    const bucket = byAnchorWord.get(anchor) || []
    bucket.push(template)
    byAnchorWord.set(anchor, bucket)
  }
  return { byAnchorWord, fallback }
}

function templateCandidates(language: Language, templates: TranslationTemplate[], key: string): TranslationTemplate[] {
  let index = templateIndexDictionaries.get(language)
  if (!index) {
    index = buildTemplateIndex(templates)
    templateIndexDictionaries.set(language, index)
  }
  const words = (key.match(/[A-Za-z][A-Za-z0-9_]{2,}/g) || []).map((word) => word.toLowerCase())
  if (!words.length) return templates
  const candidates = new Set<TranslationTemplate>(index.fallback)
  for (const word of words) {
    for (const template of index.byAnchorWord.get(word) || []) candidates.add(template)
  }
  return [...candidates].sort((left, right) => left.order - right.order)
}

async function getTranslationFiles(language: Language): Promise<string[]> {
  try {
    const response = await fetch(TRANSLATION_MANIFEST)
    if (!response.ok) return []
    const manifest = await response.json() as TranslationManifest | Partial<Record<Language, string[]>>
    if (!manifest || typeof manifest !== 'object') return []
    const languageFiles = 'languages' in manifest
      ? manifest.languages?.[language]
      : manifest[language]
    return Array.isArray(languageFiles)
      ? languageFiles.filter((file): file is string => typeof file === 'string' && file.endsWith('.csv'))
      : []
  } catch {
    return []
  }
}

function addTranslationEntry(
  dictionary: Map<string, string>,
  templates: TranslationTemplate[],
  language: Language,
  source: string,
  translated: string,
): void {
  const key = normalizeKey(source)
  const displayKey = normalizeDisplayTags(key)
  const displayTranslated = normalizeDisplayTags(translated)

  if (!dictionary.has(key)) dictionary.set(key, translated)
  if (displayKey && displayTranslated) {
    if (!dictionary.has(displayKey)) dictionary.set(displayKey, displayTranslated)
  }

  for (const [templateSource, templateTranslated] of [
    [key, translated],
    [displayKey, displayTranslated],
  ] as const) {
    addTemplate(language, templates, templateSource, templateTranslated, compileTemplate)
  }
}

function translateStructuredPrefix(value: string, language: Language, depth: number): string | null {
  if (depth >= 4) return null
  const match = value.match(/^(.+?)(\s*[:：]\s*)(.+)$/)
  if (!match) return null
  const translatedPrefix = translateText(match[1], language, depth + 1)
  if (translatedPrefix === match[1]) return null
  const translatedValue = translateText(match[3], language, depth + 1)
  return `${translatedPrefix}${match[2]}${translatedValue}`
}

function translateText(value: string, language: Language, depth = 0): string {
  const decodedValue = decodeDisplayEntities(value)
  if (decodedValue !== value) return translateText(decodedValue, language)
  if (language === 'en') return value
  const key = normalizeKey(value)
  const canCache = loadedLanguages.has(language)
  const resultCache = canCache
    ? (translationResultCaches.get(language) || new Map<string, string>())
    : undefined
  if (resultCache && !translationResultCaches.has(language)) {
    translationResultCaches.set(language, resultCache)
  }
  const cached = resultCache?.get(key)
  if (cached !== undefined) return cached

  const remember = (result: string) => {
    if (resultCache) {
      if (resultCache.size >= MAX_TRANSLATION_CACHE_ENTRIES) {
        const oldest = resultCache.keys().next().value
        if (oldest !== undefined) resultCache.delete(oldest)
      }
      resultCache.set(key, result)
    }
    return result
  }
  const exact = dictionaries.get(language)?.get(key)
  if (exact) return remember(exact)

  const bonded = key.match(/^(?:Bonded|羁绊|羈絆|결속)\s*[:：]\s*(.+)$/i)
  if (bonded) {
    const label = { 'zh-rCN': '羁绊：', 'zh-rTW': '羈絆：', 'ko-KR': '결속: ' }[language]
    return remember(`${label}${translateText(bonded[1], language, depth + 1)}`)
  }

  const numeric = applyNumericEntry(numericDictionaries.get(language), key)
  if (numeric) return remember(numeric)

  const templates = templateDictionaries.get(language) || []
  for (const template of templateCandidates(language, templates, key)) {
    const translated = applyTemplate(
      template,
      key,
      depth < 4 ? (captured) => translateText(captured, language, depth + 1) : undefined,
    )
    if (translated) return remember(translated)
  }

  const structured = translateStructuredPrefix(key, language, depth)
  if (structured) return remember(structured)

  if (key.includes('\n')) {
    const lines = key.split('\n')
    const translatedLines = lines.map((line) => line.trim() ? translateText(line, language) : line)
    const numericValues = extractNumericPlaceholderValues(key)
    const filledLines = translatedLines.map((line) => fillMissingNumericPlaceholders(line, numericValues))
    if (filledLines.some((line, index) => line !== lines[index])) {
      return remember(filledLines.join('\n'))
    }
  }

  return remember(value)
}

/** Translate game-provided names and stat lines using the loaded PoB dictionaries. */
export function translateGameText(value: string, language: Language): string {
  return translateText(value, language)
}

/**
 * Extract current values from a multi-line stat without treating a tier range
 * such as `(0-150)` as two independent values. Current values before a tier
 * range are preferred; when only a range exists, the range itself is used.
 */
function extractNumericPlaceholderValues(value: string): string[] {
  const ranges = [...value.matchAll(/\(\s*([-+]?\d+(?:\.\d+)?\s*-\s*[-+]?\d+(?:\.\d+)?)\s*\)/g)]
  const masked = value.replace(/\(\s*[-+]?\d+(?:\.\d+)?\s*-\s*[-+]?\d+(?:\.\d+)?\s*\)/g, (match) => ' '.repeat(match.length))
  const current = [...masked.matchAll(/[-+]?\d+(?:\.\d+)?(?=\s*%|\s*\()/g)].map((match) => match[0])
  if (current.length) return current
  return ranges.map((match) => match[1].replace(/\s+/g, ''))
}

function fillMissingNumericPlaceholders(value: string, numericValues: string[]): string {
  if (!numericValues.length || !/\{\d+\}/.test(value)) return value
  return value.replace(/\{(\d+)\}/g, (placeholder, index: string, offset: number) => {
    const replacement = numericValues[Number(index)] ?? numericValues[0]
    if (replacement == null) return placeholder
    return value[offset + placeholder.length] === '%' ? replacement.replace(/%$/, '') : replacement
  })
}

const JEWEL_RADIUS_LABELS = [
  'Very Small Ring',
  'Small Ring',
  'Medium-Small Ring',
  'Medium Ring',
  'Medium-Large Ring',
  'Large Ring',
  'Very Large Ring',
  'Massive Ring',
] as const

const JEWEL_RADIUS_STAT_PREFIX = 'Only affects Passives in '

const JEWEL_RADIUS_SENTENCE_PATTERNS: Readonly<Record<Language, RegExp>> = {
  en: /^Only affects Passives in (.+)$/,
  'zh-rCN': /^只影响(.+?)内的天赋$/,
  'zh-rTW': /^只會影響(.+?)內的天賦$/,
  'ko-KR': /^(.+?)의 패시브 스킬에만 영향을 미침$/,
}

/**
 * Localize a jewel radius label through the bundled PoB stat translations.
 * The translation assets contain complete "Only affects Passives in ... Ring"
 * sentences rather than standalone radius names, so the translated sentence's
 * language-specific grammatical wrapper is removed here.
 */
export function translateJewelRadiusLabel(value: string, language: Language): string {
  const sourceLabel = JEWEL_RADIUS_LABELS.find((label) => label.toLowerCase() === value.trim().toLowerCase())
  if (!sourceLabel) return translateGameText(value, language)

  const target = translateGameText(`${JEWEL_RADIUS_STAT_PREFIX}${sourceLabel}`, language)
  const sourceSentence = `${JEWEL_RADIUS_STAT_PREFIX}${sourceLabel}`
  if (!target || target === sourceSentence) return sourceLabel

  return target.match(JEWEL_RADIUS_SENTENCE_PATTERNS[language])?.[1]?.trim() || sourceLabel
}

function translateList(value: string[] | undefined, language: Language): string[] | undefined {
  if (!value) return value
  return value.map((item) => translateText(item, language))
}

function localizeGrantedSkills(stats: string[] | undefined, language: Language): LocalizedGrantedSkill[] {
  if (!stats) return []
  return stats.flatMap((stat) => {
    const skill = getGrantedSkillInfo(stat)
    if (!skill) return []
    return [{
      sourceStat: translateText(stat, language),
      skillId: skill.skillId,
      name: translateText(skill.name, language),
      description: translateText(skill.description, language),
      tags: skill.tagString ? translateText(skill.tagString, language) : undefined,
      weaponRequirements: skill.weaponRequirements ? translateText(skill.weaponRequirements, language) : undefined,
      gemType: skill.gemType ? translateText(skill.gemType, language) : undefined,
    }]
  })
}

function collectText(parts: string[], value: unknown): void {
  if (!value) return
  if (typeof value === 'string' || typeof value === 'number') {
    parts.push(String(value))
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item) => collectText(parts, item))
    return
  }
  if (typeof value === 'object') {
    Object.values(value).forEach((item) => collectText(parts, item))
  }
}

async function loadPoe2DbItemNames(language: Language): Promise<Record<string, unknown>> {
  if (language !== 'zh-rCN') return {}
  try {
    const response = await fetch('/data/poe2db-item-localizations.json')
    if (!response.ok) return {}
    const data = await response.json()
    return data?.locale === language && data.lookup && typeof data.lookup === 'object'
      ? data.lookup
      : {}
  } catch {
    return {}
  }
}

export async function loadTranslations(language: Language): Promise<void> {
  if (loadedLanguages.has(language)) return
  if (language === 'en') {
    loadedLanguages.add(language)
    return
  }

  const dictionary = dictionaries.get(language) || new Map<string, string>()
  dictionaries.set(language, dictionary)
  const numericDictionary = numericDictionaries.get(language) || new Map<string, string>()
  numericDictionaries.set(language, numericDictionary)
  const templates = templateDictionaries.get(language) || []
  templateDictionaries.set(language, templates)

  const itemNames = loadPoe2DbItemNames(language)
  const translationFiles = await getTranslationFiles(language)
  const fileRows = await Promise.all(translationFiles.map(async (file) => {
    try {
      const response = await fetch(`/data/Translate/${language}/${file}`)
      if (!response.ok) return
      return parseCsvRows(await response.text())
    } catch {
      return
    }
  }))

  // Requests run concurrently, but merging follows the source manifest order.
  // The first matching upstream file wins when historical CSVs contain duplicates.
  for (const rows of fileRows) {
    if (!rows) continue
    for (const [source, translated] of rows) {
      if (!source || !translated) continue
      const key = normalizeKey(source)
      if (!dictionary.has(key)) {
        addTranslationEntry(dictionary, templates, language, source, translated)
      }
      const numericKey = compileNumericPattern(key)?.key
      if (numericKey && !numericDictionary.has(numericKey)) {
        addNumericEntry(numericDictionary, key, translated)
      }
      const displayKey = normalizeDisplayTags(source)
      const displayNumericKey = compileNumericPattern(displayKey)?.key
      if (displayNumericKey && !numericDictionary.has(displayNumericKey)) {
        addNumericEntry(numericDictionary, displayKey, normalizeDisplayTags(translated))
      }
    }
  }

  for (const [source, translated] of Object.entries(await itemNames)) {
    const key = normalizeKey(source)
    if (key && typeof translated === 'string' && translated && !dictionary.has(key)) {
      dictionary.set(key, translated)
    }
  }

  templates.sort((a, b) => b.literalLength - a.literalLength || a.placeholderCount - b.placeholderCount)

  translationResultCaches.delete(language)
  loadedLanguages.add(language)
}

export function getLocalizedNodeDisplay(node: TreeNode, language: Language): LocalizedNodeDisplay {
  return {
    name: translateText(node.name, language),
    stats: translateList(node.stats, language) || [],
    grantedSkills: localizeGrantedSkills(node.stats, language),
    reminderText: translateList(node.reminderText, language),
    flavourText: translateList(node.flavourText, language),
    recipe: translateList(node.recipe, language),
  }
}

/**
 * Search indexes every passive node at once. Template translation is useful for
 * tooltip display, but testing every translation template for every stat line
 * makes the first query block the UI. Exact and numeric dictionary entries
 * cover the searchable game text while keeping index construction bounded.
 */
export function translateSearchText(value: string, language: Language): string {
  if (language === 'en') return value
  const key = normalizeKey(value)
  const dictionary = dictionaries.get(language)
  const exact = dictionary?.get(key) || dictionary?.get(normalizeDisplayTags(key))
  if (exact) return exact
  return applyNumericEntry(numericDictionaries.get(language), key) || value
}

export function getLocalizedNodeSearchName(node: TreeNode, language: Language): string {
  // Some Korean passive names rely on the full translation templates.
  if (language === 'ko-KR') return translateText(node.name, language)
  return translateSearchText(node.name, language)
}

export function getLocalizedSearchText(node: TreeNode, language: Language): string {
  const canCache = language === 'en' || loadedLanguages.has(language)
  const cache = canCache ? (searchTextCaches.get(language) || new WeakMap<TreeNode, string>()) : undefined
  if (cache && !searchTextCaches.has(language)) searchTextCaches.set(language, cache)
  const cached = cache?.get(node)
  if (cached) return cached

  const sourceParts: string[] = []
  collectText(sourceParts, node.name)
  collectText(sourceParts, node.stats)
  collectText(sourceParts, node.reminderText)
  collectText(sourceParts, node.flavourText)
  collectText(sourceParts, node.recipe)
  collectText(sourceParts, node.options)

  const translatedParts = language === 'en'
    ? []
    : sourceParts.map((part) => translateSearchText(part, language))
  const result = [...sourceParts, ...translatedParts].join('\n').toLowerCase()
  cache?.set(node, result)
  return result
}

export function isTranslationLoaded(language: Language): boolean {
  return loadedLanguages.has(language)
}

export function resetTranslationsForTest(): void {
  loadedLanguages.clear()
  dictionaries.clear()
  numericDictionaries.clear()
  templateDictionaries.clear()
  templateIndexDictionaries.clear()
  templateKeys.clear()
  searchTextCaches.clear()
  translationResultCaches.clear()
}
