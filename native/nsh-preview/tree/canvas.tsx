import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
// Pixi's CSP-compatible renderer systems avoid runtime code generation.
import 'pixi.js/unsafe-eval'
import { Assets } from 'pixi.js'
import { TreePixiCanvas, type TreePixiCanvasState } from '@/components/TreePixiCanvas'
import { NodeTooltipView } from '@/components/NodeTooltipView'
import { loadTranslations } from '@/i18n/translationLoader'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import { getRenderTreePoint, getSelectedAscendancyProjection } from '@/engine/treeRenderShared'
import type { TreeData } from '@/types/tree'
import type { JewelRadiusPreview } from '@/types/jewelRadius'
import type { TreeCanvasAction, TreeCanvasMessage, TreeRenderSnapshot } from './protocol'
import { fetchTreeTranslation } from './translations'
import './canvas.css'

let texturesReady: Promise<void> | undefined
function registerTextures() {
  return texturesReady ??= fetch('/data/texture-aliases.json').then(async (response) => {
    if (!response.ok) throw new Error('Could not load tree texture aliases')
    Assets.add(await response.json())
  }).catch((error: unknown) => { texturesReady = undefined; throw error })
}

interface WebViewPort {
  postMessage(message: TreeCanvasMessage): void
  addEventListener(name: 'message', listener: (event: MessageEvent<unknown>) => void): void
}

const browser = window as Window & {
  chrome?: { webview?: WebViewPort }
  webkit?: { messageHandlers?: { superpoeTree?: { postMessage(message: string): void } } }
}
const mac = browser.webkit?.messageHandlers?.superpoeTree
const port: WebViewPort | undefined = browser.chrome?.webview ?? (mac && {
  postMessage: (message) => mac.postMessage(JSON.stringify(message)),
  addEventListener: (_, listener) => window.addEventListener('superpoe-tree-snapshot', (event) => {
    listener(new MessageEvent('message', { data: (event as CustomEvent<unknown>).detail }))
  }),
})
const root = createRoot(document.getElementById('root')!)
const listeners = new Set<() => void>()
let rendered: TreeRenderSnapshot | undefined
let pending: TreeRenderSnapshot | undefined
const treeResources = new Map<string, Promise<TreeData>>()

function loadTree(version: string): Promise<TreeData> {
  let resource = treeResources.get(version)
  if (!resource) {
    resource = fetch('/data/tree-web-' + version + '.json.gz').then(async (response) => {
      if (!response.ok || !response.body) throw new Error('Could not load passive tree ' + version)
      const data = response.body.pipeThrough(new DecompressionStream('gzip'))
      return parseTreeDataResource(await new Response(data).json(), version)
    }).catch((error: unknown) => { treeResources.delete(version); throw error })
    treeResources.set(version, resource)
  }
  return resource
}

function send(action: TreeCanvasAction) {
  if (rendered && rendered === pending) {
    port?.postMessage({ ...action, sessionId: rendered.sessionId, revision: rendered.revision })
  }
}

function update(next: Partial<TreePixiCanvasState>) {
  state = { ...state, ...next }
  for (const listener of listeners) listener()
}

let mouse = { x: 0, y: 0 }
let state: TreePixiCanvasState = {
  treeData: null, treeVersion: '', selectedClassId: '', selectedAscendancyId: '',
  offsetX: 0, offsetY: 0, zoom: 0.2, hoveredNodeId: null, selectedNodeId: null,
  jewelRadiusPreview: null, searchMatchIds: [], treeEditMode: false, weaponSetMode: 0,
  nodeWeaponSets: {}, nodeAttributeSelections: {}, pobBuildRevision: 0,
  allocatedNodes: new Set(), availableNodes: new Set(),
  getActivePobXml: () => null,
  getActivePobTreeJewelItems: () => ({}),
  setHoveredNode: (hoveredNodeId) => update({ hoveredNodeId }),
  setSelectedNode: (selectedNodeId) => {
    update({ selectedNodeId })
    send({ type: 'tree.select', nodeId: selectedNodeId })
  },
  setMousePos: (x, y) => { mouse = { x, y }; for (const listener of listeners) listener() },
  panBy: (dx, dy) => update({ offsetX: state.offsetX + dx, offsetY: state.offsetY + dy }),
  zoomAt: (cx, cy, factor, width = window.innerWidth, height = window.innerHeight) => {
    const oldZoom = state.zoom
    const zoom = Math.max(0.01, Math.min(0.5, oldZoom * factor))
    update({ zoom,
      offsetX: state.offsetX + (cx - width / 2) * (1 / zoom - 1 / oldZoom),
      offsetY: state.offsetY + (cy - height / 2) * (1 / zoom - 1 / oldZoom),
    })
  },
  toggleNode: (nodeId) => send({ type: 'tree.toggle', nodeId }),
  allocateNodeWithAttribute: (nodeId, selection) => send({ type: 'tree.allocateWithAttribute', nodeId, selection }),
  cycleAttributeNode: (nodeId) => send({ type: 'tree.cycleAttribute', nodeId }),
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function useCanvasState<T>(select: (state: TreePixiCanvasState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

const getCanvasState = () => state

function ViewportDiagnostics() {
  useEffect(() => {
    const root = document.getElementById('root')!
    let last = ''
    let pointer: number[] = []
    function report() {
      const canvas = root.querySelector<HTMLCanvasElement>('canvas[data-renderer="pixi"]')
      if (!canvas || !rendered?.diagnoseViewport) return
      const { width, height } = canvas.getBoundingClientRect()
      const action = { type: 'tree.viewport', width, height, bufferWidth: canvas.width, bufferHeight: canvas.height,
        dpr: window.devicePixelRatio, zoom: state.zoom, hoveredNode: state.hoveredNodeId, pointer } as const
      const signature = JSON.stringify(action)
      if (signature === last || rendered !== pending) return
      last = signature
      send(action)
    }
    const mutation = new MutationObserver(report)
    mutation.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['width', 'height'] })
    const resize = new ResizeObserver(report)
    resize.observe(root)
    const mouse = (event: MouseEvent) => { pointer = [event.clientX, event.clientY]; report() }
    root.addEventListener('mousemove', mouse, true)
    const unsubscribe = subscribe(report)
    report()
    return () => { mutation.disconnect(); resize.disconnect(); root.removeEventListener('mousemove', mouse, true); unsubscribe() }
  }, [])
  return null
}

function Canvas({ snapshot }: { snapshot: TreeRenderSnapshot }) {
  const zoom = useCanvasState(current => current.zoom)
  useEffect(() => {
    if (snapshot === rendered) send({ type: 'tree.zoom', zoom })
  }, [snapshot.sessionId, snapshot.revision, zoom])
  const hovered = useCanvasState((current) => current.hoveredNodeId)
  const node = useCanvasState((current) => hovered ? current.treeData?.nodes[hovered] : undefined)
  const className = useCanvasState(current => current.treeData?.constants.classes[current.selectedClassId]?.name)
  const pointer = useSyncExternalStore(subscribe, () => mouse)
  const [, redrawTooltip] = useState(0)
  useEffect(() => {
    let active = true
    void loadTranslations(snapshot.language, fetchTreeTranslation).then(() => { if (active) redrawTooltip(n => n + 1) })
    return () => { active = false }
  }, [snapshot.language])
  const acknowledged = useRef<TreeRenderSnapshot | null>(null)
  const radiusAcknowledged = useRef<TreeRenderSnapshot | null>(null)
  const acknowledge = useCallback((ids: ReadonlySet<string>, projectedAscendancy: string | null, allocation?: { count: number; nodeIds: string[] }) => {
    if (rendered !== snapshot || pending !== snapshot || acknowledged.current === snapshot) return
    acknowledged.current = snapshot
    const socketId = snapshot.selectedNodeId
    send({ type: 'tree.rendered', socketId, jewelDrawn: socketId !== null && ids.has(socketId), projectedAscendancy,
      ...(allocation ? { allocation } : {}) })
  }, [snapshot])
  const acknowledgeRadius = useCallback((preview: JewelRadiusPreview, bounds: { inner: number; outer: number }) => {
    if (rendered !== snapshot || pending !== snapshot || radiusAcknowledged.current === snapshot || snapshot.jewelRadiusPreview !== preview) return
    radiusAcknowledged.current = snapshot
    send({ type: 'tree.radiusDrawn', ...preview, ...bounds })
  }, [snapshot])
  return <main className="relative h-full w-full">
    {snapshot.diagnoseViewport && <ViewportDiagnostics />}
    <TreePixiCanvas getCanvasState={getCanvasState} useCanvasState={useCanvasState} lang={snapshot.language} diagnoseAllocations={snapshot.diagnoseViewport}
      onTreeDrawn={acknowledge} onRadiusPreviewDrawn={acknowledgeRadius} />
    <NodeTooltipView node={node} selection={snapshot.nodeAttributeSelections[hovered ?? '']} className={className} language={snapshot.language}
      mouseX={pointer.x} mouseY={pointer.y} socketedJewel={snapshot.jewels[hovered ?? '']} />
  </main>
}

async function renderSnapshot(snapshot: TreeRenderSnapshot) {
  if (pending?.sessionId === snapshot.sessionId && pending.revision > snapshot.revision) return
  pending = snapshot
  try {
    const [treeData] = await Promise.all([loadTree(snapshot.treeVersion), registerTextures()])
    if (snapshot !== pending) return
    const changedTree = rendered?.treeVersion !== snapshot.treeVersion || rendered.sessionId !== snapshot.sessionId || rendered.classId !== snapshot.classId
    const camera = snapshot.camera?.serial !== rendered?.camera?.serial ? snapshot.camera : undefined
    if (changedTree || camera?.type === 'reset') {
      const { min_x, max_x, min_y, max_y } = treeData.constants
      update({ selectedNodeId: null, hoveredNodeId: null, zoom: 0.2,
        offsetX: -(min_x + max_x) / 2, offsetY: -(min_y + max_y) / 2 })
    }
    if (camera?.type === 'fit') {
      const { min_x, max_x, min_y, max_y } = treeData.constants
      const fit = 0.94 * Math.min(innerWidth / (max_x - min_x), innerHeight / (max_y - min_y))
      if (Number.isFinite(fit) && fit > 0) update({ zoom: Math.max(0.01, Math.min(0.5, fit)),
        offsetX: -(min_x + max_x) / 2, offsetY: -(min_y + max_y) / 2 })
    } else if (camera?.type === 'in' || camera?.type === 'out') {
      state.zoomAt(innerWidth / 2, innerHeight / 2, camera.type === 'in' ? 1.3 : 1 / 1.3)
    } else if (camera?.type === 'focus' && camera.nodeId && treeData.nodes[camera.nodeId]) {
      const projection = getSelectedAscendancyProjection(treeData, snapshot.classId, snapshot.ascendancyId)
      const [x, y] = getRenderTreePoint(treeData.nodes[camera.nodeId], projection)
      update({ offsetX: -x, offsetY: -y, zoom: Math.max(state.zoom, 0.2) })
    }
    const preview = snapshot.jewelRadiusPreview
    if (preview && (changedTree || preview.nodeId !== rendered?.jewelRadiusPreview?.nodeId
      || preview.radiusIndex !== rendered?.jewelRadiusPreview?.radiusIndex)) {
      const node = treeData.nodes[preview.nodeId]
      const definition = snapshot.jewelRadiusData?.definitions.find((item) => item.index === preview.radiusIndex)
      if (node && definition && snapshot.jewelRadiusData) {
        const projection = getSelectedAscendancyProjection(treeData, snapshot.classId, snapshot.ascendancyId)
        const [x, y] = getRenderTreePoint(node, projection)
        const availableRadius = Math.min(window.innerWidth, window.innerHeight) / 2 - 16
        const outer = definition.outer * snapshot.jewelRadiusData.multiplier
        const zoom = Math.max(0.01, Math.min(state.zoom, availableRadius / outer))
        update({ offsetX: -x, offsetY: -y, zoom })
      }
    }
    update({
      treeData, treeVersion: snapshot.treeVersion, selectedClassId: snapshot.classId,
      selectedAscendancyId: snapshot.ascendancyId, allocatedNodes: new Set(snapshot.allocatedNodes),
      availableNodes: new Set(snapshot.availableNodes), searchMatchIds: snapshot.searchMatchIds,
      weaponSetMode: snapshot.weaponSetMode, nodeWeaponSets: snapshot.nodeWeaponSets,
      nodeAttributeSelections: snapshot.nodeAttributeSelections, pobBuildRevision: snapshot.revision,
      selectedNodeId: snapshot.selectedNodeId, dynamicJewelSockets: snapshot.dynamicJewelSockets,
      jewelRadiusData: snapshot.jewelRadiusData ?? null, jewelRadiusPreview: preview ?? null,
      getActivePobTreeJewelItems: () => snapshot.jewels, treeEditMode: snapshot.editEnabled,
    })
    rendered = snapshot
    root.render(<Canvas key={snapshot.sessionId + ':' + snapshot.treeVersion} snapshot={snapshot} />)
  } catch (error) {
    if (snapshot === pending) root.render(<p>{String(error)}</p>)
  }
}

root.render(<p>Waiting for the build session…</p>)
port?.addEventListener('message', (event) => {
  const data = event.data as TreeRenderSnapshot | null
  if (data?.type !== 'tree.snapshot' || !/^\d+_\d+$/.test(data.treeVersion)
    || typeof data.sessionId !== 'string' || !Number.isSafeInteger(data.revision)) return
  void renderSnapshot(data)
})
window.addEventListener('keydown', (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return
  const key = event.key.toLowerCase()
  if (key === 'z' || (key === 'y' && !event.shiftKey)) {
    event.preventDefault()
    send({ type: key === 'y' || event.shiftKey ? 'tree.redo' : 'tree.undo' })
  }
})
port?.postMessage({ type: 'tree.ready' })
