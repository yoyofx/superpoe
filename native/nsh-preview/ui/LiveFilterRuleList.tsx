import { cleanup, effect, List, signal, Text, View, type Bounds, type GestureResponderEvent, type KeyEvent, type ListRef, type Point, type ScrollEvent } from 'nsh'
import { Button } from 'nsh/base'
import { ruleSummary } from '@/components/market/currency/filter/shared/ruleDescription'
import type { FilterPlanRule } from '@/types/filterPlan'
import type { Translate } from './editors'
import { interfacePoint } from './interfaceScale'

const rowHeight = 52
const visibleRows = 4
const dragThreshold = 4
const scrollEdge = 14
const scrollStep = 12

interface RuleDrag {
  ruleId: string
  pointerId: number
  rules: FilterPlanRule[]
  start: Point
  pointer: Point
  viewport?: Bounds
}

export function LiveFilterRuleList(props: {
  rules: FilterPlanRule[]; selectedId?: string; locked: boolean; t: Translate;
  onSelect: (id: string) => void; onMove: (id: string, to: number) => void;
}) {
  const { t } = props
  const marker = signal<{ ruleId: string; index: number } | null>(null)
  const canUseListControls = () => !props.locked && props.rules.length > 1
  let list: ListRef | undefined
  let drag: RuleDrag | null = null
  let scrollY = 0
  let viewportHeight = visibleRows * rowHeight
  let edgeTimer: ReturnType<typeof setInterval> | undefined
  let previousSelection = props.selectedId

  effect(() => {
    const selectedId = props.selectedId
    if (selectedId === previousSelection) return
    previousSelection = selectedId
    const index = props.rules.findIndex(item => item.id === selectedId)
    if (index < 0) return
    const top = index * rowHeight
    if (top < scrollY) list?.scrollToIndex({ index, animated: false })
    else if (top + rowHeight > scrollY + viewportHeight) list?.scrollToIndex({ index, viewPosition: 1, animated: false })
  })

  function selectAdjacentRule({ key, defaultPrevented }: KeyEvent) {
    if (!defaultPrevented || !canUseListControls() || drag || (key !== 'ArrowUp' && key !== 'ArrowDown')) return
    const current = props.rules.findIndex(item => item.id === props.selectedId)
    const next = current + (key === 'ArrowUp' ? -1 : 1)
    const rule = props.rules[next]
    if (!rule) return
    // The focused row can be unmounted when the virtual list scrolls.
    list?.focus()
    props.onSelect(rule.id)
  }

  function cancelDrag() {
    drag = null
    marker.set(null)
    if (edgeTimer !== undefined) clearInterval(edgeTimer)
    edgeTimer = undefined
  }

  function beginDrag(ruleId: string, event: GestureResponderEvent) {
    if (!canUseListControls() || event.touches.length !== 1) return
    cancelDrag()
    const start = interfacePoint(event.pageX, event.pageY)
    drag = { ruleId, pointerId: event.identifier, rules: props.rules, start, pointer: start }
  }

  function dropIndex(current: RuleDrag) {
    const { viewport, pointer } = current
    if (!viewport) return -1
    const x = pointer.x - viewport.origin.x, y = pointer.y - viewport.origin.y
    if (x < 0 || y < 0 || x >= viewport.size.width || y >= viewport.size.height) return -1
    const index = Math.floor((scrollY + y) / rowHeight)
    return index < current.rules.length ? index : -1
  }

  function updateMarker(current: RuleDrag) {
    if (!current.viewport) return
    const previous = marker()
    if (!previous && Math.hypot(current.pointer.x - current.start.x, current.pointer.y - current.start.y) < dragThreshold) return
    const index = dropIndex(current)
    if (previous?.index !== index) marker.set({ ruleId: current.ruleId, index })
  }

  function scrollNearEdge() {
    if (!drag?.viewport || !marker() || dropIndex(drag) < 0) return
    const { origin, size } = drag.viewport
    const y = drag.pointer.y - origin.y
    const maxOffset = Math.max(0, drag.rules.length * rowHeight - size.height)
    const offset = y < scrollEdge ? Math.max(0, scrollY - scrollStep)
      : y > size.height - scrollEdge ? Math.min(maxOffset, scrollY + scrollStep) : scrollY
    if (offset !== scrollY) list?.scrollToOffset({ offset, animated: false })
  }

  function claimDrag() {
    const current = drag
    if (!current || !list) {
      cancelDrag()
      return false
    }
    void list.measure().then(measurement => {
      if (drag !== current) return
      if (!measurement) {
        cancelDrag()
        return
      }
      current.viewport = { origin: measurement.pagePosition, size: measurement.bounds.size }
      updateMarker(current)
    }, () => { if (drag === current) cancelDrag() })
    edgeTimer = setInterval(scrollNearEdge, 32)
    return true
  }

  function trackDrag(event: GestureResponderEvent) {
    if (!drag || drag.pointerId !== event.identifier) return
    drag.pointer = interfacePoint(event.pageX, event.pageY)
    updateMarker(drag)
  }

  function releaseDrag(event: GestureResponderEvent) {
    trackDrag(event)
    const current = drag, drop = marker()
    cancelDrag()
    if (current?.pointerId === event.identifier && current.rules === props.rules && drop && drop.index >= 0 && canUseListControls()) {
      props.onMove(drop.ruleId, drop.index)
    }
  }

  effect(() => {
    const rules = props.rules, locked = props.locked
    if (drag && (locked || drag.rules !== rules)) cancelDrag()
  })
  cleanup(cancelDrag)

  const gripLabel = () => t('Drag to reorder', '拖动排序', '拖曳排序', '끌어서 순서 바꾸기')
  return <List each={props.rules} ref={view => { list = view }} keyExtractor={(item: FilterPlanRule) => item.id}
    accessibilityLabel={t('Rule order', '规则顺序', '規則順序', '규칙 순서')}
    tooltip={canUseListControls() ? t('↑ / ↓ Switch rule', '↑ / ↓ 切换规则', '↑ / ↓ 切換規則', '↑ / ↓ 규칙 전환') : undefined}
    focusable={canUseListControls()} focusVisibleStyle={{ outlineWidth: 2, outlineColor: '#d7b46b' }}
    captureKeys={canUseListControls() ? ['up', 'down'] : 'none'} onKeyDown={selectAdjacentRule}
    estimatedItemSize={rowHeight} style={{ height: Math.min(props.rules.length, visibleRows) * rowHeight }}
    onLayout={({ bounds }) => { viewportHeight = bounds.size.height; cancelDrag() }}
    onScroll={({ offset }: ScrollEvent) => { scrollY = offset.y; if (drag) updateMarker(drag) }}
    onStartShouldSetResponder={event => canUseListControls() && drag?.pointerId === event.identifier}
    onResponderGrant={claimDrag} onResponderReject={cancelDrag} onResponderTerminate={cancelDrag}
    onResponderStart={event => { if (event.touches.length !== 1) cancelDrag() }}
    onResponderMove={trackDrag} onResponderRelease={releaseDrag}>
    {(item: () => FilterPlanRule) => {
      const name = () => item().name || t('Unnamed rule', '未命名规则', '未命名規則', '이름 없는 규칙')
      const summary = () => ruleSummary(item(), t)
      const selectHint = () => t('Select this rule to edit.', '选择此规则进行编辑。', '選擇此規則進行編輯。', '편집할 규칙을 선택합니다.')
      const selected = () => props.selectedId === item().id
      const source = () => marker()?.ruleId === item().id
      const target = () => !source() && props.rules[marker()?.index ?? -1]?.id === item().id
      return <View style={{ height: rowHeight, flexDirection: 'row', gap: 4, paddingBottom: 4 }}>
        <View role="group" accessibilityLabel={`${gripLabel()}: ${name()}`} tooltip={gripLabel()}
          class={canUseListControls() ? source() ? 'cursor-grabbing' : 'cursor-grab' : undefined}
          onTouchStart={event => beginDrag(item().id, event)}
          style={{ width: 32, justifyContent: 'center', alignItems: 'center', borderRadius: 2, borderWidth: 1, borderColor: '#484234',
            opacity: canUseListControls() ? 1 : 0.45, backgroundColor: source() ? '#3d3322' : '#1b1c17' }}>
          <Text style={{ color: '#b8a784', fontSize: 16 }}>⠿</Text>
        </View>
        <Button accessibilityLabel={name()} accessibilityHint={`${selectHint()} ${summary()}`}
          selected={selected()} disabled={props.locked} onPress={() => props.onSelect(item().id)}
          hoverStyle={{ borderColor: '#8c7449', backgroundColor: '#29271e' }}
          focusVisibleStyle={{ outlineWidth: 2, outlineColor: '#d7b46b' }}
          style={{ flex: 1, minWidth: 0, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 2, borderWidth: 1,
            borderColor: target() || selected() ? '#a78a51' : '#484234',
            backgroundColor: target() ? '#493a20' : selected() ? '#30291c' : '#1b1c17',
            opacity: props.locked || source() ? 0.55 : 1 }}>
          <View tooltip={summary()}>
            <Text class="truncate" style={{ color: selected() ? '#efd59a' : '#ded5c2', fontSize: 14, fontWeight: 600 }}>{name()}</Text>
            <Text class="truncate" style={{ color: '#aa9f88', fontSize: 12 }}>{summary()}</Text>
          </View>
        </Button>
      </View>
    }}
  </List>
}
