import { cleanup, host, signal, View } from 'nsh'
import { GlobalShortcut } from 'nsh/desktop'
import { DEFAULT_AGENT_SHORTCUT, normalizeAgentShortcut, recordAgentShortcut } from '@/agent/core/shortcut'
import type { AgentShortcutSettings } from '@/types/agent'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'

declare const __SUPERPOE_NSH_WINDOWS__: boolean

export function createAgentShortcut(open: () => void) {
  const settings = signal<AgentShortcutSettings>({ enabled: false, accelerator: DEFAULT_AGENT_SHORTCUT })
  const draft = signal(DEFAULT_AGENT_SHORTCUT)
  const busy = signal(true)
  const error = signal<'conflict' | 'storage' | 'invalid' | null>(null)
  const registered = signal<string | undefined>(undefined)
  let disposed = false
  cleanup(() => {
    disposed = true
    const active = registered()
    if (active) GlobalShortcut.unregister(active)
  })

  async function register(accelerator: string) {
    const ok = await GlobalShortcut.register(accelerator, () => {
      if (!disposed && registered() === accelerator) open()
    })
    if (!ok || disposed) GlobalShortcut.unregister(accelerator)
    return ok && !disposed
  }

  void (async () => {
    try {
      const saved = await host.call('agent.shortcut.read', {}) as AgentShortcutSettings
      if (disposed) return
      const accelerator = normalizeAgentShortcut(saved.accelerator)
      if (!accelerator) { error.set('invalid'); return }
      settings.set({ enabled: saved.enabled, accelerator })
      draft.set(accelerator)
      if (saved.enabled) {
        if (await register(accelerator)) registered.set(accelerator)
        else error.set('conflict')
      }
    } catch { error.set('storage') }
    finally { busy.set(false) }
  })()

  async function save(enabled: boolean) {
    if (busy()) return
    const accelerator = enabled ? normalizeAgentShortcut(draft().trim()) : settings().accelerator
    if (!accelerator) { error.set('invalid'); return }
    busy.set(true)
    const active = registered()
    const replacement = enabled && accelerator !== active
    let acquired = false
    try {
      if (replacement) {
        acquired = await register(accelerator)
        if (!acquired) { error.set('conflict'); return }
      }
      const saved = await host.call('agent.shortcut.save', { enabled, accelerator }) as AgentShortcutSettings
      if (disposed) {
        if (acquired) GlobalShortcut.unregister(accelerator)
        return
      }
      if (active && (!enabled || active !== accelerator)) GlobalShortcut.unregister(active)
      registered.set(enabled ? accelerator : undefined)
      settings.set(saved)
      draft.set(saved.accelerator)
      error.set(null)
    } catch {
      if (acquired) GlobalShortcut.unregister(accelerator)
      error.set('storage')
    } finally { busy.set(false) }
  }

  return { settings, draft, busy, error, save, registered }
}

export function AgentShortcutSettingsRow(props: { shortcut: ReturnType<typeof createAgentShortcut>; t: Translate }) {
  const { t, shortcut: { settings, draft, busy, error, save, registered } } = props
  const platform = __SUPERPOE_NSH_WINDOWS__ ? 'Windows' : 'macOS'
  const problem = () => {
    switch (error()) {
      case 'conflict': return t('agent.shortcutRegistrationFailed', { platform })
      case 'invalid': return t('agent.enterAValidShortcutSuchAsCtrlPlusShiftPlusF8')
      case 'storage': return t('agent.couldNotReadOrSaveTheShortcutSettings')
      default: return ''
    }
  }
  return <View style={{ ...row, padding: 8, backgroundColor: '#11130f' }}>
    <Caption value={t('agent.quickQuestionShortcutLabel') + (registered() ?? (
      settings().enabled ? settings().accelerator + ' · ' + t('agent.checkRegistration') : t('agent.off')))} />
    <Field label={t('agent.shortcutKeys')} value={draft()} onChange={draft.set} disabled={busy()}
      onKeyDown={({ code, repeat, modifiers }) => {
        if (repeat || modifiers.altGraph) return
        const key = recordAgentShortcut({ code, ctrlKey: modifiers.control, altKey: modifiers.alt, shiftKey: modifiers.shift, metaKey: modifiers.platform })
        if (key) draft.set(key)
      }} />
    <Action label={settings().enabled ? t('agent.applyShortcut') : t('agent.enableQuickQuestion')}
      disabled={busy()} onPress={() => void save(true)} />
    <If when={settings().enabled}>
      <Action label={t('agent.disableQuickQuestion')} disabled={busy()} onPress={() => void save(false)} />
    </If>
    <If when={problem()}><Caption value={problem()} /></If>
  </View>
}
