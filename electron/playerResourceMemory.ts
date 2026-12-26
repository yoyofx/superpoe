import { Poe2MemoryCoordinator } from './poe2MemorySession.js'
import type { PlayerResourceSnapshot, PlayerResourceValue } from '../src/types/autoPotion.js'

const GAME_STATE = {
  currentStateEnd: 0x18,
  inGameState: 0x90,
  area: 0x290,
  player: 0x610,
}

// GameHelper2 LifeOffset layout. Health current is 0x1E0, which the radar
// already reads for monster Life components. Mana current is 0x238.
const LIFE = {
  health: 0x1b0,
  mana: 0x208,
  total: 0x2c,
  current: 0x30,
  reservedFlat: 0x10,
  reservedPercent: 0x14,
}

function resourceValue(current: number, maximum: number): PlayerResourceValue | undefined {
  if (!Number.isSafeInteger(current) || !Number.isSafeInteger(maximum) || current < 0 || maximum <= 0) return
  return { current, maximum, percent: Math.max(0, Math.min(100, Math.round(current / maximum * 100))) }
}

export class PlayerResourceMemoryReader {
  constructor(private readonly memory: Poe2MemoryCoordinator) {}

  read(): PlayerResourceSnapshot | undefined {
    const slot = this.memory.gameStatesSlot
    if (!slot) return
    const statePointer = this.memory.read(slot, 8)
    if (!statePointer) return
    const states = Number(statePointer.readBigUInt64LE())
    const inGame = this.memory.pointer(states + GAME_STATE.inGameState)
    const currentState = this.memory.pointer(states + GAME_STATE.currentStateEnd)
    if (!inGame || !currentState || this.memory.pointer(currentState - 0x10) !== inGame) return

    const area = this.memory.pointer(inGame + GAME_STATE.area)
    const player = area ? this.memory.pointer(area + GAME_STATE.player) : 0
    if (!player) return
    const details = this.memory.pointer(player + 8)
    const lifeIndex = this.componentIndex(details, 'Life')
    if (lifeIndex == null || lifeIndex < 0) return
    const life = this.componentAt(player, lifeIndex)
    if (!life) return

    const health = this.readVital(life + LIFE.health)
    const mana = this.readVital(life + LIFE.mana)
    if (!health || health.current <= 0 || !mana) return

    const manaReservedFlat = this.memory.read(life + LIFE.mana + LIFE.reservedFlat, 4)?.readInt32LE()
    const manaReservedPercent = this.memory.read(life + LIFE.mana + LIFE.reservedPercent, 4)?.readInt32LE()
    if (manaReservedFlat == null || manaReservedPercent == null || manaReservedFlat < 0 || manaReservedPercent < 0 || manaReservedPercent > 10_000) return
    const reservedPercent = Math.ceil(manaReservedPercent / 10_000 * mana.maximum)
    const unreservedMana = mana.maximum - reservedPercent - manaReservedFlat
    const manaValue = resourceValue(mana.current, unreservedMana)
    if (!manaValue) return

    return { life: health, mana: manaValue, updatedAt: Date.now() }
  }

  private readVital(address: number): PlayerResourceValue | undefined {
    const bytes = this.memory.read(address + LIFE.total, LIFE.current - LIFE.total + 4)
    if (!bytes) return
    return resourceValue(bytes.readInt32LE(LIFE.current - LIFE.total), bytes.readInt32LE())
  }

  private componentIndex(details: number, componentName: string): number | undefined {
    if (!details) return
    const lookup = this.memory.pointer(details + 0x28)
    if (!lookup) return
    const entries = this.memory.read(lookup + 0x28, 16)
    if (!entries) return
    const first = Number(entries.readBigUInt64LE(0))
    const end = Number(entries.readBigUInt64LE(8))
    const length = end - first
    if (length < 0 || length > 4096 || length % 16 !== 0) return
    const names = length ? this.memory.read(first, length) : Buffer.alloc(0)
    if (!names) return
    for (let offset = 0; offset < length; offset += 16) {
      const index = names.readInt32LE(offset + 8)
      if (index < 0) continue
      const name = this.memory.read(Number(names.readBigUInt64LE(offset)), componentName.length + 1)?.toString('ascii')
      if (name === componentName + '\0') return index
    }
    return -1
  }

  private componentAt(entity: number, index: number): number {
    const components = this.memory.read(entity + 0x10, 16)
    if (!components) return 0
    const start = Number(components.readBigUInt64LE(0))
    const end = Number(components.readBigUInt64LE(8))
    if ((index + 1) * 8 > end - start) return 0
    const component = this.memory.pointer(start + index * 8)
    return component && this.memory.pointer(component + 8) === entity ? component : 0
  }
}
