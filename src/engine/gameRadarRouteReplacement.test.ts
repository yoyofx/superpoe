import { setImmediate } from 'node:timers/promises'
import { describe, expect, it, vi } from 'vitest'
import { GameRadarMemory } from '../../electron/gameRadarMemory.js'
import type { TerrainLandmark } from '../../electron/gameRadarLandmarks.js'
import type { Poe2MemoryCoordinator } from '../../electron/poe2MemorySession.js'

vi.mock('koffi', () => ({ default: { load: () => ({ func: vi.fn() }) } }))
vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => process.cwd() },
}))

const player = { gridX: 1, gridY: 0 }
const target = { id: 'exit', label: 'Exit', kind: 'exit' as const, gridX: 23, gridY: 0, height: 0 }
const separatedPlayer = { gridX: 1, gridY: 2 }

function terrainWithWall(connected: boolean) {
  const cells = new Uint8Array(36)
  cells.fill(0x11, 0, 12)
  cells.fill(0x11, 24)
  if (connected) cells[23] = 0x10
  return { grid: { cells, width: 24, height: 3, stride: 12 }, tiles: Buffer.alloc(0), tileWidth: 1, multiplier: 1 }
}

describe('map radar route replacement', () => {
  it('keeps the last path during replanning and reconnects when the replacement is ready', async () => {
    const radar = new GameRadarMemory()
    const terrain = terrainWithWall(true)
    radar['walkRoute'](terrain, player, target)
    await setImmediate()
    const previous = radar['walkRoute'](terrain, player, target)
    expect(previous.detached).toBe(false)
    expect(previous.path?.[0]).toEqual(player)

    const replanning = radar['walkRoute'](terrain, separatedPlayer, target)
    expect(replanning.path).toEqual(previous.path)
    expect(replanning.detached).toBe(true)
    expect(radar['walkRoute'](terrain, separatedPlayer, target)).toEqual(replanning)

    await setImmediate()
    const next = radar['walkRoute'](terrain, separatedPlayer, target)
    expect(next.detached).toBe(false)
    expect(next.path?.[0]).toEqual(separatedPlayer)
    expect(next.path?.slice(-1)[0]).toEqual({ gridX: target.gridX, gridY: target.gridY })
  })

  it('clears the previous route after the replacement search confirms no path', async () => {
    const radar = new GameRadarMemory()
    const terrain = terrainWithWall(false)
    const exactTarget = { ...target, approachRadius: 0 }
    radar['walkRoute'](terrain, player, exactTarget)
    await setImmediate()
    expect(radar['walkRoute'](terrain, separatedPlayer, exactTarget).path).toBeDefined()
    await setImmediate()
    expect(radar['walkRoute'](terrain, separatedPlayer, exactTarget).path).toBeUndefined()
  })

  it('drops retained paths when the route cache is cleared', async () => {
    const radar = new GameRadarMemory()
    const terrain = terrainWithWall(true)
    radar['walkRoute'](terrain, player, target)
    await setImmediate()
    expect(radar['walkRoute'](terrain, separatedPlayer, target).path).toBeDefined()
    radar.cancelRoute()
    await setImmediate()
    expect(radar['walkRoute'](terrain, separatedPlayer, target).path).toBeUndefined()
  })
})

describe('map radar landmark lifecycle', () => {
  it('records arrival with Tab closed and tracks opened chests per instance', () => {
    const memory = {
      pid: 1, gameStatesSlot: 0xb000, moduleBase: 0, cullRva: undefined as number | undefined,
      acquire: () => {}, release: () => {}, connect: async (pid: number) => ({ status: 'connected' as const, pid }),
      read: (_address: number, _length: number) => undefined as Buffer | undefined,
      pointer: (_address: number) => 0,
    }
    const radar = new GameRadarMemory(undefined, memory as unknown as Poe2MemoryCoordinator)
    const terrainLandmarks: TerrainLandmark[] = []
    const landmark = { label: 'Landmark', kind: 'reward' as const, gridX: 110, gridY: 20, height: 0, entityId: 1 }
    const chest = { ...landmark, label: 'Supplies', gridX: 210, entityId: 2, supplies: true }
    let visible = true
    let instanceHash = 1
    let playerX = 20
    let opened = false
    const states = 0x1000, inGame = 0x2000, area = 0x3000, stateEnd = 0x4000
    const map = 0x5000, mapParent = 0x6000, worldMap = 0x7000, worldMapParent = 0x8000
    const render = 0x9000
    const pointers = new Map([
      [states + 0x90, inGame], [states + 0x18, stateEnd], [stateEnd - 0x10, inGame],
      [inGame + 0x290, area], [area + 0x610, 0xa000],
    ])
    memory.pointer = address => pointers.get(address) ?? 0
    memory.read = (address, length) => {
      const buffer = Buffer.alloc(length)
      if (address === memory.gameStatesSlot) buffer.writeBigUInt64LE(BigInt(states))
      if (address === area + 0x120) buffer.writeUInt32LE(instanceHash)
      if (address === map + 0x168 || address === mapParent + 0x168) buffer.writeUInt32LE(visible ? 0x800 : 0)
      if (address === render + 0x138) {
        buffer.writeFloatLE(playerX * 250 / 23, 0)
        buffer.writeFloatLE(20 * 250 / 23, 4)
      }
      return buffer
    }
    radar['readAreaId'] = () => 'RadarLifecycleTest'
    radar['resolveMapWidgets'] = () => ({ map, mapParent, worldMap, worldMapParent, zoom: 1 })
    radar['readUiElementGeometry'] = () => ({
      clientWidth: 1600, clientHeight: 900, x: 800, y: 450, width: 0, height: 0, cachedAt: 0,
    })
    radar['findComponent'] = () => render
    radar['readLandmarks'] = () => ({ landmarks: terrainLandmarks, footprints: new Map(), width: 1 })
    radar['readRouteTerrain'] = () => undefined
    radar['readLandmarkEntities'] = () => ({
      checkpoints: [], entrances: new Map(),
      dynamicLandmarks: new Map([['TestArea|minimap:TestIcon', { ...landmark, ruleId: 'TestArea|minimap:TestIcon' }]]),
      suppliesChests: new Map(opened ? [] : [[chest.entityId, chest]]),
      openedSuppliesChests: new Set(opened ? [chest.entityId] : []),
    })
    const frame = (target = '', boss = false, mechanics = false) => radar.readFrame(1, 1600, 900, 'walk', target, false, false, {
      entities: false, mechanics, boss,
    })
    const landmarkTarget = () => `${area}:${instanceHash}:rule:TestArea|minimap:TestIcon:entity`
    const chestTarget = () => `${area}:${instanceHash}:reward:2`
    expect(frame(landmarkTarget()).route).toBeDefined()

    visible = false
    playerX = landmark.gridX
    expect(frame().mapVisible).toBe(false)
    visible = true
    playerX = 20
    expect(frame(landmarkTarget()).route).toBeUndefined()
    expect(frame(landmarkTarget()).markers).toContainEqual(expect.objectContaining({ label: 'Landmark' }))

    playerX = chest.gridX
    expect(frame(chestTarget()).route).toBeDefined()
    opened = true
    radar['refreshLandmarksAfter'] = 0
    const afterOpening = frame(chestTarget())
    expect(afterOpening.route).toBeUndefined()
    expect(afterOpening.markers.map(marker => marker.label)).toEqual(['Landmark'])

    instanceHash++
    opened = false
    playerX = 20
    expect(frame(landmarkTarget()).route).toBeDefined()
    expect(frame(chestTarget()).markers).toContainEqual(expect.objectContaining({ label: 'Supplies' }))

    terrainLandmarks.push(
      { kind: 'boss', label: 'Boss Arena', ruleId: 'boss', tileIndex: 0, gridX: 300, gridY: 20, height: 0, estimated: true },
      { kind: 'reward', label: 'Beacon', ruleId: 'beacon', tileIndex: 0, gridX: 300, gridY: 20, height: 0, estimated: true },
      { kind: 'stairs', label: 'Stairs', ruleId: 'stairs', tileIndex: 1, gridX: 180, gridY: 20, height: 0 },
      { kind: 'temple', label: 'Waygate', ruleId: 'temple', tileIndex: 2, gridX: 240, gridY: 20, height: 0 },
      { kind: 'runestone', label: 'Runestone', ruleId: 'runestone', tileIndex: 3, gridX: 250, gridY: 20, height: 0 },
    )
    instanceHash++
    // The terrain rules are usable before any corresponding entity has spawned.
    expect(frame('', true).markers).toContainEqual(expect.objectContaining({ kind: 'boss', selected: true }))
    expect(radar.routeTargets.map(({ kind, label }) => [kind, label])).toEqual([
      ['boss', 'Boss Arena · Beacon'], ['stairs', 'Stairs'], ['reward', 'Landmark'], ['reward', 'Supplies'],
    ])
    // Toggling the layers updates targets immediately, including the underlying beacon.
    expect(frame('', false, true).markers.map(marker => marker.kind)).toEqual(['reward', 'stairs', 'temple', 'runestone', 'reward', 'reward'])
    expect(radar.routeTargets.some(target => target.label === 'Beacon')).toBe(true)

    terrainLandmarks[0].gridX = 1700
    instanceHash++
    const distantBoss = frame('', true).markers.find(marker => marker.kind === 'boss')
    expect(distantBoss).toMatchObject({ edgeDirection: expect.any(Number), selected: true })
    expect(distantBoss!.y).toBeGreaterThan(0)
    expect(distantBoss!.x).toBeLessThan(1600)
    playerX = 1500
    expect(frame('', true).markers.find(marker => marker.kind === 'boss')?.edgeDirection).toBeUndefined()
  })
})

function uiElementBuffer(address: number, values: {
  parent: number
  relativeX: number
  relativeY: number
  flags?: number
  modifierX?: number
  modifierY?: number
  scaleIndex?: number
  localScaleMultiplier?: number
  sizeWidth: number
  sizeHeight: number
}) {
  const buffer = Buffer.alloc(0x280)
  buffer.writeBigUInt64LE(BigInt(address), 0x08)
  buffer.writeBigUInt64LE(BigInt(values.parent), 0xb8)
  buffer.writeFloatLE(values.relativeX, 0x100)
  buffer.writeFloatLE(values.relativeY, 0x104)
  buffer.writeFloatLE(values.modifierX ?? 0, 0x108)
  buffer.writeFloatLE(values.modifierY ?? 0, 0x10c)
  buffer.writeFloatLE(values.localScaleMultiplier ?? 1, 0x118)
  buffer.writeUInt32LE(values.flags ?? 0, 0x168)
  buffer.writeUInt8(values.scaleIndex ?? 3, 0x172)
  buffer.writeFloatLE(values.sizeWidth, 0x270)
  buffer.writeFloatLE(values.sizeHeight, 0x274)
  return buffer
}

describe('map radar minimap geometry', () => {
  it('resolves minimap position and size through the UI parent chain and game cull', () => {
    const moduleBase = 0x400000
    const cullAddress = moduleBase + 0x10
    const root = 0x500000
    const mapParent = 0x510000
    const miniMap = 0x520000
    const cull = Buffer.alloc(4)
    cull.writeInt32LE(80, 0)
    const buffers = new Map<number, Buffer>([
      [cullAddress, cull],
      [root, uiElementBuffer(root, { parent: 0, relativeX: 0, relativeY: 0, sizeWidth: 2560, sizeHeight: 1600 })],
      [mapParent, uiElementBuffer(mapParent, {
        parent: root, relativeX: 0, relativeY: 0, modifierX: 10, modifierY: -20, sizeWidth: 2560, sizeHeight: 1600,
      })],
      [miniMap, uiElementBuffer(miniMap, {
        parent: mapParent, relativeX: 2268, relativeY: 64, flags: 0x400, sizeWidth: 260, sizeHeight: 180,
      })],
    ])
    const memory = {
      pid: undefined, gameStatesSlot: 0, moduleBase, cullRva: 0x10,
      acquire: () => {}, release: () => {}, connect: async (pid: number) => ({ status: 'connected' as const, pid }),
      read: (address: number, length: number) => buffers.get(address) ?? Buffer.alloc(length),
      pointer: (_address: number) => 0,
    }
    const radar = new GameRadarMemory(undefined, memory as unknown as Poe2MemoryCoordinator)

    expect(radar['readMinimapGeometry'](mapParent, miniMap, 1600, 900, 100)).toEqual(expect.objectContaining({
      x: (2268 + 10) * ((1600 - 160) / 2560) + 80,
      y: (64 - 20) * (900 / 1600),
      width: 260 * ((1600 - 160) / 2560),
      height: 180 * (900 / 1600),
    }))
  })
})

describe('map radar minimap frame', () => {
  it('draws on the minimap when the large map is hidden and clips outside targets', () => {
    const states = 0x1000, inGame = 0x2000, area = 0x3000, stateEnd = 0x4000
    const map = 0x5000, miniMap = 0x6000, mapParent = 0x7000, worldMap = 0x8000, worldMapParent = 0x9000
    const render = 0xa000, player = 0xb000
    let largeVisible = false
    const pointers = new Map([
      [states + 0x90, inGame], [states + 0x18, stateEnd], [stateEnd - 0x10, inGame],
      [inGame + 0x290, area], [area + 0x610, player],
    ])
    const memory = {
      pid: 1, gameStatesSlot: 0xc000, moduleBase: 0, cullRva: undefined as number | undefined,
      acquire: () => {}, release: () => {}, connect: async (pid: number) => ({ status: 'connected' as const, pid }),
      read: (_address: number, _length: number) => undefined as Buffer | undefined,
      pointer: (address: number) => pointers.get(address) ?? 0,
    }
    const radar = new GameRadarMemory(undefined, memory as unknown as Poe2MemoryCoordinator)
    memory.read = (address, length) => {
      const buffer = Buffer.alloc(length)
      if (address === memory.gameStatesSlot) buffer.writeBigUInt64LE(BigInt(states))
      if (address === area + 0x120) buffer.writeUInt32LE(1)
      if (address === mapParent + 0x168) buffer.writeUInt32LE(0x800)
      if (address === map + 0x168) buffer.writeUInt32LE(largeVisible ? 0x800 : 0)
      if (address === miniMap + 0x168) buffer.writeUInt32LE(0x800)
      if (address === miniMap + 0x350) {
        buffer.writeFloatLE(0, 0)
        buffer.writeFloatLE(0, 4)
        buffer.writeFloatLE(10, 8)
        buffer.writeFloatLE(-20, 12)
      }
      if (address === render + 0x138) {
        buffer.writeFloatLE(20 * 250 / 23, 0)
        buffer.writeFloatLE(20 * 250 / 23, 4)
      }
      return buffer
    }
    radar['readAreaId'] = () => 'RadarMinimapTest'
    radar['resolveMapWidgets'] = () => ({
      map, miniMap, mapParent, worldMap, worldMapParent, zoom: 1, miniMapZoom: 1,
    })
    radar['readMinimapGeometry'] = () => ({
      mapParent, miniMap, clientWidth: 1600, clientHeight: 900, x: 1200, y: 40, width: 300, height: 200, cachedAt: 0,
    })
    radar['readUiElementGeometry'] = () => ({
      clientWidth: 1600, clientHeight: 900, x: 800, y: 450, width: 0, height: 0, cachedAt: 0,
    })
    radar['findComponent'] = () => render
    const landmarks: TerrainLandmark[] = [
      { label: 'Lantern', kind: 'reward', gridX: 20, gridY: 20, height: 0, tileIndex: 0 },
      { label: 'Far reward', kind: 'reward', gridX: 10000, gridY: 10000, height: 0, tileIndex: 1 },
    ]
    radar['readLandmarks'] = () => ({ landmarks, footprints: new Map(), width: 1 })
    radar['readLandmarkEntities'] = () => ({
      checkpoints: [], entrances: new Map(), dynamicLandmarks: new Map(),
      suppliesChests: new Map(), openedSuppliesChests: new Set(),
    })
    radar['readRouteTerrain'] = () => undefined
    const layers = { entities: false, mechanics: false, boss: false }

    const frame = radar.readFrame(1, 1600, 900, 'off', '', false, false, layers)
    expect(frame.mapVisible).toBe(true)
    expect(frame.viewport).toEqual({ x: 1200, y: 40, width: 300, height: 200, kind: 'minimap' })
    expect(frame.markers).toContainEqual(expect.objectContaining({ label: 'Lantern', x: 1355, y: 120 }))
    expect(frame.markers.some(marker => marker.label === 'Far reward')).toBe(false)

    largeVisible = true
    const large = radar.readFrame(1, 1600, 900, 'off', '', false, false, layers)
    expect(large.viewport).toEqual({ x: 0, y: 0, width: 1600, height: 900, kind: 'large' })
  })

  it('uses the scaled large-map UI center and reapplies its zoom to projected markers', () => {
    const states = 0x1000, inGame = 0x2000, area = 0x3000, stateEnd = 0x4000
    const map = 0x5000, mapParent = 0x7000, worldMap = 0x8000, worldMapParent = 0x9000
    const render = 0xa000, player = 0xb000
    const pointers = new Map([
      [states + 0x90, inGame], [states + 0x18, stateEnd], [stateEnd - 0x10, inGame],
      [inGame + 0x290, area], [area + 0x610, player],
    ])
    const memory = {
      pid: 1, gameStatesSlot: 0xc000, moduleBase: 0, cullRva: undefined as number | undefined,
      acquire: () => {}, release: () => {}, connect: async (pid: number) => ({ status: 'connected' as const, pid }),
      read: (_address: number, _length: number) => undefined as Buffer | undefined,
      pointer: (address: number) => pointers.get(address) ?? 0,
    }
    const radar = new GameRadarMemory(undefined, memory as unknown as Poe2MemoryCoordinator)
    let zoom = 0.5
    memory.read = (address, length) => {
      const buffer = Buffer.alloc(length)
      if (address === memory.gameStatesSlot) buffer.writeBigUInt64LE(BigInt(states))
      if (address === area + 0x120) buffer.writeUInt32LE(1)
      if (address === mapParent + 0x168 || address === map + 0x168) buffer.writeUInt32LE(0x800)
      if (address === render + 0x138) {
        buffer.writeFloatLE(20 * 250 / 23, 0)
        buffer.writeFloatLE(20 * 250 / 23, 4)
      }
      return buffer
    }
    radar['readAreaId'] = () => 'RadarLargeMapProjectionTest'
    radar['resolveMapWidgets'] = () => ({ map, mapParent, worldMap, worldMapParent, zoom })
    radar['readUiElementGeometry'] = () => ({
      clientWidth: 1600, clientHeight: 900, x: 810.5, y: 465.25, width: 0, height: 0, cachedAt: 0,
    })
    radar['findComponent'] = () => render
    radar['readLandmarks'] = () => ({
      landmarks: [{ label: 'Exit', kind: 'exit', gridX: 43, gridY: 20, height: 0, tileIndex: 0 }],
      footprints: new Map(),
      width: 1,
    })
    radar['readLandmarkEntities'] = () => ({
      checkpoints: [], entrances: new Map(), dynamicLandmarks: new Map(),
      suppliesChests: new Map(), openedSuppliesChests: new Set(),
    })
    radar['readRouteTerrain'] = () => undefined
    const layers = { entities: false, mechanics: false, boss: false }
    const project = () => {
      const frame = radar.readFrame(1, 1600, 900, 'off', '', false, false, layers)
      return frame.markers.find(marker => marker.label === 'Exit')!
    }
    const diagonal = Math.hypot(2560, 1600)
    const expected = (currentZoom: number) => {
      const projection = diagonal * (900 / 1600) * currentZoom * 0.187812 / 240
      const horizontal = projection * Math.cos(38.7 * Math.PI / 180)
      const vertical = projection * Math.sin(38.7 * Math.PI / 180)
      return { x: Math.round(810.5 + 0.6 + 23 * horizontal), y: Math.round(465.25 + 0.3 - 23 * vertical) }
    }

    expect(project()).toMatchObject(expected(0.5))
    zoom = 1.5
    expect(project()).toMatchObject(expected(1.5))
  })
})
