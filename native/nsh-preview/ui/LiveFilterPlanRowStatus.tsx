import { Text, View } from 'nsh'
import { row } from './controls'
import type { Translate } from './editors'
import { filterCountdownText, filterElapsedText } from './liveFilterTime'

const caption = { color: '#b9c9da', fontSize: 12 } as const

export function LiveFilterPlanRowStatus(props: {
  planLabel: string; installed: boolean; paused: boolean; refreshing: boolean; error?: string;
  fileUpdatedAt?: number | null; nextRefreshAt?: number; now: number; t: Translate;
}) {
  const { t } = props
  const seconds = () => Math.ceil(((props.nextRefreshAt ?? props.now) - props.now) / 1000)
  const color = () => props.refreshing ? '#ffce83' : props.error ? '#ffac98'
    : props.paused ? '#d4bd92' : props.installed ? '#bcebcf' : '#b9c9da'
  function fileLabel() {
    const at = props.fileUpdatedAt
    if (at == null) return t('Not updated yet', '尚未更新', '尚未更新', '아직 업데이트되지 않음')
    return `${t('File updated', '文件更新', '檔案更新', '파일 업데이트')} ${new Date(at).toLocaleString()} · ${filterElapsedText(props.now - at, t)}`
  }
  return <View role="group" accessibilityLabel={t(`Plan status: ${props.planLabel}`, `方案状态：${props.planLabel}`,
    `方案狀態：${props.planLabel}`, `계획 상태: ${props.planLabel}`)} style={{ gap: 2, paddingLeft: 8, paddingRight: 4, paddingBottom: 6 }}>
    <View style={{ ...row, gap: 5 }}>
      <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color() }} />
      <Text style={{ ...caption, color: color(), fontWeight: 600 }}>{props.installed
        ? t('Installed', '已安装', '已安裝', '설치됨') : t('Not installed', '未安装', '未安裝', '설치되지 않음')}</Text>
      <If when={props.refreshing}><Text style={{ ...caption, color: '#ffce83' }}>{t('Refreshing…', '刷新中…', '重新整理中…', '새로고침 중…')}</Text></If>
      <If when={props.paused}><Text style={caption}>{t('Auto refresh paused', '自动刷新已暂停', '自動重新整理已暫停', '자동 새로고침 일시 중지됨')}</Text></If>
      <If when={props.error}>
        <View tooltip={props.error}><Text style={{ ...caption, color: '#ffac98' }}>{t('Refresh failed', '刷新失败', '重新整理失敗', '새로고침 실패')}</Text></View>
      </If>
    </View>
    <If when={props.installed && props.fileUpdatedAt !== undefined}><Text style={caption}>{fileLabel()}</Text></If>
    <If when={props.installed && !props.paused && seconds() > 0}>
      <Text style={caption}>{t('Next refresh', '下次刷新', '下次重新整理', '다음 새로고침')} {filterCountdownText(seconds(), t)}</Text>
    </If>
  </View>
}
