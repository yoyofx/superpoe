import { cleanup, computed, effect, host, List, signal, Text, View } from 'nsh'
import { firstProbeDelta, getMetricDefinition, getPowerStatValue, rankInvestmentSeries, type ProbeSeriesResult } from '@/engine/attributeAnalysis'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { describe, metricValue, number, pointLabel } from './investmentFormat'
import { ReportImageActions } from './ReportImageActions'
import { investmentImage } from './reportImages'
import { runNativeInvestmentAnalysis, type InvestmentReport } from './investment'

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
  return <View style={{ paddingVertical: 9, gap: 4, borderBottomWidth: 1, borderColor: '#363228' }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
      <Text style={{ flexBasis: '34%', flexShrink: 1, color: '#dfd4be', fontSize: 13 }}>{label()}</Text>
      <Text style={{ flexBasis: '19%', flexShrink: 1, color: '#c6b99e', fontSize: 12 }}>{point()}</Text>
      <Text style={{ flexBasis: '24%', flexShrink: 1, color: '#e4c37e', fontSize: 12 }}>{metricValue(delta()?.absoluteDelta ?? null, metric(), true)}</Text>
      <Text style={{ flexBasis: '20%', flexShrink: 1, color: delta()?.relativeDelta == null ? '#a99d87' : delta()!.relativeDelta! < 0 ? '#df9989' : '#b8d39d', fontSize: 12 }}>{relative()}</Text>
    </View>
    <Text style={{ color: '#a99d87', fontSize: 12 }}>{describe(metric().label, props.t) + ': ' + metricValue(delta()?.baseline ?? null, metric()) + ' → ' + metricValue(delta()?.projected ?? null, metric())}</Text>
    <Text style={{ color: '#a99d87', fontSize: 12 }}>{props.entry.probe.affectedMetrics.flatMap((key) => {
      const secondary = getMetricDefinition(key)
      const change = props.entry.points[0].metrics[key]?.absoluteDelta
      return key !== metric().key && secondary && change != null
        ? [describe(secondary.label, props.t) + ': ' + metricValue(change, secondary, true)] : []
    }).join(' · ')}</Text>
    <If when={sample() != null}>
      <Text style={{ color: '#a99d87', fontSize: 12 }}>{props.t('Estimated from ', '放大复算折算：', '放大複算折算：', '확대 계산에서 환산: ') + pointLabel(props.entry, sample()!, props.t)}</Text>
    </If>
  </View>
}

function GainTable(props: { title: string; metricKey: string; baseline: number | null; rows: ProbeSeriesResult[]; t: Translate }) {
  const metric = () => getMetricDefinition(props.metricKey)!
  const headings = () => props.t('Attribute | Input | Change | Relative', '属性 | 投入 | 变化 | 相对收益', '屬性 | 投入 | 變化 | 相對收益', '속성 | 입력 | 변화 | 상대 수익').split(' | ')
  return <View style={{ flex: 1, minWidth: 0, minHeight: 0, borderWidth: 1, borderColor: '#4a4233',
    borderRadius: 3, backgroundColor: '#141512' }}>
    <View style={{ padding: 11, gap: 5, borderBottomWidth: 1, borderColor: '#48402f', backgroundColor: '#1c1a14' }}>
      <Text style={{ color: '#e6d2a9', fontWeight: '700', fontSize: 17 }}>{props.title}</Text>
      <Caption value={describe(metric().label, props.t) + ': ' + number(props.baseline)} />
    </View>
    <View style={{ flexDirection: 'row', gap: 3, paddingHorizontal: 10, paddingVertical: 7, backgroundColor: '#1a1914',
      borderBottomWidth: 1, borderColor: '#363228' }}>
      {headings().map((heading, index) => <Text style={{ flexBasis: ['34%', '19%', '24%', '20%'][index], flexShrink: 1,
        fontSize: 12, color: '#a99d85' }}>{heading}</Text>)}
    </View>
    <If when={props.rows.length > 0} else={<View style={{ padding: 10 }}><Caption value={props.t('No matching calculated results.', '没有匹配的计算结果。', '沒有相符的計算結果。', '일치하는 계산 결과가 없습니다.')} /></View>}>
      <List each={props.rows} keyExtractor={(entry: ProbeSeriesResult) => entry.probe.id}
        estimatedItemSize={90} style={{ flex: 1, minHeight: 0, paddingHorizontal: 10 }}>
        {(entry: () => ProbeSeriesResult) => <GainRow entry={entry()} t={props.t} />}
      </List>
    </If>
  </View>
}

export function InvestmentPage(props: { session: ActiveBuildSession; revision: number; locked: boolean; buildName: string; t: Translate }) {
  const query = signal('')
  const width = signal(0)
  const compact = () => width() > 0 && width() < 760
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

  effect(() => {
    if (!props.locked && !calculating() && !current() && !same(error())) void calculate()
  })

  return <View style={{ flex: 1, minHeight: 0, gap: 9 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
    <View style={{ padding: 12, gap: 5, borderWidth: 1, borderColor: '#6f5d3a', borderRadius: 3, backgroundColor: '#1b1914' }}>
      <Caption value={props.t('Attribute investment impact on DPS and EHP', '属性投入对 DPS 与 EHP 的实际影响', '屬性投入對 DPS 與 EHP 的實際影響', '속성 투자가 DPS와 EHP에 미치는 영향')} color="#a99b80" />
      <Text style={{ color: '#ead8b0', fontSize: 21, fontWeight: '700' }}>{props.t('Gain analysis', '收益分析', '收益分析', '수익 분석')}</Text>
    </View>
    <View style={{ ...row, padding: 10, borderWidth: 1, borderColor: '#474135', borderRadius: 3, backgroundColor: '#141512' }}>
      <Action label={props.t('Run attribute probes', '计算属性收益', '計算屬性收益', '속성 수익 계산')}
        onPress={() => void calculate()} disabled={props.locked || calculating()} />
      <Field label={props.t('Filter attributes', '筛选属性', '篩選屬性', '속성 필터')} value={query()} onChange={query.set} />
    </View>
    <If when={calculating()}>
      <Caption value={props.t('Calculating attribute gains…', '正在计算属性收益…', '正在計算屬性收益…', '속성 수익 계산 중…') + ' ' + progress().completed + '/' + (progress().total || '…')} />
    </If>
    <If when={same(error())}><Caption value={error()?.message ?? ''} color="#e2a18c" /></If>
    <If when={current()}>
      <View style={{ gap: 5, paddingHorizontal: 2 }}>
        <Caption value={current()?.calcMode + ' · ' + (current()?.scope.entries.length ?? 0) + ' ' + props.t('DPS skills', '个 DPS 技能', '個 DPS 技能', '개의 DPS 스킬')} color="#d6bf8c" />
        <Caption value={props.t('Probe scope excludes ailments, cooldowns and trigger frequency.', '探针不测试异常状态、冷却和触发频率。', '探針不測試異常狀態、冷卻和觸發頻率。', '상태 이상, 재사용 대기시간 및 발동 빈도는 테스트하지 않습니다.')} />
      </View>
      <View style={{ flex: 1, minHeight: 0, flexDirection: compact() ? 'column' : 'row', gap: 10 }}>
        <GainTable title={props.t('Attack', '攻击', '攻擊', '공격')} metricKey={current()!.damageMetric}
          baseline={getPowerStatValue(current()?.baseline, current()!.damageMetric)}
          rows={matchingRows(current()!.series.filter((entry) => entry.probe.primaryDimension === 'attack'), needle(), props.t)} t={props.t} />
        <GainTable title={props.t('Defense', '防御', '防禦', '방어')} metricKey="TotalEHP"
          baseline={getPowerStatValue(current()?.defenseBaseline, 'TotalEHP')}
          rows={matchingRows(current()!.series.filter((entry) => entry.probe.primaryDimension === 'defense'), needle(), props.t)} t={props.t} />
      </View>
      <ReportImageActions t={props.t} disabled={props.locked} report={() => investmentImage(current()!, props.buildName, props.t)} />
    </If>
  </View>
}
