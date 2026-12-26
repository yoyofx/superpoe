import { Scroll, Text, View } from 'nsh'
import { Link } from 'nsh/base'
import type { VirtualGamepadStatus } from '@/types/macro'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import { InterfaceDialog as Dialog } from './interfaceScale'
import { Command, Icon, focusRing } from './WorkbenchShell'

const driverUrl = 'https://github.com/nefarius/ViGEmBus/releases/download/v1.22.0/ViGEmBus_1.22.0_x64_x86_arm64.exe'

export function MacroControllerSetup(props: {
  t: Translate; status: VirtualGamepadStatus; locked: boolean; notice: string
  onToggle: (enabled: boolean) => void; onReconnect: () => void; onInstall: () => void; onClose: () => void
}) {
  const { t } = props
  const ready = () => props.status.enabled === true && props.status.connected
  const title = () => ready()
    ? t('Controller is ready', '手柄支持已就绪', '手柄支援已就緒', '컨트롤러 준비됨')
    : t('Set up controller support', '完成手柄支持设置', '完成手柄支援設定', '컨트롤러 지원 설정')
  const statusMessage = () => !props.status.connected && props.status.message === '虚拟手柄驱动可用'
    ? t('The virtual controller connection has not been confirmed.', '虚拟手柄连接尚未确认。', '虛擬手柄連線尚未確認。', '가상 컨트롤러 연결이 아직 확인되지 않았습니다.')
    : props.status.message
  const step = (number: string, label: string, detail: string, done: boolean, content: JSX.Element, required = false) =>
    <View role="group" accessibilityLabel={label} style={{ flexGrow: 1, flexBasis: 180, minWidth: 0, minHeight: 162, padding: 12, gap: 9,
      borderWidth: 1, borderRadius: 8, borderColor: required ? '#6d603c' : done ? '#2f553e' : '#303030',
      backgroundColor: required ? '#1a1a10' : '#090909' }}>
      <View style={{ ...row, flexWrap: 'nowrap', justifyContent: 'space-between' }}>
        <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
          borderWidth: 1, borderColor: done ? '#376b4d' : required ? '#8a7442' : '#454545', backgroundColor: done ? '#1b3525' : '#141414' }}>
          <Text style={{ color: done ? '#a8dfb7' : required ? '#d5b96d' : '#aaaaaa', fontSize: 11 }}>{done ? '✓' : number}</Text>
        </View>
        <If when={required}><Text style={{ color: '#d5b96d', fontSize: 10 }}>{t('Required', '必须设置', '必須設定', '필수 설정')}</Text></If>
      </View>
      <Text style={{ color: '#ededed', fontSize: 13 }}>{label}</Text>
      <Text style={{ color: '#999999', fontSize: 12 }}>{detail}</Text>
      <View style={{ flexGrow: 1 }} />
      {content}
    </View>

  return <Dialog open role="dialog" accessibilityLabel={t('Controller setup', '手柄设置', '手柄設定', '컨트롤러 설정')}
    animation="none" closeOnBackdropPress={false} closeOnEscape={!props.locked}
    onOpenChange={({ open }) => { if (!open && !props.locked) props.onClose() }}
    backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: 920, maxHeight: '100%', borderRadius: 18, overflow: 'hidden',
      borderWidth: 1, borderColor: ready() ? '#315841' : '#333333', backgroundColor: '#101010' }}>
      <View style={{ ...row, flexWrap: 'nowrap', paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: 1, borderColor: '#292929', backgroundColor: '#151515' }}>
        <View style={{ width: 42, height: 42, borderWidth: 1, borderRadius: 10, borderColor: '#355b45', backgroundColor: '#1b3022', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="Gamepad2" size={21} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={{ color: '#858585', fontSize: 10 }}>{t('CONTROLLER SETUP', '手柄支持', '手柄支援', '컨트롤러 설정')}</Text>
          <Text style={{ color: '#f1f1f1', fontSize: 16 }}>{title()}</Text>
          <Text style={{ color: '#999999', fontSize: 12 }}>{ready()
            ? t('The virtual Xbox controller can be used by controller sprites.', '虚拟 Xbox 手柄可以用于手柄精灵。', '虛擬 Xbox 手柄可以用於手柄精靈。', '가상 Xbox 컨트롤러를 스프라이트에 사용할 수 있습니다.')
            : t('Follow these steps to use controller sprites.', '完成以下步骤以使用手柄精灵。', '完成以下步驟以使用手柄精靈。', '컨트롤러 스프라이트를 사용하려면 다음 단계를 따르세요.')}</Text>
        </View>
        <Command compact icon="X" label={t('Close controller setup', '关闭手柄设置', '關閉手柄設定', '컨트롤러 설정 닫기')} disabled={props.locked} onPress={props.onClose} />
      </View>
      <Scroll style={{ flexShrink: 1 }} contentStyle={{ padding: 16, gap: 12 }}>
        <View style={{ gap: 5, padding: 12, borderWidth: 1, borderRadius: 9,
          borderColor: ready() ? '#315841' : '#51442d', backgroundColor: ready() ? '#14251a' : '#201b12' }}>
          <Text style={{ color: ready() ? '#a8dfb7' : '#d5b982', fontSize: 13 }}>{ready()
            ? t('Controller is connected', '虚拟手柄已连接', '虛擬手柄已連線', '가상 컨트롤러가 연결되었습니다')
            : t('Controller setup required', '需要完成手柄设置', '需要完成手柄設定', '컨트롤러 설정 필요')}</Text>
          <Text style={{ color: '#bbbbbb', fontSize: 12 }}>{statusMessage()}</Text>
        </View>
        <View style={{ ...row, alignItems: 'stretch' }}>
          {step('1', t('Install the virtual controller driver', '安装虚拟手柄驱动', '安裝虛擬手柄驅動', '가상 컨트롤러 드라이버 설치'), props.status.connected
            ? t('The virtual controller connected successfully.', '虚拟手柄已成功连接。', '虛擬手柄已成功連線。', '가상 컨트롤러가 연결되었습니다.')
            : t('If connection fails, install the driver and reconnect.', '如果连接失败，请安装驱动后重新连接。', '如果連線失敗，請安裝驅動後重新連線。', '연결에 실패하면 드라이버를 설치한 후 다시 연결하세요.'), props.status.connected,
            <If when={!props.status.connected}><View style={{ gap: 7, alignItems: 'flex-start' }}>
              <Action label={t('Install driver', '安装驱动', '安裝驅動', '드라이버 설치')} disabled={props.locked || !props.status.supported} onPress={props.onInstall} />
              <If when={!!props.notice}><Caption color="#e0b896" value={props.notice} /></If>
              <Link href={driverUrl} openWith="system" accessibilityLabel={t('Download driver manually', '手动下载驱动', '手動下載驅動', '드라이버 수동 다운로드')}
                disabled={props.locked} focusVisibleStyle={focusRing} style={{ paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderRadius: 16, borderColor: '#444444' }}>
                <Text style={{ color: '#d2d2d2', fontSize: 13 }}>{t('Download manually', '手动下载', '手動下載', '수동 다운로드')}</Text>
              </Link>
            </View></If>)}
          {step('2', t('Enable the virtual controller', '开启虚拟手柄', '開啟虛擬手柄', '가상 컨트롤러 켜기'), props.status.connected
            ? t('The virtual controller is enabled for this session.', '虚拟手柄已在本次运行中开启。', '虛擬手柄已在本次執行中開啟。', '현재 세션에서 가상 컨트롤러가 켜져 있습니다.')
            : t('Enable the connection to create a virtual Xbox controller.', '开启连接以创建虚拟 Xbox 手柄。', '開啟連線以建立虛擬 Xbox 手柄。', '연결을 켜서 가상 Xbox 컨트롤러를 만드세요.'), ready(),
            <Action label={props.status.enabled ? t('Disable virtual controller', '关闭虚拟手柄', '關閉虛擬手柄', '가상 컨트롤러 끄기') : t('Enable virtual controller', '开启虚拟手柄', '開啟虛擬手柄', '가상 컨트롤러 켜기')}
              selected={!!props.status.enabled} disabled={props.locked || !props.status.supported} onPress={() => props.onToggle(!props.status.enabled)} />)}
          {step('3', t('Check the connection', '检查连接状态', '檢查連線狀態', '연결 상태 확인'), props.status.connected
            ? t('The virtual controller is connected.', '虚拟手柄已连接。', '虛擬手柄已連線。', '가상 컨트롤러가 연결되었습니다.')
            : t('Reconnect after installation or if the connection fails.', '安装完成后或连接失败时重新连接。', '安裝完成後或連線失敗時重新連線。', '설치를 마쳤거나 연결에 실패한 경우 다시 연결하세요.'), props.status.connected,
            <Action label={t('Reconnect virtual controller', '重新连接虚拟手柄', '重新連線虛擬手柄', '가상 컨트롤러 다시 연결')}
              disabled={props.locked || !props.status.supported} onPress={props.onReconnect} />)}
          {step('4', t('Select it in the game', '去游戏里选择虚拟手柄', '去遊戲裡選擇虛擬手柄', '게임에서 가상 컨트롤러 선택'),
            t('Select the virtual controller in the game settings.', '在游戏设置中选择虚拟手柄。', '在遊戲設定中選擇虛擬手柄。', '게임 설정에서 가상 컨트롤러를 선택하세요.'), false,
            <View style={{ padding: 9, gap: 3, borderWidth: 1, borderRadius: 6, borderColor: '#5a5034', backgroundColor: '#262313' }}>
              <Text style={{ color: '#cbb477', fontSize: 10 }}>{t('Game setting', '游戏内设置', '遊戲內設定', '게임 설정')}</Text>
              <Text style={{ color: '#ebdbab', fontSize: 13 }}>{props.status.connected && props.status.xInputIndex != null
                ? 'Xbox Controller #' + (props.status.xInputIndex + 1) : 'Xbox Controller'}</Text>
            </View>, true)}
        </View>
        <Caption color="#999999" value={t('In the game, select the virtual Xbox controller to receive controller sprite input.', '在游戏中选择虚拟 Xbox 手柄，以接收手柄精灵输入。', '在遊戲中選擇虛擬 Xbox 手柄，以接收手柄精靈輸入。', '게임에서 가상 Xbox 컨트롤러를 선택해야 스프라이트 입력을 받을 수 있습니다.')} />
        <If when={!props.status.supported}><Caption color="#e8ab91" value={t('Virtual controller support is unavailable on this platform.', '当前平台不支持虚拟手柄。', '目前平台不支援虛擬手柄。', '현재 플랫폼에서는 가상 컨트롤러를 지원하지 않습니다.')} /></If>
      </Scroll>
    </View>
  </Dialog>
}
