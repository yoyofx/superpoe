import { cleanup, computed, effect, host, Scroll, signal, Text, View } from 'nsh'
import { Button } from 'nsh/base'
import { aggregateEquipmentSemantics, type EquipmentSemanticView } from '@/engine/equipmentSemantics'
import { normalizeEquipmentSemantics } from '@/engine/normalizeEquipmentSemantics'
import { activeAffixSlots } from '@/engine/paperDollLayout'
import type { EquipmentAffixSummary as AffixEntry } from '@/engine/equipmentAffixes'
import type { EquipmentItemSemantics } from '@/types/equipmentSemantics'
import type { EquipmentData } from '@/types/equipment'
import type { CalcResult } from '@/types/calc'
import { Command, focusRing } from './WorkbenchShell'
import type { Translate } from '@/i18n/desktop'

export interface EquipmentCalculation {
  result: CalcResult | null
  calculating: boolean
  calculate: () => void
}

type SummaryRow = [string, string]

const format = (value: number | undefined | null, suffix = '') =>
  typeof value !== 'number' || !Number.isFinite(value) ? '—' : Math.round(value) + suffix
const formatDps = (value: number | undefined | null) =>
  typeof value !== 'number' || !Number.isFinite(value) ? '—' : String(Math.round(value * 100) / 100)

function Section(props: { title: string; children?: JSX.Element }) {
  return <View style={{ gap: 4, paddingBottom: 10 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 7, borderBottomWidth: 1, borderColor: '#403b31' }}>
      <View style={{ width: 3, height: 14, backgroundColor: '#b58d47' }} />
      <Text style={{ color: '#d0b879', fontSize: 13 }}>{props.title}</Text>
      <View style={{ flex: 1, height: 1, backgroundColor: '#282922' }} />
    </View>
    {props.children}
  </View>
}

function Rows(props: { rows: SummaryRow[] }) {
  return <View>
    {props.rows.map(([label, value], index) => <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8,
      minHeight: 30, paddingHorizontal: 7, paddingVertical: 5, borderBottomWidth: 1, borderColor: '#302f28',
      backgroundColor: index % 2 === 0 ? '#ffffff05' : '#00000000' }}>
      <Text style={{ flex: 1, minWidth: 0, color: '#aaa397', fontSize: 12 }}>{label}</Text>
      <Text style={{ flexShrink: 0, color: '#c6a765', fontSize: 12, textAlign: 'right' }}>{value}</Text>
    </View>)}
  </View>
}

function CalculateControl(props: EquipmentCalculation & { t: Translate; locked: boolean }) {
  const { t } = props
  return <Command label={props.calculating ? t('equipment.calculatingCharacterProgress')
    : t('equipment.calculateCharacterStats')}
    disabled={props.locked || props.calculating} onPress={props.calculate} />
}

export function CharacterSummary(props: EquipmentCalculation & { t: Translate; locked: boolean }) {
  const { t } = props
  const attributes = computed((): SummaryRow[] => {
    const result = props.result
    if (!result) return []
    const move = result.EffectiveMovementSpeedMod ?? result.MovementSpeedMod
    return [
      [t('equipment.strDexInt'), [result.Str, result.Dex, result.Int].map(value => format(value)).join(' / ')],
      [t('equipment.movementSpeed'), format(move == null ? undefined : move * 100, '%')],
    ]
  })
  const defence = computed((): SummaryRow[] => {
    const result = props.result
    if (!result) return []
    return [
      [t('stats.life'), format(result.Life)],
      [t('stats.es'), format(result.EnergyShield)],
      [t('equipment.runicWardTitle'), format(result.Ward)],
      [t('common.spirit'), format(result.Spirit)],
      [t('stats.mana'), format(result.Mana)],
      [t('stats.armour'), format(result.Armour)],
      [t('equipment.physicalDamageReduction'), format(result.PhysicalDamageReduction ?? result.ArmourPhysicalDamageReduction, '%')],
      [t('equipment.evasion'), format(result.Evasion)],
      [t('equipment.evadeChance'), format(result.EvadeChance, '%')],
      [t('equipment.deflectChance'), format(result.DeflectChance, '%')],
      [t('equipment.deflectEffect'), format(result.DeflectEffect, '%')],
      [t('equipment.blockChance'), format(result.EffectiveBlockChance ?? result.BlockChance, '%')],
      [t('equipment.fireColdLightningChaos'),
        [result.FireResist, result.ColdResist, result.LightningResist, result.ChaosResist].map(value => format(value, '%')).join(' / ')],
    ]
  })
  const charges = computed((): SummaryRow[] => {
    const result = props.result
    if (!result) return []
    return [
      [t('equipment.maxPowerCharges'), format(result.PowerChargesMax)],
      [t('equipment.maxFrenzyCharges'), format(result.FrenzyChargesMax)],
      [t('equipment.maxEnduranceCharges'), format(result.EnduranceChargesMax)],
    ]
  })
  return <View style={{ gap: 10, padding: 10 }}>
    <If when={!props.result}>
      <Text style={{ color: '#8f897c', fontSize: 12 }}>{t('equipment.noCharacterCalculationForThisBuild')}</Text>
    </If>
    <CalculateControl t={t} result={props.result} calculating={props.calculating} calculate={props.calculate} locked={props.locked} />
    <If when={props.result}>
      <Section title={t('stats.attributes')}><Rows rows={attributes()} /></Section>
      <Section title={t('stats.defence')}><Rows rows={defence()} /></Section>
      <Section title={t('equipment.charges')}><Rows rows={charges()} /></Section>
    </If>
  </View>
}

export function StatsPage(props: EquipmentCalculation & { t: Translate; locked: boolean }) {
  const { t } = props
  const width = signal(800)
  const attributes = computed((): SummaryRow[] => {
    const result = props.result
    if (!result) return []
    return [
      [t('stats.str'), format(result.Str)],
      [t('stats.dex'), format(result.Dex)],
      [t('stats.int'), format(result.Int)],
    ]
  })
  const resources = computed((): SummaryRow[] => {
    const result = props.result
    if (!result) return []
    return [
      [t('stats.life'), format(result.Life)],
      [t('stats.mana'), format(result.Mana)],
      [t('stats.es'), format(result.EnergyShield)],
      [t('equipment.runicWardTitle'), format(result.Ward)],
    ]
  })
  const damage = computed((): SummaryRow[] => {
    const result = props.result
    if (!result) return []
    return [
      [t('equipment.mainSkillDps'), formatDps(result.TotalDPS)],
      [t('equipment.fullDps'), formatDps(result.FullDPS)],
      [t('equipment.allEnabledSkillsDps'), formatDps(result.AllDPS)],
    ]
  })
  return <Scroll style={{ flex: 1, minHeight: 0 }} onLayout={({ bounds }) => width.set(bounds.size.width)}
    contentStyle={{ padding: 18, gap: 14 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
      <Text style={{ flex: 1, color: '#e5d5b2', fontSize: 18 }}>{t('sidebar.stats')}</Text>
      <CalculateControl t={t} result={props.result} calculating={props.calculating} calculate={props.calculate} locked={props.locked} />
    </View>
    <If when={!props.result}>
      <Text style={{ color: '#a49e90', fontSize: 13 }}>{t('equipment.noResultForTheCurrentBuildRevision')}</Text>
    </If>
    <If when={props.result}>
      <View style={{ flexDirection: width() >= 620 ? 'row' : 'column', gap: 14 }}>
        <View style={{ flex: 1, minWidth: 0, padding: 12, borderWidth: 1, borderColor: '#403b31', backgroundColor: '#101210' }}>
          <Section title={t('stats.attributes')}><Rows rows={attributes()} /></Section>
          <Section title={t('common.resources')}><Rows rows={resources()} /></Section>
        </View>
        <View style={{ flex: 1, minWidth: 0, padding: 12, borderWidth: 1, borderColor: '#403b31', backgroundColor: '#101210' }}>
          <Section title={t('equipment.damage')}><Rows rows={damage()} /></Section>
        </View>
      </View>
    </If>
  </Scroll>
}

function groupName(key: string, t: Translate) {
  const labels: Record<string, string> = {
    flatDamage: t('equipment.addedDamage'),
    increased: t('equipment.increasedDamage'),
    gain: t('equipment.damageGained'),
    moreLess: t('equipment.moreLessDamage'),
    skillLevels: t('equipment.skillLevels'),
    grantedSkills: t('equipment.grantedSkills'),
    speed: t('stats.speed'),
    critical: t('equipment.criticalStrikes'),
    accuracyPenetration: t('equipment.accuracyPenetration'),
    ailments: t('equipment.ailments'),
    offenceOther: t('equipment.otherOffence'),
    attributes: t('stats.attributes'),
    resources: t('common.resources'),
    resistances: t('equipment.resistances'),
    defences: t('equipment.defences'),
    addedDamage: t('equipment.addedDamage'),
    offence: t('equipment.offence'),
    utility: t('equipment.utility'),
    special: t('equipment.special'),
  }
  return labels[key] || key
}

export function EquipmentAffixSummary(props: { t: Translate; equipment: EquipmentData | null; view: EquipmentSemanticView }) {
  const { t } = props
  const parsed = signal<Record<string, EquipmentItemSemantics> | null>(null)
  const missing = signal(0)
  const failed = signal(false)
  const retry = signal(0)
  const expanded = signal('')
  const slots = computed(() => {
    const data = props.equipment
    const set = data?.itemSets.find(entry => entry.id === data.activeItemSetId) ?? data?.itemSets[0]
    return set ? activeAffixSlots(set, set.useSecondWeaponSet ? 2 : 1) : []
  })
  effect(() => {
    retry()
    const data = props.equipment
    const ids = [...new Set<string>(slots().map(slot => slot.itemId))]
    let active = true
    cleanup(() => { active = false })
    parsed.set(null)
    failed.set(false)
    missing.set(0)
    expanded.set('')
    async function inspect() {
      const items: Record<string, EquipmentItemSemantics> = Object.create(null)
      for (let offset = 0; offset < ids.length && active; offset += 32) {
        const batch = ids.slice(offset, offset + 32).filter(id => data?.itemsById[id]?.raw)
        if (!batch.length) continue
        const results = await host.call<unknown[]>('build.inspectEquipment', {
          items: batch.map(id => ({ raw: data!.itemsById[id].raw })),
        }, { timeout: 0 })
        if (!active) return
        batch.forEach((id, index) => {
          const item = normalizeEquipmentSemantics(results[index])
          if (item) items[id] = item
        })
      }
      if (active) {
        missing.set(ids.length - Object.keys(items).length)
        parsed.set(items)
      }
    }
    void inspect().catch(() => { if (active) failed.set(true) })
  })
  const totals = computed(() => {
    const semantics = parsed()
    return semantics ? aggregateEquipmentSemantics(slots(), props.equipment?.itemsById ?? {}, semantics, props.view) : []
  })
  const groups = computed(() => {
    const result = new Map<string, AffixEntry[]>()
    for (const entry of totals()) {
      const key = props.view === 'offence' ? entry.semanticGroup || entry.category : entry.category
      const group = result.get(key)
      if (group) group.push(entry)
      else result.set(key, [entry])
    }
    return [...result].map(([key, entries]) => ({ key, entries }))
  })
  return <View style={{ gap: 8, padding: 10 }}>
    <If when={failed()}>
      <Text style={{ color: '#d69b86', fontSize: 12 }}>{t('equipment.couldNotInspectEquipmentAffixes')}</Text>
      <Command label={t('equipment.retryAffixInspection')} onPress={() => retry.set(retry() + 1)} />
    </If>
    <If when={!failed() && !parsed()}><Text style={{ color: '#a49e90', fontSize: 12 }}>{t('equipment.readingAffixesProgress')}</Text></If>
    <If when={missing()}><Text style={{ color: '#d8b781', fontSize: 12 }}>{t('equipment.unparsedItemsLabel') + missing()}</Text></If>
    <If when={parsed()}>
      <Text style={{ color: '#968d79', fontSize: 12 }}>{t('equipment.affixTotalsSelectARowForSourcesLabel') + totals().length}</Text>
      <If when={!totals().length}><Text style={{ color: '#8f897c', fontSize: 12 }}>{t('equipment.noMatchingEquippedAffixes')}</Text></If>
      {groups().map(group => <Section title={groupName(group.key, t)}>
        {group.entries.map(entry => <View>
          <Button accessibilityLabel={entry.text + ' · ' + entry.sources.length} selected={expanded() === entry.key}
            onPress={() => expanded.set(expanded() === entry.key ? '' : entry.key)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32, paddingHorizontal: 7, paddingVertical: 6,
              borderBottomWidth: 1, borderColor: '#302f28' }}
            hoverStyle={{ backgroundColor: '#302819' }} selectedStyle={{ backgroundColor: '#29251a' }} focusVisibleStyle={focusRing}>
            <Text style={{ flex: 1, minWidth: 0, fontSize: 12, color: '#c9c1b0' }}>{entry.text}</Text>
            <Text style={{ color: '#bda469', fontSize: 11 }}>{String(entry.sources.length)}</Text>
            <Text style={{ color: '#998969', fontSize: 12 }}>{expanded() === entry.key ? '−' : '+'}</Text>
          </Button>
          <If when={expanded() === entry.key}>
            <View style={{ gap: 6, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: '#151610' }}>
              {entry.sources.map(source => <Text style={{ color: '#9f9788', fontSize: 11 }}>{source.slotName + ' · ' + source.itemName + ': ' + source.line}</Text>)}
            </View>
          </If>
        </View>)}
      </Section>)}
    </If>
  </View>
}
