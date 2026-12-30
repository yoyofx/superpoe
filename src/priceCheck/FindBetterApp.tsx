import { useEffect, useMemo, useState } from 'react'
import { ArrowUpDown, BookmarkPlus, Check, ChevronDown, ChevronLeft, ChevronRight, Coins, ExternalLink, Home, Info, List, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react'
import { EquipmentItemInspector, equipmentItemBaseType, equipmentItemName } from '@/components/equipment/EquipmentItemInspector'
import { EquipmentDifferenceTooltip } from '@/equipmentDifference/components/EquipmentDifferenceTooltip'
import type { BuildContextSnapshot } from '@/equipmentDifference/types'
import type {
  FindBetterAugmentBehavior, FindBetterSearchOptions, FindBetterSortMode, FindBetterStatWeight,
  PriceCheckContextState, PriceCheckListingView, TradeListedStatus, TradePriceCheckCriteria,
} from '@/types/market'
import { XILETRADE_DEFAULT_LISTED_STATUS } from '@/types/market'
import { createUiTranslator, formatUiNumber } from '@/i18n/uiLocale'
import { desktopMessages, type DesktopMessageKey, type Translate } from '@/i18n/desktop'
import { localizedPrice, PRICE_CURRENCY_OPTIONS } from './priceFormatting'
import { loadTranslations, translateGameText } from '@/i18n/translationLoader'
import { loadAppSettings } from '@/engine/appSettings'
import './findBetter.css'

interface PowerStat {
  stat: string
  labelKey: DesktopMessageKey
  tradeLabel?: string
  group: 'offence' | 'defence' | 'resource' | 'mechanic'
  lowerIsBetter?: boolean
}

const POWER_STATS: PowerStat[] = [
  { stat: 'FullDPS', labelKey: 'stats.fullDps', group: 'offence' },
  { stat: 'CombinedDPS', labelKey: 'findBetter.metric.combinedDps', group: 'offence' },
  { stat: 'TotalDPS', labelKey: 'findBetter.metric.totalDps', group: 'offence' },
  { stat: 'WithImpaleDPS', labelKey: 'findBetter.metric.withImpaleDps', group: 'offence' },
  { stat: 'AverageDamage', labelKey: 'findBetter.metric.averageDamage', group: 'offence' },
  { stat: 'Speed', labelKey: 'findBetter.metric.speed', group: 'offence' },
  { stat: 'TotalDot', labelKey: 'findBetter.metric.totalDot', group: 'offence' },
  { stat: 'BleedDPS', labelKey: 'findBetter.metric.bleedDps', group: 'offence' },
  { stat: 'IgniteDPS', labelKey: 'findBetter.metric.igniteDps', group: 'offence' },
  { stat: 'PoisonDPS', labelKey: 'findBetter.metric.poisonDps', group: 'offence' },
  { stat: 'CritChance', labelKey: 'findBetter.metric.critChance', group: 'offence' },
  { stat: 'CritMultiplier', labelKey: 'findBetter.metric.critMultiplier', group: 'offence' },
  { stat: 'BleedChance', labelKey: 'findBetter.metric.bleedChance', group: 'offence' },
  { stat: 'FreezeChance', labelKey: 'findBetter.metric.freezeChance', group: 'offence' },
  { stat: 'IgniteChance', labelKey: 'findBetter.metric.igniteChance', group: 'offence' },
  { stat: 'ShockChance', labelKey: 'findBetter.metric.shockChance', group: 'offence' },
  { stat: 'Life', labelKey: 'stats.life', group: 'defence' },
  { stat: 'Armour', labelKey: 'stats.armour', group: 'defence' },
  { stat: 'Evasion', labelKey: 'stats.evasion', group: 'defence' },
  { stat: 'EnergyShield', labelKey: 'stats.es', group: 'defence' },
  { stat: 'EnergyShieldRecoveryCap', labelKey: 'findBetter.metric.energyShieldRecoveryCap', group: 'defence' },
  { stat: 'EnergyShieldRegen', labelKey: 'findBetter.metric.energyShieldRegen', group: 'defence' },
  { stat: 'EnergyShieldLeechRateTotal', labelKey: 'findBetter.metric.energyShieldLeechRate', group: 'resource' },
  { stat: 'Ward', labelKey: 'findBetter.metric.ward', group: 'defence' },
  { stat: 'TotalEHP', labelKey: 'findBetter.metric.totalEhp', group: 'defence' },
  { stat: 'SecondMinimalMaximumHitTaken', labelKey: 'findBetter.metric.secondMinimalMaximumHitTaken', tradeLabel: 'Eff. Maximum Hit Taken', group: 'defence' },
  { stat: 'PhysicalTakenHit', labelKey: 'findBetter.metric.physicalTakenHit', tradeLabel: 'Taken Phys dmg', group: 'defence', lowerIsBetter: true },
  { stat: 'LightningTakenHit', labelKey: 'findBetter.metric.lightningTakenHit', tradeLabel: 'Taken Lightning dmg', group: 'defence', lowerIsBetter: true },
  { stat: 'ColdTakenHit', labelKey: 'findBetter.metric.coldTakenHit', tradeLabel: 'Taken Cold dmg', group: 'defence', lowerIsBetter: true },
  { stat: 'FireTakenHit', labelKey: 'findBetter.metric.fireTakenHit', tradeLabel: 'Taken Fire dmg', group: 'defence', lowerIsBetter: true },
  { stat: 'ChaosTakenHit', labelKey: 'findBetter.metric.chaosTakenHit', tradeLabel: 'Taken Chaos dmg', group: 'defence', lowerIsBetter: true },
  { stat: 'LifeRegen', labelKey: 'findBetter.metric.lifeRegen', group: 'resource' },
  { stat: 'LifeLeechRateTotal', labelKey: 'findBetter.metric.lifeLeechRate', group: 'resource' },
  { stat: 'Mana', labelKey: 'stats.mana', group: 'resource' },
  { stat: 'ManaRegen', labelKey: 'findBetter.metric.manaRegen', group: 'resource' },
  { stat: 'ManaLeechRateTotal', labelKey: 'findBetter.metric.manaLeechRate', group: 'resource' },
  { stat: 'Spirit', labelKey: 'findBetter.metric.spirit', group: 'resource' },
  { stat: 'Str', labelKey: 'stats.str', group: 'resource' },
  { stat: 'Dex', labelKey: 'stats.dex', group: 'resource' },
  { stat: 'Int', labelKey: 'stats.int', group: 'resource' },
  { stat: 'TotalAttr', labelKey: 'findBetter.metric.totalAttr', tradeLabel: 'Total Attributes', group: 'resource' },
  { stat: 'MeleeAvoidChance', labelKey: 'findBetter.metric.meleeAvoidChance', group: 'mechanic' },
  { stat: 'SpellAvoidChance', labelKey: 'findBetter.metric.spellAvoidChance', group: 'mechanic' },
  { stat: 'ProjectileAvoidChance', labelKey: 'findBetter.metric.projectileAvoidChance', group: 'mechanic' },
  { stat: 'EffectiveMovementSpeedMod', labelKey: 'findBetter.metric.effectiveMovementSpeedMod', group: 'mechanic' },
  { stat: 'BlockChance', labelKey: 'market.blockChance', group: 'mechanic' },
  { stat: 'SpellBlockChance', labelKey: 'findBetter.metric.spellBlockChance', group: 'mechanic' },
  { stat: 'SpellSuppressionChance', labelKey: 'findBetter.metric.spellSuppressionChance', group: 'mechanic' },
  { stat: 'EffectiveLootRarityMod', labelKey: 'findBetter.metric.effectiveLootRarityMod', group: 'mechanic' },
]

const DEFAULT_WEIGHTS: FindBetterStatWeight[] = [
  { stat: 'FullDPS', label: 'Full DPS', weightMult: 1 },
  { stat: 'TotalEHP', label: 'Effective Hit Pool', weightMult: .5 },
]

const FETCH_PAGES_DEFAULT = 2
const FETCH_PAGES_MIN = 1
const FETCH_PAGES_MAX = 10

function clampFetchPages(value: string): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return FETCH_PAGES_DEFAULT
  return Math.min(FETCH_PAGES_MAX, Math.max(FETCH_PAGES_MIN, Math.trunc(parsed)))
}

const SORT_MODES: Array<{ id: FindBetterSortMode; label: DesktopMessageKey; tip: DesktopMessageKey }> = [
  { id: 'stat-value', label: 'findBetter.sort.statValue', tip: 'findBetter.sort.statValueHint' },
  { id: 'stat-value-price', label: 'findBetter.sort.statValuePrice', tip: 'findBetter.sort.statValuePriceHint' },
  { id: 'price', label: 'findBetter.sort.price', tip: 'findBetter.sort.priceHint' },
  { id: 'weight', label: 'findBetter.sort.weight', tip: 'findBetter.sort.weightHint' },
]

function numeric(value: string): number | undefined {
  const parsed = Number(value)
  return value.trim() && Number.isFinite(parsed) ? parsed : undefined
}

function weightLabel(entry: FindBetterStatWeight, l: Translate) {
  const stat = POWER_STATS.find(candidate => candidate.stat === entry.stat)
  return `${stat ? l(stat.labelKey) : entry.label} × ${entry.weightMult.toFixed(2)}`
}

function fetchedResultCount(search: PriceCheckContextState['search']): number {
  if (!search) return 0
  return Math.min(search.total, search.pageCount * 10)
}

function listedTime(value: string | undefined, l: Translate): string {
  if (!value) return l('common.unknownTime')
  const elapsed = Date.now() - Date.parse(value)
  if (!Number.isFinite(elapsed)) return value
  const minutes = Math.max(0, Math.floor(elapsed / 60_000))
  if (minutes < 1) return l('common.justNow')
  if (minutes < 60) return l('common.minutesAgo', { minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return l('common.hoursAgo', { hours })
  return l('common.daysAgo', { days: Math.floor(hours / 24) })
}

function localizedTradeError(value: string | undefined, l: Translate): string | undefined {
  if (!value) return undefined
  if (/rate[- ]limited|\b429\b/i.test(value)) {
    return l('findBetter.theOfficialTradeApiIsTemporarilyRateLimited')
  }
  return value
}

function candidateDelta(value: number | undefined, percent: number | undefined, language: PriceCheckContextState['language']): string {
  if (value == null || !Number.isFinite(value)) return '--'
  const displayValue = formatUiNumber(value, language, { maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 1 })
  const signedValue = value > 0 ? `+${displayValue}` : displayValue
  if (percent == null || !Number.isFinite(percent)) return signedValue
  const displayPercent = formatUiNumber(percent, language, { maximumFractionDigits: 1 })
  return `${signedValue} (${percent > 0 ? '+' : ''}${displayPercent}%)`
}

function behaviorLabel(value: FindBetterAugmentBehavior, l: Translate): string {
  if (value === 'keep') return l('findBetter.keep')
  if (value === 'remove') return l('common.remove')
  return l('findBetter.copyCurrent')
}

function defaultListedStatus(realm: PriceCheckContextState['realm'] | undefined): TradeListedStatus {
  void realm
  return XILETRADE_DEFAULT_LISTED_STATUS
}

function LegacyFindBetterApp() {
  const bridge = window.superpoePriceCheck
  const [state, setState] = useState<PriceCheckContextState | null>(null)
  const [leagueId, setLeagueId] = useState('')
  const [listedStatus, setListedStatus] = useState<TradeListedStatus>(XILETRADE_DEFAULT_LISTED_STATUS)
  const [useBaseType, setUseBaseType] = useState(false)
  const [sortBy, setSortBy] = useState<FindBetterSortMode>('stat-value')
  const [weights, setWeights] = useState<FindBetterStatWeight[]>(() => DEFAULT_WEIGHTS.map((entry) => ({ ...entry })))
  const [includeCorrupted, setIncludeCorrupted] = useState(true)
  const [includeMirrored, setIncludeMirrored] = useState(true)
  const [runeBehavior, setRuneBehavior] = useState<FindBetterAugmentBehavior>('copy-current')
  const [anointBehavior, setAnointBehavior] = useState<FindBetterAugmentBehavior>('copy-current')
  const [jewelType, setJewelType] = useState<'base' | 'radius'>('base')
  const [maxPrice, setMaxPrice] = useState('')
  const [maxPriceCurrency, setMaxPriceCurrency] = useState('divine')
  const [maxLevel, setMaxLevel] = useState('')
  const [sockets, setSockets] = useState('')
  const [fetchPages, setFetchPages] = useState(FETCH_PAGES_DEFAULT)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [weightsOpen, setWeightsOpen] = useState(false)
  const [selectedListingId, setSelectedListingId] = useState<string | null>(null)
  const [hideoutBusyId, setHideoutBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [uiScalePercent, setUiScalePercent] = useState(() => loadAppSettings().uiScalePercent)
  const [translationRevision, setTranslationRevision] = useState(0)
  const language = state?.language || 'en'
  const l = createUiTranslator(desktopMessages, () => language)
  const draftKey = state?.draft ? String(state.generation) : ''
  const jewelSlot = Boolean(state?.slotName && /jewel/i.test(state.slotName))
  const augmentableSlot = Boolean(state?.slotName && /weapon|helmet|body armour|gloves|boots/i.test(state.slotName))
  const socketableSlot = Boolean(state?.slotName && !/jewel|flask|belt|ring|amulet|charm/i.test(state.slotName))
  const anointableSlot = Boolean(state?.slotName && /amulet/i.test(state.slotName))

  useEffect(() => {
    if (!bridge?.getState || !bridge.onState) return
    void bridge.getState().then(setState)
    return bridge.onState(setState)
  }, [bridge])

  useEffect(() => {
    let active = true
    void loadTranslations(language).catch(() => undefined).finally(() => { if (active) setTranslationRevision((value) => value + 1) })
    return () => { active = false }
  }, [language])

  useEffect(() => {
    const syncScale = () => setUiScalePercent(loadAppSettings().uiScalePercent)
    window.addEventListener('storage', syncScale)
    return () => window.removeEventListener('storage', syncScale)
  }, [])

  useEffect(() => {
    const factor = uiScalePercent / 100
    if (bridge?.setUiScale) {
      document.documentElement.style.removeProperty('zoom')
      void bridge.setUiScale(factor).catch(() => {
        document.documentElement.style.setProperty('zoom', String(factor))
        window.dispatchEvent(new Event('resize'))
      })
      return
    }
    document.documentElement.style.setProperty('zoom', String(factor))
    window.dispatchEvent(new Event('resize'))
  }, [bridge, uiScalePercent])

  useEffect(() => {
    if (!state?.draft) return
    setLeagueId(state.leagues.some((league) => league.id === state.initialLeagueId) ? state.initialLeagueId! : state.leagues[0]?.id || '')
    setListedStatus(defaultListedStatus(state.realm))
    setUseBaseType(false)
    setMaxPrice(state.initialPrice ? String(state.initialPrice.max) : '')
    setMaxPriceCurrency(state.initialPrice?.currency || 'divine')
  }, [draftKey, state?.initialLeagueId, state?.realm])

  useEffect(() => {
    // The coordinator increments generation for every window open, including
    // reopening the same equipped item. Reset only on that open transition so
    // changing controls inside the dialog does not unexpectedly clear them.
    if (!state || state.generation <= 0) return
    setWeights(DEFAULT_WEIGHTS.map((entry) => ({ ...entry })))
    setFetchPages(FETCH_PAGES_DEFAULT)
  }, [state?.generation])

  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') void bridge?.hide?.() }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [bridge])

  const busy = state?.phase === 'parsing' || state?.phase === 'searching' || state?.phase === 'fetching-page'
  const localizedName = state?.draft
    ? language === 'zh-rCN' ? (state.draft.localizedName || translateGameText(state.draft.name, language)) : translateGameText(state.draft.name, language)
    : undefined
  const localizedBase = state?.draft
    ? language === 'zh-rCN' ? (state.draft.localizedBaseType || translateGameText(state.draft.baseType, language)) : translateGameText(state.draft.baseType, language)
    : undefined
  const visibleError = localizedTradeError(error || state?.error, l)

  const visibleListings = useMemo(() => {
    if (!state?.listings) return []
    return state.listings
  }, [sortBy, state?.listings, translationRevision])

  const setWeight = (stat: PowerStat, value: number) => {
    setWeights((current) => {
      const next = current.filter((entry) => entry.stat !== stat.stat)
      if (value > 0) next.push({ stat: stat.stat, label: stat.tradeLabel ?? desktopMessages[stat.labelKey].en, weightMult: Number(value.toFixed(2)), ...(stat.lowerIsBetter ? { lowerIsBetter: true } : {}) })
      return next
    })
  }

  const weightFor = (stat: string) => weights.find((entry) => entry.stat === stat)?.weightMult || 0
  const runSearch = async () => {
    if (!bridge?.search || !state?.draft || !leagueId) return
    setError(null)
    const options: FindBetterSearchOptions = {
      sortBy,
      statWeights: weights.filter((entry) => entry.weightMult > 0),
      includeCorrupted,
      includeMirrored,
      runeBehavior,
      anointBehavior,
      fetchPages,
      ...(jewelSlot && !state.draft.unique ? { jewelType } : {}),
      ...(numeric(maxPrice) == null ? {} : { maxPrice: numeric(maxPrice) }),
      ...(maxPriceCurrency ? { maxPriceCurrency } : {}),
      ...(numeric(maxLevel) == null ? {} : { maxLevel: numeric(maxLevel) }),
      ...(numeric(sockets) == null ? {} : { sockets: numeric(sockets) }),
    }
    const criteria: TradePriceCheckCriteria = {
      listedStatus,
      // PoB2 weighted searches use the slot category by default, including
      // when the currently equipped item is unique. Matching its base type is
      // an explicit user choice and must not turn into a hidden type filter.
      useBaseType,
      modifiers: [],
      findBetter: options,
    }
    try { await bridge.search(leagueId, criteria) } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
  }

  const searchInTradeCenter = async () => {
    if (!state?.search || !bridge?.openInTradeCenter) return
    try { await bridge.openInTradeCenter(state.search.url) } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
  }

  const visitHideout = async (listingId: string) => {
    if (!bridge?.visitHideout) return
    setHideoutBusyId(listingId)
    try {
      const result = await bridge.visitHideout(listingId)
      if (!result.ok) setError(l('findBetter.theGameIsOffline'))
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setHideoutBusyId(null) }
  }

  return <main className="fb-shell">
    <header className="fb-titlebar">
      <div className="fb-title"><strong>{l('findBetter.findABetterItem')}</strong><span>{localizedName || l('findBetter.waitingForAnEquippedItem')}{localizedBase ? ` · ${localizedBase}` : ''}{state?.slotName ? ` · ${state.slotName}` : ''}</span></div>
      <div className="fb-title-meta"><span>{state?.realm === 'cn' ? l('common.cn') : l('common.global')}</span><button title={l('common.close')} onClick={() => void bridge?.hide?.()}><X /></button></div>
    </header>
    {!state || state.phase === 'idle' ? <div className="fb-empty">{l('findBetter.selectFindABetterItemFromAnEquippedItem')}</div> : null}
    {state?.draft && <>
      <section className="fb-context-bar">
        <div><span>{l('findBetter.activeBuild')}</span><b>{l('findBetter.pob2WeightedSearch')}</b></div>
        <div><span>{l('findBetter.league')}</span><select value={leagueId} onChange={(event) => setLeagueId(event.target.value)}>{state.leagues.map((league) => <option key={league.id} value={league.id}>{translateGameText(league.text, language)}</option>)}</select></div>
        <div><span>{l('findBetter.listed')}</span><select value={listedStatus} onChange={(event) => setListedStatus(event.target.value as TradeListedStatus)}><option value="securable">{l('findBetter.instantBuyout')}</option><option value="available">{l('findBetter.instantPlusInPerson')}</option><option value="online">{l('findBetter.online')}</option><option value="any">{l('findBetter.any')}</option></select></div>
      </section>
      <section className="fb-workbench">
        <div className="fb-panel fb-options-panel">
          <header><div><Search /><strong>{l('findBetter.findBestOptions')}</strong></div><span>{l('findBetter.pob2Trader')}</span></header>
           <div className="fb-option-grid">
             {augmentableSlot && <label><span>{l('findBetter.runeBehavior')}</span><select value={runeBehavior} onChange={(event) => setRuneBehavior(event.target.value as FindBetterAugmentBehavior)}>{(['copy-current', 'keep', 'remove'] as FindBetterAugmentBehavior[]).map((value) => <option key={value} value={value}>{behaviorLabel(value, l)}</option>)}</select></label>}
            {anointableSlot && <label><span>{l('findBetter.anointBehavior')}</span><select value={anointBehavior} onChange={(event) => setAnointBehavior(event.target.value as FindBetterAugmentBehavior)}>{(['copy-current', 'keep', 'remove'] as FindBetterAugmentBehavior[]).map((value) => <option key={value} value={value}>{behaviorLabel(value, l)}</option>)}</select></label>}
            {jewelSlot && !state.draft.unique && <label><span>{l('findBetter.jewelType')}</span><select value={jewelType} onChange={(event) => setJewelType(event.target.value as 'base' | 'radius')}><option value="base">{l('findBetter.baseJewel')}</option><option value="radius">{l('findBetter.radius')}</option></select></label>}
            <label><span>{l('findBetter.maxPrice')}</span><div className="fb-inline-input"><input value={maxPrice} onChange={(event) => setMaxPrice(event.target.value)} inputMode="decimal" placeholder="-" /><select value={maxPriceCurrency} onChange={(event) => setMaxPriceCurrency(event.target.value)}><option value="">{l('findBetter.equivalent')}</option>{PRICE_CURRENCY_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label[language]}</option>)}</select></div></label>
            <label><span>{l('findBetter.maxItemLevel')}</span><input value={maxLevel} onChange={(event) => setMaxLevel(event.target.value)} inputMode="numeric" placeholder="-" /></label>
             <label title={l('findBetter.officialTradeApiLimit1To10PagesUpTo10Items')}><span>{l('findBetter.fetchPages')}</span><input type="number" min={FETCH_PAGES_MIN} max={FETCH_PAGES_MAX} step="1" value={fetchPages} onChange={(event) => setFetchPages(clampFetchPages(event.target.value))} /></label>
             {socketableSlot && <label><span>{l('findBetter.emptySockets')}</span><input value={sockets} onChange={(event) => setSockets(event.target.value)} inputMode="numeric" placeholder="-" /></label>}
             <div className="fb-check-row">
               <label className="fb-check"><input type="checkbox" checked={includeCorrupted} onChange={(event) => setIncludeCorrupted(event.target.checked)} /><span>{l('findBetter.corruptedModifiers')}</span></label>
               <label className="fb-check"><input type="checkbox" checked={includeMirrored} onChange={(event) => setIncludeMirrored(event.target.checked)} /><span>{l('findBetter.mirroredItems')}</span></label>
               <label className="fb-check"><input type="checkbox" checked={useBaseType} onChange={(event) => setUseBaseType(event.target.checked)} /><span>{l('findBetter.matchCurrentBaseType')}</span></label>
             </div>
          </div>
          <div className="fb-option-note"><Info />{l('findBetter.copyCurrentKeepsTheCurrentRuneAnointContext')}</div>
        </div>
        <div className="fb-panel fb-weights-panel">
          <header><div><SlidersHorizontal /><strong>{l('findBetter.adjustSearchWeights')}</strong></div><button onClick={() => setWeights(DEFAULT_WEIGHTS.map((entry) => ({ ...entry })))} title={l('findBetter.resetWeights')}><RefreshCw /></button></header>
          <div className="fb-weight-summary"><span>{l('findBetter.activeStats')}</span><b>{weights.length}</b><small>{weights.map(entry => weightLabel(entry, l)).join(' · ')}</small></div>
          <button className="fb-weight-toggle" onClick={() => setWeightsOpen((value) => !value)}><span>{weightsOpen ? l('findBetter.hideAllPoB2PowerStats') : l('findBetter.showAllPoB2PowerStats')}</span><ChevronDown className={weightsOpen ? 'open' : ''} /></button>
          {weightsOpen && <div className="fb-weight-list">{(['offence', 'defence', 'resource', 'mechanic'] as PowerStat['group'][]).map((group) => <section key={group}><h4>{group === 'offence' ? l('stats.offence') : group === 'defence' ? l('stats.defence') : group === 'resource' ? l('common.resources') : l('findBetter.mechanics')}</h4>{POWER_STATS.filter((stat) => stat.group === group).map((stat) => <label className="fb-weight-row" key={stat.stat}><span>{l(stat.labelKey)}</span><input type="range" min="0" max="1" step=".01" value={weightFor(stat.stat)} onChange={(event) => setWeight(stat, Number(event.target.value))} /><output>{weightFor(stat.stat) ? weightFor(stat.stat).toFixed(2) : l('findBetter.off')}</output></label>)}</section>)}</div>}
        </div>
      </section>
      <section className="fb-search-row"><label><ArrowUpDown /><span>{l('findBetter.sortBy')}</span><select value={sortBy} onChange={(event) => setSortBy(event.target.value as FindBetterSortMode)}>{SORT_MODES.map((mode) => <option key={mode.id} value={mode.id}>{l(mode.label)}</option>)}</select></label><span className="fb-sort-tip">{l(SORT_MODES.find(mode => mode.id === sortBy)!.tip)}</span><button className="fb-primary" disabled={busy || !leagueId || weights.length === 0} onClick={() => void runSearch()}><Search />{busy ? l('findBetter.calculatingWeightsProgress') : l('findBetter.findABetterItem')}</button>{state.search && <button className="fb-secondary" onClick={() => void searchInTradeCenter()}><ExternalLink />{l('common.openInMarket')}</button>}</section>
    </>}
    {visibleError ? <div className="fb-error">{visibleError}</div> : null}
    {state?.search && <section className="fb-results">
      <header><div><strong>{l('findBetter.candidateItems')}</strong><span>{l('findBetter.fetchedResults', { fetched: fetchedResultCount(state.search), total: state.search.total })}</span></div><small>{l('findBetter.generatedByPoB2WeightedQuery')}</small></header>
      {visibleListings.length ? visibleListings.map((listing, index) => <article className={selectedListingId === listing.id ? 'selected' : ''} key={listing.id}>
        <div className="fb-result-rank">{index + 1}</div><div className="fb-result-copy"><div><b>{localizedPrice(listing.price, language)}</b>{listing.tradeScore != null && Number.isFinite(listing.tradeScore) && <span className="fb-trade-score" title={l('findBetter.pob2LocalScore')}>{l('findBetter.score')} {listing.tradeScore.toFixed(3)}</span>}<span className={`fb-seller-status ${listing.seller.status}`}>{listing.seller.status}</span><span>{listing.seller.accountName || l('common.unknownSeller')}</span></div><strong>{listing.item.name}</strong><small>{listing.item.baseType} · {listedTime(listing.listedAt, l)}</small></div><div className="fb-result-actions"><button disabled={!listing.hideoutAvailable || hideoutBusyId === listing.id} onClick={() => void visitHideout(listing.id)} title={l('common.visitHideout')}><Home /></button><button className={selectedListingId === listing.id ? 'active' : ''} onClick={() => { setSelectedListingId(listing.id); void bridge?.showDetail?.(listing.id) }} title={l('common.viewDetails')}><List /></button></div>
      </article>) : <div className="fb-empty compact">{l('findBetter.noCandidatesOnThisPage')}</div>}
      <footer><button disabled={state.search.page <= 1 || busy} onClick={() => void bridge?.fetchPage?.(state.search!.page - 1)}><ChevronLeft /></button><span>{state.search.page} / {state.search.pageCount}</span><button disabled={state.search.page >= state.search.pageCount || busy} onClick={() => void bridge?.fetchPage?.(state.search!.page + 1)}><ChevronRight /></button></footer>
    </section>}
  </main>
}

export function FindBetterApp() {
  const bridge = window.superpoeFindBetter
  const [state, setState] = useState<PriceCheckContextState | null>(null)
  const [leagueId, setLeagueId] = useState('')
  const [listedStatus, setListedStatus] = useState<TradeListedStatus>(XILETRADE_DEFAULT_LISTED_STATUS)
  const [useBaseType, setUseBaseType] = useState(false)
  const [sortBy, setSortBy] = useState<FindBetterSortMode>('stat-value')
  const [weights, setWeights] = useState<FindBetterStatWeight[]>(() => DEFAULT_WEIGHTS.map((entry) => ({ ...entry })))
  const [includeCorrupted, setIncludeCorrupted] = useState(true)
  const [includeMirrored, setIncludeMirrored] = useState(true)
  const [runeBehavior, setRuneBehavior] = useState<FindBetterAugmentBehavior>('copy-current')
  const [anointBehavior, setAnointBehavior] = useState<FindBetterAugmentBehavior>('copy-current')
  const [jewelType, setJewelType] = useState<'base' | 'radius'>('base')
  const [maxPrice, setMaxPrice] = useState('')
  const [maxPriceCurrency, setMaxPriceCurrency] = useState('divine')
  const [maxLevel, setMaxLevel] = useState('')
  const [sockets, setSockets] = useState('')
  const [fetchPages, setFetchPages] = useState(FETCH_PAGES_DEFAULT)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [weightsOpen, setWeightsOpen] = useState(false)
  const [selectedListingId, setSelectedListingId] = useState<string | null>(null)
  const [hideoutBusyId, setHideoutBusyId] = useState<string | null>(null)
  const [savedListingIds, setSavedListingIds] = useState<Set<string>>(() => new Set())
  const [saveBusyId, setSaveBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [uiScalePercent, setUiScalePercent] = useState(() => loadAppSettings().uiScalePercent)
  const [translationRevision, setTranslationRevision] = useState(0)
  const language = state?.language || 'en'
  const l = createUiTranslator(desktopMessages, () => language)
  const draftKey = state?.draft ? String(state.generation) : ''
  const jewelSlot = Boolean(state?.slotName && /jewel/i.test(state.slotName))
  const augmentableSlot = Boolean(state?.slotName && /weapon|helmet|body armour|gloves|boots/i.test(state.slotName))
  const socketableSlot = Boolean(state?.slotName && !/jewel|flask|belt|ring|amulet|charm/i.test(state.slotName))
  const anointableSlot = Boolean(state?.slotName && /amulet/i.test(state.slotName))
  const busy = state?.phase === 'parsing' || state?.phase === 'searching' || state?.phase === 'fetching-page'
  const localizedName = state?.draft
    ? language === 'zh-rCN' ? (state.draft.localizedName || translateGameText(state.draft.name, language)) : translateGameText(state.draft.name, language)
    : undefined
  const localizedBase = state?.draft
    ? language === 'zh-rCN' ? (state.draft.localizedBaseType || translateGameText(state.draft.baseType, language)) : translateGameText(state.draft.baseType, language)
    : undefined
  const selectedListing = useMemo(() => state?.listings.find((listing) => listing.id === selectedListingId), [selectedListingId, state?.listings])
  const comparisonRuneBehavior = state?.findBetterComparison?.runeBehavior || runeBehavior
  const comparisonAnointBehavior = state?.findBetterComparison?.anointBehavior || anointBehavior
  const differenceContext = useMemo<BuildContextSnapshot | null>(() => {
    const context = state?.buildContext
    if (!context?.xml) return null
    return {
      xml: context.xml,
      buildRevision: context.buildRevision ?? 0,
      activeItemSetId: context.activeItemSetId ?? '',
      activeWeaponSet: context.activeWeaponSet ?? 1,
      buildItemId: context.buildItemId,
      configOverrides: context.configOverrides,
    }
  }, [state?.buildContext])
  const visibleError = localizedTradeError(error || state?.error, l)

  useEffect(() => {
    if (!bridge?.getState || !bridge.onState) return
    void bridge.getState().then(setState)
    return bridge.onState(setState)
  }, [bridge])

  useEffect(() => {
    let active = true
    void loadTranslations(language).catch(() => undefined).finally(() => { if (active) setTranslationRevision((value) => value + 1) })
    return () => { active = false }
  }, [language])

  useEffect(() => {
    const syncScale = () => setUiScalePercent(loadAppSettings().uiScalePercent)
    window.addEventListener('storage', syncScale)
    return () => window.removeEventListener('storage', syncScale)
  }, [])

  useEffect(() => {
    const factor = uiScalePercent / 100
    if (bridge?.setUiScale) {
      document.documentElement.style.removeProperty('zoom')
      void bridge.setUiScale(factor).catch(() => {
        document.documentElement.style.setProperty('zoom', String(factor))
        window.dispatchEvent(new Event('resize'))
      })
      return
    }
    document.documentElement.style.setProperty('zoom', String(factor))
  }, [bridge, uiScalePercent])

  useEffect(() => {
    if (!state?.draft) return
    setLeagueId(state.leagues.some((league) => league.id === state.initialLeagueId) ? state.initialLeagueId! : state.leagues[0]?.id || '')
    setListedStatus(defaultListedStatus(state.realm))
    setUseBaseType(false)
    setMaxPrice(state.initialPrice ? String(state.initialPrice.max) : '')
    setMaxPriceCurrency(state.initialPrice?.currency || 'divine')
  }, [draftKey, state?.initialLeagueId, state?.realm])

  useEffect(() => {
    // The coordinator increments generation for every window open, including
    // reopening the same equipped item. Reset weights on that open transition
    // so each search starts from the documented defaults.
    if (!state || state.generation <= 0) return
    setWeights(DEFAULT_WEIGHTS.map((entry) => ({ ...entry })))
    setFetchPages(FETCH_PAGES_DEFAULT)
  }, [state?.generation])

  useEffect(() => {
    if (!state?.search) return
    setSelectedListingId((current) => current && state.listings.some((listing) => listing.id === current) ? current : state.listings[0]?.id || null)
  }, [state?.search?.contextId, state?.search?.page, state?.listings])

  useEffect(() => {
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') void bridge?.hide?.() }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [bridge])

  const setWeight = (stat: PowerStat, value: number) => {
    setWeights((current) => {
      const next = current.filter((entry) => entry.stat !== stat.stat)
      if (value > 0) next.push({ stat: stat.stat, label: stat.tradeLabel ?? desktopMessages[stat.labelKey].en, weightMult: Number(value.toFixed(2)), ...(stat.lowerIsBetter ? { lowerIsBetter: true } : {}) })
      return next
    })
  }
  const weightFor = (stat: string) => weights.find((entry) => entry.stat === stat)?.weightMult || 0
  const runSearch = async () => {
    if (!bridge?.search || !state?.draft || !leagueId) return
    setError(null)
    const options: FindBetterSearchOptions = {
      sortBy,
      statWeights: weights.filter((entry) => entry.weightMult > 0),
      includeCorrupted,
      includeMirrored,
      runeBehavior,
      anointBehavior,
      fetchPages,
      ...(jewelSlot && !state.draft.unique ? { jewelType } : {}),
      ...(numeric(maxPrice) == null ? {} : { maxPrice: numeric(maxPrice) }),
      ...(maxPriceCurrency ? { maxPriceCurrency } : {}),
      ...(numeric(maxLevel) == null ? {} : { maxLevel: numeric(maxLevel) }),
      ...(numeric(sockets) == null ? {} : { sockets: numeric(sockets) }),
    }
    const criteria: TradePriceCheckCriteria = {
      listedStatus,
      // PoB2 weighted searches use the slot category by default, including
      // when the currently equipped item is unique. Matching its base type is
      // an explicit user choice and must not turn into a hidden type filter.
      useBaseType,
      modifiers: [],
      findBetter: options,
    }
    try { await bridge.search(leagueId, criteria) } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
  }

  const searchInTradeCenter = async () => {
    if (!state?.search || !bridge?.openInTradeCenter) return
    try { await bridge.openInTradeCenter(state.search.url) } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
  }

  const visitHideout = async (listingId: string) => {
    if (!bridge?.visitHideout) return
    setHideoutBusyId(listingId)
    try {
      const result = await bridge.visitHideout(listingId)
      if (!result.ok) setError(l('findBetter.theGameIsOffline'))
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setHideoutBusyId(null) }
  }

  const saveListing = async (listingId: string) => {
    if (!bridge?.favorite || savedListingIds.has(listingId)) return
    setSaveBusyId(listingId)
    try {
      await bridge.favorite(listingId)
      setSavedListingIds((current) => new Set(current).add(listingId))
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)) }
    finally { setSaveBusyId(null) }
  }

  const statGroupLabel = (group: PowerStat['group']) => group === 'offence'
    ? l('stats.offence')
    : group === 'defence' ? l('stats.defence')
      : group === 'resource' ? l('common.resources')
        : l('findBetter.mechanics')

  const activeWeightSummary = weights.map(entry => weightLabel(entry, l)).join(' · ')
  const differenceUnavailableMessage = !differenceContext
    ? l('findBetter.buildContextIsUnavailableForDifferenceCalculation')
    : l('findBetter.thisListingIsMissingCandidateItemDataSearch')

  return <main className="fb-dialog">
    <header className="fb-dialog-titlebar">
      <div className="fb-dialog-title"><strong>{l('findBetter.findABetterItem')}</strong><span>{localizedName || l('findBetter.waitingForAnEquippedItem')}{localizedBase ? ` · ${localizedBase}` : ''}{state?.slotName ? ` · ${state.slotName}` : ''}</span></div>
      <div className="fb-dialog-title-meta"><span>{state?.realm === 'cn' ? l('common.cn') : l('common.global')}</span><button title={l('common.close')} onClick={() => void bridge?.hide?.()}><X /></button></div>
    </header>
    <div className="fb-dialog-body">
      <section className="fb-main-area">
        <div className="fb-command-bar">
          <div className="fb-command-summary">
            <div><Coins className="fb-command-coin" aria-hidden="true" /><strong>{l('findBetter.searchWorkspace')}</strong><span>{state?.search ? `${state.search.total} ${l('findBetter.candidateItemsSuffix')}` : l('findBetter.readyToCompareAgainstTheCurrentBuild')}</span></div>
            <small>{weights.length ? activeWeightSummary : l('findBetter.noActiveWeights')}</small>
          </div>
          <div className="fb-command-actions">
            <div className="fb-priority-controls">
              <label className="fb-priority-field"><span><ArrowUpDown />{l('findBetter.sortBy')}</span><select value={sortBy} onChange={(event) => setSortBy(event.target.value as FindBetterSortMode)}>{SORT_MODES.map((mode) => <option key={mode.id} value={mode.id}>{l(mode.label)}</option>)}</select></label>
              <label className="fb-priority-field"><span>{l('findBetter.maxPrice')}</span><div className="fb-inline-input"><input value={maxPrice} onChange={(event) => setMaxPrice(event.target.value)} inputMode="decimal" placeholder="-" /><select value={maxPriceCurrency} onChange={(event) => setMaxPriceCurrency(event.target.value)}><option value="">{l('findBetter.equivalent')}</option>{PRICE_CURRENCY_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label[language]}</option>)}</select></div></label>
            </div>
            <button className={`fb-settings-trigger${settingsOpen ? ' open' : ''}`} aria-expanded={settingsOpen} onClick={() => setSettingsOpen((value) => !value)}><SlidersHorizontal />{l('findBetter.searchSettings')}<small>{weights.length}</small><ChevronDown className={settingsOpen ? 'open' : ''} /></button>
            {state?.search && <button className="fb-secondary" onClick={() => void searchInTradeCenter()}><ExternalLink />{l('common.openInMarket')}</button>}
            <button key={state?.generation ?? 0} className="fb-primary fb-find-better-button" disabled={busy || !leagueId || weights.length === 0 || !state?.draft} onClick={() => { setSettingsOpen(false); void runSearch() }}><Search />{busy ? l('findBetter.calculatingProgress') : l('findBetter.findBetter')}</button>
          </div>
        </div>
        {settingsOpen && <section className="fb-settings-panel">
          <div className="fb-settings-section">
            <header><div><Search /><strong>{l('findBetter.searchConditions')}</strong></div><div className="fb-settings-header-actions"><span>{l('findBetter.infrequentSettings')}</span><button className="fb-weight-launch" onClick={() => setWeightsOpen(true)}><SlidersHorizontal />{l('findBetter.adjustWeights')}<small>{weights.length}</small></button></div></header>
            {!state?.draft ? <div className="fb-empty compact">{l('findBetter.waitingForTheEquippedItemContext')}</div> : <>
              <div className="fb-context-grid"><label><span>{l('findBetter.league')}</span><select value={leagueId} onChange={(event) => setLeagueId(event.target.value)}>{state.leagues.map((league) => <option key={league.id} value={league.id}>{translateGameText(league.text, language)}</option>)}</select></label><label><span>{l('findBetter.listed')}</span><select value={listedStatus} onChange={(event) => setListedStatus(event.target.value as TradeListedStatus)}><option value="securable">{l('findBetter.instantBuyout')}</option><option value="available">{l('findBetter.instantPlusInPerson')}</option><option value="online">{l('findBetter.online')}</option><option value="any">{l('findBetter.any')}</option></select></label></div>
              <div className="fb-option-grid">
                {augmentableSlot && <label><span>{l('findBetter.runeBehavior')}</span><select value={runeBehavior} onChange={(event) => setRuneBehavior(event.target.value as FindBetterAugmentBehavior)}>{(['copy-current', 'keep', 'remove'] as FindBetterAugmentBehavior[]).map((value) => <option key={value} value={value}>{behaviorLabel(value, l)}</option>)}</select></label>}
                {anointableSlot && <label><span>{l('findBetter.anointBehavior')}</span><select value={anointBehavior} onChange={(event) => setAnointBehavior(event.target.value as FindBetterAugmentBehavior)}>{(['copy-current', 'keep', 'remove'] as FindBetterAugmentBehavior[]).map((value) => <option key={value} value={value}>{behaviorLabel(value, l)}</option>)}</select></label>}
                {jewelSlot && !state.draft.unique && <label><span>{l('findBetter.jewelType')}</span><select value={jewelType} onChange={(event) => setJewelType(event.target.value as 'base' | 'radius')}><option value="base">{l('findBetter.baseJewel')}</option><option value="radius">{l('findBetter.radius')}</option></select></label>}
                 <label><span>{l('findBetter.maxItemLevel')}</span><input value={maxLevel} onChange={(event) => setMaxLevel(event.target.value)} inputMode="numeric" placeholder="-" /></label>
                 <label title={l('findBetter.officialTradeApiLimit1To10PagesUpTo10Items')}><span>{l('findBetter.fetchPages')}</span><input type="number" min={FETCH_PAGES_MIN} max={FETCH_PAGES_MAX} step="1" value={fetchPages} onChange={(event) => setFetchPages(clampFetchPages(event.target.value))} /></label>
                 {socketableSlot && <label><span>{l('findBetter.emptySockets')}</span><input value={sockets} onChange={(event) => setSockets(event.target.value)} inputMode="numeric" placeholder="-" /></label>}
                 <div className="fb-check-row">
                   <label className="fb-check"><input type="checkbox" checked={includeCorrupted} onChange={(event) => setIncludeCorrupted(event.target.checked)} /><span>{l('findBetter.corruptedModifiers')}</span></label>
                   <label className="fb-check"><input type="checkbox" checked={includeMirrored} onChange={(event) => setIncludeMirrored(event.target.checked)} /><span>{l('findBetter.mirroredItems')}</span></label>
                   <label className="fb-check"><input type="checkbox" checked={useBaseType} onChange={(event) => setUseBaseType(event.target.checked)} /><span>{l('findBetter.matchCurrentBaseType')}</span></label>
                 </div>
              </div>
              <div className="fb-option-note"><Info />{l('findBetter.candidateScoresAndDifferencesAreCalculated')}</div>
            </>}
          </div>
        </section>}
        {visibleError ? <div className="fb-error">{visibleError}</div> : null}
        <div className="fb-browser-grid">
          <section className="fb-results-pane">
            <header className="fb-results-header"><div><strong>{l('findBetter.candidateItems')}</strong><span>{state?.search ? l('findBetter.fetchedResults', { fetched: fetchedResultCount(state.search), total: state.search.total }) : l('findBetter.runASearchToCompareItems')}</span></div><small>{l('findBetter.selectAnItemToInspectItsFullStatsAndDifference')}</small></header>
            <div className="fb-results-scroll">
              {state?.search && state.listings.length > 0 ? <div className="fb-result-grid">{state.listings.map((listing, index) => <article className={`fb-result-card${selectedListingId === listing.id ? ' selected' : ''}`} key={listing.id}>
                <button className="fb-result-card-main" onClick={() => setSelectedListingId(listing.id)} aria-pressed={selectedListingId === listing.id}>
                  <span className="fb-result-card-rank">{index + 1}</span><span className="fb-result-card-icon">{listing.item.iconUrl ? <img src={listing.item.iconUrl} alt="" /> : <List />}</span>
                  <span className="fb-result-card-copy"><strong>{equipmentItemName(listing.item, language)}</strong><small>{equipmentItemBaseType(listing.item, language)}</small><em>{listing.item.rarity} · {listedTime(listing.listedAt, l)}</em></span>
              <span className="fb-result-card-price"><Coins aria-hidden="true" />{localizedPrice(listing.price, language)}</span>
                  {listing.tradeScore != null && Number.isFinite(listing.tradeScore) && <span className="fb-result-card-score">{l('findBetter.score')} {listing.tradeScore.toFixed(3)}</span>}
                  <span className="fb-result-card-metrics"><span><b>{l('findBetter.weaponDps')}</b>{listing.candidateMetrics?.weaponDps == null ? '--' : formatUiNumber(listing.candidateMetrics.weaponDps, language, { maximumFractionDigits: 1 })}</span><span><b>{listing.candidateMetrics?.dpsMetric === 'CombinedDPS' ? l('findBetter.combinedDps') : l('common.finalDps')}</b>{candidateDelta(listing.candidateMetrics?.fullDpsDelta, listing.candidateMetrics?.fullDpsPercent, language)}</span><span><b>{l('findBetter.finalEhp')}</b>{candidateDelta(listing.candidateMetrics?.totalEhpDelta, listing.candidateMetrics?.totalEhpPercent, language)}</span></span>
                </button>
                <div className="fb-result-card-actions"><button disabled={!listing.hideoutAvailable || hideoutBusyId === listing.id} onClick={() => void visitHideout(listing.id)} title={l('common.visitHideout')}><Home /></button><button disabled={saveBusyId === listing.id || savedListingIds.has(listing.id)} onClick={() => void saveListing(listing.id)} title={savedListingIds.has(listing.id) ? l('findBetter.savedToEquipmentLibrary') : l('findBetter.saveToEquipmentLibrary')}>{savedListingIds.has(listing.id) ? <Check /> : <BookmarkPlus />}</button><button className={selectedListingId === listing.id ? 'active' : ''} onClick={() => setSelectedListingId(listing.id)} title={l('findBetter.viewDetailsAndDifference')}><List /></button></div>
              </article>)}</div> : <div className="fb-results-empty">{busy ? l('findBetter.fetchingCandidateItemsProgress') : state?.search ? l('findBetter.noCandidatesOnThisPage') : l('findBetter.searchResultsWillAppearHere')}</div>}
            </div>
            {state?.search && <footer className="fb-results-footer"><button disabled={state.search.page <= 1 || busy} onClick={() => void bridge?.fetchPage?.(state.search!.page - 1)}><ChevronLeft /></button><span>{state.search.page} / {state.search.pageCount}</span><button disabled={state.search.page >= state.search.pageCount || busy} onClick={() => void bridge?.fetchPage?.(state.search!.page + 1)}><ChevronRight /></button></footer>}
          </section>
          <aside className="fb-detail-column">
            {selectedListing ? <section className="fb-selected-detail"><header><div><strong>{l('findBetter.itemDetailsAndDifference')}</strong><span>{selectedListing.seller.accountName || l('common.unknownSeller')} · {selectedListing.seller.status} · {localizedPrice(selectedListing.price, language)}</span></div><button onClick={() => setSelectedListingId(null)} title={l('findBetter.clearSelection')}><X /></button></header><EquipmentItemInspector view={selectedListing.item} language={language} sourceLabels={[l('findBetter.marketListing')]} price={selectedListing.price && localizedPrice(selectedListing.price, language)} showQuickNavigation footer={differenceContext && selectedListing.raw ? <EquipmentDifferenceTooltip context={differenceContext} candidate={{ raw: selectedListing.raw, source: 'market-listing', runeBehavior: comparisonRuneBehavior, anointBehavior: comparisonAnointBehavior }} language={language} sourceSlotName={state?.slotName} slotOnlyTooltips={true} /> : <div className="fb-no-difference">{differenceUnavailableMessage}</div>} /></section> : <div className="fb-detail-empty"><List /><strong>{l('findBetter.selectACandidateItem')}</strong><span>{l('findBetter.itsFullModifiersAndThePoB2DifferenceWillStay')}</span></div>}
          </aside>
        </div>
        {weightsOpen && <div className="fb-weight-overlay" role="presentation" onMouseDown={() => setWeightsOpen(false)}>
          <section className="fb-weight-modal" role="dialog" aria-modal="true" aria-label={l('findBetter.adjustSearchWeights')} onMouseDown={(event) => event.stopPropagation()}>
            <header><div><SlidersHorizontal /><strong>{l('findBetter.adjustSearchWeights')}</strong><small>{l('findBetter.usedToRankCandidateItemsLocally')}</small></div><button onClick={() => setWeightsOpen(false)} title={l('common.close')}><X /></button></header>
            <div className="fb-weight-modal-summary"><span>{l('findBetter.activeStats')}</span><b>{weights.length}</b><small>{activeWeightSummary || l('findBetter.noActiveStats')}</small></div>
            <div className="fb-weight-modal-list">{(['offence', 'defence', 'resource', 'mechanic'] as PowerStat['group'][]).map((group) => <section key={group}><h4>{statGroupLabel(group)}</h4>{POWER_STATS.filter((stat) => stat.group === group).map((stat) => <label className="fb-weight-row" key={stat.stat}><span>{l(stat.labelKey)}</span><input type="range" min="0" max="1" step=".01" value={weightFor(stat.stat)} onChange={(event) => setWeight(stat, Number(event.target.value))} /><output>{weightFor(stat.stat) ? weightFor(stat.stat).toFixed(2) : l('findBetter.off')}</output></label>)}</section>)}</div>
            <footer><button className="fb-weight-reset" onClick={() => setWeights(DEFAULT_WEIGHTS.map((entry) => ({ ...entry })))}><RefreshCw />{l('findBetter.resetDefaults')}</button><button className="fb-primary" onClick={() => setWeightsOpen(false)}>{l('common.done')}</button></footer>
          </section>
        </div>}
      </section>
    </div>
  </main>
}
