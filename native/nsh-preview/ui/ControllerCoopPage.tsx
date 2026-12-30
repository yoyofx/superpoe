import { cleanup, computed, Scroll, signal, Text, View } from 'nsh'
import { Menu } from 'nsh/desktop'
import {
  center, demoNames, keys, players, routeCoopPreview, sampleMacros,
  type DemoMacro, type Mode, type PadInput, type Player, type Scenario, type Stick, type Target,
} from '@/engine/controllerCoopPreview'
import { Action, Caption, Field, row } from './controls'
import { Command, Icon, panel } from './WorkbenchShell'
import type { Translate } from '@/i18n/desktop'

const card = { ...panel, padding: 13, gap: 10 } as const
const heading = { color: '#f1f1f1', fontSize: 16, fontWeight: 600 } as const
const small = { color: '#aaaaaa', fontSize: 12 } as const
const active = '#9fdbb2'

function Pad(props: { input: PadInput; macro?: boolean; t: Translate }) {
  const pressed = computed(() => props.macro && !props.input.keys.includes('A') ? [...props.input.keys, 'A'] : props.input.keys)
  function stick(label: string, value: () => Stick, button: string) {
    return <View style={{ alignItems: 'center', gap: 3 }}>
      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: '#090909', borderWidth: 1,
        borderColor: pressed().includes(button) ? active : '#484848' }}>
        <View style={{ position: 'absolute', left: 10 + value()[0] * 9, top: 10 - value()[1] * 9, width: 14, height: 14,
          borderRadius: 7, backgroundColor: value() !== center || pressed().includes(button) ? active : '#555555' }} />
      </View>
      <Text style={{ ...small, fontSize: 10 }}>{label + ' ' + value().join(', ')}</Text>
    </View>
  }
  return <View style={{ gap: 7, alignItems: 'center', padding: 8, borderRadius: 12, backgroundColor: '#161616' }}>
    <View style={{ flexDirection: 'row', alignSelf: 'stretch', gap: 12 }}>
      {(['lt', 'rt'] as const).map(trigger => <View style={{ flex: 1, gap: 3 }}>
        <Text style={small}>{trigger.toUpperCase() + ' ' + props.input[trigger] + '%'}</Text>
        <View style={{ height: 3, borderRadius: 2, backgroundColor: '#383838' }}>
          <View style={{ height: 3, borderRadius: 2, backgroundColor: active, width: props.input[trigger] + '%' }} />
        </View>
      </View>)}
    </View>
    <View style={{ ...row, justifyContent: 'space-evenly', alignSelf: 'stretch' }}>
      {stick('LS', () => props.input.ls, 'L3')}
      {stick('RS', () => props.input.rs, 'R3')}
    </View>
    <View style={{ ...row, gap: 4, justifyContent: 'center', alignSelf: 'stretch' }}>
      {keys.map(key => <Text style={{ fontSize: 11, color: pressed().includes(key) ? active : '#828282',
        fontWeight: pressed().includes(key) ? 700 : 400 }}>{key}</Text>)}
    </View>
    <Text style={{ ...small, color: pressed().length ? active : '#888888' }}>{(pressed().join(' + ') || '—')
      + (props.macro ? props.t('input.macroSuffix') : '')}</Text>
  </View>
}

export function ControllerCoopPage({ t }: { t: Translate }) {
  const enabled = signal(true)
  const source = signal(true)
  const mode = signal<Mode>('both')
  const target = signal<Player>('A')
  const switchKey = signal('View')
  const scenario = signal<Scenario>('idle')
  const names = signal(demoNames)
  const reconnecting = signal<Player[]>([])
  const timers = new Map<Player, ReturnType<typeof setTimeout>>()
  cleanup(() => { for (const timer of timers.values()) clearTimeout(timer) })
  const confirmation = signal<{ player: Player; name: string; started: boolean } | null>(null)
  const passthrough = computed(() => confirmation()?.started ? confirmation()?.player : undefined)
  const preview = computed(() => routeCoopPreview({
    enabled: enabled(), source: source(), mode: mode(), target: target(), switchKey: switchKey(),
    scenario: scenario(), passthrough: passthrough(), reconnecting: reconnecting(),
  }))
  const macros = signal(sampleMacros)
  let nextId = 3
  const draft = signal<DemoMacro | null>(null)
  const playing = signal<{ id: number; players: readonly Player[] } | null>(null)
  const targetName = (key: Target) => key === 'both' ? 'A + B' : key === 'current' ? t('input.currentTarget') : key
  const cancel = () => t('common.cancel')
  const connected = () => t('common.connected')
  const connecting = () => t('input.connectingProgress')
  const controlLocked = () => !enabled() || !!passthrough()
  function reconnect(player: Player) {
    confirmation.set(null)
    if (playing()?.players.includes(player)) playing.set(null)
    names.set({ ...names(), [player]: '' })
    reconnecting.set([...reconnecting(), player])
    timers.set(player, setTimeout(() => {
      timers.delete(player)
      reconnecting.set(reconnecting().filter(item => item !== player))
    }, 700))
  }
  function selectMode(next: Mode) {
    if (mode() === next) return
    scenario.set('idle')
    mode.set(next)
    if (next === 'switch') target.set('A')
  }
  function chooseKey(current: string, select: (key: string) => void) {
    void Menu.popup(keys.map(key => ({ label: key, checked: key === current, onSelect: () => select(key) })))
  }
  function saveMacro() {
    const value = draft()!
    const saved = { ...value, name: value.name.trim(), steps: value.steps.trim() }
    macros.set(macros().some(item => item.id === saved.id)
      ? macros().map(item => item.id === saved.id ? saved : item) : [...macros(), saved])
    if (playing()?.id === saved.id) playing.set(null)
    draft.set(null)
  }
  function macroRow(macro: DemoMacro) {
    const running = () => playing()?.id === macro.id
    const needsSwitch = () => macro.target === 'current' && mode() !== 'switch'
    const destinations = () => macro.target === 'both' ? players : [macro.target === 'current' ? target() : macro.target]
    return <View style={{ ...row, minHeight: 40 }}>
      <View style={{ flexGrow: 1, flexBasis: 150, gap: 3 }}>
        <Caption value={macro.name + '   ·   ' + macro.trigger + '  →  ' + targetName(macro.target)} />
        <Text style={small}>{macro.steps}</Text>
      </View>
      <Text style={{ ...small, color: running() ? active : '#aaaaaa' }}>{running() ? t('input.playing')
        : !macro.enabled ? t('common.disabled') : needsSwitch() ? t('input.switchModeRequired')
          : t('input.standby')}</Text>
      <Action label={t('toolbar.edit')} onPress={() => draft.set({ ...macro })} />
      <Action label={macro.enabled ? t('input.disable') : t('input.enable')} onPress={() => {
        if (running()) playing.set(null)
        macros.set(macros().map(item => item.id === macro.id ? { ...item, enabled: !item.enabled } : item))
      }} />
      <Action label={running() ? t('common.stop') : t('input.demo')}
        disabled={!running() && (!macro.enabled || controlLocked() || needsSwitch() || destinations().some(player => reconnecting().includes(player)))}
        onPress={() => playing.set(running() ? null : { id: macro.id, players: destinations() })} />
    </View>
  }
  function device(player: Player, index: number) {
    const selected = () => enabled() && mode() === 'switch' && target() === player && !passthrough()
    const busy = () => reconnecting().includes(player)
    const output = computed(() => preview().outputFor(player))
    return <View style={{ ...card, flex: 1, minWidth: 0, borderColor: selected() ? '#838383' : '#262626' }}>
      <View style={row}>
        <Text style={heading}>{t('input.virtualPadPrefix') + player}</Text>
        <If when={selected()}><Text style={{ ...small, color: active }}>{targetName('current')}</Text></If>
      </View>
      <Caption value={names()[player] || t('input.confirmDeviceName')} />
      <Text style={small}>{!enabled() ? t('input.notStarted') : busy() ? connecting() : connected() + ' · XInput ' + (index + 1)}</Text>
      <Pad input={output()} macro={playing()?.players.includes(player)} t={t} />
      <View style={row}>
        <Action label={t('input.identify') + ' ' + player} disabled={!preview().ready || !!confirmation()}
          onPress={() => confirmation.set({ player, name: names()[player], started: false })} />
        <Action label={t('input.reconnect') + ' ' + player} disabled={controlLocked() || busy()} onPress={() => reconnect(player)} />
      </View>
    </View>
  }
  return <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: 14, gap: 12 }}>
    <View style={card}>
      <View style={row}>
        <Icon name="Gamepad2" size={21} />
        <Text style={heading}>{t('common.controllerCoOp')}</Text>
        <Text style={{ ...small, flexGrow: 1 }}>{t('input.uiPrototypeNoDeviceOutput')}</Text>
        <Text style={{ ...small, color: preview().ready ? active : '#aaaaaa' }}>{!enabled() ? t('common.off')
          : !source() ? t('input.waitingForInput') : reconnecting().length ? connecting() : t('input.ready')}</Text>
        <Command icon="Power" primary={enabled()} label={enabled() ? t('input.turnOff') : t('input.turnOn')}
          onPress={() => { enabled.set(!enabled()); scenario.set('idle'); confirmation.set(null); playing.set(null) }} />
      </View>
      <View style={row}>
        <Action label={t('input.simultaneous')} selected={mode() === 'both'} disabled={controlLocked()} onPress={() => selectMode('both')} />
        <Action label={t('input.switchControl')} selected={mode() === 'switch'} disabled={controlLocked()} onPress={() => selectMode('switch')} />
        <Action label={t('input.switchKeyLabel') + switchKey() + ' ▾'} disabled={controlLocked() || mode() !== 'switch'}
          onPress={() => chooseKey(switchKey(), key => { switchKey.set(key); scenario.set('idle') })} />
        <Caption value={targetName('current')} />
        {players.map(player => <Action label={player} selected={mode() === 'switch' && target() === player} disabled={controlLocked() || mode() !== 'switch'} onPress={() => target.set(player)} />)}
      </View>
    </View>
    <View style={{ flexDirection: 'row', gap: 9 }}>
      <View style={{ ...card, flex: 1, minWidth: 0 }}>
        <Text style={heading}>{t('input.physicalPad')}</Text>
        <Caption value={source() ? 'Xbox Wireless Controller' : t('input.noInputDevice')} />
        <Text style={small}>{source() ? connected() + ' · XInput 0' : t('input.notDetected')}</Text>
        <Pad input={preview().input} t={t} />
        <View style={row}><Action label={source() ? t('input.disconnectInput') : t('input.selectXboxPad')}
          disabled={!!passthrough()} onPress={() => { source.set(!source()); scenario.set('idle'); confirmation.set(null) }} /></View>
      </View>
      {players.map(device)}
    </View>
    <View style={row}>
      <Icon name="Activity" /><Caption value={t('input.simulateInput')} />
      <Action label={t('input.reset')} selected={scenario() === 'idle'} disabled={!source()} onPress={() => scenario.set('idle')} />
      <Action label={t('input.bothSticks')} selected={scenario() === 'sticks'} disabled={!source()} onPress={() => scenario.set('sticks')} />
      <Action label={t('input.buttonsAndTriggers')} selected={scenario() === 'keys'} disabled={!source()} onPress={() => scenario.set('keys')} />
      <Action label={t('input.pressPrefix') + switchKey()} disabled={!source()} onPress={() => {
        scenario.set('switch')
        if (mode() === 'switch' && preview().ready && !passthrough()) target.set(target() === 'A' ? 'B' : 'A')
      }} />
    </View>
    <If when={!!confirmation()}>
      <View style={card}>
        <Text style={heading}>{t('input.identifyVirtualPadPrefix') + confirmation()?.player}</Text>
        <Caption value={passthrough() ? t('input.checkTheInputPreviewAndEnterTheInGameName')
          : t('input.thisStopsDemoMacrosAndRoutesAllInputToThisPadOnly')} />
        <View style={row}>
          <If when={!!passthrough()}><Field label={t('input.poe2DeviceName')} value={confirmation()?.name ?? ''}
            onChange={name => confirmation.set({ ...confirmation()!, name })} /></If>
          <Action label={cancel()} onPress={() => { scenario.set('idle'); confirmation.set(null) }} />
          <Action selected label={passthrough() ? t('input.saveName') : t('input.startIdentification')}
            disabled={!!passthrough() && !confirmation()?.name.trim()} onPress={() => {
              const request = confirmation()!
              scenario.set('idle')
              if (request.started) { names.set({ ...names(), [request.player]: request.name.trim() }); confirmation.set(null) }
              else { playing.set(null); confirmation.set({ ...request, started: true }) }
            }} />
        </View>
      </View>
    </If>
    <View style={card}>
      <Text style={heading}>{t('input.liveMapping')}</Text>
      <If when={!!passthrough()}>
        <Caption color={active} value={t('input.allInputs') + ' → ' + passthrough() + '  ·  ' + t('input.otherPadNeutral')} />
      </If>
      <If when={!passthrough()}>
        <View style={{ ...row, gap: 18 }}>
          {players.map(player => <Caption value={player === 'A' ? 'LS → A · LS' : 'RS → B · LS'} color={preview().outputFor(player).ls !== center ? active : undefined} />)}
          <Caption value={t('input.buttonsTriggers') + ' → ' + preview().activeTargets.join(' + ')}
            color={preview().buttonsActive ? active : undefined} />
          <Caption value={switchKey() + ' → ' + (mode() === 'switch' ? t('input.switchTarget') : 'A + B')}
            color={preview().ready && preview().input.keys.includes(switchKey()) ? active : undefined} />
        </View>
      </If>
    </View>
    <View style={card}>
      <View style={row}>
        <Icon name="Workflow" /><Text style={{ ...heading, flexGrow: 1 }}>{t('input.controllerMacros')}</Text>
        <Action label={t('input.stopAll')} disabled={!playing()} onPress={() => playing.set(null)} />
        <Command icon="Plus" label={t('input.newMacro')} onPress={() => draft.set({ id: nextId++, name: '', trigger: 'Y', target: 'A', steps: '', enabled: true })} />
      </View>
      <If when={!!draft()}>
        <View style={{ gap: 8, padding: 10, backgroundColor: '#151515', borderRadius: 10 }}>
          <View style={row}>
            <Field label={t('input.macroName')} value={draft()?.name ?? ''} onChange={name => draft.set({ ...draft()!, name })} />
            <Action label={t('input.triggerLabel') + draft()?.trigger + ' ▾'} onPress={() => chooseKey(draft()!.trigger, trigger => draft.set({ ...draft()!, trigger }))} />
            <Caption value={t('input.output')} />
            {(['A', 'B', 'current', 'both'] as const).map(key => <Action label={targetName(key)} selected={key === draft()?.target} onPress={() => draft.set({ ...draft()!, target: key })} />)}
          </View>
          <View style={row}>
            <Field label={t('input.sequence')} placeholder="X → 120 ms → Y" value={draft()?.steps ?? ''} onChange={steps => draft.set({ ...draft()!, steps })} />
            <Action label={cancel()} onPress={() => draft.set(null)} />
            <Action selected label={t('input.saveMacro')} disabled={!draft()?.name.trim() || !draft()?.steps.trim()} onPress={saveMacro} />
          </View>
        </View>
      </If>
      {macros().map(macroRow)}
    </View>
  </Scroll>
}
