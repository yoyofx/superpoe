import { cleanup, signal, type GestureResponderEvent, type ViewRef } from 'nsh'
import { interfacePoint } from './interfaceScale'
import { createEquipmentDragSession, type EquipmentDragEvent } from './EquipmentDragModel'

export function createEquipmentDrag(options: {
  enabled: (id: string) => boolean
  targetKeys: () => string[]
  targetClip?: (key: string) => Pick<ViewRef, 'measure'> | null | undefined
  onDrop: (id: string, key: string) => void
}) {
  const activeId = signal<string | null>(null)
  const hover = signal<string | null>(null)
  const session = createEquipmentDragSession({ ...options, onActive: activeId.set, onHover: hover.set })
  cleanup(session.cancel)
  const event = (source: GestureResponderEvent): EquipmentDragEvent => ({
    identifier: source.identifier, touches: source.touches.length, point: interfacePoint(source.pageX, source.pageY),
  })
  return {
    activeId, hover, enabled: options.enabled,
    register: session.register, registerDynamic: session.registerDynamic,
    begin: (id: string, source: GestureResponderEvent) => session.begin(id, event(source)),
    wants: (source: GestureResponderEvent) => session.wants(event(source)),
    start: (source: GestureResponderEvent) => session.start(event(source)),
    track: (source: GestureResponderEvent) => session.track(event(source)),
    release: (source: GestureResponderEvent) => session.release(event(source)),
    grant: session.grant, cancel: session.cancel, measure: session.measure,
  }
}

export type EquipmentDragController = ReturnType<typeof createEquipmentDrag>
