import { computed, Scroll, Text, View, type ViewRef } from 'nsh'
import { currentWindow } from 'nsh/desktop'
import { rulesHelpContent } from '@/components/market/currency/filter/shared/rulesHelp'
import { Action, Caption } from './controls'
import type { Translate } from '@/i18n/desktop'
import { InterfaceDialog as Dialog } from './interfaceScale'

export function LiveFilterRulesHelp(props: { t: Translate; open: boolean; onOpenChange: (open: boolean) => void; onDismiss: () => void }) {
  const { t } = props
  const help = computed(() => rulesHelpContent(t.language()))
  const window = currentWindow()
  let closeButton: ViewRef | undefined
  return <Dialog open={props.open} role="dialog" accessibilityLabel={help().title} animation="none" closeOnEscape closeOnBackdropPress
    onOpen={() => { if (window.state()?.focused) closeButton?.focus() }}
    onClose={() => { if (window.state()?.focused) props.onDismiss() }}
    onOpenChange={({ open }) => props.onOpenChange(open)} backdropStyle={{ backgroundColor: '#030504b8' }}
    style={{ padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: 620, height: '86%', maxHeight: 420, padding: 16, gap: 12,
      borderRadius: 6, borderWidth: 1, borderColor: '#5c5138', backgroundColor: '#151713' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text style={{ flex: 1, color: '#e0cf9f', fontSize: 17 }}>{help().title}</Text>
        <Action label={t('common.close')}
          accessibilityLabel={t('liveFilter.closeRulesHelp')}
          buttonRef={button => { closeButton = button }} onPress={() => props.onOpenChange(false)} />
      </View>
      <Scroll style={{ flex: 1 }}>
        <View style={{ gap: 10 }}>
          <Caption value={help().heading} color="#a9d4ff" />
          <Caption value={help().intro} />
          {help().steps.map((step, index) => <Caption value={`${index + 1}. ${step}`} />)}
          <Caption value={help().footer} />
          <Caption value={t('liveFilter.inNshSavingUpdatesThePlanInstallTheSaved')} />
        </View>
      </Scroll>
    </View>
  </Dialog>
}
