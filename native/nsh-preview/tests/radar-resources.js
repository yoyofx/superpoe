// Memory is simulated in this isolated reader test. No game process is opened.
function mockResources({
  life = 875,
  maximumLife = 1000,
  mana = 350,
  maximumMana = 1000,
  reservedFlat = 175,
  reservedPercent = 1250,
  missingPlayer = false,
  wrongState = false,
  emptyComponents = false,
  wrongOwner = false,
  unreadableMana = false,
} = {}) {
  const data = new DataView(new ArrayBuffer(0x20000))
  const pointer = (address, value) => data.setBigUint64(address, BigInt(value), true)
  const integer = (address, value) => data.setInt32(address, value, true)
  const states = 0x1000, inGame = 0x2000, active = 0x3000, area = 0x4000
  const player = 0x5000, details = 0x6000, lookup = 0x7000, entries = 0x8000
  const components = 0x9000, name = 0xa000, lifeComponent = 0xb000
  pointer(gameSlot, states)
  pointer(states + 0x90, inGame)
  pointer(states + 0x18, active)
  pointer(active - 0x10, wrongState ? 0 : inGame)
  pointer(inGame + 0x290, area)
  pointer(area + 0x610, missingPlayer ? 0 : player)
  pointer(player + 8, details)
  pointer(details + 0x28, lookup)
  pointer(lookup + 0x28, entries)
  pointer(lookup + 0x30, entries + (emptyComponents ? 0 : 16))
  pointer(entries, name)
  integer(entries + 8, 0)
  for (const [index, value] of [...'Life\0'].entries()) data.setUint8(name + index, value.charCodeAt(0))
  pointer(player + 0x10, components)
  pointer(player + 0x18, components + 8)
  pointer(components, lifeComponent)
  pointer(lifeComponent + 8, wrongOwner ? 0 : player)
  integer(lifeComponent + 0x1b0 + 0x2c, maximumLife)
  integer(lifeComponent + 0x1b0 + 0x30, life)
  integer(lifeComponent + 0x208 + 0x2c, maximumMana)
  integer(lifeComponent + 0x208 + 0x30, mana)
  integer(lifeComponent + 0x208 + 0x10, reservedFlat)
  integer(lifeComponent + 0x208 + 0x14, reservedPercent)
  globalThis.readGameBytes = (address, size) => {
    if (!Number.isSafeInteger(address) || address < 0 || address + size > data.byteLength) return
    if (unreadableMana && address === lifeComponent + 0x208 + 0x2c) return
    return data.buffer.slice(address, address + size)
  }
}
