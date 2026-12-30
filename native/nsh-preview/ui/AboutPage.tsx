import { Scroll, Text, View } from 'nsh'
import { POB_RUNTIME_VERSION, SUPERPOE_GAME_VERSION, SUPERPOE_NAME } from '@/engine/appVersion'
import { releases } from '@/engine/releaseNotes'
import type { Translate } from '@/i18n/desktop'
import { Icon, panel } from './WorkbenchShell'

export function Changelog(props: { t: Translate }) {
  return <Scroll style={{ flex: 1 }} contentStyle={{ padding: 16, gap: 14 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Icon name="FileText" size={24} />
      <Text style={{ fontSize: 22, color: '#f1f1f1' }}>{props.t('app.releaseNotes')}</Text>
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
        <Text style={{ fontSize: 11, color: '#aaaaaa' }}>{t('app.application')}</Text>
        <Text style={{ fontSize: 22, color: '#f1f1f1' }}>{t('app.about')}</Text>
      </View>
    </View>
    <View style={{ ...panel, maxWidth: 660, padding: 22 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 15, paddingBottom: 20, marginBottom: 14, borderBottomWidth: 1, borderColor: '#262626' }}>
        <Icon name="logo" size={52} />
        <View style={{ flex: 1, gap: 5 }}>
          <Text style={{ fontFamily: 'Georgia', fontSize: 20, color: '#d2d2d2' }}>{SUPERPOE_NAME}</Text>
          <Text style={{ color: '#aaaaaa', fontSize: 12 }}>{t('app.pathOfExile2BuildAnalysisAndManagementTool')}</Text>
        </View>
      </View>
      {detail(t('app.applicationVersion'), 'NSH ' + props.version)}
      {detail(t('app.gameVersion'), 'PoE2 ' + SUPERPOE_GAME_VERSION)}
      {detail(t('app.calculationEngine'), 'PoB Lua Runtime ' + POB_RUNTIME_VERSION)}
    </View>
  </Scroll>
}
