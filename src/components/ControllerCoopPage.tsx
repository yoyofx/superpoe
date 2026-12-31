import { useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, CircleStop, Gamepad2, GitFork, MoreHorizontal, Play, Plus, Power, RotateCw, Settings2, Trash2, Workflow } from 'lucide-react'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { buttons, players, type ControllerMode, type Button, type ControllerState, type Player } from '@/types/controllerCoop'
import { neutral, nextTarget, pressed, resolveTargets, routeInput, stickActive } from '@/engine/controllerCoopRouting'
import { MacroControllerSetup } from './MacroControllerSetup'
import { useControllerCoop } from './useControllerCoop'
import { ControllerCoopConfirmDialog } from './ControllerCoopConfirmDialog'
import { ControllerCoopMacroEditor, targetNames, type CoopMacroDraft } from './ControllerCoopMacroEditor'
import './ControllerCoopPage.css'

type Stick = readonly [number, number]
type Input = { ls: Stick; rs: Stick; lt: number; rt: number; keys: Button[] }
const center: Stick = [0, 0]

function displayInput(report: ControllerState): Input {
  const stick = (x: number, y: number): Stick => stickActive(x, y) ? [x / 32768, y / 32768] : center
  return {
    ls: stick(report.sThumbLX, report.sThumbLY), rs: stick(report.sThumbRX, report.sThumbRY),
    lt: Math.round(report.bLeftTrigger * 100 / 255), rt: Math.round(report.bRightTrigger * 100 / 255),
    keys: buttons.filter(key => pressed(report, key)),
  }
}

interface Props {
  shortcut: number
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

const faceButtons = ['Y', 'X', 'B', 'A'] as const
const directions = ['↑', '←', '→', '↓'] as const

function InputDisplay({ input, macro, manualActive, model }: { input: Input; macro?: boolean; manualActive?: boolean; model: 'wireless' | '360' }) {
  const pressed = input.keys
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
        {(['LB', 'RB'] as const).map(key => <span className="coop-pad-bumper" key={key} data-control={key}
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
        {(['View', 'Menu'] as const).map(key => <span className="coop-pad-system" key={key} data-control={key}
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
  const { state, send, error, setError } = useControllerCoop()
  const [view, setView] = useState<ControllerMode>()
  const [switching, setSwitching] = useState(false)
  const [setup, setSetup] = useState(false)
  const [copy, setCopy] = useState(false)
  const mode = view ?? (state?.enabled || state?.starting ? state.mode : 'single')
  const single = mode === 'single'
  const otherRunning = state?.enabled && state.mode !== mode
  const enabled = Boolean(state?.enabled && state.mode === mode)
  const visiblePlayers = single ? players.slice(0, 1) : players
  const [confirmation, setConfirmation] = useState<{ player: Player; name: string }>()
  const [draft, setDraft] = useState<CoopMacroDraft>()
  const [menuId, setMenuId] = useState<string>()
  const [deleting, setDeleting] = useState<CoopMacroDraft>()
  useEffect(() => {
    if (!menuId) return
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.macro-row-menu')) return
      setMenuId(undefined)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [menuId])
  useEffect(() => {
    if (props.shortcut && !draft) setView('coop')
  }, [props.shortcut])
  const ready = Boolean(enabled && state?.source !== undefined && visiblePlayers.every(player => state.devices[player].status === 'connected'))
  useEffect(() => {
    if (!ready) setConfirmation(undefined)
  }, [ready])

  if (!state) return <>
    <WorkbenchPageHeader title="手柄" {...props} />
    <main className="coop-page"><div className="coop-content">{error || '正在读取手柄状态…'}</div></main>
  </>

  const { starting, source, sources } = state
  const profile = state.profiles[mode]
  const { macros } = profile
  const switchKey = state.profiles.coop.switchKey
  const running = enabled ? state.running : []
  const target = single ? 'A' : enabled ? state.target : 'both'
  const passthrough = enabled ? state.identifying : undefined
  const devices = otherRunning ? {
    A: { ...state.devices.A, status: 'off' as const, gameName: undefined, output: neutral, macroActive: false },
    B: { ...state.devices.B, status: 'off' as const, gameName: undefined, output: neutral, macroActive: false },
  } : state.devices
  const title = single ? '单手柄' : '双开'
  const activeTitle = state.mode === 'single' ? '单手柄' : '双开'
  const toggle = (on: boolean) => {
    setView(mode)
    return send({ type: 'enable', mode, enabled: on })
  }
  const input = displayInput(state.input)
  const manual = routeInput(state.input, target, state.consumed, passthrough)
  const regularKeys = buttons.filter(key => pressed(manual.A, key) || pressed(manual.B, key))
  const activeTargets = resolveTargets(passthrough ?? target, target)
  const next = nextTarget(target)
  const status = otherRunning ? activeTitle + '运行中' : starting ? '正在切换' : !enabled ? '已关闭' : source === undefined ? '等待输入源' : passthrough ? '核对中' : ready ? '已就绪' : '部分可用'
  const busy = starting || players.some(player => devices[player].status === 'connecting')
  const connectionLabels = { off: '未启动', connected: '已连接', connecting: '正在连接', disconnected: '已断开' }
  const message = error || state.error || state.migrationWarning || players.map(player => devices[player].error).find(Boolean)
  const started = Boolean(passthrough)
  const confirming = confirmation ?? (passthrough ? { player: passthrough, name: devices[passthrough].gameName || '' } : undefined)

  const correctingB = !passthrough && target === 'both' && input.rs !== center
  const rightTarget = passthrough ?? (target === 'both' ? 'B' : target)
  const leftTargets: Player[] = correctingB ? ['A'] : activeTargets
  const routes = [
    {
      from: '真实左摇杆 LS', to: `${leftTargets.join(' + ')} 左摇杆 LS`,
      rule: passthrough ? '设备核对' : target !== 'both' ? '当前目标' : correctingB ? '仅 A' : '同步走位',
      active: enabled && leftTargets.some(player => devices[player].status === 'connected') && input.ls !== center,
    },
    {
      from: '真实右摇杆 RS', to: !passthrough && target === 'both' ? 'B 左摇杆 LS' : `${rightTarget} 右摇杆 RS`,
      rule: passthrough ? '设备核对' : target !== 'both' ? '当前目标' : correctingB ? '修正中' : '修正走位',
      active: enabled && devices[rightTarget].status === 'connected' && input.rs !== center,
    },
    {
      from: '普通按键 / 扳机', to: `${targetNames[passthrough ?? target]} 同名按键`,
      rule: passthrough ? '设备核对' : target === 'both' ? '同时发送' : '当前目标',
      active: enabled && activeTargets.some(player => devices[player].status === 'connected') && Boolean(regularKeys.length || input.lt || input.rt),
    },
    ...(passthrough || single ? [] : [{ from: switchKey, to: `切换到 ${targetNames[next]}`, rule: '应用接管', active: enabled && input.keys.includes(switchKey) }]),
  ]

  return <>
    <WorkbenchPageHeader title="手柄" {...props} inlineContent={<div className="coop-mode-tabs" role="group" aria-label="手柄模式">
      {(['single', 'coop'] as const).map(value => <button type="button" key={value} aria-pressed={mode === value}
        disabled={busy || !!draft || !!confirming} onClick={() => { setView(value); setMenuId(undefined); setError(undefined) }}>
        <span className="coop-mode-icon" aria-hidden="true">
          <Gamepad2 size={19} />{value === 'coop' && <Gamepad2 size={19} />}
        </span>
        {value === 'single' ? '单手柄' : '手柄双开'}
        {state.enabled && state.mode === value && <span className="coop-mode-running">运行中</span>}
      </button>)}
    </div>} />
    <main className="coop-page">
      <div className="coop-content">
        <section className="coop-control" aria-label={title + '控制'}>
          <div className="coop-control-heading">
            <span className="coop-device-icon"><Gamepad2 size={20} aria-hidden="true" /></span>
            <h1>{title}控制</h1>
            <span className="coop-spacer" />
            <span className="coop-status" data-ready={ready} role="status">{status}</span>
            <button type="button" disabled={busy || otherRunning || !!confirming} onClick={() => setSetup(true)}><Settings2 size={15} />设备设置</button>
            <button type="button" role="switch" aria-label={'启用' + title} aria-checked={enabled} className="coop-enable sg-control-switch" disabled={busy}
              onClick={() => otherRunning ? setSwitching(true) : void toggle(!enabled)}>
              <span className="sg-control-track" aria-hidden="true" />{otherRunning ? '切换并开启' : (enabled ? '关闭' : '开启') + title}
            </button>
          </div>
          {switching && <ControllerCoopConfirmDialog title={'切换到' + title + '？'} description={'将停止' + activeTitle + '的宏并释放虚拟设备，再开启' + title + '。'}
            cancelLabel="取消" confirmLabel="切换并开启" onCancel={() => setSwitching(false)} onConfirm={() => { setSwitching(false); void toggle(true) }} />}
          {setup && <MacroControllerSetup mode={mode} state={state} onToggle={toggle} onReconnect={player => send({ type: 'reconnect', player })}
            onClose={() => setSetup(false)} />}
          {!single && <div className="coop-controls">
            <div className="coop-control-group">
              <span>当前目标</span>
              <div className="coop-segments coop-targets" role="group" aria-label="当前目标">
                {(['both', ...players] as const).map(value => <button type="button" key={value}
                  aria-pressed={target === value} disabled={!enabled || busy || started}
                  onClick={() => void send({ type: 'target', target: value })}>
                  {value === 'both' ? 'A + B' : value}
                </button>)}
              </div>
              <button type="button" className="coop-primary" disabled={!enabled || busy || started}
                onClick={() => void send({ type: 'cycleTarget' })}>
                切换 <ArrowRight size={14} aria-hidden="true" /> {targetNames[next]}
              </button>
            </div>
            <label className="coop-control-group">切换键
              <select value={switchKey} disabled={busy || started}
                onChange={event => void send({ type: 'switchKey', key: event.target.value as Button })}>
                {buttons.map(key => <option key={key}>{key}</option>)}
              </select>
            </label>
          </div>}
          {message && <div className="coop-message" role="alert">{message}
            {state.driverMissing && <button type="button" onClick={() => setSetup(true)}>检查 ViGEmBus 驱动</button>}
          </div>}
        </section>

        <section aria-label="设备与输入">
          <div className="coop-devices" data-single={single}>
            <article className="coop-device">
              <div className="coop-device-head">
                <span className="coop-device-icon"><Gamepad2 size={17} aria-hidden="true" /></span>
                <h2>真实手柄</h2>
                <span className="coop-status" data-ready={source !== undefined}>{source !== undefined ? '已连接' : sources.length ? '待选择' : '未检测到'}</span>
              </div>
              <div className="coop-device-name">{source !== undefined ? 'XInput 手柄' : sources.length ? '请选择输入源' : '未选择输入源'}</div>
              <span className="coop-device-meta">{source !== undefined ? `XInput 槽位 ${source}` : '连接手柄后选择输入源'}</span>
              <InputDisplay input={input} model="wireless" />
              <div className="coop-device-actions">
                <select aria-label="输入设备" value={source ?? ''} disabled={busy || started || otherRunning || !sources.length}
                  onChange={event => void send({ type: 'source', slot: Number(event.target.value) })}>
                  <option value="" disabled>{sources.length ? '选择输入源' : '未检测到手柄'}</option>
                  {sources.map(slot => <option key={slot} value={slot}>输入源 · XInput 槽位 {slot}</option>)}
                </select>
              </div>
            </article>
            {visiblePlayers.map(player => {
              const device = devices[player]
              const connected = device.status === 'connected'
              const manualInput = displayInput(manual[player])
              const manualActive = manualInput.ls !== center || manualInput.rs !== center || Boolean(manualInput.lt || manualInput.rt || manualInput.keys.length)
              const selected = enabled && !passthrough && activeTargets.includes(player)
              return <article className="coop-device" key={player} data-selected={selected}>
                <div className="coop-device-head">
                  <span className="coop-device-icon" aria-hidden="true">{single ? <Gamepad2 size={16} /> : player}</span>
                  <h2>虚拟手柄 {single ? '' : player}</h2>
                  <span className="coop-status" data-ready={connected}>{connectionLabels[device.status]}</span>
                </div>
                <div className="coop-device-name" title={device.gameName}>{device.gameName || '游戏设备名待确认'}</div>
                <div className="coop-device-meta">{connected && <span>XInput 槽位 {device.slot}</span>}{selected && <strong>{target === 'both' ? '同时控制' : '当前目标'}</strong>}</div>
                <InputDisplay input={displayInput(device.output)} macro={device.macroActive} manualActive={manualActive} model="360" />
                <div className="coop-device-actions">
                  <button type="button" disabled={!ready || Boolean(confirming)} onClick={() => setConfirmation({ player, name: device.gameName || '' })}>确认对应</button>
                  <button type="button" aria-label={`重连虚拟手柄 ${player}`} title={`重连虚拟手柄 ${player}`} disabled={!enabled || busy || Boolean(confirming)} onClick={() => void send({ type: 'reconnect', player })}><RotateCw size={13} /><span>重连</span></button>
                </div>
              </article>
            })}
          </div>
        </section>

        {confirming && <form className="coop-inline" onSubmit={async event => {
          event.preventDefault()
          if (!started) await send({ type: 'identify', player: confirming.player })
          else if (await send({ type: 'confirm', name: confirming.name })) setConfirmation(undefined)
        }}>
          <div className="coop-section-head"><h2>确认虚拟手柄 {single ? '' : confirming.player} 的游戏设备名</h2></div>
          <p>{started ? `请在 PoE2 中操作真实手柄，核对手柄 ${confirming.player} 的名称。` : single ? '开始核对后，运行中的手柄宏将停止。' : `开始后，全部输入将暂时直通手柄 ${confirming.player}，另一台保持中性，运行中的手柄宏将停止。`}</p>
          {started && <label>PoE2 设备名称 <input required maxLength={80} value={confirming.name} placeholder="Xbox Controller #1" onChange={event => setConfirmation({ ...confirming, name: event.target.value })} /></label>}
          <div className="coop-actions">
            <button type="button" onClick={() => { if (started) void send({ type: 'cancel' }); setConfirmation(undefined) }}>取消</button>
            <button type="submit" className="coop-primary" disabled={started && !confirming.name.trim()}>{started ? '保存对应' : '开始核对'}</button>
          </div>
        </form>}

        <section className="coop-panel" aria-labelledby="coop-routes-title">
          <div className="coop-section-head"><GitFork size={16} /><h2 id="coop-routes-title">实时映射</h2></div>
          <ul className="coop-routes">
            {routes.map(route => <li key={route.from} data-active={route.active}>
              <span>{route.from}</span><ArrowRight size={15} aria-hidden="true" /><strong>{single ? route.to.replace(/^A |^手柄 A /, '虚拟手柄 ') : route.to}</strong><small>{route.rule}</small>
            </li>)}
          </ul>
        </section>

        <section className="coop-panel coop-macros" aria-labelledby="coop-macros-title">
          <div className="coop-section-head">
            <Workflow size={16} /><h2 id="coop-macros-title">手柄宏</h2>
            <span className="coop-macro-count">{macros.length} 个</span><span className="coop-spacer" />
            <button type="button" role="switch" aria-checked={profile.globalEnabled} onClick={() => void send({ type: 'options', mode, globalEnabled: !profile.globalEnabled })}>
              宏开关 · {profile.globalEnabled ? '开' : '关'}
            </button>
            <button type="button" role="switch" aria-checked={profile.gameOnly} onClick={() => void send({ type: 'options', mode, gameOnly: !profile.gameOnly })}>
              {profile.gameOnly ? '仅在游戏内运行' : '所有窗口运行'}
            </button>
            <button type="button" disabled={!running.length} onClick={() => void send({ type: 'stopAll' })}>停止全部</button>
            <button type="button" className="coop-primary" onClick={() => {
              setError(undefined)
              setDraft({ id: crypto.randomUUID(), name: '', target: 'A', steps: [], enabled: true })
            }}><Plus size={14} />新建宏</button>
          </div>
          {draft && <ControllerCoopMacroEditor key={draft.id} macro={draft} mode={copy ? 'coop' : mode} switchKey={single && !copy ? undefined : switchKey} recording={state.recording} error={error}
            onClose={() => { setDraft(undefined); setCopy(false); setError(undefined) }} onSave={macro => send({ type: 'save', macro, mode: copy ? 'coop' : mode })} />}
          {deleting && <ControllerCoopConfirmDialog title="删除手柄宏？" description={'将删除「' + deleting.name + '」及其操作序列。'}
            cancelLabel="取消" confirmLabel="删除宏" onCancel={() => setDeleting(undefined)} onConfirm={() => {
              setDeleting(undefined)
              void send({ type: 'delete', mode, id: deleting.id })
            }} />}
          {!macros.length ? <div className="macro-table-empty">
            <Gamepad2 aria-hidden="true" /><strong>还没有手柄宏</strong><span>{single ? '新建宏后，录制触发键和操作序列。' : '新建宏后，选择输出目标，录制触发键和操作序列。'}</span>
          </div> : <table className="coop-table coop-macro-table">
            <thead><tr><th scope="col">宏名称</th><th scope="col">触发键</th><th scope="col">{single ? '执行方式' : '输出目标'}</th><th scope="col">步骤</th><th scope="col">状态</th><th scope="col">执行</th><th scope="col" aria-label="更多操作" /></tr></thead>
            <tbody>{macros.map(macro => {
              const run = running.find(item => item.id === macro.id)
              const destinations = resolveTargets(macro.target, target)
              const available = enabled && source !== undefined && !started && destinations.every(player => devices[player].status === 'connected')
              const warning = started ? '核对暂停' : !available ? '待连接' : !profile.globalEnabled ? '宏开关已关闭' : !single && macro.trigger === switchKey ? '触发键被占用' : ''
              const open = () => { setError(undefined); setDraft(macro) }
              return <tr key={macro.id} className={`macro-table-row${run ? ' running' : ''}`} onClick={open}>
                <th scope="row">
                  <button type="button" className="macro-table-name" title={macro.name} onClick={event => { event.stopPropagation(); open() }}>
                    <span className="macro-table-device-icon controller"><Gamepad2 /></span>
                    <span><strong>{macro.name}</strong><small>{macro.enabled ? '已启用' : '已停用'}</small></span>
                  </button>
                </th>
                <td><kbd data-key={macro.trigger}>{macro.trigger}</kbd></td>
                <td>{single ? macro.execution?.mode === 'continuous' ? '持续执行' : (macro.execution?.count ?? 1) + ' 次' : targetNames[macro.target]}</td><td>{macro.steps.length}</td>
                <td><span className={`macro-table-status ${run ? 'running' : !macro.enabled ? 'closed' : warning ? 'warning' : 'ready'}`}>
                  {run ? <CircleStop /> : !macro.enabled ? <Power /> : warning ? <Settings2 /> : <CheckCircle2 />}
                  {run ? state.paused ? '等待游戏前台' : single ? '运行中' : `运行中 · ${run.targets.join(' + ')}` : !macro.enabled ? '已停用' : warning || '待命'}
                </span></td>
                <td><button type="button" className={`macro-run-button ${run ? 'stop' : 'start'}`} disabled={!run && (!profile.globalEnabled || !macro.enabled || !available)}
                  onClick={event => { event.stopPropagation(); void send({ type: run ? 'stop' : 'start', mode, id: macro.id }) }}>
                  {run ? <CircleStop size={14} /> : <Play size={14} />}{run ? '停止' : '开始'}
                </button></td>
                <td><div className="macro-row-menu" onClick={event => event.stopPropagation()}
                  onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenuId(undefined) }}
                  onKeyDown={event => { if (event.key === 'Escape') setMenuId(undefined) }}>
                  <button type="button" className="macro-row-menu-trigger" aria-label={`${macro.name} 更多操作`} aria-expanded={menuId === macro.id}
                    onClick={() => setMenuId(menuId === macro.id ? undefined : macro.id)}><MoreHorizontal size={16} /></button>
                  {menuId === macro.id && <div className="macro-row-menu-popover">
                    <button type="button" className="macro-row-menu-item" onClick={() => {
                      setMenuId(undefined)
                      void send({ type: 'save', mode, macro: { ...macro, enabled: !macro.enabled } })
                    }}><span className={`macro-row-menu-state${macro.enabled ? ' on' : ''}`}><i /></span>{macro.enabled ? '停用宏' : '启用宏'}</button>
                    {single && <button type="button" className="macro-row-menu-item" onClick={() => {
                      setMenuId(undefined)
                      setCopy(true)
                      setDraft({ ...macro, id: crypto.randomUUID(), target: 'A', execution: undefined, enabled: false })
                    }}>复制到双开</button>}
                    <button type="button" className="macro-row-menu-item danger" onClick={() => {
                      setMenuId(undefined)
                      setDeleting(macro)
                    }}><Trash2 />删除宏</button>
                  </div>}
                </div></td>
              </tr>
            })}</tbody>
          </table>}
        </section>
      </div>
    </main>
  </>
}
