import { computed, List, Scroll, signal, Text, View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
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
      <Caption value={t('Safety issues found. See Rules & safety.', '发现安全问题，请查看「规则与安全」。', '發現安全問題，請查看「規則與安全」。', '안전 문제가 발견되었습니다. 규칙 및 안전을 확인하세요.')} color="#ffac98" />
    </If>
    <View style={row}>
      <Action label={t('Content', '内容', '內容', '내용')} selected={previewTab() === 'content'} onPress={() => previewTab.set('content')} />
      <Action label={t('Rules & safety', '规则与安全', '規則與安全', '규칙 및 안전')}
        selected={previewTab() === 'rules'} onPress={() => previewTab.set('rules')} />
      <Action label={t('Template & market', '模板与行情', '範本與行情', '템플릿 및 시세')}
        selected={previewTab() === 'market'} onPress={() => previewTab.set('market')} />
    </View>
    <If when={previewTab() === 'content'}>
      <View style={row}>
        <Caption value={t('Generated text', '生成文本', '產生的文字', '생성한 텍스트')} />
        <Caption value={t(`${totalLines()} lines total`, `共 ${totalLines()} 行`, `共 ${totalLines()} 行`, `총 ${totalLines()}줄`)} />
        <Action label={wrapPreview() ? t('Unwrap lines', '取消自动换行', '取消自動換行', '자동 줄바꿈 해제')
          : t('Wrap lines', '自动换行', '自動換行', '자동 줄바꿈')}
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
      <Caption value={t('Rules and diagnostics', '规则与诊断', '規則與診斷', '규칙 및 진단')} />
      <If when={!detail().length}>
        <Caption value={t('No rules applied and no diagnostics.', '没有应用规则，也没有诊断信息。', '沒有套用規則，也沒有診斷資訊。', '적용된 규칙이나 진단 정보가 없습니다.')} />
      </If>
      <List each={detail().map((text, index) => ({ text, index }))} keyExtractor={(item: { index: number }) => item.index.toString()} estimatedItemSize={24} style={{ flex: 1 }}>
        {(item: () => { text: string }) => <Caption value={item().text} />}
      </List>
    </If>
    <If when={previewTab() === 'market'}>
      <Caption value={t('League: ', '赛季：', '賽季：', '리그: ') + props.league} />
      <Caption value={t('Base template: ', '基础模板：', '基礎範本：', '기본 템플릿: ') +
        (props.preview.baseName ?? t('Custom rules only', '仅自定义规则', '僅自訂規則', '사용자 규칙만'))} />
      <Caption value={t('Quote source: ', '报价来源：', '報價來源：', '시세 출처: ') + (props.preview.quoteSource ?? '—')} />
      <Caption value={t('Quote time: ', '报价时间：', '報價時間：', '시세 시각: ') + (props.preview.quotedAt ?? '—')} />
    </If>
  </View>
}
