import { cleanup, computed, effect, signal, Text, View } from 'nsh'
import { Tooltip } from 'nsh/base'
import type { EquipmentItem } from '@/types/equipment'
import type { Translate } from '@/i18n/desktop'
import { marketText } from './marketTranslation'

export interface EquipmentHint {
  rarity: string
  text: string | null
  snapshot?: Pick<EquipmentItem, 'itemLevel' | 'quality' | 'modifiers'>
  affixTiers?: string[]
  sources: string[]
  tags: string[]
  note: string
}

export interface EquipmentHintAnchor {
  readonly id: string
}

export function EquipmentTooltip(props: {
  t: Translate; id: string; name: string; baseType: string; locked?: boolean; activeAnchor: EquipmentHintAnchor | null
  onOpenChange: (anchor: EquipmentHintAnchor, open: boolean) => void; read: (id: string) => Promise<EquipmentHint>
}) {
  const { t } = props
  // A virtualized row can rebuild a card with the same item ID and a different tooltip anchor.
  const anchor: EquipmentHintAnchor = { id: props.id }
  const isOpen = () => props.activeAnchor === anchor && !props.locked
  const details = signal<EquipmentHint | null>(null)
  const failed = signal(false)
  let request = 0
  cleanup(() => {
    request += 1
    props.onOpenChange(anchor, false)
  })

  async function changeOpen(open: boolean) {
    const pending = ++request
    details.set(null)
    failed.set(false)
    if (!open) return
    try {
      const hint = await props.read(anchor.id)
      if (pending === request && isOpen()) details.set(hint)
    } catch { if (pending === request && isOpen()) failed.set(true) }
  }
  effect(() => { void changeOpen(isOpen()) })

  const label = () => t('equipment.equipmentHintLabel') + props.name
  const metadata = computed(() => {
    const hint = details()
    if (!hint) return ''
    return [
      ...hint.sources,
      ...(hint.tags.length ? [t('equipment.tagsLabel') + hint.tags.join(' · ')] : []),
      ...(hint.note ? [t('equipment.noteLabel') + hint.note] : []),
    ].join('\n')
  })

  return <Tooltip open={isOpen()} placement="bottom" disabled={props.locked} onOpenChange={({ open }) => props.onOpenChange(anchor, open)}>
    <View role="group" accessibilityLabel={label()} style={{ width: 420, padding: 10, gap: 5,
      borderWidth: 1, borderColor: '#806841', borderRadius: 6, backgroundColor: '#10120f' }}>
      <Text style={{ color: '#f2dcad', fontSize: 15, fontWeight: '600', numberOfLines: 2 }}>{props.name}</Text>
      <Text style={{ color: '#b7ac98', fontSize: 12, numberOfLines: 1 }}>
        {props.baseType}{details()?.rarity ? ' · ' + marketText(t, details()!.rarity) : ''}
      </Text>
      <If when={details()?.text}>
        <Text style={{ color: '#d3ccb9', fontSize: 12, numberOfLines: 22 }}>{details()?.text ?? ''}</Text>
      </If>
      <If when={details()?.affixTiers?.length}>
        <Text style={{ color: '#b7b7ff', fontSize: 12, numberOfLines: 8 }}>
          {t('equipment.affixTiers') + '\n' + (details()?.affixTiers ?? []).join('\n')}
        </Text>
      </If>
      <If when={metadata()}><Text style={{ color: '#b7ac98', fontSize: 12, numberOfLines: 8 }}>{metadata()}</Text></If>
      <If when={!details()}>
        <Text style={{ color: '#b7ac98', fontSize: 12 }}>{failed()
          ? t('equipment.couldNotReadEquipmentDetails')
          : t('equipment.loadingEquipmentDetailsProgress')}</Text>
      </If>
    </View>
  </Tooltip>
}
