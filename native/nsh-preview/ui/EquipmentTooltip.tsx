import { cleanup, computed, effect, signal, Text, View } from 'nsh'
import { Tooltip } from 'nsh/base'
import type { EquipmentItem } from '@/types/equipment'
import type { Translate } from './editors'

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

  const label = () => t('Equipment hint: ', '装备提示：', '裝備提示：', '장비 설명: ') + props.name
  const metadata = computed(() => {
    const hint = details()
    if (!hint) return ''
    return [
      ...hint.sources,
      ...(hint.tags.length ? [t('Tags: ', '标签：', '標籤：', '태그: ') + hint.tags.join(' · ')] : []),
      ...(hint.note ? [t('Note: ', '备注：', '備註：', '메모: ') + hint.note] : []),
    ].join('\n')
  })

  return <Tooltip open={isOpen()} placement="bottom" disabled={props.locked} onOpenChange={({ open }) => props.onOpenChange(anchor, open)}>
    <View role="group" accessibilityLabel={label()} style={{ width: 420, padding: 10, gap: 5,
      borderWidth: 1, borderColor: '#806841', borderRadius: 6, backgroundColor: '#10120f' }}>
      <Text style={{ color: '#f2dcad', fontSize: 15, fontWeight: '600', numberOfLines: 2 }}>{props.name}</Text>
      <Text style={{ color: '#b7ac98', fontSize: 12, numberOfLines: 1 }}>
        {props.baseType}{details()?.rarity ? ' · ' + details()!.rarity : ''}
      </Text>
      <If when={details()?.text}>
        <Text style={{ color: '#d3ccb9', fontSize: 12, numberOfLines: 22 }}>{details()?.text ?? ''}</Text>
      </If>
      <If when={details()?.affixTiers?.length}>
        <Text style={{ color: '#b7b7ff', fontSize: 12, numberOfLines: 8 }}>
          {t('Affix tiers', '词缀等级', '詞綴等級', '접사 등급') + '\n' + (details()?.affixTiers ?? []).join('\n')}
        </Text>
      </If>
      <If when={metadata()}><Text style={{ color: '#b7ac98', fontSize: 12, numberOfLines: 8 }}>{metadata()}</Text></If>
      <If when={!details()}>
        <Text style={{ color: '#b7ac98', fontSize: 12 }}>{failed()
          ? t('Could not read equipment details.', '无法读取装备详情。', '無法讀取裝備詳情。', '장비 상세 정보를 읽을 수 없습니다.')
          : t('Loading equipment details…', '正在读取装备详情…', '正在讀取裝備詳情…', '장비 상세 정보를 읽는 중…')}</Text>
      </If>
    </View>
  </Tooltip>
}
