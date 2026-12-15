import { useEffect, useRef, useState, type ReactNode } from 'react'
import { FileText, Radar, Settings2, X } from 'lucide-react'
import { gameRadarMarkerScale, gameRadarRouteLimit, type GameRadarFailure, type GameRadarRouteMode, type GameRadarStatus, type GameRadarTarget } from '@/types/gameRadar'
import type { GameRadarIconLayer } from '@/types/gameRadarIcons'
import '../story/storyGuide.css'

const radarIconLayers = [
  { layer: 'entities', label: '实时实体图标', detail: '怪物稀有度、玩家、NPC、宝箱和神龛' },
  { layer: 'mechanics', label: '玩法专用图标', detail: '裂隙、探险、神庙传送门等' },
  { layer: 'boss', label: '首领位置', detail: '显示异界首领房，可选为寻路目标' },
] as const

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

const radarStatusText = {
  off: ['未连接'],
  'waiting-game': ['等待游戏启动', '启动游戏并切到游戏窗口。'],
  'waiting-focus': ['等待游戏前台', '切到游戏窗口以连接进程。'],
  connecting: ['正在连接', '正在检查能否读取游戏进程。'],
  connected: ['连接成功'],
} satisfies Record<Exclude<GameRadarStatus['phase'], 'failed'>, [string, string?]>

const radarFailureText = {
  'process-access': ['连接失败', '无法访问游戏进程。关闭地图雷达后重新开启可重试。'],
  'game-version': ['连接失败', '无法识别当前游戏版本。游戏更新后可能需要同步雷达支持。'],
  'game-read': ['读取失败', '暂时无法读取游戏进程。切回游戏窗口可继续检测。'],
  overlay: ['覆盖层启动失败', '可以重新开启地图雷达重试。'],
} satisfies Record<GameRadarFailure, [string, string]>

const radarTargetPrefix: Partial<Record<GameRadarTarget['kind'], string>> = { exit: '出口 · ', reward: '奖励 · ' }

export function useGameRadarStatus(onError?: (message: string) => void) {
  const radar = window.pob2GameRadar
  const [status, setStatus] = useState<GameRadarStatus | null | undefined>(radar ? undefined : null)

  useEffect(() => {
    if (!radar) return
    let active = true
    let receivedChange = false
    const unsubscribe = radar.onStatusChanged(next => {
      receivedChange = true
      if (active) setStatus(next)
    })
    void radar.getStatus().then(next => {
      if (active && !receivedChange) setStatus(next)
    }).catch(error => {
      if (active && !receivedChange) {
        setStatus(null)
        onError?.(`读取地图雷达状态失败：${errorText(error)}`)
      }
    })
    return () => { active = false; unsubscribe() }
  }, [onError, radar])

  return status
}

export function GameRadarControl({ status, onError, floating = false, toolbarControl }: {
  status: GameRadarStatus | null | undefined
  onError: (message: string) => void
  floating?: boolean
  toolbarControl?: ReactNode
}) {
  const radar = window.pob2GameRadar
  const [pending, setPending] = useState(false)
  const [draftMarkerScale, setDraftMarkerScale] = useState<number | null>(null)
  const markerScaleInput = useRef<HTMLInputElement>(null)
  const showMarkerScale = floating && Boolean(status)
  const markerScale = draftMarkerScale ?? status?.markerScale

  useEffect(() => {
    const input = markerScaleInput.current
    if (!showMarkerScale || !input || !radar) return
    // The native change event commits on release. React onChange also runs while dragging a range input.
    const saveScale = async () => {
      const scale = input.valueAsNumber
      onError('')
      try {
        await radar.setMarkerScale(scale)
      } catch (error) {
        onError(`保存点位缩放失败：${errorText(error)}`)
      } finally {
        setDraftMarkerScale(current => current === scale ? null : current)
      }
    }
    input.addEventListener('change', saveScale)
    return () => input.removeEventListener('change', saveScale)
  }, [onError, radar, showMarkerScale])

  const toggle = async () => {
    if (!radar || !status?.overlaysEnabled) return
    onError('')
    setPending(true)
    try {
      await radar.setEnabled(!status.enabled)
    } catch (error) {
      onError(`切换地图雷达失败：${errorText(error)}`)
    } finally {
      setPending(false)
    }
  }

  const setRoute = async (mode: GameRadarRouteMode, target: string) => {
    if (!radar) return
    onError('')
    setPending(true)
    try {
      await radar.setRoute(mode, target)
    } catch (error) {
      onError(`切换路线指引失败：${errorText(error)}`)
    } finally {
      setPending(false)
    }
  }

  const toggleMultiRoute = async () => {
    if (!radar || !status) return
    onError('')
    setPending(true)
    try {
      await radar.setMultiRoute(!status.multiRoute)
    } catch (error) {
      onError(`切换多路线失败：${errorText(error)}`)
    } finally {
      setPending(false)
    }
  }

  const toggleIconLayer = async (layer: GameRadarIconLayer) => {
    if (!radar || !status) return
    onError('')
    setPending(true)
    try {
      await radar.setIconLayer(layer, !status.iconLayers[layer])
    } catch (error) {
      onError(`切换雷达图标失败：${errorText(error)}`)
    } finally {
      setPending(false)
    }
  }

  const toggleOutline = async () => {
    if (!radar || !status) return
    onError('')
    setPending(true)
    try {
      await radar.setShowOutline(!status.showOutline)
    } catch (error) {
      onError(`切换地图轮廓失败：${errorText(error)}`)
    } finally {
      setPending(false)
    }
  }

  const openSettings = () => {
    onError('')
    void radar?.openSettings().catch(error => onError(`打开地图雷达设置失败：${errorText(error)}`))
  }

  const openDiagnostics = () => {
    onError('')
    void radar?.openDiagnostics().catch(error => onError(`打开地图雷达日志失败：${errorText(error)}`))
  }

  const [label, detail] = !status
    ? [status === null ? '地图雷达不可用' : '正在读取雷达状态…']
    : !status.overlaysEnabled
      ? ['游戏浮层已关闭', floating ? '请在主窗口的「游戏浮层」页面打开总开关。' : '打开总开关后即可启用地图雷达。']
      : status.phase === 'failed' ? radarFailureText[status.reason] : radarStatusText[status.phase]

  return <section className={`sg-control${floating ? '' : ' game-overlay-card'}`} aria-labelledby="sg-radar-title">
    <div className="sg-control-heading">
      <h2 id="sg-radar-title"><Radar size={19} aria-hidden="true" />{floating ? '地图雷达设置' : '地图雷达'}</h2>
      <button type="button" role="switch" aria-labelledby="sg-radar-title" aria-checked={status?.enabled ?? false}
        aria-describedby="sg-radar-description sg-radar-status"
        className="sg-control-switch" disabled={pending || !status?.overlaysEnabled} onClick={() => void toggle()}>
        <span className="sg-control-track" aria-hidden="true" />{status?.enabled ? '已开启' : '已关闭'}
      </button>
      {floating && <button type="button" className="sg-radar-close" aria-label="关闭设置窗口" title="关闭设置窗口（Esc）" onClick={() => window.close()}>
        <X size={16} aria-hidden="true" />
      </button>}
    </div>
    <p id="sg-radar-description" className="sg-control-description">
      {floating ? <><strong className="sg-radar-warning">读取游戏进程，请慎重开启。</strong>{' '}Tab 查看地形兴趣点。</>
        : '在游戏内按 Tab 打开大地图，查看地图出口、记录点和绕障路线。'}
    </p>
    {toolbarControl}
    <div className="game-overlay-card-footer">
      <div id="sg-radar-status" className="sg-control-status" data-phase={status?.phase} role="status">
        <strong>{label}</strong>
        {detail && <span>{detail}</span>}
      </div>
      <div className="sg-radar-actions">
        <button type="button" title="打开地图雷达日志" onClick={openDiagnostics} disabled={!status}>
          <FileText size={14} aria-hidden="true" />日志
        </button>
        {!floating && <button type="button" title="打开地图雷达设置（Ctrl+Shift+F9）"
          aria-keyshortcuts="Control+Shift+F9" onClick={openSettings} disabled={!status}>
          <Settings2 size={14} aria-hidden="true" />设置
        </button>}
      </div>
    </div>
    {floating && status && <>
      <div className="sg-radar-option sg-radar-scale" title="同时调整点位标记和文字大小">
        <label htmlFor="sg-radar-scale">点位缩放</label>
        <input id="sg-radar-scale" ref={markerScaleInput} type="range" {...gameRadarMarkerScale}
          value={markerScale} aria-valuetext={`${markerScale}%`} disabled={!radar}
          onChange={event => setDraftMarkerScale(event.currentTarget.valueAsNumber)} />
        <span aria-hidden="true">{markerScale}%</span>
      </div>
      <label className="sg-radar-option">
        路线指引
        <select value={status.routeMode} disabled={pending || !status.enabled}
          onChange={event => void setRoute(event.target.value as GameRadarRouteMode, status.routeTarget)}>
          <option value="walk">绕障路线</option>
          <option value="off">关闭</option>
        </select>
      </label>
      {status.enabled && status.routeMode !== 'off' && <label className="sg-radar-option" title="切回游戏并打开当前副本的大地图后，可以选择兴趣点">
        目标
        <select value={status.routeTarget} disabled={pending || !status.routeTargets.length}
          onChange={event => void setRoute(status.routeMode, event.target.value)}>
          <option value="">{status.routeTargets.length ? '自动（优先出口，其次首领房）' : '请切回游戏打开大地图'}</option>
          {status.routeTargets.map(target => <option key={target.id} value={target.id}>
            {`${radarTargetPrefix[target.kind] ?? ''}${target.label}${target.estimated ? '（预估）' : ''}`}
          </option>)}
        </select>
      </label>}
      <div className="sg-radar-multi-route">
        <span id="sg-radar-multi-route">多路线</span>
        <small id="sg-radar-multi-route-detail">最多同时显示 {gameRadarRouteLimit} 条路线</small>
        <button type="button" role="switch" aria-labelledby="sg-radar-multi-route" aria-describedby="sg-radar-multi-route-detail"
          aria-checked={status.multiRoute} className="sg-control-switch"
          disabled={pending || !status.overlaysEnabled || status.routeMode === 'off'} onClick={() => void toggleMultiRoute()}>
          <span className="sg-control-track" aria-hidden="true" />{status.multiRoute ? '已开启' : '已关闭'}
        </button>
      </div>
      <div className="sg-radar-multi-route">
        <span id="sg-radar-outline">地图轮廓</span>
        <small id="sg-radar-outline-detail">显示副本可通行边界</small>
        <button type="button" role="switch" aria-labelledby="sg-radar-outline" aria-describedby="sg-radar-outline-detail"
          aria-checked={status.showOutline} className="sg-control-switch"
          disabled={pending || !status.overlaysEnabled} onClick={() => void toggleOutline()}>
          <span className="sg-control-track" aria-hidden="true" />{status.showOutline ? '已开启' : '已关闭'}
        </button>
      </div>
      {radarIconLayers.map(({ layer, label, detail }) => <div className="sg-radar-multi-route" key={layer}>
        <span id={`sg-radar-${layer}`}>{label}</span>
        <small id={`sg-radar-${layer}-detail`}>{detail}</small>
        <button type="button" role="switch" aria-labelledby={`sg-radar-${layer}`} aria-describedby={`sg-radar-${layer}-detail`}
          aria-checked={status.iconLayers[layer]} className="sg-control-switch"
          disabled={pending || !status.overlaysEnabled} onClick={() => void toggleIconLayer(layer)}>
          <span className="sg-control-track" aria-hidden="true" />{status.iconLayers[layer] ? '已开启' : '已关闭'}
        </button>
      </div>)}
    </>}
  </section>
}

export function GameRadarSettings() {
  const [notice, setNotice] = useState('')
  const status = useGameRadarStatus(setNotice)
  return <main className="story-guide sg-radar-settings">
    <GameRadarControl status={status} onError={setNotice} floating />
    {notice && <p className="sg-radar-error" role="alert">{notice}</p>}
  </main>
}
