import { cleanup, computed, host, List, signal, Text, View } from 'nsh'
import { firstProbeDelta, getMetricDefinition, getPowerStatValue, rankInvestmentSeries, type ProbeSeriesResult } from '@/engine/attributeAnalysis'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { describe, metricValue, number, pointLabel } from './investmentFormat'
import { ReportImageActions } from './ReportImageActions'
import { investmentImage } from './reportImages'
import { runNativeInvestmentAnalysis, type InvestmentReport } from './investment'

declare const __SUPERPOE_NSH_WINDOWS__: boolean

function matchingRows(entries: ProbeSeriesResult[], query: string, t: Translate) {
  return rankInvestmentSeries(entries).filter((entry) => !query
    || (entry.probe.id + ' ' + describe(entry.probe.label, t)).toLowerCase().includes(query))
}

function GainRow(props: { entry: ProbeSeriesResult; t: Translate }) {
  const delta = () => firstProbeDelta(props.entry)
  const metric = () => getMetricDefinition(props.entry.probe.primaryMetric)!
  const label = () => describe(props.entry.probe.label, props.t)
  const sample = () => props.entry.sampling?.samplePoint
  const point = () => pointLabel(props.entry, props.entry.points[0].input, props.t)
  const relative = () => delta()?.relativeDelta == null ? '—' : number(delta()!.relativeDelta, true) + '%'
  return <View style={{ paddingVertical: 7, gap: 3, borderBottomWidth: 1, borderColor: '#33455a' }}>
    <Caption value={label() + ' | ' + point() + ' | ' + metricValue(delta()?.absoluteDelta ?? null, metric(), true) + ' | ' + relative()} />
    <Caption value={describe(metric().label, props.t) + ': ' + metricValue(delta()?.baseline ?? null, metric()) + ' → ' + metricValue(delta()?.projected ?? null, metric())} />
    <Caption value={props.entry.probe.affectedMetrics.flatMap((key) => {
      const secondary = getMetricDefinition(key)
      const change = props.entry.points[0].metrics[key]?.absoluteDelta
      return key !== metric().key && secondary && change != null
        ? [describe(secondary.label, props.t) + ': ' + metricValue(change, secondary, true)] : []
    }).join(' · ')} />
    <If when={sample() != null}>
      <Caption value={props.t('Estimated from ', '放大复算折算：', '放大複算折算：', '확대 계산에서 환산: ') + pointLabel(props.entry, sample()!, props.t)} />
    </If>
  </View>
}

function GainTable(props: { title: string; metricKey: string; baseline: number | null; rows: ProbeSeriesResult[]; t: Translate }) {
  const metric = () => getMetricDefinition(props.metricKey)!
  return <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
    <Text style={{ color: '#f0f5ff', fontWeight: '700', fontSize: 17 }}>{props.title}</Text>
    <Caption value={describe(metric().label, props.t) + ': ' + number(props.baseline)} />
    <Caption value={props.t('Attribute | Input | Change | Relative', '属性 | 投入 | 变化 | 相对收益', '屬性 | 投入 | 變化 | 相對收益', '속성 | 입력 | 변화 | 상대 수익')} />
    <If when={props.rows.length > 0} else={<Caption value={props.t('No matching calculated results.', '没有匹配的计算结果。', '沒有相符的計算結果。', '일치하는 계산 결과가 없습니다.')} />}>
      <List each={props.rows} keyExtractor={(entry: ProbeSeriesResult) => entry.probe.id}
        estimatedItemSize={75} style={{ flex: 1 }}>
        {(entry: () => ProbeSeriesResult) => <GainRow entry={entry()} t={props.t} />}
      </List>
    </If>
  </View>
}

export function InvestmentPage(props: { session: ActiveBuildSession; revision: number; locked: boolean; buildName: string; t: Translate }) {
  const query = signal('')
  const report = signal<{ data: InvestmentReport; session: ActiveBuildSession; revision: number } | null>(null)
  const progress = signal({ completed: 0, total: 0 })
  const error = signal<{ session: ActiveBuildSession; revision: number; message: string } | null>(null)
  const active = signal<{ session: ActiveBuildSession; revision: number } | null>(null)
  let generation = 0
  cleanup(() => { generation += 1 })
  const same = (state: { session: ActiveBuildSession; revision: number } | null) => !!state
    && state.session === props.session && state.revision === props.revision
  const current = computed(() => same(report()) ? report()!.data : null)
  const calculating = computed(() => same(active()))
  const needle = () => query().trim().toLowerCase()

  async function calculate() {
    if (calculating() || props.locked) return
    const session = props.session
    const snapshot = session.object.snapshot()
    const context = { session, revision: snapshot.revision }
    const id = ++generation
    const isCurrent = () => id === generation && same(context)
    report.set(null)
    error.set(null)
    progress.set({ completed: 0, total: 0 })
    active.set(context)
    try {
      const data = await runNativeInvestmentAnalysis(snapshot.xml, {
        calculate: (selection) => host.call('build.calculate', { xml: snapshot.xml, ...selection }, { timeout: 0 }),
        calculateBatch: async (jobs) => host.call('build.probe', { xml: snapshot.xml, jobs }, { timeout: 0 }),
      }, isCurrent, (completed, total) => { if (isCurrent()) progress.set({ completed, total }) })
      if (data && isCurrent()) report.set({ ...context, data })
    } catch (cause) {
      if (isCurrent()) error.set({ ...context, message: cause instanceof Error ? cause.message : String(cause) })
    } finally {
      if (id === generation) active.set(null)
    }
  }

  return <View style={{ flex: 1, gap: 10 }}>
    <View style={row}>
      <Action label={props.t('Run attribute probes', '计算属性收益', '計算屬性收益', '속성 수익 계산')}
        onPress={() => void calculate()} disabled={props.locked || calculating()} />
      <Field label={props.t('Filter attributes', '筛选属性', '篩選屬性', '속성 필터')} value={query()} onChange={query.set} />
    </View>
    <If when={calculating()}>
      <Caption value={props.t('Calculating attribute gains…', '正在计算属性收益…', '正在計算屬性收益…', '속성 수익 계산 중…') + ' ' + progress().completed + '/' + (progress().total || '…')} />
    </If>
    <If when={same(error())}><Caption value={error()?.message ?? ''} /></If>
    <If when={current()}>
      <If when={__SUPERPOE_NSH_WINDOWS__}>
        <ReportImageActions t={props.t} disabled={props.locked} report={() => investmentImage(current()!, props.buildName, props.t)} />
      </If>
      <Caption value={current()?.calcMode + ' · ' + (current()?.scope.entries.length ?? 0) + ' ' + props.t('DPS skills', '个 DPS 技能', '個 DPS 技能', '개의 DPS 스킬')} />
      <Caption value={props.t('Probe scope excludes ailments, cooldowns and trigger frequency.', '探针不测试异常状态、冷却和触发频率。', '探針不測試異常狀態、冷卻和觸發頻率。', '상태 이상, 재사용 대기시간 및 발동 빈도는 테스트하지 않습니다.')} />
      <View style={{ flex: 1, flexDirection: 'row', gap: 14 }}>
        <GainTable title={props.t('Attack', '攻击', '攻擊', '공격')} metricKey={current()!.damageMetric}
          baseline={getPowerStatValue(current()?.baseline, current()!.damageMetric)}
          rows={matchingRows(current()!.series.filter((entry) => entry.probe.primaryDimension === 'attack'), needle(), props.t)} t={props.t} />
        <GainTable title={props.t('Defense', '防御', '防禦', '방어')} metricKey="TotalEHP"
          baseline={getPowerStatValue(current()?.defenseBaseline, 'TotalEHP')}
          rows={matchingRows(current()!.series.filter((entry) => entry.probe.primaryDimension === 'defense'), needle(), props.t)} t={props.t} />
      </View>
    </If>
  </View>
}
