import { controllerStatusText } from '@/i18n/inputLabels'
import { Scroll, Text, View } from 'nsh'
import { Link } from 'nsh/base'
import type { VirtualGamepadStatus } from '@/types/macro'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'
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
    ? t('input.controllerIsReady')
    : t('input.setUpControllerSupport')
  const statusMessage = () => controllerStatusText(t, props.status)
  const step = (number: string, label: string, detail: string, done: boolean, content: JSX.Element, required = false) =>
    <View role="group" accessibilityLabel={label} style={{ flexGrow: 1, flexBasis: 180, minWidth: 0, minHeight: 162, padding: 12, gap: 9,
      borderWidth: 1, borderRadius: 8, borderColor: required ? '#6d603c' : done ? '#2f553e' : '#303030',
      backgroundColor: required ? '#1a1a10' : '#090909' }}>
      <View style={{ ...row, flexWrap: 'nowrap', justifyContent: 'space-between' }}>
        <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
          borderWidth: 1, borderColor: done ? '#376b4d' : required ? '#8a7442' : '#454545', backgroundColor: done ? '#1b3525' : '#141414' }}>
          <Text style={{ color: done ? '#a8dfb7' : required ? '#d5b96d' : '#aaaaaa', fontSize: 11 }}>{done ? '✓' : number}</Text>
        </View>
        <If when={required}><Text style={{ color: '#d5b96d', fontSize: 10 }}>{t('input.required')}</Text></If>
      </View>
      <Text style={{ color: '#ededed', fontSize: 13 }}>{label}</Text>
      <Text style={{ color: '#999999', fontSize: 12 }}>{detail}</Text>
      <View style={{ flexGrow: 1 }} />
      {content}
    </View>

  return <Dialog open role="dialog" accessibilityLabel={t('input.controllerSetup')}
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
          <Text style={{ color: '#858585', fontSize: 10 }}>{t('input.controllerSetupTitle')}</Text>
          <Text style={{ color: '#f1f1f1', fontSize: 16 }}>{title()}</Text>
          <Text style={{ color: '#999999', fontSize: 12 }}>{ready()
            ? t('input.theVirtualXboxControllerCanBeUsedBy')
            : t('input.followTheseStepsToUseControllerSprites')}</Text>
        </View>
        <Command compact icon="X" label={t('input.closeControllerSetup')} disabled={props.locked} onPress={props.onClose} />
      </View>
      <Scroll style={{ flexShrink: 1 }} contentStyle={{ padding: 16, gap: 12 }}>
        <View style={{ gap: 5, padding: 12, borderWidth: 1, borderRadius: 9,
          borderColor: ready() ? '#315841' : '#51442d', backgroundColor: ready() ? '#14251a' : '#201b12' }}>
          <Text style={{ color: ready() ? '#a8dfb7' : '#d5b982', fontSize: 13 }}>{ready()
            ? t('input.controllerIsConnected')
            : t('input.controllerSetupRequired')}</Text>
          <Text style={{ color: '#bbbbbb', fontSize: 12 }}>{statusMessage()}</Text>
        </View>
        <View style={{ ...row, alignItems: 'stretch' }}>
          {step('1', t('input.installTheVirtualControllerDriver'), props.status.connected
            ? t('input.theVirtualControllerConnectedSuccessfully')
            : t('input.ifConnectionFailsInstallTheDriverAndReconnect'), props.status.connected,
            <If when={!props.status.connected}><View style={{ gap: 7, alignItems: 'flex-start' }}>
              <Action label={t('input.installDriver')} disabled={props.locked || !props.status.supported} onPress={props.onInstall} />
              <If when={!!props.notice}><Caption color="#e0b896" value={props.notice} /></If>
              <Link href={driverUrl} openWith="system" accessibilityLabel={t('input.downloadDriverManually')}
                disabled={props.locked} focusVisibleStyle={focusRing} style={{ paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderRadius: 16, borderColor: '#444444' }}>
                <Text style={{ color: '#d2d2d2', fontSize: 13 }}>{t('input.downloadManually')}</Text>
              </Link>
            </View></If>)}
          {step('2', t('input.enableTheVirtualController'), props.status.connected
            ? t('input.theVirtualControllerIsEnabledForThisSession')
            : t('input.enableTheConnectionToCreateAVirtualXboxController'), ready(),
            <Action label={props.status.enabled ? t('input.disableVirtualController') : t('input.enableVirtualController')}
              selected={!!props.status.enabled} disabled={props.locked || !props.status.supported} onPress={() => props.onToggle(!props.status.enabled)} />)}
          {step('3', t('input.checkTheConnection'), props.status.connected
            ? t('input.theVirtualControllerIsConnected')
            : t('input.reconnectAfterInstallationOrIfTheConnectionFails'), props.status.connected,
            <Action label={t('input.reconnectVirtualController')}
              disabled={props.locked || !props.status.supported} onPress={props.onReconnect} />)}
          {step('4', t('input.selectItInTheGame'),
            t('input.selectTheVirtualControllerInTheGameSettings'), false,
            <View style={{ padding: 9, gap: 3, borderWidth: 1, borderRadius: 6, borderColor: '#5a5034', backgroundColor: '#262313' }}>
              <Text style={{ color: '#cbb477', fontSize: 10 }}>{t('input.gameSetting')}</Text>
              <Text style={{ color: '#ebdbab', fontSize: 13 }}>{props.status.connected && props.status.xInputIndex != null
                ? t('input.xboxController', { number: props.status.xInputIndex + 1 }) : t('input.xboxControllerName')}</Text>
            </View>, true)}
        </View>
        <Caption color="#999999" value={t('input.inTheGameSelectTheVirtualXboxControllerTo')} />
        <If when={!props.status.supported}><Caption color="#e8ab91" value={t('input.virtualControllerSupportIsUnavailableOnThis')} /></If>
      </Scroll>
    </View>
  </Dialog>
}
