import { cleanup, computed, effect, host, Scroll, signal, Text, View, type ViewRef } from 'nsh'
import { Button } from 'nsh/base'
import { currentWindow } from 'nsh/desktop'
import { analysisSkillDamage, findAnalysisSkill, getAnalysisFormSelections, getAnalysisSkillScope, type AnalysisFormSelection } from '@/engine/attributeAnalysis'
import { getImportedCalculationMode } from '@/engine/calculationConfig'
import { buildDamageStructureReportData, contributionSources, sourceType, type DamageFlow, type DamageRange,
  type DamageStructureReportData, type ModifierSourceValue, type SourceType, type SourceValue } from '@/engine/damageStructure'
import { damageTypeLabel } from '@/engine/damageFlowGraph'
import { translateGameText, type Language } from '@/i18n/translationLoader'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { parseSkillsObject } from '@/engine/skills'
import type { CalcResult, SkillCalculationDetails, SkillCalculationSelection, SkillDpsEntry } from '@/types/calc'
import { Action, Caption, row } from './controls'
import { Command, focusRing } from './WorkbenchShell'
import { InterfaceDialog as Dialog } from './interfaceScale'
import { DamageFlowGraph } from './DamageFlowGraph'
import type { Translate } from './editors'
import { ReportImageActions } from './ReportImageActions'
import { damageImage } from './reportImages'

function number(value: number | null | undefined): string {
  return value == null || !Number.isFinite(value) ? '—' : Number(value.toFixed(2)).toString()
}

function damageColor(type: string): string {
  switch (type) {
    case 'physical': return '#c3c1b9'
    case 'lightning': return '#69b9f2'
    case 'cold': return '#d6effb'
    case 'fire': return '#ef8064'
    case 'chaos': return '#c78bdf'
    default: return '#b49459'
  }
}

type LayerId = 'base' | 'flow' | 'increased' | 'more' | 'crit' | 'defence' | 'rate' | 'finalDps'
type LayerSelection = { id: LayerId; title: string; data: DamageStructureReportData }
type DetailRow = { label: string; value: string; detail?: string; color?: string; bar?: number }
type DetailSection = { title: string; rows: DetailRow[]; empty?: string }

const sourceColors: Record<SourceType, string> = {
  equipment: '#c99545', tree: '#6fa987', jewel: '#aa83c5', skill: '#6f9fc0', buff: '#d36f63', config: '#879198',
}

function sourceLabel(type: SourceType, t: Translate): string {
  switch (type) {
    case 'equipment': return t('Equipment', '装备', '裝備', '장비')
    case 'tree': return t('Passive tree', '天赋', '天賦', '패시브 트리')
    case 'jewel': return t('Jewels', '珠宝', '珠寶', '주얼')
    case 'skill': return t('Skills', '技能', '技能', '스킬')
    case 'buff': return t('Buffs', 'Buff / 增益', 'Buff / 增益', '버프')
    case 'config': return t('Config', '配置', '配置', '설정')
  }
}

function localizedDamageType(type: string, language: Language, t: Translate): string {
  switch (type) {
    case 'all': return t('All damage', '全部伤害', '全部傷害', '전체 피해')
    case 'elemental': return t('Elemental damage', '元素伤害', '元素傷害', '원소 피해')
    case 'nonChaos': return t('Non-chaos damage', '非混沌伤害', '非混沌傷害', '비카오스 피해')
    case 'random': return t('Random', '随机', '隨機', '무작위')
    default: return damageTypeLabel(type, language)
  }
}

function sourceDetail(source: string, type: SourceType, language: Language, t: Translate): string {
  const name = source.replace(/^Item:[^:]+:/, '').replace(/^Skill:/, '').replace(/^Tree:/, 'Tree · ')
  return sourceLabel(type, t) + (name ? ' · ' + translateGameText(name, language) : '')
}

function detailSections(data: DamageStructureReportData, layer: LayerId, language: Language, t: Translate): DetailSection[] {
  const factor = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : '×' + number(value)
  const percent = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : number(value) + '%'
  const signed = (value: number) => (value > 0 ? '+' : '') + number(value) + '%'
  const rate = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : number(value) + ' / s'
  const typeName = (value: string) => localizedDamageType(value, language, t)
  const noDetails = t('No detail is available for this layer in the current calculation.', '当前计算没有这一层的明细。', '目前計算沒有這一層的明細。', '현재 계산에는 이 레이어의 상세 정보가 없습니다.')
  const ranges = (entries: DamageRange[]): DetailRow[] => entries.map(entry => ({
    label: typeName(entry.type), value: number(entry.min) + '–' + number(entry.max), color: damageColor(entry.type),
    detail: sourceDetail(entry.source, sourceType(entry.source, entry.sourceType), language, t),
  }))
  const flows = (entries: DamageFlow[]): DetailRow[] => entries.map(entry => ({
    label: typeName(entry.from) + ' → ' + typeName(entry.to), value: percent(entry.value), color: damageColor(entry.to),
    detail: sourceDetail(entry.source, sourceType(entry.source, entry.sourceType), language, t),
  }))
  const sources = (entries: SourceValue[]): DetailRow[] => {
    const max = Math.max(1, ...entries.map(entry => Math.abs(entry.value)))
    const positive = entries.filter(entry => entry.value > 0).reduce((sum, entry) => sum + entry.value, 0)
    return entries.map(entry => ({
      label: sourceLabel(entry.type, t), value: signed(entry.value), color: sourceColors[entry.type],
      detail: entry.value > 0 && positive > 0 ? t('Source share', '来源占比', '來源占比', '출처 비율') + ': ' + percent(entry.value / positive * 100) : undefined,
      bar: Math.abs(entry.value) / max * 100,
    }))
  }
  const modifiers = (entries: ModifierSourceValue[]): DetailRow[] => entries.map(entry => ({
    label: entry.damageType !== 'all' && /damage/i.test(entry.stat) ? typeName(entry.damageType) : translateGameText(entry.stat, language),
    value: entry.bucket === 'more' ? factor(1 + entry.value / 100) : signed(entry.value), color: sourceColors[entry.type],
    detail: sourceDetail(entry.source, entry.type, language, t),
  }))
  switch (layer) {
    case 'base':
      return [
        { title: t('Base damage', '基础伤害', '基礎傷害', '기본 피해'), rows: ranges(data.baseRanges),
          empty: t('No base range exposed', '没有可读取的基底区间', '沒有可讀取的基底區間', '기본 범위가 노출되지 않음') },
        { title: t('Added damage from current build', '当前构筑附加点伤', '目前構築附加點傷', '현재 구성의 추가 피해'), rows: ranges(data.addedRanges),
          empty: t('No separate added damage exposed', '没有单独暴露的附加点伤', '沒有單獨暴露的附加點傷', '별도 추가 피해가 노출되지 않음') },
      ]
    case 'flow': {
      const empty = t('No conversion or Gain is exposed for this skill.', '当前技能没有可展示的转换或 Gain。', '目前技能沒有可展示的轉換或 Gain。', '이 스킬에 표시할 변환 또는 Gain이 없습니다.')
      return [
        { title: t('Gain as extra', '额外获得', '額外獲得', '추가 획득'), rows: flows(data.gains), empty },
        { title: t('Conversion', '转换', '轉換', '변환'), rows: flows(data.conversions), empty },
      ]
    }
    case 'increased':
      return [
        { title: t('Combined factor', '合计倍率', '合計倍率', '합산 배율'), rows: [
          { label: t('Increased / Reduced', '同类提高', '同類提高', '증가 / 감소'), value: factor(data.increased.factor), detail: percent(data.increased.total) },
        ] },
        { title: t('Increased source share', '同类提高来源占比', '同類提高來源占比', '증가 출처 비율'), rows: sources(data.increased.sources), empty: noDetails },
        { title: t('Modifier sources', '修正来源', '修正來源', '보정 출처'), rows: modifiers(data.increased.details), empty: noDetails },
      ]
    case 'more':
      return [
        { title: t('Product of active multipliers', '当前独立倍率乘积', '目前獨立倍率乘積', '활성 배율 곱'), rows: [
          { label: t('More / Less', '独立增幅', '獨立增幅', 'More / Less'), value: factor(data.more.factor) },
        ] },
        { title: t('More source share', '独立增幅来源占比', '獨立增幅來源占比', 'more 출처 비율'), rows: sources(data.more.sources), empty: noDetails },
        { title: t('Multiplier chain', '倍率链', '倍率鏈', '배율 연결'), rows: data.more.nodes.length ? data.more.nodes.map((entry, index) => ({
          label: `${index + 1}. ${sourceLabel(entry.type, t)}`, value: factor(entry.factor), detail: signed(entry.value), color: sourceColors[entry.type],
        })) : data.more.factor == null ? [] : [{ label: t('Combined result', '合并结果', '合併結果', '합산 결과'), value: factor(data.more.factor) }], empty: noDetails },
        { title: t('Modifier sources', '修正来源', '修正來源', '보정 출처'), rows: modifiers(data.more.details), empty: noDetails },
      ]
    case 'crit': {
      const chance = data.critChance == null || !Number.isFinite(data.critChance) ? null : Math.max(0, Math.min(100, data.critChance))
      const multiplier = data.critMultiplier == null || !Number.isFinite(data.critMultiplier) ? null : data.critMultiplier
      const expected = chance == null || multiplier == null ? null : 1 + chance / 100 * (multiplier - 1)
      const formula = chance == null || multiplier == null
        ? t('Normal hit rate × 1.00 + critical hit rate × critical damage multiplier', '普通命中率 × 1.00 + 暴击率 × 暴击伤害倍率', '普通命中率 × 1.00 + 暴擊率 × 暴擊傷害倍率', '일반 적중률 × 1.00 + 치명타 확률 × 치명타 피해 배율')
        : `${percent(100 - chance)} × 1.00 + ${percent(chance)} × ${number(multiplier)} = ${factor(expected)}`
      const chanceSources = contributionSources(data.critModifiers.filter(entry => entry.stat === 'CritChance'))
      const multiplierSources = contributionSources(data.critModifiers.filter(entry => entry.stat === 'CritMultiplier'))
      return [
        { title: t('Critical and special hits', '暴击与特殊命中', '暴擊與特殊命中', '치명타 및 특수 적중'), rows: [
          { label: t('Normal hit', '普通命中', '普通命中', '일반 적중'), value: chance == null ? '—' : percent(100 - chance) },
          { label: t('Critical hit', '暴击命中', '暴擊命中', '치명타 적중'), value: percent(chance) },
          { label: t('Critical damage', '暴击伤害', '暴擊傷害', '치명타 피해'), value: factor(multiplier) },
          { label: t('Average crit multiplier formula', '暴击平均倍率公式', '暴擊平均倍率公式', '치명타 평균 배율 공식'), value: factor(expected), detail: formula },
        ] },
        { title: t('Critical chance source share', '暴击率来源占比', '暴擊率來源占比', '치명타 확률 출처 비율'), rows: sources(chanceSources), empty: noDetails },
        { title: t('Critical damage source share', '暴击伤害来源占比', '暴擊傷害來源占比', '치명타 피해 출처 비율'), rows: sources(multiplierSources), empty: noDetails },
        { title: t('Modifier sources', '修正来源', '修正來源', '보정 출처'), rows: data.critModifiers.map(entry => {
          const type = sourceType(entry.source, entry.sourceType)
          const stat = entry.stat === 'CritChance' ? t('Critical chance', '暴击率', '暴擊率', '치명타 확률') : t('Critical damage', '暴击伤害', '暴擊傷害', '치명타 피해')
          const bucket = entry.bucket === 'base' ? t('base', '基础', '基礎', '기본') : entry.bucket === 'increased'
            ? t('increased', '提高', '提高', '증가') : t('more', '独立倍率', '獨立倍率', 'more')
          return { label: stat, value: entry.bucket === 'more' ? factor(1 + entry.value / 100) : signed(entry.value),
            detail: sourceDetail(entry.source, type, language, t) + ' · ' + bucket, color: sourceColors[type] }
        }), empty: noDetails },
      ]
    }
    case 'defence':
      return [
        { title: t('Effective type multipliers', '类型有效倍率', '類型有效倍率', '유형별 유효 배율'), rows: data.effectiveMultipliers.map(entry => ({
          label: typeName(entry.type), value: factor(entry.value), color: damageColor(entry.type), bar: Math.min(100, Math.max(0, entry.value * 100)),
        })), empty: t('No separate enemy multiplier is available; final DPS still includes the current enemy settings.', '当前没有单独的敌人倍率明细；最终 DPS 仍已包含当前敌人配置。', '目前沒有單獨的敵人倍率明細；最終 DPS 仍已包含目前敵人設定。', '별도 적 배율 상세 정보는 없지만 최종 DPS에는 현재 적 설정이 포함됩니다.') },
        { title: t('Defence breakdown', '防御明细', '防禦明細', '방어 상세'), rows: data.effectiveBreakdown.map(line => ({ label: translateGameText(line, language), value: '' })), empty: noDetails },
      ]
    case 'rate':
      return [
        { title: t('Hit and output rate', '命中与输出频率', '命中與輸出頻率', '적중 및 출력 빈도'), rows: [
          { label: t('Hit chance', '命中率', '命中率', '적중률'), value: percent(data.hitChance) },
          { label: t('Attack / cast rate', '攻击 / 施法频率', '攻擊 / 施法頻率', '공격 / 시전 빈도'), value: rate(data.speed) },
          { label: t('Effective rate / s', '有效频率 / 秒', '有效頻率 / 秒', '유효 빈도 / 초'), value: rate(data.effectiveRate) },
          { label: t('Final DPS', '最终 DPS', '最終 DPS', '최종 DPS'), value: number(data.totalDps) },
        ] },
        { title: t('Speed modifier sources', '速度修正来源', '速度修正來源', '속도 보정 출처'), rows: data.speedModifiers.map(entry => {
          const type = sourceType(entry.source, entry.sourceType)
          return { label: sourceLabel(type, t), value: entry.bucket === 'more' ? factor(1 + entry.value / 100) : signed(entry.value),
            detail: sourceDetail(entry.source, type, language, t), color: sourceColors[type] }
        }), empty: noDetails },
        { title: t('Calculation formula detail', '计算公式明细', '計算公式明細', '계산 공식 상세'), rows: data.formula.map(line => ({ label: translateGameText(line, language), value: '' })), empty: noDetails },
      ]
    case 'finalDps': {
      const verification = data.dpsVerification
      const title = verification.status === 'match' ? t('DPS check matches', 'DPS 校验一致', 'DPS 校驗一致', 'DPS 검증 일치')
        : verification.status === 'difference' ? t('DPS check differs', 'DPS 校验有差异', 'DPS 校驗有差異', 'DPS 검증 차이')
          : t('DPS check unavailable', 'DPS 校验不可用', 'DPS 校驗不可用', 'DPS 검증 불가')
      return [
        { title: t('Final DPS', '最终 DPS', '最終 DPS', '최종 DPS'), rows: [
          { label: data.skillName, value: number(data.totalDps) },
        ] },
        { title: t('Damage types', '伤害类型', '傷害類型', '피해 유형'), rows: data.finalDamageTypes.map(entry => ({
          label: typeName(entry.type), value: number(entry.finalDps) + ' DPS', detail: percent(entry.share),
          color: damageColor(entry.type), bar: entry.share,
        })), empty: t('No damage type breakdown is available.', '暂无伤害类型明细。', '暫無傷害類型明細。', '피해 유형 내역이 없습니다.') },
        { title, rows: [
          { label: t('Recalculated', '重新合计', '重新合計', '재계산'), value: number(verification.recalculated) },
          { label: t('Reported', '当前 DPS', '目前 DPS', '현재 DPS'), value: number(verification.reported) },
          { label: t('Difference', '差值', '差值', '차이'), value: verification.difference == null ? '—' : (verification.difference >= 0 ? '+' : '') + number(verification.difference) },
        ] },
      ]
    }
  }
}

function LayerDetailDialog(props: { detail: LayerSelection | null; language: Language; t: Translate; close: () => void; dismiss: () => void }) {
  const sections = computed(() => props.detail ? detailSections(props.detail.data, props.detail.id, props.language, props.t) : [])
  const window = currentWindow()
  let closeButton: ViewRef | undefined
  return <Dialog open={!!props.detail} role="dialog" accessibilityLabel={props.detail?.title ?? props.t('Damage area details', '伤害区域明细', '傷害區域明細', '피해 영역 상세')}
    animation="none" closeOnEscape closeOnBackdropPress onOpenChange={({ open }) => { if (!open) props.close() }}
    onOpen={() => { if (window.state()?.focused) closeButton?.focus() }} onClose={() => { if (window.state()?.focused) props.dismiss() }}
    backdropStyle={{ backgroundColor: '#000000bb' }} style={{ padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: 760, height: '86%', maxHeight: 620, minHeight: 0,
      borderWidth: 1, borderColor: '#6f5d3a', backgroundColor: '#101010' }}>
      <View style={{ ...row, justifyContent: 'space-between', padding: 13, borderBottomWidth: 1, borderColor: '#49402f', backgroundColor: '#201d16' }}>
        <View style={{ flexGrow: 1, minWidth: 0, gap: 4 }}>
          <Text style={{ color: '#aa9c80', fontSize: 12 }}>{props.t('Damage area details', '伤害区域明细', '傷害區域明細', '피해 영역 상세')}</Text>
          <Text style={{ color: '#ead8b0', fontSize: 19, fontWeight: '700' }}>{props.detail?.title ?? ''}</Text>
        </View>
        <Action label={props.t('Close details', '关闭明细', '關閉明細', '상세 닫기')}
          buttonRef={button => { closeButton = button }} onPress={props.close} />
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View style={{ padding: 12, gap: 10 }}>
          {sections().map(section => <View style={{ padding: 10, gap: 7, borderWidth: 1, borderColor: '#403a2e', backgroundColor: '#191a15' }}>
            <Text style={{ color: '#dec896', fontSize: 15, fontWeight: '700' }}>{section.title}</Text>
            <If when={section.rows.length > 0} else={<Caption value={section.empty ?? '—'} />}>
              {section.rows.map(entry => <View style={{ gap: 4, paddingVertical: 5, borderBottomWidth: 1, borderColor: '#353126' }}>
                <View style={{ ...row, justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <Text style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, color: entry.color ?? '#d8cdb7', fontSize: 13 }}>{entry.label}</Text>
                  <Text style={{ color: '#e8cf98', fontSize: 13, fontWeight: '700' }}>{entry.value}</Text>
                </View>
                <If when={entry.detail}><Text style={{ color: '#aaa08b', fontSize: 12 }}>{entry.detail}</Text></If>
                <If when={entry.bar != null}><View style={{ height: 5, backgroundColor: '#2d2a21', borderRadius: 2 }}>
                  <View style={{ height: 5, width: Math.max(0, Math.min(100, entry.bar ?? 0)) + '%', backgroundColor: entry.color ?? '#b49459', borderRadius: 2 }} />
                </View></If>
              </View>)}
            </If>
          </View>)}
        </View>
      </Scroll>
    </View>
  </Dialog>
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
  groupId?: string;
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
      .filter((entry): entry is DamageSkill => !!entry.groupId)
      .filter(entry => !props.groupId || entry.groupId === props.groupId)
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

  // The analysis workspace follows the highest scoped DPS contribution. The
  // skill editor already calculated the group the user explicitly selected.
  effect(() => {
    if (props.groupId || props.locked || current()) return
    const first = choices()[0]
    if (first) void inspectSkill(first)
  })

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
  const detail = signal<LayerSelection | null>(null)
  const activeDetail = computed(() => detail()?.data === report() ? detail() : null)
  const layerButtons = new Map<LayerId, ViewRef>()
  let finalButton: ViewRef | undefined
  let detailOpener: ViewRef | undefined
  function openDetail(id: LayerId, title: string, opener?: ViewRef) {
    const data = report()
    if (!data) return
    detailOpener = opener
    detail.set({ id, title, data })
  }
  const layers = computed(() => {
    const data = report()
    if (!data) return []
    const factor = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : '×' + number(value)
    const lowestDefence = data.effectiveMultipliers.length ? Math.min(...data.effectiveMultipliers.map(entry => entry.value)) : null
    return [
      { id: 'base' as const, title: t('Damage base', '伤害基底', '傷害基底', '피해 기반'), value: number(data.baseTotalAverage) },
      { id: 'flow' as const, title: t('Conversion and Gain', '转换与 Gain', '轉換與 Gain', '변환 및 Gain'),
        value: t('Gain ', '额外 ', '額外 ', '추가 ') + data.gains.length + ' · ' + t('Conversion ', '转换 ', '轉換 ', '변환 ') + data.conversions.length },
      { id: 'increased' as const, title: t('Increased / Reduced', '提高 / 降低', '提高 / 降低', '증가 / 감소'), value: factor(data.increased.factor) },
      { id: 'more' as const, title: t('More / Less', '额外增减', '額外增減', '증폭 / 감폭'), value: factor(data.more.factor) },
      { id: 'crit' as const, title: t('Critical hit', '暴击', '暴擊', '치명타'),
        value: (data.critChance == null ? '—' : number(data.critChance) + '%') + ' · ' + factor(data.critMultiplier) },
      { id: 'defence' as const, title: t('Enemy defence', '敌人防御', '敵人防禦', '적 방어'), value: factor(lowestDefence) },
      { id: 'rate' as const, title: t('Output rate', '输出频率', '輸出頻率', '출력 빈도'), value: number(data.effectiveRate) + ' / s' },
    ]
  })
  const width = signal(0)
  const compact = () => width() > 0 && width() < 680
  const panel = { backgroundColor: '#141512', borderWidth: 1, borderColor: '#474135', borderRadius: 3, padding: 12, gap: 9 } as const
  return <If when={props.result} else={<Caption value={t('Calculate the current build to view its damage structure.', '计算当前构筑以查看伤害结构。', '計算目前構築以查看傷害結構。', '현재 빌드를 계산하면 피해 구조를 볼 수 있습니다.')} />}>
    <If when={graphOpen()}>
      <DamageFlowGraph data={report()!} skillLevel={result()?.SkillLevel}
        form={forms().length > 1 ? forms()[current()?.formIndex ?? 0]?.label : undefined}
        language={props.language} t={t} onClose={() => openedGraph.set(null)} />
    </If>
    <If when={!graphOpen()}>
      <View style={{ flex: 1, minHeight: 0, gap: 8 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
        <Scroll style={{ flex: 1, minHeight: 0 }}>
          <View style={{ gap: 10, paddingBottom: 10 }}>
            <View style={{ ...panel, gap: 5, borderColor: '#6f5d3a', backgroundColor: '#1b1914' }}>
              <Caption value={t('One actor, one skill form, one calculation', '单个计算对象、技能与形态的独立计算', '單個計算對象、技能與形態的獨立計算', '하나의 대상, 스킬 형태 및 계산')} color="#a99b80" />
              <Text style={{ color: '#ead8b0', fontSize: 21, fontWeight: '700' }}>{t('Damage structure', '伤害结构', '傷害結構', '피해 구조')}</Text>
            </View>
            <If when={choices().length > 0 || forms().length > 1}>
              <View style={panel}>
                <If when={choices().length > 0}>
                  <Caption value={t('Damage skill', '伤害技能', '傷害技能', '피해 스킬')} color="#d6bf8c" />
                  <View style={row}>
                    {choices().map(entry => <Action label={`${entry.name} (${t('group', '技能组', '技能組', '그룹')} ${entry.runtimeGroupIndex ?? entry.groupId})`}
                      selected={selectedKey() === skillKey(entry)}
                      disabled={props.locked} onPress={() => void inspectSkill(entry)} />)}
                  </View>
                </If>
                <If when={forms().length > 1}>
                  <Caption value={t('Skill form: ', '技能形态：', '技能形態：', '스킬 형태: ') + (forms()[current()?.formIndex ?? 0]?.label ?? '')} color="#d6bf8c" />
                  <View style={row}>
                    {forms().map((form, index) => <Action label={form.label}
                      accessibilityLabel={t('Select form: ', '选择形态：', '選擇形態：', '형태 선택: ') + form.label}
                      selected={current()?.formIndex === index} disabled={props.locked}
                      onPress={() => void inspectForm(index, form.selection)} />)}
                  </View>
                </If>
              </View>
            </If>
            <If when={current() && !current()?.result}>
              <View style={panel}><Caption value={current()?.error || (current()?.skillResult
                ? t('Calculating selected form…', '正在计算所选形态…', '正在計算所選形態…', '선택한 형태를 계산하는 중…')
                : t('Calculating selected skill…', '正在计算所选技能…', '正在計算所選技能…', '선택한 스킬을 계산하는 중…'))} /></View>
            </If>
            <If when={report()}>
              <View style={{ ...panel, borderColor: '#665437', backgroundColor: '#1b1914' }}>
                <View style={{ ...row, justifyContent: 'space-between' }}>
                  <View style={{ gap: 4, flexGrow: 1 }}>
                    <Text style={{ color: '#f0dfba', fontSize: 19, fontWeight: '700' }}>{report()?.skillName}</Text>
                    <Caption value={t('Damage source: ', '伤害来源：', '傷害來源：', '피해 출처: ') + source()} />
                  </View>
                  <Command primary label={t('Open calculation graph', '打开伤害计算图', '開啟傷害計算圖', '피해 계산 그래프 열기')}
                    disabled={props.locked} onPress={() => openedGraph.set(report())} />
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
                  {metrics.map((metric) => <View style={{ flexGrow: 1, flexBasis: compact() ? '46%' : '30%', minWidth: 0,
                    padding: 10, gap: 5, borderWidth: 1, borderColor: '#3f3b30', backgroundColor: '#101010' }}>
                    <Caption value={metric.label()} color="#ab9e86" />
                    <Text style={{ color: '#e3c37f', fontSize: 19, fontWeight: '700' }}>{number(metric.value())}</Text>
                  </View>)}
                </View>
              </View>
              <View style={panel}>
                <Text style={{ color: '#e2cfaa', fontSize: 16, fontWeight: '700' }}>{t('How damage is formed', '伤害如何形成', '傷害如何形成', '피해 형성 과정')}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
                  {layers().map(layer => <Button ref={button => { layerButtons.set(layer.id, button) }}
                    accessibilityLabel={t(`View ${layer.title} details`, `查看${layer.title}明细`, `查看${layer.title}明細`, `${layer.title} 상세 보기`)}
                    onPress={() => openDetail(layer.id, layer.title, layerButtons.get(layer.id))}
                    hoverStyle={{ borderColor: '#a78a54', backgroundColor: '#292929' }} focusVisibleStyle={focusRing}
                    style={{ flexGrow: 1, flexBasis: compact() ? '46%' : '23%', minWidth: 0, alignItems: 'flex-start',
                      padding: 9, gap: 5, borderWidth: 1, borderColor: '#403a2d', backgroundColor: '#101010' }}>
                    <Text style={{ color: '#bbae94', fontSize: 12 }}>{layer.title}</Text>
                    <Text style={{ color: '#e1c68c', fontSize: 15, fontWeight: '700' }}>{layer.value}</Text>
                    <Text style={{ color: '#9e8c69', fontSize: 11 }}>{t('View details', '查看明细', '查看明細', '상세 보기')} →</Text>
                  </Button>)}
                </View>
              </View>
              <View style={{ flexDirection: compact() ? 'column' : 'row', gap: 10 }}>
                <View style={{ ...panel, flexGrow: 1, flexBasis: compact() ? undefined : '58%', minWidth: 0 }}>
                  <View style={{ ...row, justifyContent: 'space-between' }}>
                    <Text style={{ color: '#e2cfaa', fontSize: 16, fontWeight: '700' }}>{t('Final damage by type', '各类型最终伤害', '各類型最終傷害', '유형별 최종 피해')}</Text>
                    <Action label={t('View final DPS details', '查看最终 DPS 明细', '查看最終 DPS 明細', '최종 DPS 상세 보기')}
                      buttonRef={button => { finalButton = button }} onPress={() => openDetail('finalDps', t('Final DPS', '最终 DPS', '最終 DPS', '최종 DPS'), finalButton)} />
                  </View>
                  {report()?.finalDamageTypes.map((entry) => <View style={{ gap: 4, paddingVertical: 4 }}>
                    <View style={{ ...row, justifyContent: 'space-between' }}>
                      <Text style={{ color: damageColor(entry.type), fontSize: 13 }}>{entry.type}</Text>
                      <Text style={{ color: '#e6ca8c', fontSize: 13 }}>{number(entry.finalDps) + ' DPS · ' + number(entry.averageHit) + ' / hit · ' + number(entry.share) + '%'}</Text>
                    </View>
                    <View style={{ height: 6, backgroundColor: '#29271f', borderRadius: 2 }}>
                      <View style={{ height: 6, width: Math.min(100, Math.max(0, entry.share)) + '%', backgroundColor: damageColor(entry.type), borderRadius: 2 }} />
                    </View>
                  </View>)}
                </View>
                <View style={{ ...panel, flexGrow: 1, flexBasis: compact() ? undefined : '35%', minWidth: 0 }}>
                  <Text style={{ color: '#e2cfaa', fontSize: 16, fontWeight: '700' }}>{t('Base damage ranges', '基础伤害范围', '基礎傷害範圍', '기본 피해 범위')}</Text>
                  {report()?.combinedBaseRanges.map((entry) => <View style={{ ...row, justifyContent: 'space-between', paddingVertical: 3,
                    borderBottomWidth: 1, borderColor: '#332f27' }}>
                    <Text style={{ color: '#c8bda7', fontSize: 13 }}>{entry.type}</Text>
                    <Text style={{ color: '#e1c78e', fontSize: 13 }}>{number(entry.min) + '–' + number(entry.max)}</Text>
                  </View>)}
                </View>
              </View>
              <View style={panel}>
                {report()?.formula.map((formula) => <Caption value={formula} />)}
              </View>
            </If>
          </View>
        </Scroll>
        {/* Keep the form buttons in place while a new selection has no report yet. */}
        <If when={report()}>
          <ReportImageActions t={t} disabled={props.locked} report={() => damageImage(report()!, result()?.SkillDetails, props.buildName, t)} />
        </If>
        <LayerDetailDialog detail={activeDetail()} language={props.language} t={t} close={() => detail.set(null)} dismiss={() => detailOpener?.focus()} />
      </View>
    </If>
  </If>
}
