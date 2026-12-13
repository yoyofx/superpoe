import { cleanup, host, Scroll, signal, Text, View } from 'nsh'
import { GlobalShortcut, Window } from 'nsh/desktop'
import { defaultGameRadarMarkerScale, gameRadarMarkerScale, type GameRadarTarget } from '@/types/gameRadar'
import { defaultGameOverlayClickActions } from '@/types/gameOverlays'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import type { TimerMode } from './TimerWindow'

const defaults = {
  enabled: false, radar: false, multiRoute: true, showOutline: true, markerScale: defaultGameRadarMarkerScale,
  routeMode: 'walk', routeTarget: '', radarAction: defaultGameOverlayClickActions['map-radar'],
  timerAction: defaultGameOverlayClickActions['map-timer'],
}
const id = 'game-overlays'
const shortcut = 'Ctrl+Shift+F9'
export function createOverlays(t: Translate, showTimer: (mode: TimerMode) => void, mode: () => TimerMode) {
  const settings = signal(defaults)
  const busy = signal(true)
  const error = signal('')
  const phase = signal('off')
  const targets = signal<GameRadarTarget[]>([])
  const registered = signal(false)
  let closed = false
  let restoreTimer = false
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
      settings.set(next)
      if (!saved) error.set(t('Applied for this session only. Could not save preferences.', '已在本次会话生效，偏好保存失败。', '已在本次工作階段生效，偏好儲存失敗。', '현재 세션에만 적용되었습니다. 설정을 저장하지 못했습니다.'))
      if (wasEnabled && !next.enabled) {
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
    else open()
  }
  cleanup(host.on('overlayClick', value => click(String(value))))
  cleanup(host.on('overlayStatus', value => {
    const data = value as { phase: string; targets: GameRadarTarget[] | null }
    phase.set(data.phase)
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
    Window.open(() => <OverlayPanel t={t} settings={settings} busy={busy} error={error} phase={phase} targets={targets}
      change={change} registered={registered} showTimer={showTimer} toggleTimer={toggleTimer} />, {
      id, kind: 'panel', level: 'floating', parent: 'main', closeOnPress: true,
      title: t('Game overlays', '游戏悬浮层', '遊戲懸浮層', '게임 오버레이'),
      defaultSize: { width: 560, height: 580 }, minSize: { width: 420, height: 340 }, restoreBounds: true,
    })
  }
  return open
}

function OverlayPanel(props: {
  t: Translate; settings: () => typeof defaults; busy: () => boolean; error: () => string; phase: () => string
  targets: () => GameRadarTarget[]; change: (patch: Partial<typeof defaults>) => Promise<void>; registered: () => boolean
  showTimer: (mode: TimerMode) => void; toggleTimer: () => void
}) {
  const { t, settings: s, busy, change } = props
  const phases: Record<string, string> = {
    off: t('Off', '已关闭', '已關閉', '꺼짐'), 'waiting-game': t('Waiting for game', '等待游戏启动', '等待遊戲啟動', '게임 대기 중'),
    'waiting-focus': t('Waiting for focus', '等待游戏前台', '等待遊戲前景', '게임 포커스 대기 중'), connecting: t('Connecting…','连接中…','連線中…','연결 중…'),
    connected: t('Connected', '已连接', '已連線', '연결됨'), 'process-access': t('Access denied', '无法访问游戏进程', '無法存取遊戲程序', '접근 거부'),
    'game-version': t('Unsupported client', '客户端版本不匹配', '用戶端版本不符', '지원하지 않는 클라이언트'),
    'game-read': t('Read failed', '读取失败', '讀取失敗', '읽기 실패'), overlay: t('Overlay failed', '浮层不可用', '浮層不可用', '오버레이 오류'),
  }
  const { min, max, step } = gameRadarMarkerScale
  const action = (key: 'radarAction' | 'timerAction') => <Action disabled={busy()} label={s()[key] === 'settings'
    ? t('Click: Settings ⇄','单击：设置 ⇄','按一下：設定 ⇄','클릭: 설정 ⇄') : t('Click: Toggle ⇄','单击：开关 ⇄','按一下：切換 ⇄','클릭: 전환 ⇄')}
    onPress={() => void change({ [key]: s()[key] === 'settings' ? 'toggle' : 'settings' })} />
  const preview = signal(false)
  const selected = (target: GameRadarTarget) => s().routeTarget === target.id
  return <Scroll style={{ flex: 1, padding: 14, gap: 10, backgroundColor: '#101822' }}>
    <View style={row}>
      <Action label={s().enabled ? t('Disable overlays','关闭悬浮层','關閉懸浮層','오버레이 끄기') : t('Enable overlays','开启悬浮层','開啟懸浮層','오버레이 켜기')}
        selected={s().enabled} disabled={busy()} onPress={() => void change({ enabled: !s().enabled })} />
      <Action label={t('Preview','预览','預覽','미리보기')} selected={preview()} onPress={() => preview.set(!preview())} />
      <Caption value={shortcut + (s().enabled && !props.registered() ? t(' unavailable',' 未注册',' 未註冊',' 사용 불가') : '')} />
    </View>
    <Caption value={t('Only visible over foreground PoE2. Right-click the toolbar for settings.', '仅在 PoE2 前台显示。右键工具栏打开设置。','只在 PoE2 前景顯示。右鍵工具列開啟設定。','PoE2가 전면일 때만 표시됩니다. 우클릭하여 설정합니다.')} />
    <If when={preview()}><View style={{ padding: 14, gap: 9, backgroundColor: '#243348', alignItems: 'center' }}>
      <Caption value={t('Radar  |  Timer','雷达  |  计时','雷達  |  計時','레이더  |  타이머')} />
      <Text style={{ color: '#f1c77a', fontSize: 16 * s().markerScale / 100 }}>{'◆ ' + t('Exit', '出口', '出口', '출구')}</Text>
      <If when={s().routeMode === 'walk'}><Caption value={s().multiRoute ? '╱  ·  ·  ·  ◆  ·  ·  ·  ╲' : '◆  ·  ·  ·  ╱'} color="#a7edac" /></If>
    </View></If>
    <View style={{ gap: 9, padding: 12, backgroundColor: '#192536' }}>
      <View style={row}>
        <Action label={t('Map radar','地图雷达','地圖雷達','지도 레이더')} disabled={!s().enabled || busy()} selected={s().enabled && s().radar} onPress={() => void change({ radar: !s().radar })} />
        <Caption value={phases[(s().enabled && s().radar) || props.phase() === 'overlay' ? props.phase() : 'off']} />
        {action('radarAction')}
      </View>
      <Caption value={t('Reads the game client only when radar is on. Open the in-game map to see markers.', '仅开启雷达后只读游戏客户端。打开游戏大地图查看地标。','只在開啟雷達後讀取遊戲用戶端。打開大地圖查看地標。','레이더가 켜진 경우에만 게임을 읽습니다. 지도를 열어 표식을 확인하세요.')} />
      <View style={row}>
        <Action label={t('Outline','轮廓','輪廓','윤곽')} selected={s().showOutline} disabled={busy()} onPress={() => void change({ showOutline: !s().showOutline })} />
        <Action label={t('Walk route','步行路线','步行路線','도보 경로')} selected={s().routeMode === 'walk'} disabled={busy()} onPress={() => void change({ routeMode: s().routeMode === 'walk' ? 'off' : 'walk' })} />
        <Action label={t('Multiple routes','多路线','多路線','여러 경로')} selected={s().multiRoute} disabled={busy() || s().routeMode === 'off'} onPress={() => void change({ multiRoute: !s().multiRoute })} />
      </View>
      <View style={row}>
        <Caption value={t('Marker size','标记大小','標記大小','표식 크기') + ` ${s().markerScale}%`} />
        <Action label="−" disabled={busy() || s().markerScale <= min} onPress={() => void change({ markerScale: s().markerScale - step })} />
        <Action label="+" disabled={busy() || s().markerScale >= max} onPress={() => void change({ markerScale: s().markerScale + step })} />
        <Action label="100%" disabled={busy()} onPress={() => void change({ markerScale: 100 })} />
      </View>
      <If when={s().routeMode === 'walk'}><View style={row}>
        <Action label={t('Auto target','自动选择目标','自動選擇目標','자동 목표')} selected={!props.targets().some(selected)} disabled={busy()} onPress={() => void change({ routeTarget: '' })} />
        {props.targets().map(target => <Action label={target.label + (target.estimated ? ' ≈' : '')} selected={selected(target)} disabled={busy()} onPress={() => void change({ routeTarget: target.id })} />)}
      </View></If>
    </View>
    <View style={{ gap: 8, padding: 12, backgroundColor: '#192536' }}>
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
    <If when={props.error()}><Caption color="#ffb992" value={props.error()} /></If>
  </Scroll>
}
