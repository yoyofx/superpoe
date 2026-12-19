import { useEffect, useState, type ComponentProps } from 'react'
import { Layers, MonitorPlay } from 'lucide-react'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { BuildCenterNav } from '@/components/BuildCenter'
import { uiText } from '@/i18n/uiLocale'
import { useTranslation } from '@/i18n/useTranslation'
import { defaultGameOverlayClickActions, gameOverlayClickFeatures, isGameOverlayClickAction, type GameOverlayClickActions, type GameOverlayClickFeatureId } from '@/types/gameOverlays'
import { defaultGameRadarMarkerScale, defaultGameRadarOutlineOpacity } from '@/types/gameRadar'
import { GameRadarControl } from './GameRadarControl'
import { useGameOverlaysSwitch } from './GameOverlaysCommand'
import { GameOverlayPreview } from './GameOverlayPreview'
import { MapTimerCard } from './MapTimerCard'
import './gameOverlays.css'

type Props = Omit<ComponentProps<typeof BuildCenterNav>, 'active' | 'showBrand'> & {
  onBack: () => void
  onSettings: () => void
}

export function GameOverlaysPage({ onBack, onSettings, ...nav }: Props) {
  const { lang } = useTranslation()
  const [notice, setNotice] = useState('')
  const [previewOpen, setPreviewOpen] = useState(false)
  const [toolbarActions, setToolbarActions] = useState<GameOverlayClickActions | null>(null)
  const [savingToolbarAction, setSavingToolbarAction] = useState(false)
  const { status, enabled, disabled, toggle } = useGameOverlaysSwitch(setNotice)
  const bridge = window.pob2GameOverlays

  useEffect(() => {
    if (!bridge) return
    let active = true
    void bridge.getToolbarActions().then(actions => {
      if (active) setToolbarActions(actions)
    }).catch((error: unknown) => {
      if (active) setNotice(`读取工具栏操作失败：${error instanceof Error ? error.message : String(error)}`)
    })
    return () => { active = false }
  }, [bridge])

  const saveToolbarAction = async (id: GameOverlayClickFeatureId, action: string) => {
    if (!bridge || !toolbarActions || savingToolbarAction || !isGameOverlayClickAction(action)) return
    setNotice('')
    setSavingToolbarAction(true)
    try {
      setToolbarActions(await bridge.setToolbarAction(id, action))
    } catch (error) {
      setNotice(`保存工具栏操作失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setSavingToolbarAction(false)
    }
  }

  const openReferenceOverlay = () => {
    if (!bridge) {
      setNotice('资料参考浮层需要 Windows 桌面版。')
      return
    }
    setNotice('')
    void Promise.resolve().then(() => bridge.openReferenceOverlay()).catch((error: unknown) => {
      setNotice(`打开资料参考浮层失败：${error instanceof Error ? error.message : String(error)}`)
    })
  }

  const clickActions = toolbarActions ?? defaultGameOverlayClickActions
  const toolbarControl = (id: GameOverlayClickFeatureId) => <label className="game-overlay-toolbar-action">
    <span>工具栏点击</span>
    <select aria-label={`${gameOverlayClickFeatures[id].label}工具栏点击操作`} value={clickActions[id]}
      disabled={!toolbarActions || savingToolbarAction} onChange={event => void saveToolbarAction(id, event.target.value)}>
      <option value="settings">打开设置</option>
      <option value="toggle">{gameOverlayClickFeatures[id].toggleLabel}</option>
    </select>
  </label>

  return <>
    <WorkbenchPageHeader
      title={uiText(lang, 'In-Game Overlays', '游戏浮层', '遊戲浮層', '게임 오버레이')}
      subtitle={uiText(lang, 'Manage in-game overlays', '管理游戏内辅助显示', '管理遊戲內輔助顯示', '게임 내 오버레이 관리')}
      onBack={onBack} onSettings={onSettings} onCommunity={nav.onCommunity}
    />
    <div className="build-center game-overlays-page">
      <BuildCenterNav {...nav} active="game-overlays" showBrand={false} />
      <main className="build-center-content game-overlays-content">
        <header className="game-overlays-header">
          <div className="game-overlays-hero">
            <span className="game-overlays-hero-mark" aria-hidden="true">
              <Layers />
            </span>
            <div className="game-overlays-intro">
              <div className="game-overlays-hero-title">
                <h2>顶部悬浮工具栏</h2>
                <span className={`game-overlays-state${enabled ? ' active' : ''}`}>
                  <i aria-hidden="true" />{enabled ? '运行中' : '已暂停'}
                </span>
              </div>
              <p id="game-overlays-description">开启后，游戏顶部的工具栏会显示状态图标、集市增强和资料参考入口。点击状态图标会执行卡片中选定的操作，点击集市增强可直接打开对应工作区，点击资料参考会在游戏上方打开无边框、可拖动、始终置顶的资料参考浮层，点击齿轮可返回此页。程序启动时会自动开启总开关，手动关闭后会记住选择；关闭总开关会暂停所有浮层，再开启时恢复此前启用的功能。</p>
              <p className="sg-radar-warning">部分浮层会读取游戏进程，请慎重开启。</p>
            </div>
          </div>
          <div className="game-overlays-actions">
            <button type="button" className="game-overlays-preview-button" onClick={() => setPreviewOpen(true)}>
              <MonitorPlay size={15} aria-hidden="true" />测试显示
            </button>
            <div className="game-overlays-master">
              <span id="game-overlays-master-label">浮层总开关</span>
              <button type="button" role="switch" className="sg-control-switch" aria-labelledby="game-overlays-master-label"
                aria-describedby="game-overlays-description" aria-checked={enabled} disabled={disabled}
                onClick={() => void toggle()}>
                <span className="sg-control-track" aria-hidden="true" />{enabled ? '已开启' : '已关闭'}
              </button>
            </div>
          </div>
        </header>
        {(!bridge || (status === null && !notice)) && <p className="game-overlays-notice" role="status">游戏浮层需要 Windows 桌面版。</p>}
        {notice && <p className="game-overlays-notice game-overlays-error" role="alert">{notice}</p>}
        <div className="game-overlays-cards">
          <GameRadarControl status={status} onError={setNotice} toolbarControl={toolbarControl('map-radar')} />
          <MapTimerCard overlaysEnabled={enabled} onError={setNotice} toolbarControl={toolbarControl('map-timer')} />
        </div>
      </main>
      {previewOpen && <GameOverlayPreview onClose={() => setPreviewOpen(false)} onError={setNotice} clickActions={clickActions}
        onOpenMarketEnhancement={nav.onTradeCenter}
        onOpenReferenceBrowser={openReferenceOverlay}
        markerScale={status?.markerScale ?? defaultGameRadarMarkerScale}
        outlineOpacity={status?.outlineOpacity ?? defaultGameRadarOutlineOpacity} />}
    </div>
  </>
}
