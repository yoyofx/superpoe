import { Check, Clipboard, Download, LocateFixed, LoaderCircle, Maximize2, Minus, Plus, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent } from 'react'
import { Application, Container, Graphics, Text } from 'pixi.js'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import { buildDamageFlowGraph, formatNumber, GRAPH_TITLE_TOP, GRAPH_TITLE_HEIGHT, GRAPH_HEADER_TOP, GRAPH_HEADER_HEIGHT, GRAPH_SUMMARY_HEIGHT, type GraphModel, type GraphNodeModel } from '@/engine/damageFlowGraph'
import type { DamageStructureReportData } from '@/engine/damageStructure'

type Language = Parameters<typeof uiText>[0]

interface Props {
  data: DamageStructureReportData
  skillLevel?: number
  onClose: () => void
}

function l(language: Language, en: string, zhCN: string, zhTW = zhCN, koKR = en): string {
  return uiText(language, en, zhCN, zhTW, koKR)
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Failed to read image'))
    reader.onerror = () => reject(reader.error || new Error('Failed to read image'))
    reader.readAsDataURL(blob)
  })
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}

function canvasToPngBlob(source: HTMLCanvasElement): Promise<Blob> {
  const output = document.createElement('canvas')
  output.width = source.width
  output.height = source.height
  const context = output.getContext('2d')
  if (!context) return Promise.reject(new Error('Canvas export is unavailable'))
  context.fillStyle = '#050505'
  context.fillRect(0, 0, output.width, output.height)
  context.drawImage(source, 0, 0)
  return new Promise((resolve, reject) => {
    output.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Failed to encode graph image')), 'image/png')
  })
}

function extractGraphCanvas(app: Application, world: Container): HTMLCanvasElement {
  const originalPosition = { x: world.position.x, y: world.position.y }
  const originalScale = { x: world.scale.x, y: world.scale.y }
  world.position.set(0, 0)
  world.scale.set(1)
  try {
    return app.renderer.extract.canvas({
      target: world,
      clearColor: '#050505',
      antialias: true,
      resolution: typeof window === 'undefined' ? 1 : Math.max(1, Math.min(2, window.devicePixelRatio || 1)),
    }) as HTMLCanvasElement
  } finally {
    world.position.set(originalPosition.x, originalPosition.y)
    world.scale.set(originalScale.x, originalScale.y)
  }
}

function shortText(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, Math.max(1, maxLength - 1))}…` : value
}

function textNode(value: string, x: number, y: number, size: number, color: string, weight: 'normal' | '600' | '700' = 'normal'): Text {
  const text = new Text({ text: value, style: { fontFamily: 'Roboto, Segoe UI, Arial, sans-serif', fontSize: size, fill: color, fontWeight: weight } })
  text.position.set(x, y)
  return text
}

function wrappedText(value: string, x: number, y: number, width: number, maxHeight: number, size: number, color: string, weight: 'normal' | '600' | '700' = 'normal'): Text {
  let fontSize = size
  let text = new Text({ text: value, style: { fontFamily: 'Roboto, Segoe UI, Arial, sans-serif', fontSize, fill: color, fontWeight: weight, wordWrap: true, wordWrapWidth: width, breakWords: true, lineHeight: fontSize * 1.22 } })
  // Keep formulas inside their node. Font size is reduced before applying a
  // final scale, so long formulas stay legible instead of being clipped.
  while (text.height > maxHeight && fontSize > 6.5) {
    fontSize -= 0.5
    text = new Text({ text: value, style: { fontFamily: 'Roboto, Segoe UI, Arial, sans-serif', fontSize, fill: color, fontWeight: weight, wordWrap: true, wordWrapWidth: width, breakWords: true, lineHeight: fontSize * 1.22 } })
  }
  if (text.height > maxHeight && text.height > 0) text.scale.y = maxHeight / text.height
  text.position.set(x, y)
  return text
}

function drawArrow(graphics: Graphics, x: number, y: number, color: string): void {
  graphics.moveTo(x, y).lineTo(x - 8, y - 4).lineTo(x - 8, y + 4).closePath().fill({ color, alpha: 0.85 })
}

interface EdgeLabelBox {
  x: number
  y: number
  width: number
  height: number
}

function overlapsEdgeLabel(a: EdgeLabelBox, b: EdgeLabelBox): boolean {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 + 8
    && Math.abs(a.y - b.y) < (a.height + b.height) / 2 + 6
}

function overlapsGraphNode(label: EdgeLabelBox, node: GraphNodeModel): boolean {
  return Math.abs(label.x - (node.x + node.width / 2)) < (label.width + node.width) / 2 + 4
    && Math.abs(label.y - (node.y + node.height / 2)) < (label.height + node.height) / 2 + 4
}

function drawEdge(
  graphics: Graphics,
  from: GraphNodeModel,
  to: GraphNodeModel,
  color: string,
  dashed = false,
  label?: string,
  labelPlacement: 'line' | 'target' = 'line',
  occupiedLabels: EdgeLabelBox[] = [],
  blockedNodes: GraphNodeModel[] = [],
): Container | null {
  const startX = from.x + from.width
  const startY = from.y + from.height / 2
  const endX = to.x
  const endY = to.y + to.height / 2
  const bendX = startX + Math.max(16, (endX - startX) / 2)
  const isBent = Math.abs(startY - endY) > 1
  if (dashed) {
    const length = Math.max(1, bendX - startX)
    const dash = 8
    for (let x = 0; x < length; x += dash * 2) graphics.moveTo(startX + x, startY).lineTo(Math.min(startX + x + dash, bendX), startY)
    if (Math.abs(startY - endY) > 1) graphics.moveTo(bendX, startY).lineTo(bendX, endY)
    const finalLength = Math.max(1, endX - bendX)
    for (let x = 0; x < finalLength; x += dash * 2) graphics.moveTo(bendX + x, endY).lineTo(Math.min(bendX + x + dash, endX), endY)
  } else {
    graphics.moveTo(startX, startY).lineTo(bendX, startY).lineTo(bendX, endY).lineTo(endX, endY)
  }
  graphics.stroke({ color, width: 1.4, alpha: dashed ? 0.42 : 0.7 })
  drawArrow(graphics, endX, endY, color)
  if (!label) return null

  // Keep edge explanations readable at the graph's fit-to-view zoom. They
  // are rendered as callouts instead of bare text so the path underneath can
  // never make the direction or percentage ambiguous.
  const labelText = textNode(label, 0, 0, 10, '#f0f0f0', '600')
  labelText.anchor.set(0.5)
  const paddingX = 8
  const paddingY = 5
  const labelWidth = labelText.width + paddingX * 2
  const labelHeight = labelText.height + paddingY * 2
  const centerX = isBent ? bendX : (startX + endX) / 2
  const centerY = isBent ? (startY + endY) / 2 : startY
  const lineCandidates: Array<{ x: number; y: number }> = isBent
    ? [-220, 220, -140, 140, -80, 80, 0].flatMap((offset) => [
        { x: bendX + labelWidth / 2 + 10, y: centerY + offset },
        { x: bendX - labelWidth / 2 - 10, y: centerY + offset },
      ])
    : (centerY < 220
        ? [
            { x: centerX, y: centerY + from.height / 2 + labelHeight / 2 + 8 },
            { x: centerX, y: centerY - from.height / 2 - labelHeight / 2 - 8 },
          ]
        : [
            { x: centerX, y: centerY - from.height / 2 - labelHeight / 2 - 8 },
            { x: centerX, y: centerY + from.height / 2 + labelHeight / 2 + 8 },
          ])
  const targetY = endY < 220
    ? endY + to.height / 2 + labelHeight / 2 + 8
    : endY - to.height / 2 - labelHeight / 2 - 8
  const oppositeTargetY = endY < 220
    ? endY - to.height / 2 - labelHeight / 2 - 8
    : endY + to.height / 2 + labelHeight / 2 + 8
  const targetCandidates: Array<{ x: number; y: number }> = [
    { x: endX + to.width / 2, y: targetY },
    { x: endX + to.width / 2, y: oppositeTargetY },
    { x: endX + to.width * 0.28, y: targetY },
    { x: endX + to.width * 0.72, y: targetY },
    { x: endX + to.width * 0.28, y: oppositeTargetY },
    { x: endX + to.width * 0.72, y: oppositeTargetY },
  ]
  const candidates = labelPlacement === 'target' ? targetCandidates : lineCandidates
  const chosen = candidates.find((candidate) => {
    const box = { x: candidate.x, y: candidate.y, width: labelWidth, height: labelHeight }
    return !occupiedLabels.some((occupied) => overlapsEdgeLabel(box, occupied))
      && !blockedNodes.some((node) => overlapsGraphNode(box, node))
  }) || candidates[0]
  const labelBox = { x: chosen.x, y: chosen.y, width: labelWidth, height: labelHeight }
  occupiedLabels.push(labelBox)

  const container = new Container()
  container.position.set(chosen.x, chosen.y)
  const labelBackground = new Graphics()
  const labelColor = Number.parseInt(color.replace('#', ''), 16)
  labelBackground.roundRect(-labelWidth / 2, -labelHeight / 2, labelWidth, labelHeight, 6)
    .fill({ color: 0x08080a, alpha: 0.94 })
    .stroke({ color: labelColor, width: 1, alpha: 0.85 })
  labelBackground.roundRect(-labelWidth / 2, -labelHeight / 2, 3, labelHeight, 2)
    .fill({ color: labelColor, alpha: 0.95 })
  container.addChild(labelBackground)
  container.addChild(labelText)
  return container
}

function drawNode(model: GraphNodeModel): Container {
  const container = new Container()
  container.position.set(model.x, model.y)
  const background = new Graphics()
  const surface = model.kind === 'flow' ? 0x0c0c0e : model.kind === 'result' ? 0x111214 : 0x09090b
  background.roundRect(0, 0, model.width, model.height, 12).fill({ color: surface, alpha: 0.92 }).stroke({ color: 0x2c2d32, width: 1, alpha: 0.86 })
  background.roundRect(0, 0, 5, model.height, 3).fill({ color: model.color, alpha: 0.95 })
  background.moveTo(12, 1).lineTo(model.width - 12, 1).stroke({ color: 0xc5c7cc, width: 1, alpha: 0.1 })
  container.addChild(background)
  const isFlow = model.kind === 'flow'
  container.addChild(textNode(shortText(model.title, isFlow ? 29 : 24), 15, 9, isFlow ? 13 : 12, '#e8e8e8', '600'))
  container.addChild(wrappedText(model.value, 15, isFlow ? 26 : 29, model.width - 30, 30, model.kind === 'result' ? 24 : 20, model.color, '700'))
  const detailY = model.height - (model.meta ? 43 : 27)
  const detailBottom = model.meta ? model.height - 20 : model.height - 8
  container.addChild(wrappedText(model.detail, 15, detailY, model.width - 30, Math.max(12, detailBottom - detailY), 8.5, '#9a9a9a'))
  if (model.meta) {
    container.addChild(wrappedText(model.meta, 15, model.height - (model.metaEmphasis ? 23 : 18), model.width - 30, model.metaEmphasis ? 20 : 15, model.metaEmphasis ? 12 : 8.5, model.metaEmphasis ? model.color : '#b2b2b2', model.metaEmphasis ? '700' : 'normal'))
  }
  return container
}

function applyCamera(world: Container, camera: { x: number; y: number; zoom: number }): void {
  world.position.set(camera.x, camera.y)
  world.scale.set(camera.zoom)
}

function getGraphResolution(): number {
  if (typeof window === 'undefined') return 1
  return Math.max(1, Math.min(3, window.devicePixelRatio || 1))
}

function resizeGraphRenderer(app: Application, host: HTMLElement): void {
  const rect = host.getBoundingClientRect()
  app.renderer.resize(Math.max(1, Math.round(rect.width)), Math.max(1, Math.round(rect.height)), getGraphResolution())
}

export function DamageFlowGraph({ data, skillLevel, onClose }: Props) {
  const { lang } = useTranslation()
  const hostRef = useRef<HTMLDivElement>(null)
  const appRef = useRef<Application | null>(null)
  const worldRef = useRef<Container | null>(null)
  const graphRef = useRef<GraphModel | null>(null)
  const cameraRef = useRef({ x: 0, y: 0, zoom: 1 })
  const pointerRef = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null)
  const [pixiReady, setPixiReady] = useState(false)
  const [imageAction, setImageAction] = useState<'save' | 'copy' | null>(null)
  const [imageNotice, setImageNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const graph = useMemo(() => buildDamageFlowGraph(data, lang, skillLevel), [data, lang, skillLevel])
  graphRef.current = graph

  const fitView = useCallback(() => {
    const app = appRef.current
    const world = worldRef.current
    const model = graphRef.current
    const host = hostRef.current
    if (!app || !world || !model || !host) return
    const rect = host.getBoundingClientRect()
    const zoom = Math.max(0.28, Math.min(1, Math.min((rect.width - 40) / model.width, (rect.height - 40) / model.height)))
    cameraRef.current = { x: (rect.width - model.width * zoom) / 2, y: (rect.height - model.height * zoom) / 2, zoom }
    applyCamera(world, cameraRef.current)
  }, [])

  const zoomAt = useCallback((nextZoom: number, clientX?: number, clientY?: number) => {
    const world = worldRef.current
    const host = hostRef.current
    if (!world || !host) return
    const rect = host.getBoundingClientRect()
    const camera = cameraRef.current
    const zoom = Math.max(0.22, Math.min(2.2, nextZoom))
    const pointX = clientX == null ? rect.width / 2 : clientX - rect.left
    const pointY = clientY == null ? rect.height / 2 : clientY - rect.top
    const worldX = (pointX - camera.x) / camera.zoom
    const worldY = (pointY - camera.y) / camera.zoom
    camera.x = pointX - worldX * zoom
    camera.y = pointY - worldY * zoom
    camera.zoom = zoom
    applyCamera(world, camera)
  }, [])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let destroyed = false
    let initialized = false
    const app = new Application()
    void app.init({ background: '#070707', backgroundAlpha: 0, antialias: true, autoDensity: true, resolution: getGraphResolution(), resizeTo: host, preference: 'webgl' }).then(() => {
      initialized = true
      if (destroyed) {
        app.destroy(true)
        return
      }
      appRef.current = app
      const world = new Container()
      worldRef.current = world
      app.stage.addChild(world)
      app.canvas.style.width = '100%'
      app.canvas.style.height = '100%'
      app.canvas.style.display = 'block'
      app.canvas.dataset.renderer = 'pixi'
      host.replaceChildren(app.canvas)
      resizeGraphRenderer(app, host)
      setPixiReady(true)
      fitView()
    }).catch((error) => console.error('Failed to initialize damage flow graph', error))
    return () => {
      destroyed = true
      if (worldRef.current) worldRef.current.removeChildren().forEach((child) => child.destroy({ children: true }))
      worldRef.current = null
      appRef.current = null
      setPixiReady(false)
      if (initialized) app.destroy(true)
    }
  }, [fitView])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    const app = appRef.current
    const world = worldRef.current
    if (!app || !world || !pixiReady) return
    world.removeChildren().forEach((child) => child.destroy({ children: true }))
    const model = graph
    const background = new Graphics()
    background.rect(0, 0, model.width, model.height).fill({ color: 0x050506, alpha: 0.92 })
    for (const header of model.stageHeaders) {
      const headerColor = Number.parseInt(header.color.replace('#', ''), 16)
      background.roundRect(header.x, GRAPH_HEADER_TOP, header.width, GRAPH_HEADER_HEIGHT, 12).fill({ color: 0x111214, alpha: 0.94 }).stroke({ color: headerColor, width: 1.1, alpha: 0.65 })
      background.roundRect(header.x, GRAPH_HEADER_TOP, 5, GRAPH_HEADER_HEIGHT, 3).fill({ color: headerColor, alpha: 0.9 })
      background.moveTo(header.x + 14, GRAPH_HEADER_TOP + 1).lineTo(header.x + header.width - 14, GRAPH_HEADER_TOP + 1).stroke({ color: 0xc5c7cc, width: 1, alpha: 0.12 })
    }
    for (const lane of model.lanes) {
      const laneColor = Number.parseInt(lane.color.replace('#', ''), 16)
      const laneTop = lane.y - lane.height / 2
      background.roundRect(12, laneTop, model.width - 24, lane.height, 12).fill({ color: 0x070708, alpha: 0.86 }).stroke({ color: 0x24252a, width: 1, alpha: 0.92 })
      background.roundRect(12, laneTop, 5, lane.height, 3).fill({ color: laneColor, alpha: 0.9 })
      background.moveTo(20, lane.y).lineTo(model.width - 20, lane.y).stroke({ color: laneColor, width: 1, alpha: 0.18 })
      background.roundRect(22, laneTop + 10, 68, 24, 7).fill({ color: laneColor, alpha: 0.12 }).stroke({ color: 0x3a3c42, width: 1, alpha: 0.62 })
    }
    background.roundRect(12, GRAPH_HEADER_TOP, 68, GRAPH_SUMMARY_HEIGHT, 12).fill({ color: 0x111214, alpha: 0.94 }).stroke({ color: 0x3a3c42, width: 1.1, alpha: 0.78 })
    background.roundRect(12, GRAPH_HEADER_TOP, 5, GRAPH_SUMMARY_HEIGHT, 3).fill({ color: 0xc5c7cc, alpha: 0.9 })
    world.addChild(background)
    world.addChild(textNode(l(lang, 'Stage summary', '阶段汇总'), 24, GRAPH_HEADER_TOP + 12, 11, '#e6e6e6', '700'))
    world.addChild(wrappedText(l(lang, 'All damage types total', '所有伤害类型合计'), 24, GRAPH_HEADER_TOP + 36, 54, 30, 8.5, '#919191'))
    for (const header of model.stageHeaders) {
      world.addChild(textNode(l(lang, 'Summary', '汇总'), header.x + 15, GRAPH_HEADER_TOP + 11, 8.5, '#c8c8c8', '700'))
      world.addChild(textNode(shortText(header.title, header.width < 190 ? 16 : 22), header.x + 15, GRAPH_HEADER_TOP + 27, 11, '#e6e6e6', '600'))
      world.addChild(wrappedText(header.value, header.x + 13, GRAPH_HEADER_TOP + 47, header.width - 26, 28, 18, header.color, '700'))
      world.addChild(wrappedText(header.detail, header.x + 15, GRAPH_HEADER_TOP + 84, header.width - 28, 34, 8.5, '#919191'))
    }
    world.addChild(wrappedText(model.title, 30, GRAPH_TITLE_TOP + 4, model.width - 60, GRAPH_TITLE_HEIGHT - 8, 22, '#f0f0f0', '700'))
    for (const lane of model.lanes) world.addChild(textNode(lane.label, 32, lane.y - lane.height / 2 + 17, 12, lane.color, '700'))

    const nodes = new Map(model.nodes.map((node) => [node.id, node]))
    const edges = new Graphics()
    const edgeLabels = new Container()
    const occupiedLabels: EdgeLabelBox[] = []
    for (const edge of model.edges) {
      const from = nodes.get(edge.from)
      const to = nodes.get(edge.to)
      if (from && to) {
        const label = drawEdge(edges, from, to, edge.color, edge.dashed, edge.label, edge.labelPlacement, occupiedLabels, model.nodes)
        if (label) edgeLabels.addChild(label)
      }
    }
    world.addChild(edges)
    for (const node of model.nodes) world.addChild(drawNode(node))
    // Callouts must be above nodes: short inter-column gaps can place a label
    // close to a card, and hiding it makes the transfer direction unreadable.
    world.addChild(edgeLabels)
    applyCamera(world, cameraRef.current)
  }, [graph, pixiReady])

  useEffect(() => {
    const host = hostRef.current
    const app = appRef.current
    if (!host || !app || !pixiReady) return
    const syncRendererSize = () => resizeGraphRenderer(app, host)
    syncRendererSize()
    const observer = new ResizeObserver(() => {
      const world = worldRef.current
      syncRendererSize()
      if (world) applyCamera(world, cameraRef.current)
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [pixiReady])

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    event.preventDefault()
    zoomAt(cameraRef.current.zoom * (event.deltaY > 0 ? 0.9 : 1.1), event.clientX, event.clientY)
  }
  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    pointerRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pointer = pointerRef.current
    const world = worldRef.current
    if (!pointer || pointer.id !== event.pointerId || !world) return
    const dx = event.clientX - pointer.x
    const dy = event.clientY - pointer.y
    if (Math.abs(dx) + Math.abs(dy) > 3) pointer.moved = true
    if (!pointer.moved) return
    cameraRef.current.x += dx
    cameraRef.current.y += dy
    pointer.x = event.clientX
    pointer.y = event.clientY
    applyCamera(world, cameraRef.current)
  }
  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (pointerRef.current?.id === event.pointerId) pointerRef.current = null
  }

  const context = data.skillContext || {}
  const graphSkillName = context.parentSkillName || data.skillName
  const graphSkillDetails = [
    context.formName ? `${l(lang, 'Form', '形态')} · ${context.formName}` : '',
    context.statSetName ? `Stat Set · ${context.statSetName}` : '',
    context.minionSkillName ? `${l(lang, 'Minion skill', '召唤技能')} · ${context.minionSkillName}` : '',
    context.actorName ? `${l(lang, 'Actor', '计算对象')} · ${context.actorName}` : '',
    skillLevel != null ? `${l(lang, 'Level', '等级')} ${skillLevel}` : '',
    data.totalDps != null ? `DPS ${formatNumber(data.totalDps, lang, 0)}` : '',
    data.calculationScope !== 'selectedSkill' ? `${data.includedSkillCount} ${l(lang, 'skills included', '个技能计入')}` : '',
  ].filter(Boolean)

  const handleGraphImage = useCallback(async (mode: 'save' | 'copy') => {
    const app = appRef.current
    const world = worldRef.current
    if (!app || !world) return
    setImageAction(mode)
    setImageNotice(null)
    try {
      const canvas = extractGraphCanvas(app, world)
      if (!canvas.width || !canvas.height) throw new Error('Graph image is empty')
      const blob = await canvasToPngBlob(canvas)
      const dataUrl = await blobToDataUrl(blob)
      const safeSkillName = graphSkillName.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-').trim() || 'skill'
      const fileName = `superpoe-damage-flow-${safeSkillName}-level-${skillLevel ?? 'unknown'}.png`
      const bridge = window.pob2Desktop

      if (mode === 'save') {
        if (bridge?.saveAnalysisImage) {
          const result = await bridge.saveAnalysisImage({ dataUrl, fileName })
          if (!result.canceled) setImageNotice({ kind: 'success', text: l(lang, 'Image saved', '图片已保存') })
        } else {
          downloadBlob(blob, fileName)
          setImageNotice({ kind: 'success', text: l(lang, 'Image downloaded', '图片已下载') })
        }
      } else {
        if (bridge?.copyAnalysisImage) {
          await bridge.copyAnalysisImage(dataUrl)
        } else if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        } else {
          throw new Error('Image clipboard is unavailable')
        }
        setImageNotice({ kind: 'success', text: l(lang, 'Image copied', '图片已复制') })
      }
    } catch (error) {
      console.error('[DamageFlowGraph] image export failed', error)
      setImageNotice({ kind: 'error', text: l(lang, 'Image export failed', '图片导出失败') })
    } finally {
      setImageAction(null)
    }
  }, [graphSkillName, l, lang, skillLevel])

  return <div className="damage-flow-graph-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="damage-flow-graph-modal" role="dialog" aria-modal="true" aria-label={l(lang, 'Damage calculation flow', '伤害计算流图')}>
      <div className="damage-flow-graph-toolbar">
        <div className="damage-flow-graph-title">
          <span>{l(lang, 'Damage calculation flow', '伤害计算流图')}</span>
          <strong title={graphSkillName}>{graphSkillName}</strong>
          {graphSkillDetails.length > 0 && <div className="damage-flow-graph-context">{graphSkillDetails.map((detail) => <span key={detail}>{detail}</span>)}</div>}
        </div>
        <div className="damage-flow-graph-toolbar-actions">
          <button type="button" onClick={() => zoomAt(cameraRef.current.zoom * 0.85)} title={l(lang, 'Zoom out', '缩小')} aria-label={l(lang, 'Zoom out', '缩小')}><Minus /></button>
          <button type="button" onClick={() => zoomAt(cameraRef.current.zoom * 1.15)} title={l(lang, 'Zoom in', '放大')} aria-label={l(lang, 'Zoom in', '放大')}><Plus /></button>
          <button type="button" onClick={fitView} title={l(lang, 'Fit graph', '适应窗口')} aria-label={l(lang, 'Fit graph', '适应窗口')}><Maximize2 /></button>
          <button type="button" onClick={() => { const world = worldRef.current; if (!world) return; cameraRef.current = { x: 28, y: 28, zoom: 1 }; applyCamera(world, cameraRef.current) }} title={l(lang, 'Reset view', '重置视图')} aria-label={l(lang, 'Reset view', '重置视图')}><LocateFixed /></button>
          <button type="button" disabled={!pixiReady || imageAction !== null} onClick={() => void handleGraphImage('save')} title={l(lang, 'Save image', '另存图片')} aria-label={l(lang, 'Save image', '另存图片')}>{imageAction === 'save' ? <LoaderCircle className="damage-flow-graph-action-loading" /> : <Download />}</button>
          <button type="button" disabled={!pixiReady || imageAction !== null} onClick={() => void handleGraphImage('copy')} title={l(lang, 'Copy image to clipboard', '复制图片到剪贴板')} aria-label={l(lang, 'Copy image to clipboard', '复制图片到剪贴板')}>{imageAction === 'copy' ? <LoaderCircle className="damage-flow-graph-action-loading" /> : <Clipboard />}</button>
          {imageNotice && <span className={`damage-flow-graph-export-status ${imageNotice.kind}`} role="status" aria-live="polite">{imageNotice.kind === 'success' && <Check />}{imageNotice.text}</span>}
          <button type="button" className="damage-flow-graph-close" onClick={onClose} aria-label={l(lang, 'Close', '关闭')} title={l(lang, 'Close', '关闭')}><X /></button>
        </div>
      </div>
      <div className="damage-flow-graph-body">
        <div ref={hostRef} className="damage-flow-graph-canvas" onWheel={handleWheel} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp} onPointerLeave={handlePointerUp} />
      </div>
    </section>
  </div>
}
