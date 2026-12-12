import { signal } from 'nsh'
import { Action, Caption } from './controls'
import type { Translate } from './editors'
import type { LiveFilterCommand } from './LiveFilterCommandPalette'

export function createLiveFilterBaseSection(t: Translate) {
  const open = signal(true)
  const toggle = () => open.set(!open())
  const label = () => open()
    ? t('Collapse base filter', '收起基础过滤器', '收起基礎篩選器', '기본 필터 접기')
    : t('Expand base filter', '展开基础过滤器', '展開基礎篩選器', '기본 필터 펼치기')
  const command = (): LiveFilterCommand => ({ id: 'base', label: label(), group: t('Edit', '编辑', '編輯', '편집'), run: toggle })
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
    <Caption value={t('Base filter: ', '基础过滤器：', '基礎過濾器：', '기본 필터: ') + (props.baseName ?? '—')} />
    <If when={props.skippedCount !== undefined}>
      <Caption value={t('Skipped items: ', '跳过物品：', '跳過物品：', '건너뛸 아이템: ') + props.skippedCount} />
    </If>
  </>
}
