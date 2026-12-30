import { computed, Text, View } from 'nsh'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { selectedPriceAffixes, type PriceAffixReview, type PriceAffixSelection } from './priceAffixes'
import { Command } from './WorkbenchShell'
import { marketModifier } from './marketTranslation'

type Choice = PriceAffixReview['filters'][number]

export function PriceAffixEditor(props: {
  review: PriceAffixReview; t: Translate; locked: boolean; submitDisabled?: boolean;
  onChange: (filters: Choice[]) => void; onSubmit: (selections: PriceAffixSelection[]) => void;
}) {
  const { t } = props
  const selections = computed(() => selectedPriceAffixes(props.review.filters))
  const minLabel = () => t('common.minimum')
  const maxLabel = () => t('common.maximum')
  function observedLabel({ observed, unit }: Choice) {
    if (observed === null) return t('price.fixedOption')
    if (unit === 'coldSurges') return t('price.currentColdSurges', { observed })
    if (unit === 'attackPhysicalMinimum') return t('price.currentMinimumAddedPhysicalDamage', { observed })
    if (unit === 'physicalThornsMinimum') return t('price.currentMinimumPhysicalThornsDamage', { observed })
    if (unit === 'attackChaosMinimum') return t('price.currentMinimumAddedChaosDamage', { observed })
    if (unit === 'attackFireMinimum') return t('price.currentMinimumAddedFireDamage', { observed })
    if (unit === 'attackColdMinimum') return t('price.currentMinimumAddedColdDamage', { observed })
    if (unit === 'attackLightningMinimum') return t('price.currentMinimumAddedLightningDamage', { observed })
    if (unit === 'localLightningMinimum') return t('price.currentMinimumAddedLightningDamageWeapon', { observed })
    if (unit === 'localColdMinimum') return t('price.currentMinimumAddedColdDamageWeapon', { observed })
    if (unit === 'localFireMinimum') return t('price.currentMinimumAddedFireDamageWeapon', { observed })
    if (unit === 'localPhysicalMinimum') return t('price.currentMinimumAddedPhysicalDamageWeapon', { observed })
    if (unit === 'localAttackSpeed') return t('price.currentLocalAttackSpeedIncreasePercent', { observed })
    if (unit === 'globalAttackSpeed') return t('price.currentGlobalAttackSpeedIncreasePercent', { observed })
    if (unit === 'localAccuracy') return t('price.currentLocalAccuracy', { observed })
    if (unit === 'globalAccuracy') return t('price.currentGlobalAccuracy', { observed })
    if (unit === 'localEvasion') return t('price.currentLocalEvasionRatingIncreasePercent', { observed })
    if (unit === 'globalEvasion') return t('price.currentGlobalEvasionRatingIncreasePercent', { observed })
    if (unit === 'localFlatEvasion') return t('price.currentLocalFlatEvasionRating', { observed })
    if (unit === 'globalFlatEvasion') return t('price.currentGlobalFlatEvasionRating', { observed })
    if (unit === 'localArmour') return t('price.currentLocalArmourIncreasePercent', { observed })
    if (unit === 'globalArmour') return t('price.currentGlobalArmourIncreasePercent', { observed })
    if (unit === 'localFlatArmour') return t('price.currentLocalFlatArmour', { observed })
    if (unit === 'globalFlatArmour') return t('price.currentGlobalFlatArmour', { observed })
    if (unit === 'localEnergyShield') return t('price.currentLocalEnergyShieldIncreasePercent', { observed })
    if (unit === 'globalEnergyShield') return t('price.currentGlobalEnergyShieldIncreasePercent', { observed })
    if (unit === 'localFlatEnergyShield') return t('price.currentLocalFlatEnergyShield', { observed })
    if (unit === 'globalFlatEnergyShield') return t('price.currentGlobalFlatEnergyShield', { observed })
    if (unit === 'localBlockChance') return t('price.currentLocalBlockChanceIncreasePercent', { observed })
    if (unit === 'globalBlockChance') return t('price.currentGlobalBlockChanceIncreasePercent', { observed })
    if (unit === 'addedBlockChance') return t('price.currentAddedBlockChancePercent', { observed })
    if (unit === 'maximumBlockChance') return t('price.currentAddedMaximumBlockChancePercent', { observed })
    if (unit === 'localPoisonChance') return t('price.currentLocalChanceToPoisonOnHitPercent', { observed })
    if (unit === 'globalPoisonChance') return t('price.currentGlobalChanceToPoisonOnHitPercent', { observed })
    if (unit === 'flaskDuration') return t('price.currentFlaskDurationIncreasePercent', { observed })
    if (unit === 'charmDuration') return t('price.currentCharmDurationIncreasePercent', { observed })
    if (unit === 'beltCharmSlots') return t('price.currentAddedBeltCharmSlots', { observed })
    if (unit === 'globalCharmSlots') return t('price.currentAddedGlobalCharmSlots', { observed })
    if (unit === 'experienceGain') return t('price.currentExperienceGainIncreasePercent', { observed })
    if (unit === 'manaOnKill') return t('price.currentManaRecoveredOnKillPercent', { observed })
    return unit === 'seconds'
      ? t('price.currentDurationS', { observed })
      : t('price.currentRoll', { observed })
  }
  function update(id: string, patch: Partial<Pick<Choice, 'selected' | 'min' | 'max'>>) {
    props.onChange(props.review.filters.map(filter => filter.id === id ? { ...filter, ...patch } : filter))
  }
  return <View style={{ gap: 8, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#171914' }}>
    <View style={{ ...row, justifyContent: 'space-between' }}>
      <Text style={{ color: '#e3cca0', fontSize: 14 }}>{t('price.reviewAffixes')}</Text>
      <Caption color="#a99d85" value={t('price.omittedAffixes') + ': ' + props.review.omitted} />
    </View>
    <If when={props.review.filters.length > 0}
      else={<Caption value={t('price.noUnambiguousAffixesWereFound')} />}>
      <Command icon="Search" primary label={t('price.searchWithReviewedAffixes')}
        disabled={props.locked || props.submitDisabled || !selections()?.length} onPress={() => {
          const chosen = selections()
          if (chosen?.length) props.onSubmit(chosen)
        }} />
      <If when={selections() === null}>
        <Caption value={t('price.useValidNumbersWithMinimumNoGreaterThanMaximum')} />
      </If>
      <View style={{ gap: 5 }}>
        <Each of={props.review.filters} key={(filter: Choice) => filter.id}>
          {(filter: () => Choice) => <View style={{ ...row, padding: 7, borderWidth: 1,
            borderColor: filter().selected ? '#786642' : '#3d3b30', backgroundColor: '#10120f' }}>
            <Action label={filter().selected ? t('price.included') : t('price.excluded')}
              accessibilityLabel={`${filter().selected ? t('price.exclude') : t('price.include')} ${marketModifier(t, filter().text)}`}
              selected={filter().selected} disabled={props.locked} onPress={() => update(filter().id, { selected: !filter().selected })} />
            <View style={{ flex: 2, minWidth: 130 }}><Caption value={`${marketModifier(t, filter().text)} · ${observedLabel(filter())}`} /></View>
            <If when={filter().observed !== null}>
              <View style={{ ...row, flex: 1, minWidth: 190 }}>
                <Field label={`${minLabel()} · ${marketModifier(t, filter().text)}`} placeholder={minLabel()} value={filter().min}
                  disabled={props.locked || !filter().selected} onChange={min => update(filter().id, { min })} />
                <Field label={`${maxLabel()} · ${marketModifier(t, filter().text)}`} placeholder={maxLabel()} value={filter().max}
                  disabled={props.locked || !filter().selected} onChange={max => update(filter().id, { max })} />
              </View>
            </If>
          </View>}
        </Each>
      </View>
    </If>
  </View>
}
