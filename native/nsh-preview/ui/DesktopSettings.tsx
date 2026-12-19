import { cleanup, effect, host, Scroll, signal, untracked, View, type ViewRef } from 'nsh'
import { Button } from 'nsh/base'
import { Command, focusRing, Icon } from './WorkbenchShell'
import { SUPERPOE_GAME_VERSION } from '@/engine/appVersion'
import { InterfaceDialog as Dialog } from './interfaceScale'
import { Action, Caption, row } from './controls'
import { SettingsSection } from './SettingsLayout'
import type { Translate } from './editors'

type Runtime = 'foreground' | 'background' | 'starting' | 'stopped' | 'unknown'
type Realm = 'cn' | 'global'
type Operation = 'read' | 'detect' | 'choose' | 'clear' | 'useLog'
interface Installation {
  realm: Realm
  folder: string | null
  source: 'saved' | 'running-client' | 'manual' | 'registry' | 'steam-library' | 'known-location'
  valid: boolean
  log: string | null
  watching: boolean
  elevated: boolean
}

export function createGameLaunch(t: Translate, realm: () => Realm | null) {
  const state = signal<Runtime>('unknown')
  let generation = 0
  let launching = false
  effect(() => {
    const selected = realm()
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    async function refresh() {
      const request = generation
      const next = await host.call<Runtime>('desktop.runtime', selected).catch(() => 'unknown' as const)
      if (!active) return
      if (!launching && request === generation) state.set(next)
      timer = setTimeout(() => void refresh(), 2000)
    }
    cleanup(() => { active = false; if (timer) clearTimeout(timer) })
    void refresh()
  })
  async function launch() {
    if (launching || state() === 'starting') return
    launching = true
    generation++
    state.set('starting')
    try {
      const result = await host.call<Runtime>('desktop.launchGlobal', null, { timeout: 0 })
      state.set(result)
      const text = result === 'starting'
        ? t('Global game launched', '已启动国际服（繁体中文界面）', '已啟動國際服（繁體中文介面）', '글로벌 게임을 실행했습니다')
        : t('Game is already running', '游戏已在运行', '遊戲已在執行', '게임이 이미 실행 중입니다')
      return { text, missing: false }
    } catch (reason) {
      state.set('unknown')
      const code = reason instanceof Error ? reason.message : String(reason)
      const missing = code === 'desktop-not-found' || code === 'desktop-settings'
      const text = missing
        ? t('Game directory not found. Choose the global game folder.', '未找到游戏目录，请选择国际服游戏目录。', '找不到遊戲目錄，請選擇國際服遊戲目錄。', '게임 폴더를 찾지 못했습니다. 글로벌 게임 폴더를 선택하세요.')
        : t('Could not launch PoE2. Check the global game folder and permissions.', '无法启动 PoE2，请检查国际服目录和运行权限。', '無法啟動 PoE2，請檢查國際服目錄和執行權限。', 'PoE2를 실행할 수 없습니다. 글로벌 게임 폴더와 실행 권한을 확인하세요.')
      return { text, missing }
    } finally { generation++; launching = false }
  }
  return { state, launch }
}

type GameLaunch = ReturnType<typeof createGameLaunch>

export function GameIndicator(props: { t: Translate; realm: Realm | null; game: GameLaunch; locked: boolean; configure: () => void; report: (text: string) => void }) {
  const { t, game } = props
  const state = game.state
  const launchable = () => props.realm === 'global'
  const running = () => state() === 'foreground' || state() === 'background'
  async function launch() {
    if (props.locked || !launchable()) return
    const result = await game.launch()
    if (result?.missing) props.configure()
    else if (result) props.report(result.text)
  }
  const label = () => {
    if (running()) {
      const detail = state() === 'foreground'
        ? t('Game running · Foreground', '游戏运行中 · 前台', '遊戲執行中 · 前景', '게임 실행 중 · 포그라운드')
        : t('Game running · Background', '游戏运行中 · 后台', '遊戲執行中 · 背景', '게임 실행 중 · 백그라운드')
      return launchable() ? detail + ' · ' + t('Click to focus the game', '点击切回游戏', '點擊切回遊戲', '클릭하여 게임으로 전환') : detail
    }
    if (state() === 'starting') return t('Starting the global client…', '正在启动国际服…', '正在啟動國際服…', '글로벌 클라이언트 실행 중…')
    if (launchable()) return t('Launch the Global client', '快捷启动国际服，自动使用繁体中文界面（--language zh-TW）', '快捷啟動國際服，自動使用繁體中文介面（--language zh-TW）', '글로벌 게임 실행')
    if (props.realm === 'cn') return t('Tencent CN only shows running status', '腾讯服仅显示运行状态', '騰訊服僅顯示執行狀態', '텐센트 서버는 실행 상태만 표시합니다')
    return state() === 'unknown' ? t('Checking game status', '正在检测游戏状态', '正在偵測遊戲狀態', '게임 상태 확인 중')
      : t('Game not running', '游戏未运行', '遊戲未執行', '게임 실행 안 됨')
  }
  return <View tooltip={label()}>
    <Button accessibilityLabel={label()} disabled={props.locked || !launchable() || state() === 'starting'} onPress={() => void launch()}
      style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16,
        borderWidth: 1, borderColor: '#333333', backgroundImage: 'linear-gradient(#202020, #101010)' }}
      hoverStyle={{ borderColor: '#909090', backgroundImage: 'linear-gradient(#292929, #202020)' }} focusVisibleStyle={focusRing}>
      <Icon name={state() === 'starting' ? 'LoaderCircle' : state() !== 'stopped' ? 'Activity' : launchable() ? 'Play' : 'CircleStop'} size={16} />
      <View style={{ position: 'absolute', top: 4, right: 4, width: 6, height: 6, borderRadius: 3,
        borderWidth: 1, borderColor: '#161616', backgroundColor: running() ? '#52c879' : state() === 'stopped' ? '#a35b51' : '#aa935e' }} />
    </Button>
  </View>
}

export function DesktopSettings(props: {
  t: Translate; realm: Realm; game: GameLaunch; version: string; locked: boolean
  close: () => void; restart: () => void; embedded?: boolean; forLaunch?: boolean; onBusyChange?: (busy: boolean) => void
}) {
  const { t } = props
  const title = t('Desktop & about', '桌面与关于', '桌面與關於', '데스크톱 및 정보')
  const realm = signal(props.realm)
  const saved = signal<Installation | null>(null)
  const notice = signal('')
  const noticeSection = signal<'directory' | 'association'>('directory')
  const busy = signal(false)
  const damaged = signal(false)
  const confirmingSpoe = signal(false)
  const locked = () => busy() || props.locked
  let close: ViewRef | undefined
  let disposed = false
  cleanup(() => { disposed = true; if (busy()) props.onBusyChange?.(false) })
  const setBusy = (value: boolean) => { busy.set(value); props.onBusyChange?.(value) }
  const source = (key: Installation['source']) => ({
    'running-client': t('Running client', '运行中的客户端', '執行中的用戶端', '실행 중인 클라이언트'),
    registry: t('Windows registry', 'Windows 注册表', 'Windows 登錄檔', 'Windows 레지스트리'),
    'steam-library': t('Steam library', 'Steam 库', 'Steam 收藏庫', 'Steam 라이브러리'),
    'known-location': t('Known location', '常见安装位置', '常見安裝位置', '일반 설치 위치'),
    manual: t('Manual selection', '手动选择', '手動選擇', '수동 선택'),
    saved: t('Saved folder', '已保存目录', '已儲存目錄', '저장된 폴더'),
  })[key]
  async function change(action: Operation, next = realm()) {
    if (busy() || (props.locked && action !== 'read')) return
    setBusy(true)
    notice.set('')
    noticeSection.set('directory')
    if (realm() !== next) { saved.set(null); damaged.set(false); realm.set(next) }
    try {
      const result = await host.call<Installation | null>('desktop.directory', { action, realm: next }, { timeout: 0 })
      if (!disposed && result && result.realm === realm()) {
        damaged.set(false)
        saved.set(result)
      }
    } catch (reason) {
      if (disposed) return
      const code = reason instanceof Error ? reason.message : String(reason)
      if (code === 'desktop-settings') damaged.set(true)
      notice.set(code === 'desktop-not-found'
        ? t('No matching PoE2 installation found.', '未找到匹配该区服的 PoE2 安装目录。', '找不到符合該伺服器的 PoE2 安裝目錄。', '해당 서버의 PoE2 설치 폴더를 찾지 못했습니다.')
        : code === 'desktop-no-log'
        ? t('Client.txt is unavailable. Refresh the folder.', '无法读取 Client.txt，请刷新目录。', '無法讀取 Client.txt，請重新整理目錄。', 'Client.txt를 읽을 수 없습니다. 폴더를 새로 고치세요.')
        : t('Could not update the game folder.', '无法更新游戏目录。', '無法更新遊戲目錄。', '게임 폴더를 업데이트할 수 없습니다.'))
    } finally { if (!disposed) setBusy(false) }
  }
  async function registerSpoe() {
    if (locked() || !confirmingSpoe()) return
    setBusy(true)
    notice.set('')
    noticeSection.set('association')
    try {
      await host.call('desktop.registerSpoe', { confirmed: true })
      if (!disposed) notice.set(t('Registered. Choose .spoe in Windows Default apps to set your preference.', '已注册。请在 Windows 默认应用中手动选择 .spoe 的打开程序。', '已註冊。請在 Windows 預設應用程式中手動選擇 .spoe 的開啟程式。', '등록되었습니다. Windows 기본 앱에서 .spoe 열기 앱을 직접 선택하세요.'))
    } catch (reason) {
      if (!disposed) {
        const code = reason instanceof Error ? reason.message : String(reason)
        notice.set(code === 'desktop-spoe-path'
          ? t('Cannot register this executable path. Move it to a path without % and try again.', '当前程序路径无法注册，请将程序移至不含 % 的路径后重试。', '目前程式路徑無法註冊，請將程式移至不含 % 的路徑後重試。', '현재 실행 파일 경로를 등록할 수 없습니다. %가 없는 경로로 옮긴 후 다시 시도하세요.')
          : t('Registration failed; some entries may have been written. You may retry.', '注册失败，部分注册项可能已写入；可重试。', '註冊失敗，部分登錄項目可能已寫入；可重試。', '등록에 실패했으며 일부 항목이 기록되었을 수 있습니다. 다시 시도하세요.'))
      }
    } finally { if (!disposed) { confirmingSpoe.set(false); setBusy(false) } }
  }
  async function openDefaultApps() {
    if (locked()) return
    setBusy(true)
    notice.set('')
    noticeSection.set('association')
    try {
      await host.call('desktop.openDefaultApps')
      if (!disposed) notice.set(t('In Windows settings, search for .spoe and choose SuperPoE2 NSH Preview.', '请在 Windows 设置中搜索 .spoe，选择 SuperPoE2 NSH Preview。', '請在 Windows 設定中搜尋 .spoe，選擇 SuperPoE2 NSH Preview。', 'Windows 설정에서 .spoe를 검색하고 SuperPoE2 NSH Preview를 선택하세요.'))
    } catch {
      if (!disposed) notice.set(t('Could not open Windows Default apps. Open it manually in Settings.', '无法打开 Windows 默认应用，请在系统设置中手动打开。', '無法開啟 Windows 預設應用程式，請在系統設定中手動開啟。', 'Windows 기본 앱을 열 수 없습니다. 설정에서 직접 여세요.'))
    } finally { if (!disposed) setBusy(false) }
  }
  async function launch() {
    if (locked() || props.realm !== 'global' || realm() !== 'global') return
    setBusy(true)
    const result = await props.game.launch()
    if (disposed) return
    setBusy(false)
    if (!result) return
    await change('read')
    if (!disposed) notice.set(result.text)
  }
  effect(() => {
    const selected = props.realm
    untracked(() => void change('read', selected))
  })
  function Content() {
    return <View>
      <SettingsSection icon="FolderOpen" title={t('Game directory', '游戏目录', '遊戲目錄', '게임 폴더')}>
        <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
          <If when={props.forLaunch && realm() === 'global' && !saved()?.valid}>
            <Caption color="#fed394" value={t('Select the global PoE2 folder to enable quick launch.', '请先检测或选择国际服游戏目录，以启用快捷启动。', '請先偵測或選擇國際服遊戲目錄，以啟用快捷啟動。', '빠른 실행을 위해 글로벌 PoE2 폴더를 검색하거나 선택하세요.')} />
          </If>
          <View style={row}>
            <Action label={t('Global folder', '国际服目录', '國際服目錄', '글로벌 폴더')} selected={realm() === 'global'} disabled={locked()} onPress={() => void change('read', 'global')} />
            <Action label={t('China folder', '国服目录', '國服目錄', '중국 폴더')} selected={realm() === 'cn'} disabled={locked()} onPress={() => void change('read', 'cn')} />
          </View>
          <Caption value={saved()?.folder ? source(saved()!.source) + ': ' + saved()!.folder
            : t('No game folder selected', '未设置游戏目录', '未設定遊戲目錄', '선택한 게임 폴더 없음')} />
          <View style={row}>
            <If when={props.realm === 'global' && realm() === 'global'}>
              <Command icon={props.game.state() === 'starting' ? 'LoaderCircle' : 'Play'}
                label={props.game.state() === 'starting' ? t('Launching...', '启动中...', '啟動中...', '실행 중...') : t('Launch Global game', '启动国际服', '啟動國際服', '글로벌 게임 실행')}
                disabled={locked() || props.game.state() === 'starting'} onPress={() => void launch()} />
            </If>
            <Action label={t('Detect game folder', '自动检测游戏目录', '自動偵測遊戲目錄', '게임 폴더 자동 검색')} disabled={locked()} onPress={() => void change('detect')} />
            <Action label={t('Choose game folder…', '选择游戏目录…', '選擇遊戲目錄…', '게임 폴더 선택…')} disabled={locked()} onPress={() => void change('choose')} />
            <Action label={t('Refresh folder', '刷新目录', '重新整理目錄', '폴더 새로 고침')} disabled={locked()} onPress={() => void change('read')} />
            <Action label={t('Forget game folder', '清除目录设置', '清除目錄設定', '폴더 설정 지우기')} disabled={locked() || (!saved()?.folder && !damaged())} onPress={() => void change('clear')} />
          </View>
          <If when={saved()?.folder}>
            <Caption value={!saved()?.valid ? t('Game folder unavailable', '游戏目录不可用', '遊戲目錄無法使用', '게임 폴더 사용 불가')
              : saved()?.log ?? t('No logs/Client.txt found', '未找到 logs/Client.txt', '找不到 logs/Client.txt', 'logs/Client.txt 없음')} />
            <Action label={saved()?.watching ? t('Timers and story use this log', '计时器和剧情正在使用此日志', '計時器和劇情正在使用此日誌', '타이머 및 스토리에서 사용 중인 로그')
              : t('Use Client.txt for timers and story', '将此 Client.txt 用于计时器和剧情', '將此 Client.txt 用於計時器和劇情', '타이머와 스토리에 이 Client.txt 사용')}
              disabled={locked() || !saved()?.log || saved()?.watching} onPress={() => void change('useLog')} />
          </If>
          <If when={noticeSection() === 'directory' && notice()}><Caption value={notice()} color="#fed394" /></If>
        </View>
      </SettingsSection>
      <SettingsSection icon="Settings" title={t('Administrator permissions', '管理员权限', '管理員權限', '관리자 권한')}>
        <Action label={saved()?.elevated ? t('Running as administrator', '已使用管理员权限运行', '已使用系統管理員權限執行', '관리자 권한으로 실행 중')
          : t('Restart as administrator', '以管理员身份重启', '以系統管理員身分重新啟動', '관리자 권한으로 다시 시작')}
          disabled={locked() || !saved() || saved()?.elevated} onPress={props.restart} />
      </SettingsSection>
      <SettingsSection icon="FileInput" title={t('File associations', '文件关联', '檔案關聯', '파일 연결')}>
        <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
          <Caption value={t('.spoe build files', '.spoe 构筑文件', '.spoe 構築檔案', '.spoe 빌드 파일')} />
          <View style={row}>
            <Action label={t('Register .spoe opener…', '注册 .spoe 打开方式…', '註冊 .spoe 開啟方式…', '.spoe 열기 앱 등록…')} disabled={locked() || confirmingSpoe()}
              onPress={() => { notice.set(''); noticeSection.set('association'); confirmingSpoe.set(true) }} />
            <Action label={t('Windows Default apps', 'Windows 默认应用', 'Windows 預設應用程式', 'Windows 기본 앱')} disabled={locked()} onPress={() => void openDefaultApps()} />
          </View>
          <If when={confirmingSpoe()}>
            <Caption value={t('Add the current executable to your Windows account’s Open with list? This does not set the default. Register again if the program moves.', '将当前程序添加到此 Windows 用户的“打开方式”？不会设置默认程序；移动程序后需重新注册。', '將目前程式加入此 Windows 使用者的「開啟方式」？不會設定預設程式；移動程式後需重新註冊。', '현재 실행 파일을 이 Windows 계정의 연결 프로그램에 추가할까요? 기본 앱은 설정하지 않습니다. 프로그램을 옮기면 다시 등록하세요.')} color="#fed394" />
            <View style={row}>
              <Action label={t('Confirm registration', '确认注册', '確認註冊', '등록 확인')} disabled={locked()} onPress={() => void registerSpoe()} />
              <Action label={t('Cancel', '取消', '取消', '취소')} disabled={locked()} onPress={() => confirmingSpoe.set(false)} />
            </View>
          </If>
          <If when={noticeSection() === 'association' && notice()}><Caption value={notice()} color="#fed394" /></If>
        </View>
      </SettingsSection>
      <SettingsSection icon="Info" title={t('About', '关于', '關於', '정보')}>
        <View style={{ gap: 6 }}>
          <Caption value={t('About SuperPoE2', '关于 SuperPoE2', '關於 SuperPoE2', 'SuperPoE2 정보') + ' · NSH Preview ' + props.version} color="#e5d4ac" />
          <Caption value={'Windows x64 · PoE2 ' + SUPERPOE_GAME_VERSION + ' · PoB Lua Runtime'} />
          <Caption value={t('Anonymous usage reporting is off in this preview.', '此预览版不上传匿名使用统计。', '此預覽版不上傳匿名使用統計。', '이 미리보기는 익명 사용 통계를 전송하지 않습니다.')} />
        </View>
      </SettingsSection>
    </View>
  }
  if (props.embedded) return <Content />
  return <Dialog open role="dialog" accessibilityLabel={title} animation="none" closeOnBackdropPress={false}
    closeOnEscape={!busy()} onOpenChange={({ open }) => { if (!open && !busy()) props.close() }} onOpen={() => close?.focus()}
    backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: 710, maxHeight: '100%', borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: '#333333', backgroundColor: '#101010' }}>
      <Scroll style={{ flexShrink: 1 }}><Content /></Scroll>
      <View style={{ ...row, paddingHorizontal: 18, paddingVertical: 12 }}>
        <Action label={t('Close desktop settings', '关闭桌面设置', '關閉桌面設定', '데스크톱 설정 닫기')} disabled={busy()} buttonRef={button => { close = button }} onPress={props.close} />
      </View>
    </View>
  </Dialog>
}
