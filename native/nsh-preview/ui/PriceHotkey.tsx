import { cleanup, host, signal, View, type ViewRef } from 'nsh'
import { DEFAULT_PRICE_CHECK_HOTKEY } from '@/types/market'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'

declare const __SUPERPOE_NSH_WINDOWS__: boolean

const PUNCTUATION: Record<string, string> = {
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
}
const NAMED_KEYS = new Set(['Space', 'Up', 'Down', 'Left', 'Right', 'Enter', 'Escape', 'Tab',
  'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown'])

type Status = 'available' | 'disabled' | 'hotkey-in-use' | 'hotkey-unavailable' | 'hotkey-permission'

interface HotkeySnapshot {
  accelerator: string
  status: Status
  // Only the Windows worker supports changing activation during a session.
  enabled?: boolean
  temporary?: boolean
}

export function createPriceHotkey(onUnavailable: (status: Status) => void, onDisabled: () => void) {
  const accelerator = signal(DEFAULT_PRICE_CHECK_HOTKEY)
  const draft = signal(DEFAULT_PRICE_CHECK_HOTKEY)
  const status = signal<Status>('disabled')
  const enabled = signal<boolean | undefined>(undefined)
  const temporary = signal(false)
  const busy = signal(true)
  const error = signal('')
  const editable = () => enabled() !== undefined || status() === 'available' || status() === 'hotkey-in-use'
  let disposed = false
  cleanup(() => { disposed = true })

  function load(saved: HotkeySnapshot) {
    accelerator.set(saved.accelerator)
    draft.set(saved.accelerator)
    status.set(saved.status)
    enabled.set(saved.enabled)
    temporary.set(!!saved.temporary)
  }
  if (__SUPERPOE_NSH_WINDOWS__) {
    cleanup(host.on('priceGameHotkeyStatus', value => {
      const update = value as HotkeySnapshot
      if (!enabled() || update.accelerator !== accelerator()) return
      status.set(update.status)
      if (update.status === 'hotkey-unavailable') onUnavailable(update.status)
    }))
  }
  void host.call<HotkeySnapshot>('price.readGameHotkey').then(saved => {
    if (disposed) return
    load(saved)
    if (saved.status === 'hotkey-permission' || saved.status === 'hotkey-unavailable') onUnavailable(saved.status)
  }).catch(() => {
    if (!disposed) status.set('hotkey-unavailable')
  }).finally(() => { if (!disposed) busy.set(false) })

  async function save(turnOn = true) {
    if (!editable() || busy()) return
    busy.set(true)
    error.set('')
    try {
      if (__SUPERPOE_NSH_WINDOWS__) {
        const saved = await host.call<HotkeySnapshot>('price.saveGameHotkey', { enabled: turnOn, accelerator: draft() })
        if (disposed) return
        load(saved)
        if (!saved.enabled) onDisabled()
      } else {
        const saved = await host.call<string>('price.saveGameHotkey', draft())
        if (!disposed) load({ accelerator: saved, status: 'available' })
      }
    } catch (reason) {
      if (disposed) return
      if (enabled() !== false) draft.set(accelerator())
      error.set(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (!disposed) busy.set(false)
    }
  }

  return { accelerator, draft, status, busy, enabled, temporary, editable, error, save }
}

export function PriceHotkeySettingsRow(props: { hotkey: ReturnType<typeof createPriceHotkey>; t: Translate; locked: boolean }) {
  const { t, hotkey } = props
  let recorder: ViewRef | undefined
  const problem = () => {
    switch (hotkey.error() || hotkey.status()) {
      case 'disabled': return hotkey.busy() || __SUPERPOE_NSH_WINDOWS__ ? '' : t('price.startWithPriceHotkeyToUseTheGameHotkey')
      case 'hotkey-in-use': return hotkey.enabled() === false
        ? t('price.hotkeyInUseChooseAnotherKeyOrTurnItOffInThe')
        : hotkey.error()
        ? t('price.thatGameHotkeyIsAlreadyInUseThePrevious')
        : t('price.theSavedGameHotkeyIsAlreadyInUse')
      case 'hotkey-invalid': return t('price.chooseASupportedKeyOtherThanTheGameCopyShortcut')
      case 'hotkey-permission': return t('price.inputMonitoringAndAccessibilityPermissions')
      case 'hotkey-unavailable': return t('price.theGamePriceCheckHotkeyIsUnavailable')
      case 'available': return ''
      default: return t('price.couldNotSaveTheGameHotkeyThePreviousHotkeyWasKept')
    }
  }
  const locked = () => props.locked || hotkey.busy() || !hotkey.editable()
  return <View style={{ ...row, padding: 8, backgroundColor: '#11130f' }}>
    <Caption value={t('price.gamePriceCheckHotkeyLabel') + hotkey.accelerator()} />
    <If when={hotkey.editable()}>
      <View role="button" ref={(view: ViewRef) => { recorder = view }}
        accessibilityLabel={t('price.priceCheckHotkeyKeysLabel') + hotkey.draft()}
        focusable={!locked()} accessibilityState={{ disabled: locked() }}
        onPress={() => recorder?.focus()} captureKeys={['enter', 'space']}
        style={{ padding: 7, borderWidth: 1, borderColor: '#514a39', borderRadius: 4, backgroundColor: '#0b0d0c' }}
        focusVisibleStyle={{ outlineWidth: 2, outlineColor: '#d7b46b' }}
        onKeyDown={({ key: logicalKey, code, repeat, modifiers }) => {
          if (locked() || repeat || modifiers.altGraph) return
          if (code === 'Tab' && !(modifiers.control || modifiers.alt || modifiers.platform)) return
          const name = __SUPERPOE_NSH_WINDOWS__ && code.startsWith('Key') && /^[a-z]$/i.test(logicalKey)
            ? logicalKey.toUpperCase() : code.replace(/^(?:Key|Digit|Arrow)/, '')
          const key = PUNCTUATION[code] ?? name
          if (!PUNCTUATION[code] && !NAMED_KEYS.has(key) && !/^(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4]))$/.test(key)) return
          hotkey.error.set('')
          hotkey.draft.set([
            modifiers.control ? 'Ctrl' : '', modifiers.alt ? 'Alt' : '', modifiers.shift ? 'Shift' : '',
            modifiers.platform ? (__SUPERPOE_NSH_WINDOWS__ ? 'Win' : 'Cmd') : '', key,
          ].filter(Boolean).join('+'))
        }}>
        <Caption value={t('price.pressKeysLabel') + hotkey.draft()} />
      </View>
      <If when={hotkey.enabled() !== undefined}>
        <Action label={hotkey.enabled()
          ? t('price.disableGameHotkey')
          : t('price.enableGameHotkey')}
          selected={!!hotkey.enabled()} disabled={locked()} onPress={() => void hotkey.save(!hotkey.enabled())} />
      </If>
      <If when={hotkey.enabled() !== false}>
        <Action label={t('price.applyPriceCheckHotkey')}
          disabled={locked() || (hotkey.draft() === hotkey.accelerator() && hotkey.status() === 'available')}
          onPress={() => void hotkey.save()} />
      </If>
      <If when={hotkey.temporary()}>
        <Caption value={t('price.enabledForThisLaunchOnly')} />
      </If>
    </If>
    <If when={problem()}><Caption value={problem()} /></If>
  </View>
}
