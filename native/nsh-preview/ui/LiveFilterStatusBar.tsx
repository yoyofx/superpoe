import { keymap, View } from 'nsh'
import type { MarketRealm } from '@/types/market'
import { Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { liveFilterPreviewKey, liveFilterSaveKey } from './LiveFilterEditorShortcuts'
import type { FilterRefreshSettings, FilterScanState } from './LiveFilterRefresh'
import { createFilterCountdown, filterCountdownText } from './liveFilterTime'

const bar = { ...row, flexShrink: 0, marginTop: 'auto', minHeight: 32, paddingHorizontal: 10, paddingVertical: 6,
  borderTopWidth: 1, borderColor: '#484234', backgroundColor: '#171914' } as const

export function LiveFilterScanCountdown(props: { nextAt: number; t: Translate }) {
  const seconds = createFilterCountdown(() => props.nextAt, () => performance.now())
  return <Caption value={props.t('liveFilter.nextScan', { seconds: seconds() })} />
}

function LiveFilterRefreshCountdown(props: { nextAt: number; t: Translate }) {
  const seconds = createFilterCountdown(() => props.nextAt, Date.now)
  return <If when={seconds() > 0}>
    <Caption value={`${props.t('liveFilter.nextRefresh')} ${filterCountdownText(seconds(), props.t)}`} />
  </If>
}

export function LiveFilterLibraryStatusBar(props: {
  count: number; installed: number | null; realm: MarketRealm; settings: FilterRefreshSettings | null;
  scan: FilterScanState | null; nextRefreshAt: number | null; t: Translate;
}) {
  const { t } = props
  const paused = () => props.settings?.paused[props.realm] === true
  return <View role="summary" accessibilityLabel={t('liveFilter.liveFilterStatus')} style={bar}>
    <Caption value={t('liveFilter.planCount', { count: props.count })} />
    <If when={props.installed !== null}>
      <Caption value={t('liveFilter.installedCount', { count: props.installed! })} />
    </If>
    <If when={props.settings}>
      <Caption value={t('liveFilter.refreshInterval', { minutes: props.settings?.intervalMinutes ?? '' })} />
      <If when={paused()}>
        <Caption value={t('liveFilter.autoRefreshPaused')} />
      </If>
      <If when={!paused() && props.scan?.nextAt === null}>
        <Caption value={t('liveFilter.scanningProgress')} />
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
  return <View role="summary" accessibilityLabel={t('liveFilter.liveFilterStatus')}
    style={{ ...bar, justifyContent: 'space-between' }}>
    <Caption value={props.quoteAt
      ? `${t('common.quotes')} · ${new Date(props.quoteAt).toLocaleString()}`
      : t('liveFilter.noUsableQuotes')}
      color={props.quoteAt ? '#bcebcf' : undefined} />
    <If when={props.switchRule || props.save || props.preview}>
      <View style={row}>
        <If when={props.switchRule}>
          <Caption value={`↑ / ↓ ${t('liveFilter.switchRule')}`} />
        </If>
        <If when={props.save}>
          <Caption value={`${keymap.label(liveFilterSaveKey)} ${t('save.save')}`} />
        </If>
        <If when={props.preview}>
          <Caption value={`${keymap.label(liveFilterPreviewKey)} ${t('common.preview')}`} />
        </If>
      </View>
    </If>
  </View>
}
