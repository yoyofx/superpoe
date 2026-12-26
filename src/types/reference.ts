export type ReferenceSiteId = string

export type ReferenceCategory = 'builds' | 'database' | 'trade' | 'tools' | 'official' | 'custom'

export interface ReferenceSiteConfig {
  id: ReferenceSiteId
  name: string
  url: string
  builtIn?: boolean
  category?: ReferenceCategory
  favorite?: boolean
}

export type ReferenceNavigationCommand = 'home' | 'back' | 'forward' | 'reload' | 'stop'

export type ReferenceConnectionStatus = 'idle' | 'loading' | 'connected' | 'error'

export type ReferenceTabKind = 'home' | 'site'

export interface ReferenceTabState {
  id: string
  kind: ReferenceTabKind
  siteId: ReferenceSiteId | null
  siteName: string
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  connectionStatus: ReferenceConnectionStatus
  error?: string
}

export interface ReferenceBrowserState {
  activeTabId: string
  tabs: ReferenceTabState[]
}

export interface ReferencePoeNinjaImportResult {
  code: string
  sourceUrl: string
  suggestedName: string
}

export type ReferencePoeNinjaImportEvent =
  | { status: 'loading'; sourceUrl: string }
  | { status: 'success'; result: ReferencePoeNinjaImportResult }
  | { status: 'error'; sourceUrl: string; error: string }
