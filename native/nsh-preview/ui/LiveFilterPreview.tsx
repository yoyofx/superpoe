import { computed, List, Scroll, signal, Text, View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import type { FilterPreviewResult } from './liveFilterInputs'

type PreviewTab = 'content' | 'rules' | 'market'

export function createLiveFilterPreviewView() {
  const previewTab = signal<PreviewTab>('content')
  const wrapPreview = signal(false)
  return { previewTab, wrapPreview, reset() { previewTab.set('content'); wrapPreview.set(false) } }
}

const previewColors = { comment: '#90b778', rule: '#d9b96f', directive: '#7f9fc2', value: '#c8bfa9' }

function filterPreviewSpans(text: string) {
  const head = /^\s*\S+/.exec(text)?.[0] ?? text
  const keyword = head.trimStart()
  if (keyword.startsWith('#')) return [{ text, color: previewColors.comment }]
  if (/^(?:Show|Hide|Minimal)$/i.test(keyword)) return [{ text, color: previewColors.rule }]
  return [
    { text: head, color: previewColors.directive },
    { text: text.slice(head.length), color: previewColors.value },
  ]
}

function PreviewLineText(props: { text: string; noWrap?: boolean }) {
  const spans = computed(() => filterPreviewSpans(props.text))
  return <Text accessibilityLabel={props.text} class={props.noWrap ? 'whitespace-nowrap' : undefined}
    style={{ fontSize: 14, flexShrink: props.noWrap ? 0 : undefined }}>
    {spans().map(span => <Text style={{ color: span.color }}>{span.text}</Text>)}
  </Text>
}

export function LiveFilterPreviewView(props: {
  view: ReturnType<typeof createLiveFilterPreviewView>; preview: FilterPreviewResult;
  blockers: string[]; league: string; t: Translate;
}) {
  const { previewTab, wrapPreview } = props.view
  const { t } = props
  const detail = computed(() => {
    const { warnings, applied } = props.preview.planPreview
    return [...props.blockers.map(text => `! ${text}`), ...warnings, ...applied.map(rule => `${rule.name} · ${rule.count}`)]
  })
  const lines = computed(() => props.preview.planPreview.text.split(/\r?\n/))
  const totalLines = () => lines().length
  return <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
    <If when={props.blockers.length}>
      <Caption value={t('liveFilter.safetyIssuesFoundSeeRulesSafety')} color="#ffac98" />
    </If>
    <View style={row}>
      <Action label={t('liveFilter.content')} selected={previewTab() === 'content'} onPress={() => previewTab.set('content')} />
      <Action label={t('liveFilter.rulesSafety')}
        selected={previewTab() === 'rules'} onPress={() => previewTab.set('rules')} />
      <Action label={t('liveFilter.templateMarket')}
        selected={previewTab() === 'market'} onPress={() => previewTab.set('market')} />
    </View>
    <If when={previewTab() === 'content'}>
      <View style={row}>
        <Caption value={t('liveFilter.generatedText')} />
        <Caption value={t('liveFilter.totalLines', { count: totalLines() })} />
        <Action label={wrapPreview() ? t('liveFilter.unwrapLines')
          : t('liveFilter.wrapLines')}
          selected={wrapPreview()} onPress={() => wrapPreview.set(!wrapPreview())} />
      </View>
      <List each={lines()} estimatedItemSize={22} style={{ flex: 1 }}>
        {(item: () => string) => <If when={wrapPreview()} else={<Scroll horizontal style={{ width: '100%' }}>
          <PreviewLineText text={item()} noWrap />
        </Scroll>}>
          <PreviewLineText text={item()} />
        </If>}
      </List>
    </If>
    <If when={previewTab() === 'rules'}>
      <Caption value={t('liveFilter.rulesAndDiagnostics')} />
      <If when={!detail().length}>
        <Caption value={t('liveFilter.noRulesAppliedAndNoDiagnostics')} />
      </If>
      <List each={detail().map((text, index) => ({ text, index }))} keyExtractor={(item: { index: number }) => item.index.toString()} estimatedItemSize={24} style={{ flex: 1 }}>
        {(item: () => { text: string }) => <Caption value={item().text} />}
      </List>
    </If>
    <If when={previewTab() === 'market'}>
      <Caption value={t('common.leagueLabel') + props.league} />
      <Caption value={t('liveFilter.baseTemplateLabel') +
        (props.preview.baseName ?? t('liveFilter.customRulesOnly'))} />
      <Caption value={t('liveFilter.quoteSourceLabel') + (props.preview.quoteSource ?? '—')} />
      <Caption value={t('liveFilter.quoteTimeLabel') + (props.preview.quotedAt ?? '—')} />
    </If>
  </View>
}
