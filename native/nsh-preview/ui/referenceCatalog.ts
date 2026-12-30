import { DEFAULT_REFERENCE_SITES } from '@/engine/referenceSites'
import type { ReferenceSiteConfig } from '@/types/reference'
import type { DesktopMessageKey, Translate } from '@/i18n/desktop'

export type ReferenceCategory = 'builds' | 'database' | 'trade' | 'tools' | 'official' | 'custom'
export type ReferenceCategoryFilter = 'all' | 'favorites' | ReferenceCategory

interface SiteMeta {
  category: ReferenceCategory
  icon: string
  label?: DesktopMessageKey
  description: DesktopMessageKey
}

export const referenceCategories: Readonly<Record<ReferenceCategory, DesktopMessageKey>> = {
  builds: 'toolbar.builds',
  database: 'reference.category.database',
  trade: 'reference.category.trade',
  tools: 'reference.category.tools',
  official: 'reference.category.official',
  custom: 'reference.category.custom',
}

const catalog: Readonly<Record<string, SiteMeta>> = {
  ninja: {
    category: 'builds', icon: 'BookOpen', label: 'reference.ninja.label',
    description: 'reference.ninja.description',
  },
  poe2db: {
    category: 'database', icon: 'Globe2', label: 'reference.poe2db.label',
    description: 'reference.poe2db.description',
  },
  'poe-ninja': {
    category: 'builds', icon: 'BookOpen', label: 'reference.poeNinja.label',
    description: 'reference.poeNinja.description',
  },
  trade: {
    category: 'trade', icon: 'Store', label: 'reference.trade.label',
    description: 'reference.trade.description',
  },
  qiandao: {
    category: 'trade', icon: 'Store', label: 'reference.qiandao.label',
    description: 'reference.qiandao.description',
  },
  baicai: {
    category: 'tools', icon: 'ShieldCheck', label: 'reference.baicai.label',
    description: 'reference.baicai.description',
  },
  wiki: {
    category: 'database', icon: 'BookOpen', label: 'reference.wiki.label',
    description: 'reference.wiki.description',
  },
  craft: {
    category: 'tools', icon: 'SlidersHorizontal', label: 'reference.craft.label',
    description: 'reference.craft.description',
  },
  filterblade: {
    category: 'tools', icon: 'ListFilter', label: 'reference.filterblade.label',
    description: 'reference.filterblade.description',
  },
  pobr: {
    category: 'builds', icon: 'Layers', label: 'reference.pobr.label',
    description: 'reference.pobr.description',
  },
  skills: {
    category: 'database', icon: 'Globe2', label: 'reference.skills.label',
    description: 'reference.skills.description',
  },
  storyguide: {
    category: 'tools', icon: 'BookOpen', label: 'reference.storyguide.label',
    description: 'reference.storyguide.description',
  },
  official: {
    category: 'official', icon: 'Globe2', label: 'reference.official.label',
    description: 'reference.official.description',
  },
  'official-patch-notes': {
    category: 'official', icon: 'BookOpen', label: 'reference.officialPatchNotes.label',
    description: 'reference.officialPatchNotes.description',
  },
  'cn-official': {
    category: 'official', icon: 'Store', label: 'reference.cnOfficial.label',
    description: 'reference.cnOfficial.description',
  },
}

export function referenceSiteMeta(site: ReferenceSiteConfig): SiteMeta {
  const known = catalog[site.id]
  return known ? { ...known, category: site.category ?? known.category } : {
    category: site.category ?? 'custom', icon: 'Globe2',
    description: 'reference.customDescription',
  }
}

export function referenceSiteLabel(site: ReferenceSiteConfig, t: Translate): string {
  const original = DEFAULT_REFERENCE_SITES.find(item => item.id === site.id)
  const key = catalog[site.id]?.label
  return site.builtIn && site.name === original?.name && key ? t(key) : site.name
}

export function filterReferenceSites(sites: readonly ReferenceSiteConfig[], category: ReferenceCategoryFilter, query: string, t: Translate): ReferenceSiteConfig[] {
  const needle = query.trim().toLocaleLowerCase()
  return sites.filter(site => {
    const meta = referenceSiteMeta(site)
    if (category === 'favorites' && !site.favorite) return false
    if (category !== 'all' && category !== 'favorites' && meta.category !== category) return false
    return !needle || [site.name, site.url, referenceSiteLabel(site, t), meta.label && t(meta.label),
      t(meta.description), t(referenceCategories[meta.category])].join('\n').toLocaleLowerCase().includes(needle)
  }).sort((left, right) => Number(Boolean(right.favorite)) - Number(Boolean(left.favorite)))
}
