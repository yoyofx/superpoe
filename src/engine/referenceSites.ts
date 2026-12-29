import type { ReferenceCategory, ReferenceSiteConfig } from '@/types/reference'
import defaults from './referenceSites.defaults.json'

export const DEFAULT_REFERENCE_SITES: readonly ReferenceSiteConfig[] = defaults as ReferenceSiteConfig[]

const REFERENCE_SITES_STORAGE_KEY = 'superpoe-reference-sites'
const REFERENCE_DEFAULTS_VERSION_KEY = 'superpoe-reference-defaults-version'
const REFERENCE_AUTO_UPDATE_STORAGE_KEY = 'superpoe-reference-auto-update'
const REFERENCE_FAVORITES_STORAGE_KEY = 'superpoe-reference-favorites'
const REFERENCE_SITES_VERSION = 1
const NEW_REFERENCE_SITES = DEFAULT_REFERENCE_SITES.filter(site => site.id === 'qiandao' || site.id === 'baicai')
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

export function parseReferenceSites(raw: string) {
  const value = JSON.parse(raw)
  if (Array.isArray(value)) return { sites: value, legacy: true }
  if (value?.version !== REFERENCE_SITES_VERSION || !Array.isArray(value.sites)) throw new Error('Invalid reference sites')
  return { sites: value.sites, legacy: false }
}

export function serializeReferenceSites(sites: readonly ReferenceSiteConfig[]): string {
  return JSON.stringify({ version: REFERENCE_SITES_VERSION, sites })
}

export function hasReferenceSiteUrl(sites: readonly ReferenceSiteConfig[], url: string, exceptId?: string | null): boolean {
  const href = new URL(url).href.toLowerCase()
  return sites.some(site => site.id !== exceptId && new URL(site.url).href.toLowerCase() === href)
}

export function loadReferenceSites(storage: SettingsStorage | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): ReferenceSiteConfig[] {
  if (!storage) return DEFAULT_REFERENCE_SITES.map((site) => ({ ...site }))
  try {
    const raw = storage.getItem(REFERENCE_SITES_STORAGE_KEY)
    if (!raw) return DEFAULT_REFERENCE_SITES.map((site) => ({ ...site }))
    const stored = parseReferenceSites(raw)
    const sites = normalizeReferenceSites(stored.sites)
    if (!stored.legacy) return sites
    const isLegacyDefaultPair = sites.length === 2 && sites.every((site, index) => {
      const original = DEFAULT_REFERENCE_SITES[index]
      return original?.id === site.id && original.name === site.name && original.url === site.url
        && original.category === site.category && site.builtIn === true
    })
    if (isLegacyDefaultPair && storage.getItem(REFERENCE_DEFAULTS_VERSION_KEY) !== '2') {
      sites.push(...DEFAULT_REFERENCE_SITES.slice(2).map(site => ({ ...site })))
    } else {
      for (const site of NEW_REFERENCE_SITES) {
        if (sites.length >= MAX_REFERENCE_SITES) break
        if (!sites.some(entry => entry.id === site.id) && !hasReferenceSiteUrl(sites, site.url)) sites.push({ ...site })
      }
    }
    persistReferenceSites(sites, storage)
    return sites
  } catch {
    return DEFAULT_REFERENCE_SITES.map((site) => ({ ...site }))
  }
}

function persistReferenceSites(sites: readonly ReferenceSiteConfig[], storage: SettingsStorage): void {
  try {
    storage.setItem(REFERENCE_SITES_STORAGE_KEY, serializeReferenceSites(sites))
  } catch {
    // Keep the in-memory list usable when persistent storage is unavailable.
  }
}

export function saveReferenceSites(sites: readonly ReferenceSiteConfig[], storage: SettingsStorage | undefined = typeof localStorage === 'undefined' ? undefined : localStorage): void {
  if (storage) persistReferenceSites(normalizeReferenceSites(sites), storage)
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
