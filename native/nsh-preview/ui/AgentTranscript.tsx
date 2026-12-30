import { AgentTradeEvidence } from './AgentTradeEvidence'
import type { TradeEvidence } from './agentTrade'
import { Scroll, Text, View } from 'nsh'
import { Link } from 'nsh/base'
import type { AgentKnowledgeEvidence } from '@/types/agent'
import { METRIC_DEFINITIONS } from '@/engine/attributeAnalysis'
import { Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'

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
  const label = (title: string) => t('common.openSourceLabel') + title
  return <If when={props.sources.length}>
    <View style={row}>
      <Caption value={t('agent.poe2dbSources')} />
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
          <Caption value={t('agent.askedLabel') + turn.question} />
          {turn.build && <Caption value={t('agent.questionSnapshotLabel') + turn.build.name + ' · r' + turn.build.revision} />}
          {turn.build && turn.build.fingerprint !== props.fingerprint && <Caption value={t('agent.answerBasedOnAPreviousBuildRevision')} />}
          <Caption value={renderVerifiedReply(turn.text, turn.metrics)} />
          {turn.metrics.map(({ metric, value }) => <Caption value={'PoB2 · ' + metric + ': ' + historyMetricText(metric, value)} />)}
          <AgentSources sources={turn.sources ?? []} t={t} />
          {turn.trade && <AgentTradeEvidence evidence={turn.trade} t={t} />}
        </View>)}
      </View>
    </Scroll>
  </If>
}
