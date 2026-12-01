import { computed, Scroll, Text, View } from 'nsh'
import { buildDamageStructureReportData } from '@/engine/damageStructure'
import type { CalcResult } from '@/types/calc'
import { Caption } from './controls'
import type { Translate } from './editors'
import { ReportImageActions } from './ReportImageActions'
import { damageImage } from './reportImages'

function number(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? '—' : Number(value.toFixed(2)).toString()
}

export function DamageReport(props: { result: CalcResult | null; buildName: string; locked: boolean; t: Translate }) {
  const report = computed(() => buildDamageStructureReportData(props.result, undefined, { calculationScope: 'selectedSkill' }))
  const metrics = [
    { label: () => 'DPS', value: () => report()?.totalDps },
    { label: () => props.t('Average hit', '平均击中', '平均擊中', '평균 명중'), value: () => report()?.averageHit },
    { label: () => props.t('Effective rate / s', '有效频率 / 秒', '有效頻率 / 秒', '유효 빈도 / 초'), value: () => report()?.effectiveRate },
  ]
  return <If when={report()} else={<Caption value={props.t('Calculate the current build to view its damage structure.', '计算当前构筑以查看伤害结构。', '計算目前構築以查看傷害結構。', '현재 빌드를 계산하면 피해 구조를 볼 수 있습니다.')} />}>
    <ReportImageActions t={props.t} disabled={props.locked} report={() => damageImage(report()!, props.result?.SkillDetails, props.buildName, props.t)} />
    <Scroll style={{ flex: 1 }}>
      <View style={{ gap: 10 }}>
        <Text style={{ color: '#f0f5ff', fontSize: 19 }}>{report()?.skillName}</Text>
        {metrics.map((metric) => <Caption value={metric.label() + ': ' + number(metric.value())} />)}
        <Caption value={props.t('Final damage by type', '各类型最终伤害', '各類型最終傷害', '유형별 최종 피해')} />
        {report()?.finalDamageTypes.map((entry) => <View style={{ gap: 4 }}>
          <Caption value={entry.type + ' · ' + number(entry.finalDps) + ' DPS · ' + number(entry.averageHit) + ' / hit'} />
          <View style={{ height: 5, backgroundColor: '#141e2a', borderRadius: 2 }}>
            <View style={{ height: 5, width: Math.min(100, Math.max(0, entry.share)) + '%', backgroundColor: '#61a2da', borderRadius: 2 }} />
          </View>
        </View>)}
        <Caption value={props.t('Base damage ranges', '基础伤害范围', '基礎傷害範圍', '기본 피해 범위')} />
        {report()?.combinedBaseRanges.map((entry) => <Caption value={entry.type + ': ' + number(entry.min) + '–' + number(entry.max)} />)}
        {report()?.formula.map((formula) => <Caption value={formula} />)}
      </View>
    </Scroll>
  </If>
}
