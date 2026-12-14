export interface EquipmentDropRectangle { key: string; x: number; y: number; width: number; height: number }
export interface EquipmentDragPoint { x: number; y: number }

export function equipmentDropTargetAt(x: number, y: number, targets: readonly EquipmentDropRectangle[]): string | null {
  return targets.find(target => target.width > 0 && target.height > 0 && x >= target.x && y >= target.y
    && x < target.x + target.width && y < target.y + target.height)?.key ?? null
}

export function clipEquipmentDropRectangle(target: EquipmentDropRectangle, viewport: Omit<EquipmentDropRectangle, 'key'>): EquipmentDropRectangle | null {
  const x = Math.max(target.x, viewport.x), y = Math.max(target.y, viewport.y)
  const right = Math.min(target.x + target.width, viewport.x + viewport.width)
  const bottom = Math.min(target.y + target.height, viewport.y + viewport.height)
  return right > x && bottom > y ? { key: target.key, x, y, width: right - x, height: bottom - y } : null
}

export function equipmentDragTarget(start: EquipmentDragPoint, pointer: EquipmentDragPoint, targets: readonly EquipmentDropRectangle[]): string | null {
  return Math.hypot(pointer.x - start.x, pointer.y - start.y) < 5 ? null : equipmentDropTargetAt(pointer.x, pointer.y, targets)
}

export function equipmentDragSelection(id: string, selected: readonly string[], visible: readonly string[]): string[] {
  if (!visible.includes(id)) return []
  return selected.includes(id) ? selected.filter(entry => visible.includes(entry)) : [id]
}

interface EquipmentDragMeasurement {
  pagePosition: EquipmentDragPoint
  bounds: { size: { width: number; height: number } }
}
export interface EquipmentDragReference { measure: () => Promise<EquipmentDragMeasurement | null | undefined> }
export interface EquipmentDragEvent { identifier: number; touches: number; point: EquipmentDragPoint }

interface EquipmentDragState {
  id: string
  pointerId: number
  start: EquipmentDragPoint
  pointer: EquipmentDragPoint
  targets: EquipmentDropRectangle[]
  measurement: number
}

export function createEquipmentDragSession(options: {
  enabled: (id: string) => boolean
  targetKeys: () => string[]
  targetClip?: (key: string) => EquipmentDragReference | null | undefined
  onActive: (id: string | null) => void
  onHover: (key: string | null) => void
  onDrop: (id: string, key: string) => void
}) {
  const refs = new Map<EquipmentDragReference, () => string>()
  let drag: EquipmentDragState | null = null
  let hover: string | null = null

  function setHover(key: string | null) { hover = key; options.onHover(key) }
  function cancel() {
    drag = null
    options.onActive(null)
    setHover(null)
  }
  function register(key: string, ref: EquipmentDragReference) {
    if (ref) refs.set(ref, () => key)
  }
  function registerDynamic(ref: EquipmentDragReference, key: () => string) {
    if (ref) refs.set(ref, key)
  }
  function update(current: EquipmentDragState) {
    setHover(equipmentDragTarget(current.start, current.pointer, current.targets))
  }
  async function measure() {
    const current = drag
    if (!current) return
    const sequence = ++current.measurement
    current.targets = []
    setHover(null)
    const keys = new Set(options.targetKeys())
    const targets = Array.from(refs, ([ref, resolve]) => ({ key: resolve(), ref, resolve }))
      .filter(({ key }) => keys.has(key))
    const results = await Promise.all(targets.map(async ({ key, ref, resolve }) => {
      try {
        const clip = options.targetClip?.(key)
        if (clip === null) return null
        const [measurement, clippedBy] = await Promise.all([ref.measure(), clip?.measure()])
        if (!measurement) { refs.delete(ref); return null }
        if (resolve() !== key) return null
        const { pagePosition, bounds } = measurement
        const rect = { key, x: pagePosition.x, y: pagePosition.y, width: bounds.size.width, height: bounds.size.height }
        if (!clip) return rect
        if (!clippedBy) return null
        return clipEquipmentDropRectangle(rect, { x: clippedBy.pagePosition.x, y: clippedBy.pagePosition.y,
          width: clippedBy.bounds.size.width, height: clippedBy.bounds.size.height })
      } catch { return null }
    }))
    if (drag !== current || sequence !== current.measurement) return
    current.targets = results.filter((target): target is EquipmentDropRectangle => target !== null)
    update(current)
  }
  function begin(id: string, event: EquipmentDragEvent) {
    if (!options.enabled(id) || event.touches !== 1) return
    cancel()
    drag = { id, pointerId: event.identifier, start: event.point, pointer: event.point, targets: [], measurement: 0 }
    options.onActive(id)
  }
  function wants(event: EquipmentDragEvent) {
    return !!drag && drag.pointerId === event.identifier && options.enabled(drag.id)
  }
  function grant() {
    if (!drag || !options.enabled(drag.id)) { cancel(); return false }
    void measure()
    return true
  }
  function track(event: EquipmentDragEvent) {
    if (!drag || drag.pointerId !== event.identifier) return
    drag.pointer = event.point
    update(drag)
  }
  function release(event: EquipmentDragEvent) {
    track(event)
    const current = drag, target = hover
    const allowed = !!current && current.pointerId === event.identifier && options.enabled(current.id)
      && !!target && options.targetKeys().includes(target)
    cancel()
    if (allowed && current && target) options.onDrop(current.id, target)
  }
  function start(event: EquipmentDragEvent) {
    if (event.touches !== 1) cancel()
  }
  return { register, registerDynamic, begin, wants, grant, track, release, start, cancel, measure }
}
