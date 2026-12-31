import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, ChevronDown, ChevronUp, Download, Gamepad2, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { players, type ControllerMode, type CoopState, type Player } from '@/types/controllerCoop'

interface Props {
  mode: ControllerMode
  state: CoopState
  onToggle: (enabled: boolean) => Promise<boolean>
  onReconnect: (player: Player) => Promise<boolean>
  onClose: () => void
}

const stages = {
  checking: ['正在检测手柄支持', '正在检查真实手柄和 ViGEmBus 驱动。'],
  installing: ['正在下载驱动', '下载完成后会自动打开安装程序。'],
  waiting: ['等待驱动安装完成', '请完成 Windows 安装程序。SuperPoE2 每 2 秒检测一次，安装完成后自动连接。'],
  connecting: ['正在连接虚拟手柄', '正在连接 ViGEmBus，等待虚拟 Xbox 手柄就绪。'],
  verifying: ['正在检测虚拟手柄', '正在检查虚拟设备的连接状态和 XInput 槽位。'],
  connected: ['虚拟手柄已连接', '请在游戏中选择虚拟手柄，回到手柄页点击「确认对应」。'],
  error: ['手柄检测失败', ''],
} as const

type Stage = keyof typeof stages
const stepDuration = [1400, 1650, 1500, 1850]
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export function MacroControllerSetup({ mode, state, onToggle, onReconnect, onClose }: Props) {
  const single = mode === 'single'
  const devices = single ? players.slice(0, 1) : players
  const enabled = state.enabled && state.mode === mode
  const connected = enabled && devices.every(player => state.devices[player].status === 'connected')
  const ready = connected && state.source !== undefined
  const [expanded, setExpanded] = useState(true)
  const [busy, setBusy] = useState(false)
  const [stage, setStage] = useState<Stage>()
  const [step, setStep] = useState(1)
  const [error, setError] = useState('')
  const active = useRef(true)

  useEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  async function connect() {
    const bridge = window.pob2ControllerCoop!
    const current = await bridge.getState()
    if (!active.current) return current
    if (current.enabled && current.mode !== mode) throw new Error('请先在手柄页确认切换模式')
    if (current.source === undefined && current.sources.length !== 1) throw new Error('请先连接真实手柄并选择输入源')
    setStep(2)
    setStage('connecting')
    if (!current.enabled) {
      await onToggle(true)
    } else {
      if (current.source === undefined) await bridge.command({ type: 'source', slot: current.sources[0] })
      for (const player of devices) {
        if (!active.current) return current
        if (current.devices[player].status === 'disconnected') await onReconnect(player)
      }
    }
    return bridge.getState()
  }

  async function runSetup(install = false) {
    if (busy) return
    setBusy(true)
    setExpanded(true)
    setError('')
    setStep(1)
    setStage(install ? 'installing' : 'checking')
    try {
      const bridge = window.pob2ControllerCoop!
      if (!install) await wait(stepDuration[0])
      if (!active.current) return
      let current = install ? undefined : await connect()
      if (!active.current) return
      if (install || current?.driverMissing) {
        setStep(1)
        setStage('installing')
        await bridge.installVirtualGamepadDriver()
        if (!active.current) return
        const deadline = Date.now() + 180_000
        setStage('waiting')
        while (active.current && Date.now() < deadline) {
          await wait(2000)
          if (!active.current) return
          current = await connect()
          if (!current.driverMissing) break
          setStep(1)
          setStage('waiting')
        }
        if (!current || current.driverMissing) throw new Error('驱动检测超时，请完成安装后重新检测')
      }
      if (!active.current) return
      if (!current?.enabled) throw new Error(current?.error || '虚拟手柄连接失败')
      await wait(stepDuration[1])
      if (!active.current) return
      setStep(3)
      setStage('verifying')
      await wait(stepDuration[2])
      if (!active.current) return
      current = await bridge.getState()
      if (current.mode !== mode || !current.enabled || current.source === undefined) throw new Error('手柄连接已中断，请重新检测')
      for (const player of devices) {
        const device = current.devices[player]
        if (device.status !== 'connected' || device.slot === undefined) throw new Error(device.error || '未检测到虚拟手柄 ' + player)
      }
      setStep(4)
      setStage('connected')
      await wait(stepDuration[3])
    } catch (reason) {
      if (!active.current) return
      setError(reason instanceof Error ? reason.message : String(reason))
      setStage('error')
    } finally {
      if (active.current) setBusy(false)
    }
  }

  async function toggle() {
    if (!enabled) return runSetup()
    setBusy(true)
    try {
      if (await onToggle(false)) {
        setStage(undefined)
        setStep(1)
        setError('')
      }
    } finally {
      if (active.current) setBusy(false)
    }
  }

  const flow = busy || stage === 'error' ? stage : ready ? 'connected' : undefined
  const progress = busy ? [25, 50, 75, 92][step - 1] : ready ? 100 : 0
  const status = (busy || flow === 'error') && flow ? stages[flow][0] : ready ? '已就绪' : state.driverMissing ? '驱动未安装' : '待检测'
  const steps = [
    { title: '安装虚拟手柄驱动', description: connected ? '已检测到 ViGEmBus 驱动。' : '首次连接时自动检测，缺少驱动时启动安装程序。' },
    { title: '开启虚拟手柄连接', description: single ? '单手柄模式创建一台虚拟 Xbox 手柄。' : '双开模式创建虚拟手柄 A 和 B。' },
    { title: '检测虚拟手柄', description: connected ? '虚拟设备已连接，可以接收输入。' : '连接后自动检查设备和 XInput 槽位。' },
    { title: '去游戏里选择虚拟手柄', description: '请在游戏中选择设备，再回到手柄页确认对应名称。' },
  ]

  return <div className="modal-backdrop macro-controller-backdrop" onMouseDown={event => {
    if (event.target === event.currentTarget) onClose()
  }}>
    <section className="macro-controller-dialog" role="dialog" aria-modal="true" aria-labelledby="macro-controller-dialog-title">
      <div className={`macro-controller-setup${ready ? ' ready' : ''}${expanded ? ' expanded' : ''}${busy ? ' is-busy' : ''}`}>
        <header className="macro-controller-setup-head">
          <div className="macro-controller-setup-title">
            <span className="macro-controller-setup-icon"><Gamepad2 /></span>
            <div><h2 id="macro-controller-dialog-title">虚拟手柄设置</h2><p>{single ? '单手柄' : '双开'} · {ready ? '手柄支持已就绪' : '连接与检测'}</p></div>
          </div>
          <div className="macro-controller-setup-head-actions">
            <span role="status" className={`macro-controller-setup-status ${busy ? 'checking' : ready ? 'ready' : 'pending'}`}>
              {busy ? <RefreshCw className="macro-controller-status-spinner" /> : <i />}{status}
              {busy && <span className="macro-controller-loading-dots" aria-hidden="true"><b>.</b><b>.</b><b>.</b></span>}
            </span>
            <button type="button" className={`macro-controller-toggle${enabled ? ' on' : ''}`} onClick={toggle} disabled={busy} aria-pressed={enabled}>
              {enabled ? '手柄已开启' : '开启手柄'}<span className="macro-control-switch" aria-hidden="true"><i /></span>
            </button>
            <button type="button" className="icon-command compact" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} aria-label={expanded ? '收起手柄设置' : '展开手柄设置'}>
              {expanded ? <ChevronUp /> : <ChevronDown />}
            </button>
            <button type="button" className="icon-command compact" aria-label="关闭手柄设置" onClick={onClose}><X /></button>
          </div>
        </header>
        {expanded && <div className="macro-controller-setup-body">
          {flow && <div className={`macro-controller-flow-status ${flow}`}>
            {flow === 'connected' && !busy ? <CheckCircle2 /> : <RefreshCw className={busy ? 'macro-controller-spin' : undefined} />}
            <div><strong>{stages[flow][0]}</strong><small>{error || stages[flow][1]}</small></div>
            <div className="macro-controller-flow-progress" role="progressbar" aria-label="手柄设置进度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
              <i style={{ width: progress + '%' }} />
            </div>
          </div>}
          <ol className="macro-controller-setup-steps">
            {steps.map(({ title, description }, index) => {
              const number = index + 1
              const done = busy ? step > number : ready && number < 4
              const current = busy ? step === number : ready && number === 4
              return <li key={title} className={`${done ? 'done' : current ? 'current' : ''}${number === 4 ? ' macro-controller-game-step' : ''}`}
                aria-current={current ? 'step' : undefined}>
                <span className="macro-controller-step-no">{done ? <CheckCircle2 /> : number}</span>
                <div><strong>{title}</strong><small>{description}</small></div>
                {number === 1 && !connected && <button type="button" className="secondary-command" disabled={busy} onClick={() => void runSetup(true)}><Download />安装驱动</button>}
                {number === 2 && done && <span className="macro-controller-step-badge">已完成</span>}
                {number === 3 && <button type="button" className="secondary-command" disabled={busy} onClick={() => void runSetup()}>
                  <RefreshCw className={busy ? 'macro-controller-spin' : undefined} />{enabled ? '立即检测' : '连接并检测'}
                </button>}
                {number === 4 && devices.map(player => {
                  const device = state.devices[player]
                  return <span key={player} className="macro-controller-game-target">
                    <Gamepad2 /><span><small>{single ? '游戏内设置' : '手柄 ' + player}</small><b title={device.gameName}>{(enabled && device.gameName) || 'Xbox Controller'}</b></span><ArrowRight />
                  </span>
                })}
              </li>
            })}
          </ol>
          <div className="macro-controller-setup-foot"><ShieldCheck /><span>游戏中请选择虚拟 Xbox 手柄。XInput 槽位仅供排查连接问题。</span></div>
        </div>}
      </div>
    </section>
  </div>
}
