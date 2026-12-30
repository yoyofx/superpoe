import { readFileSync, writeFileSync } from 'node:fs'
import { parseCsvRows } from '../../src/engine/itemTranslationCsv.js'
import { XiletradeDataCatalog } from '../../electron/xiletradeDataCatalog.js'
import { MarketStatPickerCatalog } from '../../electron/marketStatPickerCatalog.js'
import { buildMarketItemCatalog } from './market-item-catalog.js'
import { fileURLToPath } from 'node:url'
import { templateKind, type XiletradeFilterEntry } from '../../src/engine/xiletradeModifierMatcher.js'

const china = new Map<string, string>()
const candidates = new Map<string, Set<string>>()
const uniqueEnglishNames = new Map<string, Set<string>>()
const uniqueChineseNames = new Map<string, Set<string>>()

function addName(index: Map<string, Set<string>>, alias: string, name: string) {
  const names = index.get(alias) ?? new Set<string>()
  names.add(name)
  index.set(alias, names)
}

for (const locale of ['zh-rCN', 'zh-rTW']) {
  const categories = ['Armour', 'Accessories', 'Weapons', 'Jewels']
  if (locale === 'zh-rCN') categories.unshift('Flasks')
  for (const category of categories) {
    const file = new URL(`../../public/data/Translate/${locale}/Items_${category}.txt.csv`, import.meta.url)
    for (const [source, display] of parseCsvRows(readFileSync(file, 'utf8'))) {
      const english = source?.trim()
      const chinese = display?.trim()
      if (!english || !chinese || english === chinese) continue
      if (locale === 'zh-rCN' && !china.has(english)) china.set(english, chinese)
      addName(candidates, chinese, english)
    }
  }
  const uniquesFile = new URL(`../../public/data/Translate/${locale}/Uniques.txt.csv`, import.meta.url)
  for (const [source, display] of parseCsvRows(readFileSync(uniquesFile, 'utf8'))) {
    const english = source?.trim()
    const chinese = display?.trim()
    if (!english || !chinese) continue
    addName(uniqueEnglishNames, chinese, english)
    if (locale === 'zh-rCN') addName(uniqueChineseNames, english, chinese)
  }
}
// Use the verified ItemsTwo base names where the translation CSV is missing an alias.
for (const [english, simplified, traditional] of [
  ['Plumed Cap', '羽毛便帽', '羽毛便帽'],
  ['Iron Buckler', '锻铁轻盾', '鍛鐵輕盾'],
  ['Runemastered Iron Buckler', '符文师匠锻铁轻盾', '符煉鍛鐵輕盾'],
  ['Braced Tower Shield', '加固塔盾', '加固塔盾'],
  ['Runemastered Braced Tower Shield', '符文师匠加固塔盾', '符煉加固塔盾'],
  ['Crucible Tower Shield', '熔铸塔盾', '磨煉塔盾'],
  ['Runemastered Crucible Tower Shield', '符文师匠熔铸塔盾', '符煉磨煉塔盾'],
  ['Hardwood Targe', '硬木圆盾', '硬木圓盾'],
  ['Runemastered Hardwood Targe', '符文师匠硬木圆盾', '符煉硬木圓盾'],
  ['Fire Quiver', '火灵箭袋', '火焰箭袋'],
  ['Blunt Quiver', '钝矢箭袋', '鈍箭袋'],
] as const) {
  if (!china.has(english)) china.set(english, simplified)
  addName(candidates, simplified, english)
  addName(candidates, traditional, english)
}
const catalog = new XiletradeDataCatalog(fileURLToPath(new URL('../../public/data/xiletrade', import.meta.url)))
const { locale, upstreamCommit, entries, rules, bases, items, itemClasses } = catalog.get('en-US')
const weaponBases = new Set(items?.find(group => group.id === 'weapon')?.entries.map(({ type }) => type))
const armourBases = new Set(items?.find(group => group.id === 'armour')?.entries.map(({ type }) => type))
const accessoryBases = new Set(items?.find(group => group.id === 'accessory')?.entries.map(({ type }) => type))
const beltBases = (bases ?? []).filter(({ id, name_en }) => id.startsWith('Belts/') && accessoryBases.has(name_en))
  .map(({ name_en }) => name_en)
const armourPieceBases: string[] = []
const shieldBases: string[] = []
for (const baseType of armourBases) {
  const { armourPiece, shield } = catalog.resolveItemContext('en', { baseType }).flags
  if (armourPiece) armourPieceBases.push(baseType)
  if (shield) shieldBases.push(baseType)
}
const consumableBases = new Set(items?.find(group => group.id === 'flask')?.entries.map(({ type }) => type))
const flaskBases: string[] = []
const charmBases = new Set<string>()
// ItemsTwo groups flasks and charms together; ItemClassTwo labels charm bases as UtilityFlask.
for (const { id, name_en: name } of bases ?? []) {
  if (!consumableBases.has(name)) continue
  if (/^Flasks\/FourCharm\d+$/u.test(id)) charmBases.add(name)
  else if (/^Flasks\/FourFlask(?:Life|Mana)\d+$/u.test(id)) flaskBases.push(name)
  else continue
}
// Only pair localized names through a unique upstream base ID, never list position.
const equipmentNamesById = new Map<string, Set<string>>()
for (const { id, name_en } of bases ?? []) {
  // ItemsTwo omits some ordinary bases; BasesTwo is authoritative for base IDs.
  if (/^(?:Weapons|Armours|Amulets|Rings|Belts|Flasks|Jewels|Quivers)\//u.test(id)) {
    addName(equipmentNamesById, id, name_en)
  }
}
for (const locale of ['zh-CN', 'zh-TW'] as const) {
  for (const { id, name } of catalog.get(locale).bases ?? []) {
    const names = equipmentNamesById.get(id)
    if (!name || names?.size !== 1) continue
    const english = [...names][0]
    addName(candidates, name, english)
    if (locale === 'zh-CN' && name !== english && !china.has(english)) china.set(english, name)
  }
}
// The CSV still gives these verified aliases obsolete English names.
candidates.get('火灵箭袋')?.delete('Fire Arrow Quiver')
candidates.get('火焰箭袋')?.delete('Cured Quiver')
candidates.get('钝矢箭袋')?.delete('Blunt Arrow Quiver')
const canonical = Object.fromEntries([...candidates].flatMap(([name, matches]) => matches.size === 1 ? [[name, [...matches][0]]] : []))
const uniqueGlobal = new Map<string, string>()
for (const [alias, names] of uniqueEnglishNames) {
  if (names.size === 1) uniqueGlobal.set(alias, [...names][0])
}
const uniqueChina = new Map<string, string[]>()
for (const [name, aliases] of uniqueChineseNames) uniqueChina.set(name, [...aliases])
for (const [alias, name] of uniqueGlobal) {
  const names = uniqueChineseNames.get(name)
  if (names) uniqueChina.set(alias, [...names])
}
const uniqueItems = items?.flatMap(group => group.entries.filter(entry => entry.flags?.unique)) ?? []
// Resolve the same category and mandatory base rules as Electron at build time.
const priceCategories: Record<string, string> = {}
const forcedBases: string[] = []
const equipment = items?.filter(group => ['weapon', 'armour', 'accessory', 'jewel', 'flask'].includes(group.id)) ?? []
for (const baseType of new Set(equipment.flatMap(group => group.entries.map(entry => entry.type)))) {
  const { tradeCategory, flags } = catalog.resolveItemContext('en', { baseType, rarity: 'RARE', identified: true })
  if (tradeCategory && !charmBases.has(baseType)) priceCategories[baseType] = tradeCategory
  if (flags.byBase || charmBases.has(baseType)) forcedBases.push(baseType)
}
const uniqueBases = new Set(uniqueItems.map(entry => entry.type))
const uniqueBasesByName = new Map<string, Set<string>>()
for (const { name, type } of uniqueItems) {
  if (name) addName(uniqueBasesByName, name, type)
}
const uniqueCategories = Object.fromEntries([...uniqueBases].flatMap(baseType => {
  // A charm Search includes its name and base but has no category filter.
  if (charmBases.has(baseType)) return []
  const { tradeCategory } = catalog.resolveItemContext('en', { baseType, rarity: 'UNIQUE' })
  return tradeCategory ? [[baseType, tradeCategory]] : []
}))

const localized = (['zh-CN', 'zh-TW'] as const).map((language) => {
  const { locale, upstreamCommit, entries, rules } = catalog.get(language)
  return { locale, upstreamCommit, entries, rules, templateKeys: entries.map(({ text }) => templateKind(text)) }
})

const corruptedBloodId = 'explicit.stat_1695767482'
const geminiSurgeId = 'explicit.stat_331648983'
const twoRollUnits = new Map([[corruptedBloodId, 'seconds'], [geminiSurgeId, 'coldSurges']])
const damageRangeRules = new Map<string, { unit: string; weaponOnly?: true }>([
  ['explicit.stat_3032590688', { unit: 'attackPhysicalMinimum' }],
  ['explicit.stat_2881298780', { unit: 'physicalThornsMinimum' }],
  ['explicit.stat_674553446', { unit: 'attackChaosMinimum' }],
  ['explicit.stat_1573130764', { unit: 'attackFireMinimum' }],
  ['explicit.stat_4067062424', { unit: 'attackColdMinimum' }],
  ['explicit.stat_1754445556', { unit: 'attackLightningMinimum' }],
  ['explicit.stat_3336890334', { unit: 'localLightningMinimum', weaponOnly: true }],
  ['explicit.stat_1037193709', { unit: 'localColdMinimum', weaponOnly: true }],
  ['explicit.stat_709508406', { unit: 'localFireMinimum', weaponOnly: true }],
  ['explicit.stat_1940865751', { unit: 'localPhysicalMinimum', weaponOnly: true }],
])

function isTwoLineTemplate(kind: string) {
  const lines = kind.split('\n')
  const rolls = kind.split('#').length - 1
  return lines.length === 2 && lines.every(Boolean) && (rolls === 1 || rolls === 2)
}

function isPlainExplicitRoll(entry: XiletradeFilterEntry) {
  // Only the reviewed two-line stats can supply a second roll.
  const rolls = twoRollUnits.has(entry.id) ? 2 : 1
  const kind = templateKind(entry.text)
  return /^explicit\.stat_\d+$/.test(entry.id) && !entry.part && !entry.option?.options?.length
    && entry.text.split('#').length === rolls + 1 && kind.split('#').length === rolls + 1 && isTwoLineTemplate(kind)
}

const canonicalTwoLineIds = new Set(entries.filter(isPlainExplicitRoll).map(entry => entry.id))
const chinaTwoLineIds = new Set(localized[0].entries.filter(isPlainExplicitRoll).map(entry => entry.id))
function twoLineStats(display: readonly XiletradeFilterEntry[], english = false) {
  const idsByText = new Map<string, Set<string>>()
  const selectable = new Set<string>()
  for (const entry of display) {
    if (!entry.id.startsWith('explicit.')) continue
    const kind = templateKind(entry.text)
    if (!isTwoLineTemplate(kind)) continue
    const keys = [kind]
    // PoB writes "seconds" while the English trade template uses "second".
    if (english && entry.id === corruptedBloodId) {
      keys.push(kind.replace('# second on block,', '# seconds on block,'))
    }
    // PoB can write either singular or plural for each surge count.
    if (english && entry.id === geminiSurgeId) {
      const pluralCold = kind.replace('cold surge or', 'cold surges or')
      keys.push(pluralCold, kind.replace(/fire surge$/, 'fire surges'), pluralCold.replace(/fire surge$/, 'fire surges'))
    }
    for (const key of keys) {
      addName(idsByText, key, entry.id)
      if (isPlainExplicitRoll(entry) && canonicalTwoLineIds.has(entry.id)) selectable.add(key)
    }
  }
  return Object.fromEntries([...idsByText].map(([kind, ids]) => {
    const [id] = ids
    // Preserve collisions in the index so a known compound never falls back to a fragment.
    return [kind, ids.size === 1 && selectable.has(kind)
      ? { id, china: chinaTwoLineIds.has(id), unit: twoRollUnits.get(id) }
      : null]
  }))
}

function damageRangeStats() {
  const isDamageRoll = (entry: XiletradeFilterEntry) => damageRangeRules.has(entry.id) && !entry.part
    && !entry.option?.options?.length && !/[\r\n\d]/.test(entry.text) && entry.text.split('#').length === 3
  const canonicalIds = new Set(entries.filter(isDamageRoll).map(entry => entry.id))
  const chinaIds = new Set(localized[0].entries.filter(isDamageRoll).map(entry => entry.id))
  const explicit = [...entries, ...localized.flatMap(language => language.entries)].filter(entry => entry.id.startsWith('explicit.'))
  return Object.fromEntries(explicit.filter(isDamageRoll).flatMap(({ id, text }) => {
    if (!canonicalIds.has(id)) return []
    const key = templateKind(text)
    if (explicit.some(entry => entry.id !== id && templateKind(entry.text) === key)) return []
    return [[key, { id, china: chinaIds.has(id), ...damageRangeRules.get(id) }]]
  }))
}

function isSingleRollTemplate(entry: XiletradeFilterEntry) {
  return !entry.part && !entry.option?.options?.length && !/[\r\n\d]/.test(entry.text) && entry.text.split('#').length === 2
}

const rollCatalogs = [entries, ...localized.map(language => language.entries)]
const equipmentExperienceId = 'explicit.stat_3666934677'
const mapExperienceId = 'explicit.stat_57434274'
const shieldManaOnKillId = 'explicit.stat_1030153674'
const jewelManaOnKillId = 'explicit.stat_1604736568'
const legacyDeliriumDurationId = 'explicit.stat_1174954559'
const deliriumDurationId = 'explicit.stat_3226351972'
const singleRollIds = [
  ['explicit.stat_1702195217', 'addedBlockChance'],
  ['explicit.stat_480796730', 'maximumBlockChance', { allowNegative: true }],
  [equipmentExperienceId, 'experienceGain', { requiredUnique: 'Cornathaum' }],
] as const
interface SingleRollBinding {
  id: string
  unit: string
  china: boolean
  allowNegative?: boolean
  requiredUnique?: string
  requiredMagicOrRareBase?: string
  negateRoll?: boolean
  observedRange?: [number, number]
}
const singleRolls: Record<string, SingleRollBinding> = Object.fromEntries(singleRollIds.flatMap(([id, unit, options]) => {
  const [englishKey, ...localizedKeys] = rollCatalogs.map(display => {
    const matches = display.filter(entry => entry.id === id)
    if (matches.length !== 1 || !isSingleRollTemplate(matches[0])) return undefined
    const key = templateKind(matches[0].text)
    // The map has the same trade text but isn't an eligible base for this reviewed equipment roll.
    const knownPeer = id === equipmentExperienceId ? mapExperienceId : undefined
    const collision = display.some(entry => entry.id.startsWith('explicit.') && entry.id !== id
      && entry.id !== knownPeer && templateKind(entry.text) === key)
    return collision ? undefined : key
  })
  if (!englishKey) return []
  const stat = { id, unit, china: Boolean(localizedKeys[0]), ...options }
  return [englishKey, ...localizedKeys].flatMap(key => key === undefined ? [] : [[key, stat]])
}))

const localPoisonId = 'explicit.stat_3885634897'
const beltCharmSlotsId = 'explicit.stat_2582079000'
const globalCharmSlotsId = 'explicit.stat_554899692'
// These IDs may be returned by the generic matcher from a different source or base.
const boundRollIds = [
  'explicit.stat_1416292992', beltCharmSlotsId, globalCharmSlotsId, equipmentExperienceId, mapExperienceId,
  shieldManaOnKillId, jewelManaOnKillId, legacyDeliriumDurationId, deliriumDurationId, corruptedBloodId,
]
// Locked PoB's local_poison_on_hit_% prints these labels at 100%.
const guaranteedWeaponPoison = [
  'Always Poison on Hit with this weapon', '此武器击中时必定使目标中毒', '用此武器擊中時會造成中毒',
] as const
const scopedRollPairs = [
  ['weapon', 'explicit.stat_210067635', 'explicit.stat_681332047', 'localAttackSpeed', 'globalAttackSpeed'],
  ['weapon', 'explicit.stat_691932474', 'explicit.stat_803737631', 'localAccuracy', 'globalAccuracy'],
  ['armourPiece', 'explicit.stat_124859000', 'explicit.stat_2106365538', 'localEvasion', 'globalEvasion'],
  ['armourPiece', 'explicit.stat_53045048', 'explicit.stat_2144192055', 'localFlatEvasion', 'globalFlatEvasion'],
  ['armourPiece', 'explicit.stat_1062208444', 'explicit.stat_2866361420', 'localArmour', 'globalArmour'],
  ['armourPiece', 'explicit.stat_3484657501', 'explicit.stat_809229260', 'localFlatArmour', 'globalFlatArmour'],
  ['armourPiece', 'explicit.stat_4015621042', 'explicit.stat_2482852589', 'localEnergyShield', 'globalEnergyShield', 'distinct'],
  ['armourPiece', 'explicit.stat_4052037485', 'explicit.stat_3489782002', 'localFlatEnergyShield', 'globalFlatEnergyShield'],
  ['shield', 'explicit.stat_2481353198', 'explicit.stat_4147897060', 'localBlockChance', 'globalBlockChance'],
  ['weapon', localPoisonId, 'explicit.stat_795138349', 'localPoisonChance', 'globalPoisonChance', 'distinct'],
  ['flask', 'explicit.stat_1256719186', 'explicit.stat_2541588185', 'flaskDuration', 'charmDuration', 'shared', { globalOn: 'charm', qualifier: 'both' }],
  ['belt', beltCharmSlotsId, globalCharmSlotsId, 'beltCharmSlots', 'globalCharmSlots', 'shared', { globalOn: 'elevore', qualifier: 'global' }],
] as const

function scopedRollClipboardTemplates(display: readonly XiletradeFilterEntry[], localId: string, globalId: string, wording: 'shared' | 'distinct' = 'shared', qualifierSide: 'local' | 'global' | 'both' = 'local') {
  const pair = display.filter(entry => entry.id === localId || entry.id === globalId)
  if (pair.length !== 2 || !pair.every(isSingleRollTemplate)) return undefined
  const local = pair.find(entry => entry.id === localId)
  const global = pair.find(entry => entry.id === globalId)
  if (!local || !global) return undefined
  const localKey = templateKind(local.text)
  const globalKey = templateKind(global.text)
  // Clipboard lines omit the trade catalog's scope qualifiers.
  const qualifier = qualifierSide === 'local' ? /\s+\([^()]+\)$/u : /(?:\s+\([^()]+\)|（[^（）]+）)$/u
  let localClipboardKey = qualifierSide === 'global' ? localKey : localKey.replace(qualifier, '')
  const globalClipboardKey = qualifierSide === 'local' ? globalKey : globalKey.replace(qualifier, '')
  // The current local slot descriptor includes a prefix shared with an intrinsic
  // stat. Only bind the unprefixed clipboard text after verifying both IDs.
  const intrinsicCharmSlot = localId === beltCharmSlotsId && globalId === globalCharmSlotsId
    && (localClipboardKey === `has ${globalClipboardKey}` || localClipboardKey === `擁有${globalClipboardKey}`)
  if (intrinsicCharmSlot) localClipboardKey = globalClipboardKey
  if (localKey === globalKey || (wording === 'distinct' && localClipboardKey === globalClipboardKey)) return undefined
  if (qualifierSide !== 'local' && (globalClipboardKey === globalKey || localClipboardKey !== globalClipboardKey)) return undefined
  if (qualifierSide === 'both' && localClipboardKey === localKey) return undefined
  const collisionKeys = [globalKey, localClipboardKey, globalClipboardKey, ...(intrinsicCharmSlot ? [] : [localKey])]
  const collision = display.some(entry => entry.id.startsWith('explicit.')
    && entry.id !== local.id && entry.id !== global.id
    && collisionKeys.includes(templateKind(entry.text)))
  return collision ? undefined : [localClipboardKey, globalClipboardKey] as const
}

// Both IDs are indexed as recovery. PoB prints the shield's fixed negative roll as a loss.
const manaLossTemplates = ['Lose #% of maximum Mana on Kill', '魔力在击败敌人时失去 #%', '擊殺時失去#%魔力'].map(templateKind)
const manaOnKillTemplates = rollCatalogs.map((display, index) => {
  const recovery = scopedRollClipboardTemplates(display, shieldManaOnKillId, jewelManaOnKillId, 'shared', 'global')
  const loss = manaLossTemplates[index]
  if (!recovery || display.some(entry => entry.id.startsWith('explicit.') && templateKind(entry.text) === loss)) return undefined
  return { recovery: recovery[1], loss }
})
const manaJewelBase = bases?.find(base => base.id === 'Jewels/JewelInt')?.name_en
if (manaOnKillTemplates[0] && manaJewelBase
  && items?.find(group => group.id === 'jewel')?.entries.some(entry => !entry.name && entry.type === manaJewelBase)) {
  const common = { unit: 'manaOnKill', china: Boolean(manaOnKillTemplates[1]) }
  for (const templates of manaOnKillTemplates) {
    if (!templates) continue
    singleRolls[templates.loss] = { ...common, id: shieldManaOnKillId, requiredUnique: "Arvil's Wheel", negateRoll: true, observedRange: [-1, -1] }
    singleRolls[templates.recovery] = { ...common, id: jewelManaOnKillId, requiredMagicOrRareBase: manaJewelBase, observedRange: [1, 2] }
  }
}

const scopedRolls = Object.fromEntries(scopedRollPairs.flatMap(([localOn, localId, globalId, localUnit, globalUnit, wording, options]) => {
  const [englishKeys, ...localizedKeys] = rollCatalogs
    .map(display => scopedRollClipboardTemplates(display, localId, globalId, wording, options?.qualifier))
  if (!englishKeys) return []
  const china = Boolean(localizedKeys[0])
  const local = { id: localId, unit: localUnit, china }
  const global = { id: globalId, unit: globalUnit, china }
  const shared = { localOn, globalOn: options?.globalOn, local, global }
  return [englishKeys, ...localizedKeys].flatMap((keys, index) => {
    if (!keys) return []
    const [localKey, globalKey] = keys
    if (localKey === globalKey) {
      // PoB and the English clipboard use the plural when the observed count exceeds one.
      const plural = '# charm slots'
      if (index === 0 && localId === beltCharmSlotsId && localKey === '# charm slot'
        && !entries.some(entry => entry.id.startsWith('explicit.') && templateKind(entry.text) === plural)) {
        return [[localKey, shared], [plural, shared]]
      }
      // Older simplified Chinese clipboard exports use 提高 for the same
      // flask/charm duration pair. Never add it over a competing descriptor.
      const legacyDuration = '持续时间提高 #%'
      if (index === 1 && localId === 'explicit.stat_1256719186' && globalId === 'explicit.stat_2541588185'
        && localKey === '持续时间延长 #%'
        && !rollCatalogs[index].some(entry => entry.id.startsWith('explicit.') && templateKind(entry.text) === legacyDuration)) {
        return [[localKey, shared], [legacyDuration, shared]]
      }
      return [[localKey, shared]]
    }
    // A local-only spelling stays local; the common spelling can still select either ID.
    const bindings = [
      [localKey, { localOn, local }], [globalKey, wording === 'distinct' ? { localOn, global } : shared],
    ]
    const literal = localId === localPoisonId ? guaranteedWeaponPoison[index] : undefined
    const key = literal && templateKind(literal)
    if (!key || rollCatalogs[index].some(entry => entry.id.startsWith('explicit.') && templateKind(entry.text) === key)) return bindings
    return [...bindings, [key, { localOn, local, literalRoll: 100 }]]
  })
}))

// The current seconds suffix appears only on this tablet base. Waystones can inherit its map effect.
const deliriumTabletBaseId = 'TowerAugment/DeliriumAugment'
const deliriumTabletBase = bases?.find(base => base.id === deliriumTabletBaseId)?.name_en
const simplifiedTabletBase = '惊悸迷雾石板'
const traditionalTabletBase = catalog.get('zh-TW').bases?.find(base => base.id === deliriumTabletBaseId)?.name
const mapBaseExists = (language: 'en-US' | 'zh-CN' | 'zh-TW', name: string | undefined) => name !== undefined
  && catalog.get(language).items?.find(group => group.id === 'map')?.entries.some(entry => !entry.name && entry.type === name)
// Only the Tablet wording from the client stat description. The Stats catalogue also has Area variants.
const tabletDurationKeys = ([
  ['en-US', 'Delirium Fog in Map lasts # additional seconds before dissipating'],
  ['zh-CN', '地图内的惊悸迷雾在消散前额外持续 # 秒'],
  ['zh-TW', '地圖內含有的譫妄迷霧會在消散前額外持續#秒'],
] as const).map(([language, text]) => {
  const key = templateKind(text)
  const matches = catalog.get(language).entries.filter(entry => entry.id.startsWith('explicit.') && templateKind(entry.text) === key)
  return matches.some(entry => entry.id === deliriumDurationId && isSingleRollTemplate(entry))
    && matches.every(entry => entry.id === deliriumDurationId || entry.id === legacyDeliriumDurationId) ? key : undefined
})
const deliriumTablet = deliriumTabletBase && mapBaseExists('en-US', deliriumTabletBase) && tabletDurationKeys[0] ? {
  base: deliriumTabletBase,
  chinaBase: mapBaseExists('zh-CN', simplifiedTabletBase) ? simplifiedTabletBase : undefined,
  traditionalBase: mapBaseExists('zh-TW', traditionalTabletBase) ? traditionalTabletBase : undefined,
  stats: Object.fromEntries(tabletDurationKeys.flatMap(key => key === undefined ? [] : [[key,
    { id: deliriumDurationId, china: Boolean(tabletDurationKeys[1]), unit: 'seconds' }]])),
} : undefined

function fixedOptionStats(family: string, compactLocalized = false) {
  const prefix = `${family}|`
  const options = (display: readonly XiletradeFilterEntry[]) => display.filter(entry => entry.id.startsWith(prefix)
    && /^\d+$/.test(entry.id.slice(prefix.length)) && !entry.part && !entry.option?.options?.length && !/[#\r\n]/.test(entry.text))
  const english = options(entries)
  const [simplified, traditional] = localized.map(language => options(language.entries))
  const globalIds = new Set(english.map(entry => entry.id))
  const chinaIds = new Set(simplified.map(entry => entry.id))
  const index = (display: readonly XiletradeFilterEntry[], compact: boolean) => {
    const idsByText = new Map<string, Set<string>>()
    for (const { id, text } of display) {
      // Fixed options are literal labels. Keep their numbers and punctuation.
      addName(idsByText, text.trim().replace(/\s+/g, compact ? '' : ' ').toLowerCase(), id)
    }
    return Object.fromEntries([...idsByText].map(([text, ids]) => {
      const [id] = ids
      return [text, ids.size === 1 && globalIds.has(id) ? { id, china: chinaIds.has(id) } : null]
    }))
  }
  return { english: index(english, false), localized: index([...simplified, ...traditional], compactLocalized), compactLocalized }
}

function isPlainFoilMod(entry: XiletradeFilterEntry) {
  const kind = templateKind(entry.text)
  // This conversion preserves one literal roll, without sign transforms or option substitution.
  return /^(?:implicit|explicit)\.stat_\d+$/.test(entry.id) && !entry.part && !entry.option?.options?.length
    && !/[\r\n()\[\]]|[+-]#/.test(entry.text) && !/\d/.test(entry.text)
    && kind.split('#').length <= 2
}

const englishFoilMods = new Map<string, Set<string>>()
for (const entry of entries.filter(isPlainFoilMod)) addName(englishFoilMods, entry.id, entry.text)
const foilModIds = new Map<string, Set<string>>()
const translatableFoilKeys = new Set<string>()
for (const entry of localized.flatMap(language => language.entries)) {
  const group = entry.id.split('.')[0]
  if (group !== 'implicit' && group !== 'explicit') continue
  const key = `${group}:${templateKind(entry.text)}`
  addName(foilModIds, key, entry.id)
  if (isPlainFoilMod(entry)) translatableFoilKeys.add(key)
}
const foilModTranslations = Object.fromEntries([...foilModIds].flatMap(([key, ids]) => {
  if (ids.size !== 1 || !translatableFoilKeys.has(key)) return []
  const translations = englishFoilMods.get([...ids][0])
  if (translations?.size !== 1) return []
  const [text] = translations
  return key.split('#').length === text.split('#').length ? [[key, text]] : []
}))

writeFileSync(process.argv[2], JSON.stringify({
  china: Object.fromEntries(china), canonical, priceCategories, forcedBases, weaponBases: [...weaponBases], armourPieceBases, shieldBases,
  flaskBases, charmBases: [...charmBases], beltBases, boundRollIds,
  uniqueChina: Object.fromEntries(uniqueChina), uniqueGlobal: Object.fromEntries(uniqueGlobal), uniqueCategories,
  uniqueBasesByName: Object.fromEntries([...uniqueBasesByName].map(([name, bases]) => [name, [...bases]])),
  foilModTranslations,
  twoLineEnglish: twoLineStats(entries, true), twoLineLocalized: twoLineStats(localized.flatMap(language => language.entries)),
  damageRange: damageRangeStats(),
  singleRolls,
  scopedRolls,
  deliriumTablet,
  passiveEnchant: fixedOptionStats('enchant.stat_2954116742'),
  magebloodLegacy: fixedOptionStats('explicit.stat_264262054', true),
}))
const market = process.argv[4] ? buildMarketItemCatalog(catalog, canonical) : undefined
const display = market && { ui: market.ui, items: market.items }
writeFileSync(process.argv[3], JSON.stringify({
  market: display,
  english: { locale, upstreamCommit, entries, rules, bases, items, itemClasses, templateKeys: entries.map(({ text }) => templateKind(text)) },
  localized, boundRollIds,
}))

// Share Electron's PoB scope and tier rules. The regular form poll never carries a catalog.
if (market) {
  const dataRoot = fileURLToPath(new URL('../../public/pob-lua/Data', import.meta.url))
  const stats = new MarketStatPickerCatalog(catalog, dataRoot)
  const { entries, affixes, scopes } = await stats.getWithScopes('zh-rCN')
  if (!scopes?.tierPools || !scopes.bases.length) throw new Error('Could not build PoB market scopes')
  const aliases = new Map(scopes.aliases)
  const ambiguous = new Set<string>()
  for (const [alias, name] of [...Object.entries(canonical), ...uniqueGlobal]) {
    if (!aliases.has(name)) continue
    if (aliases.has(alias) && aliases.get(alias) !== name) ambiguous.add(alias)
    else aliases.set(alias, name)
  }
  ambiguous.forEach(alias => aliases.delete(alias))
  // Thousands of bases share the same tier records. Intern the rows once so
  // packaging does not repeat the entire PoB modifier table for every pool.
  const tiers = new Map<string, number>()
  const pools = Object.fromEntries(Object.entries(scopes.tierPools).map(([pool, rows]) => [pool, rows.map(row => {
    const key = JSON.stringify(row)
    if (!tiers.has(key)) tiers.set(key, tiers.size)
    return tiers.get(key)!
  })]))
  writeFileSync(process.argv[4], JSON.stringify({ bases: scopes.bases, uniques: scopes.uniques, aliases: [...aliases],
    descriptors: entries.filter(([id]) => id.startsWith('explicit.')),
    pools, tiers: [...tiers.keys()].map(key => JSON.parse(key)) }))
  writeFileSync(process.argv[5], JSON.stringify({ categories: market.categories, names: market.names }))
  writeFileSync(process.argv[7], JSON.stringify({ ui: market.ui }))
  writeFileSync(process.argv[8], JSON.stringify(display))
  const namedByLanguage = Object.fromEntries((['en', 'zh-rCN', 'zh-rTW', 'ko-KR'] as const)
    .map(language => [language, stats.get(language).named || {}]))
  const traditional = Object.fromEntries(stats.get('zh-rTW').entries.filter(([, source, text]) => source !== text)
    .map(([id, , text]) => [id, text]))
  writeFileSync(process.argv[6], JSON.stringify({ entries, affixes, namedByLanguage, traditional }))
}
