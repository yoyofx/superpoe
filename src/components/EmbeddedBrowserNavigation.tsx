import { Archive, BarChart3, BookOpen, ChartNoAxesCombined, Headphones, Info, LayoutDashboard, Layers, Store } from 'lucide-react'

import { uiText } from '@/i18n/uiLocale'
import { useTranslation } from '@/i18n/useTranslation'

export type EmbeddedBrowserModule = 'community' | 'reference'

interface EmbeddedBrowserNavigationProps {
  active: EmbeddedBrowserModule
  onCenter: () => void
  onLibrary: () => void
  onTradeCenter: () => void
  onCurrencyMarket: () => void
  onCampaignStats: () => void
  onGameOverlays: () => void
  onCommunity: () => void
  onReference: () => void
  onAbout: () => void
}

export function EmbeddedBrowserNavigation({
  active,
  onCenter,
  onLibrary,
  onTradeCenter,
  onCurrencyMarket,
  onCampaignStats,
  onGameOverlays,
  onCommunity,
  onReference,
  onAbout,
}: EmbeddedBrowserNavigationProps) {
  const { lang } = useTranslation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const entries = [
    { key: 'center', icon: LayoutDashboard, label: l('Builds', '构筑', '構築', '빌드'), title: l('Build center', '构筑中心', '構築中心', '빌드 센터'), onClick: onCenter },
    { key: 'library', icon: Archive, label: l('Library', '仓库', '倉庫', '보관함'), title: l('Equipment library', '装备仓库', '裝備倉庫', '장비 라이브러리'), onClick: onLibrary },
    { key: 'trade', icon: Store, label: l('Trade', '交易', '交易', '거래'), title: l('Marketplace Enhancements', '集市增强', '市集增強', '거래소 강화'), onClick: onTradeCenter },
    { key: 'currency', icon: ChartNoAxesCombined, label: l('Currency', '通货', '通貨', '화폐'), title: l('Currency market', '通货行情', '通貨行情', '화폐 시세'), onClick: onCurrencyMarket },
    { key: 'campaign-stats', icon: BarChart3, label: l('Stats', '竞速', '競速', '통계'), title: l('Campaign statistics', '竞速统计', '競速統計', '캠페인 통계'), onClick: onCampaignStats },
    { key: 'game-overlays', icon: Layers, label: l('Overlays', '游戏浮层', '遊戲浮層', '오버레이'), title: l('In-Game Overlays', '游戏浮层', '遊戲浮層', '게임 오버레이'), onClick: onGameOverlays },
    { key: 'community', icon: Headphones, label: l('Community', '社区', '社群', '커뮤니티'), title: l('Voice community', '语音社区', '語音社群', '음성 커뮤니티'), onClick: onCommunity },
    { key: 'reference', icon: BookOpen, label: l('Reference', '资料', '資料', '참고'), title: l('Reference', '资料参考', '資料參考', '참고 자료'), onClick: onReference },
    { key: 'about', icon: Info, label: l('About', '关于', '關於', '정보'), title: l('About SuperPoE', '关于 SuperPoE', '關於 SuperPoE', 'SuperPoE 정보'), onClick: onAbout },
  ] as const

  return (
    <nav className="embedded-browser-module-links" aria-label={l('App modules', '应用模块', '應用模組', '앱 모듈')}>
        {entries.map(({ key, icon: Icon, label, title, onClick }) => (
          <button key={key} type="button" className={`embedded-browser-module-link${active === key ? ' active' : ''}`} onClick={onClick} aria-current={active === key ? 'page' : undefined} title={title}>
            <Icon aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
    </nav>
  )
}
