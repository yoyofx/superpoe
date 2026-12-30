import { Canvas, computed, effect, Scroll, signal, Text, View } from 'nsh'
import { damageTypeLabel } from '@/engine/damageFlowGraph'
import { translateCalculationTerm, translateCalculationText } from '@/i18n/calculationTranslations'
import type { Language } from '@/i18n/translationLoader'
import type { CalcResult } from '@/types/calc'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { skillLevelSeries } from './skillMetrics'

const colors: Record<string, string> = {
  physical: '#a8a49a', lightning: '#7779d5', cold: '#5d9cba', fire: '#b65f48', chaos: '#8f5ca4',
  baseMultiplier: '#d3b96e',
}
const resourceColors = ['#d3b96e', '#78a78d', '#b783aa', '#a97958']

function number(value: number | undefined): string {
  return value == null || !Number.isFinite(value) ? '—' : String(Number(value.toFixed(2)))
}

export function SkillLevelScaling(props: { result: CalcResult; language: Language; t: Translate }) {
  const { t } = props
  const level = signal<number | null>(null)
  const width = signal(0)
  const details = () => props.result.SkillDetails
  const levels = () => Array.isArray(details()?.levelReferences) ? details()!.levelReferences! : []
  const series = computed(() => skillLevelSeries(levels(), details()?.statSetIndex ?? 1))
  const currentLevel = () => details()?.levelReferenceCurrent
  const active = () => levels().find(entry => entry.level === level())
    ?? levels().find(entry => entry.level === currentLevel()) ?? levels()[0]
  const activeSet = () => active()?.statSets.find(set => set.index === (details()?.statSetIndex ?? 1)) ?? active()?.statSets[0]
  const color = (key: string, index: number) => colors[key] ?? resourceColors[index % resourceColors.length]
  const label = (key: string) => key === 'baseMultiplier'
    ? t('build.baseDamageMultiplier')
    : ['physical', 'lightning', 'cold', 'fire', 'chaos'].includes(key)
      ? damageTypeLabel(key as 'physical' | 'lightning' | 'cold' | 'fire' | 'chaos', props.language)
      : translateCalculationTerm(key, props.language)
  effect(() => { props.result; level.set(null) })

  return <Scroll style={{ flex: 1, minHeight: 0 }}>
    <View style={{ padding: 14, gap: 12, backgroundColor: '#141511', borderWidth: 1, borderColor: '#454137' }}>
      <Text style={{ color: '#e6d2a9', fontSize: 19 }}>{t('build.skillLevelScaling')}</Text>
      <Caption value={t('build.calculationSkill') + ': ' + (details()?.activeSkills?.find(option => option.index === details()?.activeSkillIndex)?.label || '—')} />
      <Caption value={t('build.base0PercentQualityBaseValuesExcludes')} />
      <If when={!levels().length}><Caption value={t('build.noPerLevelDataIsAvailableForThisSkill')} /></If>
      <If when={levels().length > 0}>
        <Text style={{ color: '#d9c393', fontSize: 13 }}>{t('build.currentLevel') + ': ' + number(currentLevel())}</Text>
        <If when={series().length > 0} else={<Caption value={t('build.thisSkillHasNoPlottablePerLevelValues')} />}>
          <View style={row}>{series().map((entry, index) => <Text style={{ color: color(entry.key, index), fontSize: 12 }}>{'● ' + label(entry.key)}</Text>)}</View>
          <View style={{ height: 190, width: '100%', backgroundColor: '#10120f' }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
            <Canvas style={{ width: '100%', height: '100%' }} draw={context => {
              const data = series(), rows = levels(), chartWidth = Math.max(1, width())
              const left = 38, right = Math.max(left + 1, chartWidth - 12), top = 12, bottom = 163
              const max = Math.max(1, ...data.flatMap(entry => entry.values.filter((value): value is number => value != null)))
              context.font = '11px sans-serif'
              context.fillStyle = '#a99d87'
              context.strokeStyle = '#37352e'
              for (const ratio of [0, 0.5, 1]) {
                const y = bottom - ratio * (bottom - top)
                context.beginPath(); context.moveTo(left, y); context.lineTo(right, y); context.stroke()
                context.fillText(number(max * ratio), 2, y + 4, left - 4)
              }
              data.forEach((entry, seriesIndex) => {
                context.strokeStyle = color(entry.key, seriesIndex)
                context.lineWidth = 2
                context.beginPath()
                let started = false
                entry.values.forEach((value, index) => {
                  if (value == null) { started = false; return }
                  const x = rows.length > 1 ? left + index / (rows.length - 1) * (right - left) : (left + right) / 2
                  const y = bottom - value / max * (bottom - top)
                  if (started) context.lineTo(x, y); else { context.moveTo(x, y); started = true }
                })
                context.stroke()
              })
              context.fillStyle = '#a99d87'
              context.fillText('Lv. ' + rows[0]?.level, left, 182)
              context.fillText('Lv. ' + rows[rows.length - 1]?.level, Math.max(left, right - 40), 182)
            }} />
          </View>
        </If>
        <Caption value={t('build.selectALevelToInspectItsBaseValues')} />
        <View style={row}>{levels().map(entry => <Action label={'Lv. ' + entry.level} selected={active()?.level === entry.level} onPress={() => level.set(entry.level)} />)}</View>
        <If when={active()}>
          <View style={{ borderWidth: 1, borderColor: '#48402f', padding: 10, gap: 5 }}>
            <Text style={{ color: '#e6d2a9', fontSize: 15 }}>{'Lv. ' + active()?.level + (active()?.level === currentLevel() ? ' · ' + t('common.current') : '')}</Text>
            <Caption value={t('price.item.requiredLevel') + ': ' + number(active()?.requiredLevel)} />
            <Caption value={t('build.resourceCost') + ': ' + (active()?.costs.map(cost => number(cost.value) + ' ' + translateCalculationTerm(cost.resource, props.language)).join(' / ') || '—')} />
            {activeSet()?.damageRanges.map(range => <Caption value={damageTypeLabel(range.type, props.language) + ': ' + number(range.min) + '–' + number(range.max)} />)}
            <If when={active()?.spiritReservation != null}><Caption value={t('build.spiritReserved') + ': ' + number(active()?.spiritReservation)} /></If>
            <If when={active()?.cooldown != null}><Caption value={t('build.cooldown') + ': ' + number(active()?.cooldown) + 's'} /></If>
            <If when={(activeSet()?.critChance ?? active()?.critChance) != null}><Caption value={t('build.baseCriticalChance') + ': ' + number(activeSet()?.critChance ?? active()?.critChance) + '%'} /></If>
            <If when={(activeSet()?.baseMultiplier ?? active()?.baseMultiplier) != null}><Caption value={t('build.baseDamageMultiplier') + ': ' + number((activeSet()?.baseMultiplier ?? active()?.baseMultiplier)! * 100) + '%'} /></If>
            {activeSet()?.lines.map(line => <Caption value={translateCalculationText(line, props.language)} />)}
          </View>
        </If>
      </If>
    </View>
  </Scroll>
}
