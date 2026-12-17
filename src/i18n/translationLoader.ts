import type { TreeNode } from '@/types/tree'
import { getGrantedSkillInfo } from '@/i18n/grantedSkills'

export type Language = 'en' | 'zh-rCN' | 'zh-rTW' | 'ko-KR'
export type GameAssetFetch = (path: string) => Promise<Pick<Response, 'ok' | 'json' | 'text'>>

export const LANGUAGE_OPTIONS: Array<{ value: Language; label: string }> = [
  { value: 'en', label: 'English' },
  { value: 'zh-rCN', label: '简体中文' },
  { value: 'zh-rTW', label: '繁體中文' },
  { value: 'ko-KR', label: '한국어' },
]

const loadedLanguages = new Set<Language>()
const dictionaries = new Map<Language, Map<string, string>>()
const numericDictionaries = new Map<Language, Map<string, string>>()
type TemplateIndex = Map<string, TranslationTemplate[]>
const templateDictionaries = new Map<Language, TemplateIndex>()
const ANCHOR_LENGTH = 5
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
  literal: string
  order: number
  translated: string
  placeholderCount: number
  literalLength: number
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

export function* parseCsvRows(text: string): Generator<string[]> {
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
      yield row
      row = []
      field = ''
    } else if (char !== '\r') {
      field += char
    }
  }

  if (field || row.length > 0) {
    row.push(field)
    yield row
  }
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

function compileTemplate(source: string, translated: string, order: number): TranslationTemplate | null {
  const signedInteger = /\{(\d+):\+d\}/g
  source = source.replace(signedInteger, '{$1}')
  translated = translated.replace(signedInteger, '{$1}')
  let pattern = '^'
  let placeholderCount = 0
  let start = 0
  let literalLength = 0
  let literal = ''
  function appendLiteral(part: string) {
    pattern += escapeRegExp(part)
    literalLength += part.length
    // Only ASCII fragments are safe to prefilter for a non-Unicode /i regex.
    for (const fragment of part.split(/[^\x00-\x7f]+/)) {
      if (fragment.length > literal.length) literal = fragment.toLowerCase()
    }
  }
  for (const match of source.matchAll(/\{(\d+)\}|#/g)) {
    appendLiteral(source.slice(start, match.index))
    pattern += '(.+?)'
    placeholderCount = match[1] === undefined ? placeholderCount + 1 : Math.max(placeholderCount, Number(match[1]) + 1)
    start = match.index + match[0].length
  }
  if (placeholderCount === 0) return null
  appendLiteral(source.slice(start))
  return {
    pattern: new RegExp(`${pattern}$`, 'i'),
    order,
    literal,
    translated,
    placeholderCount,
    literalLength,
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

function applyTemplate(
  template: TranslationTemplate,
  source: string,
  translateValue?: (value: string) => string,
): string | null {
  const match = source.match(template.pattern)
  if (!match) return null

  const values = match.slice(1).map((value) => translateValue?.(value) ?? value)
  let nextHash = 0
  return template.translated
    .replace(/\{(\d+)\}/g, (_, index: string) => values[Number(index)] ?? '')
    .replace(/#/g, () => values[nextHash++] ?? '')
}

async function getTranslationFiles(language: Language, fetchAsset: GameAssetFetch): Promise<string[]> {
  try {
    const response = await fetchAsset(TRANSLATION_MANIFEST)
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
  templates: TemplateIndex,
  templateKeys: Set<string>,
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
    if (templateKeys.has(templateSource) || !/#|\{\d+(?::\+d)?\}/.test(templateSource)) continue
    const template = compileTemplate(templateSource, templateTranslated, templateKeys.size)
    if (template) {
      templateKeys.add(templateSource)
      const anchor = template.literal.length < ANCHOR_LENGTH ? '' : template.literal.slice(-ANCHOR_LENGTH)
      const bucket = templates.get(anchor)
      if (bucket) bucket.push(template)
      else templates.set(anchor, [template])
    }
  }
}

// Native JS cannot afford a scan of ~40k regular expressions for each item affix.
// Every matching pattern must contain its literal anchor. Short patterns are
// always considered, and ties across buckets retain manifest precedence.
function matchingTemplates(index: TemplateIndex | undefined, key: string): TranslationTemplate[] {
  if (!index?.size) return []
  const lower = key.toLowerCase()
  const anchors = new Set([''])
  for (let i = 0; i <= lower.length - ANCHOR_LENGTH; i++) anchors.add(lower.slice(i, i + ANCHOR_LENGTH))
  const candidates: TranslationTemplate[] = []
  for (const anchor of anchors) {
    const bucket = index.get(anchor)
    if (!bucket) continue
    for (const template of bucket) if (lower.includes(template.literal)) candidates.push(template)
  }
  return candidates.sort((a, b) => b.literalLength - a.literalLength || a.placeholderCount - b.placeholderCount || a.order - b.order)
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

  const numeric = applyNumericEntry(numericDictionaries.get(language), key)
  if (numeric) return remember(numeric)

  const templates = matchingTemplates(templateDictionaries.get(language), key)
  for (const template of templates) {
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

async function loadPoe2DbItemNames(language: Language, fetchAsset: GameAssetFetch): Promise<Record<string, unknown>> {
  if (language !== 'zh-rCN') return {}
  try {
    const response = await fetchAsset('/data/poe2db-item-localizations.json')
    if (!response.ok) return {}
    const data = await response.json()
    return data?.locale === language && data.lookup && typeof data.lookup === 'object'
      ? data.lookup
      : {}
  } catch {
    return {}
  }
}

export type PassiveLookup = (text: string) => string

export async function loadTranslations(
  language: Language, fetchAsset: GameAssetFetch = fetch, yieldToHost?: () => Promise<void>,
  onPassiveReady?: (lookup: PassiveLookup) => void,
): Promise<void> {
  if (loadedLanguages.has(language)) return
  if (language === 'en') {
    loadedLanguages.add(language)
    return
  }

  const dictionary = new Map<string, string>()
  const numericDictionary = new Map<string, string>()
  const templates: TemplateIndex = new Map()
  const templateKeys = new Set<string>()
  const translationFiles = await getTranslationFiles(language, fetchAsset)
  async function read(file: string) {
    try {
      const response = await fetchAsset(`/data/Translate/${language}/${file}`)
      if (response.ok) return await response.text()
    } catch {
      return
    }
  }

  // Keep manifest precedence. Native JS has a per-call time budget, so stream
  // even the largest CSV by complete records (quoted newlines are legal).
  const files = yieldToHost ? undefined : await Promise.all(translationFiles.map(read))
  let start = Date.now()
  let count = 0
  for (const [index, file] of translationFiles.entries()) {
    const text = files ? files[index] : await read(file)
    if (!text) continue
    for (const [source, translated] of parseCsvRows(text)) {
      if (yieldToHost && ++count % 100 === 0 && Date.now() - start >= 24) {
        await yieldToHost()
        start = Date.now()
      }
      if (!source || !translated) continue
      const key = normalizeKey(source)
      if (!dictionary.has(key)) {
        addTranslationEntry(dictionary, templates, templateKeys, source, translated)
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
    // The manifest puts the passive tables first. A native tree can use this
    // immutable snapshot while the much larger item/stat tables are loading.
    if (onPassiveReady && file === 'passiveTree.csv') {
      const exact = new Map(dictionary)
      const numeric = new Map(numericDictionary)
      onPassiveReady(text => lookupSearchText(text, exact, numeric))
    }
  }

  for (const [source, translated] of Object.entries(await loadPoe2DbItemNames(language, fetchAsset))) {
    const key = normalizeKey(source)
    if (key && typeof translated === 'string' && translated && !dictionary.has(key)) {
      dictionary.set(key, translated)
    }
  }

  dictionaries.set(language, dictionary)
  numericDictionaries.set(language, numericDictionary)
  templateDictionaries.set(language, templates)
  translationResultCaches.delete(language)
  loadedLanguages.add(language)
}

export function getLocalizedNodeDisplay(node: TreeNode, language: Language, preview?: PassiveLookup): LocalizedNodeDisplay {
  const translate = preview ?? ((text: string) => translateText(text, language))
  return {
    name: translate(node.name),
    stats: node.stats?.map(translate) || [],
    grantedSkills: localizeGrantedSkills(node.stats, language),
    reminderText: node.reminderText?.map(translate),
    flavourText: node.flavourText?.map(translate),
    recipe: node.recipe?.map(translate),
  }
}

/**
 * Search indexes every passive node at once. Template translation is useful for
 * tooltip display, but testing every translation template for every stat line
 * makes the first query block the UI. Exact and numeric dictionary entries
 * cover the searchable game text while keeping index construction bounded.
 */
function translateSearchText(value: string, language: Language): string {
  if (language === 'en') return value
  return lookupSearchText(value, dictionaries.get(language), numericDictionaries.get(language))
}

function lookupSearchText(value: string, dictionary?: Map<string, string>, numeric?: Map<string, string>): string {
  const key = normalizeKey(value)
  return dictionary?.get(key) || dictionary?.get(normalizeDisplayTags(key)) || applyNumericEntry(numeric, key) || value
}

export function getLocalizedNodeSearchName(node: TreeNode, language: Language): string {
  // Some Korean passive names rely on the full translation templates.
  if (language === 'ko-KR') return translateText(node.name, language)
  return translateSearchText(node.name, language)
}

export function getLocalizedSearchText(node: TreeNode, language: Language, preview?: PassiveLookup): string {
  const canCache = !preview && (language === 'en' || loadedLanguages.has(language))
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
    : sourceParts.map(preview ?? ((part) => translateSearchText(part, language)))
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
  searchTextCaches.clear()
  translationResultCaches.clear()
}
