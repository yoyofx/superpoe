import { cleanup, effect, Scroll, signal, View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'

export function EquipmentOriginalTextAction(props: { t: Translate; locked: boolean; onOpen: () => void }) {
  return <Action label={props.t('equipment.viewOriginalText')}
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

  return <View role="group" accessibilityLabel={t('equipment.originalEquipmentText')}
    style={{ flex: 1, minHeight: 0, padding: 8, gap: 4, backgroundColor: '#151713', borderRadius: 5 }}>
    <View style={row}>
      <Caption value={t('equipment.originalTextLabel') + props.name} />
      <Action label={t('equipment.closeOriginalText')} onPress={props.onClose} />
    </View>
    <Scroll style={{ flex: 1, minHeight: 0 }}>
      <Caption value={failed()
        ? t('equipment.couldNotReadTheOriginalEquipmentText')
        : text() === undefined
          ? t('equipment.loadingOriginalTextProgress')
          : text() ?? t('equipment.noOriginalPoBTextIsSavedForThisItem')} />
    </Scroll>
  </View>
}
