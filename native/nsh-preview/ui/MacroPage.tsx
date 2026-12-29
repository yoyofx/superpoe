import { cleanup, computed, effect, host, Scroll, signal, Text, View } from 'nsh'
import type { MacroDefinition, MacroInputFeedback, MacroInputMode, MacroState, MacroStep, MacroTrigger } from '@/types/macro'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { MacroControllerSetup } from './MacroControllerSetup'
import { AutoPotionPanel } from './AutoPotionPanel'
import { Button, Menu, MenuItem } from 'nsh/base'
import { InterfaceDialog as Dialog } from './interfaceScale'
import { Command, Icon, focusRing, panel } from './WorkbenchShell'

type MacroCommand = 'getState' | 'toggleGlobalEnabled' | 'setGameOnly' | 'save' | 'delete' | 'captureTrigger' | 'cancelCapture'
  | 'startRecording' | 'stopRecording' | 'start' | 'stop' | 'stopAll' | 'setVirtualGamepadEnabled' | 'reconnectVirtualGamepad' | 'leave'
type MacroReply = MacroState & { steps?: MacroStep[]; error?: string | null }

const card = { ...panel, padding: 16, gap: 12 } as const
const small = { color: '#aaaaaa', fontSize: 12 } as const
const heading = { color: '#eeeeee', fontSize: 15 } as const
let fallbackId = 0

function createId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  fallbackId += 1
  return `macro-${Date.now().toString(36)}-${fallbackId.toString(36)}-${Math.random().toString(36).slice(2)}`
}

function copyMacro(macro: MacroDefinition): MacroDefinition {
  return { ...macro, trigger: macro.trigger ? { ...macro.trigger } : null, execution: { ...macro.execution },
    steps: macro.steps.map(step => ({ ...step, action: { ...step.action } })) }
}

function formatWait(milliseconds: number): string {
  return String(Number((milliseconds / 1000).toFixed(3)))
}

function readWait(value: string): number | null {
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(value.trim())) return null
  const seconds = Number(value)
  return Number.isFinite(seconds) && seconds >= 0 && seconds <= 60 ? Math.round(seconds * 1000) : null
}

export function MacroPage(props: { t: Translate; locked: boolean; onEditing: (dirty: boolean) => void; onEditor: (editor: { back: () => void } | null) => void }) {
  const { t } = props
  const state = signal<MacroState | null>(null)
  const draft = signal<MacroDefinition | null>(null)
  const waitInputs = signal<Record<string, string>>({})
  const countInput = signal('1')
  const busy = signal(false)
  const notice = signal('')
  const feedback = signal<MacroInputFeedback | null>(null)
  const setupOpen = signal(false)
  const confirmBack = signal(false)
  const editingPanel = signal<'device' | 'trigger' | null>(null)
  const narrow = signal(false)
  const deleteId = signal<string | null>(null)
  let disposed = false
  let captureRequest: { id: string; mode: MacroInputMode } | null = null
  let stateRevision = 0

  const recording = () => !!draft() && state()?.recording?.macroId === draft()?.id
  const capturing = () => !!captureRequest || !!state()?.capture
  const editingLocked = () => props.locked || busy()
  const deviceName = (mode: MacroInputMode) => mode === 'keyboard'
    ? t('Keyboard', '键盘', '鍵盤', '키보드') : t('Controller', '手柄', '手柄', '컨트롤러')
  const invalidWait = () => !!draft()?.steps.some(step => {
    const input = waitInputs()[step.id]
    return input !== undefined && readWait(input) === null
  })
  const invalidCount = () => {
    if (draft()?.execution.mode !== 'count') return false
    return !/^\d+$/.test(countInput()) || Number(countInput()) < 1 || Number(countInput()) > 10000
  }
  const dirty = computed(() => {
    const current = draft()
    if (!current) return false
    const saved = state()?.macros.find(macro => macro.id === current.id)
    return !saved || JSON.stringify(saved) !== JSON.stringify(current) || invalidWait() || invalidCount()
  })
  effect(() => props.onEditor(draft() ? { back: requestBack } : null))
  effect(() => props.onEditing(!!draft() && (dirty() || recording() || capturing() || busy())))

  function applyState(next: MacroReply) {
    if (disposed) return
    state.set(next)
    if (next.error) notice.set(next.error)
    if (next.lastInput) feedback.set(next.lastInput)
    const current = draft()
    if (current && next.recording?.macroId === current.id) {
      draft.set({ ...current, steps: next.recording.steps.map(step => ({ ...step, action: { ...step.action } })) })
    }
  }

  async function command(action: MacroCommand, value?: unknown): Promise<MacroReply | null> {
    if (disposed || busy() || (props.locked && action !== 'getState')) return null
    busy.set(true)
    const requestRevision = stateRevision
    try {
      const next = await host.call<MacroReply>('macros.command', { action, value })
      if (disposed) return null
      if (stateRevision !== requestRevision) {
        if (action === 'toggleGlobalEnabled') return next
        const refreshRevision = stateRevision
        try {
          const refreshed = await host.call<MacroReply>('macros.command', { action: 'getState' })
          if (!disposed && stateRevision === refreshRevision) applyState(refreshed)
        } catch (error) {
          if (!disposed) notice.set(error instanceof Error ? error.message : String(error))
        }
      } else if (action !== 'captureTrigger' || captureRequest) applyState(next)
      if (next.error) notice.set(next.error)
      return disposed ? null : next
    } catch (error) {
      if (!disposed) notice.set(error instanceof Error ? error.message : String(error))
      return null
    } finally {
      if (!disposed) busy.set(false)
    }
  }

  cleanup(host.on('macroState', value => { stateRevision += 1; applyState(value as MacroReply) }))
  cleanup(host.on('macroInput', value => { if (!disposed) feedback.set(value as MacroInputFeedback) }))
  cleanup(host.on('macroTrigger', value => {
    const request = captureRequest
    if (!request || disposed) return
    captureRequest = null
    const trigger = value as MacroTrigger | null
    const current = draft()
    if (current && current.id === request.id && current.inputMode === request.mode && trigger?.device === request.mode) {
      draft.set({ ...current, trigger })
      notice.set(t('Trigger detected', '已检测到触发键', '已偵測到觸發鍵', '트리거를 감지했습니다'))
    } else if (!trigger) notice.set(t('Trigger detection ended', '触发键监听已结束', '觸發鍵監聽已結束', '트리거 감지가 종료되었습니다'))
    const currentState = state()
    if (currentState) state.set({ ...currentState, capture: null })
  }))
  cleanup(() => {
    disposed = true
    captureRequest = null
    props.onEditing(false)
    props.onEditor(null)
    void host.call('macros.command', { action: 'leave' }).catch(() => {})
  })
  void command('getState')

  function editMacro(macro: MacroDefinition) {
    if (editingLocked()) return
    draft.set(copyMacro(macro))
    waitInputs.set({})
    countInput.set(String(macro.execution.count))
    notice.set('')
  }

  function newMacro() {
    const current = state()
    if (!current || editingLocked()) return
    editMacro({ id: createId(), name: t('Quick action ', '快捷操作 ', '快捷操作 ', '빠른 동작 ') + (current.macros.length + 1),
      enabled: true, inputMode: 'keyboard', trigger: null, execution: { mode: 'continuous', count: 1 }, steps: [] })
  }

  function updateDraft(patch: Partial<MacroDefinition>) {
    const current = draft()
    if (!current || editingLocked()) return
    draft.set({ ...current, ...patch })
  }

  function changeWait(id: string, value: string) {
    if (editingLocked() || recording()) return
    waitInputs.set({ ...waitInputs(), [id]: value })
    const milliseconds = readWait(value)
    const current = draft()
    if (current && milliseconds !== null) updateDraft({ steps: current.steps.map(step => step.id === id ? { ...step, waitAfterMs: milliseconds } : step) })
  }

  function changeCount(value: string) {
    if (editingLocked()) return
    countInput.set(value)
    const current = draft()
    const count = Number(value)
    if (current && /^\d+$/.test(value) && count >= 1 && count <= 10000) updateDraft({ execution: { ...current.execution, count } })
  }

  function changeMode(mode: MacroInputMode) {
    const current = draft()
    if (!current || editingLocked() || recording() || capturing() || current.inputMode === mode) return
    updateDraft({ inputMode: mode, trigger: null })
  }

  async function captureTrigger() {
    const current = draft()
    if (!current || editingLocked() || recording() || capturing()) return
    captureRequest = { id: current.id, mode: current.inputMode }
    notice.set(t('Listening for an input…', '正在监听输入……', '正在監聽輸入……', '입력을 기다리는 중…'))
    if (!await command('captureTrigger', current.inputMode)) captureRequest = null
  }

  async function cancelCapture() {
    captureRequest = null
    await command('cancelCapture')
  }

  async function startRecording() {
    const current = draft()
    if (!current || editingLocked() || capturing() || recording()) return
    const next = await command('startRecording', { mode: current.inputMode, macroId: current.id, triggerCode: current.trigger?.code })
    if (next) {
      waitInputs.set({})
      if (!next.error && recording()) notice.set(t('Recording input steps…', '正在录制操作步骤……', '正在錄製操作步驟……', '입력 단계를 녹화하는 중…'))
    }
  }

  async function stopRecording() {
    if (!recording() || editingLocked()) return
    const id = draft()?.id
    const result = await command('stopRecording')
    const current = draft()
    if (result && current && current.id === id && result.steps) {
      draft.set({ ...current, steps: result.steps.map(step => ({ ...step, action: { ...step.action } })) })
      waitInputs.set({})
      if (!result.error) notice.set(t('Recording stopped', '录制已停止', '錄製已停止', '녹화를 중지했습니다'))
    }
  }

  async function saveDraft() {
    const current = draft()
    if (!current || editingLocked() || recording() || capturing() || invalidWait() || invalidCount() || !current.name.trim() || current.steps.length > 500) return
    const result = await command('save', current)
    if (result) {
      draft.set(null)
      confirmBack.set(false)
      if (!result.error) notice.set(t('Saved', '已保存', '已儲存', '저장됨'))
    }
  }

  async function leaveDraft() {
    if (editingLocked()) return
    if (capturing()) {
      captureRequest = null
      if (!await command('cancelCapture')) return
    }
    if (recording() && !await command('stopRecording')) return
    draft.set(null)
    waitInputs.set({})
    confirmBack.set(false)
    notice.set('')
  }

  function requestBack() {
    if (editingLocked()) return
    if (editingPanel()) { closePanel(); return }
    if (setupOpen()) { setupOpen.set(false); return }
    if (dirty() || recording() || capturing()) confirmBack.set(true)
    else void leaveDraft()
  }

  function closePanel() {
    if (editingLocked()) return
    if (capturing()) void cancelCapture()
    editingPanel.set(null)
  }

  async function installDriver() {
    if (editingLocked()) return
    busy.set(true)
    try {
      const message = await host.call<string>('macros.installDriver')
      if (!disposed) notice.set(message || t('Complete the installer, then reconnect.', '完成安装后请重新连接。', '完成安裝後請重新連線。', '설치를 완료한 뒤 다시 연결하세요.'))
    } catch (error) {
      if (!disposed) notice.set(error instanceof Error ? error.message : String(error))
    } finally {
      if (!disposed) busy.set(false)
    }
  }

  const iconBox = (name: string) => <View style={{ width: 42, height: 42, borderRadius: 10, borderWidth: 1, borderColor: '#414141', backgroundColor: '#1c1c1c', alignItems: 'center', justifyContent: 'center' }}><Icon name={name} size={20} /></View>
  const waiting = t('Waiting for the game window. Execution will resume when you return.', '等待游戏窗口，切回游戏后自动继续。', '等待遊戲視窗，切回遊戲後自動繼續。', '게임 창으로 돌아가면 실행이 자동으로 재개됩니다.')
  const menuItem = { ...row, padding: 9, borderRadius: 6 } as const
  const highlight = { backgroundColor: '#282828' }
  const running = (macro: MacroDefinition) => !!state()?.runningMacroIds.includes(macro.id)
  function status(macro: MacroDefinition) {
    if (!state()?.globalEnabled || !macro.enabled) return t('Disabled', '已关闭', '已關閉', '꺼짐')
    if (state()?.pausedMacroIds.includes(macro.id)) return t('Paused', '暂停中', '暫停中', '일시정지')
    if (running(macro)) return t('Running', '运行中', '執行中', '실행 중')
    if (!macro.steps.length) return t('Setup needed', '待配置', '待配置', '설정 필요')
    return macro.trigger ? t('Ready', '已配置', '已配置', '준비됨') : t('Manual', '手动启动', '手動啟動', '수동 시작')
  }

  function runAction(macro: MacroDefinition) {
    const needsPad = !state()?.virtualGamepad.connected && (macro.inputMode === 'controller' || macro.steps.some(step => step.action.device === 'controller'))
    const stop = running(macro)
    return <View tooltip={needsPad && !stop ? t('Connect the virtual controller first.', '请先连接虚拟手柄。', '請先連線虛擬手柄。', '먼저 가상 컨트롤러를 연결하세요.') : undefined}>
      <Command label={stop ? t('Stop', '停止', '停止', '중지') : t('Start', '开始', '開始', '시작')}
        accessibilityLabel={(stop ? t('Stop sprite: ', '停止精灵：', '停止精靈：', '스프라이트 중지: ') : t('Start sprite: ', '开始精灵：', '開始精靈：', '스프라이트 시작: ')) + macro.name}
        disabled={editingLocked() || (!stop && (!state()?.globalEnabled || !macro.enabled || !macro.steps.length || needsPad || capturing() || recording()))}
        onPress={() => { notice.set(''); void command(stop ? 'stop' : 'start', macro.id) }} />
    </View>
  }

  const section = { ...row, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderColor: '#262626' } as const
  const title = { ...heading, fontWeight: 600 } as const
  const badge = { fontSize: 11, color: '#a2dcb1', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12, backgroundColor: '#15231b' } as const
  const dialog = { flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' } as const
  const stepCard = { ...card, flexGrow: 1, flexBasis: 225, borderRadius: 14, padding: 14, minHeight: 126,
    backgroundImage: 'linear-gradient(#1d1d1d, #0b0b0b, #060606)' } as const
  const nextStep = () => !draft()?.name.trim() ? 1 : !draft()?.steps.length ? 4 : 0
  const flowTitle = (step: number, label: string, sub: string) => <View style={{ ...row, flexWrap: 'nowrap' }}>
    <Text style={badge}>{'0' + step}</Text>
    <View style={{ flex: 1, gap: 2 }}><Text style={{ ...title, fontSize: 13 }}>{label}</Text><Text style={{ ...small, fontSize: 11 }}>{sub}</Text></View>
    <If when={step < 4}><Text style={badge}>{nextStep() === step ? t('Current', '当前步骤', '目前步驟', '현재 단계')
      : step === 2 ? deviceName(draft()?.inputMode ?? 'keyboard') : step === 3 && !draft()?.trigger ? t('Optional', '可选', '選填', '선택 사항') : t('Ready', '已配置', '已設定', '준비됨')}</Text></If>
  </View>
  const switchPill = (on: boolean, main: boolean) => <View style={{ width: 34, height: 18, padding: 2, borderRadius: 10,
    alignItems: on ? 'flex-end' : 'flex-start', backgroundColor: on ? '#224c33' : main ? '#4b211f' : '#303030' }}>
    <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: on ? '#81d49f' : main ? '#ef8b7d' : '#999999' }} />
  </View>
  function Toggle(p: { icon?: string; on: boolean; label: string; hint: string; accessibilityLabel?: string; press: () => void }) {
    return <Button accessibilityLabel={p.accessibilityLabel ?? p.label} selected={p.on} disabled={editingLocked()} onPress={p.press}
      style={{ ...row, flexWrap: 'nowrap', minWidth: 190, borderWidth: 1, borderRadius: 5, paddingHorizontal: 9, height: 42,
        backgroundColor: p.on ? '#0b1611' : p.icon ? '#0c0c0c' : '#1c0f0f', borderColor: p.on ? '#315b40' : p.icon ? '#343434' : '#67332d' }}
      focusVisibleStyle={focusRing} hoverStyle={{ borderColor: '#8f9991' }}>
      {p.icon ? <Icon name={p.icon} size={15} /> : switchPill(p.on, true)}
      <View style={{ flexGrow: 1, gap: 2 }}>
        <Text style={{ color: p.on ? '#d5f5dc' : p.icon ? '#dddddd' : '#f0c3bd', fontWeight: 600, fontSize: 12 }}>{p.label}</Text>
        <Text style={{ color: '#999999', fontSize: 10 }}>{p.hint}</Text>
      </View>
      {p.icon ? switchPill(p.on, false) : <Text style={{ fontSize: 10, color: p.on ? '#83dda0' : '#ef9188' }}>{p.on ? 'ON' : 'OFF'}</Text>}
    </Button>
  }
  const summaryCount = (value: number, label: string) => <View style={{ minWidth: 56, alignItems: 'center', gap: 3,
    borderWidth: 1, borderColor: '#282828', backgroundColor: '#090909', padding: 6 }}>
    <Text style={{ color: '#e5e5e5', fontSize: 12 }}>{value}</Text><Text style={{ ...small, fontSize: 10 }}>{label}</Text>
  </View>
  const cell = (value: string, flex: number, header = false) => <Text style={{ flex, numberOfLines: 1,
    fontSize: header ? 12 : 13, fontWeight: header ? 600 : 400, color: header ? '#a8a8a8' : '#eeeeee' }}>{value}</Text>
  const triggerTitle = t('Trigger key', '触发键', '觸發鍵', '트리거 키')
  const deviceTitle = t('Input device', '输入设备', '輸入裝置', '입력 장치')
  const editHint = t('Click the card to edit.', '点击卡片编辑。', '點擊卡片編輯。', '카드를 눌러 편집합니다.')
  const editDevice = t('Edit input device', '编辑输入设备', '編輯輸入裝置', '입력 장치 편집')
  const editTrigger = t('Edit trigger key', '编辑触发键', '編輯觸發鍵', '트리거 키 편집')
  const canSave = () => !editingLocked() && !recording() && !capturing() && !invalidWait() && !invalidCount() && !!draft()?.name.trim()
  return <>
    <Scroll style={{ flex: 1, minHeight: 0 }} onLayout={({ bounds }) => narrow.set(bounds.size.width < 920)}
      contentStyle={{ flexGrow: 1, padding: narrow() ? 12 : 24, alignItems: 'center' }}>
    <View style={{ width: '100%', maxWidth: draft() ? 1160 : 1390, flexGrow: 1, gap: draft() ? 10 : 18 }}>
    <If when={!state()}>
      <View style={card}>
        <Caption value={notice() || t('Loading key sprites…', '正在加载按键精灵……', '正在載入按鍵精靈……', '키 스프라이트를 불러오는 중…')} />
        <If when={!!notice()}><Action label={t('Retry', '重试', '重試', '다시 시도')} disabled={editingLocked()} onPress={() => void command('getState')} /></If>
      </View>
    </If>
    <If when={state() && !draft()}>
      <View style={panel}>
        <View style={{ ...section, flexWrap: 'nowrap', paddingVertical: 14 }}>
          {iconBox('Keyboard')}
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={{ color: '#97bf9c', fontSize: 10 }}>{t('INPUT WORKSPACE', '输入工作台', '輸入工作台', '입력 작업 공간')}</Text>
            <Text style={{ ...title, fontSize: 18 }}>{t('Key sprites', '按键精灵', '按鍵精靈', '키 스프라이트')}</Text>
            <Text style={small}>{t('Manage keyboard and controller actions from one workspace.', '在一个工作台中管理键盘和手柄操作。', '在一個工作台中管理鍵盤和手柄操作。', '하나의 작업 공간에서 키보드와 컨트롤러 동작을 관리합니다.')}</Text>
          </View>
          <Command icon="Plus" label={t('New sprite', '新建精灵', '新增精靈', '새 스프라이트')} disabled={editingLocked()} onPress={newMacro} />
        </View>
        <View style={{ ...row, padding: 10 }}>
          <Toggle on={!!state()?.globalEnabled}
            label={state()?.globalEnabled ? t('Key sprites enabled', '按键精灵已开启', '按鍵精靈已開啟', '키 스프라이트 켜짐') : t('Key sprites disabled', '按键精灵已关闭', '按鍵精靈已關閉', '키 스프라이트 꺼짐')}
            hint={state()?.globalEnabled ? t('Global switch', '总开关', '總開關', '전체 스위치') : t('Step 1 · Enable to start', '第 1 步 · 开启后才能触发', '第 1 步 · 開啟後才能觸發', '1단계 · 켜야 실행됩니다')}
            press={() => void command('toggleGlobalEnabled')} />
          <Toggle icon="ShieldCheck" on={!!state()?.gameOnly}
            label={state()?.gameOnly ? t('Only in game', '仅在游戏内运行', '僅在遊戲內執行', '게임에서만 실행') : t('All windows', '所有窗口运行', '所有視窗執行', '모든 창에서 실행')}
            hint={state()?.gameOnly ? t('Pause outside the game', '切出暂停，切回继续', '切出暫停，切回繼續', '게임 밖에서는 일시정지') : t('Execution scope', '运行范围', '執行範圍', '실행 범위')} press={() => void command('setGameOnly', !state()?.gameOnly)} />
          <AutoPotionPanel t={t} locked={editingLocked()} gamepadConnected={!!state()?.virtualGamepad.connected} />
          <View style={row}>
            <Toggle icon="Gamepad2" on={!!state()?.virtualGamepad.enabled}
              accessibilityLabel={state()?.virtualGamepad.enabled ? t('Disable virtual controller', '关闭虚拟手柄', '關閉虛擬手柄', '가상 컨트롤러 끄기') : t('Enable virtual controller', '开启虚拟手柄', '開啟虛擬手柄', '가상 컨트롤러 켜기')}
              label={state()?.virtualGamepad.enabled ? t('Virtual controller enabled', '虚拟手柄已开启', '虛擬手柄已開啟', '가상 컨트롤러 켜짐') : t('Virtual controller disabled', '虚拟手柄未开启', '虛擬手柄未開啟', '가상 컨트롤러 꺼짐')}
              hint={state()?.virtualGamepad.xInputIndex != null ? 'Xbox Controller #' + (state()!.virtualGamepad.xInputIndex! + 1) : t('Controller connection', '手柄连接', '手柄連線', '컨트롤러 연결')}
              press={() => { if (state()?.virtualGamepad.enabled) void command('setVirtualGamepadEnabled', false); else setupOpen.set(true) }} />
            <Command compact icon="SlidersHorizontal" label={t('Open controller setup', '打开手柄设置', '開啟手柄設定', '컨트롤러 설정 열기')} disabled={editingLocked()} onPress={() => setupOpen.set(true)} />
          </View>
          <If when={!!state()?.runningMacroIds.length}><Action label={t('Stop all sprites', '停止全部精灵', '停止全部精靈', '모든 스프라이트 중지')} disabled={editingLocked()} onPress={() => void command('stopAll')} /></If>
        </View>
      </View>
      <View style={{ ...panel, flexGrow: 1, minHeight: 390, overflow: 'hidden', backgroundImage: 'linear-gradient(#121212, #030303, #010101)' }}>
        <View style={section}>
          <Text style={title}>{t('My key sprites', '我的按键精灵', '我的按鍵精靈', '내 키 스프라이트')}</Text>
          <Text style={small}>{state()?.macros.length ?? 0}</Text>
          <If when={!narrow()}><Text style={small}>{t('Click a row to edit the sprite.', '点击整行编辑按键精灵。', '點擊整行編輯按鍵精靈。', '행을 클릭해 스프라이트를 편집합니다.')}</Text></If>
          <View style={{ flexGrow: 1 }} />
          <View style={{ flexDirection: 'row' }}>
            {summaryCount(state()?.macros.length ?? 0, t('Sprites', '精灵', '精靈', '스프라이트'))}
            {summaryCount(state()?.macros.filter(m => m.steps.length).length ?? 0, t('Ready', '已配置', '已配置', '준비됨'))}
            {summaryCount(state()?.macros.filter(m => m.enabled).length ?? 0, t('Enabled', '已启用', '已啟用', '활성화'))}
          </View>
        </View>
        <If when={!!state()?.pausedMacroIds.length}><View style={section}><Caption value={waiting} color="#e0b896" /></View></If>
        <If when={!narrow()}><View style={{ ...section, flexWrap: 'nowrap', height: 48, backgroundColor: '#050505' }}>
          {cell(t('Sprite', '精灵', '精靈', '스프라이트'), 3, true)}
          {cell(t('Trigger', '触发键', '觸發鍵', '트리거'), 1.7, true)}
          {cell(t('Device', '设备', '裝置', '장치'), 1.4, true)}
          {cell(t('Steps', '步骤', '步驟', '단계'), 1, true)}
          {cell(t('Execution', '执行方式', '執行方式', '실행 방식'), 1.7, true)}
          {cell(t('Status', '状态', '狀態', '상태'), 1.3, true)}
          <View style={{ width: 124 }} />
        </View></If>
        <If when={!state()?.macros.length}>
          <View style={{ alignItems: 'center', padding: 56, gap: 12 }}>
            <Icon name="Keyboard" size={28} /><Text style={heading}>{t('No key sprites yet', '还没有按键精灵', '尚未有按鍵精靈', '키 스프라이트가 없습니다')}</Text>
            <Text style={small}>{t('Create one to record a keyboard or controller sequence.', '创建一个精灵来录制键盘或手柄操作。', '建立一個精靈來錄製鍵盤或手柄操作。', '스프라이트를 만들어 키보드 또는 컨트롤러 동작을 녹화하세요.')}</Text>
            <Command icon="Plus" label={t('Create sprite', '创建精灵', '建立精靈', '스프라이트 만들기')} disabled={editingLocked()} onPress={newMacro} />
          </View>
        </If>
        {(state()?.macros ?? []).map(macro => <View style={section}>
          <Button accessibilityLabel={t('Open ', '打开', '開啟', '열기 ') + macro.name} disabled={editingLocked()} onPress={() => editMacro(macro)}
            style={{ ...row, flex: 1, minWidth: narrow() ? 320 : 500, paddingVertical: 9 }} hoverStyle={{ backgroundColor: '#1a1a1a' }} focusVisibleStyle={focusRing}>
            {cell(macro.name, 3)}{cell(macro.trigger?.label || '—', 1.7)}{cell(deviceName(macro.inputMode), 1.4)}{cell(String(macro.steps.length), 1)}
            {cell(macro.execution.mode === 'continuous' ? t('Continuous', '持续执行', '持續執行', '지속 실행') : macro.execution.count + ' ' + t('runs', '次执行', '次執行', '회 실행'), 1.7)}
            {cell(status(macro), 1.3)}
          </Button>
          <View style={{ ...row, width: 124, justifyContent: 'flex-end' }}>
            {runAction(macro)}
            <Menu align="end" offset={4} popupStyle={{ width: 198, padding: 4, borderRadius: 8, borderWidth: 1, borderColor: '#383838', backgroundColor: '#101010' }}
              trigger={<Button accessibilityLabel={t('More actions: ', '更多操作：', '更多操作：', '추가 작업: ') + macro.name} disabled={editingLocked()}
                style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 8 }} hoverStyle={highlight} focusVisibleStyle={focusRing}>
                <Text style={{ fontSize: 16, color: '#eeeeee' }}>⋯</Text>
              </Button>}>
              <If when={running(macro)}><MenuItem style={menuItem} hoverStyle={highlight} focusVisibleStyle={focusRing}
                accessibilityLabel={t('Stop execution: ', '停止执行：', '停止執行：', '실행 중지: ') + macro.name} onSelect={() => void command('stop', macro.id)}>
                <Icon name="CircleStop" /><Text style={small}>{t('Stop execution', '停止执行', '停止執行', '실행 중지')}</Text>
              </MenuItem></If>
              <MenuItem style={menuItem} hoverStyle={highlight} focusVisibleStyle={focusRing}
                accessibilityLabel={(macro.enabled ? t('Disable sprite: ', '关闭精灵：', '關閉精靈：', '스프라이트 끄기: ') : t('Enable sprite: ', '启用精灵：', '啟用精靈：', '스프라이트 켜기: ')) + macro.name}
                onSelect={() => void command('save', { ...macro, enabled: !macro.enabled })}>
                {switchPill(macro.enabled, false)}<Text style={small}>{macro.enabled ? t('Disable sprite', '关闭精灵', '關閉精靈', '스프라이트 끄기') : t('Enable sprite', '启用精灵', '啟用精靈', '스프라이트 켜기')}</Text>
              </MenuItem>
              <MenuItem style={menuItem} hoverStyle={highlight} focusVisibleStyle={focusRing}
                accessibilityLabel={t('Delete sprite: ', '删除精灵：', '刪除精靈：', '스프라이트 삭제: ') + macro.name} onSelect={() => deleteId.set(macro.id)}>
                <Icon name="Trash2" /><Text style={{ ...small, color: '#e8ab91' }}>{t('Delete sprite', '删除精灵', '刪除精靈', '스프라이트 삭제')}</Text>
              </MenuItem>
            </Menu>
          </View>
          <If when={deleteId() === macro.id}><View style={row}>
            <Caption color="#e8ab91" value={t('Delete this key sprite?', '删除这个按键精灵？', '刪除這個按鍵精靈？', '이 키 스프라이트를 삭제할까요?')} />
            <Action label={t('Confirm delete sprite', '确认删除精灵', '確認刪除精靈', '스프라이트 삭제 확인')} disabled={editingLocked()} onPress={() => { void command('delete', macro.id).then(result => { if (result) deleteId.set(null) }) }} />
            <Action label={t('Cancel deletion', '取消删除', '取消刪除', '삭제 취소')} disabled={editingLocked()} onPress={() => deleteId.set(null)} />
          </View></If>
        </View>)}
      </View>
    </If>

    <If when={draft()}>
      <View style={{ ...row, alignItems: 'stretch', flexDirection: narrow() ? 'column' : 'row' }}>
        <View style={{ ...stepCard, flexBasis: narrow() ? 120 : 225, borderColor: nextStep() === 1 ? '#407456' : '#313131' }}>
          {flowTitle(1, t('Sprite name', '精灵名称', '精靈名稱', '스프라이트 이름'), t('Enter the name directly.', '直接输入名称。', '直接輸入名稱。', '이름을 입력하세요.'))}
          <Field label={t('Sprite name', '精灵名称', '精靈名稱', '스프라이트 이름')} value={draft()?.name ?? ''} disabled={editingLocked() || recording() || capturing()} onChange={value => updateDraft({ name: value.slice(0, 128) })} />
        </View>
        <If when={!narrow()}><View style={{ justifyContent: 'center' }}><Text style={{ fontSize: 19, color: '#60896f' }}>→</Text></View></If>
        <Button accessibilityLabel={editDevice} disabled={editingLocked() || recording()} onPress={() => editingPanel.set('device')}
          style={{ ...stepCard, flexBasis: narrow() ? 120 : 225 }} hoverStyle={{ borderColor: '#607a6c' }} focusVisibleStyle={focusRing}>
          {flowTitle(2, deviceTitle, editHint)}
          <View style={row}>
            <Icon name={draft()?.inputMode === 'keyboard' ? 'Keyboard' : 'Gamepad2'} size={22} />
            <View style={{ gap: 4 }}><Text style={title}>{deviceName(draft()?.inputMode ?? 'keyboard')}</Text>
              <Text style={small}>{draft()?.inputMode === 'keyboard' ? t('Keyboard input', '键盘输入', '鍵盤輸入', '키보드 입력') : t('Controller input', '手柄输入', '手把輸入', '컨트롤러 입력')}</Text>
            </View>
          </View>
        </Button>
        <If when={!narrow()}><View style={{ justifyContent: 'center' }}><Text style={{ fontSize: 19, color: '#60896f' }}>→</Text></View></If>
        <Button accessibilityLabel={editTrigger} disabled={editingLocked() || recording()} onPress={() => editingPanel.set('trigger')}
          style={{ ...stepCard, flexBasis: narrow() ? 120 : 225 }} hoverStyle={{ borderColor: '#607a6c' }} focusVisibleStyle={focusRing}>
          {flowTitle(3, triggerTitle, t('Optional for manual starts.', '手动启动时可不设置。', '手動啟動時可不設定。', '수동 시작 시 선택 사항입니다.'))}
          <View style={{ gap: 4 }}><Text style={title}>{draft()?.trigger?.label || t('Not set', '未设置', '未設定', '설정 안 됨')}</Text>
            <Text style={small}>{draft()?.inputMode === 'controller' ? t('Controller trigger', '手柄触发', '手把觸發', '컨트롤러 트리거') : t('Keyboard trigger', '键盘触发', '鍵盤觸發', '키보드 트리거')}</Text>
          </View>
        </Button>
      </View>
      <View style={{ alignItems: 'center' }}><Text style={{ fontSize: 19, color: '#60896f' }}>↓</Text></View>
      <If when={draft() && running(draft()!)}><View style={row}>
        <Caption value={state()?.pausedMacroIds.includes(draft()!.id) ? waiting : status(draft()!)} />
        {runAction(draft()!)}
      </View></If>
      <View style={{ ...card, padding: 0, overflow: 'hidden', minHeight: 370, borderColor: nextStep() === 4 ? '#407456' : '#313131' }}>
        <View style={{ ...section, justifyContent: 'space-between', backgroundImage: 'linear-gradient(#1c1c1c, #090909)' }}>
          <View style={{ flexGrow: 1, minWidth: 220 }}>
            {flowTitle(4, t('Action sequence and execution', '操作序列与执行方式', '操作序列與執行方式', '동작 순서 및 실행 방식'),
              (draft()?.steps.length ?? 0) + ' ' + t('steps', '个步骤', '個步驟', '단계'))}
          </View>
          <View style={{ gap: 8, alignItems: 'flex-end' }}>
            <View style={row}>
              {(['count', 'continuous'] as const).map(mode => <Button
                accessibilityLabel={mode === 'count' ? t('Run count mode', '按次执行', '按次執行', '횟수 실행') : t('Continuous', '持续执行', '持續執行', '지속 실행')}
                disabled={editingLocked()} selected={draft()?.execution.mode === mode} focusVisibleStyle={focusRing}
                onPress={() => updateDraft({ execution: { ...draft()!.execution, mode } })}
                style={{ minWidth: 160, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 5, borderWidth: 1, gap: 2,
                  borderColor: draft()?.execution.mode === mode ? '#386049' : '#222222', backgroundColor: draft()?.execution.mode === mode ? '#122219' : '#060606' }}>
                <Text style={{ fontSize: 12, color: '#eeeeee' }}>{mode === 'count' ? t('Run count', '按次执行', '按次執行', '횟수 실행') : t('Continuous', '持续执行', '持續執行', '지속 실행')}</Text>
                <Text style={{ ...small, fontSize: 10 }}>{mode === 'count' ? t('Fixed runs', '按设定次数完成', '按設定次數完成', '설정한 횟수만큼 실행') : t('Repeat until stopped', '持续循环，直到停止', '持續循環，直到停止', '중지할 때까지 반복')}</Text>
              </Button>)}
              <If when={draft()?.execution.mode === 'count'}><View style={{ width: 96 }}><Field label={t('Run count', '执行次数', '執行次數', '실행 횟수')} value={countInput()} disabled={editingLocked()} onChange={changeCount} /></View></If>
            </View>
            <View style={row}>
              <If when={recording()}><Text style={badge}>{feedback()?.label ?? '●'}</Text></If>
              <Command icon={recording() ? 'CircleStop' : 'RefreshCw'} label={recording() ? t('Stop recording', '停止录制', '停止錄製', '녹화 중지') : t('Record steps', '录制步骤', '錄製步驟', '단계 녹화')}
                primary={recording()} disabled={editingLocked() || capturing()} onPress={() => void (recording() ? stopRecording() : startRecording())} />
              <Command icon="Save" label={t('Save', '保存', '儲存', '저장')} primary disabled={!canSave()} onPress={() => void saveDraft()} />
            </View>
          </View>
        </View>
        <View style={{ ...section, backgroundColor: '#050505', flexWrap: 'nowrap' }}>
          {cell(t('NO.', '序号', '序號', '번호'), 1, true)}
          {cell(t('ACTION', '操作', '操作', '동작'), 3, true)}
          <Text style={{ ...small, width: 145 }}>{t('WAIT AFTER ACTION', '操作后等待', '操作後等待', '동작 후 대기')}</Text>
          <Text style={{ ...small, width: 88 }}>{t('MODE', '模式', '模式', '모드')}</Text>
          <If when={!narrow()}><View style={{ width: 170 }} /></If>
        </View>
        <If when={invalidCount()}><Caption color="#e8ab91" value={t('Run count must be between 1 and 10,000.', '执行次数须为 1 至 10,000。', '執行次數須為 1 至 10,000。', '실행 횟수는 1~10,000이어야 합니다.')} /></If>
        <If when={invalidWait()}><Caption color="#e8ab91" value={t('Wait must be a number between 0 and 60 seconds.', '等待时间须为 0 至 60 秒。', '等待時間須為 0 至 60 秒。', '대기 시간은 0~60초여야 합니다.')} /></If>
        <If when={!draft()?.steps.length}><View style={{ alignItems: 'center', padding: 54, gap: 10 }}>
          <Icon name="ListChecks" size={24} />
          <Text style={heading}>{t('No actions recorded', '还没有录制操作', '還沒有錄製操作', '녹화된 동작이 없습니다')}</Text>
          <Text style={small}>{t('Start recording, then press the keyboard or controller actions you want to replay.', '开始录制，再按下希望重复执行的键盘或手柄操作。', '開始錄製，再按下希望重複執行的鍵盤或手柄操作。', '녹화를 시작한 뒤 반복할 키보드 또는 컨트롤러 동작을 입력하세요.')}</Text>
        </View></If>
        {(draft()?.steps ?? []).map((step, index) => <View style={{ ...row, paddingHorizontal: 16, paddingVertical: 8, borderTopWidth: 1, borderColor: '#282828' }}>
          {cell(String(index + 1).padStart(2, '0'), 1)}
          {cell(deviceName(step.action.device) + ' · ' + step.action.label, 3)}
          <View style={{ width: 145 }}><Field label={t('Wait after action: ', '操作后等待：', '操作後等待：', '동작 후 대기: ') + (index + 1)}
            value={waitInputs()[step.id] ?? formatWait(step.waitAfterMs)} disabled={editingLocked() || recording()} onChange={value => changeWait(step.id, value)} /></View>
          <Caption value={t('sec', '秒', '秒', '초') + ' · ' + t('Click', '点击', '點擊', '클릭')} />
          <Action label={t('Duplicate step', '复制步骤', '複製步驟', '단계 복제')} accessibilityLabel={t('Duplicate step ', '复制步骤 ', '複製步驟 ', '단계 복제 ') + (index + 1)} disabled={editingLocked() || recording() || (draft()?.steps.length ?? 0) >= 500}
            onPress={() => { const current = draft(); if (current) updateDraft({ steps: [...current.steps, { ...step, id: createId(), action: { ...step.action } }] }) }} />
          <Action label={t('Remove step', '删除步骤', '刪除步驟', '단계 삭제')} accessibilityLabel={t('Remove step ', '删除步骤 ', '刪除步驟 ', '단계 삭제 ') + (index + 1)} disabled={editingLocked() || recording()}
            onPress={() => { const current = draft(); if (current) updateDraft({ steps: current.steps.filter(item => item.id !== step.id) }) }} />
        </View>)}
      </View>
    </If>
    <If when={!!state() && !!notice()}><Caption value={notice()} color="#e0b896" /></If>
    </View>
    </Scroll>
    <If when={setupOpen() && state()}><MacroControllerSetup t={t} status={state()!.virtualGamepad} locked={editingLocked()} notice={notice()}
      onToggle={enabled => void command('setVirtualGamepadEnabled', enabled)} onReconnect={() => void command('reconnectVirtualGamepad')}
      onInstall={() => void installDriver()} onClose={() => setupOpen.set(false)} /></If>
    <If when={draft()}>
      <If when={!!editingPanel()}>
        <Dialog open role="dialog" animation="none" accessibilityLabel={editingPanel() === 'device' ? editDevice : editTrigger} style={dialog}
          backdropStyle={{ backgroundColor: '#000000bd' }} closeOnBackdropPress={!capturing()} onOpenChange={({ open }) => { if (!open) closePanel() }}>
          <View style={{ ...card, width: '100%', maxWidth: 520, borderColor: '#353535', gap: 18 }}>
            <View style={row}><View style={{ flex: 1, gap: 4 }}><Text style={{ ...small, color: '#8eb59a' }}>{t('Edit Key Sprite', '编辑按键精灵', '編輯按鍵精靈', '키 스프라이트 편집')}</Text>
              <Text style={title}>{editingPanel() === 'device' ? deviceTitle : triggerTitle}</Text></View>
              <Command compact icon="X" label={t('Close', '关闭', '關閉', '닫기')} disabled={editingLocked()} onPress={closePanel} />
            </View>
            <If when={editingPanel() === 'device'}>
              {(['keyboard', 'controller'] as const).map(mode => <Button accessibilityLabel={deviceName(mode)}
                selected={draft()?.inputMode === mode} disabled={editingLocked()} focusVisibleStyle={focusRing} onPress={() => changeMode(mode)}
                style={{ ...row, borderRadius: 10, padding: 14, borderWidth: 1, borderColor: draft()?.inputMode === mode ? '#446c50' : '#343434', backgroundColor: draft()?.inputMode === mode ? '#122219' : '#090909' }}>
                <Icon name={mode === 'keyboard' ? 'Keyboard' : 'Gamepad2'} size={20} />
                <Text style={{ ...heading, flex: 1 }}>{deviceName(mode)}</Text>
                <If when={draft()?.inputMode === mode}><Text style={badge}>{t('Selected', '已选择', '已選擇', '선택됨')}</Text></If>
              </Button>)}
              <Text style={small}>{t('Changing the device clears the trigger.', '更换设备后会清除触发键。', '更換裝置後會清除觸發鍵。', '장치를 변경하면 트리거가 지워집니다.')}</Text>
            </If>
            <If when={editingPanel() === 'trigger'}>
              <Action label={draft()?.trigger ? deviceName(draft()!.trigger!.device) + ' · ' + draft()!.trigger!.label : t('Press to set trigger', '点击后按下触发键', '點擊後按下觸發鍵', '눌러서 트리거 키 설정')}
                accessibilityLabel={t('Set trigger key', '设置触发键', '設定觸發鍵', '트리거 키 설정')} disabled={editingLocked() || recording() || capturing()} onPress={() => void captureTrigger()} />
              <If when={capturing()}><View style={row}><Caption value={t('Press a key…', '请按下按键……', '請按下按鍵……', '키를 눌러 주세요…')} />
                <Action label={t('Cancel trigger capture', '取消监听触发键', '取消監聽觸發鍵', '트리거 감지 취소')} disabled={editingLocked()} onPress={() => void cancelCapture()} /></View></If>
              <If when={draft()?.inputMode === 'controller'}><Caption value={state()?.virtualGamepad.message ?? ''} /></If>
              <If when={!!notice()}><Text style={small}>{notice()}</Text></If>
            </If>
            <View style={{ ...row, justifyContent: 'flex-end' }}>
              <If when={draft()?.inputMode === 'controller'}><Action label={t('Open controller setup', '打开手柄设置', '開啟手柄設定', '컨트롤러 설정 열기')} disabled={editingLocked() || capturing()} onPress={() => { closePanel(); setupOpen.set(true) }} /></If>
              <Action label={t('Done', '完成', '完成', '완료')} disabled={editingLocked()} onPress={closePanel} />
            </View>
          </View>
        </Dialog>
      </If>
      <If when={confirmBack()}>
        <Dialog open role="dialog" animation="none" style={dialog} accessibilityLabel={t('Unsaved changes', '未保存修改', '未儲存修改', '저장되지 않은 변경')}
          backdropStyle={{ backgroundColor: '#000000bd' }} closeOnBackdropPress={false} onOpenChange={({open}) => { if (!open) confirmBack.set(false) }}>
          <View style={{ ...card, width: '100%', maxWidth: 510, padding: 24 }}>
            <Text style={heading}>{t('Save before leaving?', '离开前要保存吗？', '離開前要儲存嗎？', '나가기 전에 저장할까요?')}</Text>
            <Caption value={t('This key sprite has changes that have not been saved yet.', '这个按键精灵还有未保存的修改。', '這個按鍵精靈還有未儲存的修改。', '이 키 스프라이트에 저장되지 않은 변경 사항이 있습니다.')} />
            <View style={row}>
              <Action label={t('Leave without saving', '直接后退', '直接後退', '저장하지 않고 나가기')} disabled={editingLocked()} onPress={() => void leaveDraft()} />
              <Action label={t('Cancel', '取消', '取消', '취소')} disabled={editingLocked()} onPress={() => confirmBack.set(false)} />
              <Action label={t('Save and leave', '保存并后退', '儲存並後退', '저장하고 나가기')} selected disabled={!canSave()} onPress={() => void saveDraft()} />
            </View>
            <If when={recording() || capturing()}><Caption value={t('Stop recording or cancel trigger capture before saving.', '保存前请停止录制或取消触发键监听。', '儲存前請停止錄製或取消觸發鍵監聽。', '저장하기 전에 녹화 또는 트리거 감지를 중지하세요.')} /></If>
            <If when={!!notice()}><Caption value={notice()} color="#e0b896" /></If>
          </View>
        </Dialog>
      </If>
    </If>
  </>
}
