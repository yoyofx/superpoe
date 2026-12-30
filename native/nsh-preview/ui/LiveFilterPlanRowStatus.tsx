import { Text, View } from 'nsh'
import { row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { filterCountdownText, filterElapsedText } from './liveFilterTime'

const caption = { color: '#b9ad98', fontSize: 12 } as const

export function LiveFilterPlanRowStatus(props: {
  planLabel: string; installed: boolean; paused: boolean; refreshing: boolean; error?: string;
  fileUpdatedAt?: number | null; nextRefreshAt?: number; now: number; t: Translate;
}) {
  const { t } = props
  const seconds = () => Math.ceil(((props.nextRefreshAt ?? props.now) - props.now) / 1000)
  const color = () => props.refreshing ? '#ffce83' : props.error ? '#ffac98'
    : props.paused ? '#d4bd92' : props.installed ? '#bcebcf' : '#b9ad98'
  function fileLabel() {
    const at = props.fileUpdatedAt
    if (at == null) return t('liveFilter.notUpdatedYet')
    return `${t('liveFilter.fileUpdated')} ${new Date(at).toLocaleString()} · ${filterElapsedText(props.now - at, t)}`
  }
  return <View role="group" accessibilityLabel={t('liveFilter.planStatus', { label: props.planLabel })} style={{ gap: 2, paddingLeft: 8, paddingRight: 4, paddingBottom: 6 }}>
    <View style={{ ...row, gap: 5 }}>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color() }} />
      <Text style={{ ...caption, color: color(), fontWeight: 600 }}>{props.installed
        ? t('liveFilter.installed') : t('liveFilter.notInstalled')}</Text>
      <If when={props.refreshing}><Text style={{ ...caption, color: '#ffce83' }}>{t('liveFilter.refreshingProgress')}</Text></If>
      <If when={props.paused}><Text style={caption}>{t('liveFilter.autoRefreshPaused')}</Text></If>
      <If when={props.error}>
        <View tooltip={props.error}><Text style={{ ...caption, color: '#ffac98' }}>{t('liveFilter.refreshFailed')}</Text></View>
      </If>
    </View>
    <If when={props.installed && props.fileUpdatedAt !== undefined}><Text style={caption}>{fileLabel()}</Text></If>
    <If when={props.installed && !props.paused && seconds() > 0}>
      <Text style={caption}>{t('liveFilter.nextRefresh')} {filterCountdownText(seconds(), t)}</Text>
    </If>
  </View>
}
