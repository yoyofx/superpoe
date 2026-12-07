import { cleanup, computed, effect, signal, Text, View } from 'nsh'
import { Tooltip } from 'nsh/base'
import type { EquipmentItem } from '@/types/equipment'
import type { Translate } from './editors'

export interface EquipmentHint {
  rarity: string
  text: string | null
  snapshot?: Pick<EquipmentItem, 'itemLevel' | 'quality' | 'modifiers'>
  sources: string[]
  tags: string[]
  note: string
}

export function EquipmentTooltip(props: {
  t: Translate; id: string; name: string; baseType: string; locked?: boolean; open: boolean
  onOpenChange: (open: boolean) => void; read: (id: string) => Promise<EquipmentHint>
}) {
  const { t } = props
  const details = signal<EquipmentHint | null>(null)
  const failed = signal(false)
  let request = 0
  cleanup(() => { request += 1 })

  async function changeOpen(open: boolean) {
    const pending = ++request
    details.set(null)
    failed.set(false)
    if (!open || props.locked) return
    const id = props.id
    try {
      const hint = await props.read(id)
      if (pending === request && id === props.id) details.set(hint)
    } catch { if (pending === request && id === props.id) failed.set(true) }
  }
  effect(() => { void changeOpen(props.open && !props.locked) })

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

  return <Tooltip open={props.open} placement="bottom" disabled={props.locked} onOpenChange={({ open }) => props.onOpenChange(open)}>
    <View role="group" accessibilityLabel={label()} style={{ width: 420, padding: 10, gap: 5,
      borderWidth: 1, borderColor: '#61738b', borderRadius: 6, backgroundColor: '#172130' }}>
      <Text style={{ color: '#f2dcad', fontSize: 15, fontWeight: '600', numberOfLines: 2 }}>{props.name}</Text>
      <Text style={{ color: '#b9c9da', fontSize: 12, numberOfLines: 1 }}>
        {props.baseType}{details()?.rarity ? ' · ' + details()!.rarity : ''}
      </Text>
      <If when={details()?.text}>
        <Text style={{ color: '#e9edf3', fontSize: 12, numberOfLines: 22 }}>{details()?.text ?? ''}</Text>
      </If>
      <If when={metadata()}><Text style={{ color: '#b9c9da', fontSize: 12, numberOfLines: 8 }}>{metadata()}</Text></If>
      <If when={!details()}>
        <Text style={{ color: '#b9c9da', fontSize: 12 }}>{failed()
          ? t('Could not read equipment details.', '无法读取装备详情。', '無法讀取裝備詳情。', '장비 상세 정보를 읽을 수 없습니다.')
          : t('Loading equipment details…', '正在读取装备详情…', '正在讀取裝備詳情…', '장비 상세 정보를 읽는 중…')}</Text>
      </If>
    </View>
  </Tooltip>
}
