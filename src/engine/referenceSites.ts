import type { ReferenceCategory, ReferenceSiteConfig } from '@/types/reference'

const NEW_REFERENCE_SITES: readonly ReferenceSiteConfig[] = [
  { id: 'qiandao', name: '千岛', url: 'https://qiandao.com/currency/currency-zone?islandId=301000', builtIn: true, category: 'trade' },
  { id: 'baicai', name: '白菜', url: 'https://www.poe2ggg.com/?lang=cn', builtIn: true, category: 'tools' },
]

export const DEFAULT_REFERENCE_SITES: readonly ReferenceSiteConfig[] = [
  { id: 'ninja', name: 'Ninja builds', url: 'https://ninja.710421059.xyz/poe2/builds', builtIn: true, category: 'builds' },
  { id: 'poe2db', name: 'PoE2DB', url: 'https://poe2db.tw/cn/', builtIn: true, category: 'database' },
  { id: 'poe-ninja', name: 'poe.ninja', url: 'https://poe.ninja/poe2/builds', builtIn: true, category: 'builds' },
  { id: 'trade', name: 'Official Trade', url: 'https://www.pathofexile.com/trade2', builtIn: true, category: 'trade' },
  { id: 'wiki', name: 'PoE2 Wiki', url: 'https://www.poe2wiki.net/wiki/Path_of_Exile_2_Wiki', builtIn: true, category: 'database' },
  { id: 'craft', name: 'Craft of Exile', url: 'https://www.craftofexile.com/?game=poe2', builtIn: true, category: 'tools' },
  { id: 'filterblade', name: 'FilterBlade', url: 'https://www.filterblade.xyz/?game=Poe2', builtIn: true, category: 'tools' },
  { id: 'skills', name: 'POE2 Skills', url: 'https://poe2skills.com/skill', builtIn: true, category: 'database' },
  { id: 'storyguide', name: 'Poe2Storyguide', url: 'https://liazr.github.io/Poe2Storyguide/', builtIn: true, category: 'tools' },
  { id: 'official', name: 'Path of Exile 2', url: 'https://pathofexile2.com/en', builtIn: true, category: 'official' },
  { id: 'official-patch-notes', name: '官方补丁', url: 'https://pathofexile2.com/community/patch-notes', builtIn: true, category: 'official' },
  { id: 'cn-official', name: 'PoE2 国服官网', url: 'https://poe2.qq.com/main.shtml', builtIn: true, category: 'official' },
  ...NEW_REFERENCE_SITES,
]

const REFERENCE_SITES_STORAGE_KEY = 'superpoe-reference-sites'
const REFERENCE_AUTO_UPDATE_STORAGE_KEY = 'superpoe-reference-auto-update'
const REFERENCE_FAVORITES_STORAGE_KEY = 'superpoe-reference-favorites'
const REFERENCE_SITES_VERSION = 1
const MAX_REFERENCE_SITES = 24 + NEW_REFERENCE_SITES.length
const MAX_REFERENCE_SITE_NAME_LENGTH = 80
const MAX_REFERENCE_SITE_URL_LENGTH = 2_048

interface SettingsStorage {
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
}

export function isValidReferenceSiteUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > MAX_REFERENCE_SITE_URL_LENGTH) return false
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' && Boolean(url.hostname)
  } catch {
    return false
  }
}

const REFERENCE_CATEGORIES: readonly ReferenceCategory[] = ['builds', 'database', 'trade', 'tools', 'official', 'custom']

function isReferenceCategory(value: unknown): value is ReferenceCategory {
  return typeof value === 'string' && REFERENCE_CATEGORIES.includes(value as ReferenceCategory)
}

function defaultCategoryForSite(id: string): ReferenceCategory {
  return DEFAULT_REFERENCE_SITES.find(site => site.id === id)?.category ?? 'custom'
}

export function normalizeReferenceSite(value: unknown): ReferenceSiteConfig | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Partial<ReferenceSiteConfig>
  const id = typeof candidate.id === 'string' ? candidate.id.trim().slice(0, 64) : ''
  const name = typeof candidate.name === 'string' ? candidate.name.trim().slice(0, MAX_REFERENCE_SITE_NAME_LENGTH) : ''
  const url = typeof candidate.url === 'string' ? candidate.url.trim() : ''
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) || !name || !isValidReferenceSiteUrl(url)) return null
  const category = isReferenceCategory(candidate.category) ? candidate.category : defaultCategoryForSite(id)
  return { id, name, url, category, ...(candidate.builtIn === true ? { builtIn: true } : {}) }
}

export function normalizeReferenceSites(value: unknown): ReferenceSiteConfig[] {
  if (!Array.isArray(value)) return DEFAULT_REFERENCE_SITES.map((site) => ({ ...site }))
  const sites: ReferenceSiteConfig[] = []
  const ids = new Set<string>()
  for (const entry of value) {
    const site = normalizeReferenceSite(entry)
    if (!site || ids.has(site.id)) continue
    ids.add(site.id)
    sites.push(site)
    if (sites.length >= MAX_REFERENCE_SITES) break
  }
  return sites.length > 0 ? sites : DEFAULT_REFERENCE_SITES.map((site) => ({ ...site }))
}

export function loadReferenceSites(storage: SettingsStorage | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): ReferenceSiteConfig[] {
  if (!storage) return DEFAULT_REFERENCE_SITES.map((site) => ({ ...site }))
  try {
    const raw = storage.getItem(REFERENCE_SITES_STORAGE_KEY)
    if (!raw) return DEFAULT_REFERENCE_SITES.map((site) => ({ ...site }))
    const stored = JSON.parse(raw)
    const isCurrent = stored?.version === REFERENCE_SITES_VERSION && Array.isArray(stored.sites)
    const sites = normalizeReferenceSites(isCurrent ? stored.sites : stored).filter(site => !(site.id === 'pobr' && site.builtIn === true))
    if (sites.length === 0) return DEFAULT_REFERENCE_SITES.map((site) => ({ ...site }))
    if (isCurrent) return sites
    const isLegacyDefaultPair = sites.length === 2
      && sites[0]?.id === 'ninja' && sites[0]?.url === 'https://ninja.710421059.xyz/poe2/builds'
      && sites[1]?.id === 'poe2db' && sites[1]?.url === 'https://poe2db.tw/cn/'
    if (isLegacyDefaultPair) {
      const defaults = DEFAULT_REFERENCE_SITES.map(site => ({ ...site }))
      saveReferenceSites(defaults, storage)
      return defaults
    }
    const additions = NEW_REFERENCE_SITES.filter(defaultSite => !sites.some(site => (
      site.id === defaultSite.id || new URL(site.url).href === defaultSite.url
    )))
    const migrated = normalizeReferenceSites([...sites, ...additions])
    saveReferenceSites(migrated, storage)
    return migrated
  } catch {
    return DEFAULT_REFERENCE_SITES.map((site) => ({ ...site }))
  }
}

export function saveReferenceSites(sites: readonly ReferenceSiteConfig[], storage: SettingsStorage | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): void {
  if (!storage) return
  try {
    storage.setItem(REFERENCE_SITES_STORAGE_KEY, JSON.stringify({ version: REFERENCE_SITES_VERSION, sites: normalizeReferenceSites(sites) }))
  } catch {
    // Keep the in-memory list usable when persistent storage is unavailable.
  }
}

function normalizeReferenceFavoriteIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const favorites: string[] = []
  const ids = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const id = entry.trim().slice(0, 64)
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(id) || ids.has(id)) continue
    ids.add(id)
    favorites.push(id)
  }
  return favorites
}

export function loadReferenceFavorites(storage: SettingsStorage | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): string[] {
  if (!storage) return []
  try {
    return normalizeReferenceFavoriteIds(JSON.parse(storage.getItem(REFERENCE_FAVORITES_STORAGE_KEY) || 'null'))
  } catch {
    return []
  }
}

export function saveReferenceFavorites(favorites: readonly string[], storage: SettingsStorage | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): void {
  if (!storage) return
  try {
    storage.setItem(REFERENCE_FAVORITES_STORAGE_KEY, JSON.stringify(normalizeReferenceFavoriteIds(favorites)))
  } catch {
    // Keep the in-memory favorites usable when persistent storage is unavailable.
  }
}

export function createReferenceSiteId(existing: readonly ReferenceSiteConfig[]): string {
  const ids = new Set(existing.map((site) => site.id))
  let candidate = ''
  do {
    candidate = `site-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  } while (ids.has(candidate))
  return candidate.slice(0, 64)
}

export function loadReferenceAutoUpdate(storage: SettingsStorage | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): boolean {
  if (!storage) return false
  try {
    return storage.getItem(REFERENCE_AUTO_UPDATE_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

export function saveReferenceAutoUpdate(enabled: boolean, storage: SettingsStorage | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): void {
  if (!storage) return
  try {
    storage.setItem(REFERENCE_AUTO_UPDATE_STORAGE_KEY, enabled ? 'true' : 'false')
  } catch {
    // Keep the in-memory toggle usable when persistent storage is unavailable.
  }
}

export const REFERENCE_SITE_LIMITS = {
  maxNameLength: MAX_REFERENCE_SITE_NAME_LENGTH,
  maxUrlLength: MAX_REFERENCE_SITE_URL_LENGTH,
  maxSites: MAX_REFERENCE_SITES,
} as const
