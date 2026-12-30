import { computed, Image, signal, Text, View } from 'nsh'
import { Button } from 'nsh/base'
import {
  getPaperDollSlotsForWeaponSet, PAPER_DOLL_DISPLAY_HEIGHT,
  PAPER_DOLL_VIEW_TOP, PAPER_DOLL_WEAPON_SET_CONTROLS, PAPER_DOLL_WIDTH,
  type PaperDollRect, type PaperDollSlotLayout,
} from '@/engine/paperDollLayout'
import type { EquipmentItem, EquipmentSet } from '@/types/equipment'
import { equipmentSlotNamesEqual } from '@/engine/equipmentSlot'
import { UNKNOWN_RUNE_SOCKET } from '@/engine/clipboardRunes'
import socketBackground from '../../../public/assets/ui/workbench/rune-bg-BxzydIwX.png'
import { editorIcons, itemIconId, socketIconId } from './editorIcons'
import { compactSocketLayout, equipmentSocketContents, type EquipmentSocketContent } from './equipmentDetailData'
import { focusRing, Icon } from './WorkbenchShell'
import type { Translate } from '@/i18n/desktop'
import { marketItem, marketText } from './marketTranslation'

const rarityColors: Record<string, string> = {
  NORMAL: '#d6d2c8', MAGIC: '#9eaeec', RARE: '#e7d278', UNIQUE: '#db9a62', RELIC: '#9bc58f',
}

export function slotLabel(name: string, t: Translate) {
  const labels: Record<string, string> = {
    'Weapon 1': t('equipment.mainHandI'),
    'Weapon 2': t('equipment.offHandI'),
    'Weapon 1 Swap': t('equipment.mainHandIi'),
    'Weapon 2 Swap': t('equipment.offHandIi'),
    Helmet: t('equipment.slot.helmet'),
    'Body Armour': t('equipment.bodyArmour'),
    Gloves: t('equipment.slot.gloves'),
    Boots: t('equipment.slot.boots'),
    'Ring 1': t('equipment.slot.ring1'),
    'Ring 2': t('equipment.slot.ring2'),
    Amulet: t('equipment.slot.amulet'),
    Belt: t('equipment.slot.belt'),
    'Flask 1': t('equipment.flask1'),
    'Flask 2': t('equipment.flask2'),
    'Charm 1': t('equipment.charm1'),
    'Charm 2': t('equipment.charm2'),
    'Charm 3': t('equipment.charm3'),
  }
  return labels[name] ?? name
}

const slotIcons: Record<string, string> = {
  Weapon: 'Sword', Ring: 'CircleDot', Flask: 'FlaskConical', Charm: 'Sparkles', Helmet: 'Crown',
  'Body Armour': 'Shirt', Gloves: 'Hand', Boots: 'Footprints', Belt: 'RectangleHorizontal', Amulet: 'Gem',
}

function bounds(rect: PaperDollRect, width: number) {
  const scale = width / PAPER_DOLL_WIDTH
  return { left: rect.x * scale, top: (rect.y - PAPER_DOLL_VIEW_TOP) * scale, width: rect.width * scale, height: rect.height * scale }
}

function Slot(props: {
  layout: PaperDollSlotLayout; width: number; icon?: string; set: EquipmentSet; items: Record<string, EquipmentItem>
  sockets: EquipmentSocketContent[]; socketImage: (id?: string) => string | undefined
  selected: string; select: (name: string) => void; menu: (name: string) => void; switchSet: (second: boolean) => void; locked: boolean; t: Translate
}) {
  const slot = () => props.set.slots.find(entry => equipmentSlotNamesEqual(entry.name, props.layout.slotName))
  const item = () => props.items[slot()?.itemId ?? '']
  const current = () => equipmentSlotNamesEqual(props.selected, props.layout.slotName)
  const inactive = () => props.layout.weaponSet !== undefined && (props.layout.weaponSet === 2) !== props.set.useSecondWeaponSet
  const color = () => rarityColors[item()?.rarity?.toUpperCase() ?? ''] ?? '#d6c8aa'
  const label = () => slotLabel(props.layout.slotName, props.t)
  const detail = () => item() ? `${label()}: ${marketItem(props.t, item()!.name, item()!.baseType !== item()!.name ? item()!.baseType : '')}` : label()
  const size = () => bounds(props.layout.rect, props.width)
  const glyph = () => slotIcons[props.layout.slotName.replace(/ \d.*$/, '')] ?? 'CircleDot'
  const sockets = computed(() => compactSocketLayout(props.sockets, size().width - 4, size().height - 4, props.width / PAPER_DOLL_WIDTH))
  return <Button accessibilityLabel={props.layout.slotName} tooltip={detail()} selected={current()}
    onContextMenu={() => { if (!props.locked && slot()) props.menu(props.layout.slotName) }}
    disabled={props.locked || !slot()} onPress={() => {
      if (props.locked || !slot()) return
      if (inactive()) props.switchSet(props.layout.weaponSet === 2)
      props.select(props.layout.slotName)
    }}
    style={{ position: 'absolute', ...size(), alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
      padding: 2, borderRadius: 9, borderWidth: 1, borderColor: current() ? '#e1e1e1' : item() ? color() : '#383838',
      backgroundColor: current() ? '#272727' : '#141414', opacity: inactive() ? 0.65 : 1 }}
    hoverStyle={{ backgroundColor: '#202020', borderColor: '#aaaaaa' }} focusVisibleStyle={focusRing}
    disabledStyle={{ opacity: inactive() ? 0.65 : 1 }}>
    <If when={!item()}>
      <View style={{ opacity: 0.55, pointerEvents: 'none' }}>
        <Icon name={glyph()} size={Math.min(30, size().width * 0.4, size().height * 0.4)} />
      </View>
    </If>
    <If when={props.icon}>
      <Image src={props.icon!} style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }} />
    </If>
    <If when={!props.icon && item()}>
      <View style={{ width: '100%', alignItems: 'center', justifyContent: 'center', gap: 2, pointerEvents: 'none' }}>
        <Text style={{ color: color(), fontFamily: 'Georgia', fontSize: Math.min(26, Math.max(12, size().width * 0.34)), numberOfLines: 1 }}>
          {marketText(props.t, item()?.name).trim().slice(0, 1) || '?'}
        </Text>
        <If when={size().width >= 56 && size().height >= 50}>
          <Text style={{ color: color(), fontSize: Math.min(12, Math.max(9, size().width * 0.12)), textAlign: 'center', numberOfLines: 2 }}>
            {marketText(props.t, item()?.name)}
          </Text>
        </If>
      </View>
    </If>
    <If when={size().width >= 45 && size().height >= 50}>
      <Text style={{ position: 'absolute', bottom: 2, maxWidth: '100%', paddingHorizontal: 3, borderRadius: 4,
        backgroundColor: '#000000bb', color: '#cccccc', fontSize: 10, numberOfLines: 1, pointerEvents: 'none' }}>{label()}</Text>
    </If>
    <If when={sockets().rows.length}>
      <View style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%',
        alignItems: 'center', justifyContent: 'center', gap: sockets().gap, pointerEvents: 'none' }}>
        {sockets().rows.map(row => <View style={{ flexDirection: 'row', justifyContent: 'center', gap: sockets().gap, pointerEvents: 'none' }}>
          {row.map(content => <View style={{ width: sockets().size, height: sockets().size, borderRadius: sockets().size / 2,
            overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: '#16130d', pointerEvents: 'none' }}>
            <Image src={socketBackground} style={{ position: 'absolute', width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }} />
            <If when={props.socketImage(socketIconId(content))}>
              <Image src={props.socketImage(socketIconId(content))!} style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }} />
            </If>
            <If when={!props.socketImage(socketIconId(content)) && content.name}>
              <Text style={{ color: '#d2b879', fontSize: Math.max(7, sockets().size * 0.35), pointerEvents: 'none' }}>
                {content.item ? 'J' : content.name === UNKNOWN_RUNE_SOCKET ? '?' : 'R'}
              </Text>
            </If>
          </View>)}
        </View>)}
      </View>
    </If>
  </Button>
}

export function PaperDoll(props: {
  set: EquipmentSet; items: Record<string, EquipmentItem>; selected: string; select: (name: string) => void; menu: (name: string) => void
  switchSet: (second: boolean) => void; locked: boolean; t: Translate
}) {
  const width = signal(560)
  const weaponSet = () => props.set.useSecondWeaponSet ? 2 : 1
  const ids = computed(() => {
    const index: Record<string, string | undefined> = Object.create(null)
    for (const { slotName } of getPaperDollSlotsForWeaponSet(weaponSet())) {
      const itemId = props.set.slots.find(entry => equipmentSlotNamesEqual(entry.name, slotName))?.itemId
      if (itemId) index[slotName] = itemIconId(props.items[itemId])
    }
    return index
  })
  const socketContents = computed(() => {
    const index: Record<string, EquipmentSocketContent[]> = Object.create(null)
    for (const { slotName } of getPaperDollSlotsForWeaponSet(weaponSet())) {
      const itemId = props.set.slots.find(entry => equipmentSlotNamesEqual(entry.name, slotName))?.itemId
      const item = itemId && props.items[itemId]
      if (item) index[slotName] = equipmentSocketContents(item, props.set, props.items, slotName)
    }
    return index
  })
  const image = editorIcons(() => [...Object.values(ids()), ...Object.values(socketContents()).flatMap(contents => contents.map(socketIconId))])
  return <View accessibilityLabel={props.t('equipment.equipmentSlots')}
    style={{ width: '100%', maxWidth: 800, height: width() * PAPER_DOLL_DISPLAY_HEIGHT / PAPER_DOLL_WIDTH,
      alignSelf: 'center', flexShrink: 0, overflow: 'hidden' }}
    onLayout={({ bounds: frame }) => { if (frame.size.width > 0 && frame.size.width !== width()) width.set(frame.size.width) }}>
    {getPaperDollSlotsForWeaponSet(weaponSet()).map(layout => <Slot layout={layout} icon={image(ids()[layout.slotName])} width={width()} set={props.set} items={props.items}
      sockets={socketContents()[layout.slotName] ?? []} socketImage={image}
      selected={props.selected} select={props.select} menu={props.menu} switchSet={props.switchSet} locked={props.locked} t={props.t} />)}
    {PAPER_DOLL_WEAPON_SET_CONTROLS.map(control => {
      const label = () => `${props.t('equipment.switchToWeaponSet')} ${control.weaponSet === 1 ? 'I' : 'II'}`
      return <Button accessibilityLabel={label()} tooltip={label()} selected={weaponSet() === control.weaponSet} disabled={props.locked}
        onPress={() => props.switchSet(control.weaponSet === 2)}
        style={{ position: 'absolute', ...bounds(control.rect, width()), borderRadius: 6,
          alignItems: 'center', justifyContent: 'center', backgroundColor: weaponSet() === control.weaponSet ? '#454545' : '#191919' }}
        hoverStyle={{ backgroundColor: '#555555' }} focusVisibleStyle={focusRing}>
        <Text style={{ color: '#f1f1f1', fontSize: Math.min(12, width() * 24 / PAPER_DOLL_WIDTH) }}>{control.weaponSet === 1 ? 'I' : 'II'}</Text>
      </Button>
    })}
  </View>
}
