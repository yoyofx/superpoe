import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  getDynamicLandmarkRules, getLandmarkRules, getTerrainMechanicRule, indexLandmarkFootprints, matchLandmarkEntrances,
  normalizeLandmarkTerrainPath, prepareLandmarkRules,
  type LandmarkEntrance, type TerrainLandmark,
} from '../../electron/gameRadarLandmarks.js'

const { loadRuleSource } = vi.hoisted(() => ({ loadRuleSource: vi.fn() }))

vi.mock('../../electron/gameRadarRuleSource.js', () => ({ loadGameHelperRuleSource: loadRuleSource }))
vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

const bridge = 'Metadata/Terrain/Example/AreaTransitions/Bridge.tdtx:2-y:1'
const bridgeKey = 'metadata/terrain/example/areatransitions/bridge.tdt/2/1'
const aliases = 'entity:Metadata/Monsters/Example/Reward|Metadata/Chests/Example/Reward'
const boss = 'Metadata/Terrain/Maps/Bluff/Tiles/Feature/Beacon_01.tdtx:0-y:0'
const stairs = 'Metadata/Terrain/Maps/SwampTower/Tiles/CentrePillar_02.tdtx:1-y:5'

beforeAll(async () => {
  const important = {
    common: { [bridge]: 'Common label', 'minimap:CommonIcon': 'Common icon' },
    G4_8a: {
      [bridge]: 'Area label',
      [aliases]: 'Alias reward',
      'minimap:G4_3_1_WhaleCarcass': 'Bloated Whale Carcass',
      'Metadata/Monsters/Example/Lever': 'Lever',
    },
    G1_4: {
      'Metadata/Terrain/Woods/AreaTransitions/redvale_transition_02_oldforest.tdtx:3-y:4': 'The Red Vale',
    },
    G3_8: { 'minimap:G3_8_ParasiteRare': "Parasite's Lair" },
  }
  const files = { important_tgt_files: important, boss_arena_tgt_files: { [boss]: 'Boss' }, stairs_tgt_files: { [stairs]: 'Stairs' } }
  loadRuleSource.mockImplementation(async (source: keyof typeof files) => Buffer.from('\uFEFF' + JSON.stringify(files[source])))
  await prepareLandmarkRules()
})

it('keeps area and common terrain rules independent', () => {
  expect(getLandmarkRules('G4_8a').flatMap(group => group.get(bridgeKey) ?? [])).toEqual([
    { kind: 'exit', label: 'Area label', ruleId: `G4_8a|${bridge}` },
    { kind: 'exit', label: 'Common label', ruleId: `common|${bridge}` },
  ])
  expect(getLandmarkRules('G4_8b').flatMap(group => group.get(bridgeKey) ?? []).map(rule => rule.label)).toEqual(['Common label'])
})

it('applies the two flat upstream tables in areas outside the campaign rules', () => {
  const rules = getLandmarkRules('EndgameExample')
  const lookup = (key: string) => rules.flatMap(group => group.get(key) ?? [])
  expect(lookup('metadata/terrain/maps/bluff/tiles/feature/beacon_01.tdt/0/0')).toEqual([
    { kind: 'boss', label: '首领房', ruleId: `boss_arena_tgt_files|${boss}` },
  ])
  expect(lookup('metadata/terrain/maps/swamptower/tiles/centrepillar_02.tdt/1/5')).toEqual([
    { kind: 'stairs', label: '楼梯', ruleId: `stairs_tgt_files|${stairs}` },
  ])
})

it('uses the verified Willow arena only in the Willow area', () => {
  const key = 'metadata/terrain/maps/willow/tiles/arena_flat2.tdt/4/4'
  expect(getLandmarkRules('MapWillow').flatMap(group => group.get(key) ?? [])).toMatchObject([
    { kind: 'boss', label: '首领房' },
  ])
  expect(getLandmarkRules('MapRazedFields').some(group => group.has(key))).toBe(false)
})

it('matches the waygate and campaign runestone terrain only at the upstream subtile', () => {
  const temple = normalizeLandmarkTerrainPath('Metadata/Terrain/Leagues/Incursion/Tiles/Features/Waygates/WaygateDevice_01.tdtx')
  const runestone = normalizeLandmarkTerrainPath('Metadata/Terrain/Leagues/Expedition/Tiles/CampaignRunes/Runestone_01.tdtx')
  expect(getTerrainMechanicRule(temple, 1, 1)?.kind).toBe('temple')
  expect(getTerrainMechanicRule(runestone, 1, 1)?.kind).toBe('runestone')
  expect(getTerrainMechanicRule(temple, 1, 2)).toBeUndefined()
  expect(getTerrainMechanicRule(runestone.replace('campaignrunes', 'features'), 1, 1)).toBeUndefined()
})

it('uses current-area entity alternatives and exact minimap icon states', () => {
  const rules = getDynamicLandmarkRules('G4_8a')
  for (const path of ['metadata/monsters/example/reward', 'metadata/chests/example/reward']) {
    expect(rules.entityPaths.get(path)).toEqual({ kind: 'reward', label: 'Alias reward', ruleId: `G4_8a|${aliases}` })
  }
  expect(rules.entityPaths.has('metadata/monsters/example/lever')).toBe(false)
  expect([...rules.minimapIcons.keys()]).toEqual(['G4_3_1_WhaleCarcassActive', 'G4_3_1_WhaleCarcassInactive'])
  expect(rules.minimapIcons.get('G4_3_1_WhaleCarcassInactive')?.label).toBe('膨胀的鲸鱼尸体')
  expect(getDynamicLandmarkRules('G4_8b').entityPaths.size).toBe(0)
  expect(getDynamicLandmarkRules('G4_8b').minimapIcons.size).toBe(0)
  expect(getDynamicLandmarkRules('G3_8').minimapIcons.get('G3_8_ParasiteRareActive')?.label).toBe('寄生虫巢穴')
})

it('translates the upstream name at the updated subtile', () => {
  const [area] = getLandmarkRules('G1_4')
  const terrain = 'metadata/terrain/woods/areatransitions/redvale_transition_02_oldforest.tdt'
  expect(area.has(`${terrain}/2/4`)).toBe(false)
  expect(area.get(`${terrain}/3/4`)?.[0]?.label).toBe('赤谷')
})

const reward: TerrainLandmark = { kind: 'reward', label: '竞技场', tileIndex: 0, gridX: 0, gridY: 0, height: 0 }
const exit: TerrainLandmark = { kind: 'exit', label: '出口', tileIndex: 3, gridX: 69, gridY: 0, height: 0 }
const rise = [-180, -80] as const
const arenaDoor: LandmarkEntrance = { kind: 'arena', gridX: 39, gridY: 7, height: rise[0] }
const exitDoor: LandmarkEntrance = { kind: 'exit', gridX: 101, gridY: 9, height: rise[1] }
const footprints = indexLandmarkFootprints(6, 1, [0, 3], index => ({
  file: index < 2 ? 1 : index < 5 && index > 2 ? 2 : 3,
  rotation: index < 2 ? 0 : 2,
  x: index < 2 ? index : 4 - index, y: 0, height: 0,
}))
const match = (entrances: LandmarkEntrance[]) => matchLandmarkEntrances([reward, exit], entrances, footprints, 6, 23, 250)

describe('terrain landmark placement', () => {
  it('locates the unique boss entrance and exit inside their placed terrain', () => {
    expect(match([arenaDoor, exitDoor])).toEqual(new Map([[reward, arenaDoor], [exit, exitDoor]]))
  })

  it('keeps estimates for different terrain, incompatible types and other elevations', () => {
    expect(match([
      { ...arenaDoor, gridX: 50 },
      { ...arenaDoor, kind: 'exit' },
      { ...exitDoor, height: 700 },
    ]).size).toBe(0)
  })

  it('keeps an estimate when there are multiple doors of the same type on one footprint', () => {
    expect(match([arenaDoor, { ...arenaDoor, gridX: 7 }, exitDoor])).toEqual(new Map([[exit, exitDoor]]))
  })
})
