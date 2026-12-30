import { defaultPotionBinding, inputLabel, potionStatusText } from '@/i18n/inputLabels'
import { cleanup, host, Scroll, signal, Text, View } from 'nsh'
import { Button, Input, Menu, MenuItem } from 'nsh/base'
import type { AutoPotionBinding, AutoPotionResourceConfig, AutoPotionResourceKey, AutoPotionState } from '@/types/autoPotion'
import type { MacroInputMode } from '@/types/macro'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { InterfaceDialog as Dialog } from './interfaceScale'
import { Command, Icon, focusRing } from './WorkbenchShell'

type Capture = { resource: AutoPotionResourceKey; mode: MacroInputMode; id: number }
type Drafts = Record<AutoPotionResourceKey, string>
type Dirty = Record<AutoPotionResourceKey, boolean>
const field = { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, height: 32, borderWidth: 1, borderRadius: 9, borderColor: '#303030', backgroundColor: '#060606' } as const
const fieldLabel = { color: '#999999', fontSize: 10 } as const
const deviceModes: MacroInputMode[] = ['keyboard', 'controller']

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
    ? t('input.keyboard') : t('input.controller')
  const statusLabel = () => !state() ? t('input.loadingSettings')
    : !active() ? t('input.disabled')
      : state()?.status === 'connected' ? t('input.readingResources')
        : state()?.status === 'process-access' || state()?.status === 'game-version'
          ? t('input.needsAttention')
          : t('input.waitingForGame')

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
      notice.set(t('input.noInputDetected'))
      return
    }
    const current = state()?.config[request.resource]
    if (!current) return
    void command('updateResource', { ...current, binding }, request.resource, true).then(next => {
      if (next && !disposed) notice.set(t('input.bindingSaved'))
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
    await command('updateResource', { ...current, binding: mode === 'controller' ? defaultPotionBinding(resource) : null }, resource)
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
    notice.set(t('input.capturePrompt'))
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
    const label = life ? t('stats.life') : t('stats.mana')
    const config = () => state()?.config[resource]
    const mode = () => config()?.binding?.device ?? 'keyboard'
    const reading = () => state()?.snapshot?.[resource]
    const bindingLabel = () => capture()?.resource === resource ? t('input.listeningProgress')
      : config()?.binding ? deviceName(mode()) + ' · ' + inputLabel(t, config()!.binding) : t('input.setKey')
    return <View role="group" accessibilityLabel={label} style={{ flexGrow: 1, flexBasis: 315, minWidth: 0, padding: 13, gap: 10,
      borderWidth: 1, borderRadius: 14, borderColor: '#303030', backgroundColor: '#090909' }}>
      <View style={{ ...row, flexWrap: 'nowrap' }}>
        <View style={{ width: 34, height: 34, borderWidth: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
          borderColor: life ? '#573c3d' : '#384b5d', backgroundColor: life ? '#291719' : '#17212b' }}><Icon name={life ? 'HeartPulse' : 'Droplets'} size={17} /></View>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}><Text style={{ color: '#eeeeee', fontSize: 14 }}>{label}</Text>
          <Text style={{ color: '#999999', fontSize: 11 }}>{reading() ? reading()!.current.toLocaleString() + ' / ' + reading()!.maximum.toLocaleString()
            : t('input.waitingForGameData')}</Text></View>
        <Text style={{ color: life ? '#e4aaaa' : '#a7c8e9', fontSize: 20 }}>{reading() ? reading()!.percent + '%' : '—'}</Text>
      </View>
      <View style={{ ...row, alignItems: 'flex-end', gap: 7 }}>
        <View style={{ flexGrow: 1, flexBasis: 90, gap: 5 }}>
          <Text style={fieldLabel}>{t('input.useAtOrBelow')}</Text>
          <View style={field}>
            <Input accessibilityLabel={life ? t('input.lifeThreshold') : t('input.manaThreshold')}
              value={drafts()[resource]} disabled={editingBlocked() || !state()} onChange={({ value }) => changeDraft(resource, value)}
              onBlur={() => void saveThreshold(resource)} onSubmit={() => void saveThreshold(resource)}
              style={{ flex: 1, height: 30, color: '#eeeeee', fontSize: 12 }} />
            <Text style={fieldLabel}>%</Text>
          </View>
        </View>
        <View style={{ flexGrow: 1, flexBasis: 94, gap: 5 }}>
          <Text style={fieldLabel}>{t('input.input')}</Text>
          <Menu align="start" offset={3} popupStyle={{ width: 120, padding: 4, borderRadius: 8, borderWidth: 1, borderColor: '#383838', backgroundColor: '#101010' }}
            trigger={<Button accessibilityLabel={label + ' · ' + t('input.input')} disabled={editingBlocked() || !state()}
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
        <Button accessibilityLabel={life ? t('input.setLifeKey') : t('input.setManaKey')}
          disabled={editingBlocked() || !state()} onPress={() => void captureBinding(resource)} hoverStyle={{ borderColor: '#666666' }} focusVisibleStyle={focusRing}
          style={{ ...field, flexGrow: 2, flexBasis: 133, minWidth: 0, backgroundColor: '#111111' }}>
          <Icon name={mode() === 'keyboard' ? 'Keyboard' : 'Gamepad2'} size={13} />
          <Text style={{ flex: 1, numberOfLines: 1, color: '#d8d8d8', fontSize: 10 }}>{bindingLabel()}</Text>
        </Button>
      </View>
      <If when={dirty()[resource] && !validDraft(resource)}><Caption color="#e8ab91" value={t('input.enterAWholeNumberFrom1To100')} /></If>
      <If when={capture()?.resource === resource}><Action label={t('input.cancelKeyCapture')}
        disabled={props.locked || captureEnding()} onPress={() => void cancelCapture()} /></If>
      <If when={mode() === 'controller' && !props.gamepadConnected}><Text style={{ color: '#c9ae7f', fontSize: 10 }}>{t('input.connectTheVirtualControllerToSendThisInputTo')}</Text></If>
    </View>
  }

  function switchPill() {
    return <View style={{ width: 26, height: 14, padding: 2, borderRadius: 7, justifyContent: 'center', alignItems: active() ? 'flex-end' : 'flex-start',
      backgroundColor: active() ? '#6a3338' : '#343434' }}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: active() ? '#e2878d' : '#999999' }} /></View>
  }

  return <View style={{ gap: 6 }}>
    <View style={{ ...row, flexWrap: 'nowrap', gap: 6 }}>
      <Button accessibilityLabel={active() ? t('input.disableAutoPotion') : t('input.enableAutoPotion')}
        selected={active()} disabled={editingBlocked() || !state()} onPress={() => void toggle()} focusVisibleStyle={focusRing}
        hoverStyle={{ borderColor: '#80575a' }} style={{ flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 10, height: 42, minWidth: 190,
          borderWidth: 1, borderRadius: 7, borderColor: active() ? '#704649' : '#333333', backgroundColor: active() ? '#261719' : '#141414', opacity: editingBlocked() || !state() ? 0.5 : 1 }}>
        <View style={{ width: 24, height: 24, borderRadius: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: active() ? '#492226' : '#21191a' }}><Icon name="Activity" size={17} /></View>
        <View style={{ minWidth: 0, flexGrow: 1, gap: 2 }}><Text style={{ color: '#e8e8e8', fontSize: 12 }}>{active()
          ? t('input.autoPotionEnabled')
          : t('input.autoPotionDisabled')}</Text>
          <Text style={{ color: '#999999', fontSize: 10 }}>{statusLabel()}</Text></View>
        {switchPill()}
      </Button>
      <Command icon="Settings2" compact label={t('input.openAutoPotionSettings')}
        disabled={props.locked || busy()} onPress={() => { if (state()) notice.set(''); dialogOpen.set(true) }} />
    </View>
    <If when={!dialogOpen() && !!notice()}><Caption value={notice()} color="#e8ab91" /></If>
    <If when={dialogOpen()}>
      <Dialog open role="dialog" accessibilityLabel={t('input.autoPotionSettings')}
        animation="none" closeOnBackdropPress={!props.locked && !busy() && !captureEnding()} closeOnEscape={!props.locked && !busy() && !captureEnding()}
        onOpenChange={({ open }) => { if (!open) void requestClose() }} backdropStyle={{ backgroundColor: '#000000bb' }}
        style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: '100%', maxWidth: 820, maxHeight: '100%', borderWidth: 1, borderRadius: 18,
          borderColor: '#333333', backgroundColor: '#101010', overflow: 'hidden' }}>
          <View style={{ ...row, flexWrap: 'nowrap', padding: 16, borderBottomWidth: 1, borderColor: '#292929' }}>
            <View style={{ width: 40, height: 40, borderWidth: 1, borderRadius: 12, borderColor: '#3b5945', backgroundColor: '#1b3022', alignItems: 'center', justifyContent: 'center' }}><Icon name="Activity" size={20} /></View>
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}><Text style={{ color: '#888888', fontSize: 10 }}>{t('input.resourceAssist')}</Text>
              <Text style={{ color: '#eeeeee', fontSize: 17 }}>{t('input.autoPotion')}</Text>
              <Text style={{ color: '#999999', fontSize: 11 }}>{t('input.readLifeAndManaThenSendTheConfiguredInputAt')}</Text></View>
            <Button accessibilityLabel={active() ? t('input.disableAutoPotion') : t('input.enableAutoPotion')}
              selected={active()} disabled={editingBlocked() || !state()} onPress={() => void toggle()} focusVisibleStyle={focusRing}
              hoverStyle={{ borderColor: '#80575a' }} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 7,
                borderWidth: 1, borderRadius: 16, borderColor: active() ? '#704649' : '#3a3a3a', backgroundColor: active() ? '#261719' : '#171717', opacity: editingBlocked() || !state() ? 0.5 : 1 }}>
              <Icon name="Power" size={14} /><Text style={{ color: active() ? '#e3aaaa' : '#d0d0d0', fontSize: 12 }}>{active()
                ? t('input.enabled') : t('input.disabled')}</Text>
              {switchPill()}
            </Button>
            <Command icon="X" compact label={t('input.closeAutoPotionSettings')}
              disabled={props.locked || busy() || captureEnding()} onPress={() => void requestClose()} />
          </View>
          <Scroll style={{ flexShrink: 1 }} contentStyle={{ padding: 16, gap: 12 }}>
            <If when={state()} else={<View style={{ gap: 8 }}><Caption value={notice() || t('input.loadingSettingsProgress')} />
              <If when={!!notice()}><Action label={t('common.retry')} disabled={busy()} onPress={() => { notice.set(''); void command('getState') }} /></If></View>}>
              <View style={{ ...row, alignItems: 'stretch' }}>{resourceCard('life')}{resourceCard('mana')}</View>
              <View style={{ ...row, padding: 9, borderWidth: 1, borderRadius: 9, borderColor: state()?.status === 'connected' ? '#314e38' : '#303030', backgroundColor: '#090909' }}>
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: state()?.status === 'connected' ? '#71bd87' : active() ? '#c5a75f' : '#777777' }} />
                <Text style={{ flexGrow: 1, color: '#bbbbbb', fontSize: 11 }}>{state() ? potionStatusText(t, state()!) : ''}</Text>
                <If when={!!state()?.snapshot}><Text style={{ color: '#999999', fontSize: 11 }}>{t('input.updated') + ' ' + new Date(state()!.snapshot!.updatedAt).toLocaleTimeString()}</Text></If>
              </View>
            </If>
            <If when={!!notice() && !!state()}><Caption color="#e8ab91" value={notice()} /></If>
          </Scroll>
          <If when={confirmClose()}><View role="group" accessibilityLabel={t('input.unsavedThresholds')}
              style={{ gap: 8, padding: 12, borderWidth: 1, borderRadius: 10, borderColor: '#70583a', backgroundColor: '#1d1912' }}>
              <Text style={{ color: '#eeeeee', fontSize: 14 }}>{t('input.applyThresholdChangesBeforeClosing')}</Text>
              <View style={row}><Action label={t('input.discardChanges')} disabled={editingBlocked()} onPress={discardDrafts} />
                <Action label={t('common.cancel')} disabled={editingBlocked()} onPress={() => confirmClose.set(false)} />
                <Action label={t('input.applyAndClose')} selected
                  disabled={editingBlocked() || (dirty().life && !validDraft('life')) || (dirty().mana && !validDraft('mana'))} onPress={() => void saveAndClose()} /></View>
            </View></If>
        </View>
      </Dialog>
    </If>
  </View>
}
