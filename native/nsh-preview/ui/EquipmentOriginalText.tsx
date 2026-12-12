import { cleanup, effect, Scroll, signal, View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

export function EquipmentOriginalTextAction(props: { t: Translate; locked: boolean; onOpen: () => void }) {
  return <Action label={props.t('View original text', '查看原始文本', '查看原始文字', '원문 보기')}
    disabled={props.locked} onPress={props.onOpen} />
}

export function EquipmentOriginalText(props: {
  t: Translate; id: string; name: string; read: (id: string) => Promise<string | null>; onClose: () => void
}) {
  const { t } = props
  const text = signal<string | null | undefined>(undefined)
  const failed = signal(false)
  let request = 0
  cleanup(() => { request += 1 })

  async function load(id: string) {
    const pending = ++request
    text.set(undefined)
    failed.set(false)
    try {
      const raw = await props.read(id)
      if (pending === request && id === props.id) text.set(raw)
    } catch {
      if (pending === request && id === props.id) failed.set(true)
    }
  }
  effect(() => { void load(props.id) })

  return <View role="group" accessibilityLabel={t('Original equipment text', '装备原始文本', '裝備原始文字', '장비 원문')}
    style={{ flex: 1, minHeight: 0, padding: 8, gap: 4, backgroundColor: '#172333', borderRadius: 5 }}>
    <View style={row}>
      <Caption value={t('Original text: ', '原始文本：', '原始文字：', '원문: ') + props.name} />
      <Action label={t('Close original text', '关闭原始文本', '關閉原始文字', '원문 닫기')} onPress={props.onClose} />
    </View>
    <Scroll style={{ flex: 1, minHeight: 0 }}>
      <Caption value={failed()
        ? t('Could not read the original equipment text.', '无法读取装备原始文本。', '無法讀取裝備原始文字。', '장비 원문을 읽을 수 없습니다.')
        : text() === undefined
          ? t('Loading original text…', '正在读取原始文本…', '正在讀取原始文字…', '원문을 읽는 중…')
          : text() ?? t('No original PoB text is saved for this item.', '此装备未保存 PoB 原始文本。', '此裝備未儲存 PoB 原始文字。', '이 장비의 PoB 원문이 저장되지 않았습니다.')} />
    </Scroll>
  </View>
}
