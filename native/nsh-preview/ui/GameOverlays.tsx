import { Button, Slider } from 'nsh/base'
import { cleanup, computed, host, Image, Scroll, signal, Text, View } from 'nsh'
import { GlobalShortcut, Window } from 'nsh/desktop'
import assets from '@shell-assets'
import { defaultGameRadarIconLayers, gameRadarIconLayers } from '@/types/gameRadarIcons'
import { defaultGameRadarMarkerScale, defaultGameRadarOutlineOpacity, gameRadarOutlineOpacity, gameRadarMarkerScale, type GameRadarLogEntry, type GameRadarTarget } from '@/types/gameRadar'
import { defaultGameOverlayClickActions, defaultGameOverlayToolbarVisibility, toolbarOrder, toolbarWidth, type GameOverlayFeatureId } from '@/types/gameOverlays'
import type { MacroState } from '@/types/macro'
import { calculatorId, openCalculator, type CalculatorContext } from './EquipmentCalculator'
import { Icon, panel } from './WorkbenchShell'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import type { TimerMode } from './TimerWindow'

const defaults = {
  enabled: false, radar: false, calculatorOpacity: 100, referenceOpacity: 100, multiRoute: true, showOutline: true, markerScale: defaultGameRadarMarkerScale,
  iconLayers: defaultGameRadarIconLayers, outlineOpacity: defaultGameRadarOutlineOpacity,
  routeMode: 'walk', routeTarget: '', radarAction: defaultGameOverlayClickActions['map-radar'],
  timerAction: defaultGameOverlayClickActions['map-timer'], calculatorAction: defaultGameOverlayClickActions['equipment-calculator'],
  macrosAction: defaultGameOverlayClickActions.macros, toolbarVisibility: defaultGameOverlayToolbarVisibility,
}
const id = 'game-overlays'
const shortcut = 'Ctrl+Shift+F9'

function ToolbarPreviewButton(props: { label: string; image: string; left: number; selected?: boolean; onPress: () => void }) {
  return <Button accessibilityLabel={props.label} tooltip={props.label} selected={props.selected} onPress={props.onPress}
    style={{ position: 'absolute', left: props.left, top: 11, width: 28, height: 28, padding: 0,
      alignItems: 'center', justifyContent: 'center', borderRadius: 5, backgroundColor: '#00000000' }}
    hoverStyle={{ backgroundColor: '#503f2494' }} focusVisibleStyle={{ outlineWidth: 1, outlineColor: '#f1f1f1' }}>
    <Image src={props.image} style={{ width: 28, height: 28, objectFit: 'contain', pointerEvents: 'none' }} />
  </Button>
}

interface OverlayTools {
  priceKey: () => string
  priceEnabled: () => boolean
  priceSettings: () => void
  referenceCenter: () => void
  showMacros: () => void
}

export function createOverlays(t: Translate, showTimer: (mode: TimerMode) => void, mode: () => TimerMode, showMarketplace: () => void, showReference: () => void,
  showMain: () => void, calculator: CalculatorContext, tools: OverlayTools) {
  const settings = signal(defaults)
  const showCalculator = () => openCalculator(t, calculator, () => settings().calculatorOpacity,
    calculatorOpacity => void change({ calculatorOpacity }))
  cleanup(() => Window.get(calculatorId)?.close())
  const busy = signal(true)
  const error = signal('')
  const phase = signal('off')
  const macrosEnabled = signal(false)
  const accessFailure = signal('')
  const accessHints: Partial<Record<string, () => string>> = {
    'game-elevated': () => t('The game is running as administrator, but NSH is not. In Desktop & about, choose Restart as administrator, or run the game and launcher normally.', '游戏以管理员身份运行，NSH 权限不足。请在「桌面与关于」选择「以管理员身份重启」，或以普通权限启动游戏和启动器。', '遊戲以系統管理員身分執行，NSH 權限不足。請在「桌面與關於」選擇「以系統管理員身分重新啟動」，或以一般權限啟動遊戲和啟動器。', '게임만 관리자 권한으로 실행 중입니다. 데스크톱 및 정보에서 관리자 권한으로 다시 시작하거나 게임과 런처를 일반 권한으로 실행하세요.'),
    'process-denied': () => t('Windows denied access. Try Restart as administrator in Desktop & about.', 'Windows 拒绝访问。请尝试在「桌面与关于」选择「以管理员身份重启」。', 'Windows 拒絕存取。請嘗試在「桌面與關於」選擇「以系統管理員身分重新啟動」。', 'Windows에서 액세스를 거부했습니다. 데스크톱 및 정보에서 관리자 권한으로 다시 시작해 보세요.'),
    'process-blocked': () => t('Windows denied access even though NSH is running as administrator.', 'NSH 已有管理员权限，但 Windows 仍拒绝访问。', 'NSH 已有系統管理員權限，但 Windows 仍拒絕存取。', 'NSH가 관리자 권한으로 실행 중이지만 Windows에서 액세스를 거부했습니다.'),
    'process-access': () => t('Could not open the game process. Check that the game is still running.', '无法打开游戏进程，请确认游戏仍在运行。', '無法開啟遊戲程序，請確認遊戲仍在執行。', '게임 프로세스를 열 수 없습니다. 게임이 실행 중인지 확인하세요.'),
    'game-path': () => t('Could not determine the game executable path.', '无法获取游戏程序路径。', '無法取得遊戲程式路徑。', '게임 실행 파일 경로를 확인할 수 없습니다.'),
    'game-module': () => t('Could not locate the main game module. Wait for the game to finish loading.', '无法定位游戏主模块，请等待游戏加载完成。', '無法定位遊戲主模組，請等待遊戲載入完成。', '게임의 기본 모듈을 찾을 수 없습니다. 로딩이 끝날 때까지 기다리세요.'),
    'game-file': () => t('Could not read the game executable. Check the game installation.', '无法读取游戏可执行文件，请检查游戏安装是否完整。', '無法讀取遊戲執行檔，請檢查遊戲安裝是否完整。', '게임 실행 파일을 읽을 수 없습니다. 게임 설치 상태를 확인하세요.'),
  }
  const accessHint = () => accessHints[accessFailure()]?.() ?? ''
  const targets = signal<GameRadarTarget[]>([])
  const logs = signal<GameRadarLogEntry[]>([])
  cleanup(host.on('radarLog', value => logs.set([...(value as GameRadarLogEntry[]).reverse(), ...logs()].slice(0, 200))))
  const registered = signal(false)
  let closed = false
  let restoreTimer = false
  let macroRevision = 0
  function updateMacros(state: MacroState) {
    const enabled = state.globalEnabled
    if (closed || enabled === macrosEnabled()) return
    macrosEnabled.set(enabled)
    void host.call('overlays.macrosEnabled', enabled).catch(reason => error.set(String(reason)))
  }
  cleanup(host.on('macroState', value => {
    macroRevision++
    updateMacros(value as MacroState)
  }))
  async function toggleMacros() {
    const revision = macroRevision
    try {
      const state = await host.call<MacroState & { error?: string }>('macros.command', { action: 'toggleGlobalEnabled' })
      if (revision === macroRevision) updateMacros(state)
      if (state.error) error.set(state.error)
    } catch (reason) { error.set(String(reason)) }
  }
  cleanup(() => { closed = true; if (registered()) GlobalShortcut.unregister(shortcut) })
  void host.call<Partial<typeof defaults>>('overlays.read').then(values => {
    if (!closed) settings.set({ ...defaults, ...values })
  }).catch(reason => error.set(String(reason))).finally(() => busy.set(false))
  async function change(patch: Partial<typeof defaults>) {
    if (busy() || closed) return
    const next = { ...settings(), ...patch }
    busy.set(true)
    error.set('')
    try {
      const saved = await host.call<boolean>('overlays.change', next)
      if (closed) return
      const wasEnabled = settings().enabled
      if (next.radar && !settings().radar) logs.set([])
      settings.set(next)
      if (!saved) error.set(t('Applied for this session only. Could not save preferences.', '已在本次会话生效，偏好保存失败。', '已在本次工作階段生效，偏好儲存失敗。', '현재 세션에만 적용되었습니다. 설정을 저장하지 못했습니다.'))
      if (wasEnabled && !next.enabled) {
        Window.get('reference-overlay')?.close()
        Window.get(calculatorId)?.close()
        const timer = Window.get('system-clock')
        restoreTimer = !!timer
        timer?.close()
      } else if (!wasEnabled && next.enabled && restoreTimer) {
        restoreTimer = false
        if (!Window.get('system-clock')) showTimer(mode())
      }
      if (next.enabled && !registered()) {
        const ok = await GlobalShortcut.register(shortcut, () => {
          if (closed || !settings().enabled) return
          const panel = Window.get(id)
          if (panel) panel.close()
          else open()
        })
        if (ok && (closed || !settings().enabled)) GlobalShortcut.unregister(shortcut)
        else registered.set(ok)
      } else if (!next.enabled && registered()) {
        GlobalShortcut.unregister(shortcut)
        registered.set(false)
      }
    } catch (reason) { error.set(String(reason)) }
    finally { busy.set(false) }
  }
  function toggleTimer() {
    const timer = Window.get('system-clock')
    if (timer) timer.close()
    else showTimer(mode())
  }
  function click(kind: string) {
    const s = settings()
    if (!s.enabled || closed) return
    if (kind === 'radar' && s.radarAction === 'toggle') void change({ radar: !s.radar })
    else if (kind === 'timer' && s.timerAction === 'toggle') toggleTimer()
    else if (kind === 'main') showMain()
    else if (kind === 'macros') {
      if (s.macrosAction === 'toggle') void toggleMacros()
      else tools.showMacros()
    }
    else if (kind === 'calculator') {
      const window = Window.get(calculatorId)
      if (s.calculatorAction === 'settings') open()
      else if (window) window.close()
      else showCalculator()
    }
    else if (kind === 'market') showMarketplace()
    else if (kind === 'reference') showReference()
    else open()
  }
  cleanup(host.on('overlayClick', value => click(String(value))))
  cleanup(host.on('overlayStatus', value => {
    const data = value as { phase: string; targets: GameRadarTarget[] | null }
    const hint = accessHints[data.phase]
    phase.set(hint ? 'process-access' : data.phase)
    // Opening the panel moves focus away from the game; keep the last failure visible.
    if (data.phase !== 'waiting-focus' && data.phase !== 'connecting') accessFailure.set(hint ? data.phase : '')
    targets.set(data.targets ?? [])
    if (data.phase === 'overlay') {
      settings.set({ ...settings(), enabled: false, radar: false })
      if (registered()) GlobalShortcut.unregister(shortcut)
      registered.set(false)
    }
  }))
  function open() {
    const existing = Window.get(id)
    if (existing) { existing.show(); existing.focus(); return }
    Window.open(page, {
      id, kind: 'panel', level: 'floating', parent: 'main', closeOnPress: true,
      title: t('Game overlays', '游戏悬浮层', '遊戲懸浮層', '게임 오버레이'),
      defaultSize: { width: 560, height: 580 }, minSize: { width: 420, height: 340 }, restoreBounds: true,
    })
  }
  function page() {
    return <OverlayPanel t={t} tools={tools} macrosEnabled={macrosEnabled} logs={logs} settings={settings} busy={busy} error={error} phase={phase} accessHint={accessHint} targets={targets}
      change={change} registered={registered} showTimer={showTimer} toggleTimer={toggleTimer} showMarketplace={showMarketplace} showReference={showReference} showCalculator={showCalculator} />
  }
  return Object.assign(open, {
    page, busy, enabled: () => settings().enabled,
    referenceOpacity: () => settings().referenceOpacity,
    saveReferenceOpacity: (referenceOpacity: number) => void change({ referenceOpacity }),
    async toggle(report: (message: string) => void) {
      if (busy() || closed) return
      await change({ enabled: !settings().enabled })
      if (!closed && error()) report(error())
    },
  })
}

function OverlayPanel(props: {
  tools: OverlayTools
  macrosEnabled: () => boolean
  t: Translate; settings: () => typeof defaults; busy: () => boolean; error: () => string; phase: () => string; accessHint: () => string
  logs: () => GameRadarLogEntry[]; targets: () => GameRadarTarget[]; change: (patch: Partial<typeof defaults>) => Promise<void>; registered: () => boolean
  showTimer: (mode: TimerMode) => void; toggleTimer: () => void; showMarketplace: () => void; showReference: () => void; showCalculator: () => void
}) {
  const { t, settings: s, busy, change } = props
  const phases: Record<string, string> = {
    off: t('Off', '已关闭', '已關閉', '꺼짐'), 'waiting-game': t('Waiting for game', '等待游戏启动', '等待遊戲啟動', '게임 대기 중'),
    'waiting-focus': t('Waiting for focus', '等待游戏前台', '等待遊戲前景', '게임 포커스 대기 중'), connecting: t('Connecting…','连接中…','連線中…','연결 중…'),
    connected: t('Connected', '已连接', '已連線', '연결됨'), 'process-access': t('Connection failed', '连接失败', '連線失敗', '연결 실패'),
    'game-version': t('Unsupported client', '客户端版本不匹配', '用戶端版本不符', '지원하지 않는 클라이언트'),
    'game-read': t('Read failed', '读取失败', '讀取失敗', '읽기 실패'), overlay: t('Overlay failed', '浮层不可用', '浮層不可用', '오버레이 오류'),
  }
  const { min, max, step } = gameRadarMarkerScale
  const action = (key: 'radarAction' | 'timerAction' | 'calculatorAction' | 'macrosAction') => <Action disabled={busy()} label={s()[key] === 'settings'
    ? t('Click: Settings ⇄','单击：设置 ⇄','按一下：設定 ⇄','클릭: 설정 ⇄') : t('Click: Toggle ⇄','单击：开关 ⇄','按一下：切換 ⇄','클릭: 전환 ⇄')}
    onPress={() => void change({ [key]: s()[key] === 'settings' ? 'toggle' : 'settings' })} />
  const showLog = signal(false)
  const layerLabels = {
    entities: t('Entities', '实体', '實體', '개체'),
    mechanics: t('Mechanics', '机制', '機制', '콘텐츠'),
    boss: t('Boss arenas', '首领房', '首領房', '보스 방'),
  }
  const preview = signal(false)
  const previewRadar = signal(true)
  const previewTimer = signal(true)
  const previewMacros = signal<boolean | null>(null)
  const previewCalculator = signal(true)
  const visible = (id: GameOverlayFeatureId) => s().toolbarVisibility[id]
  const visibleEntries = computed(() => toolbarOrder.filter(visible))
  const previewWidth = () => toolbarWidth(visibleEntries().length)
  const previewLeft = (id: GameOverlayFeatureId) => 42 + 29 * visibleEntries().indexOf(id)
  const columns = signal(1)
  const radarSettings = signal(false)
  const heading = (icon: string, title: string, id?: GameOverlayFeatureId) => <View style={row}><Icon name={icon} size={18} />
    <Text style={{ color: '#f1f1f1', fontSize: 16, fontWeight: 600 }}>{title}</Text>
    {id && <Action selected={visible(id)} disabled={busy()} accessibilityLabel={t('Show in toolbar: ', '在工具栏显示：', '在工具列顯示：', '도구 모음에 표시: ') + title}
      label={visible(id) ? t('Shown in toolbar', '工具栏已显示', '工具列已顯示', '도구 모음에 표시됨') : t('Hidden from toolbar', '工具栏已隐藏', '工具列已隱藏', '도구 모음에서 숨김')}
      onPress={() => void change({ toolbarVisibility: { ...s().toolbarVisibility, [id]: !visible(id) } })} />}
  </View>
  const toolCard = () => ({ ...panel, flexGrow: 1, flexBasis: (['100%', '48%', '32%'] as const)[columns() - 1],
    minWidth: 0, minHeight: columns() === 1 ? 0 : 215, gap: 12, padding: 16 })
  function previewClick(kind: 'radar' | 'timer' | 'macros' | 'calculator') {
    if (s()[`${kind}Action` as const] === 'toggle') {
      if (kind === 'radar') previewRadar.set(!previewRadar())
      else if (kind === 'timer') previewTimer.set(!previewTimer())
      else if (kind === 'macros') previewMacros.set(!(previewMacros() ?? props.macrosEnabled()))
      else previewCalculator.set(!previewCalculator())
    } else {
      preview.set(false)
      if (kind === 'timer') props.showTimer('map')
      if (kind === 'macros') props.tools.showMacros()
    }
  }
  const selected = (target: GameRadarTarget) => s().routeTarget === target.id
  return <Scroll style={{ flex: 1 }} contentStyle={{ padding: 14, gap: 12 }}
    onLayout={({ bounds }) => columns.set(bounds.size.width >= 1070 ? 3 : bounds.size.width >= 740 ? 2 : 1)}>
    <View style={{ ...panel, gap: 10, padding: 14 }}>
      {heading('Layers', t('Overlay toolbar', '顶部悬浮工具栏', '頂部懸浮工具列', '오버레이 도구 모음'))}
      <Caption value={t('Visible only over foreground PoE2. Click the logo to return to the app or drag to move; use the gear or right-click for settings.', '仅在 PoE2 前台显示。单击 Logo 返回主窗口，拖动可记住位置；点击齿轮或右键打开设置。','只在 PoE2 前景顯示。按一下 Logo 返回主視窗，拖曳可記住位置；點選齒輪或按右鍵開啟設定。','PoE2가 전면일 때만 표시됩니다. 로고나 빈 공간을 끌어 위치를 저장하고 톱니바퀴나 우클릭으로 설정을 엽니다.')} />
      <Caption value={t('Alt+E opens the radial menu in game. Esc or a blank click closes it. Hidden tools are omitted from both menus.',
        '游戏前台按 Alt+E 呼出圆盘，按 Esc 或点击空白处收起。工具栏隐藏的图标也不在圆盘中显示。',
        '遊戲前景按 Alt+E 叫出圓盤，按 Esc 或點擊空白處收起。工具列隱藏的圖示也不在圓盤中顯示。',
        '게임에서 Alt+E로 원형 메뉴를 열고 Esc 또는 빈 곳 클릭으로 닫습니다. 도구 모음에서 숨긴 항목은 원형 메뉴에서도 숨겨집니다.')} />
      <Caption color="#d6ac79" value={t('Some overlays read the game process; enable with care.', '部分浮层会读取游戏进程，请慎重开启。', '部分浮層會讀取遊戲程序，請慎重開啟。', '일부 오버레이는 게임 프로세스를 읽으므로 주의해서 켜세요.')} />
      <View style={row}>
        <Action label={s().enabled ? t('Disable overlays','关闭悬浮层','關閉懸浮層','오버레이 끄기') : t('Enable overlays','开启悬浮层','開啟懸浮層','오버레이 켜기')}
          selected={s().enabled} disabled={busy()} onPress={() => void change({ enabled: !s().enabled })} />
        <Action label={t('Preview','预览','預覽','미리보기')} selected={preview()} onPress={() => { previewMacros.set(null); preview.set(!preview()) }} />
        <Caption value={shortcut + (s().enabled && !props.registered() ? t(' unavailable',' 未注册',' 未註冊',' 사용 불가') : '')} />
      </View>
    </View>
    <If when={preview()}><View style={{ ...panel, minHeight: 200, padding: 14, gap: 12 }}>
      <View style={{ ...row, justifyContent: 'space-between' }}>
        <Caption value={t('Overlay test · example map', '浮层显示测试 · 示例地图', '浮層顯示測試 · 範例地圖', '오버레이 테스트 · 예시 지도')} />
        <Action label={t('End test', '结束测试', '結束測試', '테스트 종료')} onPress={() => preview.set(false)} />
      </View>
      <View role="group" accessibilityLabel={t('Overlay toolbar preview', '悬浮工具栏预览', '懸浮工具列預覽', '오버레이 도구 모음 미리보기')}
        style={{ position: 'relative', width: previewWidth(), height: 50 }}>
        <Image src={assets[`toolbarBase${visibleEntries().length}`]} style={{ width: previewWidth(), height: 50, objectFit: 'contain', pointerEvents: 'none' }} />
        <If when={visible('map-radar')}><ToolbarPreviewButton left={previewLeft('map-radar')} label={t('Radar', '雷达', '雷達', '레이더')} selected={previewRadar()}
          image={previewRadar() ? assets.toolbarRadarActive : assets.toolbarRadarOff} onPress={() => previewClick('radar')} /></If>
        <If when={visible('map-timer')}><ToolbarPreviewButton left={previewLeft('map-timer')} label={t('Timer preview', '计时器预览', '計時器預覽', '타이머 미리보기')} selected={previewTimer()}
          image={previewTimer() ? assets.toolbarTimerActive : assets.toolbarTimerOff} onPress={() => previewClick('timer')} /></If>
        <If when={visible('market-enhancement')}><ToolbarPreviewButton left={previewLeft('market-enhancement')} label={t('Marketplace', '集市增强', '市集增強', '거래소 강화')}
          image={assets.toolbarMarket} onPress={props.showMarketplace} /></If>
        <If when={visible('reference-browser')}><ToolbarPreviewButton left={previewLeft('reference-browser')} label={t('Reference overlay', '资料参考浮窗', '資料參考浮窗', '참고 자료 오버레이')}
          image={assets.toolbarReference} onPress={props.showReference} /></If>
        <If when={visible('macros')}><ToolbarPreviewButton left={previewLeft('macros')} label={t('Key Sprites preview', '按键精灵预览', '按鍵精靈預覽', '키 스프라이트 미리보기')}
          selected={previewMacros() ?? props.macrosEnabled()} image={(previewMacros() ?? props.macrosEnabled()) ? assets.toolbarMacrosActive : assets.toolbarMacrosOff}
          onPress={() => previewClick('macros')} /></If>
        <If when={visible('equipment-calculator')}><ToolbarPreviewButton left={previewLeft('equipment-calculator')} label={t('Equipment calculator', '装备计算器', '裝備計算器', '장비 계산기')}
          image={previewCalculator() ? assets.toolbarCalculatorActive : assets.toolbarCalculatorOff} onPress={() => previewClick('calculator')} /></If>
        <ToolbarPreviewButton left={previewWidth() - 48} label={t('Overlay settings', '浮层设置', '浮層設定', '오버레이 설정')}
          image={assets.toolbarSettings} onPress={() => preview.set(false)} />
      </View>
      <View style={{ ...row, flex: 1, justifyContent: 'space-around' }}>
        <If when={previewRadar()}><View style={{ padding: 12, minWidth: 180, minHeight: 90, alignItems: 'center', justifyContent: 'center',
          borderWidth: s().showOutline ? 1 : 0, borderColor: '#8ba28d', gap: 5 }}>
          <Text style={{ color: '#f1c77a', fontSize: 16 * s().markerScale / 100 }}>{'◆ ' + t('Example exit', '示例出口', '範例出口', '출구 예시')}</Text>
          <If when={s().routeMode === 'walk'}><Caption value={s().multiRoute ? '╱  ·  ·  ◆  ·  ·  ╲' : '◆  ·  ·  ·  ╱'} color="#a7edac" /></If>
          <Text style={{ color: '#9bb8cd', fontSize: 14 * s().markerScale / 100 }}>{'◇ ' + t('Checkpoint', '记录点', '紀錄點', '체크포인트')}</Text>
        </View></If>
        <If when={previewTimer()}><View style={{ width: 115, height: 80, borderWidth: 2, borderColor: '#a48951', borderRadius: 40,
          alignItems: 'center', justifyContent: 'center', backgroundColor: '#17160f' }}>
          <Text style={{ color: '#a48951', fontSize: 11 }}>{t('Map timer', '地图计时', '地圖計時', '지도 타이머')}</Text>
          <Text style={{ color: '#f4d999', fontSize: 20, fontWeight: '700' }}>00:03:42</Text>
        </View></If>
      </View>
    </View></If>
    <Text style={{ color: '#f1f1f1', fontSize: 17, fontWeight: 600 }}>{t('Overlay companion tools', '游戏辅助工具', '遊戲輔助工具', '오버레이 도구')}</Text>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 12 }}>
      <View style={toolCard()}>
        {heading('Layers', t('Map radar', '地图雷达', '地圖雷達', '지도 레이더'), 'map-radar')}
        <View style={row}>
          <Action label={t('Map radar','地图雷达','地圖雷達','지도 레이더')} disabled={!s().enabled || busy()} selected={s().enabled && s().radar} onPress={() => void change({ radar: !s().radar })} />
          <Caption value={phases[(s().enabled && s().radar) || props.phase() === 'overlay' ? props.phase() : 'off']} />
          {action('radarAction')}
        </View>
        <If when={!!props.accessHint()}><Caption color="#ffb992" value={props.accessHint()} /></If>
        <Caption value={t('Reads the game client only when radar is on. Markers appear on the large map and minimap.', '仅开启雷达后只读游戏客户端。大地图和小地图均显示地标。','只在開啟雷達後讀取遊戲用戶端。大地圖和小地圖均顯示地標。','레이더가 켜진 경우에만 게임을 읽습니다. 큰 지도와 미니맵에 표식이 표시됩니다.')} />
        <View style={row}>
          <Action label={t('Radar settings', '雷达设置', '雷達設定', '레이더 설정')} selected={radarSettings()} onPress={() => radarSettings.set(!radarSettings())} />
          <Action label={t('Radar log','雷达日志','雷達日誌','레이더 로그')} selected={showLog()} onPress={() => showLog.set(!showLog())} />
        </View>
        <If when={radarSettings()}>
          <View style={row}>
            <Action label={t('Outline','轮廓','輪廓','윤곽')} selected={s().showOutline} disabled={busy()} onPress={() => void change({ showOutline: !s().showOutline })} />
            <Action label={t('Walk route','步行路线','步行路線','도보 경로')} selected={s().routeMode === 'walk'} disabled={busy()} onPress={() => void change({ routeMode: s().routeMode === 'walk' ? 'off' : 'walk' })} />
            <Action label={t('Multiple routes','多路线','多路線','여러 경로')} selected={s().multiRoute} disabled={busy() || s().routeMode === 'off'} onPress={() => void change({ multiRoute: !s().multiRoute })} />
          </View>
          <View style={row}>
            {gameRadarIconLayers.map(layer => <Action label={layerLabels[layer]} selected={s().iconLayers[layer]} disabled={busy()}
              onPress={() => void change({ iconLayers: { ...s().iconLayers, [layer]: !s().iconLayers[layer] } })} />)}
          </View>
          <If when={s().showOutline}><View style={row}>
            <Caption value={t('Outline opacity','轮廓不透明度','輪廓不透明度','윤곽 불투명도') + ` ${s().outlineOpacity}%`} />
            <Slider accessibilityLabel={t('Outline opacity','轮廓不透明度','輪廓不透明度','윤곽 불투명도')} value={s().outlineOpacity}
              min={gameRadarOutlineOpacity.min} max={gameRadarOutlineOpacity.max} step={gameRadarOutlineOpacity.step}
              disabled={busy()} onChangeEnd={({ value }) => void change({ outlineOpacity: value })}
              style={{ width: 150 }} trackStyle={{ height: 26, justifyContent: 'center' }}
              indicatorStyle={{ height: 6, backgroundColor: '#333333', borderRadius: 3 }}
              rangeStyle={{ backgroundColor: '#bababa', borderRadius: 3 }}
              thumbStyle={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#f1f1f1' }} />
            <Action label={`${defaultGameRadarOutlineOpacity}%`} disabled={busy()} onPress={() => void change({ outlineOpacity: defaultGameRadarOutlineOpacity })} />
          </View></If>
          <View style={row}>
            <Caption value={t('Marker size','标记大小','標記大小','표식 크기') + ` ${s().markerScale}%`} />
            <Slider accessibilityLabel={t('Marker size','标记大小','標記大小','표식 크기')} value={s().markerScale}
              min={min} max={max} step={step} disabled={busy()} onChangeEnd={({ value }) => void change({ markerScale: value })}
              style={{ width: 150 }} trackStyle={{ height: 26, justifyContent: 'center' }}
              indicatorStyle={{ height: 6, backgroundColor: '#333333', borderRadius: 3 }}
              rangeStyle={{ backgroundColor: '#bababa', borderRadius: 3 }}
              thumbStyle={{ width: 16, height: 16, borderRadius: 8, backgroundColor: '#f1f1f1' }} />
            <Action label="−" disabled={busy() || s().markerScale <= min} onPress={() => void change({ markerScale: s().markerScale - step })} />
            <Action label="+" disabled={busy() || s().markerScale >= max} onPress={() => void change({ markerScale: s().markerScale + step })} />
            <Action label="100%" disabled={busy()} onPress={() => void change({ markerScale: 100 })} />
          </View>
        </If>
        <If when={showLog()}><Scroll style={{ height: 140 }} contentStyle={{ gap: 4 }}>
          <If when={!props.logs().length}><Caption value={t('No events yet','暂无记录','暫無記錄','기록 없음')} /></If>
          {props.logs().map(entry => <Caption value={`${entry.time.slice(11, 19)} UTC · ${entry.level} · ${entry.event} ${entry.data ? JSON.stringify(entry.data) : ''}`} />)}
        </Scroll></If>
        <If when={s().routeMode === 'walk' && (radarSettings() || props.targets().length)}><View style={row}>
          <Action label={t('Auto target','自动选择目标','自動選擇目標','자동 목표')} selected={!props.targets().some(selected)} disabled={busy()} onPress={() => void change({ routeTarget: '' })} />
          {props.targets().map(target => <Action label={target.label + (target.estimated ? ' ≈' : '')} selected={selected(target)} disabled={busy()} onPress={() => void change({ routeTarget: target.id })} />)}
        </View></If>
      </View>
      <View style={toolCard()}>
        {heading('Timer', t('Map timer', '地图计时器', '地圖計時器', '지도 타이머'), 'map-timer')}
        <Caption value={t('Show the timer or open a timer mode.', '显示计时窗或打开计时模式。', '顯示計時視窗或開啟計時模式。', '타이머를 표시하거나 타이머 모드를 엽니다.')} />
        <View style={row}>
          <Action label={t('Show / hide timer','显示 / 隐藏计时窗','顯示 / 隱藏計時窗','타이머 표시 / 숨기기')} disabled={!s().enabled} onPress={props.toggleTimer} />
          {action('timerAction')}
        </View>
        <View style={row}>
          <Action label={t('Map','异界地图','異界地圖','지도')} onPress={() => props.showTimer('map')} />
          <Action label={t('Campaign','故事开荒','故事開荒','캠페인')} onPress={() => props.showTimer('campaign')} />
          <Action label={t('Clock','系统时间','系統時間','시계')} onPress={() => props.showTimer('clock')} />
        </View>
      </View>
      <View style={toolCard()}>
        {heading('Search', t('Price checker', '查价器', '查價器', '가격 확인'))}
        <Caption value={t('Use the global shortcut while hovering over an item in game.', '在游戏里悬停物品并使用全局快捷键打开查价器。', '在遊戲裡懸停物品並使用全域快捷鍵開啟查價器。', '게임에서 아이템에 마우스를 올리고 전역 단축키를 누르세요.')} />
        <Caption value={(props.tools.priceEnabled() ? t('Enabled shortcut', '已启用快捷键', '已啟用快捷鍵', '활성화된 단축키')
          : t('Shortcut unavailable', '快捷键未启用', '快捷鍵未啟用', '단축키 비활성화')) + ' · ' + props.tools.priceKey()} />
        <View style={row}><Action label={t('Manage price settings', '管理查价设置', '管理查價設定', '가격 설정 관리')} onPress={props.tools.priceSettings} /></View>
      </View>
      <View style={toolCard()}>
        {heading('Calculator', t('Equipment calculator', '装备计算器', '裝備計算器', '장비 계산기'), 'equipment-calculator')}
        <Caption value={t('Listen for items copied with Ctrl+C and compare them with your active build without changing it.',
          '开启后监听剪贴板。悬停装备并按 Ctrl+C，可查看当前构筑的 DPS、EHP 和属性变化，不会修改构筑。',
          '開啟後監聽剪貼簿。懸停裝備並按 Ctrl+C，可查看目前構築的 DPS、EHP 和屬性變化，不會修改構築。',
          'Ctrl+C로 복사한 장비를 현재 빌드와 비교합니다. 빌드는 변경되지 않습니다.')} />
        <View style={row}><Action label={t('Open calculator', '开启计算器', '開啟計算器', '계산기 열기')} disabled={busy()} onPress={props.showCalculator} />
          {action('calculatorAction')}
        </View>
      </View>
      <View style={toolCard()}>
        {heading('Keyboard', t('Key Sprites', '按键精灵', '按鍵精靈', '키 스프라이트'), 'macros')}
        <Caption value={t('Record keyboard or controller actions and configure triggers.', '录制键盘或手柄操作，设置触发键和执行方式。', '錄製鍵盤或手把操作，設定觸發鍵和執行方式。', '키보드 또는 컨트롤러 동작을 녹화하고 트리거를 설정합니다.')} />
        <Caption value={props.macrosEnabled() ? t('Key sprites enabled', '按键精灵已开启', '按鍵精靈已開啟', '키 스프라이트 켜짐') : t('Key sprites disabled', '按键精灵已关闭', '按鍵精靈已關閉', '키 스프라이트 꺼짐')} />
        <View style={row}>
          <Action label={t('Open Key Sprites', '打开按键精灵', '開啟按鍵精靈', '키 스프라이트 열기')} onPress={props.tools.showMacros} />
          {action('macrosAction')}
        </View>
      </View>
      <View style={toolCard()}>
        {heading('Store', t('Marketplace Enhancements', '集市增强', '市集增強', '거래소 강화'), 'market-enhancement')}
        <Caption value={t('Search listings, inspect gear and manage live searches.', '搜索挂单、查看装备详情、管理实时监控。', '搜尋掛單、查看裝備詳情、管理即時監控。', '매물을 검색하고 장비 상세 정보와 실시간 검색을 관리합니다.')} />
        <View style={row}><Action label={t('Open marketplace', '打开集市', '開啟市集', '거래소 열기')} onPress={props.showMarketplace} /></View>
      </View>
      <View style={toolCard()}>
        {heading('BookOpen', t('Reference', '资料参考', '資料參考', '참고 자료'), 'reference-browser')}
        <Caption value={t('Browse saved sites from a pinned overlay or the full workspace.', '从置顶浮窗或完整资料中心打开收藏的网站。', '從置頂浮窗或完整資料中心開啟收藏的網站。', '고정 오버레이 또는 참고 자료 센터에서 저장된 사이트를 엽니다.')} />
        <View style={row}>
          <Action label={t('Open reference overlay', '打开资料参考浮窗', '開啟資料參考浮窗', '참고 자료 오버레이 열기')} onPress={props.showReference} />
          <Action label={t('Reference center', '资料中心', '資料中心', '참고 자료 센터')} onPress={props.tools.referenceCenter} />
        </View>
      </View>
    </View>
    <If when={props.error()}><Caption color="#ffb992" value={props.error()} /></If>
  </Scroll>
}
