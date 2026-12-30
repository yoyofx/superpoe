import { useId, useMemo } from 'react'
import { Info, PackageSearch, Trash2 } from 'lucide-react'
import { filterPlanRates } from '@/engine/filterPlanConfig'
import type { FilterPlanRule, FilterPriceBound } from '@/types/filterPlan'
import { useTranslation } from '@/i18n/useTranslation'
import { useLiveFilterStore } from '../store'
import { Button, Chip, IconButton, Select, Switch, TextInput } from '../shared/ui'
import { itemLabelOf } from '../shared/effects'
import { filterDropFields, filterPriceUnitLabel, rulePurpose } from '../shared/ruleDescription'
import { ruleMatchConditions } from '../shared/ruleMatchConditions'
import { formatAnnulmentInExalted, isFilterPriceRangeInverted, type FilterPriceRates } from '../shared/priceRange'
import { EffectSection } from './EffectSection'

const CHIPS_LIMIT = 8
const units = ['exalted', 'divine', 'chaos', 'annulment'] as const
const operators = ['>=', '>', '=', '<', '<='] as const
const rarities = ['Normal', 'Magic', 'Rare', 'Unique'] as const

function PriceBoundEditor({ label, point, rates, onChange }: { label: string; point?: FilterPriceBound; rates: FilterPriceRates; onChange: (point?: FilterPriceBound) => void }) {
  const { t, lang } = useTranslation()
  const converted = formatAnnulmentInExalted(point, rates)
  return <div className="fl-price-bound">
    <span className="fl-price-bound-label">{label}</span>
    <div className="fl-price-bound-row">
      <TextInput type="number" min={0} step={0.01} placeholder={t('liveFilter.noLimit')} aria-label={t('liveFilter.priceValue', { label })}
        value={point?.value ?? ''} onChange={(event) => onChange(event.target.value === '' ? undefined : { value: Number(event.target.value), unit: point?.unit ?? 'divine' })} />
      <Select value={point?.unit ?? 'divine'} ariaLabel={t('liveFilter.priceUnit', { label })}
        options={units.map((unit) => ({ value: unit, label: filterPriceUnitLabel(unit, lang) }))}
        onValueChange={(unit) => onChange({ value: point?.value ?? 0, unit: unit as FilterPriceBound['unit'] })} />
    </div>
    {converted !== undefined && <span className="fl-price-bound-convert" title={t('liveFilter.convertedAtTheCurrentMarketRate')}>
      ≈ {converted} {t('liveFilter.exalted')}
    </span>}
  </div>
}

function DropCondition({ rule, onChange }: { rule: FilterPlanRule; onChange: (patch: Partial<FilterPlanRule>) => void }) {
  const { t } = useTranslation()
  const drop = rule.drop
  const set = (key: keyof typeof drop, value: NonNullable<(typeof drop)[keyof typeof drop]> | undefined) => onChange({ drop: { ...drop, [key]: value } })
  return <div className="fl-drop-editor">
    {filterDropFields.map(([key, message]) => {
      const label = t(message)
      const condition = drop[key] ?? { enabled: false, clauses: [] }
      return <div key={key} className="fl-drop-field">
        <Switch label={label} checked={condition.enabled} onCheckedChange={(enabled) => set(key, { enabled, clauses: condition.clauses.length ? condition.clauses : [{ op: '>=', value: 1 }] })} />
        {condition.enabled && <>
          {condition.clauses.map((clause, index) => (
            <div key={index} className="fl-drop-clause">
              <Select value={clause.op} ariaLabel={`${label} ${index + 1}`} options={operators.map((op) => ({ value: op, label: op }))} onValueChange={(op) => set(key, { enabled: true, clauses: condition.clauses.map((entry, i) => i === index ? { ...entry, op: op as typeof entry.op } : entry) })} />
              <TextInput type="number" min={0} max={100000} aria-label={`${label} ${index + 1}`} value={clause.value} onChange={(event) => set(key, { enabled: true, clauses: condition.clauses.map((entry, i) => i === index ? { ...entry, value: event.target.valueAsNumber } : entry) })} />
              {condition.clauses.length > 1 && <Button size="sm" variant="ghost" onClick={() => set(key, { enabled: true, clauses: condition.clauses.filter((_, i) => i !== index) })}>{t('common.remove')}</Button>}
            </div>
          ))}
          {condition.clauses.length < 2 && <Button size="sm" variant="ghost" onClick={() => set(key, { enabled: true, clauses: [...condition.clauses, { op: '<=', value: 20 }] })}>{t('liveFilter.addSecondClause')}</Button>}
        </>}
      </div>
    })}
    <div className="fl-drop-field">
      <Switch label={t('price.rarity')} checked={!!rule.rarity?.enabled} onCheckedChange={(enabled) => onChange({ rarity: enabled ? { enabled: true, value: rule.rarity?.value ?? 'Rare' } : undefined })} />
      {rule.rarity?.enabled && <Select value={rule.rarity.value} ariaLabel={t('liveFilter.rarityCondition')} options={rarities.map((rarity) => ({ value: rarity, label: t(`filterShared.rarity.${rarity}`) }))} onValueChange={(value) => onChange({ rarity: { enabled: true, value: value as typeof rule.rarity.value } })} />}
    </div>
  </div>
}

export function RuleEditor({ rule, index }: { rule: FilterPlanRule; index: number }) {
  const { t, lang } = useTranslation()
  const store = useLiveFilterStore()
  const catalog = useLiveFilterStore((state) => state.catalog)
  const snapshot = useLiveFilterStore((state) => state.scope?.snapshot)
  const rates = useMemo(() => filterPlanRates(snapshot), [snapshot])
  const conditionId = useId()
  const { hasItems, hasPrice, itemOn, priceOn, itemLocked, priceLocked } = ruleMatchConditions(rule)
  const inverted = isFilterPriceRangeInverted(rule.price, rates)
  const onChange = (patch: Partial<FilterPlanRule>) => store.updateRule(rule.id, patch)

  return <div className="fl-rule-editor">
    <header className="fl-rule-editor-head">
      <span className="fl-rule-index">{index + 1}</span>
      <TextInput aria-label={t('liveFilter.ruleNameAt', { index: index + 1 })} value={rule.name} onChange={(event) => onChange({ name: event.target.value })} />
      <Switch checked={rule.enabled} onCheckedChange={(enabled) => onChange({ enabled })} label={t('market.enable')} />
      <Switch checked={rule.hidden} onCheckedChange={(hidden) => onChange({ hidden })} label={t('liveFilter.hideMatchingItems')} />
      <IconButton label={t('liveFilter.deleteRule', { name: rule.name })} variant="danger" onClick={() => store.removeRule(rule.id)}><Trash2 /></IconButton>
    </header>

    <div className={`fl-rule-purpose${rule.enabled ? '' : ' is-disabled'}`}>
      <Info aria-hidden="true" />
      <div>
        <strong>{t('liveFilter.whatThisRuleDoes')}</strong>
        <p>{rulePurpose(rule, lang)}</p>
      </div>
    </div>
    {rule.hidden && <p className="fl-rule-hidden-note">{t('liveFilter.hiddenRuleHint')}</p>}

    <section className="fl-rule-section" aria-labelledby={`${conditionId}-title`}>
      <h3 id={`${conditionId}-title`}>{t('liveFilter.matchConditions')}</h3>
      <div className="fl-condition-grid">
        <div className="fl-condition-card">
          <div className="fl-condition-head">
            <h4>{t('liveFilter.itemCondition')}</h4>
            <Switch checked={itemOn} disabled={!hasItems || itemLocked} onCheckedChange={(next) => onChange({ items: { ...rule.items, enabled: next } })} label={t('market.enable')} describedBy={`${conditionId}-items`} />
          </div>
          <div className="fl-condition-tools">
            <Button size="sm" variant={hasItems ? 'secondary' : 'primary'} onClick={() => store.setPicker({ kind: 'rule-items', ruleId: rule.id })}><PackageSearch />{hasItems ? t('liveFilter.editSelectedItems', { count: rule.items.ids.length }) : t('liveFilter.chooseItems')}</Button>
            {hasItems && <Button size="sm" variant="ghost" onClick={() => onChange({ items: { ...rule.items, ids: [], enabled: false } })}>{t('market.clear')}</Button>}
          </div>
          {hasItems && <div className="fl-chip-row">
            {rule.items.ids.slice(0, CHIPS_LIMIT).map((id) => <Chip key={id} tone="gold" onRemove={() => onChange({ items: { ...rule.items, ids: rule.items.ids.filter((entry) => entry !== id) } })}>{itemLabelOf(catalog, id)}</Chip>)}
            {rule.items.ids.length > CHIPS_LIMIT && <Chip>{t('liveFilter.moreItems', { count: rule.items.ids.length - CHIPS_LIMIT })}</Chip>}
          </div>}
          <p id={`${conditionId}-items`} className="fl-condition-hint">
            {!hasItems ? t('liveFilter.chooseItemsFirst')
              : itemLocked ? t('liveFilter.theOnlyEnabledConditionEnableThePrice')
              : itemOn ? t('liveFilter.matchIntersection')
              : t('liveFilter.turnedOffSelectedItemsAreKept')}
          </p>
        </div>
        <div className="fl-condition-card">
          <div className="fl-condition-head">
            <h4>{t('liveFilter.priceCondition')}</h4>
            <Switch checked={priceOn} disabled={!hasPrice || priceLocked} onCheckedChange={(next) => onChange({ price: { ...rule.price, enabled: next } })} label={t('market.enable')} describedBy={`${conditionId}-price`} />
          </div>
          <div className="fl-price-grid">
            <PriceBoundEditor label={t('liveFilter.minimumPriceInclusive')} point={rule.price.min} rates={rates} onChange={(min) => onChange({ price: { ...rule.price, min } })} />
            <PriceBoundEditor label={t('liveFilter.maximumPriceExclusive')} point={rule.price.max} rates={rates} onChange={(max) => onChange({ price: { ...rule.price, max } })} />
          </div>
          <p id={`${conditionId}-price`} className={`fl-condition-hint ${inverted ? 'fl-text-ember' : ''}`}>
            {inverted ? t('liveFilter.theLowerBoundIsNotBelowTheUpperBoundThisRule')
              : !hasPrice ? t('liveFilter.fillAPriceRangeFirstThenEnableThisCondition')
              : priceLocked ? t('liveFilter.theOnlyEnabledConditionEnableTheItem')
              : !priceOn ? t('liveFilter.enteredRangeKept')
              : t('liveFilter.noUpperBound')}
          </p>
        </div>
      </div>
      <div className="fl-drop-card">
        <h4>{t('liveFilter.dropConditions')}<small>{t('liveFilter.optionalFilterByStackSizeItemLevelAndMore')}</small></h4>
        <DropCondition rule={rule} onChange={onChange} />
      </div>
    </section>

    <section className="fl-rule-section" aria-label={t('liveFilter.displayEffects')}>
      <h3>{t('liveFilter.displayEffects')}</h3>
      <EffectSection rule={rule} />
    </section>
  </div>
}
