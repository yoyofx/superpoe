import { BuildCenterNav } from '@/components/BuildCenter'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { POB_RUNTIME_VERSION, SUPERPOE_GAME_VERSION, SUPERPOE_NAME, SUPERPOE_VERSION_LABEL } from '@/engine/appVersion'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import { Cpu, Gamepad2, Info } from 'lucide-react'

interface AboutPageProps {
  onBack: () => void
  onSettings: () => void
  onCenter: () => void
  onLibrary: () => void
  onTradeCenter: () => void
  onCurrencyMarket: () => void
  onStoryGuide: () => void
  onGameOverlays: () => void
  onCommunity: () => void
  onReference: () => void
}

export function AboutPage({ onBack, onSettings, onCenter, onLibrary, onTradeCenter, onCurrencyMarket, onStoryGuide, onGameOverlays, onCommunity, onReference }: AboutPageProps) {
  const { lang } = useTranslation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  return (
    <>
      <WorkbenchPageHeader title={l('About', '关于', '關於', '정보')} onBack={onBack} onSettings={onSettings} onCommunity={onCommunity} />
      <div className="build-center about-page">
        <BuildCenterNav active="about" showBrand={false} onCenter={onCenter} onLibrary={onLibrary} onTradeCenter={onTradeCenter} onCurrencyMarket={onCurrencyMarket} onStoryGuide={onStoryGuide} onGameOverlays={onGameOverlays} onCommunity={onCommunity} onReference={onReference} onAbout={() => {}} />
        <main className="build-center-content about-page-content">
          <section className="about-island">
            <header className="about-island-hero">
              <span className="about-brand-mark" aria-hidden="true">
                <img src="/assets/ui/superpoe2-logo.png" alt="" />
              </span>
              <div className="about-brand-copy">
                <div className="about-brand-title">
                  <h2>{SUPERPOE_NAME}</h2>
                  <span className="about-version-pill"><i aria-hidden="true" />{SUPERPOE_VERSION_LABEL}</span>
                </div>
                <p>{l('Path of Exile 2 build analysis and management tool', 'Path of Exile 2 构筑分析与管理工具', 'Path of Exile 2 構築分析與管理工具', 'Path of Exile 2 빌드 분석 및 관리 도구')}</p>
              </div>
            </header>
            <dl className="about-details">
              <div className="about-detail-card">
                <span className="about-detail-icon" aria-hidden="true"><Info /></span>
                <dt>{l('Application version', '应用版本', '應用程式版本', '애플리케이션 버전')}</dt>
                <dd>{SUPERPOE_VERSION_LABEL}</dd>
              </div>
              <div className="about-detail-card">
                <span className="about-detail-icon" aria-hidden="true"><Gamepad2 /></span>
                <dt>{l('Game version', '游戏版本', '遊戲版本', '게임 버전')}</dt>
                <dd>PoE2 {SUPERPOE_GAME_VERSION}</dd>
              </div>
              <div className="about-detail-card">
                <span className="about-detail-icon" aria-hidden="true"><Cpu /></span>
                <dt>{l('Calculation engine', '计算引擎', '計算引擎', '계산 엔진')}</dt>
                <dd>PoB Lua Runtime {POB_RUNTIME_VERSION}</dd>
              </div>
            </dl>
          </section>
        </main>
      </div>
    </>
  )
}
