import { AgentTradeEvidence } from './AgentTradeEvidence'
import type { TradeEvidence } from './agentTrade'
import { Scroll, Text, View } from 'nsh'
import { Link } from 'nsh/base'
import type { AgentKnowledgeEvidence } from '@/types/agent'
import { METRIC_DEFINITIONS } from '@/engine/attributeAnalysis'
import { Caption, row } from './controls'
import type { Translate } from './editors'

export interface HistoryBuild { name: string; revision: number; fingerprint: string }
export interface HistoryTurn {
  question: string
  text: string
  modelScope: string
  build?: HistoryBuild
  metrics: Array<{ metric: string; value: number }>
  sources?: AgentKnowledgeEvidence[]
  trade?: TradeEvidence
  tradeScope?: string
}
export interface HistoryView {
  sessionId: number
  sessions: Array<{ id: number; title: string }>
  turns: HistoryTurn[]
}

const percentMetrics = new Set<string>(METRIC_DEFINITIONS.filter(({ unit }) => unit === 'percent').map(({ key }) => key))
export const historyMetricText = (key: string, value: number) => value.toFixed(2) + (percentMetrics.has(key) ? '%' : '')

export function renderVerifiedReply(text: string, evidence: HistoryTurn['metrics']) {
  const metrics = new Map(evidence.map(({ metric, value }) => [metric, value]))
  return text.replace(/\[\[metric:(\w+)\]\]/g, (_, key: string) => {
    const value = metrics.get(key)
    return value === undefined ? '—' : historyMetricText(key, value)
  })
}

export function AgentSources(props: { sources: readonly AgentKnowledgeEvidence[]; t: Translate }) {
  const { t } = props
  const label = (title: string) => t('Open source: ', '打开来源：', '開啟來源：', '출처 열기: ') + title
  return <If when={props.sources.length}>
    <View style={row}>
      <Caption value={t('PoE2DB sources', '编年史来源', '編年史來源', 'PoE2DB 출처')} />
      {props.sources.map(({ title, url }) => <Link href={url} openWith="system" accessibilityLabel={label(title)}
        style={{ padding: 6, backgroundColor: '#302719', borderRadius: 5 }}>
        <Text style={{ color: '#e4cb90' }}>{label(title)}</Text>
      </Link>)}
    </View>
  </If>
}

export function AgentTranscript(props: { turns: HistoryTurn[]; fingerprint: string | null; t: Translate; compact?: boolean }) {
  const { t } = props
  return <If when={props.turns.length}>
    <Scroll style={{ height: props.compact ? 124 : 175 }}>
      <View style={{ gap: 8 }}>
        {[...props.turns].reverse().map((turn) => <View style={{ gap: 6, padding: 9, backgroundColor: '#1c1c16', borderLeftWidth: 2, borderColor: '#816d45' }}>
          <Caption value={t('Asked: ', '问题：', '問題：', '질문: ') + turn.question} />
          {turn.build && <Caption value={t('Question snapshot: ', '问答快照：', '問答快照：', '질문 스냅샷: ') + turn.build.name + ' · r' + turn.build.revision} />}
          {turn.build && turn.build.fingerprint !== props.fingerprint && <Caption value={t('Answer based on a previous build revision.', '答复基于上一版构筑。', '答覆基於上一版構築。', '이전 빌드 버전 기준 답변입니다.')} />}
          <Caption value={renderVerifiedReply(turn.text, turn.metrics)} />
          {turn.metrics.map(({ metric, value }) => <Caption value={'PoB2 · ' + metric + ': ' + historyMetricText(metric, value)} />)}
          <AgentSources sources={turn.sources ?? []} t={t} />
          {turn.trade && <AgentTradeEvidence evidence={turn.trade} t={t} />}
        </View>)}
      </View>
    </Scroll>
  </If>
}
