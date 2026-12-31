import { useEffect, useState, type ComponentProps } from 'react'
import { BookOpen, Calculator, Eye, EyeOff, Gamepad2, Keyboard, Layers, MonitorPlay, Search, Settings2, Store } from 'lucide-react'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { BuildCenterNav } from '@/components/BuildCenter'
import { uiText } from '@/i18n/uiLocale'
import { AutoPotionPanel } from '@/components/AutoPotionPanel'
import { useTranslation } from '@/i18n/useTranslation'
import { defaultGameOverlayClickActions, gameOverlayActionFeatures, gameOverlayClickFeatures, isGameOverlayClickAction, type GameOverlayClickActions, type GameOverlayClickFeatureId, type GameOverlayFeatureId, type GameOverlayToolbarVisibility } from '@/types/gameOverlays'
import { defaultGameRadarMarkerScale, defaultGameRadarOutlineOpacity } from '@/types/gameRadar'
import { DEFAULT_PRICE_CHECK_HOTKEY } from '@/types/market'
import { GameRadarControl } from './GameRadarControl'
import { useGameOverlaysSwitch } from './GameOverlaysCommand'
import { GameOverlayPreview } from './GameOverlayPreview'
import { MapTimerCard } from './MapTimerCard'
import './gameOverlays.css'

type Props = Omit<ComponentProps<typeof BuildCenterNav>, 'active' | 'showBrand'> & {
  onBack: () => void
  onSettings: () => void
  onControllerCoop: () => void
  priceCheckEnabled: boolean
  priceCheckHotkey: string
}

export function GameOverlaysPage({ onBack, onSettings, onControllerCoop, priceCheckEnabled, priceCheckHotkey, ...nav }: Props) {
  const { lang } = useTranslation()
  const [notice, setNotice] = useState('')
  const [previewOpen, setPreviewOpen] = useState(false)
  const [toolbarActions, setToolbarActions] = useState<GameOverlayClickActions | null>(null)
  const [toolbarVisibility, setToolbarVisibility] = useState<GameOverlayToolbarVisibility | null>(null)
  const [savingToolbarAction, setSavingToolbarAction] = useState(false)
  const { status, enabled, disabled, toggle } = useGameOverlaysSwitch(setNotice)
  const bridge = window.pob2GameOverlays
  const [savingCoop, setSavingCoop] = useState(false)
  const coopEnabled = status?.controllerCoopOverlayEnabled ?? false

  const toggleCoopOverlay = async () => {
    if (!bridge || !status || savingCoop) return
    setNotice('')
    setSavingCoop(true)
    try {
      await bridge.setControllerCoopEnabled(!coopEnabled)
    } catch (error) {
      setNotice(`保存手柄双开浮层设置失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setSavingCoop(false)
    }
  }

  useEffect(() => {
    if (!bridge) return
    let active = true
    void Promise.all([bridge.getToolbarActions(), bridge.getToolbarVisibility()]).then(([actions, visibility]) => {
      if (!active) return
      setToolbarActions(actions)
      setToolbarVisibility(visibility)
    }).catch((error: unknown) => {
      if (active) setNotice(`读取工具栏配置失败：${error instanceof Error ? error.message : String(error)}`)
    })
    return () => { active = false }
  }, [bridge])

  const saveToolbarAction = async (id: GameOverlayClickFeatureId, action: string) => {
    if (!bridge || !toolbarActions || savingToolbarAction || !isGameOverlayClickAction(action)) return
    setNotice('')
    setSavingToolbarAction(true)
    try {
      setToolbarActions(await bridge.setToolbarAction(id, action))
    } catch (error) {
      setNotice(`保存工具栏操作失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setSavingToolbarAction(false)
    }
  }

  const openReferenceOverlay = () => {
    if (!bridge) {
      setNotice('资料参考浮层需要 Windows 桌面版。')
      return
    }
    setNotice('')
    void Promise.resolve().then(() => bridge.openReferenceOverlay()).catch((error: unknown) => {
      setNotice(`打开资料参考浮层失败：${error instanceof Error ? error.message : String(error)}`)
    })
  }

  const openEquipmentCalculator = () => {
    if (!bridge) {
      setNotice('装备计算器需要 Windows 桌面版。')
      return
    }
    setNotice('')
    void bridge.openEquipmentCalculator().catch((error: unknown) => {
      setNotice('打开装备计算器失败：' + (error instanceof Error ? error.message : String(error)))
    })
  }

  const clickActions = toolbarActions ?? defaultGameOverlayClickActions
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const toolbarFeatures = { ...gameOverlayClickFeatures, ...gameOverlayActionFeatures }
  const toolbarVisibilityControl = (id: GameOverlayFeatureId) => {
    const visible = toolbarVisibility?.[id] ?? true
    return <label className={'game-overlay-toolbar-visibility' + (visible ? ' visible' : ' hidden')} title={visible ? '已显示在顶部工具栏' : '已从顶部工具栏隐藏'}>
      <input type="checkbox" aria-label={`在顶部工具栏显示${toolbarFeatures[id].label}`} checked={visible} disabled={!toolbarVisibility} onChange={event => {
        if (!bridge) return
        void bridge.setToolbarVisibility(id, event.target.checked).then(setToolbarVisibility).catch((error: unknown) => setNotice(`保存工具栏显示设置失败：${error instanceof Error ? error.message : String(error)}`))
      }} />
      {visible ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
    </label>
  }

  const toolbarControl = (id: GameOverlayClickFeatureId) => <label className="game-overlay-toolbar-action">
    <span>工具栏点击</span>
    <select aria-label={`${gameOverlayClickFeatures[id].label}工具栏点击操作`} value={clickActions[id]}
      disabled={!toolbarActions || savingToolbarAction} onChange={event => void saveToolbarAction(id, event.target.value)}>
      <option value="settings">打开设置</option>
      <option value="toggle">{gameOverlayClickFeatures[id].toggleLabel}</option>
    </select>
  </label>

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
          <div className="game-overlays-hero">
            <span className="game-overlays-hero-mark" aria-hidden="true">
              <Layers />
            </span>
            <div className="game-overlays-intro">
              <div className="game-overlays-hero-title">
                <h2>顶部悬浮工具栏</h2>
                <span className={`game-overlays-state${enabled ? ' active' : ''}`}>
                  <i aria-hidden="true" />{enabled ? '运行中' : '已暂停'}
                </span>
              </div>
              <p id="game-overlays-description">开启后，游戏顶部的工具栏会显示状态图标、集市增强和资料参考入口。点击状态图标会执行卡片中选定的操作，点击集市增强可直接打开对应工作区，点击资料参考会在游戏上方打开无边框、可拖动、始终置顶的资料参考浮层，点击齿轮可返回此页。程序启动时会自动开启总开关，手动关闭后会记住选择；关闭总开关会暂停所有浮层，再开启时恢复此前启用的功能。</p>
              <p className="sg-radar-warning">部分浮层会读取游戏进程，请慎重开启。</p>
            </div>
          </div>
          <div className="game-overlays-actions">
            <button type="button" className="game-overlays-preview-button" onClick={() => setPreviewOpen(true)}>
              <MonitorPlay size={15} aria-hidden="true" />测试显示
            </button>
            <div className="game-overlays-master">
              <span id="game-overlays-master-label">浮层总开关</span>
              <button type="button" role="switch" className="sg-control-switch" aria-labelledby="game-overlays-master-label"
                aria-describedby="game-overlays-description" aria-checked={enabled} disabled={disabled}
                onClick={() => void toggle()}>
                <span className="sg-control-track" aria-hidden="true" />{enabled ? '已开启' : '已关闭'}
              </button>
            </div>
          </div>
        </header>
        {(!bridge || (status === null && !notice)) && <p className="game-overlays-notice" role="status">游戏浮层需要 Windows 桌面版。</p>}
        {notice && <p className="game-overlays-notice game-overlays-error" role="alert">{notice}</p>}
        <section className="game-overlays-tools" aria-labelledby="game-overlays-tools-title">
          <div className="game-overlays-tools-heading">
            <div>
              <span className="game-overlays-section-kicker">{l('WORKSPACE TOOLS', '工作区工具', '工作區工具', '워크스페이스 도구')}</span>
              <h2 id="game-overlays-tools-title">{l('Overlay companion tools', '游戏内辅助工具', '遊戲內輔助工具', '게임 보조 도구')}</h2>
            </div>
            <p>{l('Open the tools you use alongside the game from one place.', '把游戏中常用的辅助工具集中到这里。', '把遊戲中常用的輔助工具集中到這裡。', '게임과 함께 사용하는 도구를 한곳에서 엽니다.')}</p>
          </div>
          <div className="game-overlays-card-grid">
            <GameRadarControl status={status} onError={setNotice} toolbarControl={toolbarControl('map-radar')} toolbarVisibilityControl={toolbarVisibilityControl('map-radar')} />
            <MapTimerCard overlaysEnabled={enabled} onError={setNotice} toolbarControl={toolbarControl('map-timer')} toolbarVisibilityControl={toolbarVisibilityControl('map-timer')} />
            <section className="sg-control game-overlay-card" aria-labelledby="game-coop-title">
              <div className="sg-control-heading">
                <h2 id="game-coop-title"><Gamepad2 size={19} aria-hidden="true" />手柄双开</h2>
                <div className="sg-control-heading-actions">
                  {toolbarVisibilityControl('controller-coop')}
                  <button type="button" role="switch" className="sg-control-switch" aria-label="手柄双开状态条"
                    aria-describedby="game-coop-description" aria-checked={coopEnabled} disabled={!bridge || !status || savingCoop}
                    onClick={() => void toggleCoopOverlay()}>
                    <span className="sg-control-track" aria-hidden="true" />{coopEnabled ? '已开启' : '已关闭'}
                  </button>
                </div>
              </div>
              <p id="game-coop-description" className="sg-control-description">在游戏顶部显示当前控制目标 A + B、A 或 B，切换时短暂高亮。</p>
              {toolbarControl('controller-coop')}
              <div className="game-overlay-card-footer">
                <div className="sg-control-status" data-phase={enabled && coopEnabled ? 'connected' : 'off'}>
                  <strong>{!coopEnabled ? '状态条已关闭' : !enabled ? '浮层总开关已关闭' : '开启双开后显示'}</strong>
                  <span>游戏在前台时显示在顶部工具栏下方。</span>
                </div>
                <button type="button" onClick={onControllerCoop}><Gamepad2 size={14} aria-hidden="true" />双开控制</button>
              </div>
            </section>
            <article className="game-overlay-tool-card price-tool-card">
              <div className="game-overlay-tool-heading">
                <span className="game-overlay-tool-icon" aria-hidden="true"><Search /></span>
                <div><h3>{l('Price Checker', '查价器', '查價器', '가격 확인')}</h3><p>{l('Copy an item in game, then use the global shortcut to open its price check.', '在游戏中复制物品后，使用全局快捷键打开查价器。', '在遊戲中複製物品後，使用全域快捷鍵開啟查價器。', '게임에서 아이템을 복사한 뒤 전역 단축키로 가격 확인을 엽니다.')}</p></div>
              </div>
              <div className="game-overlay-tool-shortcut"><span>{priceCheckEnabled ? l('Enabled shortcut', '已启用快捷键', '已啟用快捷鍵', '활성화된 단축키') : l('Shortcut disabled', '快捷键已关闭', '快捷鍵已關閉', '단축키 비활성화')}</span><kbd>{priceCheckHotkey || DEFAULT_PRICE_CHECK_HOTKEY}</kbd></div>
              <div className="game-overlay-tool-actions">
                <button type="button" className="secondary" onClick={onSettings}><Settings2 size={14} aria-hidden="true" />{l('Manage settings', '管理查价设置', '管理查價設定', '설정 관리')}</button>
              </div>
            </article>
            <article className="game-overlay-tool-card equipment-calculator-tool-card">
              <div className="game-overlay-tool-heading">
                <span className="game-overlay-tool-icon" aria-hidden="true"><Calculator /></span>
                <div><h3>装备计算器</h3><p>开启后持续读取当前悬停的装备，并计算它放入活动构筑后的属性变化。</p></div>
                <div className="game-overlay-tool-heading-actions">{toolbarVisibilityControl('equipment-calculator')}</div>
              </div>
              <div className="game-overlay-tool-status"><i aria-hidden="true" />悬停捕获与 PoB 计算可用</div>
              <div className="game-overlay-tool-info">
                <strong>使用方式</strong>
                <p>打开顶部工具栏开关后，移动鼠标悬停其他装备会自动更新结果。计算使用当前活动构筑，不会修改构筑。</p>
              </div>
              <div className="game-overlay-tool-actions">
                <button type="button" className="secondary" onClick={openEquipmentCalculator}><Calculator size={14} aria-hidden="true" />开启计算器</button>
                {toolbarControl('equipment-calculator')}
              </div>
            </article>
            <article className="game-overlay-tool-card macro-tool-card">
              <div className="game-overlay-tool-heading">
                <span className="game-overlay-tool-icon" aria-hidden="true"><Keyboard /></span>
                <div><h3>{l('Key Sprites', '按键精灵', '按鍵精靈', '키 스프라이트')}</h3><p>{l('Record and run keyboard or mouse sequences while you play.', '录制并执行键盘或鼠标操作序列。', '錄製並執行鍵盤或滑鼠操作序列。', '게임 중 키보드 또는 마우스 순서를 녹화하고 실행합니다.')}</p></div>
                <div className="game-overlay-tool-heading-actions">{toolbarVisibilityControl('macros')}</div>
              </div>
              <div className="game-overlay-tool-status"><i aria-hidden="true" />{l('Macro workspace available', '按键精灵工作区可用', '按鍵精靈工作區可用', '키 스프라이트 작업 공간 사용 가능')}</div>
              <div className="game-overlay-tool-info">
                <strong>{l('What it provides', '功能说明', '功能說明', '제공 기능')}</strong>
                <p>{l('Create trigger keys, record steps, choose execution modes, and configure keyboard or mouse output.', '设置触发键、录制操作步骤、选择执行方式，并配置键盘或鼠标输出。', '設定觸發鍵、錄製操作步驟、選擇執行方式，並設定鍵盤或滑鼠輸出。', '트리거 키, 실행 순서, 실행 방식을 설정하고 키보드 또는 마우스 출력을 구성합니다.')}</p>
              </div>
              <div className="game-overlay-tool-actions">
                <button type="button" className="secondary" onClick={nav.onMacros}><Keyboard size={14} aria-hidden="true" />{l('Open Key Sprites', '打开按键精灵', '開啟按鍵精靈', '키 스프라이트 열기')}</button>
                {toolbarControl('macros')}
              </div>
            </article>
            <article className="game-overlay-tool-card auto-potion-tool-card">
              <div className="game-overlay-tool-heading">
                <div><h3>{l('Auto potion', '自动喝药', '自動喝藥', '자동 물약')}</h3>
                  <p>{l('Set life and mana thresholds and bindings separately.', '分别设置生命和魔力的使用阈值与按键。', '分別設定生命和魔力的使用閾值與按鍵。', '생명력과 마나 기준치 및 키를 각각 설정합니다.')}</p>
                </div>
              </div>
              <AutoPotionPanel language={lang} />
            </article>
            <article className="game-overlay-tool-card market-tool-card">
              <div className="game-overlay-tool-heading">
                <span className="game-overlay-tool-icon" aria-hidden="true"><Store /></span>
                <div><h3>{l('Marketplace Enhancements', '集市增强', '市集增強', '거래소 강화')}</h3><p>{l('Search the market, inspect equipment, and manage live monitoring in the existing workspace.', '搜索市场、查看装备并管理实时监控。', '搜尋市集、檢視裝備並管理即時監控。', '거래소 검색, 장비 확인, 실시간 모니터링을 한곳에서 관리합니다.')}</p></div>
                <div className="game-overlay-tool-heading-actions">{toolbarVisibilityControl('market-enhancement')}</div>
              </div>
              <div className="game-overlay-tool-status"><i aria-hidden="true" />{l('Market workspace ready', '集市工作区可用', '市集工作區可用', '거래소 작업 공간 사용 가능')}</div>
              <div className="game-overlay-tool-info">
                <strong>{l('What it provides', '功能说明', '功能說明', '제공 기능')}</strong>
                <p>{l('Search listings, inspect equipment details, and manage live market monitoring from the marketplace workspace.', '用于搜索市场物品、查看装备详情，并在集市工作区管理实时监控。', '用於搜尋市集物品、檢視裝備詳情，並在市集工作區管理即時監控。', '거래소 작업 공간에서 매물을 검색하고 장비 상세 정보와 실시간 모니터링을 관리합니다.')}</p>
              </div>
                          </article>
            <article className="game-overlay-tool-card reference-tool-card">
              <div className="game-overlay-tool-heading">
                <span className="game-overlay-tool-icon" aria-hidden="true"><BookOpen /></span>
                <div><h3>{l('Reference', '资料参考', '資料參考', '자료 참고')}</h3><p>{l('Open a floating browser above the game or browse the full reference workspace.', '在游戏上方打开资料浮层，也可以进入完整的资料参考工作区。', '在遊戲上方開啟資料浮層，也可以進入完整的資料參考工作區。', '게임 위에 참고 브라우저를 열거나 전체 자료 작업 공간으로 이동합니다.')}</p></div>
                <div className="game-overlay-tool-heading-actions">{toolbarVisibilityControl('reference-browser')}</div>
              </div>
              <div className="game-overlay-tool-status"><i aria-hidden="true" />{l('Floating browser available', '资料参考浮层可用', '資料參考浮層可用', '플로팅 브라우저 사용 가능')}</div>
              <div className="game-overlay-tool-info">
                <strong>{l('What it provides', '功能说明', '功能說明', '제공 기능')}</strong>
                <p>{l('Use the floating browser for quick lookups above the game, or use the full reference workspace for extended browsing.', '可在游戏上方使用资料浮层快速查询，也可以进入完整工作区进行更深入的资料浏览。', '可在遊戲上方使用資料浮層快速查詢，也可以進入完整工作區進行更深入的資料瀏覽。', '게임 위 플로팅 브라우저로 빠르게 검색하거나 전체 자료 작업 공간에서 자세히 살펴볼 수 있습니다.')}</p>
              </div>
                          </article>

          </div>
        </section>
      </main>
      {previewOpen && <GameOverlayPreview onClose={() => setPreviewOpen(false)} onError={setNotice} clickActions={clickActions} toolbarVisibility={toolbarVisibility ?? undefined}
        showCoop={coopEnabled}
        onOpenControllerCoop={onControllerCoop}
        onOpenMarketEnhancement={nav.onTradeCenter}
        onOpenReferenceBrowser={openReferenceOverlay}
        onOpenMacros={nav.onMacros}
        markerScale={status?.markerScale ?? defaultGameRadarMarkerScale}
        outlineOpacity={status?.outlineOpacity ?? defaultGameRadarOutlineOpacity} />}
    </div>
  </>
}
