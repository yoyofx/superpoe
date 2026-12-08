import { useState, type ComponentProps } from 'react'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { BuildCenterNav } from '@/components/BuildCenter'
import { uiText } from '@/i18n/uiLocale'
import { useTranslation } from '@/i18n/useTranslation'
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
  const status = useGameRadarStatus(setNotice)
  const bridge = window.pob2GameOverlays
  const enabled = status?.overlaysEnabled ?? false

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
            <p id="game-overlays-description">开启后，游戏顶部会显示各浮层的状态图标，点击工具栏的齿轮即可返回此页。关闭总开关会暂停所有浮层，再开启时恢复此前启用的功能。</p>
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
          <GameRadarControl status={status} onError={setNotice} />
          <MapTimerCard overlaysEnabled={enabled} onError={setNotice} />
        </div>
      </main>
      {previewOpen && <GameOverlayPreview onClose={() => setPreviewOpen(false)} />}
    </div>
  </>
}
