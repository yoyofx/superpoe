import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, FileText, Radar, Settings2, X } from 'lucide-react'
import {
  defaultGameRadarOutlineOpacity, gameRadarMarkerScale, gameRadarOutlineOpacity, gameRadarRouteLimit,
  type GameRadarFailure, type GameRadarRouteMode, type GameRadarStatus, type GameRadarTarget,
} from '@/types/gameRadar'
import type { GameRadarIconLayer } from '@/types/gameRadarIcons'
import '../story/storyGuide.css'

const radarIconLayers = [
  { layer: 'entities', label: '实时实体', detail: '怪物、玩家、NPC、宝箱' },
  { layer: 'mechanics', label: '玩法图标', detail: '裂隙、探险、神庙' },
  { layer: 'boss', label: '首领位置', detail: '异界首领房' },
] as const

type RadarRouteChoice = 'off' | 'single' | 'multi'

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

export function GameRadarControl({ status, onError, floating = false, toolbarControl, toolbarVisibilityControl }: {
  status: GameRadarStatus | null | undefined
  onError: (message: string) => void
  floating?: boolean
  toolbarControl?: ReactNode
  toolbarVisibilityControl?: ReactNode
}) {
  const radar = window.pob2GameRadar
  const [pending, setPending] = useState(false)
  const [draftMarkerScale, setDraftMarkerScale] = useState<number | null>(null)
  const [draftOutlineOpacity, setDraftOutlineOpacity] = useState<number | null>(null)
  const [displayOpen, setDisplayOpen] = useState(false)
  const markerScaleInput = useRef<HTMLInputElement>(null)
  const outlineOpacityInput = useRef<HTMLInputElement>(null)
  const showMarkerScale = floating && Boolean(status)
  const showOutlineOpacity = floating && displayOpen && Boolean(status?.showOutline)
  const markerScale = draftMarkerScale ?? status?.markerScale
  const outlineOpacity = draftOutlineOpacity ?? status?.outlineOpacity ?? defaultGameRadarOutlineOpacity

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

  useEffect(() => {
    const input = outlineOpacityInput.current
    if (!showOutlineOpacity || !input || !radar) return
    const saveOpacity = async () => {
      const opacity = input.valueAsNumber
      onError('')
      try {
        await radar.setOutlineOpacity(opacity)
      } catch (error) {
        onError(`保存轮廓透明度失败：${errorText(error)}`)
      } finally {
        setDraftOutlineOpacity(current => current === opacity ? null : current)
      }
    }
    input.addEventListener('change', saveOpacity)
    return () => input.removeEventListener('change', saveOpacity)
  }, [onError, radar, showOutlineOpacity])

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

  const setRouteChoice = async (choice: RadarRouteChoice) => {
    if (!radar || !status) return
    onError('')
    setPending(true)
    try {
      const nextMode: GameRadarRouteMode = choice === 'off' ? 'off' : 'walk'
      if (status.routeMode !== nextMode) await radar.setRoute(nextMode, status.routeTarget)
      if (choice !== 'off') {
        const nextMultiRoute = choice === 'multi'
        if (status.multiRoute !== nextMultiRoute) await radar.setMultiRoute(nextMultiRoute)
      }
    } catch (error) {
      onError(`切换路线指引失败：${errorText(error)}`)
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
  const routeChoice: RadarRouteChoice = !status
    ? 'off'
    : status.routeMode === 'off' ? 'off' : status.multiRoute ? 'multi' : 'single'
  const enabledDisplayLabels = status ? [
    status.showOutline ? '轮廓' : '',
    status.iconLayers.entities ? '实体' : '',
    status.iconLayers.mechanics ? '玩法' : '',
    status.iconLayers.boss ? '首领' : '',
  ].filter(Boolean) : []
  const displaySummary = enabledDisplayLabels.length === 4
    ? '全部显示'
    : enabledDisplayLabels.length ? enabledDisplayLabels.join('、') : '全部隐藏'

  return <section className={`sg-control${floating ? '' : ' game-overlay-card'}`} aria-labelledby="sg-radar-title">
    <div className="sg-control-heading">
      <h2 id="sg-radar-title"><Radar size={19} aria-hidden="true" />{floating ? '地图雷达设置' : '地图雷达'}</h2>
      <div className="sg-control-heading-actions">{toolbarVisibilityControl}<button type="button" role="switch" aria-labelledby="sg-radar-title" aria-checked={status?.enabled ?? false}
        aria-describedby="sg-radar-description sg-radar-status"
        className="sg-control-switch" disabled={pending || !status?.overlaysEnabled} onClick={() => void toggle()}>
        <span className="sg-control-track" aria-hidden="true" />{status?.enabled ? '已开启' : '已关闭'}
      </button></div>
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
        <select value={routeChoice} disabled={pending || !status.enabled}
          onChange={event => void setRouteChoice(event.target.value as RadarRouteChoice)}>
          <option value="off">关闭</option>
          <option value="single">单路线</option>
          <option value="multi">多路线（最多 {gameRadarRouteLimit} 条）</option>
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
      <div className="sg-radar-display">
        <button type="button" className="sg-radar-display-toggle" aria-expanded={displayOpen}
          aria-controls="sg-radar-display-options" onClick={() => setDisplayOpen(open => !open)}>
          <span>显示内容</span>
          <small>{displaySummary}</small>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        {displayOpen && <div id="sg-radar-display-options" className="sg-radar-display-options">
          <label className="sg-radar-display-option" title="显示副本可通行边界">
            <input type="checkbox" checked={status.showOutline} disabled={pending || !status.overlaysEnabled}
              onChange={() => void toggleOutline()} />
            <span><strong>地图轮廓</strong><small>可通行边界</small></span>
          </label>
          {radarIconLayers.map(({ layer, label, detail }) => <label className="sg-radar-display-option" key={layer} title={detail}>
            <input type="checkbox" checked={status.iconLayers[layer]} disabled={pending || !status.overlaysEnabled}
              onChange={() => void toggleIconLayer(layer)} />
            <span><strong>{label}</strong><small>{detail}</small></span>
          </label>)}
          {status.showOutline && <div className="sg-radar-outline-opacity" title="调整地图轮廓线条的透明度">
            <label htmlFor="sg-radar-outline-opacity">轮廓透明度</label>
            <input id="sg-radar-outline-opacity" ref={outlineOpacityInput} type="range" {...gameRadarOutlineOpacity}
              value={outlineOpacity} aria-valuetext={`${outlineOpacity}%`} disabled={pending || !status.overlaysEnabled}
              onChange={event => setDraftOutlineOpacity(event.currentTarget.valueAsNumber)} />
            <span aria-hidden="true">{outlineOpacity}%</span>
          </div>}
        </div>}
      </div>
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
