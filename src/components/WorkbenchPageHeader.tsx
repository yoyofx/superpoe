import type { ReactNode } from 'react'
import { ArrowLeft, Headphones, PanelTopOpen, Settings } from 'lucide-react'
import { GameRuntimeIndicator } from '@/components/GameRuntimeIndicator'
import { GameOverlaysCommand } from '@/components/overlays/GameOverlaysCommand'
import { SUPERPOE_NAME, SUPERPOE_VERSION_LABEL } from '@/engine/appVersion'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import { AccountStatus } from '@/components/AuthGate'
import { AgentLauncher } from '@/agent/AgentWorkspace'
import { GlobalNavigation, type GlobalNavigationMode } from '@/components/GlobalNavigation'

interface WorkbenchPageHeaderProps {
  title: string
  subtitle?: string
  actions?: ReactNode
  inlineContent?: ReactNode
  children?: ReactNode
  className?: string
  onBack: () => void
  navigationMode?: GlobalNavigationMode
  onSettings: () => void
  onCommunity?: () => void
  onRestoreWindowFrame?: () => void
}

export function WorkbenchPageHeader({ title, subtitle, actions, inlineContent, children, className, onBack, navigationMode = 'menu', onSettings, onCommunity, onRestoreWindowFrame }: WorkbenchPageHeaderProps) {
  const { lang } = useTranslation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const restoreWindowFrame = l('Restore window frame', '恢复窗口边框', '恢復視窗邊框', '창 테두리 복원')
  return (
    <header className={['workbench-header', !children && 'workbench-page-header', inlineContent && 'has-inline-content', className].filter(Boolean).join(' ')}>
      <div className="app-command-bar">
        <div className="app-brand" aria-label={SUPERPOE_NAME}>
          <img className="app-brand-logo" src="/assets/ui/superpoe2-logo.png" alt="" />
          <span><strong>{SUPERPOE_NAME}</strong><small>{SUPERPOE_VERSION_LABEL}</small></span>
        </div>
        <div className="market-shell-title">
          {navigationMode === 'menu' && <GlobalNavigation />}
          <button type="button" className="icon-command compact back-command" onClick={onBack} title={l('Go back', '返回上一页', '返回上一頁', '이전 페이지로 돌아가기')} aria-label={l('Go back', '返回上一页', '返回上一頁', '이전 페이지로 돌아가기')}><ArrowLeft /></button>
          <span><strong role="heading" aria-level={1}>{title}</strong>{subtitle && <small>{subtitle}</small>}</span>
        </div>
        {inlineContent}
        <div className="command-actions">
          {onRestoreWindowFrame && <button type="button" className="secondary-command window-frame-restore-command" onClick={onRestoreWindowFrame} title={restoreWindowFrame} aria-label={restoreWindowFrame}><PanelTopOpen /><span>{restoreWindowFrame}</span></button>}
          {actions}
          <GameRuntimeIndicator />
          <GameOverlaysCommand />
          <button type="button" className="icon-command" onClick={onCommunity} disabled={!onCommunity} title={l('Open voice community', '打开语音社区', '開啟語音社群', '음성 커뮤니티 열기')} aria-label={l('Open voice community', '打开语音社区', '開啟語音社群', '음성 커뮤니티 열기')}><Headphones /></button>
          <AgentLauncher />
          <button type="button" className="icon-command" onClick={onSettings} title={l('Global settings', '全局设置', '全域設定', '전역 설정')} aria-label={l('Global settings', '全局设置', '全域設定', '전역 설정')}><Settings /></button>
          <AccountStatus />
        </div>
      </div>
      {children}
    </header>
  )
}
