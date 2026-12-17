// Loaded only by the isolated QuickJS reader test, in place of the Windows byte source.
function mockMap(layout, { zoom = 1, worldOpen, parentHidden, canvasHidden, miniZoom, brokenWorld } = {}) {
  const data = new DataView(new ArrayBuffer(0x10000))
  globalThis.readGameBytes = (address, size) => data.buffer.slice(address, address + size)
  const pointer = (at, value) => data.setBigUint64(at, BigInt(value), true)
  const flags = (widget, shown) => data.setUint32(widget + 0x168, shown ? 0x800 : 0, true)
  const child = (parent, index, widget) => {
    const first = parent + 0x900
    pointer(parent + 0x10, first)
    pointer(parent + 0x18, first + (index + 1) * 8)
    pointer(first + index * 8, widget)
  }

  const states = 0x1000, inGame = 0x2000, area = 0x3000, manager = 0x4000
  pointer(gameSlot, states)
  pointer(states + 0x90, inGame)
  pointer(states + 0x18, states + 0x110)
  pointer(states + 0x100, inGame)
  pointer(inGame + 0x290, area)
  pointer(inGame + 0x308, manager)

  const tabParent = 0x5000, worldParent = 0x6000, tab = 0x7000, world = 0x8000
  if (layout !== 'legacy') {
    const shift = layout === 'taiwan' ? -8 : 0
    pointer(manager + 0x808 + shift, tabParent)
    pointer(manager + 0x7c8 + shift, worldParent)
  }
  // The old path can still point to a valid but hidden canvas after the update.
  const oldParent = 0x9000, oldCanvas = 0xa000
  child(manager, 6, layout === 'legacy' ? tabParent : oldParent)
  child(manager, 21, worldParent)
  child(oldParent, 0, oldCanvas)
  pointer(oldCanvas + 8, oldCanvas)
  flags(oldParent, true)
  data.setFloat32(oldCanvas + 0x390, 1, true)

  child(tabParent, 0, tab)
  if (miniZoom !== undefined) {
    const mini = 0xb000
    child(tabParent, 1, mini)
    pointer(mini + 8, mini)
    data.setFloat32(mini + (layout === 'legacy' ? 0x390 : 0x394), miniZoom, true)
    flags(mini, true)
  }
  child(worldParent, 0, world)
  pointer(tab + 8, tab)
  pointer(world + 8, brokenWorld ? 0 : world)
  data.setFloat32(tab + (layout === 'legacy' ? 0x390 : 0x394), zoom, true)
  flags(tabParent, !parentHidden)
  flags(tab, !canvasHidden)
  flags(worldParent, worldOpen)
  flags(world, worldOpen)
}
