import { describe, expect, it, vi } from 'vitest'
import { PlayerResourceMemoryReader } from '../../electron/playerResourceMemory.js'
import type { Poe2MemoryCoordinator } from '../../electron/poe2MemorySession.js'

const ADDRESS = {
  slot: 0x10000, states: 0x20000, inGame: 0x30000, currentState: 0x31000,
  area: 0x40000, player: 0x50000, details: 0x60000, lookup: 0x70000,
  names: 0x80000, firstName: 0x90000, lifeName: 0x91000, components: 0xa0000, life: 0xb0000,
}

function pointerBuffer(...values: number[]): Buffer {
  const bytes = Buffer.alloc(values.length * 8)
  values.forEach((value, index) => bytes.writeBigUInt64LE(BigInt(value), index * 8))
  return bytes
}

function intBuffer(...values: number[]): Buffer {
  const bytes = Buffer.alloc(values.length * 4)
  values.forEach((value, index) => bytes.writeInt32LE(value, index * 4))
  return bytes
}

function fixture() {
  const a = ADDRESS
  const pointers = new Map<number, number>([
    [a.states + 0x90, a.inGame], [a.states + 0x18, a.currentState],
    [a.currentState - 0x10, a.inGame], [a.inGame + 0x290, a.area],
    [a.area + 0x610, a.player], [a.player + 8, a.details],
    [a.details + 0x28, a.lookup], [a.components + 8, a.life], [a.life + 8, a.player],
  ])
  const names = Buffer.alloc(32)
  names.writeBigUInt64LE(BigInt(a.firstName), 0)
  names.writeInt32LE(0, 8)
  names.writeBigUInt64LE(BigInt(a.lifeName), 16)
  names.writeInt32LE(1, 24)
  const memoryBytes = new Map<number, Buffer>([
    [a.slot, pointerBuffer(a.states)], [a.lookup + 0x28, pointerBuffer(a.names, a.names + names.length)],
    [a.names, names], [a.firstName, Buffer.from('Position\0')], [a.lifeName, Buffer.from('Life\0')],
    [a.player + 0x10, pointerBuffer(a.components, a.components + 16)],
    [a.life + 0x1b0 + 0x2c, intBuffer(200, 100)],
    [a.life + 0x208 + 0x2c, intBuffer(1000, 388)],
    [a.life + 0x208 + 0x10, intBuffer(100)], [a.life + 0x208 + 0x14, intBuffer(1250)],
  ])
  const memory = {
    gameStatesSlot: a.slot,
    pointer: vi.fn((address: number) => pointers.get(address) || 0),
    read: vi.fn((address: number, size: number) => {
      const bytes = memoryBytes.get(address)
      return bytes && bytes.length >= size ? bytes.subarray(0, size) : undefined
    }),
  }
  return { reader: new PlayerResourceMemoryReader(memory as unknown as Poe2MemoryCoordinator), memory, pointers, memoryBytes }
}

describe('player resource memory reader using synthetic memory', () => {
  it('reads the player Life component and calculates unreserved mana', () => {
    const { reader } = fixture()
    expect(reader.read()).toEqual({
      life: { current: 100, maximum: 200, percent: 50 },
      mana: { current: 388, maximum: 775, percent: 50 },
      updatedAt: expect.any(Number),
    })
  })

  it('preserves both readings when the player has zero life', () => {
    const { reader, memoryBytes } = fixture()
    memoryBytes.set(ADDRESS.life + 0x1b0 + 0x2c, intBuffer(200, 0))
    expect(reader.read()).toMatchObject({
      life: { current: 0, maximum: 200, percent: 0 },
      mana: { current: 388, maximum: 775, percent: 50 },
    })
  })

  it('clamps percentages when current mana exceeds the unreserved maximum', () => {
    const { reader, memoryBytes } = fixture()
    memoryBytes.set(ADDRESS.life + 0x208 + 0x2c, intBuffer(1000, 1000))
    expect(reader.read()?.mana).toEqual({ current: 1000, maximum: 775, percent: 100 })
  })

  it.each([
    ['missing session slot', (f: ReturnType<typeof fixture>) => { f.memory.gameStatesSlot = 0 }],
    ['missing game state', (f: ReturnType<typeof fixture>) => { f.memoryBytes.delete(ADDRESS.slot) }],
    ['inactive game state', (f: ReturnType<typeof fixture>) => { f.pointers.set(ADDRESS.currentState - 0x10, 0) }],
    ['missing player', (f: ReturnType<typeof fixture>) => { f.pointers.set(ADDRESS.area + 0x610, 0) }],
    ['missing component name', (f: ReturnType<typeof fixture>) => { f.memoryBytes.delete(ADDRESS.lifeName) }],
    ['malformed component table', (f: ReturnType<typeof fixture>) => { f.memoryBytes.set(ADDRESS.lookup + 0x28, pointerBuffer(ADDRESS.names, ADDRESS.names + 17)) }],
    ['component index outside the vector', (f: ReturnType<typeof fixture>) => { f.memoryBytes.set(ADDRESS.player + 0x10, pointerBuffer(ADDRESS.components, ADDRESS.components + 8)) }],
    ['component owner mismatch', (f: ReturnType<typeof fixture>) => { f.pointers.set(ADDRESS.life + 8, 0) }],
    ['missing health bytes', (f: ReturnType<typeof fixture>) => { f.memoryBytes.delete(ADDRESS.life + 0x1b0 + 0x2c) }],
    ['negative health', (f: ReturnType<typeof fixture>) => { f.memoryBytes.set(ADDRESS.life + 0x1b0 + 0x2c, intBuffer(200, -1)) }],
    ['zero health maximum', (f: ReturnType<typeof fixture>) => { f.memoryBytes.set(ADDRESS.life + 0x1b0 + 0x2c, intBuffer(0, 1)) }],
    ['negative mana', (f: ReturnType<typeof fixture>) => { f.memoryBytes.set(ADDRESS.life + 0x208 + 0x2c, intBuffer(1000, -1)) }],
    ['missing mana reservation', (f: ReturnType<typeof fixture>) => { f.memoryBytes.delete(ADDRESS.life + 0x208 + 0x10) }],
    ['negative mana reservation', (f: ReturnType<typeof fixture>) => { f.memoryBytes.set(ADDRESS.life + 0x208 + 0x10, intBuffer(-1)) }],
    ['invalid percentage reservation', (f: ReturnType<typeof fixture>) => { f.memoryBytes.set(ADDRESS.life + 0x208 + 0x14, intBuffer(10001)) }],
    ['fully reserved mana', (f: ReturnType<typeof fixture>) => { f.memoryBytes.set(ADDRESS.life + 0x208 + 0x14, intBuffer(10000)) }],
  ])('rejects %s rather than returning a stale resource snapshot', (_label, damage) => {
    const test = fixture()
    expect(test.reader.read()).toBeDefined()
    damage(test)
    expect(test.reader.read()).toBeUndefined()
  })
})
