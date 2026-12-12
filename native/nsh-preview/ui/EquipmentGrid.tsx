import { computed, effect, List, signal, Text, View } from 'nsh'
import type { ListRef, PressEvent } from 'nsh'
import type { EquipmentDetailTarget } from './EquipmentDetailWindow'
import { EquipmentTooltip, type EquipmentHint, type EquipmentHintAnchor } from './EquipmentTooltip'
import type { Translate } from './editors'

interface EquipmentTile {
  id: string
  name: string
  baseType: string
  label?: string
  status?: string
  price?: string
  archived?: boolean
}

const tileWidth = 168
const tileHeight = 78
const gap = 8
const scrollbarSpace = 16

export function EquipmentGrid(props: {
  t: Translate; label: string; items: EquipmentTile[]; selectedId?: string; revealId?: string; locked?: boolean
  readHint: (id: string) => Promise<EquipmentHint>; onSelect?: (id: string) => void
  cardRole?: 'button' | 'group'
  onPin?: (target: EquipmentDetailTarget) => void
}) {
  const width = signal(0)
  const activeHint = signal<EquipmentHintAnchor | null>(null)
  effect(() => {
    const hint = activeHint()
    if (hint && (props.locked || !props.items.some((tile) => tile.id === hint.id))) activeHint.set(null)
  })
  const availableWidth = () => Math.max(1, width() - scrollbarSpace)
  const columns = computed(() => Math.max(1, Math.floor((availableWidth() + gap) / (tileWidth + gap))))
  const rows = computed(() => {
    const items = props.items
    const count = columns()
    return Array.from({ length: Math.ceil(items.length / count) }, (_, index) => items.slice(index * count, (index + 1) * count))
  })
  const list = signal<ListRef | undefined>(undefined)
  let revealed = false
  effect(() => {
    const id = props.revealId, view = list()
    if (revealed || !id || id !== props.selectedId || !view || !width()) return
    const index = rows().findIndex(tiles => tiles.some(tile => tile.id === id))
    if (index < 0) return
    revealed = true
    view.scrollToIndex({ index, viewPosition: 0.5, animated: false })
  })

  return <View role="group" accessibilityLabel={props.label} style={{ flex: 1, minWidth: 0 }}
    onLayout={({ bounds }) => width.set(bounds.size.width)}>
    <List each={rows()} ref={view => list.set(view)} keyExtractor={(tiles: EquipmentTile[]) => JSON.stringify(tiles.map(({ id }) => id))}
      estimatedItemSize={tileHeight + gap} style={{ flex: 1 }}>
      {(tiles: () => EquipmentTile[]) => <View style={{ height: tileHeight + gap, flexDirection: 'row', gap }}>
        {tiles().map((tile) => {
          const selected = () => props.selectedId === tile.id
          const style = () => ({
            width: width() ? Math.min(tileWidth, availableWidth()) : tileWidth, height: tileHeight,
            flexShrink: 0, alignItems: 'stretch' as const, justifyContent: 'flex-start' as const,
            paddingHorizontal: 9, paddingVertical: 6, borderWidth: 1, borderRadius: 5,
            borderColor: selected() ? '#87bbf0' : '#455a70',
            backgroundColor: selected() ? '#185488' : '#263b52', opacity: tile.archived ? 0.72 : 1,
          })
          const content = () => <View style={{ gap: 1, minWidth: 0 }}>
            <Text style={{ color: '#ffffff', fontSize: 14, fontWeight: '600', numberOfLines: 1 }}>{tile.name}</Text>
            {tile.baseType !== tile.name && <Text style={{ color: '#b9c9da', fontSize: 12, numberOfLines: 1 }}>{tile.baseType}</Text>}
            {tile.status && <Text style={{ color: '#b9c9da', fontSize: 11, numberOfLines: 1 }}>{tile.status}</Text>}
            {tile.price && <Text style={{ color: '#d6bd89', fontSize: 11, numberOfLines: 1 }}>{tile.price}</Text>}
          </View>
          const tooltip = () => <EquipmentTooltip t={props.t} id={tile.id} name={tile.name} baseType={tile.baseType}
            locked={props.locked} activeAnchor={activeHint()} read={props.readHint}
            onOpenChange={(anchor, open) => {
              if (open) activeHint.set(anchor)
              else if (activeHint() === anchor) activeHint.set(null)
            }} />
          function press(event?: PressEvent) {
            if (props.locked) return
            if (event?.clickCount && event.modifiers.alt && !event.modifiers.altGraph) {
              activeHint.set(null)
              props.onPin?.({ id: tile.id, name: tile.name, baseType: tile.baseType, read: props.readHint })
            } else props.onSelect?.(tile.id)
          }
          return <View role={props.cardRole ?? 'button'} accessibilityLabel={tile.label ?? tile.name}
            accessibilityState={{ selected: selected(), disabled: props.locked ?? false }} focusable={!props.locked}
            style={style()} tooltip={tooltip()} onPress={press}>{content()}</View>
        })}
      </View>}
    </List>
  </View>
}
