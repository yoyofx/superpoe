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
import { uiText } from '@/i18n/uiLocale'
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

export type LocalizedText = readonly [en: string, zhCN: string, zhTW: string, koKR: string]
type CategoryFilter = 'all' | 'favorites' | ReferenceCategory

export interface SiteCatalogEntry {
  category: ReferenceCategory
  icon: typeof BookOpen
  label: LocalizedText
  description: LocalizedText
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
    label: ['Ninja builds', '忍者网', '忍者網', '닌자 빌드'],
    description: [
      'Open a character build page, then click “导入到 SuperPoE” at the top right. The build is saved as a new build and opened in the editor.',
      '打开任意角色构筑页，再点击网页右上角的「导入到 SuperPoE」。构筑会作为新构筑保存并打开编辑器。',
      '開啟任意角色構築頁，再點擊網頁右上角的「导入到 SuperPoE」。構築會作為新構築儲存並開啟編輯器。',
      '캐릭터 빌드 페이지를 연 뒤 웹페이지 오른쪽 위의 “导入到 SuperPoE”를 클릭하세요. 새 빌드로 저장되고 편집기에서 열립니다.',
    ],
  },
  poe2db: {
    category: 'database',
    icon: Globe2,
    label: ['PoE2DB', '编年史', '編年史', 'PoE2DB'],
    description: [
      'Items, skills, modifiers and passive data for Path of Exile 2.',
      '装备、技能、词缀与天赋数据速查。',
      '裝備、技能、詞綴與天賦資料速查。',
      '아이템, 스킬, 옵션과 패시브 데이터를 확인합니다.',
    ],
  },
  'poe-ninja': {
    category: 'builds',
    icon: BookOpen,
    label: ['poe.ninja builds', 'poe.ninja 流派', 'poe.ninja 流派', 'poe.ninja 빌드'],
    description: [
      'Official build leaderboards and character snapshots.',
      '官方流派排行与角色快照。',
      '官方流派排行與角色快照。',
      '공식 빌드 순위와 캐릭터 스냅샷을 봅니다.',
    ],
  },
  trade: {
    category: 'trade',
    icon: Store,
    label: ['Official Trade', '官方交易', '官方交易', '공식 거래소'],
    description: [
      'Search official listings and contact sellers.',
      '检索官方市集挂单并联系卖家。',
      '檢索官方市集掛單並聯絡賣家。',
      '공식 거래소 매물을 검색하고 판매자에게 연락합니다.',
    ],
  },
  qiandao: {
    category: 'trade',
    icon: Store,
    label: ['Qiandao', '千岛', '千島', 'Qiandao'],
    description: [
      'Path of Exile 2 trading and player community.',
      '流放之路 2 交易集市与玩家社区。',
      '流放之路 2 交易市集與玩家社群。',
      '패스 오브 엑자일 2 거래소와 플레이어 커뮤니티입니다.',
    ],
  },
  baicai: {
    category: 'tools',
    icon: ShieldCheck,
    label: ['Cabbage Forge', '白菜', '白菜', 'Cabbage Forge'],
    description: [
      'Loot filters, crafting simulator and market prices.',
      '掉落过滤器、模拟做装与物价行情。',
      '掉落過濾器、模擬做裝與物價行情。',
      '아이템 필터, 제작 시뮬레이터와 시세를 제공합니다.',
    ],
  },
  wiki: {
    category: 'database',
    icon: BookOpen,
    label: ['PoE2 Wiki', 'PoE2 Wiki', 'PoE2 Wiki', 'PoE2 위키'],
    description: [
      'Community reference for mechanics, quests and items.',
      '社区整理的机制、任务与物品百科。',
      '社群整理的機制、任務與物品百科。',
      '커뮤니티가 정리한 메커니즘, 퀘스트와 아이템 백과입니다.',
    ],
  },
  craft: {
    category: 'tools',
    icon: ShieldCheck,
    label: ['Craft of Exile', 'Craft of Exile 做装', 'Craft of Exile 做裝', 'Craft of Exile 제작'],
    description: [
      'Crafting simulator, modifier pools and probability checks.',
      '制作模拟、词缀组合与概率计算。',
      '製作模擬、詞綴組合與機率計算。',
      '제작 시뮬레이션, 옵션 조합과 확률 계산을 제공합니다.',
    ],
  },
  filterblade: {
    category: 'tools',
    icon: Layers3,
    label: ['FilterBlade', 'FilterBlade 过滤器', 'FilterBlade 過濾器', 'FilterBlade 필터'],
    description: [
      'NeverSink filter editor with PoE2 rule presets and export.',
      'NeverSink 过滤器在线编辑、规则预设与导出。',
      'NeverSink 過濾器線上編輯、規則預設與匯出。',
      'NeverSink 필터를 편집하고 PoE2 규칙을 내보냅니다.',
    ],
  },
  skills: {
    category: 'database',
    icon: Globe2,
    label: ['POE2 Skills', '技能数值', '技能數值', '스킬 수치'],
    description: [
      'Skill level values and support gem compatibility.',
      '技能等级数值与辅助宝石兼容查询。',
      '技能等級數值與輔助寶石相容查詢。',
      '스킬 레벨 수치와 보조 젬 호환성을 확인합니다.',
    ],
  },
  storyguide: {
    category: 'tools',
    icon: MonitorPlay,
    label: ['Poe2Storyguide', '剧情流程助手', '劇情流程助手', '스토리 가이드'],
    description: [
      'Campaign maps, zone progression and reward reminders.',
      '剧情地图节点、推进流程与奖励提示。',
      '劇情地圖節點、推進流程與獎勵提示。',
      '캠페인 지도, 지역 진행과 보상 알림을 제공합니다.',
    ],
  },
  official: {
    category: 'official',
    icon: ShieldCheck,
    label: ['Path of Exile 2', 'Path of Exile 2 官网', 'Path of Exile 2 官網', 'Path of Exile 2 공식'],
    description: [
      'Official game news, leagues and release information.',
      '国际服官方公告、赛季与游戏资讯。',
      '國際服官方公告、賽季與遊戲資訊。',
      '글로벌 서버 공식 뉴스, 리그와 게임 정보를 확인합니다.',
    ],
  },
  'cn-official': {
    category: 'official',
    icon: Store,
    label: ['PoE2 国服官网', '流放之路 2 国服官网', '流放之路 2 國服官網', 'PoE2 중국 공식 사이트'],
    description: [
      'China server news, events and launcher downloads.',
      '国服新闻、活动与客户端下载。',
      '國服新聞、活動與用戶端下載。',
      '중국 서버 뉴스, 이벤트와 클라이언트 다운로드를 제공합니다.',
    ],
  },
}

export const CATEGORY_META: Record<ReferenceCategory, { icon: typeof BookOpen; label: LocalizedText }> = {
  builds: { icon: Gamepad2, label: ['Builds', '构筑', '構築', '빌드'] },
  database: { icon: BookOpen, label: ['Database', '资料库', '資料庫', '데이터베이스'] },
  trade: { icon: Store, label: ['Trade', '交易', '交易', '거래'] },
  tools: { icon: ShieldCheck, label: ['Tools', '工具', '工具', '도구'] },
  official: { icon: Globe2, label: ['Official', '官方', '官方', '공식'] },
  custom: { icon: Globe2, label: ['Custom', '自定义', '自訂', '사용자 지정'] },
}

export function translate(lang: Parameters<typeof uiText>[0], values: LocalizedText): string {
  return uiText(lang, values[0], values[1], values[2], values[3])
}

export function siteMeta(site: ReferenceSiteConfig): SiteCatalogEntry {
  const catalogEntry = SITE_CATALOG[site.id]
  if (catalogEntry && (!site.category || site.category === catalogEntry.category)) return catalogEntry
  const category = site.category ?? 'custom'
  const categoryMeta = CATEGORY_META[category]
  return {
    category,
    icon: categoryMeta.icon,
    label: [site.name, site.name, site.name, site.name],
    description: [
      'A custom HTTPS reference site.',
      '自定义 HTTPS 资料站。',
      '自訂 HTTPS 資料站。',
      '사용자 지정 HTTPS 참고 사이트입니다.',
    ],
  }
}

export function siteLabel(site: ReferenceSiteConfig, lang: Parameters<typeof uiText>[0]): string {
  const meta = SITE_CATALOG[site.id]
  const defaultSite = DEFAULT_REFERENCE_SITES.find(entry => entry.id === site.id)
  return meta && site.builtIn && site.name === defaultSite?.name ? translate(lang, meta.label) : site.name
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
  const { lang } = useTranslation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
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
      setNotice(`${l('Could not open the reference tab', '无法打开资料站标签', '無法開啟資料站分頁', '참고 사이트 탭을 열 수 없습니다')} · ${error instanceof Error ? error.message : String(error)}`)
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
      setFormError(l('Enter a site name.', '请输入资料站名称。', '請輸入資料站名稱。', '사이트 이름을 입력하세요.'))
      return
    }
    if (!isValidReferenceSiteUrl(url)) {
      setFormError(l('Use a valid HTTPS URL.', '请输入有效的 HTTPS 地址。', '請輸入有效的 HTTPS 網址。', '유효한 HTTPS URL을 입력하세요.'))
      return
    }
    if (!editingId && sites.length >= REFERENCE_SITE_LIMITS.maxSites) {
      setFormError(l('The reference site list is full.', '资料站列表已达到上限。', '資料站列表已達到上限。', '참고 사이트 목록이 가득 찼습니다.'))
      return
    }
    if (sites.some(entry => entry.id !== editingId && entry.url.toLowerCase() === url.toLowerCase())) {
      setFormError(l('This URL is already in the list.', '这个地址已经在列表中。', '這個網址已經在列表中。', '이 URL은 이미 목록에 있습니다.'))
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
      setFormError(l('The reference site details are invalid.', '资料站信息无效。', '資料站資訊無效。', '참고 사이트 정보가 올바르지 않습니다.'))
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
      setNotice(l('Keep at least one reference site.', '至少保留一个资料站。', '至少保留一個資料站。', '참고 사이트를 하나 이상 남겨 두세요.'))
      return
    }
    const nextSites = sites.filter(candidate => candidate.id !== entry.id)
    persistSites(nextSites)
    setFavorites(previous => {
      const next = previous.filter(id => id !== entry.id)
      saveReferenceFavorites(next)
      return next
    })
    setNotice(l(`Removed ${siteLabel(entry, lang)}`, `已移除 ${siteLabel(entry, lang)}`, `已移除 ${siteLabel(entry, lang)}`, `${siteLabel(entry, lang)}을(를) 제거했습니다`))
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
        translate(lang, meta.label),
        translate(lang, meta.description),
        translate(lang, CATEGORY_META[meta.category].label),
      ].join('\n').toLocaleLowerCase()
      return haystack.includes(normalizedQuery)
    })
    .sort((left, right) => Number(favoriteIds.has(right.id)) - Number(favoriteIds.has(left.id))), [category, favoriteIds, lang, normalizedQuery, sites])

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
  const ninjaStepLabel = l(`Step ${ninjaCurrentStep} of 3`, `第 ${ninjaCurrentStep} / 3 步`, `第 ${ninjaCurrentStep} / 3 步`, `${ninjaCurrentStep} / 3 단계`)
  const ninjaGuideStatus = ninjaImportFailed
    ? l('Import failed. Try again from the character page.', '导入失败，请回到角色页重试', '匯入失敗，請回到角色頁重試', '가져오기 실패. 캐릭터 페이지에서 다시 시도하세요.')
    : ninjaImportComplete
      ? l('Saved. Opening the editor…', '已保存，正在进入编辑器…', '已儲存，正在進入編輯器…', '저장됨. 편집기를 여는 중…')
      : ninjaImportBusy
        ? l('Reading the current character build…', '正在读取当前角色构筑…', '正在讀取目前角色構築…', '현재 캐릭터 빌드를 읽는 중…')
        : ninjaCharacterPage
          ? l('Character page detected — click the top-right button.', '已识别角色页，请点右上角按钮', '已識別角色頁，請點右上角按鈕', '캐릭터 페이지 확인됨 — 오른쪽 위 버튼을 클릭하세요.')
          : l('Open a character build page first.', '先打开一个角色构筑页', '先開啟一個角色構築頁', '먼저 캐릭터 빌드 페이지를 여세요.')
  const importLabel = importPhase === 'requesting'
    ? l('Reading Ninja build', '读取忍者网构筑', '讀取忍者網構築', '닌자 빌드 읽기')
    : importPhase === 'importing'
      ? l('Importing to SuperPoE2', '正在导入 SuperPoE2', '正在匯入 SuperPoE2', 'SuperPoE2로 가져오기')
      : importPhase === 'success'
        ? l('Build imported', '构筑已导入', '構築已匯入', '빌드 가져오기 완료')
        : importPhase === 'error'
          ? l('Import failed', '导入失败', '匯入失敗', '가져오기 실패')
          : ''

  return <>
    {overlayWindow
      ? <header className="reference-overlay-titlebar">
        <div className="reference-overlay-title">
          <GripHorizontal className="reference-overlay-grip" aria-hidden="true" />
          <span className="reference-overlay-mark" aria-hidden="true"><BookOpen /></span>
          <strong>{l('Reference', '资料参考', '資料參考', '참고 자료')}</strong>
          <span
            className="reference-overlay-pinned"
            title={l('Always on top while the overlay is open', '浮层已置顶，始终显示在游戏上方', '浮層已置頂，始終顯示在遊戲上方', '오버레이가 열려 있는 동안 항상 위에 표시됩니다')}
          >
            <Pin aria-hidden="true" />
            <span>{l('Always on top', '置顶', '置頂', '항상 위')}</span>
          </span>
        </div>
        <label className="reference-overlay-opacity-control">
          <span>{l('Opacity', '透明度', '透明度', '투명도')}</span>
          <input
            type="range"
            min="45"
            max="100"
            step="5"
            value={Math.round(overlayOpacity * 100)}
            onChange={(event) => changeOverlayOpacity(Number(event.target.value) / 100)}
            aria-label={l('Window opacity', '窗口透明度', '窗口透明度', '창 투명도')}
          />
          <output>{Math.round(overlayOpacity * 100)}%</output>
        </label>
        <button
          type="button"
          className="reference-overlay-close"
          onClick={closeOverlayWindow}
          title={l('Close', '关闭', '關閉', '닫기')}
          aria-label={l('Close reference overlay', '关闭资料参考浮层', '關閉資料參考浮層', '참고 자료 오버레이 닫기')}
        >
          <X aria-hidden="true" />
        </button>
      </header>
      : <WorkbenchPageHeader
        title={l('Reference', '资料参考', '資料參考', '참고 자료')}
        navigationMode="workspace"
        onBack={onBack}
        onSettings={onSettings}
        onCommunity={onCommunity}
      >
        <div className="workspace-tabs-bar has-global-navigation">
          <nav className="workspace-tabs" aria-label={l('Reference workspace', '资料参考功能', '資料參考功能', '참고 자료 기능')}>
            <button className="active" aria-current="page"><BookOpen /><span>{l('Reference', '资料参考', '資料參考', '참고 자료')}</span></button>
            <GlobalNavigation mode="workspace" />
          </nav>
        </div>
      </WorkbenchPageHeader>}
    <div className={`build-center reference-hub-page${overlayWindow ? ' reference-hub-page-overlay' : ''}`}>
      <div className="reference-browser-screen">
        <section className={`reference-browser-shell${showNinjaGuide ? ' has-ninja-guide' : ''}`} aria-label={l('Multi-tab reference browser', '多标签资料浏览器', '多分頁資料瀏覽器', '멀티탭 참고 브라우저')}>
          <header className="reference-browser-chrome">
            <div className="reference-browser-navigation" aria-label={l('Web navigation', '网页导航', '網頁導覽', '웹 탐색')}>
              <button type="button" disabled={!bridge || isHome || !activeTab.canGoBack} onClick={() => navigate('back')} title={l('Back', '后退', '上一頁', '뒤로')} aria-label={l('Back', '后退', '上一頁', '뒤로')}><ChevronLeft /></button>
              <button type="button" disabled={!bridge || isHome || !activeTab.canGoForward} onClick={() => navigate('forward')} title={l('Forward', '前进', '下一頁', '앞으로')} aria-label={l('Forward', '前进', '下一頁', '앞으로')}><ChevronRight /></button>
              <button type="button" disabled={!bridge || isHome} onClick={() => navigate('home')} title={l('Go to pinned homepage', '返回固定的资料导航首页', '返回固定的資料導覽首頁', '고정된 참고 홈으로 이동')} aria-label={l('Go to pinned homepage', '返回资料导航首页', '返回資料導覽首頁', '참고 홈으로 이동')}><House /></button>
              <button type="button" disabled={!bridge || isHome} onClick={() => navigate(activeTab.loading ? 'stop' : 'reload')} title={activeTab.loading ? l('Stop', '停止', '停止', '중지') : l('Reload', '刷新', '重新載入', '새로고침')} aria-label={activeTab.loading ? l('Stop', '停止', '停止', '중지') : l('Reload', '刷新', '重新載入', '새로고침')}>
                {activeTab.loading ? <X /> : <RefreshCw />}
              </button>
            </div>

            <nav className="reference-browser-tabs" role="tablist" aria-label={l('Browser tabs', '浏览器标签页', '瀏覽器分頁', '브라우저 탭')}>
              <div className={`reference-browser-tab-wrap home${isHome ? ' active' : ''}`}>
                <button type="button" role="tab" aria-selected={isHome} className="reference-browser-tab" onClick={() => activateTab(homeTab.id)} title={l('Directory home — pinned and cannot be closed', '资料导航首页 — 固定标签，不能关闭', '資料導覽首頁 — 固定分頁，不能關閉', '참고 사이트 홈 — 고정되어 닫을 수 없음')}>
                  <BookOpen aria-hidden="true" />
                  <span>{l('Directory', '资料导航', '資料導覽', '참고 홈')}</span>
                  <i className="reference-browser-tab-pin" aria-hidden="true" />
                </button>
              </div>
              {siteTabs.map((tab) => {
                const site = siteForTab(tab, sites)
                const Icon = site ? siteMeta(site).icon : Globe2
                const failed = tab.connectionStatus === 'error'
                const label = failed
                  ? l('Load failed', '加载失败', '載入失敗', '로드 실패')
                  : tab.title || (site ? siteLabel(site, lang) : '') || tab.siteName || displayOrigin(tab.url) || l('Reference page', '参考资料页', '參考資料頁', '참고 페이지')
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
                  <button type="button" className="reference-browser-tab-close" onClick={() => closeTab(tab.id)} title={l('Close tab', '关闭标签页', '關閉分頁', '탭 닫기')} aria-label={`${l('Close tab', '关闭标签页', '關閉分頁', '탭 닫기')}: ${label}`}><X aria-hidden="true" /></button>
                </div>
              })}
              <span className="reference-browser-tab-count" aria-hidden="true">{siteTabs.length} {l('open', '个站点标签', '個站點分頁', '개 열림')}</span>
            </nav>

            <div className="reference-browser-actions">
              {importPhase !== 'idle' && <span className={`reference-browser-import ${importPhase}`} title={importError || importLabel} role="status">
                {importPhase === 'success' ? <Check aria-hidden="true" /> : importPhase === 'error' ? <AlertTriangle aria-hidden="true" /> : <LoaderCircle className="spinning" aria-hidden="true" />}
                <span>{importLabel}</span>
              </span>}
              <button type="button" className="reference-browser-icon-button" disabled={!bridge || isHome} onClick={() => void bridge?.openExternal().catch(reportBrowserError)} title={l('Open in external browser', '在外部浏览器打开', '在外部瀏覽器開啟', '외부 브라우저에서 열기')} aria-label={l('Open in external browser', '在外部浏览器打开', '在外部瀏覽器開啟', '외부 브라우저에서 열기')}><ExternalLink /></button>
            </div>

            {(importPhase !== 'idle' || browserError) && <div className={`reference-browser-progress${browserError || importPhase === 'error' ? ' error' : ''}`} role={browserError ? 'alert' : 'progressbar'} aria-label={browserError || importError || importLabel} aria-valuemin={browserError ? undefined : 0} aria-valuemax={browserError ? undefined : 100} aria-valuenow={browserError ? undefined : importProgress}>
              <span style={{ width: `${browserError ? 100 : importProgress}%` }} />
            </div>}
          </header>

          {showNinjaGuide && <section className={`reference-ninja-guide${ninjaCharacterPage ? ' ready' : ''}${ninjaImportBusy ? ' busy' : ''}${ninjaImportComplete ? ' complete' : ''}${ninjaImportFailed ? ' error' : ''}`} aria-label={l('Ninja import guide', '忍者网导入说明', '忍者網匯入說明', '닌자 가져오기 안내')}>
            <div className="reference-ninja-guide-intro">
              <span className="reference-ninja-guide-icon" aria-hidden="true"><BookOpen /></span>
              <span className="reference-ninja-guide-heading">
                <span className="reference-ninja-guide-title-line">
                  <strong>{l('Import from Ninja', '从忍者网导入构筑', '從忍者網匯入構築', '닌자에서 빌드 가져오기')}</strong>
                  <span className="reference-ninja-guide-progress">{ninjaStepLabel}</span>
                </span>
                <span title={ninjaGuideStatus}>{ninjaGuideStatus}</span>
              </span>
            </div>
            <ol className="reference-ninja-guide-steps" aria-label={l('Import steps', '导入步骤', '匯入步驟', '가져오기 단계')}>
              <li className={`reference-ninja-guide-step${ninjaCharacterPage || ninjaImportBusy || ninjaImportComplete ? ' complete' : ' current'}`} aria-current={!ninjaCharacterPage && !ninjaImportBusy && !ninjaImportComplete ? 'step' : undefined}>
                <span className="reference-ninja-step-number" aria-hidden="true">1</span>
                <span className="reference-ninja-step-copy">
                  <span className="reference-ninja-step-title">
                    <strong>{l('Open a character build page', '打开角色构筑页', '開啟角色構築頁', '캐릭터 빌드 페이지 열기')}</strong>
                    <span className="reference-ninja-step-state">{ninjaCharacterPage || ninjaImportBusy || ninjaImportComplete ? l('Done', '已完成', '已完成', '완료') : l('Current', '当前', '目前', '현재')}</span>
                  </span>
                  <small>{l('Pick a build or character from the list', '从流派列表或角色列表中点开一个角色', '從流派列表或角色列表中點開一個角色', '목록에서 빌드나 캐릭터를 선택합니다')}</small>
                </span>
              </li>
              <li className={`reference-ninja-guide-step${ninjaImportBusy || ninjaImportComplete ? ' complete' : ninjaCharacterPage ? ' current' : ''}`} aria-current={ninjaCharacterPage && !ninjaImportBusy && !ninjaImportComplete ? 'step' : undefined}>
                <span className="reference-ninja-step-number" aria-hidden="true">2</span>
                <span className="reference-ninja-step-copy">
                  <span className="reference-ninja-step-title">
                    <strong>{l('Click “导入到 SuperPoE” at the top right', '点击网页右上角「导入到 SuperPoE」', '點擊網頁右上角「导入到 SuperPoE」', '오른쪽 위의 “导入到 SuperPoE” 클릭')}</strong>
                    <span className="reference-ninja-step-state">{ninjaImportBusy || ninjaImportComplete ? l('Done', '已完成', '已完成', '완료') : ninjaCharacterPage ? l('Current', '当前', '目前', '현재') : l('Next', '下一步', '下一步', '다음')}</span>
                  </span>
                  <small>{l('The button appears automatically on character pages', '进入角色构筑页后，按钮会自动出现', '進入角色構築頁後，按鈕會自動出現', '캐릭터 페이지에서 버튼이 자동으로 표시됩니다')}</small>
                </span>
              </li>
              <li className={`reference-ninja-guide-step${ninjaImportComplete ? ' complete' : ninjaImportBusy ? ' current' : ''}`} aria-current={ninjaImportBusy ? 'step' : undefined}>
                <span className="reference-ninja-step-number" aria-hidden="true">3</span>
                <span className="reference-ninja-step-copy">
                  <span className="reference-ninja-step-title">
                    <strong>{l('Saved as a new build and opened', '作为新构筑保存并打开', '作為新構築儲存並開啟', '새 빌드로 저장 후 열기')}</strong>
                    <span className="reference-ninja-step-state">{ninjaImportComplete ? l('Done', '已完成', '已完成', '완료') : ninjaImportBusy ? l('Current', '当前', '目前', '현재') : l('Next', '下一步', '下一步', '다음')}</span>
                  </span>
                  <small>{l('The editor opens so you can inspect and edit it', '保存后进入编辑器，继续查看与编辑该构筑', '儲存後進入編輯器，繼續檢視與編輯該構築', '저장 후 편집기에서 확인하고 수정할 수 있습니다')}</small>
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
              title={l(
                'When enabled, builds imported from this page keep auto-update on and check for changes every 5 minutes. The previous version is kept when an update is applied.',
                '开启后，从这里新导入的构筑会启用自动更新，每 5 分钟检查一次变化；应用更新前保留上一版。',
                '開啟後，從這裡新匯入的構築會啟用自動更新，每 5 分鐘檢查一次變化；套用更新前保留上一版。',
                '켜면 이 페이지에서 새로 가져온 빌드에 자동 업데이트가 적용되어 5분마다 변경 사항을 확인합니다. 업데이트 전 이전 버전을 보관합니다.',
              )}
            >
              <span className="reference-ninja-auto-update-copy">
                <strong>{autoUpdate ? l('Auto-update on', '自动更新已开启', '自動更新已開啟', '자동 업데이트 켜짐') : l('Auto-update off', '自动更新已关闭', '自動更新已關閉', '자동 업데이트 꺼짐')}</strong>
                <small>{l('New imports check every 5 min · keep previous', '新导入构筑每 5 分钟检查 · 保留上一版', '新匯入構築每 5 分鐘檢查 · 保留上一版', '새 가져오기 5분마다 확인 · 이전 버전 보관')}</small>
              </span>
              <span className="reference-browser-switch" aria-hidden="true"><i /></span>
            </button>
          </section>}

          <div className="reference-browser-content" aria-label={l('Reference content', '资料参考内容', '資料參考內容', '참고 자료 내용')}>
            <div ref={hostRef} className="reference-tab-host">
              {isHome && <main className="reference-hub-content">
        <section className="reference-hub-hero">
          <div className="reference-hub-hero-copy">
            <span className="reference-hub-hero-mark" aria-hidden="true"><Layers3 /></span>
            <div>
              <span className="reference-hub-eyebrow">{l('Path of Exile 2 directory', '流放之路 2 玩家导航', '流放之路 2 玩家導覽', 'Path of Exile 2 플레이어 디렉터리')}</span>
              <h2>{l('Reference navigation', '资料站导航', '資料站導覽', '참고 사이트 탐색')}</h2>
              <p>{l('Pick a destination to open it in a new tab on this page. The directory stays pinned as the homepage.', '点击站点即可在当前页面的新标签页打开。资料导航是固定首页，始终保留且不能关闭。', '點擊站點即可在目前頁面的新分頁開啟。資料導覽是固定首頁，始終保留且不能關閉。', '사이트를 선택하면 현재 페이지의 새 탭에서 열립니다. 이 디렉터리는 항상 유지되는 고정 홈입니다.')}</p>
            </div>
          </div>
          <div className="reference-hub-hero-side">
            <span className="reference-hub-status active">
              <i aria-hidden="true" />
              <span>{l('Pinned homepage', '固定首页', '固定首頁', '고정 홈')}</span>
              <small>{l(`${siteTabs.length} site tabs open`, `已打开 ${siteTabs.length} 个站点标签`, `已開啟 ${siteTabs.length} 個站點分頁`, `사이트 탭 ${siteTabs.length}개 열림`)}</small>
            </span>
            <div className="reference-hub-hero-actions">
              <button type="button" className="reference-hub-secondary" onClick={startCreate}>
                <Plus aria-hidden="true" />
                <span>{l('Add site', '新增站点', '新增站點', '사이트 추가')}</span>
              </button>
            </div>
          </div>
        </section>

        <section className="reference-hub-toolbar" aria-label={l('Directory filters', '导航筛选', '導覽篩選', '디렉터리 필터')}>
          <label className="reference-hub-search">
            <Search aria-hidden="true" />
            <input
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={l('Search sites, categories or domains', '搜索站点、分类或域名', '搜尋站點、分類或網域', '사이트, 분류 또는 도메인 검색')}
              aria-label={l('Search reference sites', '搜索资料站', '搜尋資料站', '참고 사이트 검색')}
            />
            {query && <button type="button" onClick={() => setQuery('')} aria-label={l('Clear search', '清空搜索', '清除搜尋', '검색 지우기')} title={l('Clear search', '清空搜索', '清除搜尋', '검색 지우기')}><X /></button>}
          </label>
          <div className="reference-hub-filters" role="group" aria-label={l('Site categories', '站点分类', '站點分類', '사이트 분류')}>
            <button type="button" className={category === 'all' ? 'active' : ''} aria-pressed={category === 'all'} onClick={() => setCategory('all')}>
              <Layers3 aria-hidden="true" />
              <span>{l('All', '全部', '全部', '전체')}</span>
              <small>{sites.length}</small>
            </button>
            <button type="button" className={category === 'favorites' ? 'active' : ''} aria-pressed={category === 'favorites'} onClick={() => setCategory('favorites')}>
              <Star aria-hidden="true" />
              <span>{l('My favorites', '我的喜好', '我的喜好', '내 즐겨찾기')}</span>
              <small>{favoriteIds.size}</small>
            </button>
            {categoryOptions.map(({ key, count }) => {
              const Icon = CATEGORY_META[key].icon
              return <button key={key} type="button" className={category === key ? 'active' : ''} aria-pressed={category === key} onClick={() => setCategory(key)}>
                <Icon aria-hidden="true" />
                <span>{translate(lang, CATEGORY_META[key].label)}</span>
                <small>{count}</small>
              </button>
            })}
          </div>
        </section>

        {!bridge && <p className="reference-hub-notice" role="status">{l('The embedded reference browser requires the Windows desktop app. Site cards will use your external browser here.', '内嵌资料浏览器需要 Windows 桌面版。当前环境点击站点会改用外部浏览器打开。', '內嵌資料瀏覽器需要 Windows 桌面版。目前環境點擊站點會改用外部瀏覽器開啟。', '내장 참고 브라우저는 Windows 데스크톱 앱에서 사용할 수 있습니다. 여기서는 외부 브라우저로 열립니다.')}</p>}
        {(notice || browserError) && <p className="reference-hub-notice error" role="status">{notice || `${l('Reference browser unavailable', '资料浏览器暂时不可用', '資料瀏覽器暫時無法使用', '참고 브라우저를 사용할 수 없습니다')} · ${browserError}`}</p>}

        <section className="reference-hub-directory" aria-labelledby="reference-directory-title">
          <header className="reference-hub-directory-head">
            <div>
              <span>{l('Directory', '站点目录', '站點目錄', '디렉터리')}</span>
              <h3 id="reference-directory-title">{category === 'all'
                ? l('All reference sites', '全部资料站', '全部資料站', '모든 참고 사이트')
                : category === 'favorites'
                  ? l('My favorites', '我的喜好', '我的喜好', '내 즐겨찾기')
                  : translate(lang, CATEGORY_META[category].label)}</h3>
            </div>
            <small>{l(`${filteredSites.length} of ${sites.length} sites`, `显示 ${filteredSites.length} / ${sites.length} 个站点`, `顯示 ${filteredSites.length} / ${sites.length} 個站點`, `${sites.length}개 중 ${filteredSites.length}개 표시`)}</small>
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
                  <button type="button" className="reference-hub-card-main" onClick={() => void openSite(entry)} title={l(`Open ${label} in a new tab`, `在新标签页打开 ${label}`, `在新分頁開啟 ${label}`, `새 탭에서 ${label} 열기`)}>
                    <span className="reference-hub-card-icon" aria-hidden="true"><Icon /></span>
                    <span className="reference-hub-card-copy">
                      <span className="reference-hub-card-meta">
                        <span>{translate(lang, CATEGORY_META[meta.category].label)}</span>
                        {entry.builtIn && <span className="recommended">{l('Recommended', '推荐', '推薦', '추천')}</span>}
                        {isActive && <span className="active"><i aria-hidden="true" />{l('Active tab', '当前标签', '目前分頁', '현재 탭')}</span>}
                      </span>
                      <strong>{label}</strong>
                      <span className="reference-hub-card-description">{translate(lang, meta.description)}</span>
                      <span className="reference-hub-card-host">{displayHost(entry.url)}</span>
                    </span>
                    <span className="reference-hub-card-open" aria-hidden="true">
                      {isBusy ? <LoaderCircle className="spinning" /> : <MonitorPlay />}
                      <span>{isBusy ? l('Opening tab', '正在打开标签', '正在開啟分頁', '탭 여는 중') : l('Open in new tab', '新标签页打开', '新分頁開啟', '새 탭에서 열기')}</span>
                      <ChevronRight />
                    </span>
                  </button>
                  <footer className="reference-hub-card-actions">
                    <button type="button" className={favoriteIds.has(entry.id) ? 'favorite active' : 'favorite'} onClick={(event) => { event.stopPropagation(); toggleFavorite(entry) }} title={favoriteIds.has(entry.id) ? l('Remove from favorites', '取消喜好', '取消喜好', '즐겨찾기 해제') : l('Add to favorites', '加入喜好', '加入喜好', '즐겨찾기에 추가')} aria-label={favoriteIds.has(entry.id) ? l('Remove from favorites', '取消喜好', '取消喜好', '즐겨찾기 해제') : l('Add to favorites', '加入喜好', '加入喜好', '즐겨찾기에 추가')}>
                      <Star aria-hidden="true" fill={favoriteIds.has(entry.id) ? 'currentColor' : 'none'} />
                      <span>{favoriteIds.has(entry.id) ? l('Favorite', '已喜好', '已喜好', '즐겨찾기됨') : l('Favorite', '喜好', '喜好', '즐겨찾기')}</span>
                    </button>
                    <button type="button" onClick={() => openInExternalBrowser(entry.url)} title={l('Open in external browser', '在外部浏览器打开', '在外部瀏覽器開啟', '외부 브라우저에서 열기')}>
                      <ExternalLink aria-hidden="true" />
                      <span>{l('External', '外部打开', '外部開啟', '외부 열기')}</span>
                    </button>
                    <span>
                      <button type="button" onClick={() => startEdit(entry)} title={l('Edit site', '编辑资料站', '編輯資料站', '사이트 편집')} aria-label={l('Edit site', '编辑资料站', '編輯資料站', '사이트 편집')}><Pencil aria-hidden="true" /></button>
                      <button type="button" disabled={sites.length <= 1} onClick={() => handleDeleteSite(entry)} title={l('Delete site', '删除资料站', '刪除資料站', '사이트 삭제')} aria-label={l('Delete site', '删除资料站', '刪除資料站', '사이트 삭제')}><Trash2 aria-hidden="true" /></button>
                    </span>
                  </footer>
                </article>
              })}
            </div>
            : <div className="reference-hub-empty">
              {category === 'favorites' && !normalizedQuery ? <Star aria-hidden="true" /> : <Search aria-hidden="true" />}
              <strong>{category === 'favorites' && !normalizedQuery
                ? l('No favorite sites yet', '还没有收藏资料站', '還沒有收藏資料站', '즐겨찾기한 사이트가 없습니다')
                : l('No matching sites', '没有匹配的资料站', '沒有符合的資料站', '일치하는 사이트가 없습니다')}</strong>
              <span>{category === 'favorites' && !normalizedQuery
                ? l('Select the star on a site card to keep it here.', '点击站点卡片上的星标，就能把它保留在这里。', '點擊站點卡片上的星標，就能把它保留在這裡。', '사이트 카드의 별표를 눌러 여기에 보관하세요.')
                : l('Try another keyword or category.', '换一个关键词或分类试试。', '換一個關鍵字或分類試試。', '다른 검색어나 분류를 시도하세요.')}</span>
              <button type="button" className="reference-hub-secondary" onClick={() => { setQuery(''); setCategory('all') }}>{category === 'favorites' && !normalizedQuery
                ? l('View all sites', '查看全部站点', '查看全部站點', '모든 사이트 보기')
                : l('Clear filters', '清空筛选', '清除篩選', '필터 지우기')}</button>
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
              <span>{l('Reference site', '资料站', '資料站', '참고 사이트')}</span>
              <h3 id="reference-editor-title">{editingId ? l('Edit site', '编辑资料站', '編輯資料站', '사이트 편집') : l('Add site', '新增资料站', '新增資料站', '사이트 추가')}</h3>
            </div>
            <button type="button" className="reference-hub-dialog-close" onClick={cancelEditor} title={l('Close', '关闭', '關閉', '닫기')} aria-label={l('Close', '关闭', '關閉', '닫기')}><X /></button>
          </header>
          <form onSubmit={handleSaveSite}>
            <p>{l('Sites open in a tab on this page with the persistent reference session and accept same-origin HTTPS navigation only.', '资料站会在当前页面的新标签中打开，使用持久化会话，仅允许同源 HTTPS 跳转。', '資料站會在目前頁面的新分頁中開啟，使用持久化工作階段，僅允許同源 HTTPS 跳轉。', '사이트는 현재 페이지의 새 탭에서 영구 참고 세션으로 열리며 동일 출처 HTTPS 이동만 허용합니다.')}</p>
            <label>
              <span>{l('Name', '名称', '名稱', '이름')}</span>
              <input value={draftName} maxLength={REFERENCE_SITE_LIMITS.maxNameLength} onChange={event => setDraftName(event.target.value)} placeholder={l('My reference site', '我的资料站', '我的資料站', '내 참고 사이트')} autoFocus />
            </label>
            <label>
              <span>{l('HTTPS URL', 'HTTPS 地址', 'HTTPS 網址', 'HTTPS URL')}</span>
              <input type="url" value={draftUrl} maxLength={REFERENCE_SITE_LIMITS.maxUrlLength} onChange={event => setDraftUrl(event.target.value)} placeholder="https://example.com" />
            </label>
            <label>
              <span>{l('Category', '分类', '分類', '분류')}</span>
              <select value={draftCategory} onChange={event => setDraftCategory(event.target.value as ReferenceCategory)}>
                {(Object.keys(CATEGORY_META) as ReferenceCategory[]).map(key => <option key={key} value={key}>{translate(lang, CATEGORY_META[key].label)}</option>)}
              </select>
            </label>
            {formError && <small className="reference-hub-form-error" role="alert">{formError}</small>}
            <footer>
              <button type="button" className="reference-hub-secondary" onClick={cancelEditor}><X aria-hidden="true" />{l('Cancel', '取消', '取消', '취소')}</button>
              <button type="submit" className="reference-hub-primary"><Check aria-hidden="true" />{editingId ? l('Save changes', '保存修改', '儲存修改', '변경 저장') : l('Add to directory', '添加到导航', '新增到導覽', '디렉터리에 추가')}</button>
            </footer>
          </form>
        </section>
      </div>}
    </div>
  </>
}