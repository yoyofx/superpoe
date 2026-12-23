import { useEffect, useState } from 'react'
import { LocateFixed } from 'lucide-react'
import type { CampaignLogTrackingState } from '@/types/campaignStats'

export function CampaignRaceControlBar() {
  const api = window.pob2CampaignStats
  const available = Boolean(api?.getLogTrackingState && api?.setLogTrackingEnabled)
  const [tracking, setTracking] = useState<CampaignLogTrackingState | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!api?.getLogTrackingState) return
    let active = true
    const receive = (next: CampaignLogTrackingState) => {
      if (!active) return
      setTracking(next)
      setError('')
    }
    void api.getLogTrackingState().then(receive).catch((reason: unknown) => {
      if (active) setError(`读取竞速状态失败：${reason instanceof Error ? reason.message : String(reason)}`)
    })
    const unsubscribe = api.onLogTrackingStateChanged?.(receive)
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [])

  const toggle = async () => {
    if (!api?.setLogTrackingEnabled || !tracking || pending) return
    setPending(true)
    try {
      const next = await api.setLogTrackingEnabled(!tracking.enabled)
      setTracking(next)
      setError('')
    } catch (reason: unknown) {
      setError(`切换竞速状态失败：${reason instanceof Error ? reason.message : String(reason)}`)
    } finally {
      setPending(false)
    }
  }

  const enabled = tracking?.enabled === true
  let status = '正在读取竞速状态…'
  let detail = ''
  let phase: 'connected' | 'waiting-game' | 'failed' | undefined
  if (!available) {
    status = '仅桌面版可用'
    detail = '请在 SuperPoE2 客户端中开启竞速'
  } else if (error) {
    status = '竞速状态异常'
    detail = error
    phase = 'failed'
  } else if (tracking) {
    if (!tracking.enabled) {
      status = '竞速已关闭'
      detail = '开启后将启用日志追踪、打开计时器并切到故事开荒'
    } else if (!tracking.logPath) {
      status = '等待游戏目录'
      detail = '请在设置中确认当前区服的游戏目录'
      phase = 'waiting-game'
    } else {
      status = '竞速已开启'
      detail = tracking.logPath
      phase = 'connected'
    }
  }

  return <header className="sg-header campaign-race-control" aria-label="开启竞速">
    <div className="sg-controls">
      <section className="sg-control" aria-labelledby="campaign-race-control-title">
        <div className="sg-control-heading">
          <h2 id="campaign-race-control-title"><LocateFixed size={19} aria-hidden="true" />开启竞速</h2>
          <button
            type="button"
            role="switch"
            aria-label="开启竞速开关"
            aria-checked={enabled}
            aria-describedby="campaign-race-control-status"
            className="sg-control-switch"
            disabled={!available || !tracking || pending}
            onClick={() => void toggle()}
          >
            <span className="sg-control-track" aria-hidden="true" />
            {pending ? '切换中…' : enabled ? '已开启' : '已关闭'}
          </button>
        </div>
        <div id="campaign-race-control-status" className="sg-control-status" data-phase={phase} role="status" title={detail || status}>
          <strong>{status}</strong>
          {detail && <span>{detail}</span>}
        </div>
      </section>
    </div>
  </header>
}
