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
import type { Translate } from '@/i18n/desktop'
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
    case 'equipment': return t('toolbar.equipment')
    case 'tree': return t('common.passiveTree')
    case 'jewel': return t('analysis.jewels')
    case 'skill': return t('stats.skills')
    case 'buff': return t('analysis.buffs')
    case 'config': return t('analysis.config')
  }
}

function localizedDamageType(type: string, language: Language, t: Translate): string {
  switch (type) {
    case 'all': return t('analysis.allDamage')
    case 'elemental': return t('common.elementalDamage')
    case 'nonChaos': return t('analysis.nonChaosDamage')
    case 'random': return t('analysis.random')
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
  const noDetails = t('analysis.noDetailIsAvailableForThisLayerInTheCurrent')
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
      detail: entry.value > 0 && positive > 0 ? t('analysis.sourceShare') + ': ' + percent(entry.value / positive * 100) : undefined,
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
        { title: t('analysis.baseDamage'), rows: ranges(data.baseRanges),
          empty: t('analysis.noBaseRangeExposed') },
        { title: t('analysis.addedDamageFromCurrentBuild'), rows: ranges(data.addedRanges),
          empty: t('analysis.noSeparateAddedDamageExposed') },
      ]
    case 'flow': {
      const empty = t('analysis.noConversionOrGainIsExposedForThisSkill')
      return [
        { title: t('analysis.gainAsExtra'), rows: flows(data.gains), empty },
        { title: t('analysis.conversion'), rows: flows(data.conversions), empty },
      ]
    }
    case 'increased':
      return [
        { title: t('analysis.combinedFactor'), rows: [
          { label: t('analysis.increasedReducedGroup'), value: factor(data.increased.factor), detail: percent(data.increased.total) },
        ] },
        { title: t('analysis.increasedSourceShare'), rows: sources(data.increased.sources), empty: noDetails },
        { title: t('analysis.modifierSources'), rows: modifiers(data.increased.details), empty: noDetails },
      ]
    case 'more':
      return [
        { title: t('analysis.productOfActiveMultipliers'), rows: [
          { label: t('analysis.moreLessGroup'), value: factor(data.more.factor) },
        ] },
        { title: t('analysis.moreSourceShare'), rows: sources(data.more.sources), empty: noDetails },
        { title: t('analysis.multiplierChain'), rows: data.more.nodes.length ? data.more.nodes.map((entry, index) => ({
          label: `${index + 1}. ${sourceLabel(entry.type, t)}`, value: factor(entry.factor), detail: signed(entry.value), color: sourceColors[entry.type],
        })) : data.more.factor == null ? [] : [{ label: t('analysis.combinedResult'), value: factor(data.more.factor) }], empty: noDetails },
        { title: t('analysis.modifierSources'), rows: modifiers(data.more.details), empty: noDetails },
      ]
    case 'crit': {
      const chance = data.critChance == null || !Number.isFinite(data.critChance) ? null : Math.max(0, Math.min(100, data.critChance))
      const multiplier = data.critMultiplier == null || !Number.isFinite(data.critMultiplier) ? null : data.critMultiplier
      const expected = chance == null || multiplier == null ? null : 1 + chance / 100 * (multiplier - 1)
      const formula = chance == null || multiplier == null
        ? t('analysis.normalHitRate100PlusCriticalHitRateCritical')
        : `${percent(100 - chance)} × 1.00 + ${percent(chance)} × ${number(multiplier)} = ${factor(expected)}`
      const chanceSources = contributionSources(data.critModifiers.filter(entry => entry.stat === 'CritChance'))
      const multiplierSources = contributionSources(data.critModifiers.filter(entry => entry.stat === 'CritMultiplier'))
      return [
        { title: t('analysis.criticalAndSpecialHits'), rows: [
          { label: t('analysis.normalHit'), value: chance == null ? '—' : percent(100 - chance) },
          { label: t('analysis.criticalHit'), value: percent(chance) },
          { label: t('analysis.criticalDamage'), value: factor(multiplier) },
          { label: t('analysis.averageCritMultiplierFormula'), value: factor(expected), detail: formula },
        ] },
        { title: t('analysis.criticalChanceSourceShare'), rows: sources(chanceSources), empty: noDetails },
        { title: t('analysis.criticalDamageSourceShare'), rows: sources(multiplierSources), empty: noDetails },
        { title: t('analysis.modifierSources'), rows: data.critModifiers.map(entry => {
          const type = sourceType(entry.source, entry.sourceType)
          const stat = entry.stat === 'CritChance' ? t('analysis.criticalChance') : t('analysis.criticalDamage')
          const bucket = entry.bucket === 'base' ? t('analysis.base') : entry.bucket === 'increased'
            ? t('analysis.increasedFactor') : t('analysis.moreFactor')
          return { label: stat, value: entry.bucket === 'more' ? factor(1 + entry.value / 100) : signed(entry.value),
            detail: sourceDetail(entry.source, type, language, t) + ' · ' + bucket, color: sourceColors[type] }
        }), empty: noDetails },
      ]
    }
    case 'defence':
      return [
        { title: t('analysis.effectiveTypeMultipliers'), rows: data.effectiveMultipliers.map(entry => ({
          label: typeName(entry.type), value: factor(entry.value), color: damageColor(entry.type), bar: Math.min(100, Math.max(0, entry.value * 100)),
        })), empty: t('analysis.noSeparateEnemyMultiplierIsAvailableFinalDps') },
        { title: t('analysis.defenceBreakdown'), rows: data.effectiveBreakdown.map(line => ({ label: translateGameText(line, language), value: '' })), empty: noDetails },
      ]
    case 'rate':
      return [
        { title: t('analysis.hitAndOutputRate'), rows: [
          { label: t('analysis.hitChance'), value: percent(data.hitChance) },
          { label: t('analysis.attackCastRate'), value: rate(data.speed) },
          { label: t('analysis.effectiveRateS'), value: rate(data.effectiveRate) },
          { label: t('common.finalDps'), value: number(data.totalDps) },
        ] },
        { title: t('analysis.speedModifierSources'), rows: data.speedModifiers.map(entry => {
          const type = sourceType(entry.source, entry.sourceType)
          return { label: sourceLabel(type, t), value: entry.bucket === 'more' ? factor(1 + entry.value / 100) : signed(entry.value),
            detail: sourceDetail(entry.source, type, language, t), color: sourceColors[type] }
        }), empty: noDetails },
        { title: t('analysis.calculationFormulaDetail'), rows: data.formula.map(line => ({ label: translateGameText(line, language), value: '' })), empty: noDetails },
      ]
    case 'finalDps': {
      const verification = data.dpsVerification
      const title = verification.status === 'match' ? t('analysis.dpsCheckMatches')
        : verification.status === 'difference' ? t('analysis.dpsCheckDiffers')
          : t('analysis.dpsCheckUnavailable')
      return [
        { title: t('common.finalDps'), rows: [
          { label: data.skillName, value: number(data.totalDps) },
        ] },
        { title: t('analysis.damageTypes'), rows: data.finalDamageTypes.map(entry => ({
          label: typeName(entry.type), value: number(entry.finalDps) + ' DPS', detail: percent(entry.share),
          color: damageColor(entry.type), bar: entry.share,
        })), empty: t('analysis.noDamageTypeBreakdownIsAvailable') },
        { title, rows: [
          { label: t('analysis.recalculated'), value: number(verification.recalculated) },
          { label: t('analysis.reported'), value: number(verification.reported) },
          { label: t('analysis.difference'), value: verification.difference == null ? '—' : (verification.difference >= 0 ? '+' : '') + number(verification.difference) },
        ] },
      ]
    }
  }
}

function LayerDetailDialog(props: { detail: LayerSelection | null; language: Language; t: Translate; close: () => void; dismiss: () => void }) {
  const sections = computed(() => props.detail ? detailSections(props.detail.data, props.detail.id, props.language, props.t) : [])
  const window = currentWindow()
  let closeButton: ViewRef | undefined
  return <Dialog open={!!props.detail} role="dialog" accessibilityLabel={props.detail?.title ?? props.t('analysis.damageAreaDetails')}
    animation="none" closeOnEscape closeOnBackdropPress onOpenChange={({ open }) => { if (!open) props.close() }}
    onOpen={() => { if (window.state()?.focused) closeButton?.focus() }} onClose={() => { if (window.state()?.focused) props.dismiss() }}
    backdropStyle={{ backgroundColor: '#000000bb' }} style={{ padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: 760, height: '86%', maxHeight: 620, minHeight: 0,
      borderWidth: 1, borderColor: '#6f5d3a', backgroundColor: '#101010' }}>
      <View style={{ ...row, justifyContent: 'space-between', padding: 13, borderBottomWidth: 1, borderColor: '#49402f', backgroundColor: '#201d16' }}>
        <View style={{ flexGrow: 1, minWidth: 0, gap: 4 }}>
          <Text style={{ color: '#aa9c80', fontSize: 12 }}>{props.t('analysis.damageAreaDetails')}</Text>
          <Text style={{ color: '#ead8b0', fontSize: 19, fontWeight: '700' }}>{props.detail?.title ?? ''}</Text>
        </View>
        <Action label={props.t('analysis.closeDetails')}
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
      label: formLabel(details, selection) || `${t('analysis.form')} ${index + 1}`,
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
      case 'weapon': return t('analysis.attackWeaponBase')
      case 'skillLevel': return t('analysis.spellSkillLevelBase')
      case 'mixed': return t('analysis.weaponAndSkillBase')
      default: return t('analysis.startingBase')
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
      const unavailable = t('analysis.pob2DidNotReturnTheSelectedSkill')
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
        throw new Error(t('analysis.pob2DidNotReturnTheSelectedForm'))
      }
      inspection.set({ ...target, result: calculated })
    } catch (error) {
      if (matches(id, target)) inspection.set({ ...target, error: error instanceof Error ? error.message : String(error) })
    }
  }
  const metrics = [
    { label: () => 'DPS', value: () => report()?.totalDps },
    { label: () => props.t('analysis.averageHit'), value: () => report()?.averageHit },
    { label: () => props.t('analysis.effectiveRateS'), value: () => report()?.effectiveRate },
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
      { id: 'base' as const, title: t('analysis.damageBase'), value: number(data.baseTotalAverage) },
      { id: 'flow' as const, title: t('analysis.conversionAndGain'),
        value: t('analysis.gainPrefix') + data.gains.length + ' · ' + t('analysis.conversionPrefix') + data.conversions.length },
      { id: 'increased' as const, title: t('analysis.increasedReduced'), value: factor(data.increased.factor) },
      { id: 'more' as const, title: t('analysis.moreLess'), value: factor(data.more.factor) },
      { id: 'crit' as const, title: t('analysis.critical'),
        value: (data.critChance == null ? '—' : number(data.critChance) + '%') + ' · ' + factor(data.critMultiplier) },
      { id: 'defence' as const, title: t('analysis.enemyDefence'), value: factor(lowestDefence) },
      { id: 'rate' as const, title: t('analysis.outputRate'), value: number(data.effectiveRate) + ' / s' },
    ]
  })
  const width = signal(0)
  const compact = () => width() > 0 && width() < 680
  const panel = { backgroundColor: '#141512', borderWidth: 1, borderColor: '#474135', borderRadius: 3, padding: 12, gap: 9 } as const
  return <If when={props.result} else={<Caption value={t('analysis.calculateTheCurrentBuildToViewItsDamageStructure')} />}>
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
              <Caption value={t('analysis.oneActorOneSkillFormOneCalculation')} color="#a99b80" />
              <Text style={{ color: '#ead8b0', fontSize: 21, fontWeight: '700' }}>{t('common.damageStructure')}</Text>
            </View>
            <If when={choices().length > 0 || forms().length > 1}>
              <View style={panel}>
                <If when={choices().length > 0}>
                  <Caption value={t('analysis.damageSkill')} color="#d6bf8c" />
                  <View style={row}>
                    {choices().map(entry => <Action label={`${entry.name} (${t('analysis.group')} ${entry.runtimeGroupIndex ?? entry.groupId})`}
                      selected={selectedKey() === skillKey(entry)}
                      disabled={props.locked} onPress={() => void inspectSkill(entry)} />)}
                  </View>
                </If>
                <If when={forms().length > 1}>
                  <Caption value={t('analysis.skillFormLabel') + (forms()[current()?.formIndex ?? 0]?.label ?? '')} color="#d6bf8c" />
                  <View style={row}>
                    {forms().map((form, index) => <Action label={form.label}
                      accessibilityLabel={t('analysis.selectFormLabel') + form.label}
                      selected={current()?.formIndex === index} disabled={props.locked}
                      onPress={() => void inspectForm(index, form.selection)} />)}
                  </View>
                </If>
              </View>
            </If>
            <If when={current() && !current()?.result}>
              <View style={panel}><Caption value={current()?.error || (current()?.skillResult
                ? t('analysis.calculatingSelectedFormProgress')
                : t('analysis.calculatingSelectedSkillProgress'))} /></View>
            </If>
            <If when={report()}>
              <View style={{ ...panel, borderColor: '#665437', backgroundColor: '#1b1914' }}>
                <View style={{ ...row, justifyContent: 'space-between' }}>
                  <View style={{ gap: 4, flexGrow: 1 }}>
                    <Text style={{ color: '#f0dfba', fontSize: 19, fontWeight: '700' }}>{report()?.skillName}</Text>
                    <Caption value={t('common.damageSourceLabel') + source()} />
                  </View>
                  <Command primary label={t('analysis.openCalculationGraph')}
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
                <Text style={{ color: '#e2cfaa', fontSize: 16, fontWeight: '700' }}>{t('analysis.howDamageIsFormed')}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
                  {layers().map(layer => <Button ref={button => { layerButtons.set(layer.id, button) }}
                    accessibilityLabel={t('analysis.viewLayerDetails', { title: layer.title })}
                    onPress={() => openDetail(layer.id, layer.title, layerButtons.get(layer.id))}
                    hoverStyle={{ borderColor: '#a78a54', backgroundColor: '#292929' }} focusVisibleStyle={focusRing}
                    style={{ flexGrow: 1, flexBasis: compact() ? '46%' : '23%', minWidth: 0, alignItems: 'flex-start',
                      padding: 9, gap: 5, borderWidth: 1, borderColor: '#403a2d', backgroundColor: '#101010' }}>
                    <Text style={{ color: '#bbae94', fontSize: 12 }}>{layer.title}</Text>
                    <Text style={{ color: '#e1c68c', fontSize: 15, fontWeight: '700' }}>{layer.value}</Text>
                    <Text style={{ color: '#9e8c69', fontSize: 11 }}>{t('analysis.viewDetails')} →</Text>
                  </Button>)}
                </View>
              </View>
              <View style={{ flexDirection: compact() ? 'column' : 'row', gap: 10 }}>
                <View style={{ ...panel, flexGrow: 1, flexBasis: compact() ? undefined : '58%', minWidth: 0 }}>
                  <View style={{ ...row, justifyContent: 'space-between' }}>
                    <Text style={{ color: '#e2cfaa', fontSize: 16, fontWeight: '700' }}>{t('analysis.finalDamageByType')}</Text>
                    <Action label={t('analysis.viewFinalDpsDetails')}
                      buttonRef={button => { finalButton = button }} onPress={() => openDetail('finalDps', t('common.finalDps'), finalButton)} />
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
                  <Text style={{ color: '#e2cfaa', fontSize: 16, fontWeight: '700' }}>{t('analysis.baseDamageRanges')}</Text>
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
            <If when={report()}>
              <ReportImageActions t={t} disabled={props.locked} report={() => damageImage(report()!, result()?.SkillDetails, props.buildName, t)} />
            </If>
          </View>
        </Scroll>
        <LayerDetailDialog detail={activeDetail()} language={props.language} t={t} close={() => detail.set(null)} dismiss={() => detailOpener?.focus()} />
      </View>
    </If>
  </If>
}
