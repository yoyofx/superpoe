import { mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  getLandmarkRules, indexLandmarkFootprints, matchLandmarkEntrances, selectLandmarkAnchors, terrainGridOffset,
  type LandmarkEntrance, type TerrainLandmark,
} from '../../electron/gameRadarLandmarks.js'

let userData: string

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => userData },
}))

const transitionKey = 'metadata/terrain/example/areatransitions/bridge.tdt/2/1'

beforeAll(() => {
  userData = mkdtempSync(join(tmpdir(), 'superpoe-radar-rules-'))
  const directory = join(userData, 'game-overlays')
  mkdirSync(directory)
  writeFileSync(join(directory, 'important_tgt_files.txt'), '\uFEFF' + JSON.stringify({
    '*': {
      'Metadata/Terrain/Example/AreaTransitions/Bridge.tdtx:2-y:1': 'Global label',
      'Metadata/Terrain/Example/Reward.tdtx:0-y:0': 'Global reward',
    },
    common: {
      'Metadata/Terrain/Example/AreaTransitions/Bridge.tdtx:2-y:1': 'Common label',
    },
    TestArea: {
      'Metadata\\Terrain\\Example\\AreaTransitions\\BRIDGE.TDTX:2-y:1': 'Local bridge',
      'Metadata/Terrain/Example/OtherReward.tdtxx:1-y:0': 'Other reward',
      'Metadata/Terrain/Example/Invalid.tdtx:256-y:0': 'Invalid terrain',
      'Metadata/Monsters/Lever': 'Lever',
    },
    G1_4: {
      'Metadata/Terrain/Woods/AreaTransitions/redvale_transition_02_oldforest.tdtx:3-y:4': 'The Red Vale',
    },
    G4_3_1: {
      'Metadata/Terrain/Islands/Tiles/TropicalIsland/Features/Shark_Arena_02.tdtx:2-y:3': 'Updated shark',
      'Metadata/Terrain/Example/shark_arena_02.tdtx:2-y:3': 'Another template',
    },
  }))
})

afterAll(() => {
  const directory = join(userData, 'game-overlays')
  unlinkSync(join(directory, 'important_tgt_files.txt'))
  rmdirSync(directory)
  rmdirSync(userData)
})

it('imports terrain rules into an area without built-in rules and applies the most specific rule', () => {
  const rules = getLandmarkRules('TestArea') ?? {}
  expect(Object.fromEntries(Object.entries(rules).filter(([key]) => key.startsWith('metadata/terrain/example/')))).toEqual({
    [transitionKey]: { kind: 'exit', label: 'Local bridge' },
    'metadata/terrain/example/reward.tdt/0/0': { kind: 'reward', label: 'Global reward' },
    'metadata/terrain/example/otherreward.tdt/1/0': { kind: 'reward', label: 'Other reward' },
  })
  expect(getLandmarkRules('AnotherArea')?.[transitionKey]).toEqual({ kind: 'exit', label: 'Common label' })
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

  it('uses the configured boss only when its entity type and arena both match', () => {
    const entityPath = 'metadata/monsters/example/boss'
    const bossLandmark = { ...reward, entityPath }
    const boss: LandmarkEntrance = { ...arenaDoor, kind: 'boss', entityPath }
    const unrelated = { ...boss, entityPath: 'metadata/monsters/example/summon' }
    const misplaced = { ...boss, gridX: 101 }
    const resolve = (entities: LandmarkEntrance[]) =>
      matchLandmarkEntrances([bossLandmark], entities, footprints, 6, 23, 250)
    expect(resolve([unrelated, misplaced]).size).toBe(0)
    expect(resolve([arenaDoor, unrelated, misplaced])).toEqual(new Map([[bossLandmark, arenaDoor]]))
    expect(resolve([arenaDoor, unrelated, misplaced, boss])).toEqual(new Map([[bossLandmark, boss]]))
    expect(resolve([boss, arenaDoor])).toEqual(new Map([[bossLandmark, boss]]))
    expect(resolve([boss, { ...boss, gridX: 7 }, arenaDoor])).toEqual(new Map([[bossLandmark, arenaDoor]]))
  })

  it('follows a changed upstream subtile and keeps overrides tied to the full terrain path', () => {
    const rules = getLandmarkRules('G4_3_1')
    const shark = 'metadata/terrain/islands/tiles/tropicalisland/features/shark_arena_02.tdt'
    expect(rules?.[`${shark}/2/3`]).toEqual({ kind: 'reward', label: '巨白鲨', refinesOrigin: true })
    expect(rules?.[`${shark}/0/0`]).toEqual({ kind: 'reward', label: '巨白鲨' })
    expect(rules?.['metadata/terrain/example/shark_arena_02.tdt/2/3']).toEqual({
      kind: 'reward', label: 'Another template',
    })
  })

  it('replaces a non-origin subtile when the upstream moves it', () => {
    const rules = getLandmarkRules('G1_4')
    const terrain = 'metadata/terrain/woods/areatransitions/redvale_transition_02_oldforest.tdt'
    expect(rules?.[`${terrain}/2/4`]).toBeUndefined()
    expect(rules?.[`${terrain}/3/4`]).toEqual({ kind: 'exit', label: '赤谷' })
  })

  it('loads the bundled upstream table independently of the optional import and attaches boss metadata', () => {
    const rules = getLandmarkRules('G4_3_2')
    expect(rules?.['metadata/terrain/islands/tiles/coraldungeon/features/sirendonut_01.tdt/0/0']).toEqual({
      kind: 'reward', label: '葬歌之声戴娅摩菈', entityPath: 'Metadata/Monsters/SirenMonster/SirenBoss',
    })
  })

  it('replaces the origin only in the placement where the finer subtile was found', () => {
    const preferred = { ...reward, tileIndex: 1, gridX: 23, refinesOrigin: true } as const
    const otherPlacement = { ...reward, tileIndex: 3, gridX: 69 }
    const selected = selectLandmarkAnchors([reward, preferred, otherPlacement], footprints)
    expect(selected).toEqual([preferred, otherPlacement])
    expect(matchLandmarkEntrances(selected, [arenaDoor], footprints, 6, 23, 250)).toEqual(new Map([[preferred, arenaDoor]]))
    expect(selectLandmarkAnchors([reward, otherPlacement], footprints)).toEqual([reward, otherPlacement])
  })

  it('loads existing game-template checkpoint positions', () => {
    const checkpoint = Object.values(getLandmarkRules('G1_13_1') ?? {}).find(rule => rule?.checkpointPlacement)
    const placement = checkpoint?.checkpointPlacement
    if (!placement) throw new Error('Missing checkpoint placement')
    expect(terrainGridOffset(placement, 0, 23)).toEqual(placement.gridOffset)
  })
})
