import { Text, View } from 'nsh'
import { Button } from 'nsh/base'
import { Command, focusRing, Icon } from './WorkbenchShell'
import { row } from './controls'
import type { Translate } from './editors'

export type SettingsTab = 'general' | 'agent' | 'maintenance'
const divider = { borderBottomWidth: 1, borderColor: '#262626' } as const

export function SettingsTabs(props: { current: SettingsTab; select: (value: SettingsTab) => void; t: Translate; close: () => void; disabled: boolean }) {
  const { t } = props
  const tab = (id: SettingsTab, label: string) => <Button accessibilityLabel={label} selected={props.current === id}
    disabled={props.disabled} onPress={() => props.select(id)} hoverStyle={{ borderColor: '#626262' }} focusVisibleStyle={focusRing}
    style={{ flex: 1, minHeight: 31, borderRadius: 16, padding: 6, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
      borderColor: props.current === id ? '#909090' : '#333333', backgroundColor: props.current === id ? '#292929' : '#161616' }}>
    <Text style={{ fontSize: 12, color: props.current === id ? '#f1f1f1' : '#aaaaaa' }}>{label}</Text>
  </Button>
  return <View>
    <View style={{ ...divider, ...row, backgroundColor: '#161616', paddingHorizontal: 18, paddingVertical: 12 }}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ color: '#909090', fontSize: 11 }}>{t('Application preferences', '应用配置', '應用程式偏好設定', '애플리케이션 설정')}</Text>
        <Text style={{ color: '#f1f1f1', fontFamily: 'Georgia', fontSize: 18 }}>{t('Global settings', '全局设置', '全域設定', '전역 설정')}</Text>
      </View>
      <Command compact icon="X" label={t('Close settings', '关闭设置', '關閉設定', '설정 닫기')} disabled={props.disabled} onPress={props.close} />
    </View>
    <View style={{ ...divider, flexDirection: 'row', paddingHorizontal: 12, paddingVertical: 7, gap: 4 }}>
      {tab('general', t('General', '常规', '一般', '일반'))}
      {tab('agent', t('PoE2 assistant', 'PoE2 助手', 'PoE2 助手', 'PoE2 도우미'))}
      {tab('maintenance', t('Maintenance & diagnostics', '维护与诊断', '維護與診斷', '유지 관리 및 진단'))}
    </View>
  </View>
}

export function SettingsSection(props: { icon: string; title: string; children?: JSX.Element }) {
  return <View style={divider}>
    <View style={{ ...row, paddingHorizontal: 18, minHeight: 36, backgroundColor: '#161616' }}>
      <Icon name={props.icon} size={14} /><Text style={{ fontSize: 13, color: '#bababa' }}>{props.title}</Text>
    </View>
    <View style={{ ...row, paddingHorizontal: 18, paddingVertical: 10 }}>{props.children}</View>
  </View>
}
