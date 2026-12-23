import { buildOfficialItemCategoryPairs, type OfficialMarketCandidate, type OfficialItemScope } from './marketOfficialSuggestions.js'
import { buildMarketStatTiers, type MarketStatTier } from './marketStatTiers.js'

export interface MarketStatContext extends OfficialItemScope {
  item?: { type: string; name?: string; unique?: boolean }
  selectionLabel?: string
}
export interface MarketStatScopeEntry {
  name: string
  base?: string
  category: string
  ids: string[]
  complete: boolean
  fixedIds?: string[]
  fixedComplete?: boolean
  tierPool?: string
}
export interface MarketStatScopeData {
  bases: MarketStatScopeEntry[]
  uniques: MarketStatScopeEntry[]
  aliases: Array<[string, string]>
  tierPools?: Record<string, MarketStatTier[]>
}
export interface ResolvedMarketStatScope {
  key: string
  kind: 'all' | 'category' | 'base' | 'unique' | 'unknown'
  ids?: string[]
  complete: boolean
  tierPoolKeys?: string[]
}
export interface PobScopeMod {
  id?: string; group?: string; level?: number; statOrder?: number[]; affix?: string
  type?: string; weightKey?: string[]; weightVal?: number[]
  weightMultiplierKey?: string[]; weightMultiplierVal?: number[]
  hashes: string[]; lines: string[]; descriptions?: Array<[string, string[]]>
}
export interface PobScopeSource {
  bases: Record<string, { type?: string; subType?: string; tags: Record<string, boolean>; implicit?: string }>
  baseVariants?: Record<string, PobScopeSource['bases'][string][]>
  mods: Record<string, PobScopeMod[]>
  exclusive: PobScopeMod[]
  uniques: string[]
}

/** The first matching weight wins, including zero-weight exclusions. */
export function marketModSpawnWeight(base: PobScopeSource['bases'][string], mod: PobScopeMod): number {
  let weight = 0
  for (const [index, key] of (mod.weightKey || []).entries()) {
    if (base.tags[key]) { weight = mod.weightVal?.[index] || 0; break }
  }
  for (const [index, key] of (mod.weightMultiplierKey || []).entries()) {
    if (base.tags[key]) { weight *= (mod.weightMultiplierVal?.[index] || 0) / 100; break }
  }
  return weight
}

const normalize = (text: string) => text.trim().toLocaleLowerCase().replace(/\s+/g, ' ')
const stripTags = (text: string) => text.replace(/\{[^}]*\}/g, '').trim()
const ITEM_STAT_ID = /^(explicit|implicit|fractured|crafted|desecrated|rune|enchant)\.(stat_\d+)(?:\|(\d+))?$/
const OPTION_STAT_BASE = /^((?:explicit|implicit|fractured|crafted|desecrated|rune|enchant)\.stat_\d+)\|\d+$/
const ITEM_STAT_KINDS = ['explicit', 'implicit', 'fractured', 'crafted', 'desecrated', 'rune', 'enchant'] as const
const TAGGED_KIND_PRIORITY = ['rune', 'enchant', 'desecrated', 'fractured', 'crafted', 'explicit', 'implicit'] as const
const FIXED_KIND_PRIORITY = ['implicit', 'rune', 'enchant', 'explicit', 'fractured', 'crafted', 'desecrated'] as const
// Random base pools are explicit/crafted/fractured/desecrated affixes. Rune
// and enchant stats belong to socketed payloads and enchants, not base rolls.
const BASE_MOD_KINDS = new Set(['explicit', 'fractured', 'crafted', 'desecrated'])
const taggedStatKind = (rawLine: string): (typeof ITEM_STAT_KINDS)[number] | undefined => {
  const tags = new Set<string>()
  for (const match of rawLine.matchAll(/\{([a-z]+)(?::[^}]*)?\}/gi)) tags.add(match[1].toLowerCase())
  return TAGGED_KIND_PRIORITY.find((kind) => tags.has(kind))
}
// Only used as a fallback when exactly one official descriptor matches.
const template = (text: string) => normalize(text).replace(/\s*\(local\)$/, '')
  .replace(/\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/g, '#')
  .replace(/[+-]?\d+(?:\.\d+)?|[-+]?#/g, '#')
const isHistoricalVariant = (name: string) => {
  const value = name.trim().toLocaleLowerCase()
  return value.startsWith('pre ')
    || value === 'legacy' || value.startsWith('legacy ')
    || /\(\s*pre\s/i.test(value)
    || /^\d+(?:\.\d+)+[a-z]?$/i.test(value)
}
const uniqueMetadata = /^(?:Variant|Version|Base Variant|Selected Variant|Selected Alt Variant(?:\s+[A-Za-z]+)?|Selected Base Variant|Selected Version|Selected Variant Group|Has Alt Variant(?:\s+[A-Za-z]+)?|Has Variants|Selected Variants|Allow Duplicate Variants|Source|League|LevelReq|Sockets|Quality|Radius|Limited to|Implicits|Corrupted|Mirrored|Unreleased|Crafted|Item Level|Armour|Evasion|Energy Shield|Ward|Unique ID|Catalyst|CatalystQuality|Talisman Tier)(?::|$)/i
const isUniqueMetadata = (line: string) => uniqueMetadata.test(line)
  || /^Requires Level(?:\s|:|$)/i.test(line)
  || /^Has \d+ (?:[A-Za-z]+ )?Sockets?$/i.test(line)
interface StatLineContext { category?: string; uniqueName?: string; baseName?: string; variantName?: string }
interface StatDescriptor { id: string; baseId: string; kind: string; option: boolean; template: string }
const selectCurrentIndexes = (names: string[]) => {
  const current = names
    .map((name, index) => ({ name, index: index + 1 }))
    .filter(({ name }) => !isHistoricalVariant(name))
  return (current.length ? current : names.map((name, index) => ({ name, index: index + 1 }))).map(({ index }) => index)
}
const skillName = (text: string) => template(stripTags(text))
  .replace(/^grants skill:\s*(?:level\s+#\s*)?/, '').trim()
const resolveStatKey = (keys: string[], context: StatLineContext): string | undefined => {
  const unique = [...new Set(keys)]
  if (unique.length === 1) return unique[0]
  if (!unique.length) return undefined
  const has = (key: string) => unique.includes(key)
  const category = context.category || ''
  const weapon = /^weapon(?:\.|$)/.test(category)
  const staff = category === 'weapon.staff' || category === 'weapon.warstaff'
  const wand = category === 'weapon.wand'
  const focus = category === 'armour.focus'
  const armourPiece = /^(?:armour\.(?:chest|helmet|boots|gloves|shield|buckler|focus)|armour)$/.test(category)
  const shield = category === 'armour.shield' || category === 'armour.buckler'
  const jewel = /^jewel(?:\.|$)/.test(category)
  const flask = /^flask(?:\.|$)/.test(category) && category !== 'flask.charm'
  const charm = category === 'flask.charm'
  const waystoneOrTablet = category === 'map.waystone' || category === 'map.tablet'
  const uniqueName = normalize(context.uniqueName || '')
  const named = (...names: string[]) => names.some((name) => normalize(name) === uniqueName)
  const overseer = normalize(context.baseName || '') === 'overseer tablet'
  const pair = (first: string, second: string, firstWins: boolean | undefined) => {
    if (!has(first) || !has(second) || firstWins === undefined) return undefined
    return firstWins ? first : second
  }
  const spellDamage = ['stat_2886964002', 'stat_586295982', 'stat_3217704906']
  if (spellDamage.filter(has).length > 1) {
    const target = focus ? 'stat_3217704906' : wand ? 'stat_586295982' : staff ? 'stat_2886964002' : undefined
    return target && has(target) ? target : undefined
  }
  const fireSpellDamage = pair('stat_1727490735', 'stat_2819922232', wand ? true : staff ? false : undefined)
  if (fireSpellDamage) return fireSpellDamage
  if (unique.some((id) => ['stat_720908147', 'stat_889691035', 'stat_2241560081'].includes(id))) {
    const target = weapon ? 'stat_889691035' : 'stat_720908147'
    if (has(target)) return target
  }
  if (unique.some((id) => ['stat_2261942307', 'stat_1602191394', 'stat_3917489142'].includes(id))) {
    const target = named('Loreweave') ? 'stat_2261942307'
      : named('Gravebind') ? 'stat_1602191394' : 'stat_3917489142'
    if (has(target)) return target
  }
  const pairs: Array<[string, string, boolean | undefined]> = [
    ['stat_3666934677', 'stat_57434274', !waystoneOrTablet],
    ['stat_1174954559', 'stat_3226351972', !waystoneOrTablet],
    ['stat_1256719186', 'stat_2541588185', flask ? true : charm ? false : undefined],
    ['stat_1030153674', 'stat_1604736568', !jewel],
    ['stat_2481353198', 'stat_4147897060', shield],
    ['stat_210067635', 'stat_681332047', weapon],
    ['stat_691932474', 'stat_803737631', weapon],
    ['stat_3885634897', 'stat_795138349', weapon],
    ['stat_1062208444', 'stat_2866361420', armourPiece],
    ['stat_124859000', 'stat_2106365538', armourPiece],
    ['stat_53045048', 'stat_2144192055', armourPiece],
    ['stat_3484657501', 'stat_809229260', armourPiece],
    ['stat_4052037485', 'stat_3489782002', armourPiece],
    ['stat_1416292992', 'stat_554899692', !armourPiece],
    ['stat_1379411836', 'stat_2897413282', !weapon],
    ['stat_2375316951', 'stat_587431675', weapon],
    ['stat_3042527515', 'stat_1468737867', overseer],
    ['stat_2162684861', 'stat_395808938', overseer],
    ['stat_2704225257', 'stat_3981240776', named('The Unborn Lich')],
    ['stat_1416406066', 'stat_3984865854', named('Grip of Kulemak', 'Idol of Uldurn')],
    ['stat_774059442', 'stat_3336230913', named('Svalinn')],
    ['stat_1315418254', 'stat_3831171903|33', named("Geofri's Sanctuary")],
    ['stat_2080373320', 'stat_1464727508', named('Vestige of Darkness')],
    ['stat_2257118425', 'stat_3831171903|20', named("Atziri's Acuity")],
    ['stat_2933846633', 'stat_3146310524', named("Nazir's Judgement")],
    ['stat_1157523820', 'stat_2045949233', !named("Hrimnor's Hymn")],
    ['stat_2625554454', 'stat_2879778895', !named('The Hammer of Faith')],
    ['stat_2582079000', 'stat_554899692', !named('Elevore')],
    ['stat_2582079000', 'stat_1416292992', Boolean(uniqueName)],
  ]
  for (const [first, second, firstWins] of pairs) {
    const resolved = pair(first, second, firstWins)
    if (resolved) return resolved
  }
  return undefined
}
const statKey = (id: string, kind: string) => id.startsWith(`${kind}.`) ? id.slice(kind.length + 1) : id
const PREFIX_KEY_LENGTH = 24
const addDescriptor = (index: Map<string, StatDescriptor[]>, key: string, entry: StatDescriptor) => {
  const values = index.get(key) || []
  if (!values.some((value) => value.id === entry.id && value.template === entry.template)) values.push(entry)
  index.set(key, values)
}

export function buildMarketStatScopeData(source: PobScopeSource, descriptors: Array<[string, string]>,
  localizers: Array<(name: string) => string> = []): MarketStatScopeData {
  const categories = new Map(buildOfficialItemCategoryPairs(source.bases))
  const exact = new Map<string, Set<string>>()
  const exactTemplates = new Map<string, Set<string>>()
  for (const mod of [...Object.values(source.mods).flat(), ...source.exclusive]) {
    const descriptions = mod.descriptions || mod.hashes.map((hash): [string, string[]] => [hash, mod.lines])
    for (const [hash, lines] of descriptions) {
      for (const line of [...lines, lines.join('\n')]) {
        for (const [index, key] of [[exact, normalize(line)], [exactTemplates, template(line)]] as const) {
          const values = index.get(key) || new Set<string>()
          values.add(hash); index.set(key, values)
        }
      }
    }
  }
  const fallback = new Map<string, StatDescriptor[]>()
  const optionsByBase = new Map<string, StatDescriptor[]>()
  const prefixIndex = new Map<string, StatDescriptor[]>()
  const skillIndex = new Map<string, string[]>()
  const allDescriptors: StatDescriptor[] = []
  const variantsByStat = new Map<string, Set<string>>()
  const knownIds = new Set<string>()
  for (const [id, text] of descriptors) {
    const itemMatch = ITEM_STAT_ID.exec(id)
    const skillMatch = /^(skill\.[\w]+)$/.exec(id)
    if (!itemMatch && !skillMatch) continue
    knownIds.add(id)
    if (skillMatch) {
      const name = skillName(text)
      if (!name) continue
      const values = skillIndex.get(name) || []
      if (!values.includes(id)) values.push(id)
      skillIndex.set(name, values)
      continue
    }
    const kind = itemMatch![1]
    const statKey = `${itemMatch![2]}${itemMatch![3] ? `|${itemMatch![3]}` : ''}`
    const variants = variantsByStat.get(statKey) || new Set<string>()
    variants.add(id)
    variantsByStat.set(statKey, variants)
    const entry: StatDescriptor = { id, baseId: `${kind}.${itemMatch![2]}`, kind, option: Boolean(itemMatch![3]), template: template(text) }
    allDescriptors.push(entry)
    addDescriptor(fallback, `${kind}:${entry.template}`, entry)
    if (entry.option) addDescriptor(optionsByBase, entry.baseId, entry)
    if (entry.template.length >= PREFIX_KEY_LENGTH) {
      addDescriptor(prefixIndex, `${kind}:${entry.template.slice(0, PREFIX_KEY_LENGTH)}`, entry)
    }
  }
  const resolveMatching = (candidateIds: string[], kind: string, context: StatLineContext): string[] => {
    const ids = [...new Set(candidateIds)]
    if (!ids.length) return []
    if (ids.length === 1) return ids
    // Duplicate option IDs with the same base stat and descriptor are aliases in
    // the official catalog; retain every ID instead of guessing one away.
    if (new Set(ids.map((id) => id.replace(/\|\d+$/, ''))).size === 1) return ids
    const resolved = resolveStatKey(ids.map((id) => statKey(id, kind)), context)
    if (!resolved) return []
    const target = `${kind}.${resolved}`
    return ids.includes(target) ? [target] : []
  }
  const matchOptions = (options: StatDescriptor[], tpl: string, multiline: boolean): StatDescriptor[] => {
    const exactOptions = options.filter((entry) => entry.template === tpl)
    if (exactOptions.length) return exactOptions
    const minLength = multiline ? PREFIX_KEY_LENGTH : 40
    return tpl.length < minLength ? [] : options.filter((entry) => entry.template.startsWith(`${tpl} `))
  }
  const prefixMatches = (kind: string, tpl: string, multiline: boolean): StatDescriptor[] => {
    const minLength = multiline ? PREFIX_KEY_LENGTH : 40
    if (tpl.length < minLength) return []
    const values = prefixIndex.get(`${kind}:${tpl.slice(0, PREFIX_KEY_LENGTH)}`) || []
    return values.filter((entry) => entry.template.startsWith(`${tpl} `))
  }
  const resolveSkills = (name: string, context: StatLineContext): string[] => {
    const ids = skillIndex.get(name) || []
    if (!ids.length) return []
    if (name === 'lightning bolt') {
      const target = context.uniqueName && context.category === 'accessory.amulet'
        ? 'skill.unique_breach_lightning_bolt' : 'skill.lightning_bolt'
      if (ids.includes(target)) return [target]
    }
    if (name === 'decompose') {
      const target = normalize(context.uniqueName || '') === 'corpsewade'
        ? 'skill.corpse_cloud_triggered' : 'skill.corpse_cloud'
      if (ids.includes(target)) return [target]
    }
    return ids
  }
  const wordTokens = (value: string): string[] => normalize(value)
    .replace(/[^a-z0-9#]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const randomFamilyDescriptors = (line: string, kind: string): StatDescriptor[] => {
    const generalized = line
      .replace(/\(\s*[+-]?\d+(?:\.\d+)?\s*-\s*[+-]?\d+(?:\.\d+)?\s*\)\s+random\s+/gi, '')
      .replace(/\b(?:a|an|one|two|\d+)\s+random\s+/gi, '')
      .replace(/\brandom\s+/gi, '')
    const source = wordTokens(generalized)
    if (source.length < 3 || source.length === wordTokens(line).length) return []
    return allDescriptors.filter((entry) => {
      if (entry.kind !== kind) return false
      const target = wordTokens(entry.template)
      if (target.length !== source.length + 1) return false
      let matched = 0
      for (const token of target) {
        if (token === source[matched]) matched += 1
      }
      return matched === source.length
    })
  }
  const lineIds = (rawLine: string, kind: string, context: StatLineContext = {}): string[] => {
    const line = stripTags(rawLine)
    if (!line) return []
    if (/^Grants Skill:/i.test(line)) return resolveSkills(skillName(line), context)
    const normalized = normalize(line)
    const tpl = template(line)
    const multiline = /\r?\n/.test(line)
    const preferOption = Boolean(context.variantName && normalize(context.variantName) === normalized)
    const resolveCandidates = (candidateIds: string[]): string[] => {
      const ids = [...new Set(candidateIds)]
      if (!ids.length) return []
      if (preferOption) {
        const option = resolveMatching(ids.filter((id) => /\|\d+$/.test(id)), kind, context)
        if (option.length) return option
      }
      return resolveMatching(ids, kind, context)
    }
    const hashes = exact.get(normalized) || exactTemplates.get(tpl)
    if (hashes?.size) {
      const exactCandidates: string[] = []
      for (const hash of hashes) {
        const baseId = `${kind}.stat_${hash}`
        const options = optionsByBase.get(baseId)
        if (!options?.length) { exactCandidates.push(baseId); continue }
        const matched = matchOptions(options, tpl, multiline)
        if (matched.length) exactCandidates.push(...matched.map((entry) => entry.id))
        else if (knownIds.has(baseId)) exactCandidates.push(baseId)
      }
      // Add same-text official descriptors so local/global and unique-option
      // rules still apply when PoB's exact hash already identifies one variant.
      const sameText = fallback.get(`${kind}:${tpl}`) || []
      const combined = [...exactCandidates, ...sameText.map((entry) => entry.id)]
      const known = combined.filter((id) => knownIds.has(id))
      const resolved = resolveCandidates(known)
      if (resolved.length) return resolved
      const exactKnown = exactCandidates.filter((id) => knownIds.has(id))
      return exactKnown.length ? resolveCandidates(exactKnown) : []
    }
    const direct = fallback.get(`${kind}:${tpl}`) || []
    const matches = direct.length ? direct : prefixMatches(kind, tpl, multiline)
    if (!matches.length && /\brandom\b/i.test(line)) {
      const randomFamily = randomFamilyDescriptors(line, kind)
      if (randomFamily.length) return resolveCandidates(randomFamily.map((entry) => entry.id))
    }
    if (!matches.length) return []
    return resolveCandidates(matches.map((entry) => entry.id))
  }
  const lineIdsAcrossKinds = (rawLine: string, context: StatLineContext): string[] => {
    const tagged = taggedStatKind(rawLine)
    if (tagged) return lineIds(rawLine, tagged, context)
    const line = stripTags(rawLine)
    if (!line) return []
    if (/^Grants Skill:/i.test(line)) return lineIds(line, 'explicit', context)
    for (const kind of FIXED_KIND_PRIORITY) {
      const matches = lineIds(line, kind, context)
      if (matches.length) return matches
    }
    return []
  }
  const expandStatKinds = (ids: string[], kinds: Set<string>) => {
    const expanded = new Set<string>()
    for (const id of ids) {
      const match = /^(?:explicit|implicit|fractured|crafted|desecrated|rune|enchant)\.(stat_\d+(?:\|\d+)?)$/.exec(id)
      if (!match) { expanded.add(id); continue }
      for (const variant of variantsByStat.get(match[1]) || [id]) {
        if (kinds.has(variant.slice(0, variant.indexOf('.')))) expanded.add(variant)
      }
    }
    return [...expanded]
  }
  const bases: MarketStatScopeEntry[] = []
  const tierPools: Record<string, MarketStatTier[]> = {}
  const descriptorMap = new Map(descriptors)
  const poolCache = new Map<string, { ids: string[]; complete: boolean; tierPool: string }>()
  for (const [name, base] of Object.entries(source.bases)) {
    const category = categories.get(name)
    if (!category) continue
    const file = base.type === 'Jewel' ? 'ModJewel' : base.type === 'Charm' ? 'ModCharm'
      : base.type === 'Flask' ? 'ModFlask' : 'ModItem'
    const cacheKey = `${file}:${category}:${name === 'Overseer Tablet' ? 'overseer' : ''}:${Object.keys(base.tags).filter((key) => base.tags[key]).sort().join(',')}`
    let pool = poolCache.get(cacheKey)
    if (!pool) {
      const mods = (source.mods[file] || []).filter((mod) => marketModSpawnWeight(base, mod) > 0)
      const ids = new Set<string>()
      let complete = mods.length > 0
      for (const mod of mods) {
        if (!mod.hashes.length) { complete = false; continue }
        const descriptions = mod.descriptions?.length
          ? mod.descriptions
          : mod.hashes.map((hash): [string, string[]] => [hash, mod.lines])
        for (const [hash, lines] of descriptions) {
          const text = lines.filter(Boolean).join('\n')
          let matches = text ? lineIds(text, 'explicit', { category, baseName: name }) : []
          if (!matches.length) {
            const direct = `explicit.stat_${hash}`
            if (knownIds.has(direct)) matches = [direct]
          }
          if (!matches.length) { complete = false; continue }
          expandStatKinds(matches, BASE_MOD_KINDS).forEach((id) => ids.add(id))
        }
      }
      pool = { ids: [...ids], tierPool: String(poolCache.size), complete }
      tierPools[pool.tierPool] = file === 'ModJewel' && base.subType !== 'Abyss' ? [] : buildMarketStatTiers(mods, descriptorMap)
      poolCache.set(cacheKey, pool)
    }
    // Runic bases can be assigned several times under the same name in PoB.
    // The market identifies only the name, so retain all possible fixed stats.
    const implicit = (source.baseVariants?.[name] || [base]).flatMap((variant) =>
      (variant.implicit || '').split(/\r?\n/).filter(Boolean)
        .map((line) => lineIdsAcrossKinds(line, { category, baseName: name })))
    const fixedIds = [...new Set(implicit.flat())]
    const fixedComplete = implicit.every((ids) => ids.length > 0)
    bases.push({ name, category, ids: [...new Set([...pool.ids, ...fixedIds])], fixedIds, fixedComplete,
      tierPool: pool.tierPool,
      complete: pool.complete && fixedComplete })
  }
  const uniques: MarketStatScopeEntry[] = []
  for (const raw of source.uniques) {
    const lines = raw.trim().split(/\r?\n/)
    const name = lines[0]
    if (!name) continue
    // PoB also allows base lines after Variant/Source metadata.
    const baseLines = lines.slice(1).filter((line) => categories.has(stripTags(line)))
    if (!baseLines.length) continue
    const variantNames = lines.filter((line) => line.startsWith('Variant:')).map((line) => line.slice(8).trim())
    const versionNames = lines.filter((line) => line.startsWith('Version:')).map((line) => line.slice(8).trim())
    // Historical rolls remain accessible through "View all". Keep every
    // current variant across independent variant groups, not just the single
    // "Current" entry (Morior Invictus has several current modifier pools).
    const currentVariants = variantNames.length ? selectCurrentIndexes(variantNames) : [1]
    const variants = currentVariants.length ? currentVariants : [1]
    const currentVersions = versionNames.length ? selectCurrentIndexes(versionNames) : []
    const implicit = Number(raw.match(/(?:^|\n)Implicits: (\d+)/)?.[1] || 0)
    // Implicits counts raw modifier lines across all variants, matching PoB.
    // Resolve the kind before filtering variants so a sparse variant cannot
    // promote an explicit line into the implicit range.
    const rawProperties = lines.slice(1).flatMap((rawLine) => {
      const line = stripTags(rawLine)
      if (categories.has(line) || !line || isUniqueMetadata(line)) return []
      return [{ rawLine, line }]
    }).map((property, index) => ({ ...property,
      kind: taggedStatKind(property.rawLine) || (index < implicit ? 'implicit' : 'explicit') }))
    const entries = new Map<string, { ids: Set<string>; complete: boolean }>()
    for (const variant of variants) {
      const matchesLine = (line: string) => {
        const tag = line.match(/\{variant:([^}]+)\}/)?.[1]
        if (tag && !tag.split(',').includes(String(variant))) return false
        const version = line.match(/\{version:([^}]+)\}/)?.[1]
        return !version || !currentVersions.length
          || version.split(',').some((value) => currentVersions.includes(Number(value)))
      }
      const variantBases = baseLines.filter(matchesLine).map(stripTags)
      const base = variantBases[variantBases.length - 1]
      if (!base) continue
      const category = categories.get(base)!
      const variantName = variantNames[variant - 1] || ''
      const entry = entries.get(base) || { ids: new Set<string>(), complete: true }
      entries.set(base, entry)
      const properties = rawProperties.filter((property) => matchesLine(property.rawLine))
      for (let position = 0; position < properties.length; position++) {
        const kind = properties[position].kind
        let matches: string[] = []
        for (let length = Math.min(4, properties.length - position); length > 0; length--) {
          const group = properties.slice(position, position + length)
          if (group.some((property) => property.kind !== kind)) continue
          matches = lineIds(group.map((property) => property.line).join('\n'), kind,
            { category, uniqueName: name, baseName: base, variantName })
          if (matches.length) { position += length - 1; break }
        }
        matches.forEach((id) => entry.ids.add(id))
        if (!matches.length) entry.complete = false
      }
    }
    for (const [base, { ids, complete }] of entries) {
      uniques.push({ name, base, category: categories.get(base)!, ids: [...ids], complete })
    }
  }
  // Official option pools can be newer than PoB's generated variant list.
  // When one unique exclusively owns an option stat, the complete official
  // pool is relevant to it. Shared pools (such as Heroic Tragedy and Undying
  // Hate) must keep each item's own resolved subset.
  const optionOwners = new Map<string, Set<string>>()
  for (const entry of uniques) {
    for (const id of entry.ids) {
      const base = OPTION_STAT_BASE.exec(id)?.[1]
      if (!base) continue
      const owners = optionOwners.get(base) || new Set<string>()
      owners.add(entry.name)
      optionOwners.set(base, owners)
    }
  }
  for (const entry of uniques) {
    const additions = new Set<string>()
    for (const id of entry.ids) {
      const base = OPTION_STAT_BASE.exec(id)?.[1]
      if (!base || optionOwners.get(base)?.size !== 1) continue
      for (const option of optionsByBase.get(base) || []) additions.add(option.id)
    }
    if (additions.size) entry.ids = [...new Set([...entry.ids, ...additions])]
  }
  const names = new Set([...bases.map((base) => base.name), ...uniques.map((unique) => unique.name),
    // Translate identities for legacy rune versions even when their base data
    // is no longer bundled. These aliases never create base/unique records.
    ...uniques.flatMap((unique) => [`Runeforged ${unique.base}`, `Runemastered ${unique.base}`])])
  const aliases: Array<[string, string]> = [...names].flatMap((name) => [name, ...localizers.map((localize) => localize(name))]
    .filter(Boolean).map((label): [string, string] => [label, name]))
  return { bases, uniques, aliases, tierPools }
}

export function marketCategoryIncludes(category: string, actual: string): boolean {
  const families: Record<string, string[]> = {
    'weapon.onemelee': ['claw', 'dagger', 'onesword', 'oneaxe', 'onemace', 'spear', 'flail'],
    'weapon.twomelee': ['twosword', 'twoaxe', 'twomace', 'warstaff', 'talisman'],
    'weapon.ranged': ['bow', 'crossbow'], 'weapon.caster': ['wand', 'sceptre', 'staff'],
  }
  return actual === category || actual.startsWith(category + '.') || Boolean(families[category]?.includes(actual.replace(/^weapon\./, '')))
}

export function resolveMarketStatScope(context: MarketStatContext | undefined, data?: MarketStatScopeData): ResolvedMarketStatScope {
  const key = JSON.stringify([context?.item || null, context?.category || '', context?.rarity || ''])
  if (!context?.item?.type && !context?.category) return { key, kind: 'all', complete: true }
  if (!data) return { key, kind: 'unknown', complete: false }
  const aliases = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const [label, name] of data.aliases) {
    const key = normalize(label)
    if (aliases.has(key) && aliases.get(key) !== name) ambiguous.add(key)
    aliases.set(key, name)
  }
  ambiguous.forEach((key) => aliases.delete(key))
  const canonical = (text: string) => aliases.get(normalize(text)) || text
  const uniqueEntries = (baseName: string, title?: string): MarketStatScopeEntry[] => {
    const matching = (base: string) => data.uniques.filter((entry) => entry.base === base && (!title || entry.name === title))
    const exact = matching(baseName)
    if (exact.length) return exact
    // Same fallback as PoB ItemClass:GetUniqueDBItem. Never match by title alone.
    const originalName = baseName.replace(/^(?:Runeforged|Runemastered) /, '')
    if (originalName === baseName) return []
    const actual = data.bases.find((entry) => entry.name === baseName)
    const original = data.bases.find((entry) => entry.name === originalName)
    if (!original || (actual && actual.category !== original.category)) return []
    // Legacy official rune versions may be absent from the current PoB bases.
    // Their title + original base still identify the unique, but fixed rune
    // properties cannot be inferred without that version's base data.
    if (!actual) return matching(originalName).map((entry) => ({ ...entry, base: baseName, complete: false }))
    const replaced = new Set(original.fixedIds || [])
    return matching(originalName).map((entry) => ({ ...entry, base: baseName,
      ids: [...new Set([...entry.ids.filter((id) => !replaced.has(id)), ...(actual.fixedIds || [])])],
      complete: entry.complete && actual.fixedComplete === true,
    }))
  }
  const item = context.item
  if (item?.type) {
    const name = canonical(item.type)
    if (item.unique || item.name) {
      const entries = uniqueEntries(name, canonical(item.name || ''))
      return entries.length ? { key, kind: 'unique', ids: [...new Set(entries.flatMap((entry) => entry.ids))], complete: entries.every((entry) => entry.complete) }
        : { key, kind: 'unknown', complete: false }
    }
    if (['unique', 'uniquefoil'].includes(context.rarity)) {
      const entries = uniqueEntries(name)
      if (!entries.length) return { key, kind: 'unknown', complete: false }
      return { key, kind: 'unique', ids: [...new Set(entries.flatMap((entry) => entry.ids))], complete: entries.length > 0 && entries.every((entry) => entry.complete) }
    }
    const base = data.bases.find((entry) => entry.name === name)
    if (!base) return { key, kind: 'unknown', complete: false }
    return { key, kind: 'base', ids: context.rarity === 'normal' ? base.ids.filter((id) => /^(implicit|skill)\./.test(id)) : base.ids,
      tierPoolKeys: base.tierPool ? [base.tierPool] : [], complete: base.complete }
  }
  const entries = (['unique', 'uniquefoil'].includes(context.rarity) ? data.uniques : data.bases)
    .filter((entry) => marketCategoryIncludes(context.category, entry.category))
  return entries.length ? { key, kind: 'category', ids: [...new Set(entries.flatMap((entry) => entry.ids))].filter((id) => context.rarity !== 'normal' || /^(implicit|skill)\./.test(id)),
    tierPoolKeys: [...new Set(entries.flatMap((entry) => entry.tierPool ? [entry.tierPool] : []))], complete: entries.every((entry) => entry.complete) }
    : { key, kind: 'unknown', complete: false }
}

export function scopeMarketStatCandidates(candidates: readonly OfficialMarketCandidate[], scope: ResolvedMarketStatScope,
  all = false): OfficialMarketCandidate[] {
  if (all || !scope.ids) return [...candidates]
  const ids = new Set(scope.ids)
  return candidates.filter((candidate) => ids.has(String(candidate.value)))
}
