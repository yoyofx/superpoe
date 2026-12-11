import { useEffect, useState, type ComponentProps } from 'react'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { BuildCenterNav } from '@/components/BuildCenter'
import { uiText } from '@/i18n/uiLocale'
import { useTranslation } from '@/i18n/useTranslation'
import { defaultGameOverlayClickActions, gameOverlayFeatures, isGameOverlayClickAction, type GameOverlayClickActions, type GameOverlayFeatureId } from '@/types/gameOverlays'
import { defaultGameRadarMarkerScale } from '@/types/gameRadar'
import { GameRadarControl, useGameRadarStatus } from './GameRadarControl'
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
  const [pending, setPending] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [toolbarActions, setToolbarActions] = useState<GameOverlayClickActions | null>(null)
  const [savingToolbarAction, setSavingToolbarAction] = useState(false)
  const status = useGameRadarStatus(setNotice)
  const bridge = window.pob2GameOverlays
  const enabled = status?.overlaysEnabled ?? false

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

  const saveToolbarAction = async (id: GameOverlayFeatureId, action: string) => {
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

  const clickActions = toolbarActions ?? defaultGameOverlayClickActions
  const toolbarControl = (id: GameOverlayFeatureId) => <label className="game-overlay-toolbar-action">
    <span>工具栏点击</span>
    <select aria-label={`${gameOverlayFeatures[id].label}工具栏点击操作`} value={clickActions[id]}
      disabled={!toolbarActions || savingToolbarAction} onChange={event => void saveToolbarAction(id, event.target.value)}>
      <option value="settings">打开设置</option>
      <option value="toggle">{gameOverlayFeatures[id].toggleLabel}</option>
    </select>
  </label>

  const toggleOverlays = async () => {
    if (!bridge || !status) return
    setNotice('')
    setPending(true)
    try {
      await bridge.setEnabled(!enabled)
    } catch (error) {
      setNotice(`切换游戏浮层失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setPending(false)
    }
  }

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
          <div className="game-overlays-intro">
            <p id="game-overlays-description">开启后，游戏顶部的状态图标会执行卡片中选定的操作，点击齿轮可返回此页。关闭总开关会暂停所有浮层，再开启时恢复此前启用的功能。</p>
            <p className="sg-radar-warning">部分浮层会读取游戏进程，请慎重开启。</p>
          </div>
          <div className="game-overlays-actions">
            <button type="button" onClick={() => setPreviewOpen(true)}>测试显示</button>
            <div className="game-overlays-master">
              <span id="game-overlays-master-label">浮层总开关</span>
              <button type="button" role="switch" className="sg-control-switch" aria-labelledby="game-overlays-master-label"
                aria-describedby="game-overlays-description" aria-checked={enabled} disabled={pending || !bridge || !status}
                onClick={() => void toggleOverlays()}>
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
        markerScale={status?.markerScale ?? defaultGameRadarMarkerScale} />}
    </div>
  </>
}
