import { cleanup, computed, host, Scroll, signal, Text, View } from 'nsh'
import { analysisSkillDamage, findAnalysisSkill, getAnalysisFormSelections, getAnalysisSkillScope, type AnalysisFormSelection } from '@/engine/attributeAnalysis'
import { getImportedCalculationMode } from '@/engine/calculationConfig'
import { buildDamageStructureReportData } from '@/engine/damageStructure'
import type { Language } from '@/i18n/translationLoader'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { parseSkillsObject } from '@/engine/skills'
import type { CalcResult, SkillCalculationDetails, SkillCalculationSelection, SkillDpsEntry } from '@/types/calc'
import { Action, Caption, row } from './controls'
import { DamageFlowGraph } from './DamageFlowGraph'
import type { Translate } from './editors'
import { ReportImageActions } from './ReportImageActions'
import { damageImage } from './reportImages'

function number(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? '—' : Number(value.toFixed(2)).toString()
}

type DamageSkill = SkillDpsEntry & { groupId: string }
interface Inspection {
  session: ActiveBuildSession
  revision: number
  baseline: CalcResult
  entry: DamageSkill
  skillResult: CalcResult | null
  formIndex: number
  result: CalcResult | null
  error?: string
}

function formLabel(details: SkillCalculationDetails, selection: AnalysisFormSelection) {
  const minion = details.minionSkills?.find(option => option.index === (selection.minionSkillIndex ?? details.minionSkillIndex))
  const part = details.skillParts?.find(option => option.index === (selection.skillPartIndex ?? details.skillPartIndex))
  const statSet = details.statSets?.find(option => option.index === (selection.statSetIndex ?? details.statSetIndex))
  const minionStatSets = minion?.statSets?.length ? minion.statSets : details.minionStatSets
  const minionStatSet = minionStatSets?.find(option =>
    option.index === (selection.minionStatSetIndex ?? details.minionStatSetIndex))
  const labels = details.actor === 'minion' ? [minion?.label, minionStatSet?.label] : [part?.label, statSet?.label]
  return [...new Set(labels.filter(Boolean))].join(' · ')
}

export function DamageReport(props: {
  result: CalcResult | null; session: ActiveBuildSession; revision: number; buildName: string; locked: boolean; language: Language; t: Translate
}) {
  const { t } = props
  const inspection = signal<Inspection | null>(null)
  let request = 0
  cleanup(() => { request += 1 })
  const current = computed(() => {
    const entry = inspection()
    return entry?.session === props.session && entry.revision === props.revision && entry.baseline === props.result ? entry : null
  })
  const skillKey = (entry: DamageSkill) => `${entry.groupId}:${entry.skillId || entry.name}`
  const selectedKey = computed(() => {
    const selected = current()?.entry
    return selected ? skillKey(selected) : ''
  })
  const inspectedSkill = computed(() => current()?.skillResult)
  const choices = computed(() => {
    if (!props.result) return []
    const hasFullDps = parseSkillsObject(props.session.object).groups.some(group => group.enabled && group.includeInFullDps)
    const entries = getAnalysisSkillScope(props.result, hasFullDps).entries
      .filter((entry): entry is DamageSkill => !!entry.groupId && /^[1-9][0-9]*$/.test(entry.groupId))
      .sort((left, right) => right.dps - left.dps)
    const unique = new Map<string, DamageSkill>()
    for (const entry of entries) {
      const key = skillKey(entry)
      if (!unique.has(key)) unique.set(key, entry)
    }
    return [...unique.values()]
  })
  const forms = computed(() => {
    // Keep the form buttons mounted while only the form selection/result changes.
    const skill = inspectedSkill()
    if (!skill?.SkillDetails) return []
    const details = skill.SkillDetails
    return getAnalysisFormSelections(skill).map((selection, index) => ({
      selection,
      label: formLabel(details, selection) || `${t('Form', '形态', '形態', '형태')} ${index + 1}`,
    }))
  })
  const result = () => {
    const selected = current()
    return selected ? selected.result : props.result
  }
  const report = computed(() => {
    const calculation = result()
    const inspected = current()
    const damage = calculation && inspected ? analysisSkillDamage(calculation, inspected.entry) : undefined
    return buildDamageStructureReportData(calculation, undefined, {
      calculationScope: 'selectedSkill', totalDps: damage?.dps, finalDamageDps: damage?.finalDamageDps,
    })
  })
  const openedGraph = signal<ReturnType<typeof report>>(null)
  const graphOpen = () => !!report() && openedGraph() === report()
  const source = () => {
    switch (report()?.baseRole) {
      case 'weapon': return t('Attack: weapon base', '攻击：武器基底', '攻擊：武器基底', '공격: 무기 기반')
      case 'skillLevel': return t('Spell: skill level base', '法术：技能等级基底', '法術：技能等級基底', '주문: 스킬 레벨 기반')
      case 'mixed': return t('Weapon and skill base', '武器和技能基底', '武器和技能基底', '무기 및 스킬 기반')
      default: return t('Starting base', '起始基底', '起始基底', '시작 기반')
    }
  }
  const matches = (id: number, target: Inspection) => id === request && target.session === props.session
    && target.revision === props.revision && target.baseline === props.result
  const calculate = (xml: string, entry: DamageSkill, selection: SkillCalculationSelection = {}) =>
    host.call<CalcResult>('build.calculate', { xml, skillGroupId: entry.groupId, calcMode: getImportedCalculationMode(xml), ...selection }, { timeout: 0 })

  async function inspectSkill(entry: DamageSkill) {
    const baseline = props.result
    if (!baseline || props.locked) return
    const previous = current()
    if (previous && (previous.skillResult || !previous.error) && skillKey(previous.entry) === skillKey(entry)) return
    const { session, revision } = props
    const id = ++request
    const target: Inspection = { session, revision, baseline, entry, skillResult: null, formIndex: 0, result: null }
    inspection.set(target)
    try {
      const { xml } = session.object.snapshot()
      const group = await calculate(xml, entry)
      if (!matches(id, target)) return
      const skill = findAnalysisSkill(group.SkillDetails?.activeSkills ?? [], entry)
      const unavailable = t('PoB2 did not return the selected skill.', 'PoB2 未返回所选技能。', 'PoB2 未傳回所選技能。', 'PoB2가 선택한 스킬을 반환하지 않았습니다.')
      if (!skill) throw new Error(unavailable)
      const calculated = group.SkillDetails?.activeSkillIndex === skill.index ? group
        : await calculate(xml, entry, { activeSkillIndex: skill.index })
      if (!matches(id, target)) return
      const details = calculated.SkillDetails
      const active = details?.activeSkills.find(option => option.index === details.activeSkillIndex)
      if (!active || active.index !== skill.index || !findAnalysisSkill([active], entry)) throw new Error(unavailable)
      inspection.set({ ...target, skillResult: calculated, result: calculated })
    } catch (error) {
      if (matches(id, target)) inspection.set({ ...target, error: error instanceof Error ? error.message : String(error) })
    }
  }

  async function inspectForm(formIndex: number, selection: AnalysisFormSelection) {
    const previous = current()
    const skill = previous?.skillResult
    const activeSkillIndex = skill?.SkillDetails?.activeSkillIndex
    if (!previous || !skill || !activeSkillIndex || props.locked || (previous.formIndex === formIndex && !previous.error)) return
    const id = ++request
    const target: Inspection = { ...previous, formIndex, result: formIndex === 0 ? skill : null, error: undefined }
    inspection.set(target)
    if (formIndex === 0) return
    try {
      const { xml } = target.session.object.snapshot()
      const calculated = await calculate(xml, target.entry, { activeSkillIndex, ...selection })
      if (!matches(id, target)) return
      const details = calculated.SkillDetails
      const active = details?.activeSkills.find(option => option.index === activeSkillIndex)
      if (!details || details.activeSkillIndex !== activeSkillIndex || !active || !findAnalysisSkill([active], target.entry)
        || Object.entries(selection).some(([field, value]) => details[field as keyof AnalysisFormSelection] !== value)) {
        throw new Error(t('PoB2 did not return the selected form.', 'PoB2 未返回所选形态。', 'PoB2 未傳回所選形態。', 'PoB2가 선택한 형태를 반환하지 않았습니다.'))
      }
      inspection.set({ ...target, result: calculated })
    } catch (error) {
      if (matches(id, target)) inspection.set({ ...target, error: error instanceof Error ? error.message : String(error) })
    }
  }
  const metrics = [
    { label: () => 'DPS', value: () => report()?.totalDps },
    { label: () => props.t('Average hit', '平均击中', '平均擊中', '평균 명중'), value: () => report()?.averageHit },
    { label: () => props.t('Effective rate / s', '有效频率 / 秒', '有效頻率 / 秒', '유효 빈도 / 초'), value: () => report()?.effectiveRate },
  ]
  return <If when={props.result} else={<Caption value={t('Calculate the current build to view its damage structure.', '计算当前构筑以查看伤害结构。', '計算目前構築以查看傷害結構。', '현재 빌드를 계산하면 피해 구조를 볼 수 있습니다.')} />}>
    <If when={graphOpen()}>
      <DamageFlowGraph data={report()!} skillLevel={result()?.SkillLevel}
        form={forms().length > 1 ? forms()[current()?.formIndex ?? 0]?.label : undefined}
        language={props.language} t={t} onClose={() => openedGraph.set(null)} />
    </If>
    <If when={!graphOpen()}>
      <Scroll style={{ flex: 1 }}>
        <View style={{ gap: 10 }}>
          <If when={choices().length > 0}>
            <Caption value={t('Damage skill', '伤害技能', '傷害技能', '피해 스킬')} />
            <View style={row}>
              {choices().map(entry => <Action label={`${entry.name} (${t('group', '技能组', '技能組', '그룹')} ${entry.groupId})`}
                selected={selectedKey() === skillKey(entry)}
                disabled={props.locked} onPress={() => void inspectSkill(entry)} />)}
            </View>
          </If>
          <If when={forms().length > 1}>
            <Caption value={t('Skill form: ', '技能形态：', '技能形態：', '스킬 형태: ') + (forms()[current()?.formIndex ?? 0]?.label ?? '')} />
            <View style={row}>
              {forms().map((form, index) => <Action label={form.label}
                accessibilityLabel={t('Select form: ', '选择形态：', '選擇形態：', '형태 선택: ') + form.label}
                selected={current()?.formIndex === index} disabled={props.locked}
                onPress={() => void inspectForm(index, form.selection)} />)}
            </View>
          </If>
          <If when={current() && !current()?.result}>
            <Caption value={current()?.error || (current()?.skillResult
              ? t('Calculating selected form…', '正在计算所选形态…', '正在計算所選形態…', '선택한 형태를 계산하는 중…')
              : t('Calculating selected skill…', '正在计算所选技能…', '正在計算所選技能…', '선택한 스킬을 계산하는 중…'))} />
          </If>
          <If when={report()}>
            <Text style={{ color: '#f0f5ff', fontSize: 19 }}>{report()?.skillName}</Text>
            <Caption value={t('Damage source: ', '伤害来源：', '傷害來源：', '피해 출처: ') + source()} />
            {metrics.map((metric) => <Caption value={metric.label() + ': ' + number(metric.value())} />)}
            <Caption value={t('Final damage by type', '各类型最终伤害', '各類型最終傷害', '유형별 최종 피해')} />
            {report()?.finalDamageTypes.map((entry) => <View style={{ gap: 4 }}>
              <Caption value={entry.type + ' · ' + number(entry.finalDps) + ' DPS · ' + number(entry.averageHit) + ' / hit'} />
              <View style={{ height: 5, backgroundColor: '#141e2a', borderRadius: 2 }}>
                <View style={{ height: 5, width: Math.min(100, Math.max(0, entry.share)) + '%', backgroundColor: '#61a2da', borderRadius: 2 }} />
              </View>
            </View>)}
            <Caption value={t('Base damage ranges', '基础伤害范围', '基礎傷害範圍', '기본 피해 범위')} />
            {report()?.combinedBaseRanges.map((entry) => <Caption value={entry.type + ': ' + number(entry.min) + '–' + number(entry.max)} />)}
            {report()?.formula.map((formula) => <Caption value={formula} />)}
          </If>
        </View>
      </Scroll>
      {/* Keep the form buttons in place while a new selection has no report yet. */}
      <If when={report()}>
        <ReportImageActions t={t} disabled={props.locked} report={() => damageImage(report()!, result()?.SkillDetails, props.buildName, t)} />
        <View style={row}>
          <Action label={t('Open calculation graph', '打开伤害计算图', '開啟傷害計算圖', '피해 계산 그래프 열기')}
            disabled={props.locked} onPress={() => openedGraph.set(report())} />
        </View>
      </If>
    </If>
  </If>
}
