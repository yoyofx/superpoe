import { computed, effect, Image, List, signal, Text, View } from 'nsh'
import lookup from '@editor-icons'
import { resolveItemIconName } from '@/engine/itemIcons'
import { editorIcons } from './editorIcons'
import { Icon } from './WorkbenchShell'
import type { ListRef, PressEvent } from 'nsh'
import type { EquipmentDetailTarget } from './EquipmentDetailWindow'
import { EquipmentTooltip, type EquipmentHint, type EquipmentHintAnchor } from './EquipmentTooltip'
import type { Translate } from '@/i18n/desktop'
import { marketText } from './marketTranslation'
import type { EquipmentSelectionModifiers } from './EquipmentSelection'
import type { EquipmentDragController } from './EquipmentDrag'

interface EquipmentTile {
  id: string
  name: string
  baseType: string
  label?: string
  status?: string
  price?: string
  archived?: boolean
}

const itemIndex = { lookup: lookup.equipment }

export function EquipmentArt(props: { name: string; baseType: string; size: number }) {
  const id = computed(() => resolveItemIconName(props.name, itemIndex) ?? resolveItemIconName(props.baseType, itemIndex))
  const image = editorIcons(() => [id()])
  return <View style={{ width: props.size, height: props.size, flexShrink: 0, alignItems: 'center', justifyContent: 'center',
    borderRadius: 8, borderWidth: 1, borderColor: '#333333', backgroundImage: 'linear-gradient(145deg, #202020, #0a0a0a)' }}>
    <If when={image(id())}><Image src={image(id())!} style={{ width: props.size - 10, height: props.size - 10, objectFit: 'contain' }} /></If>
    <If when={!image(id())}><Icon name="Swords" size={24} /></If>
  </View>
}

const tileWidth = 152
const tileHeight = 180
const gap = 8
const scrollbarSpace = 16

export function EquipmentGrid(props: {
  t: Translate; label: string; items: EquipmentTile[]; selectedId?: string; selectedIds?: string[]; revealId?: string; locked?: boolean
  readHint: (id: string) => Promise<EquipmentHint>; onSelect?: (id: string, modifiers: EquipmentSelectionModifiers) => void
  cardRole?: 'button' | 'group'
  onPin?: (target: EquipmentDetailTarget) => void
  drag?: EquipmentDragController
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
      estimatedItemSize={tileHeight + gap} style={{ flex: 1 }}
      onStartShouldSetResponder={event => props.drag?.wants(event) ?? false}
      onResponderGrant={() => props.drag?.grant() ?? false} onResponderReject={() => props.drag?.cancel()}
      onResponderTerminate={() => props.drag?.cancel()} onResponderStart={event => props.drag?.start(event)}
      onResponderMove={event => props.drag?.track(event)} onResponderRelease={event => props.drag?.release(event)}>
      {(tiles: () => EquipmentTile[]) => <View style={{ height: tileHeight + gap, flexDirection: 'row', gap }}>
        {tiles().map((tile) => {
          const selected = () => props.selectedIds ? props.selectedIds.includes(tile.id) : props.selectedId === tile.id
          const style = () => ({
            width: Math.floor((availableWidth() + gap) / columns()) - gap, height: tileHeight,
            flexShrink: 0, paddingHorizontal: 8, paddingVertical: 9, borderWidth: 1, borderRadius: 12,
            borderColor: selected() ? '#d2d2d2' : '#262626',
            backgroundImage: selected() ? 'linear-gradient(#202020, #101010)' : 'linear-gradient(#161616, #111111)',
            opacity: props.drag?.activeId() === tile.id ? 0.55 : tile.archived ? 0.72 : 1,
          })
          const name = marketText(props.t, tile.name) + (tile.archived ? props.t('common.archivedSuffix') : '')
          const content = () => <View style={{ gap: 4, minWidth: 0, alignItems: 'center' }}>
            <EquipmentArt name={tile.name} baseType={tile.baseType} size={82} />
            <Text style={{ color: '#d2d2d2', fontSize: 13, textAlign: 'center', numberOfLines: 2 }}>{name}</Text>
            {tile.baseType !== tile.name && <Text style={{ color: '#909090', fontSize: 11, numberOfLines: 1 }}>{marketText(props.t, tile.baseType)}</Text>}
            <Text style={{ color: '#bababa', fontSize: 11, numberOfLines: 1 }}>{[tile.status, tile.price].filter(Boolean).join(' · ')}</Text>
          </View>
          const tooltip = () => <EquipmentTooltip t={props.t} id={tile.id} name={name} baseType={marketText(props.t, tile.baseType)}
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
            } else props.onSelect?.(tile.id, { toggle: !!(event?.modifiers.control || event?.modifiers.platform), range: !!event?.modifiers.shift })
          }
          return <View role={props.cardRole ?? 'button'} accessibilityLabel={tile.label ?? name}
            accessibilityState={{ selected: selected(), disabled: props.locked ?? false }} focusable={!props.locked}
            style={style()} hoverStyle={{ borderColor: '#a18a5b' }} tooltip={tooltip()} onPress={press}>
            {content()}
            <If when={!!props.drag && !props.locked && !!props.drag?.enabled(tile.id)}>
              <View role="group" accessibilityLabel={props.t('equipment.dragEquipmentToAFolder') + ': ' + tile.name}
                tooltip={props.t('equipment.dragToAFolder')}
                class={props.drag?.activeId() === tile.id ? 'cursor-grabbing' : 'cursor-grab'}
                onTouchStart={event => { activeHint.set(null); props.drag?.begin(tile.id, event) }}
                style={{ position: 'absolute', top: 3, right: 3, width: 28, height: 28, borderWidth: 1, borderColor: '#333333',
                  borderRadius: 2, backgroundColor: '#161616', alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: '#cbb785', fontSize: 17 }}>⠿</Text>
              </View>
            </If>
          </View>
        })}
      </View>}
    </List>
  </View>
}
