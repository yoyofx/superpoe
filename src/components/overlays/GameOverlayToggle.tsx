import { useState } from 'react'
import { Layers } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import { useGameRadarStatus } from './GameRadarControl'

export function GameOverlayToggle() {
  const { lang } = useTranslation()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const status = useGameRadarStatus()
  const bridge = window.pob2GameOverlays
  if (!bridge) return null

  const enabled = status?.overlaysEnabled ?? false
  const label = uiText(lang, 'Game overlays', '游戏浮层总开关', '遊戲浮層總開關', '게임 오버레이')
  const title = status === null
    ? uiText(lang, 'Game overlays unavailable', '游戏浮层不可用', '遊戲浮層無法使用', '게임 오버레이를 사용할 수 없음')
    : enabled
      ? uiText(lang, 'Turn off game overlays', '关闭游戏浮层', '關閉遊戲浮層', '게임 오버레이 끄기')
      : uiText(lang, 'Turn on game overlays', '开启游戏浮层', '開啟遊戲浮層', '게임 오버레이 켜기')

  const toggle = async () => {
    if (!status || pending) return
    setFailed(false)
    setPending(true)
    try {
      await bridge.setEnabled(!enabled)
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }

  return <>
    <button type="button" role="switch" className="icon-command game-overlay-toggle" aria-label={label}
      aria-checked={enabled} title={title} disabled={pending || !status} onClick={() => void toggle()}>
      <Layers aria-hidden="true" />
    </button>
    {failed && <div className="save-notice error" role="alert">
      {uiText(lang, 'Could not switch game overlays. Try again.', '切换游戏浮层失败，请重试。', '切換遊戲浮層失敗，請重試。', '게임 오버레이를 전환하지 못했습니다. 다시 시도하세요.')}
    </div>}
  </>
}
