import { useEffect, useRef, useState } from 'react'
import { Activity, ArrowRight, Gamepad2, GitFork, Plus, Power, RotateCw, Workflow, X } from 'lucide-react'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import './ControllerCoopPage.css'

type Player = 'A' | 'B'
type Mode = 'both' | 'switch'
type Target = Player | 'current' | 'both'
type Stick = readonly [number, number]
type Input = { ls: Stick; rs: Stick; lt: number; rt: number; keys: readonly string[] }
type DemoMacro = { id: number; name: string; trigger: string; target: Target; steps: string; enabled: boolean }

const players = ['A', 'B'] as const
const keys = ['A', 'B', 'X', 'Y', 'LB', 'RB', '↑', '↓', '←', '→', 'L3', 'R3', 'View', 'Menu']
const center: Stick = [0, 0]
const idle: Input = { ls: center, rs: center, lt: 0, rt: 0, keys: [] }
const moving: Input = { ...idle, ls: [-0.58, 0.68], rs: [0.72, 0.32] }
const pressing: Input = { ...idle, lt: 42, rt: 76, keys: ['X', 'RB', '↑'] }
const demoNames = { A: 'Xbox Controller #2', B: 'Xbox Controller #3' }
const targetNames: Record<Target, string> = { A: '手柄 A', B: '手柄 B', current: '当前目标', both: 'A + B' }
const sampleMacros: DemoMacro[] = [
  { id: 1, name: '技能连按', trigger: 'Y', target: 'A', steps: 'X → 等待 120 ms → Y', enabled: true },
  { id: 2, name: '双人交互', trigger: 'LB', target: 'both', steps: 'A → 等待 180 ms → A', enabled: false },
]

interface Props {
  onBack: () => void
  onSettings: () => void
  onCommunity: () => void
}

function StickDisplay({ label, value, pressed }: { label: 'LS' | 'RS'; value: Stick; pressed: boolean }) {
  const [x, y] = value
  const active = Boolean(x || y || pressed)
  return <span className="coop-pad-stick" data-control={label} data-active={active} data-pressed={pressed}
    title={`${label} (${x.toFixed(2)}, ${y.toFixed(2)})${pressed ? ' · 按下' : ''}`}>
    <i style={{ transform: `translate(${x * 38}%, ${y * -38}%)` }} />
  </span>
}

const faceButtons = ['Y', 'X', 'B', 'A']
const directions = ['↑', '←', '→', '↓']

function InputDisplay({ input, macro, model }: { input: Input; macro?: boolean; model: 'wireless' | '360' }) {
  const pressed = macro && !input.keys.includes('A') ? [...input.keys, 'A'] : input.keys
  const manualActive = input.ls !== center || input.rs !== center || input.lt > 0 || input.rt > 0 || input.keys.length > 0
  const description = `左摇杆 ${input.ls.join(', ')}，右摇杆 ${input.rs.join(', ')}，LT ${input.lt}%，RT ${input.rt}%，按下：${pressed.join('、') || '无'}`

  return <div className="coop-input">
    <div className="coop-pad" data-model={model} role="img" aria-label={description}>
      <div className="coop-pad-art" aria-hidden="true">
        {(['lt', 'rt'] as const).map(trigger => <span className="coop-pad-trigger" key={trigger} data-control={trigger}
          data-active={input[trigger] > 0} title={`${trigger.toUpperCase()} ${input[trigger]}%`}>
          <i style={{ width: `${input[trigger]}%` }} />
          <span>{trigger.toUpperCase()}{input[trigger] > 0 && ` ${input[trigger]}%`}</span>
        </span>)}
        <div className="coop-pad-shell" />
        {model === 'wireless' && <span className="coop-pad-shoulders" />}
        {['LB', 'RB'].map(key => <span className="coop-pad-bumper" key={key} data-control={key}
          data-active={pressed.includes(key)} title={key}>{key}</span>)}
        <span className="coop-pad-guide" />
        <StickDisplay label="LS" value={input.ls} pressed={pressed.includes('L3')} />
        <StickDisplay label="RS" value={input.rs} pressed={pressed.includes('R3')} />
        <div className="coop-pad-dpad">
          {directions.map(key => <span key={key} data-control={key} data-active={pressed.includes(key)} title={key} />)}
        </div>
        <div className="coop-pad-face">
          {faceButtons.map(key => <span key={key} data-control={key} data-active={pressed.includes(key)} title={key}>{key}</span>)}
        </div>
        {['View', 'Menu'].map(key => <span className="coop-pad-system" key={key} data-control={key}
          data-active={pressed.includes(key)} title={`${key}${model === '360' ? (key === 'View' ? ' / Back' : ' / Start') : ''}`}>
          {model === '360' ? (key === 'View' ? '◂' : '▸') : (key === 'View' ? '❐' : '≡')}
        </span>)}
        {model === 'wireless' && <span className="coop-pad-share" />}
      </div>
    </div>
    {macro && <span className="coop-macro-out">{manualActive ? '手动 + 宏' : '宏输出'}</span>}
  </div>
}

export function ControllerCoopPage(props: Props) {
  const [enabled, setEnabled] = useState(true)
  const [source, setSource] = useState('xbox')
  const [mode, setMode] = useState<Mode>('both')
  const [target, setTarget] = useState<Player>('A')
  const [switchKey, setSwitchKey] = useState('View')
  const [scenario, setScenario] = useState<'idle' | 'sticks' | 'keys' | 'switch'>('idle')
  const [names, setNames] = useState(demoNames)
  const [reconnecting, setReconnecting] = useState<Player[]>([])
  const [confirmation, setConfirmation] = useState<{ player: Player; name: string; started: boolean }>()
  const [macros, setMacros] = useState(sampleMacros)
  const [draft, setDraft] = useState<DemoMacro>()
  const [playing, setPlaying] = useState<{ id: number; players: readonly Player[] }>()
  const reconnectTimers = useRef<number[]>([])
  const nextMacroId = useRef(3)

  useEffect(() => () => reconnectTimers.current.forEach(timer => window.clearTimeout(timer)), [])

  const passthrough = confirmation?.started ? confirmation.player : undefined
  const ready = enabled && Boolean(source) && reconnecting.length === 0
  const input = !source ? idle : scenario === 'sticks' ? moving : scenario === 'keys' ? pressing
    : scenario === 'switch' ? { ...idle, keys: [switchKey] } : idle
  const regularKeys = mode === 'switch' ? input.keys.filter(key => key !== switchKey) : input.keys
  const activeTargets = mode === 'both' ? players : [target]
  const status = !enabled ? '已关闭' : !source ? '等待输入源' : reconnecting.length ? '正在连接' : '已就绪'

  function outputFor(player: Player): Input {
    if (!enabled || reconnecting.includes(player)) return idle
    if (passthrough) return passthrough === player ? input : idle
    const getsKeys = activeTargets.includes(player)
    return {
      ls: player === 'A' ? input.ls : input.rs,
      rs: center,
      lt: getsKeys ? input.lt : 0,
      rt: getsKeys ? input.rt : 0,
      keys: getsKeys ? regularKeys : [],
    }
  }

  function reconnect(player: Player) {
    setConfirmation(undefined)
    setReconnecting(current => [...current, player])
    setNames(current => ({ ...current, [player]: '' }))
    if (playing?.players.includes(player)) setPlaying(undefined)
    reconnectTimers.current.push(window.setTimeout(() => {
      setReconnecting(current => current.filter(item => item !== player))
    }, 700))
  }

  function selectMode(value: Mode) {
    if (value === mode) return
    setScenario('idle')
    setMode(value)
    if (value === 'switch') setTarget('A')
  }

  function selectScenario(value: typeof scenario) {
    setScenario(value)
    if (value === 'switch' && mode === 'switch' && ready && !passthrough) {
      setTarget(current => current === 'A' ? 'B' : 'A')
    }
  }

  const routes = passthrough ? [
    { from: '真实手柄 · 全部输入', to: `虚拟手柄 ${passthrough}`, rule: '核对直通', active: scenario !== 'idle' },
    { from: '其余虚拟设备', to: '保持中性', rule: '核对期间', active: false },
  ] : [
    { from: '真实左摇杆 LS', to: 'A 左摇杆 LS', rule: '固定', active: enabled && !reconnecting.includes('A') && Boolean(input.ls[0] || input.ls[1]) },
    { from: '真实右摇杆 RS', to: 'B 左摇杆 LS', rule: '固定', active: enabled && !reconnecting.includes('B') && Boolean(input.rs[0] || input.rs[1]) },
    { from: '普通按键 / 扳机', to: mode === 'both' ? 'A + B 同名按键' : `${target} 同名按键`, rule: mode === 'both' ? '同时发送' : '当前目标', active: enabled && activeTargets.some(player => !reconnecting.includes(player)) && Boolean(regularKeys.length || input.lt || input.rt) },
    { from: switchKey, to: mode === 'switch' ? '切换当前目标' : 'A + B 同名按键', rule: mode === 'switch' ? '应用接管' : '正常转发', active: ready && input.keys.includes(switchKey) },
  ]

  return <>
    <WorkbenchPageHeader title="手柄双开" {...props} />
    <main className="coop-page">
      <div className="coop-content">
        <section className="coop-control" aria-label="双开控制">
          <div className="coop-control-heading">
            <Gamepad2 size={20} aria-hidden="true" />
            <h1>双开控制</h1>
            <span className="coop-preview">界面原型</span>
            <span className="coop-spacer" />
            <span className="coop-status" data-ready={ready} role="status">{status}</span>
            <button type="button" role="switch" aria-label="启用手柄双开" aria-checked={enabled} className="coop-enable" onClick={() => {
              setEnabled(!enabled)
              setScenario('idle')
              setConfirmation(undefined)
              setPlaying(undefined)
            }}><Power size={14} />{enabled ? '已开启' : '开启双开'}</button>
          </div>
          <div className="coop-controls">
            <div className="coop-control-group">
              <span>控制方式</span>
              <div className="coop-segments" role="group" aria-label="控制方式">
                <button type="button" aria-pressed={mode === 'both'} disabled={!enabled || Boolean(passthrough)} onClick={() => selectMode('both')}>同时控制</button>
                <button type="button" aria-pressed={mode === 'switch'} disabled={!enabled || Boolean(passthrough)} onClick={() => selectMode('switch')}>切换控制</button>
              </div>
            </div>
            <label className="coop-control-group">切换键
              <select value={switchKey} disabled={!enabled || mode !== 'switch' || Boolean(passthrough)} onChange={event => {
                setSwitchKey(event.target.value)
                setScenario('idle')
              }}>{keys.map(key => <option key={key}>{key}</option>)}</select>
            </label>
            <div className="coop-control-group">
              <span>当前目标</span>
              <div className="coop-segments coop-targets" role="group" aria-label="当前目标">
                {players.map(player => <button type="button" key={player} aria-pressed={mode === 'switch' && target === player} disabled={!enabled || mode !== 'switch' || Boolean(passthrough)} onClick={() => setTarget(player)}>{player}</button>)}
              </div>
            </div>
          </div>
        </section>

        <section aria-label="设备与输入">
          <div className="coop-devices">
            <article className="coop-device">
              <div className="coop-device-head"><span className="coop-device-icon"><Gamepad2 size={17} aria-hidden="true" /></span><h2>真实手柄</h2></div>
              <div className="coop-device-name">{source ? 'Xbox Wireless Controller' : '未选择输入源'}</div>
              <div className="coop-device-meta"><span className="coop-status" data-ready={Boolean(source)}>{source ? '已连接' : '未检测到'}</span>{source && <span>XInput 槽位 0</span>}</div>
              <InputDisplay input={input} model="wireless" />
              <div className="coop-device-actions">
                <select aria-label="输入设备" value={source} disabled={Boolean(passthrough)} onChange={event => {
                  setSource(event.target.value)
                  setScenario('idle')
                  setConfirmation(undefined)
                }}><option value="xbox">输入源 · Xbox 手柄</option><option value="">无输入设备</option></select>
              </div>
            </article>
            {players.map((player, index) => {
              const connecting = reconnecting.includes(player)
              const label = !enabled ? '未启动' : connecting ? '正在连接' : '已连接'
              const selected = enabled && mode === 'switch' && target === player && !passthrough
              return <article className="coop-device" key={player} data-selected={selected}>
                <div className="coop-device-head"><span className="coop-device-icon" aria-hidden="true">{player}</span><h2>虚拟手柄 {player}</h2></div>
                <div className="coop-device-name" title={names[player]}>{names[player] || '游戏设备名待确认'}</div>
                <div className="coop-device-meta"><span className="coop-status" data-ready={enabled && !connecting}>{label}</span>{enabled && !connecting && <span>XInput 槽位 {index + 1}</span>}{selected && <strong>当前目标</strong>}</div>
                <InputDisplay input={outputFor(player)} macro={playing?.players.includes(player)} model="360" />
                <div className="coop-device-actions">
                  <button type="button" disabled={!ready || Boolean(confirmation)} onClick={() => setConfirmation({ player, name: names[player], started: false })}>确认对应</button>
                  <button type="button" aria-label={`重连虚拟手柄 ${player}`} title={`重连虚拟手柄 ${player}`} disabled={!enabled || connecting || Boolean(passthrough)} onClick={() => reconnect(player)}><RotateCw size={13} /><span>重连</span></button>
                </div>
              </article>
            })}
          </div>
          <div className="coop-demo" role="group" aria-label="模拟输入">
            <span><Activity size={15} />模拟输入</span>
            <div className="coop-segments">
              <button type="button" aria-pressed={scenario === 'idle'} disabled={!source} onClick={() => selectScenario('idle')}>归零</button>
              <button type="button" aria-pressed={scenario === 'sticks'} disabled={!source} onClick={() => selectScenario('sticks')}>双摇杆</button>
              <button type="button" aria-pressed={scenario === 'keys'} disabled={!source} onClick={() => selectScenario('keys')}>按键与扳机</button>
              <button type="button" disabled={!source} onClick={() => selectScenario('switch')}>按下 {switchKey}</button>
            </div>
          </div>
        </section>

        {confirmation && <form className="coop-inline" onSubmit={event => {
          event.preventDefault()
          if (!confirmation.started) {
            setPlaying(undefined)
            setScenario('idle')
            setConfirmation({ ...confirmation, started: true })
            return
          }
          if (!confirmation.name.trim()) return
          setNames(current => ({ ...current, [confirmation.player]: confirmation.name.trim() }))
          setScenario('idle')
          setConfirmation(undefined)
        }}>
          <div className="coop-section-head"><h2>确认虚拟手柄 {confirmation.player} 的游戏设备名</h2></div>
          <p>{confirmation.started ? `请在 PoE2 核对手柄 ${confirmation.player} 的名称。可用上方模拟输入查看直通效果。` : `开始后，全部输入将暂时直通手柄 ${confirmation.player}，另一台保持中性，运行中的手柄宏将停止。`}</p>
          {confirmation.started && <label>PoE2 设备名称 <input required value={confirmation.name} placeholder={demoNames[confirmation.player]} onChange={event => setConfirmation({ ...confirmation, name: event.target.value })} /></label>}
          <div className="coop-actions">
            <button type="button" onClick={() => { setScenario('idle'); setConfirmation(undefined) }}>取消</button>
            <button type="submit" className="coop-primary" disabled={confirmation.started && !confirmation.name.trim()}>{confirmation.started ? '保存对应' : '开始核对'}</button>
          </div>
        </form>}

        <section className="coop-panel" aria-labelledby="coop-routes-title">
          <div className="coop-section-head"><GitFork size={16} /><h2 id="coop-routes-title">实时映射</h2></div>
          <ul className="coop-routes">
            {routes.map(route => <li key={route.from} data-active={route.active}>
              <span>{route.from}</span><ArrowRight size={15} aria-hidden="true" /><strong>{route.to}</strong><small>{route.rule}</small>
            </li>)}
          </ul>
        </section>

        <section className="coop-panel" aria-labelledby="coop-macros-title">
          <div className="coop-section-head"><Workflow size={16} /><h2 id="coop-macros-title">手柄宏</h2><span className="coop-spacer" />
            <button type="button" disabled={!playing} onClick={() => setPlaying(undefined)}>停止全部</button>
            <button type="button" className="coop-primary" onClick={() => setDraft({ id: nextMacroId.current++, name: '', trigger: 'Y', target: 'A', steps: '', enabled: true })}><Plus size={14} />新建宏</button>
          </div>
          {draft && <form className="coop-macro-editor" onSubmit={event => {
            event.preventDefault()
            if (!draft.name.trim() || !draft.steps.trim()) return
            const saved = { ...draft, name: draft.name.trim(), steps: draft.steps.trim() }
            setMacros(current => current.some(macro => macro.id === saved.id) ? current.map(macro => macro.id === saved.id ? saved : macro) : [...current, saved])
            if (playing?.id === saved.id) setPlaying(undefined)
            setDraft(undefined)
          }}>
            <div className="coop-section-head"><h3>{macros.some(macro => macro.id === draft.id) ? '编辑宏' : '新建宏'}</h3><span className="coop-spacer" /><button type="button" aria-label="关闭宏编辑" onClick={() => setDraft(undefined)}><X size={14} /></button></div>
            <div className="coop-macro-fields">
              <label>宏名称<input required value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
              <label>触发键<select value={draft.trigger} onChange={event => setDraft({ ...draft, trigger: event.target.value })}>{keys.map(key => <option key={key}>{key}</option>)}</select></label>
              <label>输出目标<select value={draft.target} onChange={event => setDraft({ ...draft, target: event.target.value as Target })}>{Object.entries(targetNames).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>
              <label>动作序列<input required value={draft.steps} placeholder="例如 X → 等待 120 ms → Y" onChange={event => setDraft({ ...draft, steps: event.target.value })} /></label>
            </div>
            <div className="coop-actions"><button type="button" onClick={() => setDraft(undefined)}>取消</button><button type="submit" className="coop-primary">保存宏</button></div>
          </form>}
          <div className="coop-table-wrap"><table className="coop-table">
            <thead><tr><th scope="col">名称</th><th scope="col">触发键</th><th scope="col">输出目标</th><th scope="col">状态</th><th scope="col">操作</th></tr></thead>
            <tbody>{macros.map(macro => {
              const running = playing?.id === macro.id
              const needsSwitch = macro.target === 'current' && mode !== 'switch'
              const destinations = macro.target === 'both' ? players : [macro.target === 'current' ? target : macro.target]
              return <tr key={macro.id}>
                <th scope="row">{macro.name}</th><td><kbd>{macro.trigger}</kbd></td><td>{targetNames[macro.target]}</td>
                <td><span className="coop-status" data-ready={running}>{running ? '演示中' : !macro.enabled ? '已停用' : needsSwitch ? '需切换模式' : '待命'}</span></td>
                <td><div className="coop-table-actions">
                  <button type="button" onClick={() => setDraft({ ...macro })}>编辑</button>
                  <button type="button" onClick={() => {
                    if (running) setPlaying(undefined)
                    setMacros(current => current.map(item => item.id === macro.id ? { ...item, enabled: !item.enabled } : item))
                  }}>{macro.enabled ? '停用' : '启用'}</button>
                  <button type="button" disabled={!running && (!macro.enabled || !enabled || Boolean(passthrough) || needsSwitch || destinations.some(player => reconnecting.includes(player)))} onClick={() => setPlaying(running ? undefined : { id: macro.id, players: destinations })}>{running ? '停止' : '演示'}</button>
                </div></td>
              </tr>
            })}</tbody>
          </table></div>
        </section>
      </div>
    </main>
  </>
}
