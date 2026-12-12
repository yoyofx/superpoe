import { ArrowLeft, Headphones, Settings } from 'lucide-react'
import { GameRuntimeIndicator } from '@/components/GameRuntimeIndicator'
import { SUPERPOE_NAME, SUPERPOE_VERSION_LABEL } from '@/engine/appVersion'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import { AccountStatus } from '@/components/AuthGate'
import { AgentLauncher } from '@/agent/AgentWorkspace'

interface WorkbenchPageHeaderProps {
  title: string
  subtitle: string
  onBack: () => void
  onSettings: () => void
  onCommunity: () => void
}

export function WorkbenchPageHeader({ title, subtitle, onBack, onSettings, onCommunity }: WorkbenchPageHeaderProps) {
  const { lang } = useTranslation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  return (
    <header className="workbench-header workbench-page-header">
      <div className="app-command-bar">
        <div className="app-brand" aria-label={SUPERPOE_NAME}>
          <img className="app-brand-logo" src="/assets/ui/superpoe2-logo.png" alt="" />
          <span><strong>{SUPERPOE_NAME}</strong><small>{SUPERPOE_VERSION_LABEL}</small></span>
        </div>
        <div className="market-shell-title">
          <button type="button" className="icon-command compact" onClick={onBack} title={l('Back to previous page', '返回上一页', '返回上一頁', '이전 페이지로 돌아가기')} aria-label={l('Back to previous page', '返回上一页', '返回上一頁', '이전 페이지로 돌아가기')}><ArrowLeft /></button>
          <span><strong role="heading" aria-level={1}>{title}</strong><small>{subtitle}</small></span>
        </div>
        <div className="command-actions">
          <GameRuntimeIndicator />
          <button type="button" className="icon-command" onClick={onCommunity} title={l('Open voice community', '打开语音社区', '開啟語音社群', '음성 커뮤니티 열기')} aria-label={l('Open voice community', '打开语音社区', '開啟語音社群', '음성 커뮤니티 열기')}><Headphones /></button>
          <AgentLauncher />
          <button type="button" className="icon-command" onClick={onSettings} title={l('Global settings', '全局设置', '全域設定', '전역 설정')} aria-label={l('Global settings', '全局设置', '全域設定', '전역 설정')}><Settings /></button>
          <AccountStatus />
        </div>
      </div>
    </header>
  )
}
