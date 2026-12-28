import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Settings2, Timer } from 'lucide-react'

export function MapTimerCard({ overlaysEnabled, onError, toolbarControl, toolbarVisibilityControl }: {
  overlaysEnabled: boolean
  onError: (message: string) => void
  toolbarControl: ReactNode
  toolbarVisibilityControl?: ReactNode
}) {
  const desktop = window.pob2Desktop
  const [visible, setVisible] = useState<boolean | null>(null)
  const [pending, setPending] = useState(false)
  const visibilityRevision = useRef(0)
  const reportError = (action: string, error: unknown) => onError(`${action}失败：${error instanceof Error ? error.message : String(error)}`)

  useEffect(() => {
    if (!desktop) return
    let active = true
    const unsubscribe = desktop.onTimerVisibilityChanged(next => {
      visibilityRevision.current += 1
      if (active) setVisible(next)
    })
    const revision = visibilityRevision.current
    void desktop.getTimerVisibility().then(next => {
      if (active && visibilityRevision.current === revision) setVisible(next)
    }).catch((error: unknown) => {
      if (active) onError(`读取计时器状态失败：${error instanceof Error ? error.message : String(error)}`)
    })
    return () => { active = false; unsubscribe() }
  }, [desktop, onError])

  const toggle = async () => {
    if (!desktop || visible === null || pending || (!overlaysEnabled && !visible)) return
    onError('')
    setPending(true)
    const revision = visibilityRevision.current
    try {
      const next = await desktop.setTimerVisibility(!visible)
      if (visibilityRevision.current === revision) setVisible(next)
    } catch (error) {
      reportError('切换计时窗显示', error)
    } finally {
      setPending(false)
    }
  }

  const openSettings = () => {
    onError('')
    void desktop?.openTimerSettings?.().catch(error => reportError('打开计时器设置', error))
  }

  const status = !desktop ? '计时器不可用' : visible === null ? '正在读取状态…' : visible ? '显示中' : '已隐藏'

  return <section className="sg-control game-overlay-card" aria-labelledby="game-timer-title">
    <div className="sg-control-heading">
      <h2 id="game-timer-title"><Timer size={19} aria-hidden="true" />地图计时器</h2>
      <div className="sg-control-heading-actions">{toolbarVisibilityControl}<button type="button" role="switch" aria-labelledby="game-timer-title" aria-checked={visible === true}
        aria-describedby="game-timer-description game-timer-status" className="sg-control-switch"
        disabled={pending || visible === null || (!overlaysEnabled && !visible)} onClick={() => void toggle()}>
        <span className="sg-control-track" aria-hidden="true" />{visible ? '已开启' : '已关闭'}
      </button></div>
    </div>
    <p id="game-timer-description" className="sg-control-description">显示异界地图用时、剧情开荒计时或系统时间。</p>
    {toolbarControl}
    <div className="game-overlay-card-footer">
      <div id="game-timer-status" className="sg-control-status" data-phase={visible ? 'connected' : 'off'} role="status">
        <strong>{status}</strong>
        {!overlaysEnabled && visible === false && <span>开启总开关后即可显示计时窗。</span>}
      </div>
      <button type="button" onClick={openSettings} disabled={!desktop?.openTimerSettings} aria-label="打开地图计时器设置">
        <Settings2 size={14} aria-hidden="true" />设置
      </button>
    </div>
  </section>
}
