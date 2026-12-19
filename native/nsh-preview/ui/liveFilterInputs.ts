import { cleanup, effect, host, signal } from 'nsh'
import { currencyMarketSnapshotFreshUntil, isCurrencyMarketSnapshot, isFreshCurrencyMarketSnapshot } from '@/engine/currencyMarketSnapshot'
import { inspectBaseline } from '@/engine/filterPlanBaseline'
import { planNeedsPrices, validateFilterPlan } from '@/engine/filterPlanConfig'
import { defaultFilterPlan, isLegacyDefaultPlan } from '@/engine/filterPlanDefaults'
import { FILTER_CUSTOM_SOUND_INSTALL_UNSUPPORTED, freezeInheritedFilterEffects, generateLiveFilterPreview, hasInheritedFilterEffects, validateLiveFilterBase } from '@/engine/filterPlanPreview'
import type { Language } from '@/i18n/translationLoader'
import type { CurrencyMarketSnapshot } from '@/types/currencyMarket'
import type { FilterPlan, FilterPlanItem, FilterPlanPreview } from '@/types/filterPlan'
import type { MarketRealm } from '@/types/market'
import type { Translate } from './editors'
import { buildNativeFilterCatalog, syncNativeFilterPlan, type FilterCatalogData } from './liveFilterCatalog'

export interface FilterInputs { plan: FilterPlan | null; base: string | null; baseError: string | null; quote: unknown; fingerprint: string; local: boolean }
export interface FilterBaseFile { name: string; text: string }
export type FilterPreviewResult = ReturnType<typeof generateLiveFilterPreview> & { baseName: string | null; quoteSource: string | null }

export function freshFilterQuote(quote: unknown, realm: MarketRealm, league: string) {
  return isCurrencyMarketSnapshot(quote, realm) && quote.leagueId === league && isFreshCurrencyMarketSnapshot(quote) ? quote : undefined
}

export function readCachedFilterQuote(realm: MarketRealm, league: string) {
  return host.call<unknown>('liveFilter.cachedQuote', { realm, league })
}

export function createLiveFilterEditorQuote(scope: () => { realm: MarketRealm; league: string } | undefined, revision: () => number) {
  const quote = signal<CurrencyMarketSnapshot | undefined>(undefined)
  effect(() => {
    const current = scope()
    quote.set(undefined)
    if (!current?.league) return
    revision()
    const { realm, league } = current
    let active = true
    // League names in a new draft can change with each keystroke.
    let timer = setTimeout(() => void read(), 150)
    async function read() {
      const cached = await readCachedFilterQuote(realm, league).catch(() => null)
      if (!active) return
      const snapshot = freshFilterQuote(cached, realm, league)
      quote.set(snapshot)
      if (snapshot) {
        const remaining = currencyMarketSnapshotFreshUntil(snapshot) - Date.now()
        timer = setTimeout(() => {
          quote.set(undefined)
          // The other cache can still be usable when the selected snapshot expires.
          void read()
        }, Math.min(0x7fffffff, Math.max(0, remaining)))
      }
    }
    cleanup(() => { active = false; clearTimeout(timer) })
  })
  return quote
}

export function compileFilterPreview(plan: FilterPlan, catalog: FilterPlanItem[], scope: { realm: MarketRealm; league: string },
  input: { base: string | null; baseName: string | null; baseError?: string | null; quote: unknown; pricedQuotesOnly?: boolean }, t: Translate) {
  plan = syncNativeFilterPlan(plan, catalog)
  if (!plan.standalone && input.base === null) {
    throw new Error(input.baseError ?? t('Choose a base filter first.', '请先选择基础过滤器。', '請先選擇基礎篩選器。', '기본 필터를 먼저 선택하세요.'))
  }
  const base = plan.standalone || input.base === null ? undefined : validateLiveFilterBase(input.base)
  const priced = planNeedsPrices(plan)
  const snapshot = !input.pricedQuotesOnly || priced ? freshFilterQuote(input.quote, scope.realm, scope.league) : undefined
  if (priced && !snapshot) {
    throw new Error(t('Use Refresh quotes from the plan library, then retry.', '请回到方案库，用「刷新行情」获取此方案赛季的报价后重试。', '請回到方案庫，用「重新整理行情」更新此方案賽季的報價後再試。', '계획 목록에서 시세를 새로 고친 후 다시 시도하세요.'))
  }
  const result: FilterPreviewResult = {
    ...generateLiveFilterPreview(plan, catalog, base, snapshot),
    baseName: base === undefined ? null : input.baseName,
    quoteSource: snapshot?.sourceLabel ?? null,
  }
  return { result, priced }
}

export async function pickFilterBase() {
  const base = await host.call<FilterBaseFile | null>('liveFilter.pickBase', null, { timeout: 0 })
  if (base) validateLiveFilterBase(base.text)
  return base
}

export function filterWriteBlockers(preview: FilterPlanPreview): string[] {
  // NSH's native installer and refresher validate the sound dependencies themselves.
  return preview.unsafe.filter(message => !preview.sounds.length || message !== FILTER_CUSTOM_SOUND_INSTALL_UNSUPPORTED)
}

const filterCatalogData = new Map<Language, Promise<FilterCatalogData>>()

export async function readFilterCatalog(language: Language, quote?: CurrencyMarketSnapshot) {
  let pending = filterCatalogData.get(language)
  if (!pending) {
    pending = host.call<FilterCatalogData>('liveFilter.catalog', { language })
    filterCatalogData.set(language, pending)
    pending.catch(() => { if (filterCatalogData.get(language) === pending) filterCatalogData.delete(language) })
  }
  const data = await pending
  return buildNativeFilterCatalog(data, language, quote)
}

export function readFilterPlan(input: FilterInputs, catalog: FilterPlanItem[]): FilterPlan {
  if (input.local) return syncNativeFilterPlan(validateFilterPlan(input.plan), catalog)
  let rules = input.plan
  if (!rules || isLegacyDefaultPlan(rules)) rules = defaultFilterPlan(catalog)
  if (hasInheritedFilterEffects(rules)) {
    let styles
    try { styles = input.base ? inspectBaseline(input.base, catalog).styles : undefined } catch { /* Retain saved effects. */ }
    rules = freezeInheritedFilterEffects(rules, styles)
  }
  return syncNativeFilterPlan(validateFilterPlan(rules), catalog)
}
