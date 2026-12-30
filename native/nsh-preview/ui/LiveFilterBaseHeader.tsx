import { signal } from 'nsh'
import { Action, Caption } from './controls'
import type { Translate } from '@/i18n/desktop'
import type { LiveFilterCommand } from './LiveFilterCommandPalette'

export function createLiveFilterBaseSection(t: Translate) {
  const open = signal(true)
  const toggle = () => open.set(!open())
  const label = () => open()
    ? t('liveFilter.collapseBaseFilter')
    : t('liveFilter.expandBaseFilter')
  const command = (): LiveFilterCommand => ({ id: 'base', label: label(), group: t('toolbar.edit'), run: toggle })
  return { open, toggle, label, command }
}

export function LiveFilterBaseHeader(props: {
  section: ReturnType<typeof createLiveFilterBaseSection>; baseName?: string | null;
  skippedCount?: number; disabled: boolean; t: Translate;
}) {
  const { t } = props
  return <>
    <Action label={props.section.open() ? '▾' : '▸'} accessibilityLabel={props.section.label()}
      disabled={props.disabled} onPress={props.section.toggle} />
    <Caption value={t('liveFilter.baseFilterLabel') + (props.baseName ?? '—')} />
    <If when={props.skippedCount !== undefined}>
      <Caption value={t('liveFilter.skippedItemsLabel') + props.skippedCount} />
    </If>
  </>
}
