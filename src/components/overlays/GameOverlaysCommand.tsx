import { useState } from 'react'
import { AlertTriangle, Layers } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import { useGameRadarStatus } from './GameRadarControl'

export function useGameOverlaysSwitch(onError: (message: string) => void) {
  const { lang } = useTranslation()
  const status = useGameRadarStatus(onError)
  const [pending, setPending] = useState(false)
  const bridge = window.pob2GameOverlays
  const enabled = status?.overlaysEnabled ?? false
  const disabled = pending || !bridge || !status

  const toggle = async () => {
    if (disabled) return
    onError('')
    setPending(true)
    try {
      await bridge.setEnabled(!enabled)
    } catch (error) {
      const message = uiText(lang, 'Could not toggle in-game overlays', '切换游戏浮层失败', '切換遊戲浮層失敗', '게임 오버레이를 전환하지 못했습니다')
      onError(`${message} · ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setPending(false)
    }
  }

  return { status, enabled, disabled, toggle }
}

export function GameOverlaysCommand() {
  const { lang } = useTranslation()
  const [notice, setNotice] = useState('')
  const { status, enabled, disabled, toggle } = useGameOverlaysSwitch(setNotice)
  const label = uiText(lang, 'In-game overlays', '游戏浮层总开关', '遊戲浮層總開關', '게임 오버레이 전원')
  const action = enabled
    ? uiText(lang, 'Disable in-game overlays', '关闭游戏浮层', '關閉遊戲浮層', '게임 오버레이 끄기')
    : uiText(lang, 'Enable in-game overlays', '开启游戏浮层', '開啟遊戲浮層', '게임 오버레이 켜기')
  return <>
    <button type="button" className="icon-command toolbar-game-overlays-button" title={status ? action : label}
      aria-label={label} aria-pressed={enabled} disabled={disabled} onClick={() => void toggle()}>
      <Layers aria-hidden="true" />
    </button>
    {notice && <div className="save-notice error" role="alert"><AlertTriangle aria-hidden="true" /><span>{notice}</span></div>}
  </>
}
