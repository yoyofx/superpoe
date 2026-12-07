import { host } from 'nsh'
import { inspectBaseline } from '@/engine/filterPlanBaseline'
import { validateFilterPlan } from '@/engine/filterPlanConfig'
import { defaultFilterPlan, isLegacyDefaultPlan } from '@/engine/filterPlanDefaults'
import { FILTER_CUSTOM_SOUND_INSTALL_UNSUPPORTED, freezeInheritedFilterEffects, hasInheritedFilterEffects, validateLiveFilterBase } from '@/engine/filterPlanPreview'
import { buildFilterPlanCatalog } from '@/engine/liveFilter'
import type { Language } from '@/i18n/translationLoader'
import type { FilterPlan, FilterPlanItem, FilterPlanPreview } from '@/types/filterPlan'

export interface FilterInputs { plan: FilterPlan | null; base: string | null; baseError: string | null; quote: unknown; fingerprint: string; local: boolean }
export interface FilterBaseFile { name: string; text: string }

export async function pickFilterBase() {
  const base = await host.call<FilterBaseFile | null>('liveFilter.pickBase', null, { timeout: 0 })
  if (base) validateLiveFilterBase(base.text)
  return base
}

export function filterWriteBlockers(preview: FilterPlanPreview): string[] {
  // NSH's native installer and refresher validate the sound dependencies themselves.
  return preview.unsafe.filter(message => !preview.sounds.length || message !== FILTER_CUSTOM_SOUND_INSTALL_UNSUPPORTED)
}

export async function readFilterCatalog(language: Language) {
  const data = await host.call<{ english: string; localized: string | null }>('liveFilter.catalog', { language })
  const english = JSON.parse(data.english.replace(/^\uFEFF/, ''))
  return buildFilterPlanCatalog(english, data.localized ? JSON.parse(data.localized.replace(/^\uFEFF/, '')) : english)
}

export function readFilterPlan(input: FilterInputs, catalog: FilterPlanItem[]): FilterPlan {
  if (input.local) return validateFilterPlan(input.plan)
  let rules = input.plan
  if (!rules || isLegacyDefaultPlan(rules)) rules = defaultFilterPlan(catalog)
  if (hasInheritedFilterEffects(rules)) {
    let styles
    try { styles = input.base ? inspectBaseline(input.base, catalog).styles : undefined } catch { /* Retain saved effects. */ }
    rules = freezeInheritedFilterEffects(rules, styles)
  }
  return validateFilterPlan(rules)
}
