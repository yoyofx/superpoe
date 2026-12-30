import { Scroll, signal, View } from 'nsh'
import { PRICE_CURRENCY_OPTIONS, priceCurrencyLabel } from '@/priceCheck/priceFormatting'
import type { TradeListedStatus } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { defaultOptions, type OptionsDraft, type Augment, WEIGHT_STATS } from './FindBetterOptions'

export function FindBetterOptionsEditor(props: {
  t: Translate; draft: OptionsDraft; disabled: boolean; onChange: (draft: OptionsDraft) => void
}) {
  const { t } = props
  const expanded = signal(false)
  const weightsOpen = signal(false)
  const currenciesOpen = signal(false)
  const patch = (change: Partial<OptionsDraft>) => props.onChange({ ...props.draft, ...change })
  const currencyLabel = () => {
    if (!props.draft.maxPriceCurrency) return t('findBetter.equivalent')
    return priceCurrencyLabel(props.draft.maxPriceCurrency, t.language())
  }
  const field = (key: 'maxPrice' | 'maxLevel' | 'sockets' | 'fetchPages', label: string) =>
    <View style={{ gap: 3, minWidth: 130, flexGrow: 1 }}><Caption value={label} />
      <Field label={label} value={props.draft[key]} disabled={props.disabled} onChange={value => patch({ [key]: value })} />
    </View>
  const augment = (key: 'runeBehavior' | 'anointBehavior', label: string) => <View style={{ gap: 4 }}>
    <Caption value={label} />
    <View style={row}>{([
      ['copy-current', t('findBetter.copyCurrent')],
      ['keep', t('findBetter.keepCandidate')],
      ['remove', t('common.remove')],
    ] as [Augment, string][]).map(([value, text]) => <Action label={text} selected={props.draft[key] === value}
      disabled={props.disabled} onPress={() => patch({ [key]: value })} />)}</View>
  </View>
  return <View style={{ gap: 7, padding: 9, borderWidth: 1, borderColor: '#403b2e', backgroundColor: '#171914' }}>
    <View style={row}>
      {field('maxPrice', t('common.maximumPrice'))}
      <Action label={t('findBetter.currencyLabel') + currencyLabel() + ' ▾'}
        disabled={props.disabled} selected={currenciesOpen()} onPress={() => currenciesOpen.set(!currenciesOpen())} />
    </View>
    <If when={currenciesOpen()}><View style={row}>
      <Action label={t('findBetter.equivalent')} selected={!props.draft.maxPriceCurrency}
        disabled={props.disabled} onPress={() => { patch({ maxPriceCurrency: '' }); currenciesOpen.set(false) }} />
      {PRICE_CURRENCY_OPTIONS.map(option => <Action label={option.label[t.language()]}
        selected={props.draft.maxPriceCurrency === option.id} disabled={props.disabled}
        onPress={() => { patch({ maxPriceCurrency: option.id }); currenciesOpen.set(false) }} />)}
    </View></If>
    <View style={row}>
      {field('fetchPages', t('findBetter.pagesToFetch110'))}
      <Action label={t('findBetter.matchEquippedBaseType')}
        selected={props.draft.useBaseType} disabled={props.disabled} onPress={() => patch({ useBaseType: !props.draft.useBaseType })} />
    </View>
    <Caption value={t('findBetter.listingStatus')} />
    <View style={row}>{([
      ['securable', t('findBetter.instantBuyout')],
      ['available', t('common.available')],
      ['online', t('findBetter.online')],
      ['any', t('findBetter.any')],
    ] as [TradeListedStatus, string][]).map(([value, label]) => <Action label={label} selected={props.draft.listedStatus === value}
      disabled={props.disabled} onPress={() => patch({ listedStatus: value })} />)}</View>
    <View style={row}>
      <Action label={t('findBetter.adjustSearchWeightsAction')}
        selected={weightsOpen()} disabled={props.disabled} onPress={() => weightsOpen.set(!weightsOpen())} />
      <Action label={t('findBetter.searchSettings')}
        selected={expanded()} disabled={props.disabled} onPress={() => expanded.set(!expanded())} />
    </View>
    <If when={weightsOpen()}>
      <Caption value={t('findBetter.enterWeightsFrom0To1BlankOr0DisablesAMetric')} />
      <Scroll style={{ height: 220, borderWidth: 1, borderColor: '#36362b' }}>
        <View style={{ gap: 4, padding: 7 }}>{WEIGHT_STATS.map(stat => <View style={row}>
          <View style={{ width: 180 }}><Caption value={t(stat.labelKey)} /></View>
          <Field label={t('findBetter.statWeight', { stat: t(stat.labelKey) })}
            value={props.draft.weights[stat.stat] ?? ''} disabled={props.disabled}
            onChange={value => patch({ weights: { ...props.draft.weights, [stat.stat]: value } })} />
        </View>)}</View>
      </Scroll>
      <Action label={t('findBetter.resetDefaultWeights')}
        disabled={props.disabled} onPress={() => patch({ weights: defaultOptions().weights })} />
    </If>
    <If when={expanded()}>
      <View style={row}>
        {field('maxLevel', t('findBetter.maximumRequiredLevel'))}
        {field('sockets', t('findBetter.minimumRuneSockets'))}
      </View>
      <View style={row}>
        <Action label={t('findBetter.corruptedModifiers')}
          selected={props.draft.includeCorrupted} disabled={props.disabled} onPress={() => patch({ includeCorrupted: !props.draft.includeCorrupted })} />
        <Action label={t('findBetter.mirroredItems')}
          selected={props.draft.includeMirrored} disabled={props.disabled} onPress={() => patch({ includeMirrored: !props.draft.includeMirrored })} />
      </View>
      {augment('runeBehavior', t('findBetter.runesInComparison'))}
      {augment('anointBehavior', t('findBetter.anointmentsInComparison'))}
      <View style={row}><Caption value={t('findBetter.jewelType')} />
        <Action label={t('findBetter.baseJewel')} selected={props.draft.jewelType === 'base'} disabled={props.disabled}
          onPress={() => patch({ jewelType: 'base' })} />
        <Action label={t('findBetter.radius')} selected={props.draft.jewelType === 'radius'} disabled={props.disabled}
          onPress={() => patch({ jewelType: 'radius' })} />
      </View>
    </If>
  </View>
}
