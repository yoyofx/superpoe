import { cleanup, host, signal, View } from 'nsh'
import { GlobalShortcut } from 'nsh/desktop'
import { DEFAULT_AGENT_SHORTCUT, normalizeAgentShortcut, recordAgentShortcut } from '@/agent/core/shortcut'
import type { AgentShortcutSettings } from '@/types/agent'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'

export function createAgentShortcut(open: () => void) {
  const settings = signal<AgentShortcutSettings>({ enabled: false, accelerator: DEFAULT_AGENT_SHORTCUT })
  const draft = signal(DEFAULT_AGENT_SHORTCUT)
  const busy = signal(true)
  const error = signal<'conflict' | 'storage' | 'invalid' | null>(null)
  let registered: string | undefined
  let disposed = false
  cleanup(() => {
    disposed = true
    if (registered) GlobalShortcut.unregister(registered)
  })

  async function register(accelerator: string) {
    const ok = await GlobalShortcut.register(accelerator, () => {
      if (!disposed && registered === accelerator) open()
    })
    if (!ok || disposed) GlobalShortcut.unregister(accelerator)
    return ok && !disposed
  }

  void (async () => {
    try {
      const saved = await host.call('agent.shortcut.read', {}) as AgentShortcutSettings
      if (disposed) return
      if (!normalizeAgentShortcut(saved.accelerator)) { error.set('invalid'); return }
      settings.set(saved)
      draft.set(saved.accelerator)
      if (saved.enabled) {
        if (await register(saved.accelerator)) registered = saved.accelerator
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
    const replacement = enabled && accelerator !== registered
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
      if (registered && (!enabled || registered !== accelerator)) GlobalShortcut.unregister(registered)
      registered = enabled ? accelerator : undefined
      settings.set(saved)
      draft.set(saved.accelerator)
      error.set(null)
    } catch {
      if (acquired) GlobalShortcut.unregister(accelerator)
      error.set('storage')
    } finally { busy.set(false) }
  }

  return { settings, draft, busy, error, save }
}

export function AgentShortcutSettingsRow(props: { shortcut: ReturnType<typeof createAgentShortcut>; t: Translate }) {
  const { t, shortcut: { settings, draft, busy, error, save } } = props
  const problem = () => {
    switch (error()) {
      case 'conflict': return t('Windows could not register that shortcut. Try a different key combination.', 'Windows 无法注册此快捷键，请换一个组合。', 'Windows 無法註冊此快捷鍵，請改用其他組合。', 'Windows에서 단축키를 등록하지 못했습니다. 다른 키 조합을 사용하세요.')
      case 'invalid': return t('Enter a valid shortcut, such as Ctrl+Shift+F8.', '请输入有效的组合键，例如 Ctrl+Shift+F8。', '請輸入有效的組合鍵，例如 Ctrl+Shift+F8。', 'Ctrl+Shift+F8 같은 올바른 조합을 입력하세요.')
      case 'storage': return t('Could not read or save the shortcut settings.', '无法读取或保存快捷键设置。', '無法讀取或儲存快捷鍵設定。', '단축키 설정을 읽거나 저장할 수 없습니다.')
      default: return ''
    }
  }
  return <View style={{ ...row, padding: 8, backgroundColor: '#192536' }}>
    <Caption value={t('Quick question shortcut: ', '快捷提问：', '快捷提問：', '빠른 질문 단축키: ') + (settings().enabled && error() !== 'conflict' ? settings().accelerator :
      settings().enabled ? settings().accelerator + ' · ' + t('Check registration', '请检查注册状态', '請檢查註冊狀態', '등록 상태 확인') : t('Off', '关闭', '關閉', '꺼짐'))} />
    <Field label={t('Shortcut keys', '快捷键组合', '快捷鍵組合', '단축키 조합')} value={draft()} onChange={draft.set} disabled={busy()}
      onKeyDown={({ code, repeat, modifiers }) => {
        if (repeat || modifiers.altGraph) return
        const key = recordAgentShortcut({ code, ctrlKey: modifiers.control, altKey: modifiers.alt, shiftKey: modifiers.shift, metaKey: modifiers.platform })
        if (key) draft.set(key)
      }} />
    <Action label={settings().enabled ? t('Apply shortcut', '应用快捷键', '套用快捷鍵', '단축키 적용') : t('Enable quick question', '启用快捷提问', '啟用快捷提問', '빠른 질문 켜기')}
      disabled={busy()} onPress={() => void save(true)} />
    <If when={settings().enabled}>
      <Action label={t('Disable quick question', '关闭快捷提问', '關閉快捷提問', '빠른 질문 끄기')} disabled={busy()} onPress={() => void save(false)} />
    </If>
    <If when={problem()}><Caption value={problem()} /></If>
  </View>
}
