import { cleanup, host, Scroll, signal, Text, View } from 'nsh'
import { Button, Input, Menu, MenuItem } from 'nsh/base'
import type { AutoPotionBinding, AutoPotionResourceConfig, AutoPotionResourceKey, AutoPotionState } from '@/types/autoPotion'
import type { MacroInputMode } from '@/types/macro'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import { InterfaceDialog as Dialog } from './interfaceScale'
import { Command, Icon, focusRing } from './WorkbenchShell'

type Capture = { resource: AutoPotionResourceKey; mode: MacroInputMode; id: number }
type Drafts = Record<AutoPotionResourceKey, string>
type Dirty = Record<AutoPotionResourceKey, boolean>
const field = { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, height: 32, borderWidth: 1, borderRadius: 9, borderColor: '#303030', backgroundColor: '#060606' } as const
const fieldLabel = { color: '#999999', fontSize: 10 } as const
const deviceModes: MacroInputMode[] = ['keyboard', 'controller']

function controllerBinding(resource: AutoPotionResourceKey): AutoPotionBinding {
  return resource === 'life'
    ? { device: 'controller', code: 'dpad:left', label: '十字键左' }
    : { device: 'controller', code: 'dpad:right', label: '十字键右' }
}

function thresholdValue(text: string): number | null {
  if (!/^\d+$/.test(text)) return null
  const value = Number(text)
  return Number.isInteger(value) && value >= 1 && value <= 100 ? value : null
}

export function AutoPotionPanel(props: { t: Translate; locked: boolean; gamepadConnected: boolean }) {
  const { t } = props
  const state = signal<AutoPotionState | null>(null)
  const drafts = signal<Drafts>({ life: '60', mana: '35' })
  const dirty = signal<Dirty>({ life: false, mana: false })
  const dialogOpen = signal(false)
  const confirmClose = signal(false)
  const capture = signal<Capture | null>(null)
  const captureStarting = signal(false)
  const captureEnding = signal(false)
  const busy = signal(false)
  const notice = signal('')
  let disposed = false
  let stateRevision = 0
  let captureId = 0

  const active = () => state()?.config.enabled === true
  const blocked = () => props.locked || busy() || captureStarting() || captureEnding()
  const editingBlocked = () => blocked() || !!capture()
  const hasDrafts = () => dirty().life || dirty().mana
  const validDraft = (resource: AutoPotionResourceKey) => thresholdValue(drafts()[resource]) !== null
  const deviceName = (mode: MacroInputMode) => mode === 'keyboard'
    ? t('Keyboard', '键盘', '鍵盤', '키보드') : t('Controller', '手柄', '手柄', '컨트롤러')
  const statusLabel = () => !state() ? t('Loading settings', '正在加载设置', '正在載入設定', '설정 불러오는 중')
    : !active() ? t('Disabled', '已关闭', '已關閉', '꺼짐')
      : state()?.status === 'connected' ? t('Reading resources', '读取正常', '讀取正常', '정상적으로 읽는 중')
        : state()?.status === 'process-access' || state()?.status === 'game-version'
          ? t('Needs attention', '需要处理', '需要處理', '확인 필요')
          : t('Waiting for game', '等待游戏', '等待遊戲', '게임 대기 중')

  function applyState(next: AutoPotionState) {
    if (disposed) return
    state.set(next)
    const previous = drafts()
    const changed = dirty()
    drafts.set({
      life: changed.life ? previous.life : String(next.config.life.thresholdPercent),
      mana: changed.mana ? previous.mana : String(next.config.mana.thresholdPercent),
    })
  }

  async function command(action: 'getState' | 'setEnabled' | 'updateResource', value?: boolean | AutoPotionResourceConfig,
    resource?: AutoPotionResourceKey, fromCapture = false): Promise<AutoPotionState | null> {
    if (disposed || busy() || (props.locked && action !== 'getState' && !fromCapture)) return null
    busy.set(true)
    const revision = stateRevision
    try {
      const next = await host.call<AutoPotionState>('autoPotion.command', { action, value, resource })
      if (disposed) return null
      if (stateRevision === revision || !state() || action !== 'getState') applyState(next)
      return next
    } catch (error) {
      if (!disposed) notice.set(error instanceof Error ? error.message : String(error))
      return null
    } finally {
      if (!disposed) busy.set(false)
    }
  }

  cleanup(host.on('autoPotionState', value => {
    if (disposed) return
    stateRevision += 1
    applyState(value as AutoPotionState)
  }))
  cleanup(host.on('macroTrigger', value => {
    const request = capture()
    if (disposed || !request) return
    capture.set(null)
    const binding = value as AutoPotionBinding | null
    if (!binding || binding.device !== request.mode) {
      notice.set(t('No input detected', '没有检测到输入', '沒有偵測到輸入', '입력이 감지되지 않았습니다'))
      return
    }
    const current = state()?.config[request.resource]
    if (!current) return
    void command('updateResource', { ...current, binding }, request.resource, true).then(next => {
      if (next && !disposed) notice.set(t('Binding saved', '按键已保存', '按鍵已儲存', '입력 키를 저장했습니다'))
    })
  }))
  cleanup(() => {
    const listening = !!capture()
    disposed = true
    capture.set(null)
    if (listening) void host.call('macros.command', { action: 'cancelCapture' }).catch(() => {})
  })
  void command('getState')

  function changeDraft(resource: AutoPotionResourceKey, value: string) {
    if (editingBlocked()) return
    drafts.set({ ...drafts(), [resource]: value })
    dirty.set({ ...dirty(), [resource]: true })
  }

  async function saveThreshold(resource: AutoPotionResourceKey): Promise<boolean> {
    const current = state()?.config[resource]
    const value = thresholdValue(drafts()[resource])
    if (!current || value === null || editingBlocked() || !dirty()[resource]) return false
    notice.set('')
    const result = await command('updateResource', { ...current, thresholdPercent: value }, resource)
    if (!result || disposed) return false
    dirty.set({ ...dirty(), [resource]: false })
    drafts.set({ ...drafts(), [resource]: String(result.config[resource].thresholdPercent) })
    return true
  }

  async function setDevice(resource: AutoPotionResourceKey, mode: MacroInputMode) {
    const current = state()?.config[resource]
    if (!current || editingBlocked() || (current.binding?.device ?? 'keyboard') === mode) return
    notice.set('')
    await command('updateResource', { ...current, binding: mode === 'controller' ? controllerBinding(resource) : null }, resource)
  }

  async function toggle() {
    if (!state() || editingBlocked()) return
    notice.set('')
    await command('setEnabled', !active())
  }

  async function captureBinding(resource: AutoPotionResourceKey) {
    const current = state()?.config[resource]
    if (!current || editingBlocked() || !dialogOpen()) return
    const request: Capture = { resource, mode: current.binding?.device ?? 'keyboard', id: ++captureId }
    capture.set(request)
    captureStarting.set(true)
    notice.set(t('Press a key or controller button…', '请按下键盘按键或手柄按键……', '請按下鍵盤按鍵或手柄按鍵……', '키보드 또는 컨트롤러 버튼을 눌러 주세요…'))
    try {
      await host.call('macros.command', { action: 'captureTrigger', value: request.mode })
    } catch (error) {
      if (!disposed && capture()?.id === request.id) {
        capture.set(null)
        notice.set(error instanceof Error ? error.message : String(error))
      }
    } finally {
      if (!disposed) captureStarting.set(false)
    }
  }

  async function cancelCapture(): Promise<boolean> {
    const request = capture()
    if (!request) return true
    capture.set(null)
    captureEnding.set(true)
    try {
      await host.call('macros.command', { action: 'cancelCapture' })
      if (!disposed) notice.set('')
      return true
    } catch (error) {
      if (!disposed) {
        capture.set(request)
        notice.set(error instanceof Error ? error.message : String(error))
      }
      return false
    } finally {
      if (!disposed) captureEnding.set(false)
    }
  }

  async function requestClose() {
    if (props.locked || busy() || captureEnding()) return
    if (capture() && !await cancelCapture()) return
    if (disposed) return
    if (hasDrafts()) confirmClose.set(true)
    else { dialogOpen.set(false); if (state()) notice.set('') }
  }

  function discardDrafts() {
    const current = state()
    if (current) drafts.set({ life: String(current.config.life.thresholdPercent), mana: String(current.config.mana.thresholdPercent) })
    dirty.set({ life: false, mana: false })
    confirmClose.set(false)
    dialogOpen.set(false)
    notice.set('')
  }

  async function saveAndClose() {
    if (editingBlocked() || (dirty().life && !validDraft('life')) || (dirty().mana && !validDraft('mana'))) return
    if (dirty().life && !await saveThreshold('life')) return
    if (dirty().mana && !await saveThreshold('mana')) return
    confirmClose.set(false)
    dialogOpen.set(false)
    notice.set('')
  }

  function resourceCard(resource: AutoPotionResourceKey) {
    const life = resource === 'life'
    const label = life ? t('Life', '生命', '生命', '생명력') : t('Mana', '魔力', '魔力', '마나')
    const config = () => state()?.config[resource]
    const mode = () => config()?.binding?.device ?? 'keyboard'
    const reading = () => state()?.snapshot?.[resource]
    const bindingLabel = () => capture()?.resource === resource ? t('Listening…', '正在监听……', '正在監聽……', '입력 대기 중…')
      : config()?.binding ? deviceName(mode()) + ' · ' + config()!.binding!.label : t('Set key', '设置按键', '設定按鍵', '키 설정')
    return <View role="group" accessibilityLabel={label} style={{ flexGrow: 1, flexBasis: 315, minWidth: 0, padding: 13, gap: 10,
      borderWidth: 1, borderRadius: 14, borderColor: '#303030', backgroundColor: '#090909' }}>
      <View style={{ ...row, flexWrap: 'nowrap' }}>
        <View style={{ width: 34, height: 34, borderWidth: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
          borderColor: life ? '#573c3d' : '#384b5d', backgroundColor: life ? '#291719' : '#17212b' }}><Icon name={life ? 'HeartPulse' : 'Droplets'} size={17} /></View>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}><Text style={{ color: '#eeeeee', fontSize: 14 }}>{label}</Text>
          <Text style={{ color: '#999999', fontSize: 11 }}>{reading() ? reading()!.current.toLocaleString() + ' / ' + reading()!.maximum.toLocaleString()
            : t('Waiting for game data', '等待游戏数据', '等待遊戲資料', '게임 데이터 대기 중')}</Text></View>
        <Text style={{ color: life ? '#e4aaaa' : '#a7c8e9', fontSize: 20 }}>{reading() ? reading()!.percent + '%' : '—'}</Text>
      </View>
      <View style={{ ...row, alignItems: 'flex-end', gap: 7 }}>
        <View style={{ flexGrow: 1, flexBasis: 90, gap: 5 }}>
          <Text style={fieldLabel}>{t('Use at or below', '触发阈值', '觸發閾值', '사용 기준치')}</Text>
          <View style={field}>
            <Input accessibilityLabel={life ? t('Life threshold', '生命阈值', '生命閾值', '생명력 기준치') : t('Mana threshold', '魔力阈值', '魔力閾值', '마나 기준치')}
              value={drafts()[resource]} disabled={editingBlocked() || !state()} onChange={({ value }) => changeDraft(resource, value)}
              onBlur={() => void saveThreshold(resource)} onSubmit={() => void saveThreshold(resource)}
              style={{ flex: 1, height: 30, color: '#eeeeee', fontSize: 12 }} />
            <Text style={fieldLabel}>%</Text>
          </View>
        </View>
        <View style={{ flexGrow: 1, flexBasis: 94, gap: 5 }}>
          <Text style={fieldLabel}>{t('Input', '输入设备', '輸入裝置', '입력 장치')}</Text>
          <Menu align="start" offset={3} popupStyle={{ width: 120, padding: 4, borderRadius: 8, borderWidth: 1, borderColor: '#383838', backgroundColor: '#101010' }}
            trigger={<Button accessibilityLabel={label + ' · ' + t('Input', '输入设备', '輸入裝置', '입력 장치')} disabled={editingBlocked() || !state()}
              style={{ ...field, justifyContent: 'space-between' }} hoverStyle={{ borderColor: '#666666' }} focusVisibleStyle={focusRing}>
              <Text style={{ fontSize: 11, color: '#cccccc' }}>{deviceName(mode())}</Text><Icon name="ChevronDown" size={11} />
            </Button>}>
            {deviceModes.map(device => <MenuItem accessibilityLabel={label + ' · ' + deviceName(device)} onSelect={() => void setDevice(resource, device)}
              style={{ ...row, padding: 7, borderRadius: 5, backgroundColor: mode() === device ? '#242424' : '#101010' }}
              hoverStyle={{ backgroundColor: '#333333' }} focusVisibleStyle={focusRing}>
              <Icon name={device === 'keyboard' ? 'Keyboard' : 'Gamepad2'} size={14} />
              <Text style={{ color: '#eeeeee', fontSize: 11 }}>{deviceName(device)}</Text>
            </MenuItem>)}
          </Menu>
        </View>
        <Button accessibilityLabel={life ? t('Set life key', '设置生命按键', '設定生命按鍵', '생명력 키 설정') : t('Set mana key', '设置魔力按键', '設定魔力按鍵', '마나 키 설정')}
          disabled={editingBlocked() || !state()} onPress={() => void captureBinding(resource)} hoverStyle={{ borderColor: '#666666' }} focusVisibleStyle={focusRing}
          style={{ ...field, flexGrow: 2, flexBasis: 133, minWidth: 0, backgroundColor: '#111111' }}>
          <Icon name={mode() === 'keyboard' ? 'Keyboard' : 'Gamepad2'} size={13} />
          <Text style={{ flex: 1, numberOfLines: 1, color: '#d8d8d8', fontSize: 10 }}>{bindingLabel()}</Text>
        </Button>
      </View>
      <If when={dirty()[resource] && !validDraft(resource)}><Caption color="#e8ab91" value={t('Enter a whole number from 1 to 100.', '请输入 1 至 100 的整数。', '請輸入 1 至 100 的整數。', '1부터 100까지의 정수를 입력하세요.')} /></If>
      <If when={capture()?.resource === resource}><Action label={t('Cancel key capture', '取消按键监听', '取消按鍵監聽', '키 감지 취소')}
        disabled={props.locked || captureEnding()} onPress={() => void cancelCapture()} /></If>
      <If when={mode() === 'controller' && !props.gamepadConnected}><Text style={{ color: '#c9ae7f', fontSize: 10 }}>{t('Connect the virtual controller to send this input to the game.', '连接虚拟手柄后才能把此输入发送到游戏。', '連線虛擬手柄後才能將此輸入傳送到遊戲。', '가상 컨트롤러를 연결해야 게임으로 입력을 보낼 수 있습니다.')}</Text></If>
    </View>
  }

  function switchPill() {
    return <View style={{ width: 26, height: 14, padding: 2, borderRadius: 7, justifyContent: 'center', alignItems: active() ? 'flex-end' : 'flex-start',
      backgroundColor: active() ? '#6a3338' : '#343434' }}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: active() ? '#e2878d' : '#999999' }} /></View>
  }

  return <View style={{ gap: 6 }}>
    <View style={{ ...row, flexWrap: 'nowrap', gap: 6 }}>
      <Button accessibilityLabel={active() ? t('Disable auto potion', '关闭自动喝药', '關閉自動喝藥', '자동 물약 끄기') : t('Enable auto potion', '开启自动喝药', '開啟自動喝藥', '자동 물약 켜기')}
        selected={active()} disabled={editingBlocked() || !state()} onPress={() => void toggle()} focusVisibleStyle={focusRing}
        hoverStyle={{ borderColor: '#80575a' }} style={{ flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 10, height: 42, minWidth: 190,
          borderWidth: 1, borderRadius: 7, borderColor: active() ? '#704649' : '#333333', backgroundColor: active() ? '#261719' : '#141414', opacity: editingBlocked() || !state() ? 0.5 : 1 }}>
        <View style={{ width: 24, height: 24, borderRadius: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: active() ? '#492226' : '#21191a' }}><Icon name="Activity" size={17} /></View>
        <View style={{ minWidth: 0, flexGrow: 1, gap: 2 }}><Text style={{ color: '#e8e8e8', fontSize: 12 }}>{active()
          ? t('Auto potion enabled', '自动喝药已开启', '自動喝藥已開啟', '자동 물약 켜짐')
          : t('Auto potion disabled', '自动喝药已关闭', '自動喝藥已關閉', '자동 물약 꺼짐')}</Text>
          <Text style={{ color: '#999999', fontSize: 10 }}>{statusLabel()}</Text></View>
        {switchPill()}
      </Button>
      <Command icon="Settings2" compact label={t('Open auto potion settings', '打开自动喝药设置', '開啟自動喝藥設定', '자동 물약 설정 열기')}
        disabled={props.locked || busy()} onPress={() => { if (state()) notice.set(''); dialogOpen.set(true) }} />
    </View>
    <If when={!dialogOpen() && !!notice()}><Caption value={notice()} color="#e8ab91" /></If>
    <If when={dialogOpen()}>
      <Dialog open role="dialog" accessibilityLabel={t('Auto potion settings', '自动喝药设置', '自動喝藥設定', '자동 물약 설정')}
        animation="none" closeOnBackdropPress={!props.locked && !busy() && !captureEnding()} closeOnEscape={!props.locked && !busy() && !captureEnding()}
        onOpenChange={({ open }) => { if (!open) void requestClose() }} backdropStyle={{ backgroundColor: '#000000bb' }}
        style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: '100%', maxWidth: 820, maxHeight: '100%', borderWidth: 1, borderRadius: 18,
          borderColor: '#333333', backgroundColor: '#101010', overflow: 'hidden' }}>
          <View style={{ ...row, flexWrap: 'nowrap', padding: 16, borderBottomWidth: 1, borderColor: '#292929' }}>
            <View style={{ width: 40, height: 40, borderWidth: 1, borderRadius: 12, borderColor: '#3b5945', backgroundColor: '#1b3022', alignItems: 'center', justifyContent: 'center' }}><Icon name="Activity" size={20} /></View>
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}><Text style={{ color: '#888888', fontSize: 10 }}>{t('RESOURCE ASSIST', '资源辅助', '資源輔助', '자원 보조')}</Text>
              <Text style={{ color: '#eeeeee', fontSize: 17 }}>{t('Auto potion', '自动喝药', '自動喝藥', '자동 물약')}</Text>
              <Text style={{ color: '#999999', fontSize: 11 }}>{t('Read life and mana, then send the configured input at each threshold.', '读取生命和魔力，达到各自阈值时发送对应按键。', '讀取生命和魔力，達到各自閾值時傳送對應按鍵。', '생명력과 마나가 기준치에 도달하면 설정한 입력을 보냅니다.')}</Text></View>
            <Button accessibilityLabel={active() ? t('Disable auto potion', '关闭自动喝药', '關閉自動喝藥', '자동 물약 끄기') : t('Enable auto potion', '开启自动喝药', '開啟自動喝藥', '자동 물약 켜기')}
              selected={active()} disabled={editingBlocked() || !state()} onPress={() => void toggle()} focusVisibleStyle={focusRing}
              hoverStyle={{ borderColor: '#80575a' }} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 7,
                borderWidth: 1, borderRadius: 16, borderColor: active() ? '#704649' : '#3a3a3a', backgroundColor: active() ? '#261719' : '#171717', opacity: editingBlocked() || !state() ? 0.5 : 1 }}>
              <Icon name="Power" size={14} /><Text style={{ color: active() ? '#e3aaaa' : '#d0d0d0', fontSize: 12 }}>{active()
                ? t('Enabled', '已开启', '已開啟', '켜짐') : t('Disabled', '已关闭', '已關閉', '꺼짐')}</Text>
              {switchPill()}
            </Button>
            <Command icon="X" compact label={t('Close auto potion settings', '关闭自动喝药设置', '關閉自動喝藥設定', '자동 물약 설정 닫기')}
              disabled={props.locked || busy() || captureEnding()} onPress={() => void requestClose()} />
          </View>
          <Scroll style={{ flexShrink: 1 }} contentStyle={{ padding: 16, gap: 12 }}>
            <If when={state()} else={<View style={{ gap: 8 }}><Caption value={notice() || t('Loading settings…', '正在加载设置……', '正在載入設定……', '설정 불러오는 중…')} />
              <If when={!!notice()}><Action label={t('Retry', '重试', '重試', '다시 시도')} disabled={busy()} onPress={() => { notice.set(''); void command('getState') }} /></If></View>}>
              <View style={{ ...row, alignItems: 'stretch' }}>{resourceCard('life')}{resourceCard('mana')}</View>
              <View style={{ ...row, padding: 9, borderWidth: 1, borderRadius: 9, borderColor: state()?.status === 'connected' ? '#314e38' : '#303030', backgroundColor: '#090909' }}>
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: state()?.status === 'connected' ? '#71bd87' : active() ? '#c5a75f' : '#777777' }} />
                <Text style={{ flexGrow: 1, color: '#bbbbbb', fontSize: 11 }}>{state()?.message ?? ''}</Text>
                <If when={!!state()?.snapshot}><Text style={{ color: '#999999', fontSize: 11 }}>{t('Updated', '更新于', '更新於', '업데이트') + ' ' + new Date(state()!.snapshot!.updatedAt).toLocaleTimeString()}</Text></If>
              </View>
            </If>
            <If when={!!notice() && !!state()}><Caption color="#e8ab91" value={notice()} /></If>
          </Scroll>
          <If when={confirmClose()}><View role="group" accessibilityLabel={t('Unsaved thresholds', '未保存的阈值', '未儲存的閾值', '저장되지 않은 기준치')}
              style={{ gap: 8, padding: 12, borderWidth: 1, borderRadius: 10, borderColor: '#70583a', backgroundColor: '#1d1912' }}>
              <Text style={{ color: '#eeeeee', fontSize: 14 }}>{t('Apply threshold changes before closing?', '关闭前应用阈值修改吗？', '關閉前套用閾值變更嗎？', '닫기 전에 기준치 변경을 적용할까요?')}</Text>
              <View style={row}><Action label={t('Discard changes', '放弃修改', '放棄變更', '변경 사항 버리기')} disabled={editingBlocked()} onPress={discardDrafts} />
                <Action label={t('Cancel', '取消', '取消', '취소')} disabled={editingBlocked()} onPress={() => confirmClose.set(false)} />
                <Action label={t('Apply and close', '应用并关闭', '套用並關閉', '적용 후 닫기')} selected
                  disabled={editingBlocked() || (dirty().life && !validDraft('life')) || (dirty().mana && !validDraft('mana'))} onPress={() => void saveAndClose()} /></View>
            </View></If>
        </View>
      </Dialog>
    </If>
  </View>
}
