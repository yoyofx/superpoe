import { useEffect } from 'react'
import { Activity, CircleStop, LoaderCircle, Play } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import { subscribeGameRuntime, useGameRuntimeStore } from '@/store/gameRuntimeStore'
import type { GameDirectoryRealm } from '@/types/gameDirectory'

interface GameRuntimeIndicatorProps {
  realm?: GameDirectoryRealm
  launching?: boolean
  onLaunch?: () => void
}

export function GameRuntimeIndicator({ realm, launching = false, onLaunch }: GameRuntimeIndicatorProps = {}) {
  const { lang } = useTranslation()
  const game = useGameRuntimeStore((state) => state.game)
  const runtimeRunning = game.status === 'foreground' || game.status === 'background'
  const running = runtimeRunning && (!realm || game.clientRealm === 'unknown' || game.clientRealm === realm)
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)

  useEffect(() => subscribeGameRuntime(), [])

  const label = running
    ? l('Game running', '游戏运行中', '遊戲執行中', '게임 실행 중')
    : game.status === 'stopped'
      ? l('Game not running', '游戏未运行', '遊戲未執行', '게임이 실행 중이 아님')
      : l('Checking game status', '正在检测游戏运行状态', '正在偵測遊戲執行狀態', '게임 상태 확인 중')
  const detail = running
    ? `${label} · ${game.status === 'foreground' ? l('Foreground', '前台', '前景', '포그라운드') : l('Background', '后台', '背景', '백그라운드')}`
    : label
  const launchable = realm === 'global' && Boolean(onLaunch)
  const launchDetail = lang === 'zh-rCN' || lang === 'zh-rTW'
    ? l(
      'Launch the Global client with Traditional Chinese UI (--language zh-TW)',
      '快捷启动国际服，自动使用繁体中文界面（--language zh-TW）',
      '快捷啟動國際服，自動使用繁體中文介面（--language zh-TW）',
      '글로벌 클라이언트를 중국어(번체) UI로 실행합니다(--language zh-TW).',
    )
    : l('Launch the Global client', '快捷启动国际服', '快捷啟動國際服', '글로벌 게임 실행')
  const tooltip = launchable
    ? running
      ? `${detail} · ${l('Click to focus the game', '点击切回游戏', '點擊切回遊戲', '클릭하여 게임으로 전환')}`
      : launchDetail
    : realm === 'cn' && !running
      ? l('Tencent CN only shows running status', '腾讯服仅显示运行状态', '騰訊服僅顯示執行狀態', '텐센트 서버는 실행 상태만 표시합니다')
      : detail
  const className = `global-game-status ${launching ? 'unknown' : running ? 'running' : game.status}${launchable ? ' launchable' : ''}`
  const content = <span className="global-game-status-icon">{launching ? <LoaderCircle className="spinning" /> : running || game.status === 'unknown' ? <Activity /> : launchable ? <Play /> : <CircleStop />}<i /></span>

  if (!launchable) {
    return <div className={className} role="status" aria-live="polite" aria-label={tooltip} data-tooltip={tooltip} tabIndex={0}>{content}</div>
  }
  return <button type="button" className={className} disabled={launching} onClick={onLaunch} aria-label={tooltip} aria-busy={launching} data-tooltip={tooltip}>{content}</button>
}
