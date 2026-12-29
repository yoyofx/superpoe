import { BuildCenterNav } from '@/components/BuildCenter'
import { Changelog } from '@/components/Changelog'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { POB_RUNTIME_VERSION, SUPERPOE_GAME_VERSION, SUPERPOE_NAME, SUPERPOE_VERSION_LABEL } from '@/engine/appVersion'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import { ChartNoAxesCombined, Cpu, Gamepad2, Info, Layers3, Radar, Store } from 'lucide-react'

interface AboutPageProps {
  view: 'about' | 'changelog'
  onBack: () => void
  onSettings: () => void
  onCenter: () => void
  onLibrary: () => void
  onTradeCenter: () => void
  onCurrencyMarket: () => void
  onCampaignStats: () => void
  onGameOverlays: () => void
  onMacros: () => void
  onCommunity: () => void
  onReference: () => void
  onAbout: () => void
}

export function AboutPage({ view, onBack, onSettings, onCenter, onLibrary, onTradeCenter, onCurrencyMarket, onCampaignStats, onGameOverlays, onMacros, onCommunity, onReference, onAbout }: AboutPageProps) {
  const { lang } = useTranslation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const principles = [
    {
      title: l('Local calculation first', '本地计算优先', '本地計算優先', '로컬 계산 우선'),
      text: l(
        'Build parsing and core PoB2 calculations run on your machine, so saved builds stay ready for analysis.',
        '构筑解析和 PoB2 核心计算在电脑本地完成，已有构筑可以随时打开分析。',
        '構築解析和 PoB2 核心計算在電腦本地完成，已有構築可以隨時開啟分析。',
        '빌드 파싱과 핵심 PoB2 계산은 내 컴퓨터에서 실행되어 저장한 빌드를 언제든 열어 분석할 수 있습니다.',
      ),
    },
    {
      title: l('Following upstream', '跟随上游更新', '跟隨上游更新', '업스트림과 함께 업데이트'),
      text: l(
        'Resources, translations and calculation semantics track game versions on a baseline of upstream data from Path of Building, PoeCharm and related projects.',
        '以 Path of Building、PoeCharm 等上游数据为基线，随游戏版本同步资源、翻译与计算语义。',
        '以 Path of Building、PoeCharm 等上游資料為基準，隨遊戲版本同步資源、翻譯與計算語意。',
        'Path of Building, PoeCharm 등 업스트림 데이터를 기준으로 게임 버전에 맞춰 리소스, 번역, 계산 방식을 함께 갱신합니다.',
      ),
    },
    {
      title: l('One continuous workflow', '衔接完整流程', '銜接完整流程', '하나의 이어지는 흐름'),
      text: l(
        'From importing a build and organizing gear to timing maps and reviewing runs, the whole loop lives in one desktop workbench.',
        '从导入一套 BD、整理装备，到进图计时与复盘，都在同一张桌面工作台完成。',
        '從匯入一套 BD、整理裝備，到進圖計時與復盤，都在同一張桌面工作台完成。',
        '빌드를 가져와 장비를 정리하고, 맵 타이머와 기록 복기까지 하나의 데스크톱 작업대에서 이어집니다.',
      ),
    },
  ]
  const pillars = [
    {
      icon: Layers3,
      title: l('Build workbench', '构筑工作台', '構築工作台', '빌드 작업대'),
      text: l(
        'Import or create PoB2 builds, adjust passives, ascendancies and weapon sets on the visual tree, and inspect stats and skill DPS through the local Lua runtime.',
        '导入或新建 PoB2 构筑，在可视化天赋树中调整天赋、升华与武器组，并通过本地 Lua 运行时查看属性和技能 DPS。',
        '匯入或新建 PoB2 構築，在視覺化天賦樹中調整天賦、昇華與武器組，並透過本地 Lua 執行環境查看屬性和技能 DPS。',
        'PoB2 빌드를 가져오거나 새로 만들고, 시각적 패시브 트리에서 패시브·승천·무기 세트를 조정하며 로컬 Lua 런타임으로 능력치와 스킬 DPS를 확인합니다.',
      ),
    },
    {
      icon: Store,
      title: l('Gear and trade', '装备与集市', '裝備與集市', '장비와 거래소'),
      text: l(
        'Organize a shared gear library and browse the official trade sites for both realms, with favorites, filters, item try-on and live monitoring connected in one flow.',
        '统一管理装备仓库，浏览国服与国际服官方集市；收藏、筛选、试穿与实时监控衔接，减少来回切换。',
        '統一管理裝備倉庫，瀏覽國服與國際服官方集市；收藏、篩選、試穿與即時監控銜接，減少來回切換。',
        '장비 보관함을 통합 관리하고 중국·글로벌 서버 공식 거래소를 둘러보며, 즐겨찾기·필터·장비 착용 비교·실시간 모니터링을 한 흐름으로 연결합니다.',
      ),
    },
    {
      icon: ChartNoAxesCombined,
      title: l('Markets and filters', '行情与过滤', '行情與過濾', '시세와 필터'),
      text: l(
        'Check currency markets for both realms and organize or install live filter schemes, keeping price references and item filtering inside the trade workbench.',
        '查看双区服通货行情，整理和安装实时过滤器方案，把价格信息与物品筛选放在交易工作台内。',
        '查看雙區服通貨行情，整理和安裝即時過濾器方案，把價格資訊與物品篩選放在交易工作台內。',
        '두 서버의 화폐 시세를 확인하고 실시간 필터 구성을 정리·설치해, 가격 정보와 아이템 필터링을 거래 작업대 안에서 처리합니다.',
      ),
    },
    {
      icon: Radar,
      title: l('In-game assistance', '游戏内辅助', '遊戲內輔助', '게임 내 보조'),
      text: l(
        'A transparent overlay toolbar, map radar, map timers and six-chapter campaign race statistics give you immediate reference for mapping, leveling and review.',
        '透明浮层工具栏、地图雷达、地图计时器与六章故事竞速统计，为进图、开荒和复盘提供即时参考。',
        '透明浮層工具列、地圖雷達、地圖計時器與六章故事競速統計，為進圖、開荒和復盤提供即時參考。',
        '투명 오버레이 도구 모음, 맵 레이더, 맵 타이머, 6장 캠페인 레이스 통계로 맵 사냥과 육성, 기록 복기에 필요한 정보를 바로 확인합니다.',
      ),
    },
  ]
  return (
    <>
      <WorkbenchPageHeader title={view === 'changelog' ? l('Release Notes', '更新说明', '更新說明', '업데이트 내역') : l('About', '关于', '關於', '정보')} onBack={onBack} onSettings={onSettings} onCommunity={onCommunity} />
      <div className="build-center about-page">
        <BuildCenterNav active={view} showBrand={false} onCenter={onCenter} onLibrary={onLibrary} onTradeCenter={onTradeCenter} onCurrencyMarket={onCurrencyMarket} onCampaignStats={onCampaignStats} onGameOverlays={onGameOverlays} onMacros={onMacros} onCommunity={onCommunity} onReference={onReference} onAbout={onAbout} />
        <main key={view} className="build-center-content about-page-content">
          {view === 'changelog' ? <Changelog /> : <section className="about-island">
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
            <div className="about-story">
              <div className="about-story-copy">
                <span className="about-eyebrow">{l('About the workbench', '关于这款工作台', '關於這款工作台', '작업대 소개')}</span>
                <h3>{l('Turn build ideas into results you can understand.', '把构筑想法，变成看得懂的结果。', '把構築想法，變成看得懂的結果。', '빌드 아이디어를 이해할 수 있는 결과로 만듭니다.')}</h3>
                <p>{l(
                  'SuperPoE2 is a desktop workbench for Path of Exile 2 players. It brings build management, passive and skill analysis, gear organization, trade reference and in-game assistance into one place, so planning, iterating and playing no longer live in separate tools.',
                  'SuperPoE2 是面向 Path of Exile 2 玩家的桌面工作台。它把构筑管理、天赋与技能分析、装备整理、交易参考和游戏内辅助放进同一个界面，让规划、调整与实战不再分散在不同的工具里。',
                  'SuperPoE2 是面向 Path of Exile 2 玩家的桌面工作台。它把構築管理、天賦與技能分析、裝備整理、交易參考和遊戲內輔助放進同一個介面，讓規劃、調整與實戰不再分散在不同的工具裡。',
                  'SuperPoE2는 Path of Exile 2 플레이어를 위한 데스크톱 작업대입니다. 빌드 관리, 패시브와 스킬 분석, 장비 정리, 거래 참고, 게임 내 보조 기능을 한 화면에 모아 기획과 조정, 실전이 여러 도구로 흩어지지 않도록 합니다.',
                )}</p>
                <p>{l(
                  'Built on Path of Building data and calculation semantics, build parsing and core calculations run locally, while the interface and resources keep pace with game and upstream updates.',
                  '以 Path of Building 的数据与计算语义为基础，构筑解析和核心计算在本机完成；界面与资源则随游戏版本和上游数据持续更新。',
                  '以 Path of Building 的資料與計算語意為基礎，構築解析和核心計算在本機完成；介面與資源則隨遊戲版本和上游資料持續更新。',
                  'Path of Building의 데이터와 계산 방식을 기반으로 빌드 파싱과 핵심 계산은 로컬에서 실행되며, 화면과 리소스는 게임 버전과 업스트림 데이터에 맞춰 계속 갱신됩니다.',
                )}</p>
              </div>
              <aside className="about-principles" aria-label={l('Design principles', '设计取向', '設計取向', '설계 방향')}>
                <h4>{l('Design principles', '设计取向', '設計取向', '설계 방향')}</h4>
                <ul>
                  {principles.map(principle => <li key={principle.title}><strong>{principle.title}</strong><span>{principle.text}</span></li>)}
                </ul>
              </aside>
            </div>
            <section className="about-capabilities" aria-labelledby="about-capabilities-title">
              <header className="about-capabilities-head">
                <h3 id="about-capabilities-title">{l('One connected workflow', '一处完成的工作流', '一處完成的工作流程', '하나로 이어지는 작업 흐름')}</h3>
                <span>{l('From build planning and trade reference to in-game play', '从构筑规划，到交易参考与游戏内实战', '從構築規劃，到交易參考與遊戲內實戰', '빌드 기획부터 거래 참고, 게임 내 실전까지')}</span>
              </header>
              <div className="about-pillar-grid">
                {pillars.map(({ icon: Icon, title, text }) => <article className="about-pillar" key={title}>
                  <span className="about-pillar-icon" aria-hidden="true"><Icon /></span>
                  <h4>{title}</h4>
                  <p>{text}</p>
                </article>)}
              </div>
            </section>
          </section>}
        </main>
      </div>
    </>
  )
}
