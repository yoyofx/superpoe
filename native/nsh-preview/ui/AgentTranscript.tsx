import { Scroll, View } from 'nsh'
import { METRIC_DEFINITIONS } from '@/engine/attributeAnalysis'
import { Action, Caption } from './controls'
import type { Translate } from './editors'

export interface HistoryBuild { name: string; revision: number; fingerprint: string }
export interface HistoryTurn {
  question: string
  text: string
  modelScope: string
  build?: HistoryBuild
  metrics: Array<{ metric: string; value: number }>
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

export function AgentTranscript(props: { turns: HistoryTurn[]; fingerprint: string | null; t: Translate; compact?: boolean }) {
  const { t } = props
  return <If when={props.turns.length}>
    <Scroll style={{ height: props.compact ? 124 : 175 }}>
      <View style={{ gap: 8 }}>
        {[...props.turns].reverse().map((turn) => <View style={{ gap: 4, padding: 5 }}>
          <Caption value={t('Asked: ', '问题：', '問題：', '질문: ') + turn.question} />
          {turn.build && <Caption value={t('Question snapshot: ', '问答快照：', '問答快照：', '질문 스냅샷: ') + turn.build.name + ' · r' + turn.build.revision} />}
          {turn.build && turn.build.fingerprint !== props.fingerprint && <Caption value={t('Answer based on a previous build revision.', '答复基于上一版构筑。', '答覆基於上一版構築。', '이전 빌드 버전 기준 답변입니다.')} />}
          <Caption value={renderVerifiedReply(turn.text, turn.metrics)} />
          {turn.metrics.map(({ metric, value }) => <Caption value={'PoB2 · ' + metric + ': ' + historyMetricText(metric, value)} />)}
        </View>)}
      </View>
    </Scroll>
  </If>
}
