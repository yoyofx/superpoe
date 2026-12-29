import { Scroll, Text, View } from 'nsh'
import { POB_RUNTIME_VERSION, SUPERPOE_GAME_VERSION, SUPERPOE_NAME } from '@/engine/appVersion'
import { releases } from '@/engine/releaseNotes'
import type { Translate } from './editors'
import { Icon, panel } from './WorkbenchShell'

export function Changelog(props: { t: Translate }) {
  return <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16, gap: 14 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Icon name="FileText" size={24} />
      <Text style={{ fontSize: 22, color: '#f1f1f1' }}>{props.t('Release notes', '更新说明', '更新說明', '업데이트 내역')}</Text>
    </View>
    {releases.map(release => <View style={{ ...panel, padding: 18, gap: 9 }}>
      <Text style={{ color: '#f1f1f1', fontWeight: 600, fontSize: 17 }}>{'SuperPoE2 ' + release.title}</Text>
      {release.entries.map(entry => <Text style={{ color: '#d2d2d2', fontSize: 14 }}>{'•  ' + entry.replace(/`/g, '')}</Text>)}
    </View>)}
  </Scroll>
}

export function AboutPage(props: { t: Translate; version: string }) {
  const { t } = props
  const detail = (label: string, value: string) => <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 16, minHeight: 42, borderBottomWidth: 1, borderColor: '#262626' }}>
    <Text style={{ fontSize: 12, color: '#909090' }}>{label}</Text>
    <Text style={{ fontSize: 13, color: '#bababa' }}>{value}</Text>
  </View>
  return <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16, gap: 16 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Icon name="Info" size={30} />
      <View style={{ gap: 3 }}>
        <Text style={{ fontSize: 11, color: '#aaaaaa' }}>{t('APPLICATION', '应用信息', '應用程式資訊', '애플리케이션')}</Text>
        <Text style={{ fontSize: 22, color: '#f1f1f1' }}>{t('About', '关于', '關於', '정보')}</Text>
      </View>
    </View>
    <View style={{ ...panel, maxWidth: 660, padding: 22 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 15, paddingBottom: 20, marginBottom: 14, borderBottomWidth: 1, borderColor: '#262626' }}>
        <Icon name="logo" size={52} />
        <View style={{ flex: 1, gap: 5 }}>
          <Text style={{ fontFamily: 'Georgia', fontSize: 20, color: '#d2d2d2' }}>{SUPERPOE_NAME}</Text>
          <Text style={{ color: '#aaaaaa', fontSize: 12 }}>{t('Path of Exile 2 build analysis and management tool', 'Path of Exile 2 构筑分析与管理工具', 'Path of Exile 2 構築分析與管理工具', 'Path of Exile 2 빌드 분석 및 관리 도구')}</Text>
        </View>
      </View>
      {detail(t('Application version', '应用版本', '應用程式版本', '애플리케이션 버전'), 'NSH ' + props.version)}
      {detail(t('Game version', '游戏版本', '遊戲版本', '게임 버전'), 'PoE2 ' + SUPERPOE_GAME_VERSION)}
      {detail(t('Calculation engine', '计算引擎', '計算引擎', '계산 엔진'), 'PoB Lua Runtime ' + POB_RUNTIME_VERSION)}
    </View>
  </Scroll>
}
