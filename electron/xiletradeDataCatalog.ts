import { createHash } from 'node:crypto'
import { resolveXiletradeStatId, type XiletradeStatRule } from './xiletradeStatRules.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { LibraryModifierGroup, LibraryTextLocale } from '../src/types/market.js'
import { modifierTextLocale, parseTierAnnotations, type CanonicalStatMatch, type XiletradeParsingRule } from './xiletradeItemParser.js'

export type XiletradeLocale = 'en-US' | 'zh-CN' | 'zh-TW' | 'ko-KR'

export interface XiletradeFilterEntry {
  id: string
  text: string
  type: string
  part?: string
  option?: { options?: Array<{ id: string | number; text: string }> }
}

export interface XiletradeCatalog {
  locale: XiletradeLocale
  upstreamCommit: string
  entries: XiletradeFilterEntry[]
  rules: XiletradeParsingRule[]
  statRules?: XiletradeStatRule
  bases?: XiletradeBaseEntry[]
  words?: XiletradeWordEntry[]
  items?: XiletradeItemGroup[]
  itemClasses?: XiletradeItemClassEntry[]
  mods?: Array<Record<string, unknown>>
  currencies?: XiletradeCurrencyEntry[]
}

export interface XiletradeBaseEntry {
  id: string
  name_en: string
  name: string
  id_class?: number
  inherits_from?: string
}

export interface XiletradeWordEntry { id?: string | number; name_en: string; name: string }
export interface XiletradeItemEntry { type: string; text?: string; name?: string; flags?: { unique?: boolean } }
export interface XiletradeItemGroup { id: string; label?: string; entries: XiletradeItemEntry[] }
export interface XiletradeItemClassEntry { id: number; id_origin: string; name: string; name_en: string }
export interface XiletradeCurrencyEntry {
  id: string
  text: string
  name_en?: string
  name?: string
  groupId?: string
  image?: string
  [key: string]: unknown
}

export interface XiletradeItemContextInput {
  itemClass?: string
  /** Stable Xiletrade ItemClassTwo id_origin, retained across localization. */
  itemClassOrigin?: string
  tradeCategory?: string
  rarity?: string
  name?: string
  baseType?: string
  identified?: boolean
  exchangeCurrency?: boolean
  foilVariant?: boolean
  unidentified?: boolean
  uncutGem?: boolean
  area?: boolean
}

export interface XiletradeItemFlags {
  unique: boolean
  normal: boolean
  currency: boolean
  divcard: boolean
  foilVariant: boolean
  unidentified: boolean
  map: boolean
  mapFragment: boolean
  miscMapItems: boolean
  capturedBeast: boolean
  watchstone: boolean
  invitation: boolean
  chargedCompass: boolean
  voidstone: boolean
  logbook: boolean
  exchangeCurrency: boolean
  incubator: boolean
  wombgift: boolean
  weapon: boolean
  armourPiece: boolean
  shield: boolean
  jewel: boolean
  flask: boolean
  charm: boolean
  amulet: boolean
  tablet: boolean
  waystone: boolean
  gems: boolean
  uncutGem: boolean
  area: boolean
  /** PoE2 wand/staff/sceptre branch forced by FormViewModel. */
  skillWeapon: boolean
  /** ItemState.SpecialBase branch forced by FormViewModel. */
  specialBase: boolean
  byType: boolean
  byBase: boolean
  useItemLevel: boolean
}

/**
 * Query routing reproduced from Xiletrade's ItemFlag and JsonDataTwoFactory.
 * This is deliberately a closed set: a new game item class must be added from
 * the upstream rule before it can change query shape.
 */
export interface XiletradeItemQueryRouting {
  tradeCategory?: string
  unique: boolean
  normal: boolean
  currency: boolean
  divcard: boolean
  foilVariant: boolean
  unidentified: boolean
  map: boolean
  mapFragment: boolean
  miscMapItems: boolean
  capturedBeast: boolean
  watchstone: boolean
  invitation: boolean
  chargedCompass: boolean
  voidstone: boolean
  logbook: boolean
  exchangeCurrency: boolean
  incubator: boolean
  wombgift: boolean
  weapon: boolean
  armourPiece: boolean
  shield: boolean
  jewel: boolean
  flask: boolean
  charm: boolean
  amulet: boolean
  tablet: boolean
  waystone: boolean
  gems: boolean
  uncutGem: boolean
  area: boolean
  /** PoE2 wand/staff/sceptre branch forced by FormViewModel. */
  skillWeapon: boolean
  /** ItemState.SpecialBase branch forced by FormViewModel. */
  specialBase: boolean
  byType: boolean
  byBase: boolean
  useItemLevel: boolean
}

export interface XiletradeItemContext extends XiletradeItemContextInput {
  canonicalName: string
  canonicalBaseType: string
  flags: XiletradeItemFlags
}

export interface XiletradeCatalogBundle {
  display: XiletradeCatalog
  canonical: XiletradeCatalog
}

interface Manifest {
  statRulesSha256?: string
  schemaVersion: number
  upstreamCommit: string
}

const localeMap: Record<LibraryTextLocale, XiletradeLocale> = {
  en: 'en-US',
  'zh-CN': 'zh-CN',
  'zh-TW': 'zh-TW',
  'ko-KR': 'ko-KR',
  unknown: 'en-US',
}

function parseJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as T
}

function normalizeSpace(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/\[([^\]|]*\|)?([^\]]+)\]/g, '$2')
    .replace(/[ \t\u3000]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim()
}

function templateKind(value: string): string {
  return value
    .replace(/[-+]?\d+(?:\.\d+)?/g, '#')
    .replace(/\+(?=#)/g, '')
    .toLocaleLowerCase()
}

/**
 * Xiletrade's ModInfo keeps the plus sign and replaces only the numeric
 * token with '#'. The distinction matters for entries that contain both a
 * rolled value and a fixed numeric value.
 */
function upstreamModifierPattern(value: string): string {
  return value.toLocaleLowerCase()
}

function decimalNoPlusTokens(value: string): string[] {
  return [...value.matchAll(/-?\d+(?:\.\d+)?/g)].map((match) => match[0])
}

function replaceDecimalNoPlusTokens(value: string, replace: (token: string, index: number) => string): string {
  let index = 0
  return value.replace(/-?\d+(?:\.\d+)?/g, (token) => replace(token, index++))
}

/**
 * Mirrors ModInfo's candidate order in the upstream parser. The first
 * pattern replaces every number. When all numbers are distinct, the parser
 * also tries each one as a fixed value so entries such as "+# to 5" remain
 * distinguishable from "5 to +#".
 */
function upstreamModifierPatterns(value: string): string[] {
  const tokens = decimalNoPlusTokens(value)
  if (!tokens.length) return [upstreamModifierPattern(value)]

  const patterns = [value, replaceDecimalNoPlusTokens(value, () => '#')]
  if (new Set(tokens).size === tokens.length) {
    for (let selected = 0; selected < tokens.length; selected += 1) {
      patterns.push(replaceDecimalNoPlusTokens(value, (_token, index) => index === selected ? '#' : tokens[index]))
    }
  }
  return [...new Set(patterns.map(upstreamModifierPattern))]
}

function levenshteinDistance(left: string, right: string): number {
  if (left === right) return 0
  if (!left.length) return right.length
  if (!right.length) return left.length

  let previous = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row]
    for (let column = 1; column <= right.length; column += 1) {
      const substitution = previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1)
      current[column] = Math.min(current[column - 1] + 1, previous[column] + 1, substitution)
    }
    previous = current
  }
  return previous[right.length]
}

// Only '#' slots are rolls. Literal numbers can occur before or after
// the roll and their positions can change between the two languages.
function extractRolls(source: string, displayTemplate: string): string[] {
  const values = [...source.matchAll(/[-+]?\d+(?:\.\d+)?/g)]
    .map(([value]) => value)
  const tokens = displayTemplate.match(/#|[-+]?\d+(?:\.\d+)?/g) || []
  if (tokens.length !== values.length) return values
  return values.filter((_, index) => tokens[index] === '#')
}

function fillTemplate(template: string, values: string[], preservePlus = false): string {
  const sourceValues = values.map((value) => {
    return preservePlus && value.startsWith('+') ? '+' + Number(value) : String(Number(value))
  })
  let index = 0
  return template.replace(/#/g, (placeholder, offset) => {
    let current = sourceValues[index++]
    if (current == null) return placeholder
    if ((template[offset - 1] === '+' || template[offset - 1] === '-') && current.startsWith(template[offset - 1])) {
      current = current.slice(1)
    }
    return current
  })
}

function scopeFor(group: LibraryModifierGroup): string {
  return group === 'rune' ? 'rune' : group === 'enchant' ? 'enchant' : group === 'implicit' ? 'implicit' : 'explicit'
}

// General101_increased and General102_reduced are paired by position in
// Xiletrade's four localized resource files. Both directions are supported.
const oppositeTerms: Record<XiletradeLocale, readonly [string, string][]> = {
  'en-US': [['reduced', 'increased'], ['less', 'more'], ['Lose', 'Gain'], ['slower', 'faster']],
  'zh-CN': [['降低', '提高'], ['缩短', '延长'], ['减少', '增加'], ['减慢', '加快']],
  'zh-TW': [['減少', '增加'], ['更少', '更多'], ['減緩', '加速']],
  'ko-KR': [['감소', '증가'], ['감폭', '증폭'], ['상실', '획득'], ['느리게', '빠르게']],
}

function oppositeKinds(kind: string, locale: XiletradeLocale): string[] {
  const variants: string[] = []
  for (const pair of oppositeTerms[locale]) {
    for (const [from, to] of [pair, [pair[1], pair[0]]]) {
      if (kind.includes(from.toLowerCase())) variants.push(kind.split(from.toLowerCase()).join(to.toLowerCase()))
    }
  }
  return variants
}

function applyRule(kind: string, rules: XiletradeParsingRule[]): string {
  for (const rule of rules) {
    if (rule.disabled || !rule.old || !rule.new) continue
    const old = rule.old
    if (rule.replace === 'equals' && kind === old) return rule.new
    if (rule.replace === 'contains' && kind.includes(old)) return kind.split(old).join(rule.new)
  }
  return kind
}

function localCandidateKinds(kind: string, context: XiletradeItemContext, locale: XiletradeLocale): string[] {
  const { flags, tradeCategory } = context
  if (!flags.weapon && !flags.armourPiece) return [kind]
  const suffixes = {
    'zh-CN': [' (区域)', ' (护盾)', ' (长杖)'],
    'zh-TW': [' (部分)', ' (護盾)', ' (法杖)'],
    'ko-KR': ['(특정)', '(방패)', '(지팡이)'],
    'en-US': [' (local)', ' (shields)', ' (staves)'],
  }[locale]
  const suffix = flags.shield ? suffixes[1] : tradeCategory === 'weapon.staff' ? suffixes[2] : undefined
  const kinds = [kind + suffixes[0], kind]
  if (suffix) kinds.unshift(kind + suffix, kind.replace('#%', '+#%') + suffix)
  return kinds
}

function normalizedKey(value: string | undefined): string {
  return normalizeSpace(value || '').toLocaleLowerCase()
}

const ITEM_CLASS_CATEGORIES: Record<string, string> = {
  // ItemFlag.GetItemCategoryApi()
  sceptres: 'weapon.sceptre', sceptre: 'weapon.sceptre', quarterstaves: 'weapon.warstaff', quarterstaff: 'weapon.warstaff',
  warstaves: 'weapon.warstaff', warstaff: 'weapon.warstaff', staves: 'weapon.staff', stave: 'weapon.staff', wands: 'weapon.wand', wand: 'weapon.wand',
  spears: 'weapon.spear', 'thrusting one hand swords': 'weapon.rapier', 'one hand swords': 'weapon.onesword',
  'one hand axes': 'weapon.oneaxe', 'one hand maces': 'weapon.onemace', 'two hand axes': 'weapon.twoaxe',
  'two hand maces': 'weapon.twomace', 'two hand swords': 'weapon.twosword', claws: 'weapon.claw',
  'rune daggers': 'weapon.runedagger', daggers: 'weapon.basedagger', bows: 'weapon.bow',
  'fishing rods': 'weapon.rod', crossbows: 'weapon.crossbow', traps: 'weapon.trap', flails: 'weapon.flail',
  talismans: 'weapon.talisman', weapon: 'weapon',
  'body armours': 'armour.chest', helmets: 'armour.helmet', boots: 'armour.boots', gloves: 'armour.gloves',
  shields: 'armour.shield', shield: 'armour.shield', bucklers: 'armour.buckler', foci: 'armour.focus', focus: 'armour.focus', quivers: 'armour.quiver', armour: 'armour',
  amulets: 'accessory.amulet', rings: 'accessory.ring', belts: 'accessory.belt', trinkets: 'accessory.trinket',
  tablet: 'map.tablet', waystones: 'map.waystone', 'trial coins': 'map.barya', chart: 'chart', 'map fragment': 'map.fragment', 'map fragments': 'map.fragment', maps: 'map', map: 'map',
  'cluster jewel': 'jewel.cluster', 'abyss jewels': 'jewel', 'abyss jewel': 'jewel', jewels: 'jewel', jewel: 'jewel', 'divination card': 'card', 'divination cards': 'card', memories: 'memoryline', memoryline: 'memoryline',
  'captured beast': 'monster.beast', 'captured beasts': 'monster.beast',
  flasks: 'flask', flask: 'flask', 'utility flasks': 'flask', 'life flasks': 'flask', 'mana flasks': 'flask', 'hybrid flasks': 'flask',
  gems: 'gem', 'skill gems': 'gem', 'support gems': 'gem', sentinel: 'sentinel', tinctures: 'tincture', tincture: 'tincture',
  relics: 'sanctum.relic', 'sanctum relic': 'sanctum.relic', 'sanctum research': 'sanctum.research', corpses: 'corpse', corpse: 'corpse',
  graft: 'graft', wombgift: 'wombgift', blueprints: 'heistmission.blueprint', contracts: 'heistmission.contract',
  pieces: 'currency.piece', currency: 'currency', 'stackable currency': 'currency',
  // Xiletrade intentionally returns an empty category for these classes.
  'embers of the allflame': '', allflame: '', 'metamorph samples': '', chronicle: '', 'filled coffin': '', 'facetor lens': '', rune: '',
  'charged compass': '', incubators: '', 'small relics': '', 'medium relics': '', 'large relics': '', 'sanctified relics': '',
  breachstones: '', shards: '', 'shard hearts': '', 'quest items': '', 'heist gear': '', 'heist tools': '', 'heist cloaks': '',
  'heist brooches': '', 'heist targets': '', 'incursion items': '', leaguestones: '', gold: '', idols: '', 'hidden items': '',
  'atlas upgrade items': '', 'misc map items': '', 'expedition logbooks': '', 'expedition logbook': '', logbook: '', charms: '', charm: '', ultimatum: '', 'inscribed ultimatum': '',
  'uncut gem': '', 'uncut gems': '', 'uncut skill gem': '', 'uncut skill gems': '', 'uncut support gem': '', 'uncut support gems': '', 'uncut spirit gem': '', 'uncut spirit gems': '',
  omen: '', socketable: '', 'delve stackable socketable currency': '', 'pinnacle keys': '', 'vault keys': '', 'mercenary warrant': '', 'mercenary warrants': '',
}

const LOCALIZED_ITEM_CLASS_CATEGORIES: Record<string, string> = {
  武器: 'weapon', weapon: 'weapon', 护甲: 'armour.chest', 護甲: 'armour.chest',
  法杖: 'weapon.wand', 魔杖: 'weapon.wand', 长杖: 'weapon.staff', 長杖: 'weapon.staff',
  权杖: 'weapon.sceptre', 權杖: 'weapon.sceptre', 节杖: 'weapon.warstaff', 弓: 'weapon.bow', 弩: 'weapon.crossbow',
  战弩: 'weapon.crossbow', 矛: 'weapon.spear', 战矛: 'weapon.spear', 长矛: 'weapon.spear', 長矛: 'weapon.spear', 匕首: 'weapon.basedagger',
  符文匕首: 'weapon.runedagger', 爪: 'weapon.claw', 连枷: 'weapon.flail', 連枷: 'weapon.flail',
  剑: 'weapon.onesword', 劍: 'weapon.onesword', 斧: 'weapon.oneaxe', 锤: 'weapon.onemace', 錘: 'weapon.onemace',
  头盔: 'armour.helmet', 頭盔: 'armour.helmet', 头部: 'armour.helmet', 手套: 'armour.gloves', 鞋子: 'armour.boots', 鞋: 'armour.boots',
  盾牌: 'armour.shield', 盾: 'armour.shield', 轻盾: 'armour.buckler', 法器: 'armour.focus', 箭袋: 'armour.quiver',
  项链: 'accessory.amulet', 項鍊: 'accessory.amulet', 戒指: 'accessory.ring', 腰带: 'accessory.belt', 腰帶: 'accessory.belt',
  珠宝: 'jewel', 珠寶: 'jewel', 深渊珠宝: 'jewel', 深淵珠寶: 'jewel', 灵柩: 'corpse', 近卫: 'sentinel', 酊剂: 'tincture', 遗物: 'sanctum.relic',
  药剂: 'flask', 藥劑: 'flask', 功能药剂: 'flask', 生命药剂: 'flask', 魔力药剂: 'flask',
  短杖: 'weapon.sceptre', 战杖: 'weapon.warstaff', 魔符: 'weapon.talisman',
  技能宝石: 'gem', 辅助宝石: 'gem', 辅助技能宝石: 'gem', 灵魂宝石: 'gem',
  引路石: 'map.waystone', 碑牌: 'map.tablet', 地图: 'map', 异界地图: 'map.waystone', 地圖: 'map', 異界地圖: 'map.waystone', 地图碎片: 'map.fragment', 地圖碎片: 'map.fragment', 海图: 'chart', 海圖: 'chart', 卡片: 'card',
  禁域研究: 'sanctum.research', 咒符: '', 护符: '', 護符: '', 不灭余烬: '', 灾变样本: '',
  异界升级物品: '', 異界升級物品: '', 裂隙之石: '', 先祖秘藏日志: '', omen: '', socketable: '', 宝库钥匙: '',
  货币: 'currency', 貨幣: 'currency',
}

/**
 * ItemClassTwo is the stable class vocabulary used by Xiletrade. The text in
 * Item Class is localized and can change, while id_origin is the value that
 * survives localization and is used by the upstream flag logic.
 */
const ITEM_CLASS_ORIGIN_CATEGORIES: Record<string, string> = {
  LifeFlask: 'flask', ManaFlask: 'flask', Currency: 'currency',
  Amulet: 'accessory.amulet', Ring: 'accessory.ring', Belt: 'accessory.belt', Trinket: 'accessory.trinket',
  Claw: 'weapon.claw', Dagger: 'weapon.basedagger', Wand: 'weapon.wand', Sceptre: 'weapon.sceptre',
  Staff: 'weapon.staff', Warstaff: 'weapon.warstaff', 'One Hand Sword': 'weapon.onesword',
  'Two Hand Sword': 'weapon.twosword', 'One Hand Axe': 'weapon.oneaxe', 'Two Hand Axe': 'weapon.twoaxe',
  'One Hand Mace': 'weapon.onemace', 'Two Hand Mace': 'weapon.twomace', Spear: 'weapon.spear',
  Bow: 'weapon.bow', Crossbow: 'weapon.crossbow', FishingRod: 'weapon.rod', TrapTool: 'weapon.trap',
  Flail: 'weapon.flail', Talisman: 'weapon.talisman', Quiver: 'armour.quiver',
  'Body Armour': 'armour.chest', Helmet: 'armour.helmet', Boots: 'armour.boots', Gloves: 'armour.gloves',
  Shield: 'armour.shield', Buckler: 'armour.buckler', Focus: 'armour.focus',
  Tablet: 'map.tablet', TowerAugmentation: 'map.tablet', Map: 'map.waystone', TrialCoins: 'map.barya', ItemisedSanctum: 'map.barya', Chart: 'chart', MapFragment: 'map.fragment',
  HeistContract: 'heistmission.contract', HeistBlueprint: 'heistmission.blueprint',
  Jewel: 'jewel', AbyssJewel: 'jewel', DivinationCard: 'card', MemoryLine: 'memoryline',
  Flask: 'flask', 'Active Skill Gem': 'gem', 'Support Skill Gem': 'gem', SentinelDrone: 'sentinel',
  Tincture: 'tincture', Relic: 'sanctum.relic', SanctumSpecialRelic: 'sanctum.relic',
  SanctumResearch: 'sanctum.research', Wombgift: 'wombgift', BrequelFruit: 'wombgift', Graft: 'graft',
  Pieces: 'currency.piece', UniqueFragment: 'currency.piece', StackableCurrency: 'currency',
  UtilityFlask: 'flask',
  // These classes intentionally have no category in ItemFlag.GetItemCategoryApi.
  MercenaryWarrant: '', MiscMapItem: '', UltimatumKey: '', ExpeditionLogbook: '',
  Expedition2Logbooks: '', Charm: '', Omen: '', UncutSkillGemStackable: '',
  UncutSupportGemStackable: '', UncutReservationGemStackable: '', VaultKey: '', PinnacleKeyStackable: '',
  AtlasUpgradeItem: '', Incubator: '', Breachstone: '', SmallRelic: '', MediumRelic: '', LargeRelic: '',
  DelveSocketableCurrency: '', DelveStackableSocketableCurrency: '', UniqueShard: '', UniqueShardBase: '',
  QuestItem: '', Leaguestone: '', PantheonSoul: '', IncursionItem: '', HiddenItem: '',
  HeistEquipmentWeapon: '', HeistEquipmentTool: '', HeistEquipmentUtility: '', HeistEquipmentReward: '',
  HeistObjective: '', ArchnemesisMod: '', InstanceLocalItem: '', HideoutDoodad: '', Microtransaction: '',
  SanctifiedRelic: '', SoulCore: '', IncursionArm: '', IncursionLeg: '', DONOTUSE5: '',
}

// ItemClassTwo has one known data error in the upstream payload: its
// UtilityFlask row is labelled "Charms". ItemFlag does not use that payload
// for the class checks; it compares the localized resource strings instead.
// Resolve those resource strings first so the stable origin cannot inherit the
// wrong class from the display data.
const ITEM_CLASS_RESOURCE_ORIGIN_ALIASES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['Charm', ['Charms', '咒符', '护符', '護符', '부적']],
  ['UtilityFlask', ['Utility Flasks', '功能药剂', '功能藥劑', '특수 플라스크']],
  ['TowerAugmentation', ['Tablet', '碑牌', '面板', '서판']],
  ['Map', ['Waystones', '换界石', '換界石', '경로석', '异界地图', '異界地圖']],
  ['ExpeditionLogbook', ['Expedition Logbooks', '先祖秘藏日志', '探险日志', '探險日誌', '탐험 일지']],
  ['Active Skill Gem', ['Skill Gems', '技能宝石', '技能寶石', '스킬 젬']],
  ['Support Skill Gem', ['Support Gems', '辅助宝石', '輔助寶石', '보조 젬']],
  ['Tincture', ['Tinctures', '酊剂', '萃取物', '팅크']],
  ['Graft', ['Grafts', '嫁接物', '接肢', '기생체']],
  ['BrequelFruit', ['Wombgifts', '孕育赠礼', '胎贈', '생명의 결실']],
  ['ItemisedSanctum', ['Trial Coins', '试炼代币', '試煉代幣', '시련 주화']],
  ['SentinelDrone', ['Sentinels', '近卫', '守望号令', '守望號令', '파수꾼']],
  ['SanctumResearch', ['Sanctum Research', '禁域研究', '聖域研究', '성역 연구']],
  ['MemoryLine', ['Memories', '记忆', '記憶']],
]

function itemClassOriginFromCatalog(bundle: XiletradeCatalogBundle, value: string | undefined): string | undefined {
  const key = normalizedKey(value)
  if (!key) return undefined
  const resourceAlias = ITEM_CLASS_RESOURCE_ORIGIN_ALIASES.find(([, aliases]) => aliases.some((alias) => normalizedKey(alias) === key))
  if (resourceAlias) return resourceAlias[0]
  for (const catalog of [bundle.display, bundle.canonical]) {
    const entry = catalog.itemClasses?.find((candidate) => (
      normalizedKey(candidate.id_origin) === key
      || normalizedKey(candidate.name) === key
      || normalizedKey(candidate.name_en) === key
    ))
    if (entry) return entry.id_origin
  }
  return undefined
}

function categoryFromItemClassOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined
  const key = Object.keys(ITEM_CLASS_ORIGIN_CATEGORIES).find((candidate) => normalizedKey(candidate) === normalizedKey(value))
  return key ? ITEM_CLASS_ORIGIN_CATEGORIES[key] : undefined
}

function categoryFromItemClass(value: string | undefined, itemClassOrigin?: string): string | undefined {
  const key = normalizedKey(value)
  const originCategory = categoryFromItemClassOrigin(itemClassOrigin)
  if (originCategory !== undefined) return originCategory
  if (Object.prototype.hasOwnProperty.call(ITEM_CLASS_CATEGORIES, key)) return ITEM_CLASS_CATEGORIES[key]
  if (Object.prototype.hasOwnProperty.call(LOCALIZED_ITEM_CLASS_CATEGORIES, key)) return LOCALIZED_ITEM_CLASS_CATEGORIES[key]

  // ItemFlag uses StartWith/Contain for its resource-backed class checks.
  // Keep that behavior for harmless suffixes while avoiding broad substring
  // guesses that could classify an unrelated class.
  const noCategoryPrefixes = [
    'atlas upgrade items', 'misc map items', 'delve stackable socketable currency', 'expedition logbooks', 'logbook',
    'chronicle', 'filled coffin', 'facetor lens', 'rune', 'charged compass', 'incubators', 'small relics', 'medium relics',
    'large relics', 'sanctified relics', 'breachstones', 'shards', 'shard hearts', 'quest items', 'heist gear', 'heist tools',
    'heist cloaks', 'heist brooches', 'heist targets', 'incursion items', 'leaguestones', 'gold', 'idols', 'hidden items',
    'charms', 'charm', 'ultimatum', 'inscribed ultimatum', 'uncut gem', 'uncut gems', 'omen', 'socketable',
    'pinnacle keys', 'vault keys', 'mercenary warrant', 'mercenary warrants', 'embers of the allflame', 'allflame', 'metamorph samples', '未切割',
    '异界升级物品', '異界升級物品', '裂隙之石', '先祖秘藏日志', '咒符', '护符', '護符', '不灭余烬', '灾变样本', '宝库钥匙',
  ]
  if (noCategoryPrefixes.some((prefix) => key === prefix || key.startsWith(`${prefix} `))) return ''

  const startsWith: Array<[string, string]> = [
    ['body armours', 'armour.chest'], ['helmets', 'armour.helmet'], ['boots', 'armour.boots'], ['gloves', 'armour.gloves'],
    ['shields', 'armour.shield'], ['bucklers', 'armour.buckler'], ['foci', 'armour.focus'], ['quivers', 'armour.quiver'],
    ['amulets', 'accessory.amulet'], ['rings', 'accessory.ring'], ['belts', 'accessory.belt'], ['trinkets', 'accessory.trinket'],
    ['sceptres', 'weapon.sceptre'], ['quarterstaves', 'weapon.warstaff'], ['warstaves', 'weapon.warstaff'], ['staves', 'weapon.staff'],
    ['wands', 'weapon.wand'], ['spears', 'weapon.spear'], ['bows', 'weapon.bow'], ['crossbows', 'weapon.crossbow'],
    ['flails', 'weapon.flail'], ['daggers', 'weapon.basedagger'], ['rune daggers', 'weapon.runedagger'], ['claws', 'weapon.claw'],
    ['fishing rods', 'weapon.rod'], ['traps', 'weapon.trap'], ['thrusting one hand swords', 'weapon.rapier'],
    ['one hand swords', 'weapon.onesword'], ['two hand swords', 'weapon.twosword'], ['one hand axes', 'weapon.oneaxe'],
    ['two hand axes', 'weapon.twoaxe'], ['one hand maces', 'weapon.onemace'], ['two hand maces', 'weapon.twomace'],
    ['cluster jewel', 'jewel.cluster'], ['jewels', 'jewel'], ['map fragments', 'map.fragment'], ['maps', 'map'],
    ['tablet', 'map.tablet'], ['waystones', 'map.waystone'], ['blueprints', 'heistmission.blueprint'], ['contracts', 'heistmission.contract'],
    ['pieces', 'currency.piece'], ['stackable currency', 'currency'], ['utility flasks', 'flask'], ['life flasks', 'flask'],
    ['mana flasks', 'flask'], ['hybrid flasks', 'flask'], ['flasks', 'flask'], ['tinctures', 'tincture'], ['relics', 'sanctum.relic'],
    ['sanctum research', 'sanctum.research'], ['corpses', 'corpse'], ['sentinel', 'sentinel'], ['grafts', 'graft'], ['wombgifts', 'wombgift'],
  ]
  const startsWithMatch = startsWith.find(([prefix]) => key === prefix || key.startsWith(`${prefix} `))
  if (startsWithMatch) return startsWithMatch[1]

  const contains: Array<[string, string]> = [
    ['captured beast', 'monster.beast'], ['memory', 'memoryline'], ['abyss jewel', 'jewel'],
    ['utility flask', 'flask'], ['life flask', 'flask'], ['mana flask', 'flask'], ['hybrid flask', 'flask'],
  ]
  const containsMatch = contains.find(([part]) => key.includes(part))
  if (containsMatch) return containsMatch[1]
  return undefined
}

const AREA_CLASSES = new Set([
  'chronicle', 'ultimatum', 'inscribed ultimatum', 'logbook', 'expedition logbooks', 'sanctum research', 'trial coins', 'mirrored tablet',
  '禁域研究', '聖域研究', '先祖秘藏日志', '探险日志', '探險日誌',
])
const UNCUT_GEM_CLASSES = new Set([
  'uncut gem', 'uncut gems', 'uncut skill gem', 'uncut skill gems', 'uncut support gem', 'uncut support gems',
  'uncut spirit gem', 'uncut spirit gems',
])
// Xiletrade marks these named bases as special even when their item rarity
// would otherwise use the category-only path.
const SPECIAL_BASE_TYPES = new Set([
  'stygian vise', 'crystal belt', 'sacrificial garb', 'basemetal treads', 'darksteel treads',
  'brimstone treads', 'cloudwhisper boots', 'windbreak boots', 'stormrider boots', 'duskwalk slippers',
  'nightwind slippers', 'dreamquest slippers', 'taxing gauntlets', 'gruelling gauntlets',
  'debilitation gauntlets', 'spiked gloves', 'gauche gloves', 'southswing gloves', 'gripped gloves',
  'sinistral gloves', 'leyline gloves', 'aetherwind gloves', 'fingerless silk gloves',
  'nexus gloves', "apothecary's gloves", 'sorrow mask', 'atonement mask', 'penitent mask', 'imp crown', 'demon crown',
  'bone helmet', 'archdemon crown', 'gale crown', 'winter crown', 'blizzard crown',
  'exothermic tower shield', 'magmatic tower shield', 'heat-attuned tower shield', 'endothermic buckler',
  'polar buckler', 'cold-attuned buckler', 'exhausting spirit shield', 'subsuming spirit shield',
  'transfer-attuned spirit shield', 'oscillating sceptre', 'stabilising sceptre', 'alternating sceptre',
  'flare mace', 'crack mace', 'boom mace', 'blunt force condenser', 'crushing force magnifier',
  'impact force propagator', 'maltreatment axe', 'disapprobation axe', 'psychotic axe', 'vaal axe',
  'apex cleaver', 'fleshripper', 'fickle spiritblade', 'capricious spiritblade', 'anarchic spiritblade',
  'rebuking blade', 'blasting blade', 'banishing blade', 'exquisite blade', 'hedron bow', 'foundry bow',
  'solarine bow', 'shadow fangs', 'malign fangs', 'void fangs', 'hollowpoint dagger',
  'pressurised dagger', 'pneumatic dagger', 'flickerflame blade', 'flashfire blade', 'infernal blade',
  'transformer staff', 'reciprocation staff', 'battery staff', 'capacity rod', 'potentiality rod',
  'eventuality rod', 'assembler wand', 'congregator wand', 'accumulator wand', 'convoking wand',
])

function categoryFromCurrencyGroup(groupId: string | undefined): string | undefined {
  const value = normalizedKey(groupId)
  if (!value) return undefined
  if (/waystone/u.test(value)) return 'map.waystone'
  if (/tablet/u.test(value)) return 'map.tablet'
  return undefined
}

function findCurrency(currencies: XiletradeCurrencyEntry[] | undefined, value: string | undefined): XiletradeCurrencyEntry | undefined {
  const normalized = normalizedKey(value)
  if (!normalized) return undefined
  return currencies?.find((entry) => normalizedKey(entry.text) === normalized || normalizedKey(entry.id) === normalized)
}

/** Mirrors ItemFlag.GetItemCategoryApi, ByType, ByBase, Area, and useIlvl. */
export function resolveXiletradeItemQueryRouting(input: XiletradeItemContextInput): XiletradeItemQueryRouting {
  const itemClass = normalizedKey(input.itemClass)
  // ItemFlag receives the item's base/type line here, not the unique name.
  // Keep the name as a fallback for legacy snapshots that did not retain it.
  const itemType = normalizedKey(input.baseType || input.name || '')
  const itemClassOrigin = normalizedKey(input.itemClassOrigin || input.itemClass)
  const originIs = (...values: string[]) => values.some((value) => normalizedKey(value) === itemClassOrigin)
  const itemClassCategory = categoryFromItemClass(input.itemClass, input.itemClassOrigin)
  const classStartsWith = (prefix: string) => itemClass === prefix || itemClass.startsWith(`${prefix} `)
  const waystoneByType = /(?:^|[\s(])waystone(?:\s+\(\s*tier|\b)|引路石/u.test(itemType)
  const clusterByType = /cluster jewel|集群珠宝|集群珠寶|클러스터 주얼/u.test(itemType)
  // ItemFlag.GetItemCategoryApi is the source of truth. Once an item class is
  // present, an unrecognized class has the same empty category as Xiletrade;
  // a persisted tradeCategory is only valid for legacy snapshots without a
  // parsed item class.
  const categoryCandidate = itemClass
    ? itemClassCategory ?? ''
    : itemClassOrigin
      ? categoryFromItemClassOrigin(itemClassOrigin) ?? ''
      : input.tradeCategory?.trim() || undefined
  const category = clusterByType
    ? 'jewel.cluster'
    : waystoneByType && categoryCandidate === 'map' ? 'map.waystone' : categoryCandidate
  const unique = normalizedKey(input.rarity) === 'unique'
  const normal = normalizedKey(input.rarity) === 'normal'
  const foilVariant = input.foilVariant === true || normalizedKey(input.rarity) === 'uniquefoil'
  const currency = normalizedKey(input.rarity) === 'currency'
  const unidentified = input.unidentified === true || input.identified === false || itemClass === 'unidentified'
  const mapFragment = category === 'map.fragment' || classStartsWith('map fragments') || originIs('MapFragment')
  const map = category === 'map' || itemClass === 'maps' || originIs('Map') && category !== 'map.waystone'
  const miscMapItems = classStartsWith('misc map items') || originIs('MiscMapItem')
  const divcard = category === 'card' || itemClass === 'divination card' || itemClass === 'divination cards'
    || normalizedKey(input.rarity) === 'divination card' || originIs('DivinationCard')
  const capturedBeast = category === 'monster.beast' || classStartsWith('captured beast')
  const watchstone = /watchstone|守望石/u.test(itemType)
  const invitation = /invitation|邀请|邀請/u.test(itemType)
  const chargedCompass = /charged compass|充能罗盘|充能羅盤/u.test(itemType)
  const voidstone = classStartsWith('atlas upgrade items') || classStartsWith('异界升级物品') || classStartsWith('異界升級物品')
    || /voidstone|虚空石|虛空石/u.test(itemType) || originIs('AtlasUpgradeItem')
  const logbook = classStartsWith('logbook') || classStartsWith('expedition logbooks') || classStartsWith('expedition logbook')
    || /logbook|秘藏日志|秘藏日誌|先祖秘藏日志/u.test(`${itemClass} ${itemType}`)
    || originIs('ExpeditionLogbook', 'Expedition2Logbooks')
  const incubator = /incubator|孵化器/u.test(itemType) || originIs('Incubator')
  const wombgift = category === 'wombgift' || itemClass === 'wombgifts' || /wombgift/u.test(itemType)
    || originIs('Wombgift', 'BrequelFruit')
  const weapon = /^weapon(?:\.|$)/u.test(category || '')
  const armourPiece = /^(?:armour\.(?:chest|helmet|boots|gloves|shield|buckler|focus)|armour)$/u.test(category || '')
  const shield = category === 'armour.shield' || category === 'armour.buckler'
  const jewel = /^jewel(?:\.|$)/u.test(category || '')
  const flask = category === 'flask'
    || /^(?:utility|life|mana|hybrid )?flasks?$/u.test(itemClass)
    || ['功能药剂', '生命药剂', '魔力药剂'].includes(itemClass)
    || originIs('LifeFlask', 'ManaFlask', 'Flask', 'UtilityFlask')
  const charm = classStartsWith('charm') || classStartsWith('charms') || ['咒符', '护符', '護符'].includes(itemClass)
    || originIs('Charm')
  const amulet = category === 'accessory.amulet'
  const tablet = category === 'map.tablet' || itemClass === 'tablet' || originIs('TowerAugmentation')
  const waystone = category === 'map.waystone' || itemClass === 'waystones' || itemClass === '引路石' || waystoneByType || originIs('Map')
  const uncutGem = input.uncutGem === true || UNCUT_GEM_CLASSES.has(itemClass)
    || /uncut (?:spirit|skill|support) gem|未切割/u.test(itemClass)
    || originIs('UncutSkillGemStackable', 'UncutSupportGemStackable', 'UncutReservationGemStackable')
  const gems = !uncutGem && (category === 'gem' || itemClass === 'gems' || itemClass === 'skill gems' || itemClass === 'support gems'
    || originIs('Active Skill Gem', 'Support Skill Gem'))
  const area = input.area === true || AREA_CLASSES.has(itemClass) || category === 'map.barya'
    || classStartsWith('chronicle') || classStartsWith('ultimatum') || classStartsWith('logbook')
    || classStartsWith('sanctum research') || classStartsWith('trial coins') || classStartsWith('mirrored tablet')
    || /chronicle|ultimatum|logbook|sanctum research|trial coins|mirrored tablet|编年史|编年史|终局试炼|禁域研究/u.test(itemType)
    || originIs('ExpeditionLogbook', 'Expedition2Logbooks', 'TrialCoins', 'ItemisedSanctum', 'SanctumResearch')
  const jewellery = category === 'accessory.amulet' || category === 'accessory.ring' || category === 'accessory.belt' || category === 'accessory.trinket'
  const itemSocketable = weapon || armourPiece || category === 'armour.quiver'
  const byType = jewellery || itemSocketable
  const tincture = category === 'tincture' || itemClass === 'tinctures' || itemClass === 'tincture' || itemClass === '酊剂'
  const graft = category === 'graft' || itemClass === 'grafts' || itemClass === 'graft'
  const currencyClass = classStartsWith('currency') || classStartsWith('stackable currency')
    || classStartsWith('delve stackable socketable currency') || classStartsWith('pieces')
    || classStartsWith('可堆叠通货') || classStartsWith('可堆疊通貨') || classStartsWith('片段')
    || originIs('Currency', 'StackableCurrency', 'UniqueFragment', 'Pieces', 'DelveStackableSocketableCurrency')
  const exchangeCurrency = !unidentified && !map && !waystone && !tablet && !capturedBeast && !wombgift && !incubator && !invitation
    && (input.exchangeCurrency === true
      || currencyClass)
  // FormViewModel also forces base mode for PoE2 skill weapons and the
  // named special bases list. The app only targets PoE2, so both are active.
  const skillWeapon = ['weapon.wand', 'weapon.staff', 'weapon.warstaff', 'weapon.sceptre'].includes(category || '')
  const specialBase = SPECIAL_BASE_TYPES.has(normalizedKey(input.baseType))
  const byBase = unique || foilVariant || normal || currency || map || waystone || divcard || capturedBeast || gems || flask
    || category === 'chart'
    || tincture || invitation || logbook || tablet || charm || graft || unidentified
    || skillWeapon || specialBase
  // JsonDataTwoFactory only places the common level control in ilvl for
  // weapons, armour, jewellery slots and uncut gems. Skill gems and area
  // items use their dedicated misc_filters controls instead.
  const belt = category === 'accessory.belt'
  const ring = category === 'accessory.ring'
  const quiver = category === 'armour.quiver'
  const useItemLevel = weapon || armourPiece || amulet || belt || ring || quiver || uncutGem
  return {
    tradeCategory: category,
    unique, normal, currency, divcard, foilVariant, unidentified, map, mapFragment, miscMapItems, capturedBeast,
    watchstone, invitation, chargedCompass, voidstone, logbook, exchangeCurrency, incubator, wombgift,
    weapon, armourPiece, shield, jewel, flask, charm, amulet, tablet, waystone, gems, uncutGem, area,
    skillWeapon, specialBase,
    byType, byBase, useItemLevel,
  }
}

function resolveItemContext(bundle: XiletradeCatalogBundle, input: XiletradeItemContextInput): XiletradeItemContext {
  const displayBases = bundle.display.bases || []
  const canonicalBases = bundle.canonical.bases || []
  const displayWords = bundle.display.words || []
  const canonicalWords = bundle.canonical.words || []
  const displayItems = bundle.display.items || []
  const canonicalItems = bundle.canonical.items || []
  const displayCurrency = findCurrency(bundle.display.currencies, input.baseType) || findCurrency(bundle.canonical.currencies, input.baseType)
  const canonicalCurrency = displayCurrency
    ? findCurrency(bundle.canonical.currencies, displayCurrency.id) || displayCurrency
    : undefined
  const displayBase = displayBases.find((entry) => normalizedKey(entry.name) === normalizedKey(input.baseType)
    || normalizedKey(entry.name_en) === normalizedKey(input.baseType))
  const canonicalBase = displayBase
    ? canonicalBases.find((entry) => entry.id === displayBase.id) || displayBase
    : canonicalBases.find((entry) => normalizedKey(entry.name_en) === normalizedKey(input.baseType))
  const baseItemClass = canonicalBase?.id_class == null
    ? undefined
    : bundle.canonical.itemClasses?.find((entry) => entry.id === canonicalBase.id_class)
  let canonicalName = input.name || ''
  const displayWord = displayWords.find((entry) => normalizedKey(entry.name) === normalizedKey(input.name))
  if (displayWord) {
    canonicalName = canonicalWords.find((entry) => String(entry.id) === String(displayWord.id))?.name_en || displayWord.name_en || canonicalName
  }
  let broadCategory = ''
  let canonicalItemType: string | undefined
  for (let groupIndex = 0; groupIndex < displayItems.length; groupIndex += 1) {
    const group = displayItems[groupIndex]
    const entryIndex = group.entries.findIndex((entry) => normalizedKey(entry.type) === normalizedKey(input.baseType)
      || (entry.name && normalizedKey(entry.name) === normalizedKey(input.name)))
    if (entryIndex < 0) continue
    broadCategory = group.id
    // ItemsTwo has no stable ID for ordinary base entries and its localized
    // arrays are not guaranteed to have the same order. Only use it as a
    // category source; canonical identity must come from BasesTwo or
    // CurrencyTwo. The canonical catalog itself is safe because it is the
    // same locale here.
    if (bundle.display.locale === 'en-US') {
      const canonicalEntry = canonicalItems.find((candidate) => candidate.id === group.id)?.entries[entryIndex]
      canonicalItemType = canonicalEntry?.type
      if (canonicalEntry?.name) canonicalName = canonicalEntry.name
    }
    break
  }
  const hasExplicitItemClass = Boolean(normalizedKey(input.itemClass) || normalizedKey(input.itemClassOrigin))
  const itemClassOrigin = input.itemClassOrigin
    || itemClassOriginFromCatalog(bundle, input.itemClass)
    || (!hasExplicitItemClass ? baseItemClass?.id_origin : undefined)
  const itemClassCategory = categoryFromItemClass(input.itemClass, itemClassOrigin)
  const resolvedClassCategory = itemClassCategory ?? categoryFromItemClassOrigin(itemClassOrigin)
  const groupCategory = broadCategory === 'weapon' || broadCategory === 'armour' || broadCategory === 'map'
    ? broadCategory
    : broadCategory === 'currency' ? 'currency'
      : broadCategory === 'flask' ? 'flask'
        : broadCategory === 'gem' ? 'gem'
          : broadCategory === 'jewel' ? 'jewel'
            : broadCategory === 'wombgift' ? 'wombgift' : undefined
  const canonicalBaseType = canonicalCurrency?.text || canonicalItemType || canonicalBase?.name_en || input.baseType || ''
  // This mirrors GetItemCategoryApi: an explicit item class is authoritative
  // even when Xiletrade returns an empty category for that class. For older
  // snapshots without an item class, BasesTwo.id_class is the only supported
  // base-derived source. The old base-name regex fallback was intentionally
  // removed because it could route unrelated items into the wrong category.
  const tradeCategory = hasExplicitItemClass || baseItemClass
    ? resolvedClassCategory ?? ''
    : input.tradeCategory?.trim()
      || categoryFromCurrencyGroup(canonicalCurrency?.groupId || displayCurrency?.groupId)
      || groupCategory
  // ItemState.SpecialBase and the PoE2 skill-weapon exception are evaluated
  // against the canonical base identity, including when the clipboard was
  // localized. Do not route a Chinese base using its display text.
  const routingInput = {
    ...input,
    ...(itemClassOrigin ? { itemClassOrigin } : {}),
    name: canonicalName || input.name,
    baseType: canonicalBaseType || input.baseType,
    tradeCategory,
  }
  const preliminaryRouting = resolveXiletradeItemQueryRouting(routingInput)
  const exchangeCurrency = Boolean(displayCurrency)
    && !preliminaryRouting.unidentified
    && !preliminaryRouting.map
    && !preliminaryRouting.waystone
    && !preliminaryRouting.tablet
    && !preliminaryRouting.capturedBeast
    && !preliminaryRouting.wombgift
    && !preliminaryRouting.incubator
    && !preliminaryRouting.invitation
  const routing = resolveXiletradeItemQueryRouting({ ...routingInput, exchangeCurrency })
  const flags: XiletradeItemFlags = {
    unique: routing.unique,
    normal: routing.normal,
    currency: routing.currency,
    divcard: routing.divcard,
    foilVariant: routing.foilVariant,
    unidentified: routing.unidentified,
    map: routing.map,
    mapFragment: routing.mapFragment,
    miscMapItems: routing.miscMapItems,
    capturedBeast: routing.capturedBeast,
    watchstone: routing.watchstone,
    invitation: routing.invitation,
    chargedCompass: routing.chargedCompass,
    voidstone: routing.voidstone,
    logbook: routing.logbook,
    exchangeCurrency: routing.exchangeCurrency,
    incubator: routing.incubator,
    wombgift: routing.wombgift,
    weapon: routing.weapon,
    armourPiece: routing.armourPiece,
    shield: routing.shield,
    jewel: routing.jewel,
    flask: routing.flask,
    charm: routing.charm,
    amulet: routing.amulet,
    tablet: routing.tablet,
    waystone: routing.waystone,
    gems: routing.gems,
    uncutGem: routing.uncutGem,
    area: routing.area,
    skillWeapon: routing.skillWeapon,
    specialBase: routing.specialBase,
    byType: routing.byType,
    byBase: routing.byBase,
    useItemLevel: routing.useItemLevel,
  }
  return {
    ...input,
    itemClass: input.itemClass,
    ...(itemClassOrigin ? { itemClassOrigin } : {}),
    tradeCategory: routing.tradeCategory,
    exchangeCurrency,
    canonicalName,
    canonicalBaseType,
    flags,
  }
}

/**
 * Xiletrade changes the generic pseudo "adds damage" ID to its
 * `_to_attacks` variant for weapons before looking it up in FiltersTwo.
 * Keep that distinction here so weapon price checks do not search the spell
 * version of the same pseudo stat.
 */
function selectWeaponPseudoStats(ids: string[], context: XiletradeItemContext, availableIds: ReadonlySet<string>): string[] {
  if (!context.flags.weapon) return ids
  return [...new Set(ids.map((id) => {
    if (!/^pseudo\.pseudo_adds_[a-z]+_damage$/u.test(id)) return id
    const attackId = `${id}_to_attacks`
    return availableIds.has(attackId) ? attackId : id
  }))]
}

export class XiletradeDataCatalog {
  private readonly catalogs = new Map<XiletradeLocale, XiletradeCatalog>()
  private readonly manifest: Manifest
  private readonly statRules?: XiletradeStatRule

  constructor(private readonly root: string) {
    this.manifest = parseJson<Manifest>(path.join(root, 'manifest.json'))
    if (this.manifest.schemaVersion !== 2 || !this.manifest.upstreamCommit) throw new Error('Unsupported Xiletrade data manifest')
    if (this.manifest.statRulesSha256) {
      const data = readFileSync(path.join(root, 'StatRulesTwo.json'))
      if (createHash('sha256').update(data).digest('hex') !== this.manifest.statRulesSha256) {
        throw new Error('Xiletrade StatRulesTwo.json does not match the catalog manifest')
      }
      this.statRules = JSON.parse(data.toString('utf8').replace(/^\uFEFF/, '')) as XiletradeStatRule
    }
  }

  get(locale: LibraryTextLocale | XiletradeLocale): XiletradeCatalog {
    const key = locale in localeMap ? localeMap[locale as LibraryTextLocale] : locale as XiletradeLocale
    const existing = this.catalogs.get(key)
    if (existing) return existing
    const filters = parseJson<{ result?: Array<{ entries?: XiletradeFilterEntry[] }> }>(path.join(this.root, key, 'FiltersTwo.json'))
    const parsing = parseJson<{ mods?: XiletradeParsingRule[] }>(path.join(this.root, key, 'ParsingRules.json'))
    const bases = parseJson<{ result?: Array<{ data?: XiletradeBaseEntry[] }> }>(path.join(this.root, key, 'BasesTwo.json'))
    const words = parseJson<{ result?: Array<{ data?: XiletradeWordEntry[] }> }>(path.join(this.root, key, 'WordsTwo.json'))
    const items = parseJson<{ result?: XiletradeItemGroup[] }>(path.join(this.root, key, 'ItemsTwo.json'))
    const mods = parseJson<{ result?: Array<{ data?: Array<Record<string, unknown>> }> }>(path.join(this.root, key, 'ModsTwo.json'))
    const currencies = parseJson<{ result?: Array<{ id?: string; entries?: Array<{ id?: string; text?: string; image?: string }> }> }>(path.join(this.root, key, 'CurrencyTwo.json'))
    const itemClassesFile = path.join(this.root, key, 'ItemClassTwo.json')
    const itemClasses = existsSync(itemClassesFile)
      ? parseJson<{ item_class?: XiletradeItemClassEntry[] }>(itemClassesFile).item_class
      : undefined
    const catalog = {
      locale: key,
      upstreamCommit: this.manifest.upstreamCommit,
      statRules: this.statRules,
      entries: (filters.result || []).flatMap((group) => group.entries || []),
      rules: (parsing.mods || []).filter((rule) => !rule.disabled),
      bases: (bases.result || []).flatMap((group) => group.data || []),
      words: (words.result || []).flatMap((group) => group.data || []),
      items: items.result || [],
      ...(itemClasses ? { itemClasses } : {}),
      mods: (mods.result || []).flatMap((group) => group.data || []),
      currencies: (currencies.result || []).flatMap((group) => (group.entries || []).flatMap((entry) => {
        if (!entry.id || !entry.text) return []
        return [{
          id: entry.id,
          text: entry.text,
          ...(group.id ? { groupId: group.id } : {}),
          ...(entry.image ? { image: entry.image } : {}),
        }]
      })),
    }
    this.catalogs.set(key, catalog)
    return catalog
  }

  bundle(locale: LibraryTextLocale): XiletradeCatalogBundle {
    return { display: this.get(locale), canonical: this.get('en-US') }
  }

  /** Resolves a localized base name through the stable Xiletrade base ID. */
  resolveBaseType(locale: LibraryTextLocale, value: string, options: { allowContains?: boolean } = {}): string | undefined {
    const normalized = normalizedKey(value)
    if (!normalized) return undefined
    const preferred = locale in localeMap ? localeMap[locale as LibraryTextLocale] : locale as XiletradeLocale
    const locales: XiletradeLocale[] = [preferred, 'zh-CN', 'zh-TW', 'ko-KR', 'en-US']
    const canonicalBases = this.get('en-US').bases || []
    const candidateLocales = [...new Set(locales)]
    for (const candidateLocale of candidateLocales) {
      const displayBases = this.get(candidateLocale).bases || []
      const displayBase = displayBases.find((entry) => (
        normalizedKey(entry.name) === normalized || normalizedKey(entry.name_en) === normalized
      ))
      if (!displayBase) continue
      return canonicalBases.find((entry) => entry.id === displayBase.id)?.name_en || displayBase.name_en
    }
    // ItemsTwo has no stable ID for ordinary bases and localized files can
    // have different ordering. Never translate a base by array position.
    const canonicalCurrencies = this.get('en-US').currencies || []
    for (const candidateLocale of candidateLocales) {
      const currency = findCurrency(this.get(candidateLocale).currencies, value)
      if (!currency) continue
      return canonicalCurrencies.find((entry) => entry.id === currency.id)?.text || currency.text
    }
    if (options.allowContains) {
      const canonicalById = new Map(canonicalBases.map((entry) => [entry.id, entry]))
      for (const candidateLocale of candidateLocales) {
        const displayBases = this.get(candidateLocale).bases || []
        let match: XiletradeBaseEntry | undefined
        let matchLength = 0
        for (const entry of displayBases) {
          if (!entry.name || /^Gems/u.test(entry.id)) continue
          const candidate = normalizedKey(entry.name)
          if (!candidate || entry.name.length <= matchLength || !normalized.includes(candidate)) continue
          match = entry
          matchLength = entry.name.length
        }
        if (match) return canonicalById.get(match.id)?.name_en || match.name_en
      }
    }
    return undefined
  }

  resolveItemContext(locale: LibraryTextLocale, input: XiletradeItemContextInput): XiletradeItemContext {
    return resolveItemContext(this.bundle(locale), input)
  }
}

export class XiletradeModifierMatcher {
  private readonly canonicalById = new Map<string, XiletradeFilterEntry>()
  private readonly kinds = new Map<string, XiletradeFilterEntry[]>()
  private readonly upstreamKinds = new Map<string, XiletradeFilterEntry[]>()
  private readonly displayIds: ReadonlySet<string>
  private readonly contexts = new WeakMap<XiletradeItemContextInput, XiletradeItemContext>()

  constructor(private readonly bundle: XiletradeCatalogBundle) {
    this.displayIds = new Set(bundle.display.entries.map((entry) => entry.id))
    for (const entry of bundle.canonical.entries) this.canonicalById.set(entry.id, entry)
    for (const entry of bundle.display.entries) {
      const text = normalizeSpace(entry.text)
      const kind = templateKind(text)
      const list = this.kinds.get(kind) || []
      list.push(entry)
      this.kinds.set(kind, list)

      const upstreamKind = upstreamModifierPattern(text)
      const upstreamList = this.upstreamKinds.get(upstreamKind) || []
      upstreamList.push(entry)
      this.upstreamKinds.set(upstreamKind, upstreamList)
    }
  }

  get locale(): LibraryTextLocale {
    return this.bundle.display.locale === 'en-US' ? 'en' : this.bundle.display.locale
  }

  match(source: string, group: LibraryModifierGroup, contextInput: XiletradeItemContextInput | string = {}, nextLine = '', allowFuzzy = true): CanonicalStatMatch | undefined {
    const input = typeof contextInput === 'string' ? { itemClass: contextInput } : contextInput
    let context = this.contexts.get(input)
    if (!context) {
      context = resolveItemContext(this.bundle, input)
      this.contexts.set(input, context)
    }
    const locale = this.bundle.display.locale
    const inputText = source
      .replace(/\u200b/g, '')
      .replace(/\[([^\]|]*\|)?([^\]]+)\]/g, '$2')
      .replace(/[ \t]*\r?\n[ \t]*/g, '\n')
    const keepParentheses = context.canonicalBaseType === 'Chronicle of Atzoatl'
      || /^(?:chronicle|mercenary warrants?)$/i.test(context.itemClass || '')
      || context.itemClassOrigin === 'MercenaryWarrant'
    const normalized = inputText.split('\n').map((line) => keepParentheses ? line : parseTierAnnotations(line).text).join('\n')
    if (!normalized.trim()) return undefined
    const scope = scopeFor(group)
    const lines = normalized.split('\n')
    const kinds = lines.map((line) => {
      const patterns = upstreamModifierPatterns(line)
      return patterns.find((key) => this.upstreamKinds.has(key)) || patterns[1] || patterns[0]
    })
    const kind = kinds.join('\n')
    let matchKind = kind
    let ruleChanged = false
    let valueSource = normalized
    let matches: XiletradeFilterEntry[] = []
    if (!this.upstreamKinds.has(kind)) {
      const opposite = oppositeKinds(kind, locale).find((key) => this.upstreamKinds.has(key))
      if (opposite) {
        matchKind = opposite
        valueSource = normalized.replace(/[-+]?\d+(?:\.\d+)?/g, (value) => String(-Number(value)))
      }
    }
    if (matchKind === kind && !kind.includes('\n')) {
      const exactKind = normalized.toLowerCase() === kind ? normalized : replaceDecimalNoPlusTokens(normalized, () => '#')
      const ruled = applyRule(exactKind, this.bundle.display.rules)
      ruleChanged = ruled !== exactKind
      if (ruleChanged) matchKind = upstreamModifierPattern(ruled)
    }
    for (const key of localCandidateKinds(matchKind, context, locale)) {
      matches = this.upstreamKinds.get(key) || []
      if (matches.length) break
    }
    if (!matches.length && !matchKind.includes('\n')) {
      // Trade filters accept a signed number in place of a bare '#'.
      const generic = templateKind(matchKind)
      for (const key of localCandidateKinds(generic, context, locale)) {
        matches = this.kinds.get(key) || []
        if (matches.length) break
      }
    }
    if (!matches.length && lines.length === 2) {
      const [first, next] = lines.map(upstreamModifierPattern)
      for (const key of [first + '\n' + next, kinds[0] + '\n' + next, first + '\n' + kinds[1]]) {
        matches = this.upstreamKinds.get(key) || []
        if (matches.length) break
      }
    }
    if (!matches.length && nextLine && (context.flags.unique || context.flags.map || context.rarity?.toUpperCase() === 'MAGIC')) {
      const first = templateKind(lines[0])
      const next = templateKind(parseTierAnnotations(nextLine).text)
      matches = this.bundle.display.entries.filter((entry) => {
        const template = templateKind(normalizeSpace(entry.text))
        return template.startsWith(first + '\n') && template.includes(next)
      })
    }
    const exactMatch = matches.length > 0
    if (allowFuzzy && !matches.length && !ruleChanged && !matchKind.includes('\n')) {
      const divider = context.flags.tablet ? 5 : 8
      const maxDistance = Math.max(1, Math.floor(matchKind.length / divider))
      let bestDistance = Number.POSITIVE_INFINITY
      for (const [entryText, entries] of this.upstreamKinds) {
        if (Math.abs(entryText.length - matchKind.length) > maxDistance) continue
        const distance = levenshteinDistance(entryText, matchKind)
        if (distance > maxDistance || distance >= bestDistance) continue
        bestDistance = distance
        matches = entries
      }
    }
    const values = decimalNoPlusTokens(valueSource)
    if (!ruleChanged && !matchKind.includes('\n') && values.length) {
      // The final filter lookup accepts signed rolls and literal values.
      // Unlike ModInfo's exact lookup, this also includes a leading '+'.
      // ModFilter sees the corrected template after the edit-distance pass.
      const filterText = !exactMatch && matches.length ? normalizeSpace(matches[0].text) : valueSource
      const generic = this.kinds.get(templateKind(filterText)) || []
      const signed = generic.filter((entry) => {
        const tokens = entry.text.match(/#|-?\d+(?:\.\d+)?/g) || []
        return tokens.length === values.length && tokens.every((token, i) => token === '#' || token === values[i])
      })
      if (signed.length && !matches.some((entry) => /\((?:Local|Shields|Staves|区域|护盾|长杖|部分|護盾|法杖|특정|방패|지팡이)\)$/iu.test(entry.text))) {
        matches = signed
      }
    }
    // Xiletrade chooses the first eligible entry in the first matching filter
    // group. Affix labels are kept for display and default selection.
    const counts = new Map<string, number>()
    for (const entry of matches) counts.set(entry.type, (counts.get(entry.type) || 0) + 1)
    matches = matches.filter((entry) => (!entry.part || counts.get(entry.type) === 1) && /\p{L}/u.test(entry.text))
    const ids = [...new Set(matches.flatMap((entry) => resolveXiletradeStatId(this.bundle.display.statRules, entry, context) || []))]
    if (!ids.length) return undefined
    const resolvedIds = selectWeaponPseudoStats(ids, context, this.displayIds)
    const useFirst = Boolean(this.bundle.display.statRules)
    const queryStatId = useFirst || resolvedIds.length === 1 ? resolvedIds[0] : undefined
    const selected = matches.find((entry) => entry.id === resolvedIds[0]) || matches[0]
    const canonical = this.canonicalById.get(queryStatId || selected.id)
    if (!canonical && !useFirst) return undefined

    // Xiletrade's first ID stays authoritative for the item. For a price
    // check, keep variants within that same filter group after StatRulesTwo.
    const scopedIds = resolvedIds.filter((id) => id.startsWith(`${scope}.`))
    const matchAnyCandidate = scopedIds.length > 1 && scopedIds[0] === resolvedIds[0]
      && (useFirst || (exactMatch && scopedIds.length === resolvedIds.length))
      && scopedIds.every((id) => {
        const entry = this.canonicalById.get(id)
        return entry && !id.includes('|') && entry.text === canonical?.text
      })
      && matches.every((entry) => entry.type !== scope || entry.text === selected.text)
    const candidateStatIds = matchAnyCandidate ? scopedIds : useFirst ? [resolvedIds[0]] : resolvedIds
    const rolls = extractRolls(valueSource, selected.text)
    const numericRolls = rolls.map(Number).filter(Number.isFinite)
    const slots = selected.text.split('#')
    const isRange = slots.length === 3 && slots[1].length <= 6 && !/[%\n]/.test(slots[1])
    // A joined upstream modifier uses the next line's captures. If this
    // leaves an unfilled slot, the filter has no current numeric value.
    const nextLineRolls = lines.length === 2 ? decimalNoPlusTokens(lines[1]).length : 0
    const missingSlots = nextLineRolls > 0 && slots.length - 1 > nextLineRolls
      && selected.text.split('\n')[1]?.includes('#')
    const tradeValue = missingSlots || slots.length === 1 || !numericRolls.length ? null
      : isRange && numericRolls.length === 2 ? Math.trunc((numericRolls[0] + numericRolls[1]) / 2)
        : numericRolls[0]
    return {
      ...(matchAnyCandidate ? { matchAnyCandidate } : {}),
      ...(tradeValue !== undefined ? { tradeValue } : {}),
      canonicalText: fillTemplate((canonical?.text || selected.text).replace(/ \(Local\)$/i, ''), rolls, group === 'rune'),
      queryStatId,
      candidateStatIds,
    }
  }
}

/** Keep Xiletrade's fuzzy matching within the affix's script. */
export function matchXiletradeModifier(
  matchers: readonly XiletradeModifierMatcher[],
  source: string,
  group: LibraryModifierGroup,
  context: XiletradeItemContextInput,
  nextLine = '',
  allowFuzzy = true,
): CanonicalStatMatch | undefined {
  const locale = modifierTextLocale(source, matchers[0]?.locale)
  const isSameScript = (matcher: XiletradeModifierMatcher) => matcher.locale === locale
    || (matcher.locale.startsWith('zh-') && locale.startsWith('zh-'))
  const ordered = [...matchers.filter(isSameScript), ...matchers.filter((matcher) => !isSameScript(matcher))]
  for (const matcher of ordered) {
    const match = matcher.match(source, group, context, nextLine, false)
    if (match) return { ...match, sourceLocale: isSameScript(matcher) ? matcher.locale : locale }
  }
  if (allowFuzzy) {
    for (const matcher of ordered.filter(isSameScript)) {
      const match = matcher.match(source, group, context, nextLine)
      if (match) return { ...match, sourceLocale: matcher.locale }
    }
  }
  return undefined
}
