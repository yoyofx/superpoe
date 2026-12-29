import { cleanup, computed, Scroll, signal, Text, View } from 'nsh'
import { Menu } from 'nsh/desktop'
import {
  center, demoNames, keys, players, routeCoopPreview, sampleMacros,
  type DemoMacro, type Mode, type PadInput, type Player, type Scenario, type Stick, type Target,
} from '@/engine/controllerCoopPreview'
import { Action, Caption, Field, row } from './controls'
import { Command, Icon, panel } from './WorkbenchShell'
import type { Translate } from './editors'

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
      + (props.macro ? props.t(' · Macro', ' · 宏输出', ' · 巨集輸出', ' · 매크로') : '')}</Text>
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
  const targetName = (key: Target) => key === 'both' ? 'A + B' : key === 'current' ? t('Current target', '当前目标', '目前目標', '현재 대상') : key
  const cancel = () => t('Cancel', '取消', '取消', '취소')
  const connected = () => t('Connected', '已连接', '已連線', '연결됨')
  const connecting = () => t('Connecting…', '正在连接', '正在連線', '연결 중…')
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
      <Text style={{ ...small, color: running() ? active : '#aaaaaa' }}>{running() ? t('Playing', '演示中', '示範中', '시연 중')
        : !macro.enabled ? t('Disabled', '已停用', '已停用', '꺼짐') : needsSwitch() ? t('Switch mode required', '需切换模式', '需切換模式', '전환 모드 필요')
          : t('Ready', '待命', '待命', '대기')}</Text>
      <Action label={t('Edit', '编辑', '編輯', '편집')} onPress={() => draft.set({ ...macro })} />
      <Action label={macro.enabled ? t('Disable', '停用', '停用', '끄기') : t('Enable', '启用', '啟用', '켜기')} onPress={() => {
        if (running()) playing.set(null)
        macros.set(macros().map(item => item.id === macro.id ? { ...item, enabled: !item.enabled } : item))
      }} />
      <Action label={running() ? t('Stop', '停止', '停止', '중지') : t('Demo', '演示', '示範', '시연')}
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
        <Text style={heading}>{t('Virtual pad ', '虚拟手柄 ', '虛擬手把 ', '가상 패드 ') + player}</Text>
        <If when={selected()}><Text style={{ ...small, color: active }}>{targetName('current')}</Text></If>
      </View>
      <Caption value={names()[player] || t('Confirm device name', '游戏设备名待确认', '遊戲裝置名稱待確認', '기기 이름 확인 필요')} />
      <Text style={small}>{!enabled() ? t('Not started', '未启动', '未啟動', '시작 전') : busy() ? connecting() : connected() + ' · XInput ' + (index + 1)}</Text>
      <Pad input={output()} macro={playing()?.players.includes(player)} t={t} />
      <View style={row}>
        <Action label={t('Identify', '确认对应', '確認對應', '확인') + ' ' + player} disabled={!preview().ready || !!confirmation()}
          onPress={() => confirmation.set({ player, name: names()[player], started: false })} />
        <Action label={t('Reconnect', '重连', '重新連線', '재연결') + ' ' + player} disabled={controlLocked() || busy()} onPress={() => reconnect(player)} />
      </View>
    </View>
  }
  return <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: 14, gap: 12 }}>
    <View style={card}>
      <View style={row}>
        <Icon name="Gamepad2" size={21} />
        <Text style={heading}>{t('Controller Co-op', '手柄双开', '手柄雙開', '컨트롤러 협동')}</Text>
        <Text style={{ ...small, flexGrow: 1 }}>{t('UI prototype · No device output', '界面原型 · 不向设备发送输入', '介面原型 · 不傳送至裝置', '화면 시연 · 실제 출력 없음')}</Text>
        <Text style={{ ...small, color: preview().ready ? active : '#aaaaaa' }}>{!enabled() ? t('Off', '已关闭', '已關閉', '꺼짐')
          : !source() ? t('Waiting for input', '等待输入源', '等待輸入來源', '입력 대기 중') : reconnecting().length ? connecting() : t('Ready', '已就绪', '已就緒', '준비됨')}</Text>
        <Command icon="Power" primary={enabled()} label={enabled() ? t('Turn off', '关闭双开', '關閉雙開', '끄기') : t('Turn on', '开启双开', '開啟雙開', '켜기')}
          onPress={() => { enabled.set(!enabled()); scenario.set('idle'); confirmation.set(null); playing.set(null) }} />
      </View>
      <View style={row}>
        <Action label={t('Simultaneous', '同时控制', '同時控制', '동시 제어')} selected={mode() === 'both'} disabled={controlLocked()} onPress={() => selectMode('both')} />
        <Action label={t('Switch control', '切换控制', '切換控制', '전환 제어')} selected={mode() === 'switch'} disabled={controlLocked()} onPress={() => selectMode('switch')} />
        <Action label={t('Switch key: ', '切换键：', '切換鍵：', '전환 키: ') + switchKey() + ' ▾'} disabled={controlLocked() || mode() !== 'switch'}
          onPress={() => chooseKey(switchKey(), key => { switchKey.set(key); scenario.set('idle') })} />
        <Caption value={targetName('current')} />
        {players.map(player => <Action label={player} selected={mode() === 'switch' && target() === player} disabled={controlLocked() || mode() !== 'switch'} onPress={() => target.set(player)} />)}
      </View>
    </View>
    <View style={{ flexDirection: 'row', gap: 9 }}>
      <View style={{ ...card, flex: 1, minWidth: 0 }}>
        <Text style={heading}>{t('Physical pad', '真实手柄', '實體手把', '실제 패드')}</Text>
        <Caption value={source() ? 'Xbox Wireless Controller' : t('No input device', '未选择输入源', '未選擇輸入來源', '입력 기기 없음')} />
        <Text style={small}>{source() ? connected() + ' · XInput 0' : t('Not detected', '未检测到', '未偵測到', '감지 안 됨')}</Text>
        <Pad input={preview().input} t={t} />
        <View style={row}><Action label={source() ? t('Disconnect input', '断开输入设备', '中斷輸入裝置', '입력 연결 해제') : t('Select Xbox pad', '选择 Xbox 手柄', '選擇 Xbox 手把', 'Xbox 패드 선택')}
          disabled={!!passthrough()} onPress={() => { source.set(!source()); scenario.set('idle'); confirmation.set(null) }} /></View>
      </View>
      {players.map(device)}
    </View>
    <View style={row}>
      <Icon name="Activity" /><Caption value={t('Simulate input', '模拟输入', '模擬輸入', '입력 시뮬레이션')} />
      <Action label={t('Reset', '归零', '歸零', '초기화')} selected={scenario() === 'idle'} disabled={!source()} onPress={() => scenario.set('idle')} />
      <Action label={t('Both sticks', '双摇杆', '雙搖桿', '양쪽 스틱')} selected={scenario() === 'sticks'} disabled={!source()} onPress={() => scenario.set('sticks')} />
      <Action label={t('Buttons and triggers', '按键与扳机', '按鍵與扳機', '버튼과 트리거')} selected={scenario() === 'keys'} disabled={!source()} onPress={() => scenario.set('keys')} />
      <Action label={t('Press ', '按下 ', '按下 ', '누르기 ') + switchKey()} disabled={!source()} onPress={() => {
        scenario.set('switch')
        if (mode() === 'switch' && preview().ready && !passthrough()) target.set(target() === 'A' ? 'B' : 'A')
      }} />
    </View>
    <If when={!!confirmation()}>
      <View style={card}>
        <Text style={heading}>{t('Identify virtual pad ', '核对虚拟手柄 ', '核對虛擬手把 ', '가상 패드 확인 ') + confirmation()?.player}</Text>
        <Caption value={passthrough() ? t('Check the input preview and enter the in-game name.', '核对直通效果后填写游戏设备名。', '核對直通效果後填寫遊戲裝置名稱。', '입력을 확인한 후 게임 내 이름을 입력하세요.')
          : t('This stops demo macros and routes all input to this pad only.', '开始后停止宏演示，全部输入只发给这台手柄。', '開始後停止巨集示範，全部輸入只傳給這台手把。', '매크로 시연을 멈추고 모든 입력을 이 패드로 보냅니다.')} />
        <View style={row}>
          <If when={!!passthrough()}><Field label={t('PoE2 device name', 'PoE2 设备名称', 'PoE2 裝置名稱', 'PoE2 기기 이름')} value={confirmation()?.name ?? ''}
            onChange={name => confirmation.set({ ...confirmation()!, name })} /></If>
          <Action label={cancel()} onPress={() => { scenario.set('idle'); confirmation.set(null) }} />
          <Action selected label={passthrough() ? t('Save name', '保存对应', '儲存對應', '이름 저장') : t('Start identification', '开始核对', '開始核對', '확인 시작')}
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
      <Text style={heading}>{t('Live mapping', '实时映射', '即時對應', '실시간 매핑')}</Text>
      <If when={!!passthrough()}>
        <Caption color={active} value={t('All inputs', '全部输入', '全部輸入', '모든 입력') + ' → ' + passthrough() + '  ·  ' + t('Other pad neutral', '另一台保持中性', '另一台保持中性', '다른 패드는 중립')} />
      </If>
      <If when={!passthrough()}>
        <View style={{ ...row, gap: 18 }}>
          {players.map(player => <Caption value={player === 'A' ? 'LS → A · LS' : 'RS → B · LS'} color={preview().outputFor(player).ls !== center ? active : undefined} />)}
          <Caption value={t('Buttons / triggers', '按键 / 扳机', '按鍵 / 扳機', '버튼 / 트리거') + ' → ' + preview().activeTargets.join(' + ')}
            color={preview().buttonsActive ? active : undefined} />
          <Caption value={switchKey() + ' → ' + (mode() === 'switch' ? t('Switch target', '切换目标', '切換目標', '대상 전환') : 'A + B')}
            color={preview().ready && preview().input.keys.includes(switchKey()) ? active : undefined} />
        </View>
      </If>
    </View>
    <View style={card}>
      <View style={row}>
        <Icon name="Workflow" /><Text style={{ ...heading, flexGrow: 1 }}>{t('Controller macros', '手柄宏', '手把巨集', '컨트롤러 매크로')}</Text>
        <Action label={t('Stop all', '停止全部', '停止全部', '모두 중지')} disabled={!playing()} onPress={() => playing.set(null)} />
        <Command icon="Plus" label={t('New macro', '新建宏', '新增巨集', '새 매크로')} onPress={() => draft.set({ id: nextId++, name: '', trigger: 'Y', target: 'A', steps: '', enabled: true })} />
      </View>
      <If when={!!draft()}>
        <View style={{ gap: 8, padding: 10, backgroundColor: '#151515', borderRadius: 10 }}>
          <View style={row}>
            <Field label={t('Macro name', '宏名称', '巨集名稱', '매크로 이름')} value={draft()?.name ?? ''} onChange={name => draft.set({ ...draft()!, name })} />
            <Action label={t('Trigger: ', '触发键：', '觸發鍵：', '트리거: ') + draft()?.trigger + ' ▾'} onPress={() => chooseKey(draft()!.trigger, trigger => draft.set({ ...draft()!, trigger }))} />
            <Caption value={t('Output', '输出目标', '輸出目標', '출력 대상')} />
            {(['A', 'B', 'current', 'both'] as const).map(key => <Action label={targetName(key)} selected={key === draft()?.target} onPress={() => draft.set({ ...draft()!, target: key })} />)}
          </View>
          <View style={row}>
            <Field label={t('Sequence', '动作序列', '動作序列', '동작 순서')} placeholder="X → 120 ms → Y" value={draft()?.steps ?? ''} onChange={steps => draft.set({ ...draft()!, steps })} />
            <Action label={cancel()} onPress={() => draft.set(null)} />
            <Action selected label={t('Save macro', '保存宏', '儲存巨集', '매크로 저장')} disabled={!draft()?.name.trim() || !draft()?.steps.trim()} onPress={saveMacro} />
          </View>
        </View>
      </If>
      {macros().map(macroRow)}
    </View>
  </Scroll>
}
