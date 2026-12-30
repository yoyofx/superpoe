import { Canvas, cleanup, computed, createAnimatedValue, effect, OffscreenCanvas, pixelRatio, reduceMotion, signal, Text, untracked, View,
  type CanvasRenderingContext2D, type ViewRef } from 'nsh'
import type { AttributeSelection } from '@/engine/attributeNodes'
import type { Translate } from '@/i18n/desktop'
import { translateGameText, type LocalizedNodeDisplay } from '@/i18n/translationLoader'
import type { TreeData } from '@/types/tree'
import type { TreeCanvasAction, TreeCanvasMessage, TreeRenderSnapshot } from '../tree/protocol'
import { Action } from './controls'
import { interfaceScale } from './interfaceScale'
import { isJewelSocket } from './treeEdits'
import { paintAllocation, paintBackgrounds, paintBase, paintJewelRadii, paintOverlay } from './paintTree'
import { backgroundFiles, previewPath, treeScene, wheelFactor, zoomAt,
  type Camera, type Point, type TreeGraphics } from './nativeTree'

const layer = { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', pointerEvents: 'none' } as const

export function NativeTreeCanvas(props: {
  tree: TreeData
  assets: TreeGraphics
  projection: TreeRenderSnapshot
  snapshot: TreeRenderSnapshot
  describe: (id: string) => LocalizedNodeDisplay | null
  onAction: (message: TreeCanvasMessage) => void
  t: Translate
}) {
  const classId = computed(() => props.projection.classId)
  const ascendancyId = computed(() => props.projection.ascendancyId)
  const scene = computed(() => treeScene(props.tree, classId(), ascendancyId()))
  const frame = signal({ width: 0, height: 0 })
  const hover = signal<string | null>(null)
  const pointer = signal<Point>({ x: 0, y: 0 })
  const menu = signal<{ id: string; state: TreeRenderSnapshot } | null>(null)
  const detail = computed(() => hover() ? props.describe(hover()!) : null)
  const extra = computed(() => {
    const node = detail()
    if (!node) return []
    const skills = node.grantedSkills.flatMap(s => [s.name, [s.gemType, s.tags, s.weaponRequirements].filter(Boolean).join(' / '), s.description])
    const gem = props.snapshot.jewels[hover()!]
    const lines = gem ? [gem.name, gem.baseType, ...gem.lines.filter(line => !/^(Unique ID|Item Level|LevelReq|Quality|Implicits):/i.test(line)).slice(0, 8)]
      .map(text => translateGameText(text.replace(/\{[^}]+\}/g, ''), props.snapshot.language)) : []
    return [...skills, ...node.reminderText ?? [], ...node.flavourText ?? [], ...lines].filter(Boolean)
  })
  const zoom = signal(0.2)
  const radii = computed(() => props.snapshot.jewelRadiusData)
  const pan = { x: createAnimatedValue(0), y: createAnimatedValue(0) }
  const scale = createAnimatedValue(0.2)
  let camera: Camera = { x: 0, y: 0, zoom: 0.2 }
  let view: ViewRef | undefined
  let dragging = false, disposed = false, layoutScale = 0
  const detailFiles = signal<{ model: ReturnType<typeof treeScene>; paths: string[] } | null>(null)
  let zooming = false
  function reportZoom() {
    if (camera.zoom === zoom()) return
    zoom.set(camera.zoom)
    send({ type: 'tree.zoom', zoom: camera.zoom })
  }
  let detailTimer: ReturnType<typeof setTimeout> | undefined
  let selection = 0
  function cancelDetail() {
    clearTimeout(detailTimer)
    selection++
  }
  function updateDetail() {
    cancelDetail()
    const turn = selection
    const model = scene(), current = detailFiles()
    const previous = current?.model === model ? current.paths : undefined
    const choose = async () => {
      if (turn !== selection) return
      reportZoom()
      const next = backgroundFiles(model, props.assets, camera, size, density)
      const changed = next.filter((file, i) => file && file !== previous?.[i])
      if (previous && !changed.length) return
      if (previous) {
        // Decode before replacing a visible image. The headless renderer has no offscreen target.
        try {
          const buffer = new OffscreenCanvas(1, 1)
          const context = buffer.getContext('2d')
          for (const file of new Set(changed)) context.drawImage(file, 0, 0, 1, 1)
          await buffer.convertToBlob({ scale: 1 })
        } catch { /* drawImage can also load the file directly */ }
      }
      if (turn === selection && !disposed) detailFiles.set({ model, paths: next })
    }
    if (previous) detailTimer = setTimeout(() => void choose(), 120)
    else void Promise.resolve().then(choose)
  }
  cleanup(() => { disposed = true; cancelDetail() })

  function send(action: TreeCanvasAction, state = props.snapshot) {
    props.onAction({ ...action, sessionId: state.sessionId, revision: state.revision })
  }

  function place(next: Camera, wheel = false, animate = false) {
    camera = next
    // NSH pans in window points. Canvas and mouse events use the local, unscaled layout.
    const x = next.x * interfaceScale(), y = next.y * interfaceScale()
    zooming = animate && !reduceMotion()
    if (zooming) {
      // The same linear curve on all three coordinates keeps the cursor anchor fixed.
      const motion = { duration: 85, easing: 'linear' } as const
      void pan.x.timing(x, motion)
      void pan.y.timing(y, motion)
      void scale.timing(next.zoom, motion).then(() => { if (camera === next) zooming = false })
    } else {
      pan.x.set(x)
      pan.y.set(y)
      scale.set(next.zoom)
    }
    // Wheel bursts only update native values. Refresh the percentage and marker widths at rest.
    if (!wheel) reportZoom()
    updateDetail()
  }

  function wheelZoom(position: Point, factor: number, animate = false) {
    if (dragging || !(factor > 0)) return
    const next = zoomAt(camera, position, factor)
    if (camera.zoom === next.zoom) return
    hover.set(null)
    menu.set(null)
    place(next, true, animate)
  }

  let lastClass: string | undefined, lastCommand: number | undefined, lastPreview: string | undefined
  let size = { width: 0, height: 0 }, density = 1
  effect(() => {
    const state = props.snapshot, model = scene(), next = frame(), command = state.camera
    const uiScale = interfaceScale(), ratio = pixelRatio() * uiScale
    if (!next.width || !next.height) return
    untracked(() => {
      const { min_x, max_x, min_y, max_y } = props.tree.constants
      const center = { x: next.width / 2, y: next.height / 2 }
      const focus = (p: Point, z: number) => ({ x: center.x - p.x * z, y: center.y - p.y * z, zoom: z })
      const changed = lastClass !== state.classId
      const move = command?.serial !== lastCommand ? command : undefined
      const preview = state.jewelRadiusPreview, data = state.jewelRadiusData
      const key = preview && `${preview.nodeId}:${preview.radiusIndex}`
      const resized = size.width !== next.width || size.height !== next.height
      let target = { ...camera, x: camera.x + (next.width - size.width) / 2, y: camera.y + (next.height - size.height) / 2 }
      if (changed || move?.type === 'reset' || move?.type === 'fit') {
        const fit = 0.94 * Math.min(next.width / (max_x - min_x), next.height / (max_y - min_y))
        target = focus({ x: (min_x + max_x) / 2, y: (min_y + max_y) / 2 }, move?.type === 'fit' ? Math.max(0.01, Math.min(0.5, fit)) : 0.2)
      }
      if (move?.type === 'in' || move?.type === 'out') target = zoomAt(target, center, move.type === 'in' ? 1.3 : 1 / 1.3)
      if (move?.type === 'focus' && move.nodeId) {
        const p = model.nodes.get(move.nodeId)
        if (p) target = focus(p, Math.max(target.zoom, 0.2))
      }
      if (preview && data && (key !== lastPreview || changed || resized)) {
        const p = model.nodes.get(preview.nodeId), def = data.definitions.find(d => d.index === preview.radiusIndex)
        if (p && def) target = focus(p, Math.max(0.01, Math.min(target.zoom, (Math.min(center.x, center.y) - 16) / (def.outer * data.multiplier))))
      }
      const refresh = move || resized || changed || key !== lastPreview || layoutScale !== uiScale
        || density !== ratio || model !== detailFiles()?.model
      density = ratio
      size = next
      if (refresh) {
        hover.set(null)
        if (!dragging) place(target)
      }
      if (menu() && (!state.editEnabled || state.selectedNodeId !== menu()!.id || menu()!.state.revision !== state.revision || menu()!.state.weaponSetMode !== state.weaponSetMode)) menu.set(null)
      layoutScale = uiScale
      lastClass = state.classId
      lastCommand = command?.serial
      lastPreview = key
    })
  })

  function transform(cx: CanvasRenderingContext2D) {
    // These must be the first two operations, and scale must share one slot on both axes.
    cx.translate(pan.x.div(interfaceScale()), pan.y.div(interfaceScale()))
    cx.scale(scale, scale)
  }

  let acknowledged: TreeRenderSnapshot | undefined
  function overlay(cx: CanvasRenderingContext2D) {
    transform(cx)
    const state = props.snapshot, model = scene()
    const bounds = paintOverlay(cx, model, props.assets, state, hover(), zoom())
    if (state === acknowledged) return
    acknowledged = state
    // Report after recording, outside the drawing's dependency collection.
    void Promise.resolve().then(() => {
      if (disposed || acknowledged !== state || props.snapshot !== state) return
      const socketId = state.selectedNodeId
      const jewelDrawn = !!socketId && !!state.jewels[socketId] && model.nodes.has(socketId)
        && (state.allocatedNodes.includes(socketId) || state.dynamicJewelSockets.includes(socketId))
      send({ type: 'tree.rendered', socketId, jewelDrawn, projectedAscendancy: model.projection?.ascendancyName ?? null }, state)
      if (bounds && state.jewelRadiusPreview) send({ type: 'tree.radiusDrawn', ...state.jewelRadiusPreview, ...bounds }, state)
    })
  }

  function press(position: Point) {
    view?.focus()
    hover.set(null)
    menu.set(null)
    const state = props.snapshot, model = scene(), id = model.hit(camera, position)
    send({ type: 'tree.select', nodeId: id }, state)
    if (!id || !state.editEnabled || isJewelSocket(props.tree.nodes[id])) return
    const allocated = new Set(state.allocatedNodes)
    const path = previewPath(model, state, id)
    if ([...path].some(key => !allocated.has(key) && props.tree.nodes[key]?.isAttribute)) {
      pointer.set(position)
      menu.set({ id, state })
    } else send({ type: 'tree.toggle', nodeId: id }, state)
  }

  function choose(selection: AttributeSelection) {
    const current = menu()
    menu.set(null)
    if (current) send({ type: 'tree.allocateWithAttribute', nodeId: current.id, selection }, current.state)
  }

  const popup = (width: number, height: number) => ({
    position: 'absolute' as const, width: Math.min(width, frame().width),
    left: Math.max(0, pointer().x + width + 16 > frame().width ? pointer().x - width - 16 : pointer().x + 16),
    top: Math.max(0, Math.min(pointer().y + 12, frame().height - height)),
    padding: 10, gap: 5, borderWidth: 1, borderColor: '#ad8b58', backgroundColor: '#161412',
  })
  const { t } = props
  return <View style={{ flex: 1, minWidth: 0, overflow: 'hidden', backgroundColor: '#080a0e' }}
    onLayout={({ bounds }) => frame.set(bounds.size)}>
    <View ref={ref => { view = ref }} accessibilityLabel={t('build.passiveTree')} focusable style={{ flex: 1 }}
      pan={pan} onPanStart={() => {
        dragging = true
        cancelDetail()
        if (zooming) { scale.set(camera.zoom); zooming = false }
        hover.set(null)
        menu.set(null)
      }}
      onPanEnd={({ value, translation }) => {
        dragging = false
        camera = { ...camera,
          x: value?.x != null ? value.x / interfaceScale() : camera.x + translation.x / interfaceScale(),
          y: value?.y != null ? value.y / interfaceScale() : camera.y + translation.y / interfaceScale() }
        updateDetail()
      }}
      onMouseMove={({ position, pressedButton }) => {
        if (dragging || zooming || pressedButton || menu()) return
        const id = scene().hit(camera, position)
        if (id !== hover()) { hover.set(id); pointer.set(position) }
      }} onMouseLeave={() => hover.set(null)}
      onWheel={({ delta, deltaMode, position }) => wheelZoom(position, wheelFactor(delta.y, deltaMode), deltaMode === 'lines')}
      onPinch={({ delta, position }) => wheelZoom(position, 1 + delta)}
      onPress={({ position, clickCount }) => { if (!zooming && position && clickCount !== 0) press(position) }}
      onContextMenu={({ position }) => {
        if (zooming) return
        const nodeId = scene().hit(camera, position)
        if (nodeId && props.snapshot.editEnabled) send({ type: 'tree.cycleAttribute', nodeId })
      }}
      onKeyDown={({ key, modifiers }) => {
        if (key === 'Escape') menu.set(null)
        if (!modifiers.control || modifiers.alt) return
        if (key.toLowerCase() === 'z') send({ type: modifiers.shift ? 'tree.redo' : 'tree.undo' })
        if (key.toLowerCase() === 'y' && !modifiers.shift) send({ type: 'tree.redo' })
      }}>
      {/* Background resolution changes must not invalidate the tiled nodes and connectors. */}
      <Canvas style={layer} draw={cx => {
        const selected = detailFiles()
        if (!selected) return
        transform(cx)
        paintBackgrounds(cx, selected.model, selected.paths)
      }} />
      <Canvas style={layer} draw={cx => { transform(cx); paintBase(cx, scene(), props.assets) }} />
      <Canvas style={layer} draw={cx => {
        transform(cx)
        const state = props.projection, model = scene()
        paintJewelRadii(cx, model, props.assets, state, radii())
        paintAllocation(cx, model, props.assets, state, Object.keys(state.nodeWeaponSets).length ? zoom() : undefined)
      }} />
      <Canvas style={layer} draw={overlay} />
    </View>
    <If when={detail() && !menu()}>
      <View style={{ ...popup(330, 64 + ((detail()?.stats.length ?? 0) + extra().length) * 24), pointerEvents: 'none' }}>
        <Text style={{ color: '#eacf91', fontWeight: 'bold', fontSize: 15 }}>{detail()?.name}</Text>
        {detail()?.stats.map(text => <Text style={{ color: '#acbff1', fontSize: 13 }}>{text}</Text>)}
        {extra().map(text => <Text style={{ color: '#ceaf7d', fontSize: 13 }}>{text}</Text>)}
      </View>
    </If>
    <If when={menu()}>
      <View style={popup(152, 172)}>
        <Action label={t('stats.str') + ' +5'} onPress={() => choose(1)} />
        <Action label={t('stats.dex') + ' +5'} onPress={() => choose(2)} />
        <Action label={t('stats.int') + ' +5'} onPress={() => choose(3)} />
        <Action label={t('common.cancel')} onPress={() => menu.set(null)} />
      </View>
    </If>
  </View>
}
