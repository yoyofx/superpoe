import { cleanup, host, signal, View, type ViewRef } from 'nsh'
import { Icon } from './WorkbenchShell'
import { SUPERPOE_GAME_VERSION } from '@/engine/appVersion'
import { InterfaceDialog as Dialog } from './interfaceScale'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

type Runtime = 'foreground' | 'background' | 'stopped' | 'unknown'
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

export function GameIndicator({ t }: { t: Translate }) {
  const state = signal<Runtime>('unknown')
  let timer: ReturnType<typeof setTimeout> | undefined
  let active = true
  async function refresh() {
    const next = await host.call<Runtime>('desktop.runtime').catch(() => 'unknown' as const)
    if (!active) return
    if (state() !== next) state.set(next)
    timer = setTimeout(() => void refresh(), 2000)
  }
  cleanup(() => { active = false; if (timer) clearTimeout(timer) })
  void refresh()
  const label = () => {
    switch (state()) {
      case 'foreground': return t('Game running · Foreground', '游戏运行中 · 前台', '遊戲執行中 · 前景', '게임 실행 중 · 포그라운드')
      case 'background': return t('Game running · Background', '游戏运行中 · 后台', '遊戲執行中 · 背景', '게임 실행 중 · 백그라운드')
      case 'stopped': return t('Game not running', '游戏未运行', '遊戲未執行', '게임 실행 안 함')
      default: return t('Checking game status', '正在检测游戏状态', '正在偵測遊戲狀態', '게임 상태 확인 중')
    }
  }
  const running = () => state() === 'foreground' || state() === 'background'
  return <View tooltip={label()} accessibilityLabel={label()} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: '#4d493e', backgroundColor: '#141511' }}>
    <Icon name={state() === 'stopped' ? 'CircleStop' : 'Activity'} size={15} />
    <View style={{ position: 'absolute', top: 4, right: 4, width: 6, height: 6, borderRadius: 3,
      backgroundColor: running() ? '#52c879' : state() === 'stopped' ? '#a35b51' : '#aa935e' }} />
  </View>
}

export function DesktopSettings(props: {
  t: Translate; realm: Realm; version: string; locked: boolean
  close: () => void; restart: () => void
}) {
  const { t } = props
  const title = t('Desktop & about', '桌面与关于', '桌面與關於', '데스크톱 및 정보')
  const realm = signal(props.realm)
  const saved = signal<Installation | null>(null)
  const notice = signal('')
  const busy = signal(false)
  const damaged = signal(false)
  const locked = () => busy() || props.locked
  let close: ViewRef | undefined
  let disposed = false
  cleanup(() => { disposed = true })
  const source = (key: Installation['source']) => ({
    'running-client': t('Running client', '运行中的客户端', '執行中的用戶端', '실행 중인 클라이언트'),
    registry: t('Windows registry', 'Windows 注册表', 'Windows 登錄檔', 'Windows 레지스트리'),
    'steam-library': t('Steam library', 'Steam 库', 'Steam 收藏庫', 'Steam 라이브러리'),
    'known-location': t('Known location', '常见安装位置', '常見安裝位置', '일반 설치 위치'),
    manual: t('Manual selection', '手动选择', '手動選擇', '수동 선택'),
    saved: t('Saved folder', '已保存目录', '已儲存目錄', '저장된 폴더'),
  })[key]
  async function change(action: Operation, next = realm()) {
    if (locked()) return
    busy.set(true)
    notice.set('')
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
    } finally { if (!disposed) busy.set(false) }
  }
  void change('read')
  return <Dialog open role="dialog" accessibilityLabel={title} animation="none" closeOnBackdropPress={false}
    closeOnEscape={!busy()} onOpenChange={({ open }) => { if (!open && !busy()) props.close() }} onOpen={() => close?.focus()}
    backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: 710, gap: 12, padding: 16, borderWidth: 1, borderColor: '#63553a', backgroundColor: '#11130f' }}>
      <View style={row}>
        <Caption value={t('Game installation', '游戏安装目录', '遊戲安裝目錄', '게임 설치 폴더')} color="#e5d4ac" />
        <Action label={t('Global folder', '国际服目录', '國際服目錄', '글로벌 폴더')} selected={realm() === 'global'} disabled={locked()} onPress={() => void change('read', 'global')} />
        <Action label={t('China folder', '国服目录', '國服目錄', '중국 폴더')} selected={realm() === 'cn'} disabled={locked()} onPress={() => void change('read', 'cn')} />
      </View>
      <Caption value={saved()?.folder ? source(saved()!.source) + ': ' + saved()!.folder
        : t('No game folder selected', '未设置游戏目录', '未設定遊戲目錄', '선택한 게임 폴더 없음')} />
      <View style={row}>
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
      <If when={notice()}><Caption value={notice()} color="#fed394" /></If>
      <View style={{ gap: 6, padding: 10, backgroundColor: '#1c1c15', borderRadius: 5 }}>
        <Caption value={t('About SuperPoE2', '关于 SuperPoE2', '關於 SuperPoE2', 'SuperPoE2 정보') + ' · NSH Preview ' + props.version} color="#e5d4ac" />
        <Caption value={'Windows x64 · PoE2 ' + SUPERPOE_GAME_VERSION + ' · PoB Lua Runtime'} />
        <Caption value={t('Anonymous usage reporting is off in this preview.', '此预览版不上传匿名使用统计。', '此預覽版不上傳匿名使用統計。', '이 미리보기는 익명 사용 통계를 전송하지 않습니다.')} />
      </View>
      <View style={row}>
        <Action label={saved()?.elevated ? t('Running as administrator', '已使用管理员权限运行', '已使用系統管理員權限執行', '관리자 권한으로 실행 중')
          : t('Restart as administrator', '以管理员身份重启', '以系統管理員身分重新啟動', '관리자 권한으로 다시 시작')}
          disabled={locked() || !saved() || saved()?.elevated} onPress={props.restart} />
        <Action label={t('Close desktop settings', '关闭桌面设置', '關閉桌面設定', '데스크톱 설정 닫기')} disabled={busy()} buttonRef={button => { close = button }} onPress={props.close} />
      </View>
    </View>
  </Dialog>
}
