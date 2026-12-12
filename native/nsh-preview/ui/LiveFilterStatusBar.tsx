import { keymap, View } from 'nsh'
import type { MarketRealm } from '@/types/market'
import { Caption, row } from './controls'
import type { Translate } from './editors'
import { liveFilterPreviewKey, liveFilterSaveKey } from './LiveFilterEditorShortcuts'
import type { FilterRefreshSettings, FilterScanState } from './LiveFilterRefresh'
import { createFilterCountdown, filterCountdownText } from './liveFilterTime'

const bar = { ...row, flexShrink: 0, marginTop: 'auto', minHeight: 32, paddingHorizontal: 10, paddingVertical: 6,
  borderTopWidth: 1, borderColor: '#495c75', backgroundColor: '#141e2a' } as const

export function LiveFilterScanCountdown(props: { nextAt: number; t: Translate }) {
  const seconds = createFilterCountdown(() => props.nextAt, () => performance.now())
  return <Caption value={props.t(`Next scan in ${seconds()}s`, `下次扫描约 ${seconds()} 秒后`,
    `下次掃描約 ${seconds()} 秒後`, `다음 검사까지 ${seconds()}초`)} />
}

function LiveFilterRefreshCountdown(props: { nextAt: number; t: Translate }) {
  const seconds = createFilterCountdown(() => props.nextAt, Date.now)
  return <If when={seconds() > 0}>
    <Caption value={`${props.t('Next refresh', '下次刷新', '下次重新整理', '다음 새로고침')} ${filterCountdownText(seconds(), props.t)}`} />
  </If>
}

export function LiveFilterLibraryStatusBar(props: {
  count: number; installed: number | null; realm: MarketRealm; settings: FilterRefreshSettings | null;
  scan: FilterScanState | null; nextRefreshAt: number | null; t: Translate;
}) {
  const { t } = props
  const paused = () => props.settings?.paused[props.realm] === true
  return <View role="summary" accessibilityLabel={t('Live filter status', '实时过滤器状态', '即時過濾器狀態', '실시간 필터 상태')} style={bar}>
    <Caption value={t(`${props.count} plans`, `${props.count} 个方案`, `${props.count} 個方案`, `${props.count}개 계획`)} />
    <If when={props.installed !== null}>
      <Caption value={t(`Installed ${props.installed}`, `已安装 ${props.installed}`, `已安裝 ${props.installed}`, `설치됨 ${props.installed}`)} />
    </If>
    <If when={props.settings}>
      <Caption value={t(`Refresh every ${props.settings?.intervalMinutes} min`, `刷新间隔 ${props.settings?.intervalMinutes} 分钟`,
        `重新整理間隔 ${props.settings?.intervalMinutes} 分鐘`, `새로고침 간격 ${props.settings?.intervalMinutes}분`)} />
      <If when={paused()}>
        <Caption value={t('Auto refresh paused', '自动刷新已暂停', '自動重新整理已暫停', '자동 새로고침 일시 중지됨')} />
      </If>
      <If when={!paused() && props.scan?.nextAt === null}>
        <Caption value={t('Scanning…', '正在扫描…', '正在掃描…', '검사 중…')} />
      </If>
      <If when={!paused() && props.scan?.nextAt != null}>
        <LiveFilterScanCountdown nextAt={props.scan!.nextAt!} t={t} />
      </If>
      <If when={!paused() && props.nextRefreshAt !== null}>
        <LiveFilterRefreshCountdown nextAt={props.nextRefreshAt!} t={t} />
      </If>
    </If>
  </View>
}

export function LiveFilterEditorStatusBar(props: {
  quoteAt?: string; switchRule: boolean; save: boolean; preview: boolean; t: Translate;
}) {
  const { t } = props
  return <View role="summary" accessibilityLabel={t('Live filter status', '实时过滤器状态', '即時過濾器狀態', '실시간 필터 상태')}
    style={{ ...bar, justifyContent: 'space-between' }}>
    <Caption value={props.quoteAt
      ? `${t('Quotes', '行情', '行情', '시세')} · ${new Date(props.quoteAt).toLocaleString()}`
      : t('No usable quotes', '暂无可用行情', '暫無可用行情', '사용 가능한 시세 없음')}
      color={props.quoteAt ? '#bcebcf' : undefined} />
    <If when={props.switchRule || props.save || props.preview}>
      <View style={row}>
        <If when={props.switchRule}>
          <Caption value={`↑ / ↓ ${t('Switch rule', '切换规则', '切換規則', '규칙 전환')}`} />
        </If>
        <If when={props.save}>
          <Caption value={`${keymap.label(liveFilterSaveKey)} ${t('Save', '保存', '儲存', '저장')}`} />
        </If>
        <If when={props.preview}>
          <Caption value={`${keymap.label(liveFilterPreviewKey)} ${t('Preview', '预览', '預覽', '미리보기')}`} />
        </If>
      </View>
    </If>
  </View>
}
