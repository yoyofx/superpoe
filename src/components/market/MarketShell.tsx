import { useEffect, useState } from 'react'
import { Archive, BellRing, Store } from 'lucide-react'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { GlobalNavigation } from '@/components/GlobalNavigation'
import { MarketPanel } from '@/components/market/MarketPanel'
import { MonitoringWorkspace } from '@/components/market/MonitoringWorkspace'
import { useTranslation } from '@/i18n/useTranslation'
import { MAX_ACTIVE_PURCHASE_TARGETS, type MarketMonitoringSnapshot } from '@/types/market'
import type { BuildRealm } from '@/types/tree'
import { uiText } from '@/i18n/uiLocale'

export type MarketWorkspaceView = 'market' | 'monitoring'

interface MarketShellProps {
  realm: BuildRealm
  suspended?: boolean
  view: MarketWorkspaceView
  onViewChange: (view: MarketWorkspaceView) => void
  monitoring: MarketMonitoringSnapshot | null
  onBack: () => void
  onLibrary: () => void
  onSettings: () => void
  onCommunity: () => void
  onRestoreWindowFrame?: () => void
}
export function MarketShell({ realm, suspended, view, onViewChange, monitoring, onBack, onLibrary, onSettings, onCommunity, onRestoreWindowFrame }: MarketShellProps) {
  const { lang } = useTranslation()
  const [createdMonitorId, setCreatedMonitorId] = useState<string>()
  const openCreatedMonitor = (id: string) => {
    setCreatedMonitorId(id)
    onViewChange('monitoring')
  }
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const armedCount = monitoring?.purchaseTargets.filter((target) => target.status === 'armed').length || 0
  const connectedCount = monitoring?.targets.filter((target) => target.connectionStatus === 'connected').length || 0
  const pendingCount = monitoring?.targets.reduce((total, target) => total + target.pendingOpportunityCount, 0) || 0
  const isActivelyMonitoring = armedCount > 0 && !monitoring?.globalPaused
  const monitoringSelected = view === 'monitoring'
  const monitoringTooltip = l(
    'Manage purchase targets and get alerts for matching new listings.',
    '管理购买目标，接收符合条件的新挂单提醒。',
    '管理購買目標，接收符合條件的新掛單提醒。',
    '구매 목표를 관리하고 조건에 맞는 새 매물 알림을 받습니다.',
  )
  useEffect(() => {
    const bridge = window.pob2Market
    if (!bridge) return
    return bridge.onEscape(() => {
      void bridge.deactivate().catch(() => {}).finally(onBack)
    })
  }, [onBack])
  return <>
    <WorkbenchPageHeader className="market-shell-header"
      title={l('Marketplace Enhancements', '集市增强', '市集增強', '거래소 강화')}
      subtitle={l('Market, library, and live monitoring', '集市、装备仓库与实时监控', '市集、裝備倉庫與即時監控', '거래소, 장비 라이브러리 및 실시간 모니터링')}
      navigationMode="workspace"
      onBack={onBack} onSettings={onSettings} onCommunity={onCommunity}
      onRestoreWindowFrame={onRestoreWindowFrame}
      actions={<button className="secondary-command toolbar-library-command" onClick={onLibrary} title={l('Open equipment library', '打开装备仓库', '開啟裝備倉庫', '장비 라이브러리 열기')} aria-label={l('Open equipment library', '打开装备仓库', '開啟裝備倉庫', '장비 라이브러리 열기')}><Archive /><span>{l('Equipment library', '装备仓库', '裝備倉庫', '장비 라이브러리')}</span></button>}
    >
      <div className="workspace-tabs-bar has-global-navigation">
        <nav className="workspace-tabs" aria-label={l('Marketplace Enhancements workspace', '集市增强页面', '市集增強頁面', '거래소 강화 작업 공간')}>
          <button className={view === 'market' ? 'active' : ''} aria-current={view === 'market' ? 'page' : undefined} onClick={() => onViewChange('market')}><Store /><span>{l('Market & Library', '集市与仓库', '市集與倉庫', '거래소 및 라이브러리')}</span></button>
          <button
            type="button"
            className={['monitoring-entry', monitoringSelected && 'active', isActivelyMonitoring && 'is-monitoring'].filter(Boolean).join(' ')}
            aria-current={monitoringSelected ? 'page' : undefined}
            title={monitoringTooltip}
            onClick={() => { setCreatedMonitorId(undefined); onViewChange('monitoring') }}
          >
            <span className="monitoring-tab-icon" aria-hidden="true"><BellRing /></span>
            <span>{l('Live Monitoring', '实时监控', '即時監控', '실시간 모니터링')}</span>
            {monitoring && <small className="monitoring-tab-count" title={`${monitoringTooltip}\n${l(`${armedCount}/${MAX_ACTIVE_PURCHASE_TARGETS} monitoring, ${connectedCount} connected`, `监控中 ${armedCount}/${MAX_ACTIVE_PURCHASE_TARGETS}，Live 已连接 ${connectedCount}`, `監控中 ${armedCount}/${MAX_ACTIVE_PURCHASE_TARGETS}，Live 已連線 ${connectedCount}`, `${armedCount}/${MAX_ACTIVE_PURCHASE_TARGETS} 모니터링, ${connectedCount} 연결됨`)}`}>{languagePrefix(lang, armedCount)}{armedCount}/{MAX_ACTIVE_PURCHASE_TARGETS}</small>}
            {pendingCount > 0 && <small className="monitoring-tab-alert" title={`${monitoringTooltip}\n${l(`${pendingCount} pending opportunities`, `${pendingCount} 个待处理机会`, `${pendingCount} 個待處理機會`, `대기 중인 기회 ${pendingCount}개`)}`}>{pendingCount}</small>}
          </button>
          <GlobalNavigation mode="workspace" />
        </nav>
      </div>
    </WorkbenchPageHeader>
    <main className="workspace-view">{view === 'market' ? <MarketPanel realm={realm} suspended={suspended} onMonitorCreated={openCreatedMonitor} /> : <MonitoringWorkspace initialTargetId={createdMonitorId} />}</main>
  </>
}

function languagePrefix(language: ReturnType<typeof useTranslation>['lang'], count: number): string {
  if (!count) return ''
  return uiText(language, '', '监控 ', '監控 ', '모니터링 ')
}
