import { cleanup, host, signal, View, type ViewRef } from 'nsh'
import { DEFAULT_PRICE_CHECK_HOTKEY } from '@/types/market'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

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
      case 'disabled': return hotkey.busy() || __SUPERPOE_NSH_WINDOWS__ ? '' : t('Start with --price-hotkey to use the game hotkey.', '以 --price-hotkey 启动后可使用游戏热键。', '以 --price-hotkey 啟動後可使用遊戲快捷鍵。', '--price-hotkey로 시작하면 게임 단축키를 사용할 수 있습니다.')
      case 'hotkey-in-use': return hotkey.enabled() === false
        ? t('Hotkey in use. Choose another key or turn it off in the other app.', '热键已被占用，请改键或在其他客户端关闭该热键。', '快捷鍵已被佔用，請改鍵或在其他用戶端關閉該快捷鍵。', '사용 중인 단축키입니다. 다른 키를 선택하거나 다른 앱에서 해제하세요.')
        : hotkey.error()
        ? t('That game hotkey is already in use. The previous hotkey was kept.', '该游戏热键已被占用，已保留原热键。', '該遊戲快捷鍵已被占用，已保留原快捷鍵。', '이미 사용 중인 게임 단축키입니다. 기존 단축키를 유지했습니다.')
        : t('The saved game hotkey is already in use.', '已保存的游戏热键被占用。', '已儲存的遊戲快捷鍵被占用。', '저장된 게임 단축키가 이미 사용 중입니다.')
      case 'hotkey-invalid': return t('Choose a supported key other than the game’s copy shortcut.', '请选择受支持的按键，不能使用游戏的复制组合键。', '請選擇支援的按鍵，不能使用遊戲的複製組合鍵。', '게임의 복사 단축키를 제외한 지원 키를 선택하세요.')
      case 'hotkey-permission': return t('Input Monitoring and Accessibility permissions are required.', '需要输入监控和辅助功能权限。', '需要輸入監控和輔助使用權限。', '입력 모니터링 및 손쉬운 사용 권한이 필요합니다.')
      case 'hotkey-unavailable': return t('The game price-check hotkey is unavailable.', '游戏内查价热键不可用。', '遊戲內查價快捷鍵無法使用。', '게임에서 가격 확인 단축키를 사용할 수 없습니다.')
      case 'available': return ''
      default: return t('Could not save the game hotkey. The previous hotkey was kept.', '无法保存游戏热键，已保留原热键。', '無法儲存遊戲快捷鍵，已保留原快捷鍵。', '게임 단축키를 저장하지 못했습니다. 기존 단축키를 유지했습니다.')
    }
  }
  const locked = () => props.locked || hotkey.busy() || !hotkey.editable()
  return <View style={{ ...row, padding: 8, backgroundColor: '#11130f' }}>
    <Caption value={t('Game price-check hotkey: ', '游戏查价热键：', '遊戲查價快捷鍵：', '게임 가격 확인 단축키: ') + hotkey.accelerator()} />
    <If when={hotkey.editable()}>
      <View role="button" ref={(view: ViewRef) => { recorder = view }}
        accessibilityLabel={t('Price-check hotkey keys: ', '查价热键组合：', '查價快捷鍵組合：', '가격 확인 키 조합: ') + hotkey.draft()}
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
        <Caption value={t('Press keys: ', '按下组合键：', '按下組合鍵：', '키 입력: ') + hotkey.draft()} />
      </View>
      <If when={hotkey.enabled() !== undefined}>
        <Action label={hotkey.enabled()
          ? t('Disable game hotkey', '关闭游戏热键', '關閉遊戲快捷鍵', '게임 단축키 끄기')
          : t('Enable game hotkey', '启用游戏热键', '啟用遊戲快捷鍵', '게임 단축키 켜기')}
          selected={!!hotkey.enabled()} disabled={locked()} onPress={() => void hotkey.save(!hotkey.enabled())} />
      </If>
      <If when={hotkey.enabled() !== false}>
        <Action label={t('Apply price-check hotkey', '应用查价热键', '套用查價快捷鍵', '가격 확인 단축키 적용')}
          disabled={locked() || (hotkey.draft() === hotkey.accelerator() && hotkey.status() === 'available')}
          onPress={() => void hotkey.save()} />
      </If>
      <If when={hotkey.temporary()}>
        <Caption value={t('Enabled for this launch only.', '仅本次启动启用。', '僅本次啟動啟用。', '이번 실행에만 활성화됩니다.')} />
      </If>
    </If>
    <If when={problem()}><Caption value={problem()} /></If>
  </View>
}
