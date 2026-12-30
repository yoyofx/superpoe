import { controllerStatusText, inputLabel } from '@/i18n/inputLabels'
import { cleanup, computed, effect, host, Scroll, signal, Text, View } from 'nsh'
import type { MacroDefinition, MacroInputFeedback, MacroInputMode, MacroState, MacroStep, MacroTrigger } from '@/types/macro'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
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
    ? t('input.keyboard') : t('input.controller')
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
      notice.set(t('input.triggerDetected'))
    } else if (!trigger) notice.set(t('input.triggerDetectionEnded'))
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
    editMacro({ id: createId(), name: t('input.quickActionPrefix') + (current.macros.length + 1),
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
    notice.set(t('input.listeningForAnInputProgress'))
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
      if (!next.error && recording()) notice.set(t('input.recordingInputStepsProgress'))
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
      if (!result.error) notice.set(t('input.recordingStopped'))
    }
  }

  async function saveDraft() {
    const current = draft()
    if (!current || editingLocked() || recording() || capturing() || invalidWait() || invalidCount() || !current.name.trim() || current.steps.length > 500) return
    const result = await command('save', current)
    if (result) {
      draft.set(null)
      confirmBack.set(false)
      if (!result.error) notice.set(t('common.saved'))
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
      if (!disposed) notice.set(message || t('input.completeTheInstallerThenReconnect'))
    } catch (error) {
      if (!disposed) notice.set(error instanceof Error ? error.message : String(error))
    } finally {
      if (!disposed) busy.set(false)
    }
  }

  const iconBox = (name: string) => <View style={{ width: 42, height: 42, borderRadius: 10, borderWidth: 1, borderColor: '#414141', backgroundColor: '#1c1c1c', alignItems: 'center', justifyContent: 'center' }}><Icon name={name} size={20} /></View>
  const menuItem = { ...row, padding: 9, borderRadius: 6 } as const
  const highlight = { backgroundColor: '#282828' }
  const running = (macro: MacroDefinition) => !!state()?.runningMacroIds.includes(macro.id)
  function status(macro: MacroDefinition) {
    if (!state()?.globalEnabled || !macro.enabled) return t('input.disabled')
    if (state()?.pausedMacroIds.includes(macro.id)) return t('input.paused')
    if (running(macro)) return t('input.running')
    if (!macro.steps.length) return t('input.setupNeeded')
    return macro.trigger ? t('input.configured') : t('input.manual')
  }

  function runAction(macro: MacroDefinition) {
    const needsPad = !state()?.virtualGamepad.connected && (macro.inputMode === 'controller' || macro.steps.some(step => step.action.device === 'controller'))
    const stop = running(macro)
    return <View tooltip={needsPad && !stop ? t('input.connectTheVirtualControllerFirst') : undefined}>
      <Command label={stop ? t('common.stop') : t('common.start')}
        accessibilityLabel={(stop ? t('input.stopSpriteLabel') : t('input.startSpriteLabel')) + macro.name}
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
    <If when={step < 4}><Text style={badge}>{nextStep() === step ? t('input.current')
      : step === 2 ? deviceName(draft()?.inputMode ?? 'keyboard') : step === 3 && !draft()?.trigger ? t('input.optional') : t('input.configured')}</Text></If>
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
  const canSave = () => !editingLocked() && !recording() && !capturing() && !invalidWait() && !invalidCount() && !!draft()?.name.trim()
  return <>
    <Scroll style={{ flex: 1, minHeight: 0 }} onLayout={({ bounds }) => narrow.set(bounds.size.width < 920)}
      contentStyle={{ flexGrow: 1, padding: narrow() ? 12 : 24, alignItems: 'center' }}>
    <View style={{ width: '100%', maxWidth: draft() ? 1160 : 1390, flexGrow: 1, gap: draft() ? 10 : 18 }}>
    <If when={!state()}>
      <View style={card}>
        <Caption value={notice() || t('input.loadingKeySpritesProgress')} />
        <If when={!!notice()}><Action label={t('common.retry')} disabled={editingLocked()} onPress={() => void command('getState')} /></If>
      </View>
    </If>
    <If when={state() && !draft()}>
      <View style={panel}>
        <View style={{ ...section, flexWrap: 'nowrap', paddingVertical: 14 }}>
          {iconBox('Keyboard')}
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={{ color: '#97bf9c', fontSize: 10 }}>{t('input.inputWorkspace')}</Text>
            <Text style={{ ...title, fontSize: 18 }}>{t('input.keySprites')}</Text>
            <Text style={small}>{t('input.manageKeyboardAndControllerActionsFromOne')}</Text>
          </View>
          <Command icon="Plus" label={t('input.newSprite')} disabled={editingLocked()} onPress={newMacro} />
        </View>
        <View style={{ ...row, padding: 10 }}>
          <Toggle on={!!state()?.globalEnabled}
            label={state()?.globalEnabled ? t('common.keySpritesEnabled') : t('common.keySpritesDisabled')}
            hint={state()?.globalEnabled ? t('input.globalSwitch') : t('input.step1EnableToStart')}
            press={() => void command('toggleGlobalEnabled')} />
          <Toggle icon="ShieldCheck" on={!!state()?.gameOnly}
            label={state()?.gameOnly ? t('input.onlyInGame') : t('input.allWindows')}
            hint={state()?.gameOnly ? t('input.pauseOutsideTheGame') : t('input.executionScope')} press={() => void command('setGameOnly', !state()?.gameOnly)} />
          <AutoPotionPanel t={t} locked={editingLocked()} gamepadConnected={!!state()?.virtualGamepad.connected} />
          <View style={row}>
            <Toggle icon="Gamepad2" on={!!state()?.virtualGamepad.enabled}
              accessibilityLabel={state()?.virtualGamepad.enabled ? t('input.disableVirtualController') : t('input.enableVirtualController')}
              label={state()?.virtualGamepad.enabled ? t('input.virtualControllerEnabled') : t('input.virtualControllerDisabled')}
              hint={state()?.virtualGamepad.xInputIndex != null ? t('input.xboxController', { number: state()!.virtualGamepad.xInputIndex! + 1 }) : t('input.controllerConnection')}
              press={() => { if (state()?.virtualGamepad.enabled) void command('setVirtualGamepadEnabled', false); else setupOpen.set(true) }} />
            <Command compact icon="SlidersHorizontal" label={t('input.openControllerSetup')} disabled={editingLocked()} onPress={() => setupOpen.set(true)} />
          </View>
          <If when={!!state()?.runningMacroIds.length}><Action label={t('input.stopAllSprites')} disabled={editingLocked()} onPress={() => void command('stopAll')} /></If>
        </View>
      </View>
      <View style={{ ...panel, flexGrow: 1, minHeight: 390, overflow: 'hidden', backgroundImage: 'linear-gradient(#121212, #030303, #010101)' }}>
        <View style={section}>
          <Text style={title}>{t('input.myKeySprites')}</Text>
          <Text style={small}>{state()?.macros.length ?? 0}</Text>
          <If when={!narrow()}><Text style={small}>{t('input.clickARowToEditTheSprite')}</Text></If>
          <View style={{ flexGrow: 1 }} />
          <View style={{ flexDirection: 'row' }}>
            {summaryCount(state()?.macros.length ?? 0, t('input.sprites'))}
            {summaryCount(state()?.macros.filter(m => m.steps.length).length ?? 0, t('input.configured'))}
            {summaryCount(state()?.macros.filter(m => m.enabled).length ?? 0, t('common.enabled'))}
          </View>
        </View>
        <If when={!!state()?.pausedMacroIds.length}><View style={section}><Caption value={t('input.waitingForTheGameWindowExecutionWillResume')} color="#e0b896" /></View></If>
        <If when={!narrow()}><View style={{ ...section, flexWrap: 'nowrap', height: 48, backgroundColor: '#050505' }}>
          {cell(t('input.sprite'), 3, true)}
          {cell(t('input.trigger'), 1.7, true)}
          {cell(t('input.device'), 1.4, true)}
          {cell(t('input.steps'), 1, true)}
          {cell(t('input.execution'), 1.7, true)}
          {cell(t('common.status'), 1.3, true)}
          <View style={{ width: 124 }} />
        </View></If>
        <If when={!state()?.macros.length}>
          <View style={{ alignItems: 'center', padding: 56, gap: 12 }}>
            <Icon name="Keyboard" size={28} /><Text style={heading}>{t('input.noKeySpritesYet')}</Text>
            <Text style={small}>{t('input.createOneToRecordAKeyboardOrControllerSequence')}</Text>
            <Command icon="Plus" label={t('input.createSprite')} disabled={editingLocked()} onPress={newMacro} />
          </View>
        </If>
        {(state()?.macros ?? []).map(macro => <View style={section}>
          <Button accessibilityLabel={t('input.openPrefix') + macro.name} disabled={editingLocked()} onPress={() => editMacro(macro)}
            style={{ ...row, flex: 1, minWidth: narrow() ? 320 : 500, paddingVertical: 9 }} hoverStyle={{ backgroundColor: '#1a1a1a' }} focusVisibleStyle={focusRing}>
            {cell(macro.name, 3)}{cell(inputLabel(t, macro.trigger) || '—', 1.7)}{cell(deviceName(macro.inputMode), 1.4)}{cell(String(macro.steps.length), 1)}
            {cell(macro.execution.mode === 'continuous' ? t('input.continuous') : macro.execution.count + ' ' + t('input.runs'), 1.7)}
            {cell(status(macro), 1.3)}
          </Button>
          <View style={{ ...row, width: 124, justifyContent: 'flex-end' }}>
            {runAction(macro)}
            <Menu align="end" offset={4} popupStyle={{ width: 198, padding: 4, borderRadius: 8, borderWidth: 1, borderColor: '#383838', backgroundColor: '#101010' }}
              trigger={<Button accessibilityLabel={t('input.moreActionsLabel') + macro.name} disabled={editingLocked()}
                style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 8 }} hoverStyle={highlight} focusVisibleStyle={focusRing}>
                <Text style={{ fontSize: 16, color: '#eeeeee' }}>⋯</Text>
              </Button>}>
              <If when={running(macro)}><MenuItem style={menuItem} hoverStyle={highlight} focusVisibleStyle={focusRing}
                accessibilityLabel={t('input.stopExecutionLabel') + macro.name} onSelect={() => void command('stop', macro.id)}>
                <Icon name="CircleStop" /><Text style={small}>{t('input.stopExecution')}</Text>
              </MenuItem></If>
              <MenuItem style={menuItem} hoverStyle={highlight} focusVisibleStyle={focusRing}
                accessibilityLabel={(macro.enabled ? t('input.disableSpriteLabel') : t('input.enableSpriteLabel')) + macro.name}
                onSelect={() => void command('save', { ...macro, enabled: !macro.enabled })}>
                {switchPill(macro.enabled, false)}<Text style={small}>{macro.enabled ? t('input.disableSprite') : t('input.enableSprite')}</Text>
              </MenuItem>
              <MenuItem style={menuItem} hoverStyle={highlight} focusVisibleStyle={focusRing}
                accessibilityLabel={t('input.deleteSpriteLabel') + macro.name} onSelect={() => deleteId.set(macro.id)}>
                <Icon name="Trash2" /><Text style={{ ...small, color: '#e8ab91' }}>{t('input.deleteSprite')}</Text>
              </MenuItem>
            </Menu>
          </View>
          <If when={deleteId() === macro.id}><View style={row}>
            <Caption color="#e8ab91" value={t('input.deleteThisKeySprite')} />
            <Action label={t('input.confirmDeleteSprite')} disabled={editingLocked()} onPress={() => { void command('delete', macro.id).then(result => { if (result) deleteId.set(null) }) }} />
            <Action label={t('common.cancelDeletion')} disabled={editingLocked()} onPress={() => deleteId.set(null)} />
          </View></If>
        </View>)}
      </View>
    </If>

    <If when={draft()}>
      <View style={{ ...row, alignItems: 'stretch', flexDirection: narrow() ? 'column' : 'row' }}>
        <View style={{ ...stepCard, flexBasis: narrow() ? 120 : 225, borderColor: nextStep() === 1 ? '#407456' : '#313131' }}>
          {flowTitle(1, t('input.spriteName'), t('input.enterTheNameDirectly'))}
          <Field label={t('input.spriteName')} value={draft()?.name ?? ''} disabled={editingLocked() || recording() || capturing()} onChange={value => updateDraft({ name: value.slice(0, 128) })} />
        </View>
        <If when={!narrow()}><View style={{ justifyContent: 'center' }}><Text style={{ fontSize: 19, color: '#60896f' }}>→</Text></View></If>
        <Button accessibilityLabel={t('input.editInputDevice')} disabled={editingLocked() || recording()} onPress={() => editingPanel.set('device')}
          style={{ ...stepCard, flexBasis: narrow() ? 120 : 225 }} hoverStyle={{ borderColor: '#607a6c' }} focusVisibleStyle={focusRing}>
          {flowTitle(2, t('input.inputDevice'), t('input.clickTheCardToEdit'))}
          <View style={row}>
            <Icon name={draft()?.inputMode === 'keyboard' ? 'Keyboard' : 'Gamepad2'} size={22} />
            <View style={{ gap: 4 }}><Text style={title}>{deviceName(draft()?.inputMode ?? 'keyboard')}</Text>
              <Text style={small}>{draft()?.inputMode === 'keyboard' ? t('input.keyboardInput') : t('input.controllerInput')}</Text>
            </View>
          </View>
        </Button>
        <If when={!narrow()}><View style={{ justifyContent: 'center' }}><Text style={{ fontSize: 19, color: '#60896f' }}>→</Text></View></If>
        <Button accessibilityLabel={t('input.editTriggerKey')} disabled={editingLocked() || recording()} onPress={() => editingPanel.set('trigger')}
          style={{ ...stepCard, flexBasis: narrow() ? 120 : 225 }} hoverStyle={{ borderColor: '#607a6c' }} focusVisibleStyle={focusRing}>
          {flowTitle(3, t('input.triggerKey'), t('input.optionalForManualStarts'))}
          <View style={{ gap: 4 }}><Text style={title}>{inputLabel(t, draft()?.trigger) || t('input.notSet')}</Text>
            <Text style={small}>{draft()?.inputMode === 'controller' ? t('input.controllerTrigger') : t('input.keyboardTrigger')}</Text>
          </View>
        </Button>
      </View>
      <View style={{ alignItems: 'center' }}><Text style={{ fontSize: 19, color: '#60896f' }}>↓</Text></View>
      <If when={draft() && running(draft()!)}><View style={row}>
        <Caption value={state()?.pausedMacroIds.includes(draft()!.id) ? t('input.waitingForTheGameWindowExecutionWillResume') : status(draft()!)} />
        {runAction(draft()!)}
      </View></If>
      <View style={{ ...card, padding: 0, overflow: 'hidden', minHeight: 370, borderColor: nextStep() === 4 ? '#407456' : '#313131' }}>
        <View style={{ ...section, justifyContent: 'space-between', backgroundImage: 'linear-gradient(#1c1c1c, #090909)' }}>
          <View style={{ flexGrow: 1, minWidth: 220 }}>
            {flowTitle(4, t('input.actionSequenceAndExecution'),
              (draft()?.steps.length ?? 0) + ' ' + t('input.stepsSuffix'))}
          </View>
          <View style={{ gap: 8, alignItems: 'flex-end' }}>
            <View style={row}>
              {(['count', 'continuous'] as const).map(mode => <Button
                accessibilityLabel={mode === 'count' ? t('input.runCountMode') : t('input.continuous')}
                disabled={editingLocked()} selected={draft()?.execution.mode === mode} focusVisibleStyle={focusRing}
                onPress={() => updateDraft({ execution: { ...draft()!.execution, mode } })}
                style={{ minWidth: 160, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 5, borderWidth: 1, gap: 2,
                  borderColor: draft()?.execution.mode === mode ? '#386049' : '#222222', backgroundColor: draft()?.execution.mode === mode ? '#122219' : '#060606' }}>
                <Text style={{ fontSize: 12, color: '#eeeeee' }}>{mode === 'count' ? t('input.runByCount') : t('input.continuous')}</Text>
                <Text style={{ ...small, fontSize: 10 }}>{mode === 'count' ? t('input.fixedRuns') : t('input.repeatUntilStopped')}</Text>
              </Button>)}
              <If when={draft()?.execution.mode === 'count'}><View style={{ width: 96 }}><Field label={t('input.runCount')} value={countInput()} disabled={editingLocked()} onChange={changeCount} /></View></If>
            </View>
            <View style={row}>
              <If when={recording()}><Text style={badge}>{inputLabel(t, feedback()) ?? '●'}</Text></If>
              <Command icon={recording() ? 'CircleStop' : 'RefreshCw'} label={recording() ? t('input.stopRecording') : t('input.recordSteps')}
                primary={recording()} disabled={editingLocked() || capturing()} onPress={() => void (recording() ? stopRecording() : startRecording())} />
              <Command icon="Save" label={t('save.save')} primary disabled={!canSave()} onPress={() => void saveDraft()} />
            </View>
          </View>
        </View>
        <View style={{ ...section, backgroundColor: '#050505', flexWrap: 'nowrap' }}>
          {cell(t('input.no'), 1, true)}
          {cell(t('input.action'), 3, true)}
          <Text style={{ ...small, width: 145 }}>{t('input.waitAfterAction')}</Text>
          <Text style={{ ...small, width: 88 }}>{t('input.mode')}</Text>
          <If when={!narrow()}><View style={{ width: 170 }} /></If>
        </View>
        <If when={invalidCount()}><Caption color="#e8ab91" value={t('input.runCountMustBeBetween1And10000')} /></If>
        <If when={invalidWait()}><Caption color="#e8ab91" value={t('input.waitMustBeANumberBetween0And60Seconds')} /></If>
        <If when={!draft()?.steps.length}><View style={{ alignItems: 'center', padding: 54, gap: 10 }}>
          <Icon name="ListChecks" size={24} />
          <Text style={heading}>{t('input.noActionsRecorded')}</Text>
          <Text style={small}>{t('input.startRecordingThenPressTheKeyboardOr')}</Text>
        </View></If>
        {(draft()?.steps ?? []).map((step, index) => <View style={{ ...row, paddingHorizontal: 16, paddingVertical: 8, borderTopWidth: 1, borderColor: '#282828' }}>
          {cell(String(index + 1).padStart(2, '0'), 1)}
          {cell(deviceName(step.action.device) + ' · ' + inputLabel(t, step.action), 3)}
          <View style={{ width: 145 }}><Field label={t('input.waitAfterActionLabel') + (index + 1)}
            value={waitInputs()[step.id] ?? formatWait(step.waitAfterMs)} disabled={editingLocked() || recording()} onChange={value => changeWait(step.id, value)} /></View>
          <Caption value={t('input.sec') + ' · ' + t('input.click')} />
          <Action label={t('input.duplicateStep')} accessibilityLabel={t('input.duplicateStepPrefix') + (index + 1)} disabled={editingLocked() || recording() || (draft()?.steps.length ?? 0) >= 500}
            onPress={() => { const current = draft(); if (current) updateDraft({ steps: [...current.steps, { ...step, id: createId(), action: { ...step.action } }] }) }} />
          <Action label={t('input.removeStep')} accessibilityLabel={t('input.removeStepPrefix') + (index + 1)} disabled={editingLocked() || recording()}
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
        <Dialog open role="dialog" animation="none" accessibilityLabel={editingPanel() === 'device' ? t('input.editInputDevice') : t('input.editTriggerKey')} style={dialog}
          backdropStyle={{ backgroundColor: '#000000bd' }} closeOnBackdropPress={!capturing()} onOpenChange={({ open }) => { if (!open) closePanel() }}>
          <View style={{ ...card, width: '100%', maxWidth: 520, borderColor: '#353535', gap: 18 }}>
            <View style={row}><View style={{ flex: 1, gap: 4 }}><Text style={{ ...small, color: '#8eb59a' }}>{t('common.editKeySprite')}</Text>
              <Text style={title}>{editingPanel() === 'device' ? t('input.inputDevice') : t('input.triggerKey')}</Text></View>
              <Command compact icon="X" label={t('common.close')} disabled={editingLocked()} onPress={closePanel} />
            </View>
            <If when={editingPanel() === 'device'}>
              {(['keyboard', 'controller'] as const).map(mode => <Button accessibilityLabel={deviceName(mode)}
                selected={draft()?.inputMode === mode} disabled={editingLocked()} focusVisibleStyle={focusRing} onPress={() => changeMode(mode)}
                style={{ ...row, borderRadius: 10, padding: 14, borderWidth: 1, borderColor: draft()?.inputMode === mode ? '#446c50' : '#343434', backgroundColor: draft()?.inputMode === mode ? '#122219' : '#090909' }}>
                <Icon name={mode === 'keyboard' ? 'Keyboard' : 'Gamepad2'} size={20} />
                <Text style={{ ...heading, flex: 1 }}>{deviceName(mode)}</Text>
                <If when={draft()?.inputMode === mode}><Text style={badge}>{t('input.selected')}</Text></If>
              </Button>)}
              <Text style={small}>{t('input.changingTheDeviceClearsTheTrigger')}</Text>
            </If>
            <If when={editingPanel() === 'trigger'}>
              <Action label={draft()?.trigger ? deviceName(draft()!.trigger!.device) + ' · ' + inputLabel(t, draft()!.trigger) : t('input.pressToSetTrigger')}
                accessibilityLabel={t('input.setTriggerKey')} disabled={editingLocked() || recording() || capturing()} onPress={() => void captureTrigger()} />
              <If when={capturing()}><View style={row}><Caption value={t('input.pressAKeyProgress')} />
                <Action label={t('input.cancelTriggerCapture')} disabled={editingLocked()} onPress={() => void cancelCapture()} /></View></If>
              <If when={draft()?.inputMode === 'controller'}><Caption value={state() ? controllerStatusText(t, state()!.virtualGamepad) : ''} /></If>
              <If when={!!notice()}><Text style={small}>{notice()}</Text></If>
            </If>
            <View style={{ ...row, justifyContent: 'flex-end' }}>
              <If when={draft()?.inputMode === 'controller'}><Action label={t('input.openControllerSetup')} disabled={editingLocked() || capturing()} onPress={() => { closePanel(); setupOpen.set(true) }} /></If>
              <Action label={t('common.done')} disabled={editingLocked()} onPress={closePanel} />
            </View>
          </View>
        </Dialog>
      </If>
      <If when={confirmBack()}>
        <Dialog open role="dialog" animation="none" style={dialog} accessibilityLabel={t('input.unsavedChanges')}
          backdropStyle={{ backgroundColor: '#000000bd' }} closeOnBackdropPress={false} onOpenChange={({open}) => { if (!open) confirmBack.set(false) }}>
          <View style={{ ...card, width: '100%', maxWidth: 510, padding: 24 }}>
            <Text style={heading}>{t('input.saveBeforeLeaving')}</Text>
            <Caption value={t('input.thisKeySpriteHasChangesThatHaveNotBeenSavedYet')} />
            <View style={row}>
              <Action label={t('input.leaveWithoutSaving')} disabled={editingLocked()} onPress={() => void leaveDraft()} />
              <Action label={t('common.cancel')} disabled={editingLocked()} onPress={() => confirmBack.set(false)} />
              <Action label={t('input.saveAndLeave')} selected disabled={!canSave()} onPress={() => void saveDraft()} />
            </View>
            <If when={recording() || capturing()}><Caption value={t('input.stopRecordingOrCancelTriggerCaptureBeforeSaving')} /></If>
            <If when={!!notice()}><Caption value={notice()} color="#e0b896" /></If>
          </View>
        </Dialog>
      </If>
    </If>
  </>
}
