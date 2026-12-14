import { Canvas, computed, signal, Scroll, Text, View, type ScrollRef } from 'nsh'
import { Button } from 'nsh/base'
import { buildDamageFlowGraph, damageTypeLabel, expandTransferSource, formatNumber, GRAPH_HEADER_HEIGHT, GRAPH_HEADER_TOP,
  transferSourceLabel, type GraphModel, type GraphNodeModel } from '@/engine/damageFlowGraph'
import type { DamageStructureReportData, SourceType } from '@/engine/damageStructure'
import type { Language } from '@/i18n/translationLoader'
import { Action, Caption, row } from './controls'
import { Command } from './WorkbenchShell'
import type { Translate } from './editors'
import { interfacePoint } from './interfaceScale'

type Edge = GraphModel['edges'][number]
type Point = { x: number; y: number }
type Camera = Point & { zoom: number }

function sourceText(source: string, type?: SourceType) {
  const name = source.replace(/^Item:[^:]+:/, '').replace(/^Skill:/, '').replace(/^Tree:/, 'Tree · ')
  return type ? `${name} [${type}]` : name
}

function transferKind(kind: 'gain' | 'conversion', t: Translate) {
  return kind === 'gain' ? t('Gain as extra', '额外获得', '額外獲得', '추가 획득') : t('Conversion', '转换', '轉換', '변환')
}

function nodeSources(node: GraphNodeModel, data: DamageStructureReportData, edges: Edge[], language: Language) {
  const number = (value: number) => formatNumber(value, language, 2)
  const matches = (type: string) => type === node.damageType || type === 'all'
  switch (node.stage) {
    case 'base':
      return [...data.baseRanges, ...data.addedRanges].filter(range => matches(range.type)).map(range =>
        `${damageTypeLabel(range.type, language)} ${number(range.min)}–${number(range.max)} · ${sourceText(range.source, range.sourceType)}`)
    case 'gain':
    case 'conversion': {
      const transfers = edges.flatMap(edge => edge.to === node.id && edge.transfer ? [edge.transfer] : [])
      const rows = node.stage === 'gain' ? data.gains : data.conversions
      return rows.filter(row => transfers.some(edge => edge.to === row.to && expandTransferSource(row.from).includes(edge.from))).map(row =>
        `${transferSourceLabel(row.from, language)} → ${damageTypeLabel(row.to, language)} ${number(row.value)}% · ${sourceText(row.source, row.sourceType)}`)
    }
    case 'increased':
    case 'more': {
      const details = node.stage === 'increased' ? data.increased.details : data.more.details
      return details.filter(entry => matches(entry.damageType)).map(entry =>
        `${entry.stat} ${number(entry.value)}% · ${sourceText(entry.source, entry.type)}`)
    }
    case 'crit':
      return data.critModifiers.map(entry => `${entry.stat} · ${entry.bucket} ${number(entry.value)}% · ${sourceText(entry.source, entry.sourceType)}`)
    case 'rate':
      return data.speedModifiers.map(entry => `${entry.bucket} ${number(entry.value)}% · ${sourceText(entry.source, entry.sourceType)}`)
    case 'defence':
      return data.stageDamageTypes.find(entry => entry.type === node.damageType)?.effectiveBreakdown ?? []
    case 'final':
      return data.finalDamageTypes.map(entry => `${damageTypeLabel(entry.type, language)} · ${number(entry.finalDps)} DPS`)
    default:
      return data.stageDamageTypes.find(entry => entry.type === node.damageType)?.breakdown ?? []
  }
}

export function DamageFlowGraph(props: {
  data: DamageStructureReportData; skillLevel?: number; form?: string; language: Language; t: Translate; onClose: () => void
}) {
  const { t } = props
  const selectedId = signal('')
  const frame = signal({ width: 0, height: 0 })
  const width = signal(0)
  const compact = () => width() > 0 && width() < 760
  const camera = signal<Camera | null>(null)
  const graph = computed(() => buildDamageFlowGraph(props.data, props.language, props.skillLevel))
  const nodes = computed(() => new Map(graph().nodes.map(node => [node.id, node])))
  const selected = () => nodes().get(selectedId())
  const sources = computed(() => {
    const node = selected()
    return node ? nodeSources(node, props.data, graph().edges, props.language) : []
  })
  const edges = computed(() => graph().edges.filter(edge => edge.from === selectedId() || edge.to === selectedId()))
  const view = computed(() => {
    const manual = camera()
    if (manual) return manual
    const size = frame()
    const model = graph()
    const zoom = Math.max(0.1, Math.min(1, size.width / model.width, size.height / model.height))
    return { x: (size.width - model.width * zoom) / 2, y: (size.height - model.height * zoom) / 2, zoom }
  })
  let drag: { origin: Point; camera: Camera } | null = null
  let detailsScroll: ScrollRef | undefined

  function constrain(position: Camera) {
    const size = frame()
    const model = graph()
    const offset = (axis: number, content: number, viewport: number) => content <= viewport
      ? (viewport - content) / 2 : Math.max(viewport - content, Math.min(0, axis))
    return { x: offset(position.x, model.width * position.zoom, size.width),
      y: offset(position.y, model.height * position.zoom, size.height), zoom: position.zoom }
  }

  function zoomBy(factor: number, point: Point = { x: frame().width / 2, y: frame().height / 2 }) {
    const previous = view()
    const zoom = Math.max(0.1, Math.min(2, previous.zoom * factor))
    const ratio = zoom / previous.zoom
    camera.set(constrain({ x: point.x + (previous.x - point.x) * ratio, y: point.y + (previous.y - point.y) * ratio, zoom }))
  }

  function panTo(x: number, y: number) {
    if (!drag) return
    const point = interfacePoint(x, y)
    camera.set(constrain({ ...drag.camera,
      x: drag.camera.x + point.x - drag.origin.x, y: drag.camera.y + point.y - drag.origin.y }))
  }

  function select(id: string, reveal = false) {
    selectedId.set(id)
    detailsScroll?.scrollTo({ y: 0, animated: false })
    const node = nodes().get(id)
    if (reveal && node) {
      const { zoom } = view()
      camera.set(constrain({ x: frame().width / 2 - (node.x + node.width / 2) * zoom,
        y: frame().height / 2 - (node.y + node.height / 2) * zoom, zoom }))
    }
  }

  function transferDescription(transfer: NonNullable<Edge['transfer']>) {
    const { language } = props
    const from = damageTypeLabel(transfer.from, language)
    const to = damageTypeLabel(transfer.to, language)
    return `${transferKind(transfer.kind, t)}: ${from} → ${to} ${formatNumber(transfer.value, language, 2)}%`
  }

  return <View style={{ flex: 1, minHeight: 0, gap: 8 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
    <View style={{ padding: 10, gap: 8, borderWidth: 1, borderColor: '#5e5038', borderRadius: 3, backgroundColor: '#1b1914' }}>
      <View style={{ ...row, justifyContent: 'space-between' }}>
        <View style={{ gap: 4, flexGrow: 1, minWidth: 0 }}>
          <Text style={{ color: '#e9d6aa', fontSize: 18, fontWeight: '700' }}>{t('Damage calculation flow', '伤害计算流图', '傷害計算流圖', '피해 계산 흐름')}</Text>
          <Caption value={props.form && props.form !== props.data.skillName ? `${props.data.skillName} · ${props.form}` : props.data.skillName} />
        </View>
        <Command label={t('Close calculation graph', '关闭伤害计算图', '關閉傷害計算圖', '피해 계산 그래프 닫기')} onPress={props.onClose} />
      </View>
      <View style={row}>
        <Action label="−" accessibilityLabel={t('Zoom graph out', '缩小流图', '縮小流圖', '그래프 축소')} onPress={() => zoomBy(0.8)} />
        <Caption value={`${Math.round(view().zoom * 100)}%`} color="#d9c28e" />
        <Action label="+" accessibilityLabel={t('Zoom graph in', '放大流图', '放大流圖', '그래프 확대')} onPress={() => zoomBy(1.25)} />
        <Action label={t('Fit graph', '适应窗口', '適應視窗', '화면에 맞추기')} onPress={() => camera.set(null)} />
      </View>
    </View>
    <View style={{ flex: 1, minHeight: 0, flexDirection: compact() ? 'column' : 'row', gap: 8 }}>
      <View role="group" accessibilityLabel={t('Damage graph viewport', '伤害流图视口', '傷害流圖視窗', '피해 그래프 영역')}
        style={{ flex: 1, minWidth: 0, minHeight: compact() ? 168 : 0, overflow: 'hidden', borderWidth: 1,
          borderColor: '#4b4333', borderRadius: 3, backgroundColor: '#0d0f0d' }}
      onLayout={({ bounds }) => {
        frame.set(bounds.size)
        if (camera()) camera.set(constrain(camera()!))
      }} onWheel={({ delta, position }) => { if (delta.y) zoomBy(delta.y > 0 ? 0.85 : 1.18, position) }}>
      <View style={{ width: '100%', height: '100%' }} panActivation={{}} onStartShouldSetResponder={() => true}
        onTouchStart={event => { drag = { origin: interfacePoint(event.pageX, event.pageY), camera: view() } }}
        onResponderGrant={() => true} onResponderMove={event => panTo(event.pageX, event.pageY)}
        onResponderRelease={event => { panTo(event.pageX, event.pageY); drag = null }} onResponderTerminate={() => { drag = null }}>
        <Canvas style={{ width: '100%', height: '100%' }} draw={cx => {
          const model = graph()
          const active = selectedId()
          const { x, y, zoom } = view()
          cx.save()
          cx.translate(x, y)
          cx.scale(zoom, zoom)
          cx.font = '22px sans-serif'
          cx.fillStyle = '#f0d27b'
          cx.fillText(model.title, 16, 40, model.width - 32)
          for (const lane of model.lanes) {
            const top = lane.y - lane.height / 2
            cx.fillStyle = '#171914'
            cx.fillRect(8, top, model.width - 16, lane.height)
            cx.fillStyle = lane.color
            cx.font = '15px sans-serif'
            cx.fillText(lane.label, 16, top + 24)
          }
          for (const header of model.stageHeaders) {
            cx.fillStyle = '#29251b'
            cx.fillRect(header.x, GRAPH_HEADER_TOP, header.width, GRAPH_HEADER_HEIGHT - 34)
            cx.font = '14px sans-serif'
            cx.fillStyle = '#e4d6b9'
            cx.fillText(header.title, header.x + 8, GRAPH_HEADER_TOP + 26, header.width - 16)
            cx.font = '16px sans-serif'
            cx.fillStyle = header.color
            cx.fillText(header.value, header.x + 8, GRAPH_HEADER_TOP + 54, header.width - 16)
          }
          for (const edge of model.edges) {
            const start = nodes().get(edge.from)!
            const end = nodes().get(edge.to)!
            const x1 = start.x + start.width, y1 = start.y + start.height / 2
            const x2 = end.x, y2 = end.y + end.height / 2
            const bend = (x1 + x2) / 2
            const highlighted = active === edge.from || active === edge.to
            cx.strokeStyle = cx.fillStyle = edge.color
            cx.lineWidth = highlighted ? 5 : 2.5
            cx.setLineDash(edge.dashed ? [9, 5] : [])
            cx.beginPath()
            cx.moveTo(x1, y1)
            cx.lineTo(bend, y1)
            cx.lineTo(bend, y2)
            cx.lineTo(x2, y2)
            cx.stroke()
            cx.beginPath()
            cx.moveTo(x2, y2)
            cx.lineTo(x2 - 8, y2 - 5)
            cx.lineTo(x2 - 8, y2 + 5)
            cx.closePath()
            cx.fill()
            if (edge.transfer && edge.label) {
              cx.font = '13px sans-serif'
              cx.fillText(edge.label, end.x + 4, end.y - 8, end.width - 8)
            }
          }
          cx.restore()
        }} />
      </View>
      {graph().nodes.map(node => {
        const bounds = computed(() => {
          const { x, y, zoom } = view()
          return { left: x + node.x * zoom, top: y + node.y * zoom, width: node.width * zoom, height: node.height * zoom }
        })
        const visible = () => bounds().left + bounds().width > 0 && bounds().left < frame().width
          && bounds().top + bounds().height > 0 && bounds().top < frame().height
        return <If when={visible()}>
          <Button accessibilityLabel={node.title} tooltip={`${node.title}: ${node.value}`} selected={selectedId() === node.id}
            onPress={() => select(node.id)} style={{ position: 'absolute', ...bounds(), padding: 2, justifyContent: 'center',
              alignItems: 'center', borderWidth: selectedId() === node.id ? 2 : 1, borderColor: node.color, borderRadius: 4,
              backgroundColor: selectedId() === node.id ? '#39301f' : '#212119' }}>
            <Text style={{ color: '#eadfc8', numberOfLines: 2, fontSize: Math.max(8, 15 * view().zoom) }}>{node.title}</Text>
            <Text style={{ color: node.color, numberOfLines: 2, fontSize: Math.max(8, 16 * view().zoom) }}>{node.value}</Text>
          </Button>
        </If>
      })}
    </View>
      <View style={{ width: compact() ? '100%' : 280, height: compact() ? 158 : undefined, minHeight: 0, gap: 6,
        backgroundColor: '#171813', borderWidth: 1, borderColor: '#4b4333', padding: 10, borderRadius: 3 }}>
      <Caption color="#dec893" value={selected() ? `${t('Selected node', '选中节点', '選中節點', '선택한 노드')}: ${selected()!.title}`
        : t('Select a node to inspect its damage and sources.', '选择节点查看伤害和来源明细。', '選擇節點查看傷害和來源明細。', '노드를 선택하여 피해와 출처를 확인하세요.')} />
      <If when={selected()}>
        <Scroll ref={view => { detailsScroll = view }} style={{ flex: 1 }}>
          <View style={{ gap: 5 }}>
            <Caption value={`${selected()!.value} · ${selected()!.detail}`} />
            <If when={selected()?.meta}><Caption value={selected()!.meta!} /></If>
            <Caption value={t('Source details', '来源明细', '來源明細', '출처 상세')} />
            {sources().map(source => <Caption value={source} />)}
            <If when={!sources().length}><Caption value={t('No separate source details for this node.', '此节点没有单独的来源明细。', '此節點沒有單獨的來源明細。', '이 노드에는 별도의 출처 상세 정보가 없습니다.')} /></If>
            {edges().map(edge => <View style={row}>
              {edge.transfer ? <Caption value={transferDescription(edge.transfer)} /> : null}
              <Action label={edge.from === selectedId() ? `→ ${nodes().get(edge.to)?.title}` : `← ${nodes().get(edge.from)?.title}`}
                onPress={() => select(edge.from === selectedId() ? edge.to : edge.from, true)} />
            </View>)}
          </View>
        </Scroll>
      </If>
      </View>
    </View>
  </View>
}
