import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Gamepad2,
  Globe2,
  GripHorizontal,
  House,
  Layers3,
  LoaderCircle,
  MonitorPlay,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  Store,
  Trash2,
  X,
} from 'lucide-react'

import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { GlobalNavigation } from '@/components/GlobalNavigation'
import {
  createReferenceSiteId,
  DEFAULT_REFERENCE_SITES,
  hasReferenceSiteUrl,
  isValidReferenceSiteUrl,
  loadReferenceAutoUpdate,
  loadReferenceFavorites,
  loadReferenceSites,
  normalizeReferenceSite,
  REFERENCE_SITE_LIMITS,
  saveReferenceAutoUpdate,
  saveReferenceFavorites,
  saveReferenceSites,
} from '@/engine/referenceSites'
import { desktopMessages, type DesktopMessageKey } from '@/i18n/desktop'
import type { Language } from '@/i18n/uiLocale'
import { useTranslation } from '@/i18n/useTranslation'
import type {
  ReferenceBrowserState,
  ReferenceCategory,
  ReferenceNavigationCommand,
  ReferencePoeNinjaImportEvent,
  ReferenceSiteConfig,
  ReferenceSiteId,
  ReferenceTabState,
} from '@/types/reference'
import './referenceBrowser.css'

interface ReferencePageProps {
  suspended: boolean
  initialSite?: ReferenceSiteId | null
  onSettings: () => void
  onCommunity: () => void
  onBack: () => void
  overlayWindow?: boolean
  active?: boolean
  openRequestId?: number
}

type CategoryFilter = 'all' | 'favorites' | ReferenceCategory

export interface SiteCatalogEntry {
  category: ReferenceCategory
  icon: typeof BookOpen
  label?: DesktopMessageKey
  description: DesktopMessageKey
}

const HOME_TAB_FALLBACK: ReferenceTabState = {
  id: 'home',
  kind: 'home',
  siteId: null,
  siteName: '',
  url: '',
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  connectionStatus: 'idle',
}

const EMPTY_STATE: ReferenceBrowserState = {
  activeTabId: 'home',
  tabs: [HOME_TAB_FALLBACK],
}

type ImportPhase = 'idle' | 'requesting' | 'importing' | 'success' | 'error'

export const SITE_CATALOG: Record<string, SiteCatalogEntry> = {
  ninja: {
    category: 'builds',
    icon: BookOpen,
    label: 'reference.ninja.label',
    description: 'reference.ninja.importGuide',
  },
  poe2db: {
    category: 'database',
    icon: Globe2,
    label: 'reference.poe2db.label',
    description: 'reference.poe2db.description',
  },
  'poe-ninja': {
    category: 'builds',
    icon: BookOpen,
    label: 'reference.poeNinja.label',
    description: 'reference.poeNinja.officialDescription',
  },
  trade: {
    category: 'trade',
    icon: Store,
    label: 'reference.trade.label',
    description: 'reference.trade.description',
  },
  qiandao: {
    category: 'trade',
    icon: Store,
    label: 'reference.qiandao.label',
    description: 'reference.qiandao.description',
  },
  baicai: {
    category: 'tools',
    icon: ShieldCheck,
    label: 'reference.baicai.label',
    description: 'reference.baicai.description',
  },
  wiki: {
    category: 'database',
    icon: BookOpen,
    label: 'reference.wiki.label',
    description: 'reference.wiki.description',
  },
  craft: {
    category: 'tools',
    icon: ShieldCheck,
    label: 'reference.craft.label',
    description: 'reference.craft.description',
  },
  filterblade: {
    category: 'tools',
    icon: Layers3,
    label: 'reference.filterblade.label',
    description: 'reference.filterblade.description',
  },
  skills: {
    category: 'database',
    icon: Globe2,
    label: 'reference.skills.label',
    description: 'reference.skills.description',
  },
  storyguide: {
    category: 'tools',
    icon: MonitorPlay,
    label: 'reference.storyguide.label',
    description: 'reference.storyguide.description',
  },
  official: {
    category: 'official',
    icon: ShieldCheck,
    label: 'reference.official.label',
    description: 'reference.official.description',
  },
  'cn-official': {
    category: 'official',
    icon: Store,
    label: 'reference.cnOfficial.label',
    description: 'reference.cnOfficial.description',
  },
}

export const CATEGORY_META: Record<ReferenceCategory, { icon: typeof BookOpen; label: DesktopMessageKey }> = {
  builds: { icon: Gamepad2, label: 'toolbar.builds' },
  database: { icon: BookOpen, label: 'reference.category.database' },
  trade: { icon: Store, label: 'reference.category.trade' },
  tools: { icon: ShieldCheck, label: 'reference.category.tools' },
  official: { icon: Globe2, label: 'reference.category.official' },
  custom: { icon: Globe2, label: 'reference.category.custom' },
}

export function siteMeta(site: ReferenceSiteConfig): SiteCatalogEntry {
  const catalogEntry = SITE_CATALOG[site.id]
  if (catalogEntry && (!site.category || site.category === catalogEntry.category)) return catalogEntry
  const category = site.category ?? 'custom'
  const categoryMeta = CATEGORY_META[category]
  return {
    category,
    icon: categoryMeta.icon,
    description: 'reference.customDescription',
  }
}

export function siteLabel(site: ReferenceSiteConfig, lang: Language): string {
  const meta = SITE_CATALOG[site.id]
  const defaultSite = DEFAULT_REFERENCE_SITES.find(entry => entry.id === site.id)
  return meta?.label && site.builtIn && site.name === defaultSite?.name ? desktopMessages[meta.label][lang] : site.name
}

export function displayHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return url
  }
}

function displayOrigin(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '')
  } catch {
    return ''
  }
}

function isPoeNinjaCharacterUrl(value: string): boolean {
  try {
    const segments = new URL(value).pathname.split('/').filter(Boolean)
    const hasPassiveTreeSuffix = segments.length === 7 && segments[6] === 'passive-tree'
    const isProfileCharacter = (segments.length === 6 || hasPassiveTreeSuffix)
      && segments[0] === 'poe2' && segments[1] === 'profile' && segments[4] === 'character'
    const isBuildCharacter = (segments.length === 6 || hasPassiveTreeSuffix)
      && segments[0] === 'poe2' && segments[1] === 'builds' && segments[3] === 'character'
    return isProfileCharacter || isBuildCharacter
  } catch {
    return false
  }
}

function siteForTab(tab: ReferenceTabState, sites: readonly ReferenceSiteConfig[]): ReferenceSiteConfig | null {
  if (tab.kind !== 'site') return null
  return sites.find(site => site.id === tab.siteId)
    ?? (tab.url || tab.siteName ? { id: tab.siteId || `tab-${tab.id}`, name: tab.siteName || displayOrigin(tab.url), url: tab.url } : null)
}

function openInExternalBrowser(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer')
}

const REFERENCE_TAB_COLORS = ['#a58bdb', '#d08d62', '#5ea6b5', '#b3a34f', '#c87894', '#70a779', '#bd8dbd', '#8aa7c9'] as const

function referenceTabColor(id: string): string {
  let hash = 0
  for (let index = 0; index < id.length; index += 1) hash = ((hash << 5) - hash + id.charCodeAt(index)) | 0
  return REFERENCE_TAB_COLORS[Math.abs(hash) % REFERENCE_TAB_COLORS.length]
}

export function ReferencePage({ suspended, initialSite, onSettings, onCommunity, onBack, overlayWindow = false, active = true, openRequestId = 0 }: ReferencePageProps) {
  const { lang, t: l } = useTranslation()
  const bridge = window.pob2Reference
  const hostRef = useRef<HTMLDivElement>(null)
  const activatedRef = useRef(false)
  const timersRef = useRef<number[]>([])
  const [sites, setSites] = useState<ReferenceSiteConfig[]>(() => loadReferenceSites())
  const [favorites, setFavorites] = useState<string[]>(() => loadReferenceFavorites())
  const [browserState, setBrowserState] = useState<ReferenceBrowserState>(EMPTY_STATE)
  const [browserError, setBrowserError] = useState<string | null>(null)
  const [overlayOpacity, setOverlayOpacity] = useState(1)
  const [autoUpdate, setAutoUpdate] = useState(() => loadReferenceAutoUpdate())
  const [openingSiteId, setOpeningSiteId] = useState<ReferenceSiteId | null>(null)
  const [importPhase, setImportPhase] = useState<ImportPhase>('idle')
  const [importProgress, setImportProgress] = useState(0)
  const [importError, setImportError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<CategoryFilter>('all')
  const [notice, setNotice] = useState<string | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState<ReferenceSiteId | null>(null)
  const [draftName, setDraftName] = useState('')
  const [draftUrl, setDraftUrl] = useState('https://')
  const [draftCategory, setDraftCategory] = useState<ReferenceCategory>('custom')
  const [formError, setFormError] = useState<string | null>(null)
  const lastOpenRequestRef = useRef(0)

  const clearImportTimers = () => {
    for (const timer of timersRef.current) window.clearTimeout(timer)
    timersRef.current = []
  }

  useEffect(() => {
    if (!overlayWindow || !window.pob2ReferenceOverlayWindow) return
    let active = true
    void window.pob2ReferenceOverlayWindow.getOpacity().then((value) => {
      if (active) setOverlayOpacity(Math.max(0.45, Math.min(1, value)))
    }).catch((error: unknown) => {
      if (active) setBrowserError(error instanceof Error ? error.message : String(error))
    })
    return () => { active = false }
  }, [overlayWindow])

  useEffect(() => {
    if (!bridge) return
    let active = true
    void bridge.getState().then((state) => {
      if (active) setBrowserState(state)
    }).catch((error: unknown) => {
      if (active) setBrowserError(error instanceof Error ? error.message : String(error))
    })
    const offState = bridge.onStateChanged((state) => {
      if (active) setBrowserState(state)
    })
    const offImport = bridge.onPoeNinjaImport((event: ReferencePoeNinjaImportEvent) => {
      clearImportTimers()
      setImportError(null)
      if (event.status === 'loading') {
        setImportPhase('requesting')
        setImportProgress(14)
        return
      }
      if (event.status === 'error') {
        setImportPhase('error')
        setImportProgress(0)
        setImportError(event.error)
        return
      }
      setImportPhase('importing')
      setImportProgress(76)
      timersRef.current.push(window.setTimeout(() => {
        setImportPhase('success')
        setImportProgress(100)
        timersRef.current.push(window.setTimeout(() => {
          setImportPhase('idle')
          setImportProgress(0)
        }, 2600))
      }, 900))
    })
    return () => {
      active = false
      offState()
      offImport()
      clearImportTimers()
    }
  }, [bridge])

  const applyBounds = useCallback(async (activate: boolean) => {
    if (!bridge || !active || suspended || !hostRef.current) return
    const rect = hostRef.current.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) return
    const bounds = {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    }
    try {
      if (activate || !activatedRef.current) {
        setBrowserState(await bridge.activate(bounds))
        activatedRef.current = true
      } else {
        await bridge.setBounds(bounds)
      }
      setBrowserError(null)
    } catch (error) {
      setBrowserError(error instanceof Error ? error.message : String(error))
    }
  }, [active, bridge, suspended])

  useEffect(() => {
    if (!bridge) return
    if (!active || suspended) {
      activatedRef.current = false
      void bridge.deactivate().catch(() => {})
      return
    }
    void applyBounds(true)
    return () => {
      activatedRef.current = false
      void bridge.deactivate().catch(() => {})
    }
  }, [active, applyBounds, bridge, suspended])

  useEffect(() => {
    if (!bridge || !active || suspended || !hostRef.current) return
    const observer = new ResizeObserver(() => void applyBounds(false))
    observer.observe(hostRef.current)
    const update = () => void applyBounds(false)
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [active, applyBounds, bridge, suspended])

  const openSite = async (entry: ReferenceSiteConfig) => {
    if (openingSiteId) return
    setNotice(null)
    setBrowserError(null)
    if (!bridge) {
      openInExternalBrowser(entry.url)
      return
    }
    setOpeningSiteId(entry.id)
    try {
      setBrowserState(await bridge.openTab(entry))
    } catch (error) {
      setNotice(`${l('reference.couldNotOpenTheReferenceTab')} · ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setOpeningSiteId(null)
    }
  }

  useEffect(() => {
    if (!active || !initialSite || openRequestId <= lastOpenRequestRef.current) return
    const target = sites.find(site => site.id === initialSite)
    if (!target) return
    lastOpenRequestRef.current = openRequestId
    void openSite(target)
    // The request id makes an explicit open action run once while the page stays mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, bridge, initialSite, openRequestId, sites])

  useEffect(() => {
    if (!editorOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setEditorOpen(false)
      setEditingId(null)
      setFormError(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [editorOpen])

  useEffect(() => {
    if (importPhase !== 'requesting' && importPhase !== 'importing') return
    const timer = window.setInterval(() => {
      setImportProgress(value => Math.min(importPhase === 'requesting' ? 52 : 92, value + 3))
    }, 420)
    return () => window.clearInterval(timer)
  }, [importPhase])

  const persistSites = (nextSites: ReferenceSiteConfig[]) => {
    setSites(nextSites)
    saveReferenceSites(nextSites)
  }

  const startCreate = () => {
    setEditingId(null)
    setDraftName('')
    setDraftUrl('https://')
    setDraftCategory('custom')
    setFormError(null)
    setEditorOpen(true)
  }

  const startEdit = (entry: ReferenceSiteConfig) => {
    setEditingId(entry.id)
    setDraftName(entry.name)
    setDraftUrl(entry.url)
    setDraftCategory(siteMeta(entry).category)
    setFormError(null)
    setEditorOpen(true)
  }

  const cancelEditor = () => {
    setEditingId(null)
    setEditorOpen(false)
    setFormError(null)
  }

  const handleSaveSite = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const name = draftName.trim()
    const url = draftUrl.trim()
    if (!name) {
      setFormError(l('reference.enterASiteName'))
      return
    }
    if (!isValidReferenceSiteUrl(url)) {
      setFormError(l('reference.useAValidHttpsUrl'))
      return
    }
    if (!editingId && sites.length >= REFERENCE_SITE_LIMITS.maxSites) {
      setFormError(l('reference.theReferenceSiteListIsFull'))
      return
    }
    if (hasReferenceSiteUrl(sites, url, editingId)) {
      setFormError(l('reference.thisUrlIsAlreadyInTheList'))
      return
    }
    const existing = editingId ? sites.find(entry => entry.id === editingId) : undefined
    const nextEntry = normalizeReferenceSite({
      id: editingId || createReferenceSiteId(sites),
      name,
      url,
      category: draftCategory,
      builtIn: existing?.builtIn,
    })
    if (!nextEntry) {
      setFormError(l('reference.theReferenceSiteDetailsAreInvalid'))
      return
    }
    const nextSites = editingId
      ? sites.map(entry => entry.id === editingId ? nextEntry : entry)
      : [...sites, nextEntry]
    persistSites(nextSites)
    setCategory('all')
    setQuery('')
    cancelEditor()
  }

  const toggleFavorite = (entry: ReferenceSiteConfig) => {
    setFavorites(previous => {
      const next = previous.includes(entry.id)
        ? previous.filter(id => id !== entry.id)
        : [...previous, entry.id]
      saveReferenceFavorites(next)
      return next
    })
  }

  const handleDeleteSite = (entry: ReferenceSiteConfig) => {
    if (sites.length <= 1) {
      setNotice(l('reference.keepAtLeastOneReferenceSite'))
      return
    }
    const nextSites = sites.filter(candidate => candidate.id !== entry.id)
    persistSites(nextSites)
    setFavorites(previous => {
      const next = previous.filter(id => id !== entry.id)
      saveReferenceFavorites(next)
      return next
    })
    setNotice(l('reference.removed', { label: siteLabel(entry, lang) }))
    if (editingId === entry.id) cancelEditor()
  }

  const reportBrowserError = (error: unknown) => {
    setBrowserError(error instanceof Error ? error.message : String(error))
  }

  const closeOverlayWindow = () => {
    if (window.pob2ReferenceOverlayWindow) void window.pob2ReferenceOverlayWindow.close().catch(reportBrowserError)
    else window.close()
  }

  const changeOverlayOpacity = (value: number) => {
    const next = Math.max(0.45, Math.min(1, value))
    setOverlayOpacity(next)
    void window.pob2ReferenceOverlayWindow?.setOpacity(next).catch(reportBrowserError)
  }

  const navigate = (command: ReferenceNavigationCommand) => {
    setBrowserError(null)
    void bridge?.navigate(command).catch(reportBrowserError)
  }

  const activateTab = (id: string) => {
    if (id === browserState.activeTabId || !bridge) return
    setBrowserError(null)
    setBrowserState(previous => ({ ...previous, activeTabId: id }))
    void bridge.activateTab(id).catch(reportBrowserError)
  }

  const closeTab = async (id: string) => {
    if (id === HOME_TAB_FALLBACK.id || !bridge) return
    setBrowserError(null)
    try {
      setBrowserState(await bridge.closeTab(id))
    } catch (error) {
      reportBrowserError(error)
    }
  }

  const toggleAutoUpdate = () => {
    const next = !autoUpdate
    setAutoUpdate(next)
    saveReferenceAutoUpdate(next)
  }

  const normalizedQuery = query.trim().toLocaleLowerCase()
  const favoriteIds = useMemo(() => {
    const siteIds = new Set(sites.map(entry => entry.id))
    return new Set(favorites.filter(id => siteIds.has(id)))
  }, [favorites, sites])
  const filteredSites = useMemo(() => sites
    .filter((entry) => {
      const meta = siteMeta(entry)
      if (category === 'favorites' && !favoriteIds.has(entry.id)) return false
      if (category !== 'all' && category !== 'favorites' && meta.category !== category) return false
      if (!normalizedQuery) return true
      const haystack = [
        entry.name,
        entry.url,
        siteLabel(entry, lang),
        meta.label && l(meta.label),
        l(meta.description),
        l(CATEGORY_META[meta.category].label),
      ].join('\n').toLocaleLowerCase()
      return haystack.includes(normalizedQuery)
    })
    .sort((left, right) => Number(favoriteIds.has(right.id)) - Number(favoriteIds.has(left.id))), [category, favoriteIds, lang, l, normalizedQuery, sites])

  const categoryOptions = useMemo(() => {
    const counts = new Map<ReferenceCategory, number>()
    for (const entry of sites) {
      const key = siteMeta(entry).category
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return (['builds', 'database', 'trade', 'tools', 'official', 'custom'] as const)
      .filter(key => (counts.get(key) ?? 0) > 0)
      .map(key => ({ key, count: counts.get(key) ?? 0 }))
  }, [sites])

  const homeTab = browserState.tabs.find(tab => tab.kind === 'home') ?? HOME_TAB_FALLBACK
  const siteTabs = browserState.tabs.filter(tab => tab.kind === 'site')
  const activeTab = browserState.tabs.find(tab => tab.id === browserState.activeTabId) ?? homeTab
  const isHome = activeTab.kind === 'home'
  const currentSite = siteForTab(activeTab, sites)
  const showNinjaGuide = currentSite?.id === 'ninja'
  const ninjaCharacterPage = showNinjaGuide && isPoeNinjaCharacterUrl(activeTab.url)
  const ninjaImportBusy = importPhase === 'requesting' || importPhase === 'importing'
  const ninjaImportComplete = importPhase === 'success'
  const ninjaImportFailed = importPhase === 'error'
  const ninjaCurrentStep = ninjaImportComplete || ninjaImportBusy ? 3 : ninjaCharacterPage ? 2 : 1
  const ninjaStepLabel = l('reference.stepOf3', { ninjaCurrentStep })
  const ninjaGuideStatus = ninjaImportFailed
    ? l('reference.importFailedTryAgainFromTheCharacterPage')
    : ninjaImportComplete
      ? l('reference.savedOpeningTheEditorProgress')
      : ninjaImportBusy
        ? l('reference.readingTheCurrentCharacterBuildProgress')
        : ninjaCharacterPage
          ? l('reference.characterPageDetectedClickTheTopRightButton')
          : l('reference.openACharacterBuildPageFirst')
  const importLabel = importPhase === 'requesting'
    ? l('reference.readingNinjaBuild')
    : importPhase === 'importing'
      ? l('reference.importingToSuperPoE2')
      : importPhase === 'success'
        ? l('reference.buildImported')
        : importPhase === 'error'
          ? l('reference.importFailed')
          : ''

  return <>
    {overlayWindow
      ? <header className="reference-overlay-titlebar">
        <div className="reference-overlay-title">
          <GripHorizontal className="reference-overlay-grip" aria-hidden="true" />
          <span className="reference-overlay-mark" aria-hidden="true"><BookOpen /></span>
          <strong>{l('common.reference')}</strong>
          <span
            className="reference-overlay-pinned"
            title={l('reference.alwaysOnTopWhileTheOverlayIsOpen')}
          >
            <Pin aria-hidden="true" />
            <span>{l('reference.alwaysOnTop')}</span>
          </span>
        </div>
        <label className="reference-overlay-opacity-control">
          <span>{l('reference.opacity')}</span>
          <input
            type="range"
            min="45"
            max="100"
            step="5"
            value={Math.round(overlayOpacity * 100)}
            onChange={(event) => changeOverlayOpacity(Number(event.target.value) / 100)}
            aria-label={l('reference.windowOpacity')}
          />
          <output>{Math.round(overlayOpacity * 100)}%</output>
        </label>
        <button
          type="button"
          className="reference-overlay-close"
          onClick={closeOverlayWindow}
          title={l('common.close')}
          aria-label={l('reference.closeReferenceOverlay')}
        >
          <X aria-hidden="true" />
        </button>
      </header>
      : <WorkbenchPageHeader
        title={l('common.reference')}
        navigationMode="workspace"
        onBack={onBack}
        onSettings={onSettings}
        onCommunity={onCommunity}
      >
        <div className="workspace-tabs-bar has-global-navigation">
          <nav className="workspace-tabs" aria-label={l('reference.referenceWorkspace')}>
            <button className="active" aria-current="page"><BookOpen /><span>{l('common.reference')}</span></button>
            <GlobalNavigation mode="workspace" />
          </nav>
        </div>
      </WorkbenchPageHeader>}
    <div className={`build-center reference-hub-page${overlayWindow ? ' reference-hub-page-overlay' : ''}`}>
      <div className="reference-browser-screen">
        <section className={`reference-browser-shell${showNinjaGuide ? ' has-ninja-guide' : ''}`} aria-label={l('reference.multiTabReferenceBrowser')}>
          <header className="reference-browser-chrome">
            <div className="reference-browser-navigation" aria-label={l('reference.webNavigation')}>
              <button type="button" disabled={!bridge || isHome || !activeTab.canGoBack} onClick={() => navigate('back')} title={l('common.back')} aria-label={l('common.back')}><ChevronLeft /></button>
              <button type="button" disabled={!bridge || isHome || !activeTab.canGoForward} onClick={() => navigate('forward')} title={l('common.forward')} aria-label={l('common.forward')}><ChevronRight /></button>
              <button type="button" disabled={!bridge || isHome} onClick={() => navigate('home')} title={l('reference.goToPinnedHomepage')} aria-label={l('reference.goToPinnedHomepageLabel')}><House /></button>
              <button type="button" disabled={!bridge || isHome} onClick={() => navigate(activeTab.loading ? 'stop' : 'reload')} title={activeTab.loading ? l('common.stop') : l('reference.reload')} aria-label={activeTab.loading ? l('common.stop') : l('reference.reload')}>
                {activeTab.loading ? <X /> : <RefreshCw />}
              </button>
            </div>

            <nav className="reference-browser-tabs" role="tablist" aria-label={l('reference.browserTabs')}>
              <div className={`reference-browser-tab-wrap home${isHome ? ' active' : ''}`}>
                <button type="button" role="tab" aria-selected={isHome} className="reference-browser-tab" onClick={() => activateTab(homeTab.id)} title={l('reference.directoryHomePinnedAndCannotBeClosed')}>
                  <BookOpen aria-hidden="true" />
                  <span>{l('reference.navigation')}</span>
                  <i className="reference-browser-tab-pin" aria-hidden="true" />
                </button>
              </div>
              {siteTabs.map((tab) => {
                const site = siteForTab(tab, sites)
                const Icon = site ? siteMeta(site).icon : Globe2
                const failed = tab.connectionStatus === 'error'
                const label = failed
                  ? l('reference.loadFailed')
                  : tab.title || (site ? siteLabel(site, lang) : '') || tab.siteName || displayOrigin(tab.url) || l('reference.referencePage')
                const selected = activeTab.id === tab.id
                const tabTitle = `${label}${tab.error ? `\n${tab.error}` : tab.url ? `\n${tab.url}` : ''}`
                return <div
                  key={tab.id}
                  className={`reference-browser-tab-wrap${selected ? ' active' : ''}${failed ? ' error' : ''}`}
                  style={{ '--reference-tab-accent': referenceTabColor(tab.id) } as CSSProperties}
                >
                  <button type="button" role="tab" aria-selected={selected} className="reference-browser-tab" onClick={() => activateTab(tab.id)} title={tabTitle}>
                    {failed ? <AlertTriangle aria-hidden="true" /> : tab.loading ? <LoaderCircle className="spinning" aria-hidden="true" /> : <Icon aria-hidden="true" />}
                    <span>{label}</span>
                  </button>
                  <button type="button" className="reference-browser-tab-close" onClick={() => closeTab(tab.id)} title={l('reference.closeTab')} aria-label={`${l('reference.closeTab')}: ${label}`}><X aria-hidden="true" /></button>
                </div>
              })}
              <span className="reference-browser-tab-count" aria-hidden="true">{siteTabs.length} {l('reference.open')}</span>
            </nav>

            <div className="reference-browser-actions">
              {importPhase !== 'idle' && <span className={`reference-browser-import ${importPhase}`} title={importError || importLabel} role="status">
                {importPhase === 'success' ? <Check aria-hidden="true" /> : importPhase === 'error' ? <AlertTriangle aria-hidden="true" /> : <LoaderCircle className="spinning" aria-hidden="true" />}
                <span>{importLabel}</span>
              </span>}
              <button type="button" className="reference-browser-icon-button" disabled={!bridge || isHome} onClick={() => void bridge?.openExternal().catch(reportBrowserError)} title={l('reference.openInExternalBrowser')} aria-label={l('reference.openInExternalBrowser')}><ExternalLink /></button>
            </div>

            {(importPhase !== 'idle' || browserError) && <div className={`reference-browser-progress${browserError || importPhase === 'error' ? ' error' : ''}`} role={browserError ? 'alert' : 'progressbar'} aria-label={browserError || importError || importLabel} aria-valuemin={browserError ? undefined : 0} aria-valuemax={browserError ? undefined : 100} aria-valuenow={browserError ? undefined : importProgress}>
              <span style={{ width: `${browserError ? 100 : importProgress}%` }} />
            </div>}
          </header>

          {showNinjaGuide && <section className={`reference-ninja-guide${ninjaCharacterPage ? ' ready' : ''}${ninjaImportBusy ? ' busy' : ''}${ninjaImportComplete ? ' complete' : ''}${ninjaImportFailed ? ' error' : ''}`} aria-label={l('reference.ninjaImportGuide')}>
            <div className="reference-ninja-guide-intro">
              <span className="reference-ninja-guide-icon" aria-hidden="true"><BookOpen /></span>
              <span className="reference-ninja-guide-heading">
                <span className="reference-ninja-guide-title-line">
                  <strong>{l('reference.importFromNinja')}</strong>
                  <span className="reference-ninja-guide-progress">{ninjaStepLabel}</span>
                </span>
                <span title={ninjaGuideStatus}>{ninjaGuideStatus}</span>
              </span>
            </div>
            <ol className="reference-ninja-guide-steps" aria-label={l('reference.importSteps')}>
              <li className={`reference-ninja-guide-step${ninjaCharacterPage || ninjaImportBusy || ninjaImportComplete ? ' complete' : ' current'}`} aria-current={!ninjaCharacterPage && !ninjaImportBusy && !ninjaImportComplete ? 'step' : undefined}>
                <span className="reference-ninja-step-number" aria-hidden="true">1</span>
                <span className="reference-ninja-step-copy">
                  <span className="reference-ninja-step-title">
                    <strong>{l('reference.openACharacterBuildPage')}</strong>
                    <span className="reference-ninja-step-state">{ninjaCharacterPage || ninjaImportBusy || ninjaImportComplete ? l('reference.done') : l('common.current')}</span>
                  </span>
                  <small>{l('reference.pickABuildOrCharacterFromTheList')}</small>
                </span>
              </li>
              <li className={`reference-ninja-guide-step${ninjaImportBusy || ninjaImportComplete ? ' complete' : ninjaCharacterPage ? ' current' : ''}`} aria-current={ninjaCharacterPage && !ninjaImportBusy && !ninjaImportComplete ? 'step' : undefined}>
                <span className="reference-ninja-step-number" aria-hidden="true">2</span>
                <span className="reference-ninja-step-copy">
                  <span className="reference-ninja-step-title">
                    <strong>{l('reference.clickSuperPoEAtTheTopRight')}</strong>
                    <span className="reference-ninja-step-state">{ninjaImportBusy || ninjaImportComplete ? l('reference.done') : ninjaCharacterPage ? l('common.current') : l('common.next')}</span>
                  </span>
                  <small>{l('reference.theButtonAppearsAutomaticallyOnCharacterPages')}</small>
                </span>
              </li>
              <li className={`reference-ninja-guide-step${ninjaImportComplete ? ' complete' : ninjaImportBusy ? ' current' : ''}`} aria-current={ninjaImportBusy ? 'step' : undefined}>
                <span className="reference-ninja-step-number" aria-hidden="true">3</span>
                <span className="reference-ninja-step-copy">
                  <span className="reference-ninja-step-title">
                    <strong>{l('reference.savedAsANewBuildAndOpened')}</strong>
                    <span className="reference-ninja-step-state">{ninjaImportComplete ? l('reference.done') : ninjaImportBusy ? l('common.current') : l('common.next')}</span>
                  </span>
                  <small>{l('reference.theEditorOpensSoYouCanInspectAndEditIt')}</small>
                </span>
              </li>
            </ol>
            <button
              type="button"
              role="switch"
              className="reference-ninja-auto-update"
              aria-checked={autoUpdate}
              disabled={ninjaImportBusy}
              onClick={toggleAutoUpdate}
              title={l('reference.whenEnabledBuildsImportedFromThisPageKeep')}
            >
              <span className="reference-ninja-auto-update-copy">
                <strong>{autoUpdate ? l('reference.autoUpdateOn') : l('reference.autoUpdateOff')}</strong>
                <small>{l('reference.newImportsCheckEvery5MinKeepPrevious')}</small>
              </span>
              <span className="reference-browser-switch" aria-hidden="true"><i /></span>
            </button>
          </section>}

          <div className="reference-browser-content" aria-label={l('reference.referenceContent')}>
            <div ref={hostRef} className="reference-tab-host">
              {isHome && <main className="reference-hub-content">
        <section className="reference-hub-hero">
          <div className="reference-hub-hero-copy">
            <span className="reference-hub-hero-mark" aria-hidden="true"><Layers3 /></span>
            <div>
              <span className="reference-hub-eyebrow">{l('reference.pathOfExile2Directory')}</span>
              <h2>{l('reference.referenceNavigation')}</h2>
              <p>{l('reference.pickADestinationToOpenItInANewTabOnThisPage')}</p>
            </div>
          </div>
          <div className="reference-hub-hero-side">
            <span className="reference-hub-status active">
              <i aria-hidden="true" />
              <span>{l('reference.pinnedHomepage')}</span>
              <small>{l('reference.siteTabsOpen', { count: siteTabs.length })}</small>
            </span>
            <div className="reference-hub-hero-actions">
              <button type="button" className="reference-hub-secondary" onClick={startCreate}>
                <Plus aria-hidden="true" />
                <span>{l('reference.addSite')}</span>
              </button>
            </div>
          </div>
        </section>

        <section className="reference-hub-toolbar" aria-label={l('reference.directoryFilters')}>
          <label className="reference-hub-search">
            <Search aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={l('reference.searchSitesCategoriesOrDomains')}
              aria-label={l('reference.searchReferenceSites')}
            />
            {query && <button type="button" onClick={() => setQuery('')} aria-label={l('reference.clearSearch')} title={l('reference.clearSearch')}><X /></button>}
          </label>
          <div className="reference-hub-filters" role="group" aria-label={l('reference.siteCategories')}>
            <button type="button" className={category === 'all' ? 'active' : ''} aria-pressed={category === 'all'} onClick={() => setCategory('all')}>
              <Layers3 aria-hidden="true" />
              <span>{l('common.all')}</span>
              <small>{sites.length}</small>
            </button>
            <button type="button" className={category === 'favorites' ? 'active' : ''} aria-pressed={category === 'favorites'} onClick={() => setCategory('favorites')}>
              <Star aria-hidden="true" />
              <span>{l('reference.myFavorites')}</span>
              <small>{favoriteIds.size}</small>
            </button>
            {categoryOptions.map(({ key, count }) => {
              const Icon = CATEGORY_META[key].icon
              return <button key={key} type="button" className={category === key ? 'active' : ''} aria-pressed={category === key} onClick={() => setCategory(key)}>
                <Icon aria-hidden="true" />
                <span>{l(CATEGORY_META[key].label)}</span>
                <small>{count}</small>
              </button>
            })}
          </div>
        </section>

        {!bridge && <p className="reference-hub-notice" role="status">{l('reference.theEmbeddedReferenceBrowserRequiresThe')}</p>}
        {(notice || browserError) && <p className="reference-hub-notice error" role="status">{notice || `${l('reference.referenceBrowserUnavailable')} · ${browserError}`}</p>}

        <section className="reference-hub-directory" aria-labelledby="reference-directory-title">
          <header className="reference-hub-directory-head">
            <div>
              <span>{l('reference.siteDirectory')}</span>
              <h3 id="reference-directory-title">{category === 'all'
                ? l('reference.allReferenceSites')
                : category === 'favorites'
                  ? l('reference.myFavorites')
                  : l(CATEGORY_META[category].label)}</h3>
            </div>
            <small>{l('reference.siteCount', { visible: filteredSites.length, total: sites.length })}</small>
          </header>

          {filteredSites.length > 0 || (!normalizedQuery && category === 'all')
            ? <div className="reference-hub-grid">
              {filteredSites.map((entry) => {
                const meta = siteMeta(entry)
                const Icon = meta.icon
                const label = siteLabel(entry, lang)
                const isActive = !isHome && activeTab.kind === 'site' && activeTab.siteId === entry.id
                const isBusy = openingSiteId === entry.id
                return <article key={entry.id} className={`reference-hub-card${isActive ? ' active' : ''}`}>
                  <button type="button" className="reference-hub-card-main" onClick={() => void openSite(entry)} title={l('reference.openInANewTab', { label })}>
                    <span className="reference-hub-card-icon" aria-hidden="true"><Icon /></span>
                    <span className="reference-hub-card-copy">
                      <span className="reference-hub-card-meta">
                        <span>{l(CATEGORY_META[meta.category].label)}</span>
                        {entry.builtIn && <span className="recommended">{l('reference.recommended')}</span>}
                        {isActive && <span className="active"><i aria-hidden="true" />{l('reference.activeTab')}</span>}
                      </span>
                      <strong>{label}</strong>
                      <span className="reference-hub-card-description">{l(meta.description)}</span>
                      <span className="reference-hub-card-host">{displayHost(entry.url)}</span>
                    </span>
                    <span className="reference-hub-card-open" aria-hidden="true">
                      {isBusy ? <LoaderCircle className="spinning" /> : <MonitorPlay />}
                      <span>{isBusy ? l('reference.openingTab') : l('reference.openInNewTab')}</span>
                      <ChevronRight />
                    </span>
                  </button>
                  <footer className="reference-hub-card-actions">
                    <button type="button" className={favoriteIds.has(entry.id) ? 'favorite active' : 'favorite'} onClick={(event) => { event.stopPropagation(); toggleFavorite(entry) }} title={favoriteIds.has(entry.id) ? l('reference.removeFromFavorites') : l('reference.addToFavorites')} aria-label={favoriteIds.has(entry.id) ? l('reference.removeFromFavorites') : l('reference.addToFavorites')}>
                      <Star aria-hidden="true" fill={favoriteIds.has(entry.id) ? 'currentColor' : 'none'} />
                      <span>{favoriteIds.has(entry.id) ? l('reference.favorited') : l('reference.favorite')}</span>
                    </button>
                    <button type="button" onClick={() => openInExternalBrowser(entry.url)} title={l('reference.openInExternalBrowser')}>
                      <ExternalLink aria-hidden="true" />
                      <span>{l('reference.external')}</span>
                    </button>
                    <span>
                      <button type="button" onClick={() => startEdit(entry)} title={l('reference.editSite')} aria-label={l('reference.editSite')}><Pencil aria-hidden="true" /></button>
                      <button type="button" disabled={sites.length <= 1} onClick={() => handleDeleteSite(entry)} title={l('reference.deleteSite')} aria-label={l('reference.deleteSite')}><Trash2 aria-hidden="true" /></button>
                    </span>
                  </footer>
                </article>
              })}
            </div>
            : <div className="reference-hub-empty">
              {category === 'favorites' && !normalizedQuery ? <Star aria-hidden="true" /> : <Search aria-hidden="true" />}
              <strong>{category === 'favorites' && !normalizedQuery
                ? l('reference.noFavoriteSitesYet')
                : l('reference.noMatchingSites')}</strong>
              <span>{category === 'favorites' && !normalizedQuery
                ? l('reference.selectTheStarOnASiteCardToKeepItHere')
                : l('reference.tryAnotherKeywordOrCategory')}</span>
              <button type="button" className="reference-hub-secondary" onClick={() => { setQuery(''); setCategory('all') }}>{category === 'favorites' && !normalizedQuery
                ? l('reference.viewAllSites')
                : l('reference.clearFilters')}</button>
            </div>}
        </section>
              </main>}
            </div>
          </div>
        </section>
      </div>

      {editorOpen && <div className="reference-hub-modal" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) cancelEditor() }}>
        <section className="reference-hub-dialog" role="dialog" aria-modal="true" aria-labelledby="reference-editor-title">
          <header>
            <div>
              <span>{l('reference.referenceSite')}</span>
              <h3 id="reference-editor-title">{editingId ? l('reference.editSite') : l('reference.addSiteForm')}</h3>
            </div>
            <button type="button" className="reference-hub-dialog-close" onClick={cancelEditor} title={l('common.close')} aria-label={l('common.close')}><X /></button>
          </header>
          <form onSubmit={handleSaveSite}>
            <p>{l('reference.sitesOpenInATabOnThisPageWithThePersistent')}</p>
            <label>
              <span>{l('reference.name')}</span>
              <input value={draftName} maxLength={REFERENCE_SITE_LIMITS.maxNameLength} onChange={event => setDraftName(event.target.value)} placeholder={l('reference.myReferenceSite')} autoFocus />
            </label>
            <label>
              <span>{l('reference.httpsUrl')}</span>
              <input type="url" value={draftUrl} maxLength={REFERENCE_SITE_LIMITS.maxUrlLength} onChange={event => setDraftUrl(event.target.value)} placeholder="https://example.com" />
            </label>
            <label>
              <span>{l('common.category')}</span>
              <select value={draftCategory} onChange={event => setDraftCategory(event.target.value as ReferenceCategory)}>
                {(Object.keys(CATEGORY_META) as ReferenceCategory[]).map(key => <option key={key} value={key}>{l(CATEGORY_META[key].label)}</option>)}
              </select>
            </label>
            {formError && <small className="reference-hub-form-error" role="alert">{formError}</small>}
            <footer>
              <button type="button" className="reference-hub-secondary" onClick={cancelEditor}><X aria-hidden="true" />{l('common.cancel')}</button>
              <button type="submit" className="reference-hub-primary"><Check aria-hidden="true" />{editingId ? l('reference.saveChanges') : l('reference.addToDirectory')}</button>
            </footer>
          </form>
        </section>
      </div>}
    </div>
  </>
}