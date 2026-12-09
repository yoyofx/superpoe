import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { canonicalToLegacySnapshot } from '../../electron/pobItemBridge.js'
import { buildTradeQuery, createPriceCheckDraft } from '../../electron/tradeService.js'
import { XiletradeDataCatalog, XiletradeModifierMatcher } from '../../electron/xiletradeDataCatalog.js'
import { parseXiletradeItemText } from '../../electron/xiletradeItemParser.js'
import { XILETRADE_DEFAULT_LISTED_STATUS } from '../../src/types/market.js'

const catalog = new XiletradeDataCatalog('public/data/xiletrade')
const mode = process.argv[3] ?? 'multiline'

function manaOnKillFixtures(scope: 'shield' | 'jewel') {
  const baseline = JSON.parse(readFileSync(new URL(
    '../../docs/design/evidence/electron-price-recover-mana-baseline-2026-12-09.json', import.meta.url,
  ), 'utf8'))
  const shield = scope === 'shield'
  return Object.fromEntries((['global', 'cn'] as const).map(realm => {
    const china = realm === 'cn'
    const entry = baseline.realms[realm]
    const sample = entry[scope]
    const search = shield ? sample.signedReference : sample.search
    const data = catalog.get(china ? 'zh-CN' : 'en-US')
    const statId: string = sample.statId
    const ids = [entry[shield ? 'jewel' : 'shield'].statId, entry.sourceControls.rune.modifier.statId]
    if (!shield) ids.push(...['fractured', 'crafted', 'desecrated'].map(source => statId.replace('explicit', source)))
    const stat = data.entries.find(row => row.id === statId)
    assert.ok(stat, `Missing ${realm} ${scope} mana modifier`)
    const alternatives = ids.map(id => {
      const row = data.entries.find(candidate => candidate.id === id)
      assert.ok(row, `Missing ${realm} control Stat ${id}`)
      return { id: row.id, text: row.text, type: row.type }
    })
    for (const body of [search.default, search.edited]) {
      assert.equal(body.query.stats[0].filters[0].id, statId)
    }
    const raw: string = sample.clipboard.input
    const lastLine = raw.lastIndexOf('\n')
    const block = raw.slice(0, lastLine)
    const line = raw.slice(lastLine + 1)
    const heading = block.split('\n').at(-1)!
    const wrongBase = shield ? (china ? '熔铸塔盾' : 'Crucible Tower Shield') : (china ? '红玉' : 'Ruby')
    assert.ok(data.items?.find(group => group.id === (shield ? 'armour' : 'jewel'))?.entries.some(row => row.type === sample.base))
    const wrongSource = shield ? [raw.replace(heading, china ? '{ 强化 }' : '{ Enhancement }')]
      : Object.values(entry.sourceControls.nonPlainJewelSources as Record<string, { input: string }>)
        .map(({ input }) => `${input.slice(0, input.lastIndexOf('\n'))}\n${line}`)
    return [realm, {
      locale: data.locale, league: `${china ? 'China' : 'Global'} ${shield ? 'Shield Mana Loss' : 'Jewel Mana Recovery'} + 赛季`,
      name: raw.split('\n')[2], base: sample.base, rarity: sample.rarity, itemGroup: shield ? 'armour' : 'jewel',
      statId, statText: stat.text, unit: 'manaOnKill', raw, lines: [line], observed: search.observed, currentValues: [search.observed],
      range: search.editedRange, defaultQuery: search.default, query: search.edited, alternateStats: alternatives,
      wrongSourceRaw: entry.sourceControls.rune.input, rejectedSourceRaws: wrongSource, wrongItemRaw: raw.replace(`\n${sample.base}\n`, `\n${wrongBase}\n`),
      ambiguousRaw: `${raw}\n${line}`, unknownRaw: `${raw}\n${china ? '无法识别的后续行' : 'An unrecognized continuation'}`,
      duplicateRaw: `${raw}\n${heading}\n${line}`, ambiguousIds: [],
      price: { amount: china ? 11 : 7, currency: china ? 'chaos' : 'exalted' },
      ...(!shield ? { wrongFetchBase: wrongBase } : {}),
    }]
  }))
}

if (mode === 'shield-mana-loss' || mode === 'jewel-mana-recovery') {
  writeFileSync(process.argv[2], JSON.stringify(manaOnKillFixtures(mode === 'shield-mana-loss' ? 'shield' : 'jewel')))
  process.exit(0)
}

if (mode === 'delirium-tablet') {
  writeFileSync(process.argv[2], readFileSync(new URL('./fixtures/price-delirium-tablet.json', import.meta.url)))
  process.exit(0)
}

if (mode === 'delirium-source-gate') {
  const { realms } = JSON.parse(readFileSync(new URL(
    '../../docs/design/evidence/electron-price-delirium-baseline-2026-12-09.json', import.meta.url,
  ), 'utf8'))
  const raw = realms.cn.nonMapControl.raw as string
  writeFileSync(process.argv[2], JSON.stringify({
    global: { league: 'Global Delirium Source Gate', raw },
    cn: { league: 'China Delirium Source Gate', raw },
  }))
  process.exit(0)
}

const corruptedBlood = mode === 'corrupted-blood'
const geminiSurge = mode === 'gemini-surge'
const attackFire = mode === 'attack-fire'
const addedBlock = mode === 'added-block'
const maximumBlock = mode === 'maximum-block' || mode === 'negative-maximum-block'
const poisonChance = mode === 'local-poison' || mode === 'global-poison'
const experienceGain = mode === 'experience-gain'
const durationScope = mode === 'flask-duration' ? 'flask' : mode === 'charm-duration' ? 'charm' : undefined
const durationBaseline = durationScope ? JSON.parse(readFileSync(new URL(
  '../../docs/design/evidence/electron-price-duration-baseline-2026-12-09.json', import.meta.url,
), 'utf8')) : undefined
const slotScope = mode === 'belt-charm-slots' ? 'belt' : mode === 'helmet-charm-slots' ? 'helmet' : undefined
const slotBaseline = slotScope ? JSON.parse(readFileSync(new URL(
  '../../docs/design/evidence/electron-price-charm-slot-baseline-2026-12-09.json', import.meta.url,
), 'utf8')) : undefined
const fixturesByMode = {
  multiline: {
    statId: 'explicit.stat_1509533589', leagueName: 'Multiline',
    global: { name: 'Yoke of Suffering', base: 'Bloodstone Amulet', itemClass: 'Amulets',
      rolls: ['18(15-20)'], values: [18], range: { min: 16.5, max: 20 } },
    cn: { name: '苦难羁绊', base: '血岩项链', itemClass: '项链',
      rolls: ['17 (15-20)'], values: [17], range: { min: 17, max: 21.5 } },
  },
  'corrupted-blood': {
    statId: 'explicit.stat_1695767482', leagueName: 'Corrupted Blood', unit: 'seconds', itemGroup: 'armour',
    global: { name: 'Bloodbarrier', base: 'Iron Buckler', itemClass: 'Bucklers',
      rolls: ['5', '50'], values: [5, 50], range: { min: 4.5, max: 6 } },
    cn: { name: '血垒障壁', base: '锻铁轻盾', itemClass: '轻盾',
      rolls: ['5', '50'], values: [5, 50], range: { min: 5, max: 6.25 } },
  },
  'gemini-surge': {
    statId: 'explicit.stat_331648983', leagueName: 'Gemini Surge', unit: 'coldSurges', itemGroup: 'weapon',
    global: { name: 'Double Vision', base: 'Dyad Crossbow', itemClass: 'Crossbows',
      rolls: ['4(2-6)', '6(2-6)'], values: [4, 6], range: { min: 3, max: 5 } },
    cn: { name: '双生视界', base: '双联战弩', itemClass: '战弩',
      rolls: ['5 (2-6)', '3 (2-6)'], values: [5, 3], range: { min: 4, max: 6 } },
  },
  'attack-physical': {
    statId: 'explicit.stat_3032590688', leagueName: 'Added Attack Physical Damage', unit: 'attackPhysicalMinimum', itemGroup: 'armour',
    global: { name: 'Treefingers', base: 'Riveted Mitts', itemClass: 'Gloves',
      rolls: ['8(6-10)', '15(12-16)'], values: [8, 15], range: { min: 7.5, max: 10 } },
    cn: { name: '树之指', base: '铆接护手', itemClass: '手套',
      rolls: ['9 (6-10)', '13 (12-16)'], values: [9, 13], range: { min: 8, max: 10.5 } },
  },
  'physical-thorns': {
    statId: 'explicit.stat_2881298780', leagueName: 'Physical Thorns Damage', unit: 'physicalThornsMinimum', itemGroup: 'armour',
    global: { name: 'Crown of Thorns', base: 'Twig Circlet', itemClass: 'Helmets',
      rolls: ['4(3-5)', '9(6-10)'], values: [4, 9], range: { min: 3.5, max: 5.25 } },
    cn: { name: '刺棘之冠', base: '细枝头冠', itemClass: '头盔',
      rolls: ['5 (3-5)', '7 (6-10)'], values: [5, 7], range: { min: 4.25, max: 6 } },
  },
  'attack-chaos': {
    statId: 'explicit.stat_674553446', leagueName: 'Added Attack Chaos Damage', unit: 'attackChaosMinimum', itemGroup: 'accessory',
    global: { name: 'Blackheart', base: 'Iron Ring', itemClass: 'Rings',
      rolls: ['5(4-6)', '9(8-10)'], values: [5, 9], range: { min: 4.5, max: 6 } },
    cn: { name: '幽暗之语', base: '锻铁戒指', itemClass: '戒指',
      rolls: ['6 (4-6)', '8 (8-10)'], values: [6, 8], range: { min: 5.25, max: 6.5 } },
  },
  'attack-fire': {
    implicitId: 'implicit.stat_1573130764', cnParserBase: 'Fire Arrow Quiver',
    statId: 'explicit.stat_1573130764', leagueName: 'Added Attack Fire Damage', unit: 'attackFireMinimum', itemGroup: 'armour',
    global: { name: 'Blackgleam', base: 'Fire Quiver', itemClass: 'Quivers',
      rolls: ['4(3-5)', '8(6-9)'], values: [4, 8], range: { min: 3.75, max: 5.5 } },
    cn: { name: '黑炎之芒', base: '火灵箭袋', itemClass: '箭袋',
      rolls: ['5 (3-5)', '7 (6-9)'], values: [5, 7], range: { min: 4.5, max: 6.25 } },
  },
  'attack-cold': {
    statId: 'explicit.stat_4067062424', leagueName: 'Added Attack Cold Damage', unit: 'attackColdMinimum', itemGroup: 'armour',
    global: { name: 'Grip of Winter', base: 'Firm Bracers', itemClass: 'Gloves',
      rolls: ['3(3-5)', '7(6-8)'], values: [3, 7], range: { min: 2.75, max: 4.5 } },
    cn: { name: '凛冬之握', base: '牢固护腕', itemClass: '手套',
      rolls: ['5 (3-5)', '6 (6-8)'], values: [5, 6], range: { min: 4.25, max: 5.5 } },
  },
  'attack-lightning': {
    statId: 'explicit.stat_1754445556', leagueName: 'Added Attack Lightning Damage', unit: 'attackLightningMinimum', itemGroup: 'armour',
    global: { name: 'Wake of Destruction', base: 'Secured Leggings', itemClass: 'Boots',
      rolls: ['1', '42(30-50)'], values: [1, 42], range: { min: 0.75, max: 1.25 } },
    cn: { name: '覆灭之兆', base: '牢靠绑腿', itemClass: '鞋子',
      rolls: ['1', '48 (30-50)'], values: [1, 48], range: { min: 0.5, max: 1.5 } },
  },
  'local-lightning': {
    statId: 'explicit.stat_3336890334', leagueName: 'Local Weapon Lightning Damage', unit: 'localLightningMinimum', itemGroup: 'weapon',
    alternateStatId: 'explicit.stat_1754445556',
    global: { name: 'Periphery', base: 'Heartwood Shortbow', itemClass: 'Bows',
      rolls: ['3(1-8)', '141(123-152)'], values: [3, 141], range: { min: 2.75, max: 4.5 } },
    cn: { name: '边缘', base: '心木短弓', itemClass: '弓',
      rolls: ['6 (1-8)', '129 (123-152)'], values: [6, 129], range: { min: 5.25, max: 7.5 } },
  },
  'local-cold': {
    statId: 'explicit.stat_1037193709', leagueName: 'Local Weapon Cold Damage', unit: 'localColdMinimum', itemGroup: 'weapon',
    alternateStatId: 'explicit.stat_4067062424',
    global: { name: 'Periphery', base: 'Heartwood Shortbow', itemClass: 'Bows',
      rolls: ['41(35-53)', '73(65-80)'], values: [41, 73], range: { min: 40.5, max: 44.25 } },
    cn: { name: '边缘', base: '心木短弓', itemClass: '弓',
      rolls: ['47 (35-53)', '68 (65-80)'], values: [47, 68], range: { min: 46.75, max: 50.5 } },
  },
  'local-fire': {
    statId: 'explicit.stat_709508406', leagueName: 'Local Weapon Fire Damage', unit: 'localFireMinimum', itemGroup: 'weapon',
    alternateStatId: 'explicit.stat_1573130764',
    global: { name: 'Periphery', base: 'Heartwood Shortbow', itemClass: 'Bows',
      rolls: ['52(48-59)', '95(75-97)'], values: [52, 95], range: { min: 51.5, max: 54.25 } },
    cn: { name: '边缘', base: '心木短弓', itemClass: '弓',
      rolls: ['57 (48-59)', '84 (75-97)'], values: [57, 84], range: { min: 56.25, max: 58.5 } },
  },
  'local-physical': {
    statId: 'explicit.stat_1940865751', leagueName: 'Local Weapon Physical Damage', unit: 'localPhysicalMinimum', itemGroup: 'weapon',
    alternateStatId: 'explicit.stat_3032590688', tradeCategory: 'weapon.onemace', sameTextSource: 'fractured',
    global: { name: 'Trenchtimbre', base: 'Spiked Club', itemClass: 'One Hand Maces',
      rolls: ['14(13-15)', '24(22-25)'], values: [14, 24], range: { min: 13.5, max: 15.25 } },
    cn: { name: '战壕砥柱', base: '钝钉木棒', itemClass: '单手锤',
      rolls: ['15 (13-15)', '22 (22-25)'], values: [15, 22], range: { min: 14.25, max: 16.5 } },
  },
  'local-attack-speed': {
    statId: 'explicit.stat_210067635', leagueName: 'Local Weapon Attack Speed', unit: 'localAttackSpeed', itemGroup: 'weapon',
    alternateStatId: 'explicit.stat_681332047', tradeCategory: 'weapon.onemace',
    global: { name: 'Trenchtimbre', base: 'Spiked Club', itemClass: 'One Hand Maces',
      rolls: ['26(20-30)'], values: [26], range: { min: 24.5, max: 28.75 },
      control: { name: "Aerisvane's Wings", base: 'Burnished Gauntlets', itemClass: 'Gloves', roll: '8(5-10)', observed: 8 } },
    cn: { name: '战壕砥柱', base: '钝钉木棒', itemClass: '单手锤',
      rolls: ['23 (20-30)'], values: [23], range: { min: 21.25, max: 26.5 },
      control: { name: '艾瑞斯维恩之翼', base: '冷芒手甲', itemClass: '手套', roll: '6 (5-10)', observed: 6 } },
  },
  'local-accuracy': {
    statId: 'explicit.stat_691932474', leagueName: 'Local Weapon Accuracy', unit: 'localAccuracy', itemGroup: 'weapon',
    alternateStatId: 'explicit.stat_803737631', tradeCategory: 'weapon.onemace',
    global: { name: 'Olrovasara', base: 'Torment Club', itemClass: 'One Hand Maces',
      rolls: ['+347(300-400)'], values: [347], range: { min: 342.5, max: 360.25 },
      control: { name: 'Idle Hands', base: 'Sectioned Bracers', itemClass: 'Gloves', roll: '+84(60-100)', observed: 84 } },
    cn: { name: '欧罗瓦萨拉', base: '劫难战棒', itemClass: '单手锤',
      rolls: ['+381 (300-400)'], values: [381], range: { min: 374.75, max: 390.5 },
      control: { name: '光阴虚度', base: '截片护腕', itemClass: '手套', roll: '+73 (60-100)', observed: 73 } },
  },
  'local-evasion': {
    statId: 'explicit.stat_124859000', leagueName: 'Local Evasion Rating', unit: 'localEvasion', itemGroup: 'armour',
    alternateStatId: 'explicit.stat_2106365538', tradeCategory: 'armour.gloves', sameTextSource: 'fractured',
    global: { name: "Maligaro's Virtuosity", base: 'Fine Bracers', itemClass: 'Gloves',
      rolls: ['72(60-80)'], values: [72], range: { min: 69.5, max: 75.25 },
      control: { name: 'Gale Prism', base: 'Emerald', itemClass: 'Jewels', roll: '16(10-20)', observed: 16, rare: true } },
    cn: { name: '马雷格罗的玫红手套', base: '精工护腕', itemClass: '手套',
      rolls: ['65 (60-80)'], values: [65], range: { min: 62.25, max: 68.5 },
      control: { name: '风息棱镜', base: '翡翠', itemClass: '珠宝', roll: '13 (10-20)', observed: 13, rare: true } },
  },
  'local-flat-evasion': {
    statId: 'explicit.stat_53045048', leagueName: 'Local Flat Evasion Rating', unit: 'localFlatEvasion', itemGroup: 'armour',
    alternateStatId: 'explicit.stat_2144192055', tradeCategory: 'armour.helmet',
    global: { name: 'Goldrim', base: 'Felt Cap', itemClass: 'Helmets',
      rolls: ['+43(30-50)'], values: [43], range: { min: 40.5, max: 46.25 },
      control: { name: 'Death Rush', base: 'Emerald Ring', itemClass: 'Rings', roll: '+102(75-125)', observed: 102 } },
    cn: { name: '金缕帽', base: '毛毡帽', itemClass: '头盔',
      rolls: ['+38 (30-50)'], values: [38], range: { min: 36.5, max: 41.25 },
      control: { name: '亡者呼唤', base: '翡翠戒指', itemClass: '戒指', roll: '+94 (75-125)', observed: 94 } },
  },
  'local-armour': {
    statId: 'explicit.stat_1062208444', leagueName: 'Local Armour Increase', unit: 'localArmour', itemGroup: 'armour',
    alternateStatId: 'explicit.stat_2866361420', tradeCategory: 'armour.helmet', sameTextSource: 'fractured',
    global: { name: 'Black Sun Crest', base: 'Wrapped Greathelm', itemClass: 'Helmets',
      rolls: ['67(50-80)'], values: [67], range: { min: 64.5, max: 72.25 },
      control: { name: 'The Anvil', base: 'Bloodstone Amulet', itemClass: 'Amulets', roll: '37(25-50)', observed: 37 } },
    cn: { name: '黑阳之冠', base: '裹布巨盔', itemClass: '头盔',
      rolls: ['74 (50-80)'], values: [74], range: { min: 70.75, max: 77.5 },
      control: { name: '信念之砧', base: '血岩项链', itemClass: '项链', roll: '44 (25-50)', observed: 44 } },
  },
  'local-flat-armour': {
    statId: 'explicit.stat_3484657501', leagueName: 'Local Flat Armour', unit: 'localFlatArmour', itemGroup: 'armour',
    alternateStatId: 'explicit.stat_809229260', tradeCategory: 'armour.helmet',
    global: { name: 'Horns of Bynden', base: 'Rusted Greathelm', itemClass: 'Helmets',
      rolls: ['+20'], values: [20], range: { min: 18.5, max: 22.25 },
      control: { name: 'Birthright Buckle', base: 'Wide Belt', itemClass: 'Belts', roll: '+132(100-150)', observed: 132 } },
    cn: { name: '柏安登的犄角', base: '锈蚀巨盔', itemClass: '头盔',
      rolls: ['+20'], values: [20], range: { min: 19.25, max: 23.5 },
      control: { name: '天赋扣带', base: '宽大腰带', itemClass: '腰带', roll: '+119 (100-150)', observed: 119 } },
  },
  'local-energy-shield': {
    statId: 'explicit.stat_4015621042', leagueName: 'Local Energy Shield Increase', unit: 'localEnergyShield', itemGroup: 'armour',
    alternateStatId: 'explicit.stat_2482852589', tradeCategory: 'armour.helmet', sameTextSource: 'fractured',
    global: { name: 'Crown of Eyes', base: 'Vermeil Circlet', itemClass: 'Helmets',
      rolls: ['127(100-140)'], values: [127], range: { min: 123.5, max: 133.75 },
      control: { name: 'Storm Heart', base: 'Lapis Amulet', itemClass: 'Amulets', roll: '48(45-50)', observed: 48, rare: true } },
    cn: { name: '邪眼之冠', base: '朱砂头冠', itemClass: '头盔',
      rolls: ['116 (100-140)'], values: [116], range: { min: 112.25, max: 122.5 },
      control: { name: '风暴之心', base: '海玉项链', itemClass: '项链', roll: '46 (45-50)', observed: 46, rare: true } },
  },
  'local-flat-energy-shield': {
    statId: 'explicit.stat_4052037485', leagueName: 'Local Flat Energy Shield', unit: 'localFlatEnergyShield', itemGroup: 'armour',
    alternateStatId: 'explicit.stat_3489782002', tradeCategory: 'armour.helmet',
    global: { name: 'Crown of Thorns', base: 'Twig Circlet', itemClass: 'Helmets',
      rolls: ['+137(100-150)'], values: [137], range: { min: 132.5, max: 142.25 },
      control: { name: 'Soul Tether', base: 'Long Belt', itemClass: 'Belts', roll: '+54(40-60)', observed: 54 } },
    cn: { name: '刺棘之冠', base: '细枝头冠', itemClass: '头盔',
      rolls: ['+124 (100-150)'], values: [124], range: { min: 119.25, max: 129.5 },
      control: { name: '灵魂羁绊', base: '加长腰带', itemClass: '腰带', roll: '+47 (40-60)', observed: 47 } },
  },
  'local-block': {
    statId: 'explicit.stat_2481353198', leagueName: 'Local Block Chance Increase', unit: 'localBlockChance', itemGroup: 'armour',
    alternateStatId: 'explicit.stat_4147897060', tradeCategory: 'armour.shield',
    global: { name: 'Doomgate', base: 'Braced Tower Shield', itemClass: 'Shields',
      rolls: ['92(80-100)'], values: [92], range: { min: 88.5, max: 96.25 },
      control: { name: 'The Anvil', base: 'Bloodstone Amulet', itemClass: 'Amulets', roll: '25', observed: 25 } },
    cn: { name: '毁灭雄关', base: '加固塔盾', itemClass: '盾牌',
      rolls: ['87 (80-100)'], values: [87], range: { min: 83.25, max: 93.5 },
      control: { name: '信念之砧', base: '血岩项链', itemClass: '项链', roll: '25', observed: 25 } },
  },
  'added-block': {
    statId: 'explicit.stat_1702195217', leagueName: 'Added Block Chance', unit: 'addedBlockChance', itemGroup: 'armour',
    tradeCategory: 'armour.quiver', implicitId: 'implicit.stat_1702195217', cnParserBase: 'Blunt Arrow Quiver',
    global: { name: 'Rearguard', base: 'Blunt Quiver', itemClass: 'Quivers',
      rolls: ['+22(15-25)'], values: [22], range: { min: 19.5, max: 24.25 } },
    cn: { name: '寒锋之卫', base: '钝矢箭袋', itemClass: '箭袋',
      rolls: ['+18 (15-25)'], values: [18], range: { min: 16.25, max: 21.5 } },
  },
  'maximum-block': {
    statId: 'explicit.stat_480796730', leagueName: 'Maximum Block Chance', unit: 'maximumBlockChance', itemGroup: 'accessory',
    tradeCategory: 'accessory.amulet', nonExplicitSources: ['enchant', 'desecrated'],
    global: { name: 'The Anvil', base: 'Bloodstone Amulet', itemClass: 'Amulets',
      rolls: ['+9(5-10)'], values: [9], range: { min: 7.25, max: 9.75 } },
    cn: { name: '信念之砧', base: '血岩项链', itemClass: '项链',
      rolls: ['+7 (5-10)'], values: [7], range: { min: 5.75, max: 8.25 } },
  },
  'negative-maximum-block': {
    statId: 'explicit.stat_480796730', leagueName: 'Negative Maximum Block Chance', unit: 'maximumBlockChance', itemGroup: 'armour',
    tradeCategory: 'armour.shield', nonExplicitSources: ['enchant', 'desecrated'],
    global: { name: 'Svalinn', base: 'Crucible Tower Shield', itemClass: 'Shields',
      rolls: ['-17(20-10)'], values: [-17], range: { min: -19.5, max: -15.25 } },
    cn: { name: '斯瓦林', base: '熔铸塔盾', itemClass: '盾牌',
      rolls: ['-13 (-20--10)'], values: [-13], range: { min: -15.25, max: -11.5 } },
  },
  'local-poison': {
    statId: 'explicit.stat_3885634897', alternateStatId: 'explicit.stat_795138349',
    leagueName: 'Local Poison Chance', unit: 'localPoisonChance', itemGroup: 'weapon', tradeCategory: 'weapon.spear',
    global: { name: 'Splinter of Lorrata', base: 'Hardwood Spear', itemClass: 'Spears',
      clipboardLine: 'Always Poison on Hit with this weapon', rolls: ['100'], values: [100], range: { min: 98.25, max: 100 } },
    cn: { name: '罗瑞塔的破片', base: '硬木长矛', itemClass: '长矛',
      clipboardLine: '此武器击中时必定使目标中毒', rolls: ['100'], values: [100], range: { min: 96.5, max: 100 } },
  },
  'global-poison': {
    statId: 'explicit.stat_795138349', alternateStatId: 'explicit.stat_3885634897', sameTextSource: 'fractured',
    leagueName: 'Global Poison Chance', unit: 'globalPoisonChance', itemGroup: 'armour', tradeCategory: 'armour.gloves',
    global: { name: 'Snakebite', base: 'Spined Bracers', itemClass: 'Gloves',
      rolls: ['27(20-30)'], values: [27], range: { min: 24.5, max: 29.25 } },
    cn: { name: '蝮吻', base: '精纺护腕', itemClass: '手套',
      rolls: ['23 (20-30)'], values: [23], range: { min: 21.25, max: 26.5 } },
  },
  'flask-duration': {
    statId: 'explicit.stat_1256719186', leagueName: 'Flask Duration', unit: 'flaskDuration', itemGroup: 'flask', tradeCategory: 'flask',
    global: { name: 'Blood of the Warrior', base: 'Gargantuan Life Flask', itemClass: 'Life Flasks',
      rolls: ['42(25-50)'], values: [42], range: { min: 39.5, max: 45.25 } },
    cn: { name: '战士之血', base: '恢弘生命药剂', itemClass: '生命药剂',
      rolls: ['36 (25-50)'], values: [36], range: { min: 33.75, max: 40.5 } },
  },
  'charm-duration': {
    statId: 'explicit.stat_2541588185', leagueName: 'Charm Duration', unit: 'charmDuration', itemGroup: 'flask', tradeCategory: undefined,
    global: { name: 'Forsaken Bangle', base: 'Amethyst Charm', itemClass: 'Charms',
      rolls: ['22(15-25)'], values: [22], range: { min: 19.5, max: 24.75 } },
    cn: { name: '遗弃手镯', base: '紫晶咒符', itemClass: '咒符',
      rolls: ['18 (15-25)'], values: [18], range: { min: 16.25, max: 21.5 } },
  },
  'belt-charm-slots': {
    statId: 'explicit.stat_2582079000', leagueName: 'Belt Charm Slots', unit: 'beltCharmSlots', itemGroup: 'accessory', tradeCategory: 'accessory.belt',
    implicitId: 'implicit.stat_1416292992',
    global: { name: 'Bijouborne', base: 'Double Belt', itemClass: 'Belts',
      rolls: ['+2'], values: [2], range: { min: 1, max: 2 } },
    cn: { name: '珠宝承载者', base: '双重腰带', itemClass: '腰带',
      rolls: ['+2'], values: [2], range: { min: 1, max: 2 } },
  },
  'helmet-charm-slots': {
    statId: 'explicit.stat_554899692', leagueName: 'Global Charm Slots', unit: 'globalCharmSlots', itemGroup: 'armour', tradeCategory: 'armour.helmet',
    global: { name: 'Elevore', base: 'Hunter Hood', itemClass: 'Helmets',
      rolls: ['+2(1-2)'], values: [2], range: { min: 1, max: 2 } },
    cn: { name: '艾尔弗雷', base: '猎者兜帽', itemClass: '头盔',
      rolls: ['+1 (1-2)'], values: [1], range: { min: 1, max: 2 } },
  },
  'experience-gain': {
    statId: 'explicit.stat_3666934677', alternateStatId: 'explicit.stat_57434274',
    leagueName: 'Experience Gain', unit: 'experienceGain', itemGroup: 'armour', tradeCategory: 'armour.helmet',
    global: { name: 'Cornathaum', base: 'Heavy Crown', itemClass: 'Helmets', rolls: ['5'], values: [5], range: { min: 4.5, max: 5.25 } },
    cn: { name: '锋锥之帽', base: '沉重王冠', itemClass: '头盔', rolls: ['5'], values: [5], range: { min: 4.75, max: 5.5 } },
  },
}
const fixture = fixturesByMode[mode as keyof typeof fixturesByMode]
assert.ok(fixture, `Unknown price affix fixture: ${mode}`)
const scopedRoll = 'alternateStatId' in fixture
const oneLineRoll = scopedRoll || addedBlock || maximumBlock || Boolean(durationScope) || Boolean(slotScope)
  || ['attack-physical', 'physical-thorns', 'attack-chaos', 'attack-fire', 'attack-cold', 'attack-lightning'].includes(mode)
const matchedId = fixture.statId
const ambiguousIds = ['explicit.stat_1602191394', 'explicit.stat_2261942307']
const { base: canonicalBase, name: canonicalName } = fixture.global
const checksDefaultBounds = 'unit' in fixture

const fixtures = (['global', 'cn'] as const).map(realm => {
  const china = realm === 'cn'
  const locale = china ? 'zh-CN' : 'en'
  const league = `${china ? 'China' : 'Global'} ${fixture.leagueName} + 赛季`
  const sample = fixture[realm]
  const slotRealm = slotScope ? slotBaseline.realms[realm] : undefined
  const slotCase = slotScope ? slotRealm[slotScope] : undefined
  const { name, base, itemClass, rolls, values: currentValues, range } = sample
  const control = 'control' in sample ? sample.control : undefined
  const header = china ? [`物品类别：${itemClass}`, '稀有度：传奇', name, base, '--------', '物品等级：75', '--------']
    : [`Item Class: ${itemClass}`, 'Rarity: Unique', name, base, '--------', 'Item Level: 75', '--------']
  const entries = catalog.get(locale).entries
  const template = (id: string) => entries.find(entry => entry.id === id)!.text
  const observed = currentValues[0]
  const statText = template(matchedId)
  const clipboardTemplate = control && scopedRoll ? statText.replace(/\s+\([^()]+\)$/u, '') : statText
  const formatted = rolls.reduce((text, value) => text.replace('#', value), clipboardTemplate)
  const clipboardLine = slotCase ? slotCase.clipboard.modifiers.at(-1).printedLine as string
    : durationScope ? formatted.replace(/\s+\([^()]+\)$/u, '')
    : 'clipboardLine' in sample ? sample.clipboardLine : undefined
  const lines = (clipboardLine ?? formatted).split('\n').map(line => line.trim())
  const explicitMarker = china ? '{ 传奇属性 }' : '{ Unique Modifier }'
  const uniqueBlock = [...header, explicitMarker]
  const implicitId = 'implicitId' in fixture ? fixture.implicitId : undefined
  const implicitRolls = attackFire ? ['3', '5'] : rolls
  const implicitLine = slotScope === 'belt' ? slotCase.clipboard.modifiers[0].printedLine as string
    : implicitId ? implicitRolls.reduce((text, value) => text.replace('#', value), template(implicitId)) : undefined
  const implicitOnlyRaw = implicitLine && [
    ...header, china ? '{ 基底属性 }' : '{ Implicit Modifier - Base Properties }', implicitLine,
  ].join('\n')
  const raw = slotCase ? slotCase.clipboard.input as string
    : (attackFire && implicitOnlyRaw ? [implicitOnlyRaw, '--------', explicitMarker, ...lines] : [...uniqueBlock, ...lines]).join('\n')
  // Some game clipboard lines differ from the spelling required by the Electron catalog.
  const referenceRaw = slotCase ? slotCase.qualifiedInput.input as string : clipboardLine ? [...uniqueBlock, formatted].join('\n') : raw
  const controlLine = control && scopedRoll && template(fixture.alternateStatId).replace('#', control.roll)
  const rareControl = control && 'rare' in control && control.rare
  const controlRarity = rareControl ? (china ? '稀有度：稀有' : 'Rarity: Rare') : header[1]
  const controlHeading = rareControl ? (china ? '{ 前缀属性 }' : '{ Prefix Modifier }') : explicitMarker
  const globalControl = control && scopedRoll ? {
    statId: fixture.alternateStatId, line: controlLine, observed: control.observed,
    raw: [china ? `物品类别：${control.itemClass}` : `Item Class: ${control.itemClass}`, controlRarity, control.name, control.base,
      ...header.slice(4), controlHeading, controlLine].join('\n'),
  } : undefined

  // Use a synthetic rare item for the duplicate wording, without a named unique that could disambiguate it.
  const rareHeader = [...header]
  rareHeader[1] = china ? '稀有度：稀有' : 'Rarity: Rare'
  rareHeader[2] = china ? '风暴之环' : 'Storm Loop'
  const prefix = china ? '{ 前缀属性 }' : '{ Prefix Modifier }'
  const sharedLines = template(ambiguousIds[0]).replace('#', '20').split('\n')
  const ambiguousRaw = [...rareHeader, prefix, ...sharedLines].join('\n')
  const unknownLine = china ? '无法识别的后续行' : 'An unrecognized continuation'
  const unknownRaw = checksDefaultBounds ? [...uniqueBlock, lines[0], unknownLine].join('\n')
    : [...rareHeader, prefix, sharedLines[0], unknownLine].join('\n')
  const unsupportedRaw = corruptedBlood
    ? [...uniqueBlock, template('explicit.stat_331648983').replace('#', '5').replace('#', '10')].join('\n') : undefined
  const wrongSource = geminiSurge || maximumBlock || clipboardLine ? (china ? '{ 强化 }' : '{ Enhancement }')
    : oneLineRoll ? (china ? '{ 破碎的传奇属性 }' : '{ Unique Modifier (Fractured) }') : undefined
  const wrongSourceRaw = slotScope === 'belt' ? [...uniqueBlock, template('implicit.stat_1416292992').replace('#', '1')].join('\n')
    : slotScope === 'helmet' ? slotRealm.sourceControls.unqualifiedRune.input as string
      : experienceGain ? [...uniqueBlock, statText.replace('#', '2') + (china ? ' (符文)' : ' (rune)')].join('\n')
        : wrongSource && [...header, wrongSource, ...lines].join('\n')
  const duplicateRaw = oneLineRoll ? [...uniqueBlock, ...lines, uniqueBlock[uniqueBlock.length - 1], ...lines].join('\n') : undefined
  const oppositePoisonSample = poisonChance ? fixturesByMode[mode === 'local-poison' ? 'global-poison' : 'local-poison'][realm] : undefined
  const wrongItemRaw = experienceGain ? [
    ...header.slice(0, 2), ...(china ? ['金缕帽', '毛毡帽'] : ['Goldrim', 'Felt Cap']), ...uniqueBlock.slice(4), ...lines,
  ].join('\n') : slotScope === 'helmet' ? [
    ...(slotRealm.sourceControls.globalWordingOnOtherHelmet.input as string).split('\n').slice(0, -1), ...lines,
  ].join('\n') : durationScope || slotScope === 'belt' ? [
    china ? '物品类别：项链' : 'Item Class: Amulets', header[1],
    ...(china ? ['信念之砧', '血岩项链'] : ['The Anvil', 'Bloodstone Amulet']),
    ...uniqueBlock.slice(4), ...lines,
  ].join('\n') : oppositePoisonSample ? [
    china ? `物品类别：${oppositePoisonSample.itemClass}` : `Item Class: ${oppositePoisonSample.itemClass}`,
    header[1], oppositePoisonSample.name, oppositePoisonSample.base, ...uniqueBlock.slice(4), ...lines,
  ].join('\n') : geminiSurge ? [
    ...header.slice(0, 2), ...(china ? ['末后哀歌', '苍凉战弩'] : ['The Last Lament', 'Desolate Crossbow']),
    ...uniqueBlock.slice(4), ...lines,
  ].join('\n') : scopedRoll && !control ? [
    china ? '物品类别：鞋子' : 'Item Class: Boots', header[1],
    ...(china ? ['覆灭之兆', '牢靠绑腿'] : ['Wake of Destruction', 'Secured Leggings']),
    ...uniqueBlock.slice(4), ...lines,
  ].join('\n') : undefined
  const sameTextSource = 'sameTextSource' in fixture ? fixture.sameTextSource : 'rune'
  const sameTextId = matchedId.replace(/^explicit\./, `${sameTextSource}.`)
  const alternateKey = sameTextSource === 'rune' ? 'runeStat' : 'fracturedStat'
  const alternativeStats = scopedRoll ? {
    attackStat: { id: fixture.alternateStatId, text: template(fixture.alternateStatId), type: 'explicit' },
    [alternateKey]: { id: sameTextId, text: template(sameTextId), type: sameTextSource },
  } : undefined
  if (alternativeStats) assert.equal(alternativeStats[alternateKey].text, statText)
  const sameTextAlternatives = 'nonExplicitSources' in fixture ? fixture.nonExplicitSources.map(type => {
    const id = matchedId.replace(/^explicit\./, `${type}.`)
    assert.equal(template(id), statText)
    return { id, text: statText, type }
  }) : undefined

  const matcher = new XiletradeModifierMatcher(catalog.bundle(locale))
  // The Electron CN translation CSV still uses older English names for some quiver bases.
  const parserBase = china && 'cnParserBase' in fixture ? fixture.cnParserBase : canonicalBase
  const parse = (text: string, strict: boolean) => parseXiletradeItemText(text, {
    strict, language: { locale, toEnglish: value => value === base ? parserBase : value === name ? canonicalName : undefined, statToEnglish: () => undefined },
    resolveBaseType: value => catalog.resolveBaseType(locale, value),
    canonicalizeStat: (text, group, context, continuation) => matcher.match(text, group, context, continuation),
    parsingRules: catalog.get(locale).rules,
    upstreamCommit: catalog.get(locale).upstreamCommit,
  })
  const ambiguous = parse(ambiguousRaw, false).evidence.modifiers
  assert.equal(ambiguous.length, 1)
  assert.equal(ambiguous[0].status, 'ambiguous')
  assert.deepEqual([...ambiguous[0].candidateStatIds].sort(), [...ambiguousIds].sort())

  const parsed = parse(referenceRaw, true)
  const mixedImplicit = attackFire || slotScope === 'belt'
  assert.equal(parsed.evidence.modifiers.length, mixedImplicit ? 2 : 1)
  if (mixedImplicit) {
    const implicit = parsed.evidence.modifiers[0]
    assert.equal(implicit.group, 'implicit')
    assert.deepEqual(implicit.candidateStatIds, [implicitId])
    assert.deepEqual(implicit.currentValues, slotScope === 'belt' ? [slotCase.implicit.observed] : [3, 5])
  }
  const explicit = parsed.evidence.modifiers.at(-1)!
  assert.equal(explicit.original.lines.length, oneLineRoll ? 1 : 2)
  assert.equal(explicit.queryStatId, matchedId)
  assert.deepEqual(explicit.currentValues, currentValues)
  const context = catalog.resolveItemContext(locale, parsed.view)
  if (scopedRoll || 'tradeCategory' in fixture) {
    assert.deepEqual(explicit.candidateStatIds, [matchedId])
    assert.equal(context.tradeCategory || undefined, 'tradeCategory' in fixture ? fixture.tradeCategory : 'weapon.bow')
  }
  const view = { ...parsed.view, itemClass: context.itemClass ?? parsed.view.itemClass, itemClassOrigin: context.itemClassOrigin,
    tradeCategory: context.tradeCategory, ...(china ? { localized: { 'zh-CN': parsed.localized } } : {}) }
  const item = canonicalToLegacySnapshot({ item: { format: 'pob2-item', raw: parsed.raw }, view }, view, realm)
  const affix = createPriceCheckDraft(item, realm).modifiers.find(modifier => modifier.group === 'explicit')
  assert.ok(affix?.searchable && affix.valueMode === 'numeric')
  assert.equal(affix.currentValue, observed)
  const queryDefaults = { listedStatus: XILETRADE_DEFAULT_LISTED_STATUS, useBaseType: false }
  const { query, resolved, unresolved } = buildTradeQuery(item, realm, { ...queryDefaults, modifiers: [{ id: affix.id, ...range }] })
  assert.equal(resolved, 1)
  assert.equal(unresolved, 0)
  const expectStats = (body: unknown, bounds: { min: number; max?: number }) => {
    const stats = (body as { query: { stats: unknown } }).query.stats
    assert.deepEqual(JSON.parse(JSON.stringify(stats)),
      [{ type: 'and', filters: [{ id: matchedId, value: bounds }] }])
  }
  expectStats(query, range)
  const defaultCriteria = mixedImplicit ? { ...queryDefaults, modifiers: [{ id: affix.id, min: observed }] } : undefined
  const defaultQuery = checksDefaultBounds ? buildTradeQuery(item, realm, defaultCriteria).query : undefined
  if (checksDefaultBounds) expectStats(defaultQuery, { min: observed })
  if (durationScope) {
    const baseline = durationBaseline.realms[realm][durationScope]
    assert.equal(raw, baseline.advancedClipboard.input)
    assert.equal(referenceRaw, baseline.qualifiedReference.input)
    assert.deepEqual(defaultQuery, baseline.qualifiedReference.default)
    assert.deepEqual(query, baseline.qualifiedReference.edited)
  }
  const otherSlotIds = slotScope === 'belt' ? ['implicit.stat_1416292992', 'explicit.stat_554899692']
    : slotScope === 'helmet' ? ['rune.stat_554899692', 'explicit.stat_2582079000'] : []
  const otherSlotStats = otherSlotIds.map(id => {
    const entry = entries.find(candidate => candidate.id === id)
    assert.ok(entry, `Missing same-realm control Stat ${id}`)
    return { id, text: entry.text, type: entry.type }
  })
  if (slotCase) {
    assert.equal(matchedId, slotCase.explicit.id)
    assert.deepEqual(JSON.parse(JSON.stringify(defaultQuery)), slotCase.explicit.default)
    assert.deepEqual(query, slotCase.explicit.edited)
  }
  const otherDurationId = durationScope === 'flask' ? fixturesByMode['charm-duration'].statId
    : durationScope === 'charm' ? fixturesByMode['flask-duration'].statId : undefined
  const oppositeStat = otherDurationId ? { id: otherDurationId, text: template(otherDurationId), type: 'explicit' } : undefined
  return [realm, { locale, league, name, base, raw, ambiguousRaw, unknownRaw, ambiguousIds, statId: matchedId,
    lines, observed, range, query, price: { amount: china ? 11 : 7, currency: china ? 'chaos' : 'exalted' },
    ...(clipboardLine ? { referenceRaw } : {}),
    ...(checksDefaultBounds ? { unit: fixture.unit, itemGroup: fixture.itemGroup, currentValues, defaultQuery } : {}),
    ...(corruptedBlood ? { unsupportedRaw } : {}),
    ...(geminiSurge ? { statText, wrongSourceRaw } : {}),
    ...(oneLineRoll ? { statText, wrongSourceRaw, duplicateRaw } : {}),
    ...(wrongItemRaw ? { wrongItemRaw } : {}),
    ...alternativeStats,
    ...(sameTextAlternatives ? { sameTextAlternatives } : {}),
    ...(globalControl ? { globalControl } : {}),
    ...(oppositeStat ? { oppositeStat } : {}),
    ...(otherSlotStats.length ? { otherSlotStats } : {}),
    ...(implicitId ? { implicitId, implicitLine, implicitOnlyRaw } : {}),
  }] as const
})

writeFileSync(process.argv[2], JSON.stringify(Object.fromEntries(fixtures), null, 2))
