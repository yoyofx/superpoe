import { cleanup, effect, host, signal } from 'nsh'
import type { Translate } from '@/i18n/desktop'
import type { Language } from '@/i18n/translationLoader'

export function bindToolbarLabels(t: Translate, onError: (reason: unknown) => void) {
  // Only the native overlay worker requests labels, in response to overlays.read.
  const requested = signal(false)
  let sent: Language | undefined
  cleanup(host.on('overlayLabelsRequested', () => requested.set(true)))
  effect(() => {
    if (!requested()) return
    const language = t.language()
    if (sent === language) return
    sent = language
    void host.call('overlays.toolbarLabels', {
      title: t('toolbar.title'), radarTitle: t('toolbar.radarTitle'),
      menuTitle: t('toolbar.menuTitle'), backdropTitle: t('toolbar.backdropTitle'),
      quickMenu: t('toolbar.quickMenu'), menuHint: t('toolbar.menuHint'),
      features: [t('toolbar.radar'), t('toolbar.timer'), t('toolbar.market'),
        t('toolbar.reference'), t('toolbar.macros'), t('toolbar.calculator')],
      off: t('toolbar.off'), on: t('toolbar.on'), open: t('toolbar.open'),
      connected: t('toolbar.connected'), connecting: t('toolbar.connecting'),
      connectionFailed: t('toolbar.connectionFailed'),
      visible: t('toolbar.visible'), hidden: t('toolbar.hidden'),
      openSettings: t('toolbar.openSettings'), toggleRadar: t('toolbar.toggleRadar'),
      toggleTimer: t('toolbar.toggleTimer'), openMarket: t('toolbar.openMarket'),
      openReference: t('toolbar.openReference'), toggleMacros: t('toolbar.toggleMacros'),
      toggleCalculator: t('toolbar.toggleCalculator'), openOverlays: t('toolbar.openOverlays'),
      logoHint: t('toolbar.logoHint'),
    }).catch(onError)
  })
}
