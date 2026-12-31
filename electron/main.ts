import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, powerMonitor, protocol, safeStorage, screen, session, shell, type IpcMainEvent, type IpcMainInvokeEvent, type Rectangle } from 'electron'
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { gameRadarRouteModes, isGameRadarMarkerScale, isGameRadarOutlineOpacity, type GameRadarRouteMode } from '../src/types/gameRadar.js'
import { gameRadarIconLayers } from '../src/types/gameRadarIcons.js'
import { execFile } from 'node:child_process'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { parseWeGameShareCode, requestPoe2dbBuild } from './poe2dbClient.js'
import { requestPoeNinjaBuild } from './poeNinjaClient.js'
import { readPoeNinjaCharacterPage } from './poeNinjaCharacterPage.js'
import { setupAutoUpdater } from './updater.js'
import type { UpdateChannel } from './updater.js'
import { PobLuaService } from './pobLuaService.js'
import { recognizeScreenshot } from './agent/localOcr.js'
import { createTrialQueue } from './agent/trialQueue.js'
import { AgentMcp } from './agent/agentMcp.js'
import { offerQuery } from './agent/officialOffers.js'
import { generateBuildQuery, damageSearchWeights } from './buildTradeQuery.js'
import { createCraftPlanner } from './craftPlanner.js'
import { supportCatalog } from './agent/supportOptions.js'
import { AgentService, parseAgentQuestion } from './agent/agentService.js'
import { AgentHistory } from './agent/agentHistory.js'
import { AgentQuickWindow } from './agent/agentQuickWindow.js'
import { createKnowledgeLocale } from './agent/knowledgeLocale.js'
import { AgentSettingsStore } from './agent/agentSettings.js'
import type { CalcApiResponse } from '../src/types/calc.js'
import { canonicalToLegacySnapshot, normalizePobItemForLua, PobItemBridge } from './pobItemBridge.js'
import { detectItemRawLanguage, ItemTranslationIndex, type ItemRawLanguage } from './itemTranslationIndex.js'
import { ItemIconIndex } from './itemIconIndex.js'
import { MarketViewManager, marketBrowserPartition, type MarketNavigationCommand, type MarketPageCommand, type MarketRealm } from './marketView.js'
import { consumeMarketBrowserReset, writeMarketBrowserResetMarker } from './marketBrowserReset.js'
import { isValidSearchCode, MAX_SEARCH_CODE_LENGTH, parseOfficialSearchUrl } from './marketSearch.js'
import { CommunityViewManager, type CommunityNavigationCommand } from './communityView.js'
import { ReferenceViewManager, type ReferenceNavigationCommand, validateReferenceSite } from './referenceView.js'
import { TradeCredentialStore } from './tradeCredentialStore.js'
import { EquipmentLibraryRepository, equipmentSourceKey, fingerprintLibraryItem, pobSourceKey } from './equipmentLibraryRepository.js'
import { applyMarketListingPreview, convertOfficialMarketListing, tradeListingPreviews, type MarketStatTextResolution } from './marketListing.js'
import { addMissingFavoriteAffixTiers, hasMissingFavoriteAffixTiers } from './marketFavoriteAffixTiers.js'
import type {
  EquipmentCollectionRoot, EquipmentLibraryEntry, EquipmentLibraryFilter, EquipmentLibraryFolderInput, EquipmentLibraryFolderPatch, EquipmentLibraryItemInput,
  EquipmentLibraryMetadataPatch, EquipmentLibraryMoveInput, EquipmentLibrarySource, EquipmentTradeSearchRequest, LibraryTreeScope, MarketDomListingRef, MarketMonitorSettings, MonitorTaskPriority,
  MarketPageAffixGroup, MarketListingAffixGroupKind, MarketPageDefenseStats, MarketPageListingRarity, MarketPageListingSummary, MarketPageWeaponStats, SavedMarketSearchInput, SavedMarketSearchPatch, TradePriceCheckCriteria, TradePriceCheckPrepareRequest,
  TradePriceCheckSearchRequest,
  PriceCheckOpenRequest, LibraryModifierGroup,
  LibraryItemSnapshot, FindBetterSearchOptions, TradeXiletradeFilters,
  PriceCheckListingView, MarketBrowserResetRequest,
} from '../src/types/market.js'
import type { MarketFilterMutation } from '../src/types/marketFilter.js'
import { OfficialTradeProvider, TradeReferenceDataCache, projectTradeModifiers, type CatalogSnapshot, type TradeSearchListingReference } from './tradeService.js'
import { ClientLogger } from './clientLogger.js'
import { GameWindowService } from './gameWindowService.js'
import { GameOverlayProbe } from './gameOverlayProbe.js'
import { Poe2MemoryCoordinator } from './poe2MemorySession.js'
import { GameLogTimerController } from './gameLogTimer.js'
import { MarketMonitoringCoordinator } from './marketMonitoring.js'
import { OpportunityOverlayController } from './opportunityOverlay.js'
import { ReferenceOverlayWindowManager } from './referenceOverlayWindow.js'
import type { ReferencePoeNinjaImportEvent } from '../src/types/reference.js'
import { CurrencyMarketService } from './currencyMarket/currencyMarketService.js'
import { LiveFilterService } from './currencyMarket/liveFilterService.js'
import { supplementCatalogFromMarket, supplementLineageSupports, type FilterCatalogLocale, type LineageSupportCatalogEntry } from '../src/engine/filterCatalogSupplement.js'
import { buildFilterPlanCatalog } from '../src/engine/liveFilter.js'
import { downloadNeverSinkFilter, loadNeverSinkCatalog, normalizeNeverSinkCatalog, type NeverSinkCatalog, type NeverSinkFetch } from '../src/engine/neverSinkCatalog.js'
import { desktopText, isUiLanguage, type UiLanguage } from './uiLocale.js'
import { PriceCheckCoordinator } from './priceCheck/PriceCheckCoordinator.js'
import { PriceCheckWindowManager } from './priceCheck/PriceCheckWindowManager.js'
import { FindBetterWindowManager } from './findBetterWindow.js'
import { EquipmentTryOnWindowManager } from './equipmentTryOnWindow.js'
import { EquipmentCalculatorWindowManager } from './equipmentCalculatorWindow.js'
import { TimerWindowManager } from './timerWindow.js'
import { MainWindowFrameController } from './mainWindowFrame.js'
import { migrateMacros } from './macroMigration.js'
import { MacroService } from './macroService.js'
import { ControllerGamepadService } from './controllerGamepadService.js'
import { ControllerCoopService } from './controllerCoopService.js'
import { ControllerCoopStore } from './controllerCoopStore.js'
import { registerControllerCoopIpc } from './controllerCoopIpc.js'
import type { MacroInputMode } from '../src/types/macro.js'
import { AutoPotionService } from './autoPotionService.js'
import type { AutoPotionResource } from './autoPotionService.js'
import { marketEnhancementWindowBounds } from './marketWindowBounds.js'
import { campaignSegmentForAreaId } from './campaignAreaRules.js'
import type { CampaignLogTrackingState } from '../src/types/campaignStats.js'
import { detectGameDirectory, inspectGameDirectory } from './gameDirectoryService.js'
import { launchGameClient } from './gameLaunchService.js'
import type { GameLaunchResult } from '../src/types/gameDirectory.js'
import { GameClipboardService, processIsElevated } from './priceCheck/GameClipboardService.js'
import { modifierTextLocale, parseTierAnnotations, parsedTradeValue, applyXiletradeParseEvidence, looksLikeGameClipboardItem, parseXiletradeItemText, type CanonicalStatContext, type CanonicalStatMatch, type XiletradeItemParseResult } from './xiletradeItemParser.js'
import { matchXiletradeModifier, XiletradeDataCatalog, XiletradeModifierMatcher } from './xiletradeDataCatalog.js'
import { DEFAULT_PRICE_CHECK_HOTKEY, MAX_MONITOR_NAME_LENGTH, XILETRADE_DEFAULT_LISTED_STATUS } from '../src/types/market.js'
import { buildMarketPageTranslation } from './marketPageTranslationCatalog.js'
import { buildOfficialItemCategoryPairs, mergeOfficialItemCategoryPairs } from '../src/engine/marketOfficialSuggestions.js'
import { MarketPageTranslator } from '../src/engine/marketPageTranslation.js'
import { buildOfficialMarketStatEntries } from '../src/engine/marketStatPicker.js'
import { MarketStatPickerCatalog } from './marketStatPickerCatalog.js'
import { MAX_SUPERPOE_BACKUP_FILE_SIZE, SUPERPOE_BACKUP_EXTENSION, type SuperPoeBackupMainData } from '../src/engine/superPoeBackup.js'
import type { EquipmentTryOnOpenRequest } from '../src/types/tryOn.js'
import type { EquipmentCalculatorPayload } from '../src/types/equipmentCalculator.js'
import type { AgentBuildSnapshot } from '../src/types/agent.js'
import type { EquipmentDiffStat, EquipmentDifferenceResult } from '../src/equipmentDifference/types.js'

// 开发模式下终端若提前退出，stdout 会变成断管，主进程写日志会抛 EPIPE 并弹出崩溃框。
// 这里吞掉控制台写错误，保证调试日志永远不会拖垮应用。
if (process.platform === 'win32') {
  const guardConsole = (method: 'log' | 'info' | 'warn' | 'error') => {
    const original = console[method] as (...args: unknown[]) => void
    console[method] = (...args: unknown[]) => {
      try { original(...args) } catch { /* 忽略断管写错误 */ }
    }
  }
  guardConsole('log')
  guardConsole('info')
  guardConsole('warn')
  guardConsole('error')
}

const currentDir = path.dirname(fileURLToPath(import.meta.url))
const preloadPath = path.join(currentDir, 'preload.js')
const equipmentTryOnPreloadPath = path.join(currentDir, 'equipmentTryOnPreload.cjs')
const priceCheckPreloadPath = path.join(currentDir, 'priceCheckPreload.cjs')
const findBetterPreloadPath = path.join(currentDir, 'findBetterPreload.cjs')
const timerPreloadPath = path.join(currentDir, 'timerPreload.cjs')
const rendererUrl = process.env.ELECTRON_RENDERER_URL
const desktopTest = !app.isPackaged && rendererUrl && /^http:\/\/(localhost|127\.0\.0\.1):3000\/?$/.test(rendererUrl) ? process.env.SUPERPOE_DESKTOP_TEST : undefined
const debugPort = process.env.SUPERPOE_DEBUG_PORT
if (debugPort && /^\d+$/.test(debugPort)) app.commandLine.appendSwitch('remote-debugging-port', debugPort)
const packageMetadata = JSON.parse(readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')) as {
  name?: string
  build?: { productName?: string; appId?: string }
}
const productName = packageMetadata.build?.productName || packageMetadata.name
if (!productName) throw new Error('package.json must define build.productName or name')
const windowTitle = `SuperPoE2 v${app.getVersion()}`
const appUserModelId = packageMetadata.build?.appId || 'com.yoyofx.superpoe'
const SUPERPOE_BUILD_EXTENSION = '.spoe'
const VIGEMBUS_DRIVER_URL = 'https://github.com/nefarius/ViGEmBus/releases/download/v1.22.0/ViGEmBus_1.22.0_x64_x86_arm64.exe'

async function downloadAndOpenVirtualGamepadDriver(): Promise<void> {
  const response = await net.fetch(VIGEMBUS_DRIVER_URL)
  if (!response.ok) throw new Error('虚拟手柄驱动下载失败，HTTP ' + response.status)
  const installer = Buffer.from(await response.arrayBuffer())
  if (installer.length === 0) throw new Error('虚拟手柄驱动下载内容为空')
  const directory = path.join(app.getPath('temp'), 'SuperPoE2')
  mkdirSync(directory, { recursive: true })
  const installerPath = path.join(directory, 'ViGEmBus_1.22.0_x64_x86_arm64.exe')
  writeFileSync(installerPath, installer)
  const openError = await shell.openPath(installerPath)
  if (openError) throw new Error(openError)
}
const SUPERPOE_BUILD_FILE_CLASS = 'SuperPoE Build'
const MAX_SUPERPOE_BUILD_FILE_SIZE = 10_000_000
const BAIDU_TONGJI_SITE_ID = '725c4f84e1ae27957234928bcb47a47d'
const execFileAsync = promisify(execFile)

interface GameBuildFilePayload {
  content: string
  fileName: string
}

interface NativeBuildFilePayload {
  content: string
  fileName: string
}

interface NativeBuildOpenResult {
  canceled: boolean
  filePath?: string
  content?: string
  error?: string
}

interface AnalysisImagePayload {
  dataUrl: string
  fileName: string
}

interface AnalysisImageCapturePayload {
  x: number
  y: number
  width: number
  height: number
  scale?: number
}

function validateAnalysisImageDataUrl(value: unknown): string {
  if (typeof value !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value) || value.length > 60_000_000) {
    throw new Error('Invalid analysis image data')
  }
  return value
}

function validateAnalysisImagePayload(value: unknown): AnalysisImagePayload {
  if (!value || typeof value !== 'object') throw new Error('Invalid analysis image payload')
  const payload = value as Partial<AnalysisImagePayload>
  const dataUrl = validateAnalysisImageDataUrl(payload.dataUrl)
  const baseName = path.basename(typeof payload.fileName === 'string' ? payload.fileName : 'SuperPoE Build Gains.png')
  const safeName = baseName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim() || 'SuperPoE Build Gains.png'
  return { dataUrl, fileName: safeName.toLowerCase().endsWith('.png') ? safeName : `${safeName}.png` }
}

function validateAnalysisImageCapturePayload(value: unknown): AnalysisImageCapturePayload {
  if (!value || typeof value !== 'object') throw new Error('Invalid analysis image capture payload')
  const payload = value as Partial<AnalysisImageCapturePayload>
  const finite = (input: unknown, fallback: number) => typeof input === 'number' && Number.isFinite(input) ? input : fallback
  const x = finite(payload.x, 0)
  const y = finite(payload.y, 0)
  const width = finite(payload.width, 0)
  const height = finite(payload.height, 0)
  const scale = finite(payload.scale, 1)
  if (x < 0 || y < 0 || width < 1 || height < 1 || width > 16_384 || height > 16_384 || scale < .25 || scale > 2) {
    throw new Error('Analysis image capture dimensions are out of range')
  }
  if (width * height * scale * scale > 100_000_000) throw new Error('Analysis image is too large')
  return { x, y, width, height, scale }
}

function validateNativeBuildFilePayload(value: unknown): NativeBuildFilePayload {
  if (!value || typeof value !== 'object') throw new Error('Invalid SuperPoE build payload')
  const payload = value as Partial<NativeBuildFilePayload>
  if (typeof payload.content !== 'string' || !payload.content || Buffer.byteLength(payload.content, 'utf8') > MAX_SUPERPOE_BUILD_FILE_SIZE) {
    throw new Error('Invalid SuperPoE build content')
  }
  const parsed = JSON.parse(payload.content) as { format?: unknown; schemaVersion?: unknown }
  if (!parsed || parsed.format !== 'superpoe-build' || parsed.schemaVersion !== 1) {
    throw new Error('Invalid SuperPoE build format')
  }
  const baseName = path.basename(typeof payload.fileName === 'string' ? payload.fileName : 'SuperPoE Build.spoe')
  const safeName = baseName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim() || 'SuperPoE Build.spoe'
  return {
    content: payload.content,
    fileName: safeName.toLowerCase().endsWith(SUPERPOE_BUILD_EXTENSION) ? safeName : `${safeName}${SUPERPOE_BUILD_EXTENSION}`,
  }
}

function validateBackupFilePayload(value: unknown): NativeBuildFilePayload {
  if (!value || typeof value !== 'object') throw new Error('Invalid SuperPoE backup payload')
  const payload = value as Partial<NativeBuildFilePayload>
  if (typeof payload.content !== 'string' || !payload.content || Buffer.byteLength(payload.content, 'utf8') > MAX_SUPERPOE_BACKUP_FILE_SIZE) {
    throw new Error('Invalid SuperPoE backup content')
  }
  const parsed = JSON.parse(payload.content) as { format?: unknown; schemaVersion?: unknown }
  if (!parsed || parsed.format !== 'superpoe-backup' || parsed.schemaVersion !== 1) {
    throw new Error('Invalid SuperPoE backup format')
  }
  const baseName = path.basename(typeof payload.fileName === 'string' ? payload.fileName : 'SuperPoE backup.spoe-backup')
  const safeName = baseName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim() || 'SuperPoE backup.spoe-backup'
  return {
    content: payload.content,
    fileName: safeName.toLowerCase().endsWith(`.${SUPERPOE_BACKUP_EXTENSION}`) ? safeName : `${safeName}.${SUPERPOE_BACKUP_EXTENSION}`,
  }
}

function readNativeBuildFile(filePath: string): NativeBuildOpenResult {
  const resolvedPath = path.resolve(filePath)
  if (path.extname(resolvedPath).toLowerCase() !== SUPERPOE_BUILD_EXTENSION) throw new Error('Only .spoe build files can be opened')
  const content = readFileSync(resolvedPath, 'utf8')
  if (!content || Buffer.byteLength(content, 'utf8') > MAX_SUPERPOE_BUILD_FILE_SIZE) throw new Error('Invalid SuperPoE build file size')
  return { canceled: false, filePath: resolvedPath, content }
}

async function readWindowsRegistryValue(key: string, valueName: string): Promise<string | null> {
  const regExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')
  try {
    const { stdout } = await execFileAsync(regExe, ['QUERY', key, '/v', valueName], { encoding: 'utf8', windowsHide: true })
    const escapedName = valueName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return stdout.match(new RegExp(`^\\s*${escapedName}\\s+REG_\\w+\\s+(.+?)\\s*$`, 'mi'))?.[1] ?? null
  } catch {
    return null
  }
}

async function writeWindowsRegistryValue(key: string, valueName: string | null, data: string): Promise<void> {
  const regExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe')
  const valueArgs = valueName === null ? ['/ve'] : ['/v', valueName]
  await execFileAsync(regExe, ['ADD', key, ...valueArgs, '/t', 'REG_SZ', '/d', data, '/f'], { windowsHide: true })
}

async function registerWindowsBuildFileAssociation(): Promise<{ registered: true; isDefault: boolean; settingsOpened: boolean }> {
  const classesRoot = 'HKCU\\Software\\Classes'
  const executablePath = process.execPath
  const launchArguments = app.isPackaged ? [] : [app.getAppPath()]
  const openCommand = [executablePath, ...launchArguments, '%1'].map((value) => `"${value.replace(/"/g, '\\"')}"`).join(' ')
  const fileClassKey = `${classesRoot}\\${SUPERPOE_BUILD_FILE_CLASS}`

  const entries: Array<[string, string | null, string]> = [
    [`${classesRoot}\\${SUPERPOE_BUILD_EXTENSION}`, null, SUPERPOE_BUILD_FILE_CLASS],
    [`${classesRoot}\\${SUPERPOE_BUILD_EXTENSION}\\OpenWithProgids`, SUPERPOE_BUILD_FILE_CLASS, ''],
    [fileClassKey, null, 'SuperPoE build file'],
    [`${fileClassKey}\\DefaultIcon`, null, `"${executablePath}",0`],
    [`${fileClassKey}\\shell`, null, 'open'],
    [`${fileClassKey}\\shell\\open`, null, `Open with ${productName}`],
    [`${fileClassKey}\\shell\\open\\command`, null, openCommand],
  ]
  for (const [key, valueName, data] of entries) await writeWindowsRegistryValue(key, valueName, data)

  const userChoice = await readWindowsRegistryValue(
    `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\${SUPERPOE_BUILD_EXTENSION}\\UserChoice`,
    'ProgId',
  )
  const isDefault = !userChoice || userChoice.toLowerCase() === SUPERPOE_BUILD_FILE_CLASS.toLowerCase()
  if (!isDefault) await shell.openExternal('ms-settings:defaultapps')
  return { registered: true, isDefault, settingsOpened: !isDefault }
}

function validateGameBuildPayload(value: unknown): GameBuildFilePayload {
  if (!value || typeof value !== 'object') throw new Error('Invalid game build payload')
  const payload = value as Partial<GameBuildFilePayload>
  if (typeof payload.content !== 'string' || !payload.content || payload.content.length > 5_000_000) {
    throw new Error('Invalid game build content')
  }
  const parsed = JSON.parse(payload.content) as { name?: unknown }
  if (!parsed || typeof parsed !== 'object' || typeof parsed.name !== 'string') {
    throw new Error('Game build must contain a name')
  }
  const baseName = path.basename(typeof payload.fileName === 'string' ? payload.fileName : 'SuperPoE2 Build.build')
  const safeName = baseName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim() || 'SuperPoE2 Build.build'
  return { content: payload.content, fileName: safeName.toLowerCase().endsWith('.build') ? safeName : `${safeName}.build` }
}

function getGameBuildPlannerDirectory(): string {
  if (process.platform === 'linux') {
    const steamOsPath = path.join(
      app.getPath('home'),
      '.local', 'share', 'Steam', 'steamapps', 'compatdata', '2315204395', 'pfx',
      'drive_c', 'users', 'steamuser', 'Documents', 'My Games', 'Path of Exile 2', 'BuildPlanner',
    )
    if (existsSync(path.dirname(steamOsPath))) return steamOsPath
  }
  return path.join(app.getPath('documents'), 'My Games', 'Path of Exile 2', 'BuildPlanner')
}

function writeGameBuildFile(filePath: string, content: string): void {
  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileSync(filePath, content, 'utf8')
}

const appDataPath = app.getPath('appData')
const userDataPath = rendererUrl && process.env.SUPERPOE_USER_DATA
  ? path.resolve(process.env.SUPERPOE_USER_DATA)
  : path.join(appDataPath, productName)
app.setPath('userData', userDataPath)
app.setName(productName)
const authStoragePath = path.join(userDataPath, 'auth', 'session.bin')
const campaignLogTrackingSettingsPath = path.join(userDataPath, 'timer', 'log-tracking.json')
const clientLogger = new ClientLogger(path.join(userDataPath, 'logs'))
let isQuitting = false

// Record fatal main process errors without changing how Electron handles them.
process.on('uncaughtExceptionMonitor', (error, origin) => {
  clientLogger.error('app', 'uncaught-exception', { pid: process.pid, origin, error })
})
process.on('exit', (code) => {
  clientLogger.info('app', 'process-exit', { pid: process.pid, code })
})
const marketLogger = new ClientLogger(path.join(userDataPath, 'logs'), 'market')
clientLogger.info('app', 'process-started', {
  pid: process.pid,
  rendererMode: rendererUrl ? 'development' : 'packaged',
  platform: process.platform,
  arch: process.arch,
})

let marketBrowserResetScheduled = false

function consumePendingMarketBrowserReset(): void {
  consumeMarketBrowserReset({
    userDataPath,
    partitionForRealm: marketBrowserPartition,
    clearCredentialsForRealm: (realm) => tradeCredentialStore.remove(realm),
    logger: marketLogger,
  })
}

if (process.platform === 'win32') app.setAppUserModelId(appUserModelId)

// Register before app ready so absolute paths like `/data/...` resolve under the
// packaged renderer root instead of the filesystem drive root (file:///D:/data/...).
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
])

function getRendererRoot(): string {
  return path.join(app.getAppPath(), 'dist')
}

function getAppIconPath(): string {
  const iconName = process.platform === 'win32' ? 'icon.ico' : 'icon.png'
  const packagedPath = path.join(process.resourcesPath, iconName)
  if (!rendererUrl) return packagedPath

  // Electron's dev executable can reject an ICO while still falling back to
  // its atom icon. The PNG is the same source artwork and is reliably
  // accepted by BrowserWindow.setIcon on Windows.
  const devPngPath = path.join(app.getAppPath(), 'build', 'icon.png')
  const devIcoPath = path.join(app.getAppPath(), 'build', iconName)
  if (existsSync(devPngPath)) return devPngPath
  if (existsSync(devIcoPath)) return devIcoPath
  return packagedPath
}

/**
 * Map an app:// request to a path under dist/.
 * Supports both:
 * - app://localhost/assets/foo.png  (preferred, host = localhost)
 * - app://assets/foo.png            (host-as-path; Chromium sometimes forms this for /assets under custom schemes)
 */
function resolveAppPathname(requestUrl: string): string {
  const url = new URL(requestUrl)
  let pathname = decodeURIComponent(url.pathname || '/')
  const host = url.hostname
  if (host && host !== 'localhost' && host !== '127.0.0.1') {
    pathname = `/${host}${pathname === '/' ? '' : pathname}`
  }
  if (!pathname || pathname === '/') return '/index.html'
  return pathname
}

function registerAppProtocol(): void {
  const rendererRoot = path.normalize(getRendererRoot())
  const rootWithSep = rendererRoot.endsWith(path.sep) ? rendererRoot : rendererRoot + path.sep

  protocol.handle('app', async (request) => {
    try {
      const pathname = resolveAppPathname(request.url)
      const relativePath = pathname.replace(/^\/+/, '')
      const filePath = path.normalize(path.join(rendererRoot, relativePath))
      if (filePath !== rendererRoot && !filePath.startsWith(rootWithSep)) {
        return new Response('Forbidden', { status: 403 })
      }
      const response = await net.fetch(pathToFileURL(filePath).toString())
      if (!response.ok) {
        return new Response(`Not found: ${pathname}`, { status: 404 })
      }
      return response
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return new Response(message, { status: 500 })
    }
  })
}

/**
 * Baidu Tongji site IDs are domain-scoped. Electron's app://localhost origin
 * is not a registered website domain, so Baidu serves an empty hm.js unless
 * the request carries the registered site's Referer. Scope this header
 * override to this site's hm.js/hm.gif requests only; no application URL or
 * user data is put into the header.
 */
function registerBaiduTongjiRequestHeaders(): void {
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['https://hm.baidu.com/hm.js?*', 'https://hm.baidu.com/hm.gif?*'] },
    (details, callback) => {
      let isSiteRequest = false
      try {
        const url = new URL(details.url)
        isSiteRequest = url.pathname === '/hm.js'
          ? url.search === `?${BAIDU_TONGJI_SITE_ID}`
          : url.pathname === '/hm.gif' && url.searchParams.get('si') === BAIDU_TONGJI_SITE_ID
      } catch {
        isSiteRequest = false
      }
      if (isSiteRequest) {
        delete details.requestHeaders.referer
        delete details.requestHeaders.Referer
        details.requestHeaders.Referer = 'http://superpoe2.vip/'
      }
      callback({ requestHeaders: details.requestHeaders })
    },
  )
}

let mainWindow: BrowserWindow | null = null
let mainWindowFrame: MainWindowFrameController | null = null
let marketViewManager: MarketViewManager | null = null

const PRICE_CHECK_CONTEXT_TTL = 10 * 60 * 1_000
const MAX_PRICE_CHECK_CONTEXTS = 24
const MAX_PRICE_CHECK_FETCH_BATCH = 10
interface PriceCheckHideoutContext {
  realm: MarketRealm
  sourceUrl: string
  expiresAt: number
  listings: Map<string, string>
}
const priceCheckHideoutContexts = new Map<string, PriceCheckHideoutContext>()

function prunePriceCheckHideoutContexts(now = Date.now()): void {
  for (const [id, context] of priceCheckHideoutContexts) {
    if (context.expiresAt <= now) priceCheckHideoutContexts.delete(id)
  }
  while (priceCheckHideoutContexts.size > MAX_PRICE_CHECK_CONTEXTS) {
    const oldest = priceCheckHideoutContexts.keys().next().value
    if (typeof oldest !== 'string') break
    priceCheckHideoutContexts.delete(oldest)
  }
}

function createPriceCheckHideoutContext(
  realm: MarketRealm,
  sourceUrl: string,
  references: TradeSearchListingReference[],
): string | undefined {
  const listings = new Map<string, string>()
  for (const reference of references) {
    if (reference.listingId && reference.queryId) listings.set(reference.listingId, reference.queryId)
  }
  if (!listings.size) return undefined
  prunePriceCheckHideoutContexts()
  const id = randomUUID()
  priceCheckHideoutContexts.set(id, {
    realm,
    sourceUrl,
    expiresAt: Date.now() + PRICE_CHECK_CONTEXT_TTL,
    listings,
  })
  prunePriceCheckHideoutContexts()
  return id
}
let communityViewManager: CommunityViewManager | null = null
let referenceViewManager: ReferenceViewManager | null = null
let referenceOverlayWindowManager: ReferenceOverlayWindowManager | null = null

function setMainWindowBorderless(window: BrowserWindow, borderless: boolean): boolean {
  if (!mainWindowFrame) throw new Error('Main window frame is unavailable')
  const applied = mainWindowFrame.setBorderless(borderless)
  if (applied && borderless) window.setAlwaysOnTop(true, 'screen-saver')
  else window.setAlwaysOnTop(false)
  if (!window.isDestroyed()) window.webContents.send('pob2:window-borderless-changed', applied)
  return applied
}

function minimizeBorderlessWindow(window: BrowserWindow): boolean {
  if (!mainWindowFrame?.isBorderless) return false
  try {
    setMainWindowBorderless(window, false)
  } catch (error) {
    console.warn('[Window] Could not restore the main window frame', error)
  }
  if (!window.isDestroyed()) window.minimize()
  setTimeout(() => {
    gameWindowService?.focusGame()
  }, 80)
  return true
}

function importPoeNinjaBuild(url: unknown) {
  return requestPoeNinjaBuild(url, fetch, readPoeNinjaCharacterPage,
    async (sourceUrl) => {
      const fromMain = await referenceViewManager?.readOpenPoeNinjaCharacter(sourceUrl)
      if (fromMain) return fromMain
      return await referenceOverlayWindowManager?.readOpenPoeNinjaCharacter(sourceUrl) ?? ''
    })
}

function broadcastReferencePoeNinjaImport(event: ReferencePoeNinjaImportEvent): void {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('reference:poe-ninja-import', event)
  }
  referenceOverlayWindowManager?.sendPoeNinjaImport(event)
}

function handleReferencePoeNinjaImport(event: ReferencePoeNinjaImportEvent): void {
  broadcastReferencePoeNinjaImport(event)
  if (event.status !== 'loading') return
  const sourceUrl = event.sourceUrl
  void importPoeNinjaBuild(sourceUrl).then((result) => {
    referenceViewManager?.resetPoeNinjaImportButton()
    referenceOverlayWindowManager?.resetPoeNinjaImportButton()
    broadcastReferencePoeNinjaImport({ status: 'success', result })
  }).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    referenceViewManager?.resetPoeNinjaImportButton()
    referenceOverlayWindowManager?.resetPoeNinjaImportButton()
    broadcastReferencePoeNinjaImport({ status: 'error', sourceUrl, error: message })
  })
}
let tradeProvider: OfficialTradeProvider | null = null
let gameWindowService: GameWindowService | null = null
let gamepads: ControllerGamepadService | null = null
let macroService: MacroService | null = null
let controllerCoop: ControllerCoopService | null = null
let autoPotionService: AutoPotionService | null = null
let gameOverlayProbe: GameOverlayProbe | null = null
let poe2MemoryCoordinator: Poe2MemoryCoordinator | null = null
let marketMonitoring: MarketMonitoringCoordinator | null = null
let opportunityOverlay: OpportunityOverlayController | null = null
let currencyMarketService: CurrencyMarketService | null = null
let liveFilterService: LiveFilterService | null = null
let priceCheckCoordinator: PriceCheckCoordinator | null = null
let priceCheckWindowManager: PriceCheckWindowManager | null = null
let findBetterWindowManager: FindBetterWindowManager | null = null
let equipmentTryOnWindowManager: EquipmentTryOnWindowManager | null = null
let equipmentCalculatorWindowManager: EquipmentCalculatorWindowManager | null = null
let equipmentCalculatorCaptureInFlight = false
let equipmentCalculatorClipboardTimer: NodeJS.Timeout | null = null
let equipmentCalculatorListening = false
let equipmentCalculatorLastClipboardText = ''
let equipmentCalculatorLastCapturedRaw = ''
let equipmentCalculatorEnabled = false
let timerWindowManager: TimerWindowManager | null = null
let gameLogTimerController: GameLogTimerController | null = null
let priceCheckHotkey = ''
let priceCheckCaptureInFlight = false
let defaultRealm: MarketRealm = 'global'
let uiLanguage: UiLanguage = 'en'

function readCampaignLogTrackingEnabled(): boolean {
  try {
    const stored = JSON.parse(readFileSync(campaignLogTrackingSettingsPath, 'utf8')) as { enabled?: unknown }
    return stored.enabled === true
  } catch {
    return false
  }
}

let campaignLogTrackingEnabled = readCampaignLogTrackingEnabled()

function getCampaignLogTrackingState(): CampaignLogTrackingState {
  return gameLogTimerController?.getTrackingState() ?? {
    enabled: campaignLogTrackingEnabled,
    logPath: null,
  }
}

function writeCampaignLogTrackingEnabled(enabled: boolean): void {
  mkdirSync(path.dirname(campaignLogTrackingSettingsPath), { recursive: true })
  writeFileSync(campaignLogTrackingSettingsPath, JSON.stringify({ enabled }), 'utf8')
}

function setCampaignLogTrackingEnabled(enabled: boolean): void {
  if (campaignLogTrackingEnabled === enabled) return
  campaignLogTrackingEnabled = enabled
  gameLogTimerController?.setTrackingEnabled(enabled)
  try {
    writeCampaignLogTrackingEnabled(enabled)
  } catch (error) {
    console.warn('[Timer] Could not persist campaign tracking state', error)
  }
  broadcastCampaignLogTrackingState()
}

function broadcastCampaignLogTrackingState(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  mainWindow.webContents.send('campaign-log-tracking:changed', getCampaignLogTrackingState())
}

const pendingNativeBuildPaths: string[] = []
const tradeCredentialStore = new TradeCredentialStore(path.join(userDataPath, 'trade', 'credentials.v1.json'))
const equipmentLibrary = new EquipmentLibraryRepository(
  path.join(userDataPath, 'library', 'equipment-library.v2.json'),
  path.join(userDataPath, 'library', 'equipment-library.v1.json'),
)
const favoriteOperations = new Map<string, Promise<void>>()
const tryOnOperations = new Map<string, Promise<void>>()
const copyPobOperations = new Map<string, Promise<void>>()

function disposeTimerServices(): void {
  gameLogTimerController?.dispose()
  gameLogTimerController = null
  const timer = timerWindowManager
  timerWindowManager = null
  timer?.dispose()
}

function registerPriceCheckHotkey(enabled: boolean, requestedHotkey: string): { registered: boolean; error?: string } {
  if (priceCheckHotkey) globalShortcut.unregister(priceCheckHotkey)
  priceCheckHotkey = ''
  if (!enabled) return { registered: false }
  const accelerator = requestedHotkey.trim().replace(/^Ctrl\+/i, 'CommandOrControl+')
  if (!accelerator || accelerator.length > 64) return { registered: false, error: 'Invalid price check hotkey' }
  const registered = globalShortcut.register(accelerator, () => {
    if (priceCheckCaptureInFlight) return
    if (!priceCheckCoordinator || !priceCheckWindowManager) {
      priceCheckWindowManager?.show()
      priceCheckCoordinator?.reportError(new Error('Price checker is unavailable'))
      return
    }
    const coordinator = priceCheckCoordinator
    const windowManager = priceCheckWindowManager
    priceCheckCaptureInFlight = true
    void (async () => {
      let clipboardText: string
      try {
        // Hide the previous result first so it cannot keep focus or cover the
        // game while the new Ctrl+C capture is sent.
        windowManager.hide(false)
        clipboardText = await new GameClipboardService(() => gameWindowService).copyItem()
      } catch (error) {
        windowManager.show()
        coordinator.reportError(error)
        console.error('[PriceCheck] game capture failed', error)
        return
      } finally {
        priceCheckCaptureInFlight = false
      }
      try {
        // All clipboard entry points use the vendored Xiletrade catalog. The
        // official service is contacted only after the query is constructed.
        const parsed = parseGameClipboardItem(clipboardText)
        windowManager.show()
        await coordinator.open({
          // Keep the original clipboard payload as the coordinator source.
          // prepare/search can then rebuild the same evidence-rich projection
          // instead of losing localized text and stat IDs after the first pass.
          source: { kind: 'raw', raw: clipboardText },
          ...(parsed.unresolved.length ? { captureWarnings: parsed.unresolved } : {}),
        })
      } catch (error) {
        windowManager.show()
        coordinator.reportError(error)
        console.error('[PriceCheck] price check failed', error)
      }
    })()
  })
  if (!registered) return { registered: false, error: 'The hotkey is already in use by another application' }
  priceCheckHotkey = accelerator
  return { registered: true }
}

function collectNativeBuildPaths(args: string[]): string[] {
  return args.filter((value) => path.extname(value).toLowerCase() === SUPERPOE_BUILD_EXTENSION)
}

function sendNativeBuildFile(filePath: string): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) {
    if (!pendingNativeBuildPaths.includes(filePath)) pendingNativeBuildPaths.push(filePath)
    return
  }
  let result: NativeBuildOpenResult
  try {
    result = readNativeBuildFile(filePath)
  } catch (reason) {
    result = {
      canceled: false,
      filePath,
      error: reason instanceof Error ? reason.message : String(reason),
    }
  }
  mainWindow.webContents.send('pob2:open-build-file', result)
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function flushPendingNativeBuildFiles(): void {
  for (const filePath of pendingNativeBuildPaths.splice(0)) sendNativeBuildFile(filePath)
}

const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  clientLogger.info('app', 'single-instance-lock-unavailable', { pid: process.pid })
  app.quit()
} else {
  consumePendingMarketBrowserReset()
  for (const filePath of collectNativeBuildPaths(process.argv.slice(1))) pendingNativeBuildPaths.push(filePath)
  app.on('second-instance', (_event, argv) => {
    const files = collectNativeBuildPaths(argv)
    if (files.length) files.forEach(sendNativeBuildFile)
    else if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })
  app.on('open-file', (event, filePath) => {
    event.preventDefault()
    sendNativeBuildFile(filePath)
  })
}

async function normalizeEquipmentCalculatorRaw(capturedRaw: string): Promise<string> {
  const candidates: string[] = []
  if (looksLikeGameClipboardItem(capturedRaw)) {
    try {
      candidates.push(parseGameClipboardItem(capturedRaw).raw)
    } catch (error) {
      console.warn('[Equipment calculator] Xiletrade item parsing failed', error)
    }
    try {
      candidates.push(gameClipboardToPobRaw(capturedRaw).raw)
    } catch (error) {
      console.warn('[Equipment calculator] Legacy game item parsing failed', error)
    }
  }
  candidates.push(capturedRaw)

  let lastError: unknown
  for (const candidate of [...new Set(candidates.map(value => value.trim()).filter(Boolean))]) {
    try {
      const normalized = await pobItemBridge.normalize(candidate)
      if (normalized.item.raw) return normalized.item.raw
    } catch (error) {
      lastError = error
    }
  }

  const firstLine = capturedRaw.split(/\r?\n/, 1)[0]?.trim() || 'unknown item'
  const reason = lastError instanceof Error ? lastError.message : 'PoB item normalization failed'
  throw new Error('Could not parse the hovered equipment (' + firstLine + '): ' + reason)
}

function stopEquipmentCalculatorClipboardWatcher(): void {
  if (equipmentCalculatorClipboardTimer) clearInterval(equipmentCalculatorClipboardTimer)
  equipmentCalculatorClipboardTimer = null
  equipmentCalculatorLastClipboardText = ''
  equipmentCalculatorLastCapturedRaw = ''
}

function refreshEquipmentCalculatorToolbar(): void {
  gameOverlayProbe?.refreshToolbar()
}

function broadcastEquipmentCalculatorListening(): void {
  if (!equipmentCalculatorWindowManager?.hasWindow()) return
  equipmentCalculatorWindowManager.sendListeningChanged(equipmentCalculatorListening)
}

function setEquipmentCalculatorListening(enabled: boolean): boolean {
  if (!equipmentCalculatorEnabled || !equipmentCalculatorWindowManager?.hasWindow()) {
    equipmentCalculatorListening = false
  } else {
    equipmentCalculatorListening = enabled
  }
  if (equipmentCalculatorListening) {
    try {
      equipmentCalculatorLastClipboardText = clipboard.readText()
    } catch {
      equipmentCalculatorLastClipboardText = ''
    }
    startEquipmentCalculatorClipboardWatcher()
  } else {
    if (equipmentCalculatorClipboardTimer) clearInterval(equipmentCalculatorClipboardTimer)
    equipmentCalculatorClipboardTimer = null
  }
  broadcastEquipmentCalculatorListening()
  return equipmentCalculatorListening
}

function disableEquipmentCalculator(): void {
  equipmentCalculatorEnabled = false
  equipmentCalculatorListening = false
  stopEquipmentCalculatorClipboardWatcher()
  equipmentCalculatorWindowManager?.dispose()
  refreshEquipmentCalculatorToolbar()
}

function enableEquipmentCalculator(): void {
  if (equipmentCalculatorEnabled) return
  equipmentCalculatorEnabled = true
  refreshEquipmentCalculatorToolbar()
  equipmentCalculatorListening = true
  equipmentCalculatorWindowManager?.open(null, { focus: false })
  try {
    equipmentCalculatorLastClipboardText = clipboard.readText()
  } catch {
    equipmentCalculatorLastClipboardText = ''
  }
  startEquipmentCalculatorClipboardWatcher()
  broadcastEquipmentCalculatorListening()
}

function toggleEquipmentCalculator(): void {
  if (equipmentCalculatorEnabled) disableEquipmentCalculator()
  else enableEquipmentCalculator()
}

function startEquipmentCalculatorClipboardWatcher(): void {
  if (!equipmentCalculatorEnabled || !equipmentCalculatorListening || equipmentCalculatorClipboardTimer) return
  equipmentCalculatorClipboardTimer = setInterval(() => {
    if (!equipmentCalculatorWindowManager?.hasWindow()) {
      disableEquipmentCalculator()
      return
    }
    let current = ''
    try {
      current = clipboard.readText()
    } catch {
      return
    }
    if (!current || current === equipmentCalculatorLastClipboardText) return
    equipmentCalculatorLastClipboardText = current
    if (!looksLikeGameClipboardItem(current)) return
    void updateEquipmentCalculatorFromClipboard(current).catch(error => {
      console.warn('[Equipment calculator] Clipboard item update failed', error)
    })
  }, 180)
  equipmentCalculatorClipboardTimer.unref()
}

async function updateEquipmentCalculatorFromClipboard(capturedRaw: string): Promise<void> {
  if (equipmentCalculatorCaptureInFlight) return
  if (!equipmentCalculatorEnabled || !equipmentCalculatorWindowManager) return
  if (capturedRaw === equipmentCalculatorLastCapturedRaw) return

  equipmentCalculatorCaptureInFlight = true
  try {
    const raw = await normalizeEquipmentCalculatorRaw(capturedRaw)
    if (!equipmentCalculatorEnabled || !equipmentCalculatorWindowManager) return
    equipmentCalculatorLastCapturedRaw = capturedRaw
    let build: AgentBuildSnapshot | undefined
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        build = await agentQuickWindow.requestSnapshot(mainWindow)
      } catch (error) {
        console.warn('[Equipment calculator] Could not read the active build', error)
      }
    }

    let context: EquipmentCalculatorPayload['context'] = null
    if (build?.xml) {
      const activeItemSetId = build.slots?.find(slot => slot.itemSetId)?.itemSetId
        || /<Items\b[^>]*\bactiveItemSet="([^"]+)"/i.exec(build.xml)?.[1]
        || '1'
      context = {
        xml: build.xml,
        buildRevision: build.revision,
        activeItemSetId,
        activeWeaponSet: build.weaponSet,
        configOverrides: build.configOverrides,
      }
    }

    equipmentCalculatorWindowManager.open({
      raw,
      context,
      language: uiLanguage as EquipmentCalculatorPayload['language'],
    }, { focus: false })
  } finally {
    equipmentCalculatorCaptureInFlight = false
  }
}

function notifyLibraryChanged(): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('market:library-changed')
}

function validateShortString(value: unknown, name: string, max = 256, allowEmpty = false): string {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim()) || value.length > max) throw new Error(`Invalid ${name}`)
  return value.trim()
}

function quotePowerShellArgument(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

function validateCollectionRoot(value: unknown): EquipmentCollectionRoot {
  if (value !== 'market' && value !== 'build' && value !== 'custom') throw new Error('Invalid equipment collection root')
  return value
}

function validateOptionalNumber(value: unknown, name: string): number | undefined {
  if (value == null || value === '') return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1_000_000_000_000) throw new Error(`Invalid ${name}`)
  return value
}

function validateTradeFilterRange(value: unknown, name: string): { min?: number; max?: number } | undefined {
  if (value == null) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid ${name}`)
  const input = value as { min?: unknown; max?: unknown }
  const min = validateOptionalNumber(input.min, `${name} minimum`)
  const max = validateOptionalNumber(input.max, `${name} maximum`)
  if (min == null && max == null) return undefined
  if (min != null && max != null && min > max) throw new Error(`${name} minimum cannot exceed maximum`)
  return { ...(min == null ? {} : { min }), ...(max == null ? {} : { max }) }
}

function validateTradeXiletradeFilters(value: unknown): TradeXiletradeFilters | undefined {
  if (value == null) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Xiletrade filters')
  const input = value as Partial<TradeXiletradeFilters>
  const rarity = input.rarity
  if (rarity != null && !['any', 'normal', 'magic', 'rare', 'unique', 'uniquefoil', 'nonunique'].includes(rarity)) throw new Error('Invalid Xiletrade rarity')
  const result: TradeXiletradeFilters = {}
  if (rarity) result.rarity = rarity
  const itemLevel = validateTradeFilterRange(input.itemLevel, 'item level')
  const quality = validateTradeFilterRange(input.quality, 'quality')
  const requiredLevel = validateTradeFilterRange(input.requiredLevel, 'required level')
  if (itemLevel) result.itemLevel = itemLevel
  if (quality) result.quality = quality
  if (requiredLevel) result.requiredLevel = requiredLevel

  const mapInput = input.map
  if (mapInput != null && (!mapInput || typeof mapInput !== 'object' || Array.isArray(mapInput))) throw new Error('Invalid Xiletrade map filters')
  if (mapInput) {
    const map: NonNullable<TradeXiletradeFilters['map']> = {}
    const keys: Array<keyof NonNullable<TradeXiletradeFilters['map']>> = [
      'itemRarity', 'packSize', 'rareMonsters', 'magicMonsters',
      'bonus', 'revives',
    ]
    for (const key of keys) {
      const range = validateTradeFilterRange(mapInput[key], `map ${String(key)}`)
      if (range) map[key] = range
    }
    if (Object.keys(map).length) result.map = map
  }

  const equipmentInput = input.equipment
  if (equipmentInput != null && (!equipmentInput || typeof equipmentInput !== 'object' || Array.isArray(equipmentInput))) throw new Error('Invalid Xiletrade equipment filters')
  if (equipmentInput) {
    const equipment: NonNullable<TradeXiletradeFilters['equipment']> = {}
    const keys: Array<keyof NonNullable<TradeXiletradeFilters['equipment']>> = [
      'armour', 'energyShield', 'evasion', 'runicWard', 'damagePerSecond',
      'elementalDps', 'physicalDps', 'runeSockets',
    ]
    for (const key of keys) {
      const range = validateTradeFilterRange(equipmentInput[key], `equipment ${String(key)}`)
      if (range) equipment[key] = range
    }
    if (Object.keys(equipment).length) result.equipment = equipment
  }

  const miscInput = input.misc
  if (miscInput != null && (!miscInput || typeof miscInput !== 'object' || Array.isArray(miscInput))) throw new Error('Invalid Xiletrade item state filters')
  if (miscInput) {
    const misc: NonNullable<TradeXiletradeFilters['misc']> = {}
    const booleanKeys: Array<keyof NonNullable<TradeXiletradeFilters['misc']>> = [
      'mirrored', 'corrupted', 'twiceCorrupted', 'identified', 'fractured',
      'crafted', 'mutated', 'desecrated', 'veiled', 'sanctified',
    ]
    for (const key of booleanKeys) {
      const option = miscInput[key]
      if (option == null) continue
      if (option !== 'true' && option !== 'false') throw new Error(`Invalid Xiletrade ${String(key)} filter`)
      misc[key] = option
    }
    const rangeKeys: Array<keyof NonNullable<TradeXiletradeFilters['misc']>> = [
      'gemLevel', 'gemSockets', 'areaLevel',
    ]
    for (const key of rangeKeys) {
      const range = validateTradeFilterRange(miscInput[key], `misc ${String(key)}`)
      if (range) (misc as Record<string, unknown>)[key] = range
    }
    if (Object.keys(misc).length) result.misc = misc
  }

  const tradeInput = input.trade
  if (tradeInput != null && (!tradeInput || typeof tradeInput !== 'object' || Array.isArray(tradeInput))) throw new Error('Invalid Xiletrade trade filters')
  if (tradeInput) {
    const trade: NonNullable<TradeXiletradeFilters['trade']> = {}
    const priceInput = tradeInput.price
    if (priceInput != null && (!priceInput || typeof priceInput !== 'object' || Array.isArray(priceInput))) throw new Error('Invalid Xiletrade price filter')
    if (priceInput) {
      const priceRange = validateTradeFilterRange(priceInput, 'price')
      const currency = priceInput.currency == null ? undefined : validateShortString(priceInput.currency, 'price currency', 64)
      if (priceRange || currency) trade.price = { ...(priceRange || {}), ...(currency ? { currency } : {}) }
    }
    if (tradeInput.indexed != null) {
      if (!['1day', '3days', '1week', '2weeks'].includes(tradeInput.indexed)) throw new Error('Invalid Xiletrade indexed filter')
      trade.indexed = tradeInput.indexed as NonNullable<NonNullable<TradeXiletradeFilters['trade']>['indexed']>
    }
    if (Object.keys(trade).length) result.trade = trade
  }
  return Object.keys(result).length ? result : undefined
}

function validateFindBetterOptions(value: unknown): FindBetterSearchOptions {
  if (!value || typeof value !== 'object') throw new Error('Invalid find-better options')
  const input = value as Partial<FindBetterSearchOptions>
  const sortBy = input.sortBy
  if (sortBy !== 'stat-value' && sortBy !== 'stat-value-price' && sortBy !== 'price' && sortBy !== 'weight') throw new Error('Invalid find-better sort mode')
  if (!Array.isArray(input.statWeights) || input.statWeights.length > 128) throw new Error('Invalid find-better stat weights')
  const statWeights = input.statWeights.map((candidate) => {
    if (!candidate || typeof candidate !== 'object') throw new Error('Invalid find-better stat weight')
    const stat = validateShortString(candidate.stat, 'find-better stat', 128)
    const label = validateShortString(candidate.label, 'find-better stat label', 128)
    const weightMult = validateOptionalNumber(candidate.weightMult, 'find-better stat multiplier')
    if (weightMult == null || weightMult < 0 || weightMult > 1) throw new Error('Invalid find-better stat multiplier')
    const lowerIsBetter = candidate.lowerIsBetter === true
    return { stat, label, weightMult, ...(lowerIsBetter ? { lowerIsBetter } : {}) }
  }).filter((candidate) => candidate.weightMult > 0)
  const runeBehavior = input.runeBehavior
  const anointBehavior = input.anointBehavior
  if (!['copy-current', 'keep', 'remove'].includes(String(runeBehavior)) || !['copy-current', 'keep', 'remove'].includes(String(anointBehavior))) {
    throw new Error('Invalid find-better augment behavior')
  }
  const maxPrice = validateOptionalNumber(input.maxPrice, 'find-better max price')
  const maxLevel = validateOptionalNumber(input.maxLevel, 'find-better max level')
  const sockets = validateOptionalNumber(input.sockets, 'find-better sockets')
  const fetchPages = validateOptionalNumber(input.fetchPages, 'find-better fetch pages')
  if (maxPrice != null && maxPrice < 0 || maxLevel != null && maxLevel < 0 || sockets != null && (sockets < 0 || !Number.isInteger(sockets)) || fetchPages != null && (fetchPages < 1 || fetchPages > 10 || !Number.isInteger(fetchPages))) {
    throw new Error('Invalid find-better numeric option')
  }
  const maxPriceCurrency = input.maxPriceCurrency == null ? undefined : validateShortString(input.maxPriceCurrency, 'find-better price currency', 64)
  const jewelType = input.jewelType == null ? undefined : input.jewelType
  if (jewelType != null && jewelType !== 'base' && jewelType !== 'radius') throw new Error('Invalid find-better jewel type')
  return {
    sortBy,
    statWeights,
    fetchPages: fetchPages == null ? 2 : fetchPages,
    includeCorrupted: input.includeCorrupted === true,
    includeMirrored: input.includeMirrored === true,
    runeBehavior: runeBehavior as FindBetterSearchOptions['runeBehavior'],
    anointBehavior: anointBehavior as FindBetterSearchOptions['anointBehavior'],
    ...(jewelType == null ? {} : { jewelType }),
    ...(maxPrice == null ? {} : { maxPrice }),
    ...(maxPriceCurrency == null ? {} : { maxPriceCurrency }),
    ...(maxLevel == null ? {} : { maxLevel }),
    ...(sockets == null ? {} : { sockets }),
  }
}

function comparisonSlotResult(result: EquipmentDifferenceResult, slotName: string | undefined) {
  // PoB normalizes the active weapon set to names such as "Weapon 1 Swap",
  // while the renderer can still pass the base slot name "Weapon 1". Match
  // both spellings. A build-aware comparison must never fall back to another
  // valid slot, because that would produce a plausible but wrong DPS/EHP.
  const normalizedSlotName = slotName?.replace(/\s+Swap$/, '')
  return result.groups?.find((group) => group.slotName === slotName)
    || (normalizedSlotName
      ? result.groups?.find((group) => group.slotName.replace(/\s+Swap$/, '') === normalizedSlotName)
      : result.groups?.length === 1 ? result.groups[0] : undefined)
}

function weightedEquipmentScore(result: EquipmentDifferenceResult, slotName: string | undefined): number | undefined {
  return comparisonSlotResult(result, slotName)?.ranking?.weightedRatio
}

function candidateCardMetrics(result: EquipmentDifferenceResult, slotName: string | undefined): NonNullable<PriceCheckListingView['candidateMetrics']> {
  const slotResult = comparisonSlotResult(result, slotName)
  const changedStats = slotResult?.changedStats || []
  const findStat = (key: string): EquipmentDiffStat | undefined => changedStats.find((stat) => stat.key === key && stat.actor === 'player')
    || changedStats.find((stat) => stat.key === key)
  const fullDpsStat = findStat('FullDPS')
  const combinedDpsStat = findStat('CombinedDPS')
  const dpsStat = fullDpsStat || combinedDpsStat
  const hasFullDpsOutput = typeof slotResult?.sort.fullDps === 'number' && Number.isFinite(slotResult.sort.fullDps)
  const dpsMetric = fullDpsStat || hasFullDpsOutput ? 'FullDPS' as const : 'CombinedDPS' as const
  const totalEhpStat = findStat('TotalEHP')
  const totalEhpDelta = totalEhpStat?.delta ?? 0
  return {
    ...(typeof slotResult?.sort.weaponDps === 'number' && Number.isFinite(slotResult.sort.weaponDps) ? { weaponDps: slotResult.sort.weaponDps } : {}),
    dpsMetric,
    fullDpsDelta: dpsStat?.delta ?? 0,
    fullDpsPercent: dpsStat?.percent ?? 0,
    totalEhpDelta,
    totalEhpPercent: totalEhpStat?.percent ?? (totalEhpDelta === 0 ? 0 : undefined),
  }
}

async function priceToExalted(realm: MarketRealm): Promise<(currency: string, amount: number) => number | undefined> {
  const rates = new Map<string, number>([['exalted', 1], ['exalted-orb', 1], ['exalted orb', 1]])
  try {
    const market = await currencyMarketService?.get(realm)
    const snapshot = market?.snapshot
    if (snapshot?.divineInExalted && Number.isFinite(snapshot.divineInExalted)) {
      rates.set('divine', snapshot.divineInExalted)
      rates.set('divine-orb', snapshot.divineInExalted)
      rates.set('divine orb', snapshot.divineInExalted)
    }
    for (const item of snapshot?.items || []) {
      const names = [item.id, item.englishName, item.name].filter((value): value is string => Boolean(value)).map((value) => value.toLocaleLowerCase())
      const rate = item.priceExalted
      if (!rate || !Number.isFinite(rate)) continue
      for (const name of names) {
        if (name.includes('chaos')) rates.set('chaos', rate)
        if (name.includes('exalted')) rates.set('exalted', rate)
        if (name.includes('divine')) rates.set('divine', rate)
      }
    }
  } catch {
    // Sorting remains available for a single currency when the optional
    // currency-market cache cannot be loaded.
  }
  return (currency, amount) => {
    const key = currency.trim().toLocaleLowerCase()
    const rate = rates.get(key) || rates.get(key.replace(/[_-]+/g, ' '))
    return rate && Number.isFinite(amount) && amount > 0 ? amount * rate : undefined
  }
}

function validatePriceCheckCriteria(value: unknown): TradePriceCheckCriteria {
  if (!value || typeof value !== 'object') throw new Error('Invalid price check criteria')
  const input = value as Partial<TradePriceCheckCriteria>
  const listedStatus = input.listedStatus || XILETRADE_DEFAULT_LISTED_STATUS
  if (!['securable', 'available', 'online', 'any'].includes(String(listedStatus))) throw new Error('Invalid listed status')
  if (typeof input.useBaseType !== 'boolean' || !Array.isArray(input.modifiers) || input.modifiers.length > 128) {
    throw new Error('Invalid price check criteria')
  }
  const modifiers = input.modifiers.map((candidate) => {
    if (!candidate || typeof candidate !== 'object') throw new Error('Invalid price check modifier')
    const id = validateShortString(candidate.id, 'price check modifier ID', 128)
    const min = validateOptionalNumber(candidate.min, 'modifier minimum')
    const max = validateOptionalNumber(candidate.max, 'modifier maximum')
    if (min != null && max != null && min > max) throw new Error('Modifier minimum cannot exceed maximum')
    return { id, ...(min == null ? {} : { min }), ...(max == null ? {} : { max }) }
  })
  if (new Set(modifiers.map((modifier) => modifier.id)).size !== modifiers.length) throw new Error('Duplicate price check modifier')
  const itemLevelMin = validateOptionalNumber(input.itemLevelMin, 'item level minimum')
  const itemLevelMax = validateOptionalNumber(input.itemLevelMax, 'item level maximum')
  if (itemLevelMin != null && itemLevelMax != null && itemLevelMin > itemLevelMax) throw new Error('Item level minimum cannot exceed maximum')
  const findBetter = input.findBetter == null ? undefined : validateFindBetterOptions(input.findBetter)
  const xiletrade = validateTradeXiletradeFilters(input.xiletrade)
  return {
    listedStatus,
    useBaseType: input.useBaseType,
    ...(itemLevelMin == null ? {} : { itemLevelMin }),
    ...(itemLevelMax == null ? {} : { itemLevelMax }),
    modifiers,
    ...(xiletrade ? { xiletrade } : {}),
    ...(findBetter ? { findBetter } : {}),
  }
}

function validateFindBetterOpenRequest(value: unknown): PriceCheckOpenRequest {
  if (!value || typeof value !== 'object') throw new Error('Invalid find-better request')
  let serializedSize = 0
  try { serializedSize = JSON.stringify(value).length } catch { throw new Error('Invalid find-better request') }
  if (serializedSize > 12_000_000) throw new Error('Find-better request is too large')
  const input = value as Partial<PriceCheckOpenRequest>
  if (!input.source || (input.source.kind !== 'raw' && input.source.kind !== 'library')) throw new Error('Invalid find-better source')
  if (input.source.kind === 'raw') {
    if (typeof input.source.raw !== 'string' || !input.source.raw || input.source.raw.length > 200_000) throw new Error('Invalid find-better item')
  } else if (typeof input.source.entryId !== 'string' || !input.source.entryId || input.source.entryId.length > 256) {
    throw new Error('Invalid find-better library item')
  }
  if (typeof input.slotName !== 'string' || !input.slotName || input.slotName.length > 80) throw new Error('Invalid find-better slot')
  const context = input.buildContext
  if (!context || typeof context !== 'object' || typeof context.xml !== 'string' || !context.xml || context.xml.length > 10_000_000 || typeof context.slotName !== 'string' || !context.slotName || context.slotName.length > 80) {
    throw new Error('Invalid find-better build context')
  }
  if (context.buildRevision != null && (typeof context.buildRevision !== 'number' || !Number.isFinite(context.buildRevision))) throw new Error('Invalid find-better build revision')
  if (context.activeItemSetId != null && (typeof context.activeItemSetId !== 'string' || context.activeItemSetId.length > 128)) throw new Error('Invalid find-better item set')
  if (context.activeWeaponSet != null && context.activeWeaponSet !== 1 && context.activeWeaponSet !== 2) throw new Error('Invalid find-better weapon set')
  if (context.buildItemId != null && (typeof context.buildItemId !== 'string' || context.buildItemId.length > 128)) throw new Error('Invalid find-better build item')
  const price = input.initialPrice
  if (price != null && (!Number.isFinite(price.max) || price.max <= 0 || price.max > 1_000_000 || !['divine', 'exalted', 'chaos'].includes(price.currency))) throw new Error('Invalid find-better budget')
  return structuredClone({
    source: input.source,
    mode: 'find-better' as const,
    slotName: input.slotName,
    buildContext: context,
    ...(input.initialLeagueId == null ? {} : { initialLeagueId: input.initialLeagueId }),
    ...(price ? { initialPrice: price } : {}),
    ...(input.captureWarnings == null ? {} : { captureWarnings: input.captureWarnings }),
  })
}

function validateListingRef(value: unknown, senderRealm: MarketRealm): MarketDomListingRef {
  if (!value || typeof value !== 'object') throw new Error('Invalid market listing reference')
  const input = value as Partial<MarketDomListingRef>
  if (input.realm !== senderRealm) throw new Error('Market realm mismatch')
  const listingId = validateShortString(input.listingId, 'listing ID', 128)
  if (!/^[A-Za-z0-9_-]+$/.test(listingId)) throw new Error('Invalid listing ID')
  const queryId = input.queryId == null ? undefined : validateShortString(input.queryId, 'query ID', MAX_SEARCH_CODE_LENGTH)
  if (queryId && !isValidSearchCode(queryId)) throw new Error('Invalid query ID')
  const sourceUrl = validateShortString(input.sourceUrl, 'market source URL', 8_192)
  const url = new URL(sourceUrl)
  const allowedHost = senderRealm === 'cn'
    ? url.hostname === 'poe.game.qq.com'
    : url.hostname === 'www.pathofexile.com' || url.hostname === 'pathofexile.com'
  if (url.protocol !== 'https:' || !allowedHost || !url.pathname.startsWith('/trade2')) {
    throw new Error('Invalid market source URL')
  }
  return { realm: senderRealm, listingId, queryId, sourceUrl: url.toString() }
}

function requireMarketSender(event: IpcMainEvent): MarketRealm {
  const realm = marketViewManager?.getRealmForSender(event.sender)
  if (!realm) throw new Error('Unauthorized market enhancement request')
  return realm
}

function requireMainWindowSender(event: IpcMainInvokeEvent): BrowserWindow {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error('Unauthorized market request')
  }
  return mainWindow
}

function showMainWindow(): BrowserWindow {
  const window = mainWindow
  if (!window || window.isDestroyed()) throw new Error('Main window is unavailable')
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
  window.moveTop()
  return window
}

function requireReferenceOverlaySender(event: IpcMainInvokeEvent): ReferenceOverlayWindowManager {
  const manager = referenceOverlayWindowManager
  if (!manager || event.senderFrame !== event.sender.mainFrame || !manager.owns(event.sender)) {
    throw new Error('Unauthorized reference overlay request')
  }
  return manager
}

function requireGameRadarSender(event: IpcMainInvokeEvent): void {
  if (event.senderFrame === event.sender.mainFrame && gameOverlayProbe?.isSettingsSender(event.sender)) return
  requireMainWindowSender(event)
}

function validateEquipmentTryOnOpenRequest(value: unknown): EquipmentTryOnOpenRequest {
  if (!value || typeof value !== 'object') throw new Error('Invalid equipment try-on request')
  let serializedSize = 0
  try { serializedSize = JSON.stringify(value).length } catch { throw new Error('Invalid equipment try-on request') }
  if (serializedSize > 12_000_000) throw new Error('Equipment try-on request is too large')
  const input = value as Partial<EquipmentTryOnOpenRequest>
  const entry = input.entry
  if (!entry || typeof entry !== 'object' || !entry.item || typeof entry.item.raw !== 'string' || !entry.item.raw || entry.item.raw.length > 200_000) {
    throw new Error('Invalid equipment try-on item')
  }
  if (!isUiLanguage(input.language)) throw new Error('Invalid equipment try-on language')
  if (input.context != null) {
    if (typeof input.context !== 'object' || typeof input.context.xml !== 'string' || !input.context.xml || input.context.xml.length > 10_000_000) {
      throw new Error('Invalid equipment try-on build XML')
    }
    if (typeof input.context.buildRevision !== 'number' || !Number.isFinite(input.context.buildRevision)) {
      throw new Error('Invalid equipment try-on build revision')
    }
    if (typeof input.context.activeItemSetId !== 'string' || !input.context.activeItemSetId || input.context.activeItemSetId.length > 128) {
      throw new Error('Invalid equipment try-on item set')
    }
    if (input.context.activeWeaponSet !== 1 && input.context.activeWeaponSet !== 2) {
      throw new Error('Invalid equipment try-on weapon set')
    }
  }
  return structuredClone({
    entry,
    context: input.context ?? null,
    language: input.language,
  }) as EquipmentTryOnOpenRequest
}

function validateMarketBounds(event: IpcMainInvokeEvent, value: unknown): Rectangle {
  const window = requireMainWindowSender(event)
  if (!value || typeof value !== 'object') throw new Error('Invalid market bounds')
  const input = value as Partial<Rectangle>
  const values = [input.x, input.y, input.width, input.height]
  if (values.some((entry) => typeof entry !== 'number' || !Number.isFinite(entry))) {
    throw new Error('Invalid market bounds')
  }
  const zoom = event.sender.getZoomFactor()
  const bounds = {
    x: Math.round(input.x! * zoom),
    y: Math.round(input.y! * zoom),
    width: Math.round(input.width! * zoom),
    height: Math.round(input.height! * zoom),
  }
  const contentBounds = window.getContentBounds()
  if (bounds.x < 0 || bounds.y < 0 || bounds.width < 1 || bounds.height < 1
    || bounds.x + bounds.width > contentBounds.width + 2
    || bounds.y + bounds.height > contentBounds.height + 2) {
    throw new Error('Market bounds are outside the application window')
  }
  return bounds
}

function validateReferenceBounds(event: IpcMainInvokeEvent, value: unknown): Rectangle {
  const window = requireMainWindowSender(event)
  if (!value || typeof value !== 'object') throw new Error('Invalid reference bounds')
  const input = value as Partial<Rectangle>
  const values = [input.x, input.y, input.width, input.height]
  if (values.some((entry) => typeof entry !== 'number' || !Number.isFinite(entry))) {
    throw new Error('Invalid reference bounds')
  }
  const zoom = event.sender.getZoomFactor()
  const bounds = {
    x: Math.round(input.x! * zoom),
    y: Math.round(input.y! * zoom),
    width: Math.round(input.width! * zoom),
    height: Math.round(input.height! * zoom),
  }
  const contentBounds = window.getContentBounds()
  if (bounds.x < 0 || bounds.y < 0 || bounds.width < 1 || bounds.height < 1
    || bounds.x + bounds.width > contentBounds.width + 2
    || bounds.y + bounds.height > contentBounds.height + 2) {
    throw new Error('Reference bounds are outside the application window')
  }
  return bounds
}

function getMainWindowSize(): { width: number; height: number; minWidth: number; minHeight: number } {
  const workArea = screen.getPrimaryDisplay().workAreaSize
  const availableWidth = Math.max(1024, workArea.width - 48)
  const availableHeight = Math.max(680, workArea.height - 48)
  const minWidth = Math.min(1180, availableWidth)
  const minHeight = Math.min(760, availableHeight)

  // Work-area dimensions are DPI-aware. Classifying them instead of raw
  // physical pixels gives high-DPI displays the same usable visual density.
  const profile = workArea.width >= 3000
    ? { width: 2200, height: 1300 }
    : workArea.width >= 2200
      ? { width: 1850, height: 1100 }
      : { width: 1600, height: 900 }

  return {
    // Keep the profile inside the work area so it never opens behind the
    // taskbar or gets clipped on a smaller display.
    width: Math.max(minWidth, Math.min(profile.width, availableWidth)),
    height: Math.max(minHeight, Math.min(profile.height, availableHeight)),
    minWidth,
    minHeight,
  }
}

function showMarketEnhancementWindow(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore()
  if (window.isFullScreen()) window.setFullScreen(false)
  if (window.isMaximized()) window.unmaximize()
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const bounds = marketEnhancementWindowBounds(display.bounds)
  const [minWidth, minHeight] = window.getMinimumSize()
  const nextMinWidth = Math.min(minWidth, bounds.width)
  const nextMinHeight = Math.min(minHeight, bounds.height)
  if (nextMinWidth !== minWidth || nextMinHeight !== minHeight) {
    window.setMinimumSize(nextMinWidth, nextMinHeight)
  }
  window.setBounds(bounds)
  window.setAlwaysOnTop(true, 'screen-saver')
  window.show()
  window.focus()
  window.moveTop()
  window.setAlwaysOnTop(true, 'screen-saver')
  window.webContents.send('market:open-trade-center', { borderless: true })
}

function createWindow(): BrowserWindow {
  const windowSize = getMainWindowSize()
  const iconPath = getAppIconPath()
  // Pass a decoded NativeImage to Windows. Some Electron dev builds accept
  // the path for the window frame but leave WM_GETICON empty, which removes
  // the taskbar icon. Keep the path as a fallback for platforms/builds that
  // cannot decode the resource.
  const windowIcon = nativeImage.createFromPath(iconPath)
  const iconOption = windowIcon.isEmpty() ? iconPath : windowIcon
  const taskbarIconPath = process.platform === 'win32' && rendererUrl
    ? path.join(app.getAppPath(), 'build', 'icon.ico')
    : iconPath
  const window = new BrowserWindow({
    title: windowTitle,
    icon: iconOption,
    autoHideMenuBar: true,
    width: windowSize.width,
    height: windowSize.height,
    minWidth: windowSize.minWidth,
    minHeight: windowSize.minHeight,
    center: true,
    show: false,
    backgroundColor: '#040404',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })
  const applyWindowIcon = () => {
    if (process.platform === 'win32' && !window.isDestroyed() && !windowIcon.isEmpty()) {
      window.setIcon(windowIcon)
    }
  }
  applyWindowIcon()
  window.webContents.once('did-finish-load', applyWindowIcon)
  if (process.platform === 'win32' && !windowIcon.isEmpty()) {
    // Windows taskbar buttons use the AppUserModelID's relaunch metadata in
    // development, where the host executable is electron.exe. Register the
    // same artwork explicitly so the taskbar does not fall back to Electron's
    // atom icon.
    window.setAppDetails({
      appId: appUserModelId,
      appIconPath: taskbarIconPath,
      appIconIndex: 0,
    })
  }
  // Create the taskbar button only after its AppUserModelID and ICO metadata
  // are set; otherwise Windows keeps Electron's default Atom icon.
  window.show()

  window.on('close', () => {
    clientLogger.info('app', 'main-window-close-requested', { pid: process.pid, isQuitting })
  })
  window.on('closed', () => {
    clientLogger.info('app', 'main-window-closed', { pid: process.pid })
  })
  window.webContents.on('render-process-gone', (_event, details) => {
    clientLogger.error('app', 'main-render-process-gone', { pid: process.pid, ...details })
  })
  window.webContents.on('unresponsive', () => {
    clientLogger.warn('app', 'main-renderer-unresponsive')
  })
  window.webContents.on('responsive', () => {
    clientLogger.info('app', 'main-renderer-responsive')
  })

  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('page-title-updated', (event) => {
    event.preventDefault()
    if (!window.isDestroyed()) window.setTitle(windowTitle)
  })

  if (rendererUrl) {
    // Dev: Vite serves absolute `/data` paths correctly over http://
    void window.loadURL(rendererUrl)
  } else {
    // Packaged: custom scheme so root-absolute asset URLs work.
    void window.loadURL('app://localhost/index.html')
  }
  window.webContents.on('console-message', (_event, _level, message) => {
    if (message.startsWith('[Auth]')) console.info(`[Renderer] ${message}`)
  })
  window.webContents.once('did-finish-load', flushPendingNativeBuildFiles)
  mainWindow = window
  mainWindowFrame = new MainWindowFrameController(window)
  window.on('blur', () => {
    if (window.isDestroyed()) return
    if (!mainWindowFrame?.isBorderless) {
      window.setAlwaysOnTop(false)
      return
    }
    try {
      setMainWindowBorderless(window, false)
    } catch (error) {
      console.warn('[Window] Could not restore the main window frame on blur', error)
    }
  })
  window.on('closed', () => {
    disposeTimerServices()
    if (mainWindow === window) {
      mainWindowFrame = null
      mainWindow = null
      agentQuickWindow.close()
      agentQuickWindow.updateContext({ language: uiLanguage })
    }
  })
  marketViewManager?.dispose()
  marketViewManager = new MarketViewManager(window, (state) => {
    if (!window.isDestroyed()) window.webContents.send('market:state-changed', state)
  }, tradeCredentialStore, (language) => getMarketPageTranslation(language), () => {
    if (!window.isDestroyed()) window.webContents.send('market:escape')
  }, marketLogger, (state) => {
    if (!window.isDestroyed()) window.webContents.send('market:filter-picker-state', state)
  }, {
    itemCategories: () => getMarketItemCategoryPairs(),
    statData: (language, realm) => getFilterStatData(language, realm),
  }, () => minimizeBorderlessWindow(window))
  communityViewManager?.dispose()
  communityViewManager = new CommunityViewManager(window, (state) => {
    if (!window.isDestroyed()) window.webContents.send('community:state-changed', state)
  }, () => {
    if (!window.isDestroyed()) window.webContents.send('community:escape')
  })
  referenceViewManager?.dispose()
  referenceViewManager = new ReferenceViewManager(window, {
    onStateChanged: (state) => {
      if (!window.isDestroyed()) window.webContents.send('reference:state-changed', state)
    },
    onPoeNinjaImport: handleReferencePoeNinjaImport,
  })
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isAutoRepeat || (input.key !== 'Escape' && input.code !== 'Escape')) return
    if (input.alt || input.control || input.meta || input.shift) return
    if (minimizeBorderlessWindow(window)) {
      event.preventDefault()
      return
    }
    if (communityViewManager?.handleEscape() || referenceViewManager?.handleEscape() || marketViewManager?.handleEscape()) event.preventDefault()
  })
  tradeProvider = new OfficialTradeProvider(
    marketViewManager,
    new TradeReferenceDataCache(path.join(userDataPath, 'trade', 'reference')),
    async (realm) => (await createMarketStatCatalog(realm)).display,
    projectTradeItemForRealm,
    marketLogger,
  )
  priceCheckWindowManager = new PriceCheckWindowManager(
    priceCheckPreloadPath,
    rendererUrl,
    getAppIconPath(),
    path.join(userDataPath, 'price-check', 'window-bounds.json'),
    true,
    () => gameWindowService?.focusGame(),
  )
  findBetterWindowManager?.dispose()
  findBetterWindowManager = new FindBetterWindowManager(findBetterPreloadPath, rendererUrl, getAppIconPath())
  equipmentTryOnWindowManager?.dispose()
  equipmentTryOnWindowManager = new EquipmentTryOnWindowManager(equipmentTryOnPreloadPath, rendererUrl, getAppIconPath())
  equipmentCalculatorWindowManager?.dispose()
  equipmentCalculatorWindowManager = new EquipmentCalculatorWindowManager(
    path.join(currentDir, 'equipmentCalculatorPreload.cjs'), rendererUrl, getAppIconPath(),
    path.join(userDataPath, 'game-overlays', 'equipment-calculator-window.json'), () => {
      stopEquipmentCalculatorClipboardWatcher()
      equipmentCalculatorListening = false
      equipmentCalculatorEnabled = false
      refreshEquipmentCalculatorToolbar()
    },
  )
  referenceOverlayWindowManager?.dispose()
  referenceOverlayWindowManager = new ReferenceOverlayWindowManager({
    preload: path.join(currentDir, 'referenceOverlayPreload.cjs'),
    rendererUrl,
    icon: getAppIconPath(),
    boundsFile: path.join(userDataPath, 'game-overlays', 'reference-window.json'),
    onPoeNinjaImport: handleReferencePoeNinjaImport,
    onClosed: () => gameWindowService?.focusGame(),
  })
  disposeTimerServices()
  timerWindowManager = new TimerWindowManager(
    timerPreloadPath,
    rendererUrl,
    getAppIconPath(),
    path.join(userDataPath, 'timer', 'window-bounds.json'),
    path.join(userDataPath, 'timer', 'campaign.sqlite'),
    (visible) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('timer:visibility-changed', visible)
      gameOverlayProbe?.refreshToolbar()
    },
    (mode) => {
      setCampaignLogTrackingEnabled(mode === 'campaign')
    },
  )
  gameLogTimerController = new GameLogTimerController((event) => {
    if (event.type === 'area-entered') {
      const segment = campaignSegmentForAreaId(event.areaId)
      if (segment) timerWindowManager?.setStoryArea(event.areaId, segment)
    }
    else if (event.type === 'map-start') timerWindowManager?.beginAutomaticMap(event.areaId)
    else timerWindowManager?.finishAutomaticMap(event.areaId)
  })
  gameLogTimerController.setTrackingEnabled(campaignLogTrackingEnabled)
  if (campaignLogTrackingEnabled) timerWindowManager.setVisible(true, 'campaign')
  priceCheckCoordinator = new PriceCheckCoordinator({
    context: () => ({ realm: defaultRealm, language: uiLanguage }),
    prepare: async (realm, source) => {
      if (!tradeProvider) throw new Error('Trade provider is unavailable')
      const item = await priceCheckSnapshot({ realm, target: source })
      const prepared = await tradeProvider.prepare(realm, item)
      return { draft: prepared.draft, item: prepared.resolvedItem }
    },
    leagues: async (realm) => {
      if (!tradeProvider) throw new Error('Trade provider is unavailable')
      return tradeProvider.leagues(realm)
    },
    search: async (realm, item, leagueId, criteria, mode, buildContext) => {
      if (!tradeProvider) throw new Error('Trade provider is unavailable')
      let queryOverride: { query: unknown; resolved?: number } | undefined
      if (mode === 'find-better') {
        if (!buildContext) throw new Error('Find a better search requires the active build context')
        queryOverride = await generateBuildQuery(pobLuaService, {
          xml: buildContext.xml,
          slotName: buildContext.slotName,
          configOverrides: buildContext.configOverrides,
          options: criteria.findBetter,
        })
      }
      const result = await tradeProvider.search(realm, leagueId, item, criteria, mode, queryOverride)
      const { resolvedItem: _resolvedItem, ...response } = result
      return response
    },
    fetch: async (realm, ids, searchId) => {
      if (!marketViewManager) throw new Error('Trade provider is unavailable')
      return marketViewManager.fetchListings(realm, ids, searchId)
    },
    rankListings: async (listings, criteria, buildContext, sourceSlotName, realm) => {
      const options = criteria.findBetter
      if (!options || !buildContext || !listings.length) return listings
      const slotName = sourceSlotName || buildContext.slotName
      const context = {
        xml: buildContext.xml,
        buildRevision: buildContext.buildRevision ?? 0,
        activeItemSetId: buildContext.activeItemSetId ?? '',
        activeWeaponSet: buildContext.activeWeaponSet ?? 1,
        buildItemId: buildContext.buildItemId,
        configOverrides: buildContext.configOverrides,
      }
      const contextKey = `find-better:${createHash('sha256').update(JSON.stringify({ ...context, slotName })).digest('hex').slice(0, 48)}`
      const comparablePrice = options.sortBy === 'price' || options.sortBy === 'stat-value-price' ? await priceToExalted(realm) : undefined
      const ranked: Array<{ listing: typeof listings[number]; score: number; sortScore: number; index: number }> = []
      const canonicalRawCache = new Map<string, string>()
      let missingPriceConversion = false
      for (const [index, listing] of listings.entries()) {
        if (!listing.raw) continue
        try {
          let candidateRaw = canonicalRawCache.get(listing.id) || listing.raw
          if (!canonicalRawCache.has(listing.id)) {
            const normalized = await pobLuaService.normalizeItem(normalizePobItemForLua(candidateRaw)).catch(() => undefined)
            if (normalized?.success && normalized.item?.raw) candidateRaw = normalized.item.raw
            canonicalRawCache.set(listing.id, candidateRaw)
          }
          // Card deltas come from the same single-slot PoB comparison used by
          // the detail view. This makes every local sort mode show the same
          // three decision values, while the current build remains untouched.
          const comparison = await pobLuaService.compareEquipment({
            context,
            contextKey,
            sourceSlotName: slotName,
            slotOnlyTooltips: true,
            candidate: {
              raw: candidateRaw,
              source: 'market-listing',
              runeBehavior: options.runeBehavior,
              anointBehavior: options.anointBehavior,
            },
            ...((options.sortBy === 'stat-value' || options.sortBy === 'stat-value-price')
              ? { weightSpec: options.statWeights.map((weight) => ({ stat: weight.stat, weightMult: weight.weightMult, ...(weight.lowerIsBetter ? { lowerIsBetter: true } : {}) })) }
              : {}),
          })
          const candidateMetrics = comparison.success ? candidateCardMetrics(comparison, slotName) : undefined
          const price = listing.price && comparablePrice?.(listing.price.currency, listing.price.amount)
          const fallbackPrice = price
          if ((options.sortBy === 'price' || options.sortBy === 'stat-value-price') && fallbackPrice == null) {
            missingPriceConversion = true
          }
          const canonicalListing = candidateRaw === listing.raw ? listing : { ...listing, raw: candidateRaw }
          const withMetrics = candidateMetrics ? { ...canonicalListing, candidateMetrics } : canonicalListing
          if (options.sortBy === 'price') {
            ranked.push({
              listing: withMetrics,
              score: 0,
              sortScore: fallbackPrice && fallbackPrice > 0 ? fallbackPrice : Number.POSITIVE_INFINITY,
              index,
            })
            continue
          }
          if (options.sortBy === 'weight') {
            ranked.push({
              listing: withMetrics,
              score: 0,
              sortScore: index,
              index,
            })
            continue
          }
          if (!comparison.success) continue
          const score = weightedEquipmentScore(comparison, slotName)
          if (score == null || !Number.isFinite(score)) continue
          let sortScore = score
          if (options.sortBy === 'stat-value-price') {
            // PoB2 uses currency conversion rates and subtracts 0.1 * log10
            // of the comparable price. Missing conversion rates are reported
            // to the coordinator so it can use PoB2's Stat Value fallback.
            sortScore = fallbackPrice && fallbackPrice > 0 ? score - 0.1 * Math.log10(fallbackPrice) : Number.NEGATIVE_INFINITY
          }
          ranked.push({
            listing: withMetrics,
            score,
            sortScore,
            index,
          })
        } catch (error) {
          console.warn(`[PriceCheck] unable to score market listing ${listing.id}`, error)
        }
      }
      if (missingPriceConversion) throw new Error('MissingConversionRates')
      ranked.sort((left, right) => (options.sortBy === 'price' ? left.sortScore - right.sortScore : options.sortBy === 'weight' ? left.index - right.index : right.sortScore - left.sortScore) || left.index - right.index)
      const rankedIds = new Set(ranked.map((entry) => entry.listing.id))
      const ordered: PriceCheckListingView[] = ranked.map((entry) => options.sortBy === 'price'
        ? entry.listing
        : { ...entry.listing, tradeScore: entry.sortScore })
      // Preserve candidates that could not be parsed/calculated at the end;
      // PoB2 keeps the result row usable even when one item is malformed.
      ordered.push(...listings.filter((listing) => !rankedIds.has(listing.id)))
      return ordered
    },
    resolveListingStatText: async (realm, queryStatId) => {
      try {
        const resolver = await createMarketStatTextResolver(realm)
        return resolver(queryStatId)
      } catch {
        // Catalog enrichment is best-effort; listing results remain usable
        // when the reference endpoint is temporarily unavailable.
        return undefined
      }
    },
    resolveListingItemText: resolveMarketItemText,
    convertListing: convertMarketListing,
    visitHideout: async (realm, listingId, searchId, sourceUrl) => {
      if (!marketViewManager) throw new Error('Trade provider is unavailable')
      return marketViewManager.visitHideout({ realm, listingId, queryId: searchId, sourceUrl })
    },
    changed: (state) => {
      if (state.mode === 'find-better') findBetterWindowManager?.publish(state)
      else priceCheckWindowManager?.publish(state)
    },
  })
  currencyMarketService = new CurrencyMarketService(
    path.join(userDataPath, 'currency-market'),
    (input, init) => net.fetch(input, init),
    (state) => { if (!window.isDestroyed()) window.webContents.send('currency-market:changed', state) },
    () => uiLanguage,
  )
  const quotes = currencyMarketService
  const clientBaseItemTypesPath = path.join(app.getAppPath(), app.isPackaged ? 'dist' : 'public', 'data', 'client-base-item-types.json')
  const clientBaseItemTypesDocument = JSON.parse(readFileSync(clientBaseItemTypesPath, 'utf8').replace(/^\uFEFF/, '')) as {
    current?: unknown
    versions?: Record<string, { baseTypes?: unknown }>
  }
  const currentBaseItemVersion = typeof clientBaseItemTypesDocument.current === 'string' ? clientBaseItemTypesDocument.current : ''
  const clientBaseItemTypeNames = currentBaseItemVersion ? clientBaseItemTypesDocument.versions?.[currentBaseItemVersion]?.baseTypes : undefined
  if (!Array.isArray(clientBaseItemTypeNames) || !clientBaseItemTypeNames.length || clientBaseItemTypeNames.some((name) => typeof name !== 'string')) {
    throw new Error('client-base-item-types.json 缺少当前游戏版本的 BaseType 清单。')
  }
  const allowedFilterBaseTypes = new Set<string>(clientBaseItemTypeNames as string[])
  const lineageSupportCatalog: LineageSupportCatalogEntry[] = (() => {
    try {
      const skillCatalogPath = path.join(app.getAppPath(), app.isPackaged ? 'dist' : 'public', 'data', 'skill-catalog.json')
      const document = JSON.parse(readFileSync(skillCatalogPath, 'utf8').replace(/^\uFEFF/, '')) as { entries?: Record<string, unknown> }
      return Object.values(document.entries ?? {}).flatMap((value): LineageSupportCatalogEntry[] => {
        if (!value || typeof value !== 'object') return []
        const entry = value as { name?: unknown; type?: unknown; tags?: unknown; icon?: unknown; localizedNames?: unknown }
        if (entry.type !== 'support' || typeof entry.name !== 'string' || /^\[DNT/i.test(entry.name)) return []
        const lineage = Array.isArray(entry.tags) && entry.tags.includes('lineage')
          || typeof entry.icon === 'string' && /\/Lineage\//i.test(entry.icon)
        if (!lineage) return []
        const localizedNames = entry.localizedNames && typeof entry.localizedNames === 'object'
          ? Object.fromEntries(Object.entries(entry.localizedNames as Record<string, unknown>).filter(([, text]) => typeof text === 'string')) as Record<string, string>
          : undefined
        return [{
          name: entry.name,
          ...(localizedNames ? { localizedNames } : {}),
          ...(typeof entry.icon === 'string' ? { icon: entry.icon } : {}),
        }]
      })
    } catch (cause) {
      console.warn('[Live filter] Failed to load lineage support catalog:', cause)
      return []
    }
  })()
  const catalogCache = new Map<string, ReturnType<typeof buildFilterPlanCatalog>>()
  const catalogForLocale = (catalogLocale: FilterCatalogLocale) => {
    const cached = catalogCache.get(catalogLocale)
    if (cached) return cached
    const locale = catalogLocale === 'zh-rCN' ? 'zh-CN' : catalogLocale === 'zh-rTW' ? 'zh-TW' : catalogLocale === 'ko-KR' ? 'ko-KR' : 'en-US'
    const root = path.join(app.getAppPath(), app.isPackaged ? 'dist' : 'public', 'data', 'xiletrade')
    const read = (name: string) => JSON.parse(readFileSync(path.join(root, name, 'CurrencyTwo.json'), 'utf8').replace(/^\uFEFF/, ''))
    const english = read('en-US')
    const base = buildFilterPlanCatalog(english, locale === 'en-US' ? english : read(locale), allowedFilterBaseTypes)
    const items = supplementLineageSupports(base, lineageSupportCatalog, allowedFilterBaseTypes, catalogLocale)
    catalogCache.set(catalogLocale, items)
    return items
  }
  liveFilterService = new LiveFilterService({
    dataDir: path.join(userDataPath, 'live-filter'),
    gameDir: () => path.dirname(getGameBuildPlannerDirectory()),
    realm: () => defaultRealm,
    peekQuote: (realm, league) => quotes.peek(realm, league),
    refreshQuote: (realm, league) => quotes.get(realm, true, league),
    catalog: (realm, leagueId) => {
      const base = catalogForLocale(uiLanguage)
      return supplementCatalogFromMarket(base, quotes.peek(realm, leagueId)?.snapshot, allowedFilterBaseTypes, uiLanguage)
    },
    publish: (state) => { if (!window.isDestroyed()) window.webContents.send('live-filter:changed', state) },
  })
  opportunityOverlay = new OpportunityOverlayController(window, {
    skip: (id) => marketMonitoring?.skipOpportunity(id),
    pause: (targetId) => { marketMonitoring?.setTarget(targetId, 'paused') },
    complete: (targetId) => { marketMonitoring?.setTarget(targetId, 'completed') },
    attempt: async (id) => marketMonitoring ? marketMonitoring.attemptOpportunity(id) : 'error',
    searchName: (targetId) => marketMonitoring?.snapshot().purchaseTargets.find((target) => target.id === targetId)?.name,
  })
  opportunityOverlay.setLanguage(uiLanguage)
  marketMonitoring = new MarketMonitoringCoordinator(
    marketViewManager,
    path.join(userDataPath, 'market', 'opportunities.v1.json'),
    {
      changed: (snapshot) => {
        if (!window.isDestroyed()) window.webContents.send('market:monitoring-changed', snapshot)
        opportunityOverlay?.updateSnapshot(snapshot)
      },
      actionable: (opportunities) => opportunityOverlay?.actionable(opportunities),
      normalizeListing: convertMarketListing,
    },
    () => equipmentLibrary.sidebarSnapshot().searches,
    marketLogger,
  )
  gameWindowService = new GameWindowService()
  controllerCoop?.dispose()
  macroService?.dispose()
  gamepads?.dispose()
  gamepads = new ControllerGamepadService()
  const migration = migrateMacros(userDataPath)
  const foreground = () => gameWindowService?.getState().status === 'foreground'
  controllerCoop = new ControllerCoopService(gamepads, new ControllerCoopStore(userDataPath, migration.warning, migration.readOnly), state => {
    gameOverlayProbe?.setControllerCoopState(state)
    if (!window.isDestroyed()) window.webContents.send('controller-coop:state-changed', state)
  }, foreground)
  gamepads.start()
  macroService = new MacroService(
    userDataPath,
    foreground,
    state => { if (!window.isDestroyed()) window.webContents.send('macro:state-changed', state) },
    event => { if (!window.isDestroyed()) window.webContents.send('macro:input-feedback', event) },
    migration.warning,
    migration.readOnly,
  )
  macroService.start()
  if (process.platform === 'win32') {
    poe2MemoryCoordinator = new Poe2MemoryCoordinator()
    autoPotionService?.dispose()
    autoPotionService = new AutoPotionService(
      userDataPath,
      poe2MemoryCoordinator,
      () => {
        const state = gameWindowService?.getState()
        return state && (state.status === 'foreground' || state.status === 'background')
          ? { pid: state.pid, foreground: state.status === 'foreground' }
          : undefined
      },
      () => controllerCoop?.canSendControllerAction() === true,
      async (device, code) => {
        if (device === 'controller') controllerCoop?.tapPotion(code)
        else macroService?.sendKeyboardAction(code)
      },
      state => { if (!window.isDestroyed()) window.webContents.send('auto-potion:state-changed', state) },
    )
    const settingsUrl = new URL(rendererUrl ?? 'app://localhost/index.html')
    settingsUrl.searchParams.set('surface', 'game-radar-settings')
    gameOverlayProbe = new GameOverlayProbe(
      gameWindowService,
      status => {
        if (!window.isDestroyed()) window.webContents.send('game-radar:status-changed', status)
      },
      {
        url: settingsUrl.href,
        preload: path.join(currentDir, 'gameRadarPreload.js'),
        preferencesFile: path.join(userDataPath, 'game-overlays', 'radar-settings.json'),
      },
      poe2MemoryCoordinator,
      path.join(currentDir, 'gameOverlayToolbarPreload.js'),
      path.join(userDataPath, 'game-overlays', 'toolbar-settings.json'),
      [{
        id: 'map-timer',
        toggle: () => {
          if (!timerWindowManager) throw new Error('Timer is unavailable')
          timerWindowManager.toggleOverlayVisibility()
        },
        openSettings: () => {
          if (!timerWindowManager) throw new Error('Timer is unavailable')
          timerWindowManager.showSettings()
        },
        getStatus: () => timerWindowManager?.isVisible()
          ? { text: '显示中', tone: 'active' }
          : { text: '已隐藏', tone: 'off' },
      }, {
        id: 'controller-coop',
        toggle: () => {
          if (!gameOverlayProbe) throw new Error('Game overlays are unavailable')
          gameOverlayProbe.setControllerCoopOverlayEnabled(!gameOverlayProbe.getStatus().controllerCoopOverlayEnabled)
        },
        openSettings: () => {
          const target = showMainWindow()
          target.webContents.send('game-overlays:open-controller-coop-requested')
        },
        getStatus: () => gameOverlayProbe?.getStatus().controllerCoopOverlayEnabled
          ? { text: '状态条已开启', tone: 'active' }
          : { text: '状态条已关闭', tone: 'off' },
      }, {
        id: 'market-enhancement',
        activate: () => {
          const target = mainWindow
          if (!target || target.isDestroyed()) throw new Error('Main window is unavailable')
          showMarketEnhancementWindow(target)
        },
      }, {
        id: 'reference-browser',
        activate: () => {
          if (!referenceOverlayWindowManager) throw new Error('Reference overlay is unavailable')
          referenceOverlayWindowManager.open()
        },
      }, {
        id: 'macros',
        toggle: () => {
          const next = !(macroService?.getState().globalEnabled === true)
          macroService?.setGlobalEnabled(next)
          gameOverlayProbe?.refreshToolbar()
        },
        openSettings: () => {
          const target = showMainWindow()
          target.webContents.send('game-overlays:open-macros-requested')
        },
        getStatus: () => macroService?.getState().globalEnabled === true
          ? { text: '已开启', tone: 'active' }
          : { text: '已关闭', tone: 'off' },
      }, {
        id: 'equipment-calculator',
        toggle: toggleEquipmentCalculator,
        openSettings: enableEquipmentCalculator,
        getStatus: () => equipmentCalculatorEnabled
          ? { text: '已开启', tone: 'active' }
          : { text: '已关闭', tone: 'off' },
      }],
    )
    timerWindowManager?.setOverlayPaused(!gameOverlayProbe.getStatus().overlaysEnabled)
  }
  gameWindowService.on('changed', (state) => {
    controllerCoop?.refresh()
    macroService?.refresh()
    marketMonitoring?.setGameState(state)
    timerWindowManager?.setGameRunning(state.status === 'foreground' || state.status === 'background')
    gameLogTimerController?.setRunningExecutablePath(gameWindowService?.getRunningGameExecutablePath(defaultRealm))
  })
  marketMonitoring.setGameState(gameWindowService.getState())
  const initialGameState = gameWindowService.getState()
  timerWindowManager?.setGameRunning(initialGameState.status === 'foreground' || initialGameState.status === 'background')
  marketMonitoring.start()
  gameWindowService.start()
  marketViewManager.setRealm(defaultRealm)
  marketViewManager.setLanguage(uiLanguage)
  window.on('closed', () => {
    gameOverlayProbe?.dispose()
    gameOverlayProbe = null
    autoPotionService?.dispose()
    autoPotionService = null
    controllerCoop?.dispose()
    controllerCoop = null
    gamepads?.dispose()
    gamepads = null
    macroService?.dispose()
    macroService = null
    gameWindowService?.stop()
    gameWindowService = null
    marketMonitoring?.dispose()
    marketMonitoring = null
    opportunityOverlay?.dispose()
    opportunityOverlay = null
    marketViewManager?.dispose()
    marketViewManager = null
    referenceViewManager?.dispose()
    referenceViewManager = null
    referenceOverlayWindowManager?.dispose()
    referenceOverlayWindowManager = null
    tradeProvider = null
    marketStatResolverPromises.clear()
    currencyMarketService = null
    liveFilterService?.dispose()
    liveFilterService = null
    priceCheckCoordinator = null
    priceCheckWindowManager?.dispose()
    priceCheckWindowManager = null
    findBetterWindowManager?.dispose()
    findBetterWindowManager = null
    equipmentTryOnWindowManager?.dispose()
    equipmentTryOnWindowManager = null
    stopEquipmentCalculatorClipboardWatcher()
    equipmentCalculatorListening = false
    equipmentCalculatorEnabled = false
    equipmentCalculatorWindowManager?.dispose()
    equipmentCalculatorWindowManager = null
    if (mainWindow === window) {
      mainWindow = null
      agentMcp.clear()
      setAgentOwner()
    }
  })
  return window
}

// Keep the main-process startup default aligned with the first-run settings.
// The renderer may synchronize a saved preference later, but the initial
// automatic check should use the stable release feed.
let updateChannel: UpdateChannel = 'release'
let updateCheckIntervalMinutes = 60
const pobLuaService = new PobLuaService()
const agentQuickWindow = new AgentQuickWindow(path.join(currentDir, 'agentQuickPreload.cjs'), rendererUrl)
const agentSettings = new AgentSettingsStore(path.join(userDataPath, 'agent', 'settings.json'), () => {
  if (mainWindow && !mainWindow.isDestroyed()) agentQuickWindow.show(gameWindowService?.getForegroundClient()?.pid)
})
type CatalogAnswer = import('../src/types/agentKnowledge.js').CatalogAnswer
let workspaceEnabled=true
const catalogRequests = new Map<string, (answer: CatalogAnswer) => void>()
const readAgentCatalog: import('../src/types/agentKnowledge.js').CatalogReader = (query, signal) =>
  new Promise(resolve => {
    const id = randomUUID()
    const cancel = () => finish({ items: [], error: 'catalog_unavailable' })
    const timer = setTimeout(cancel, 16000)
    function finish(answer: CatalogAnswer) {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      catalogRequests.delete(id)
      resolve(answer)
    }
    if (!workspaceEnabled||signal.aborted || !mainWindow || mainWindow.isDestroyed()) return cancel()
    signal.addEventListener('abort', cancel, { once: true })
    catalogRequests.set(id, finish)
    try { mainWindow.webContents.send('agent:knowledge-query', id, query) } catch { cancel() }
  })
const agentTrials=createTrialQueue(input=>pobLuaService.calculate(input) as Promise<CalcApiResponse>,()=>pobLuaService.hasPendingRequests)
const agentMcp=new AgentMcp(readAgentCatalog,agentTrials)
const searchAgentOffers: import('./agent/officialOffers.js').OfferSearch = async (realm, filters, signal) => {
  const provider = tradeProvider
  if (!provider || realm !== defaultRealm) throw new Error('Trade unavailable')
  const state = priceCheckCoordinator?.snapshot()
  const selected = state?.realm === realm ? state.searchedLeagueId || state.initialLeagueId : undefined
  const leagues = await provider.leagues(realm)
  const league = selected ? leagues.find(l => l.id === selected)?.id : leagues[0]?.id
  signal.throwIfAborted()
  if (!league || realm !== defaultRealm) throw new Error('Trade league unavailable')
  const body=offerQuery(filters)
  if(desktopTest && process.env.SUPERPOE_TEST_TRADE_FAILURE==='429')throw Error('429 rate limited (injected)')
  const {searchId, url, total, rows} = await provider.searchOffers(realm, league, body, signal)
  if(desktopTest){
    const {appendFile}=await import('node:fs/promises')
    await appendFile(path.join(desktopTest,'market.jsonl'),JSON.stringify({
      at:new Date().toISOString(),realm,league,searchId,total,count:rows.length,body,
    })+'\n').catch(()=>{})
  }
  const offers = []
  for (const row of rows) {
    signal.throwIfAborted()
    if (realm !== defaultRealm) throw new Error('Realm changed')
    const id = String(row.id)
    if (row.item?.league && row.item.league !== league || row.listing?.account?.online === false) continue
    try {
      const imported = await convertMarketListing({ result: [row] }, {realm,listingId:id,sourceUrl:url,queryId:searchId})
      const price = imported.source.price
      if (price && imported.item.preview.identified && imported.item.raw)
        offers.push({id,raw:imported.item.raw,amount:price.amount,currency:price.currency})
    } catch { signal.throwIfAborted() }
  }
  return {league,url,total,fetched:rows.length,offers}
}

const createDesktopAgent = (publish:ConstructorParameters<typeof AgentService>[1]) => new AgentService(
  agentTrials,
  publish,
  () => pobLuaService.getBundleVersion(),
  () => agentSettings.getModelProvider(),
  {
    normalize: (raw) => pobLuaService.normalizeItem(normalizePobItemForLua(raw)),
    calculate: (input) => pobLuaService.calculate(input) as Promise<CalcApiResponse>,
    compare: (request) => pobLuaService.compareEquipment({
      ...request,
      contextKey: `agent:${createHash('sha256').update(JSON.stringify(request.context)).digest('hex')}`,
    }),
  },
  {
    readCatalog: readAgentCatalog,
    tree: async version => {
      if (!/^\d+_\d+$/.test(version)) throw new Error('Invalid tree version')
      const { readFile } = await import('node:fs/promises')
      const file = path.join(app.getAppPath(), app.isPackaged ? 'dist' : 'public', 'data', 'tree-web-' + version + '.json')
      const tree = JSON.parse(await readFile(file, 'utf8'))
      if (tree.version?.version !== version || !tree.nodes) throw new Error('Invalid tree')
      return tree
    },
    listEquipment: (root, query) => equipmentLibrary.list({ collectionRoot: root, query, ...(root === 'market' ? { realm: defaultRealm } : {}) }),
    realm: () => defaultRealm,
    lastTrade: () => priceCheckCoordinator?.snapshot(),
    rankSkills:async(xml,groupIds,configOverrides,calcMode)=>{
      const ranked=await pobLuaService.rankSkills({xml,groupIds,configOverrides,calcMode}) as {success:boolean;data?:{groupId:string;dps:number;valid:boolean}[]}
      return ranked.success && Array.isArray(ranked.data)?ranked.data:[]
    },
    searchOffers: searchAgentOffers,
    damageWeights: input => damageSearchWeights(pobLuaService, input),
    craftPlan: createCraftPlanner(path.join(app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(),'public'),'pob-lua','Data')),
    supports: supportCatalog(path.join(app.getAppPath(),app.isPackaged?'dist':'public','data','skill-catalog.json')),
    currencyMarket: async () => currencyMarketService?.get(defaultRealm),
    localizeSkill: (name, language) => language === 'en' ? name : getItemTranslationIndex(language).toChinese(name) ?? name,
    attributeProbeBatch: (input) => pobLuaService.calculateAttributeProbeBatch(input) as Promise<import('../src/types/calc.js').AttributeProbeBatchResponse>,
    findModifiers: async (query) => {
      const { display, canonical } = await createMarketStatCatalog(defaultRealm)
      const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
      const search = normalize(query)
      const matchingIds = new Set(canonical.entries.filter(({ text }) => normalize(text).includes(search)).map(({ id }) => id))
      return display.entries.filter(({ id, text }) => matchingIds.has(id) || normalize(text).includes(search)).slice(0, 12).map(({ id, text }) => ({ id, text }))
    },
  },
)

const agentService=createDesktopAgent(conversation=>{
  if(mainWindow&&!mainWindow.isDestroyed()&&!mainWindow.webContents.isDestroyed())mainWindow.webContents.send('agent:conversation',conversation)
  agentQuickWindow.publish(conversation)
})
let agentOwner: string | undefined
function setAgentOwner(owner?:string) {
  if(owner===agentOwner)return
  agentOwner=owner
  agentMcp.clear()
  const file=owner ? 'history-'+createHash('sha256').update(owner).digest('hex')+'.json' : 'history.json'
  agentService.switchHistory(owner===undefined||desktopTest?undefined:new AgentHistory(path.join(userDataPath,'agent',file)))
}
const itemTranslations = new ItemTranslationIndex()
const itemTranslationIndexes = new Map<ItemRawLanguage, ItemTranslationIndex>([['zh-rCN', itemTranslations]])
const itemIcons = new ItemIconIndex()
let xiletradeDataCatalog: XiletradeDataCatalog | undefined
interface MarketStatCatalogBundle {
  display: CatalogSnapshot
  canonical: CatalogSnapshot
}

const marketStatCatalogPromises = new Map<MarketRealm, Promise<MarketStatCatalogBundle>>()
const marketStatResolverPromises = new Map<MarketRealm, Promise<(queryStatId: string) => MarketStatTextResolution | undefined>>()
type MarketItemReference = {
  lookup?: Record<string, Record<string, string>>
  categories?: Record<string, Record<string, string>>
}

let marketItemReference: MarketItemReference | undefined
function getMarketItemReference(): MarketItemReference {
  if (marketItemReference) return marketItemReference
  const file = path.join(app.getAppPath(), app.isPackaged ? 'dist' : 'public', 'data', 'market-item-localizations.json')
  try {
    marketItemReference = JSON.parse(readFileSync(file, 'utf8')) as MarketItemReference
  } catch {
    marketItemReference = {}
  }
  return marketItemReference
}

const marketPageTranslationCache = new Map<UiLanguage, ReturnType<typeof buildMarketPageTranslation>>()

function getMarketPageTranslation(language: UiLanguage): ReturnType<typeof buildMarketPageTranslation> {
  const cached = marketPageTranslationCache.get(language)
  if (cached) return cached
  const itemTranslation = language === 'zh-rCN' || language === 'zh-rTW'
    ? getItemTranslationIndex(language)
    : undefined
  const translation = buildMarketPageTranslation(getXiletradeDataCatalog(), language, {
    itemNames: itemTranslation?.getItemNames(),
    extraItemAliases: Object.values(getMarketItemReference().lookup || {}).flatMap((names) => Object.entries(names)),
    alternateItemNames: itemTranslation
      ? getItemTranslationIndex(language === 'zh-rCN' ? 'zh-rTW' : 'zh-rCN').getItemNames()
      : undefined,
  })
  marketPageTranslationCache.set(language, translation)
  return translation
}

function getItemTranslationIndex(language: ItemRawLanguage): ItemTranslationIndex {
  if (language === 'en') return itemTranslations
  const existing = itemTranslationIndexes.get(language)
  if (existing) return existing
  const root = path.join(
    app.getAppPath(),
    app.isPackaged ? 'dist' : 'public',
    'data',
    'Translate',
    language,
  )
  const index = new ItemTranslationIndex(root)
  itemTranslationIndexes.set(language, index)
  return index
}

function getXiletradeDataCatalog(): XiletradeDataCatalog {
  if (!xiletradeDataCatalog) {
    const root = path.join(app.getAppPath(), app.isPackaged ? 'dist' : 'public', 'data', 'xiletrade')
    xiletradeDataCatalog = new XiletradeDataCatalog(root)
  }
  return xiletradeDataCatalog
}

let marketItemCategoryPairs: Array<[string, string]> | undefined
let marketStatPickerCatalog: MarketStatPickerCatalog | undefined
const marketOfficialStatsPromises = new Map<MarketRealm, Promise<unknown>>()
function getMarketItemCategoryPairs(): Array<[string, string]> {
  if (marketItemCategoryPairs) return marketItemCategoryPairs
  const file = path.join(app.getAppPath(), app.isPackaged ? 'dist' : 'public', 'data', 'item-bases.json')
  const data = JSON.parse(readFileSync(file, 'utf8'))
  const languages: ItemRawLanguage[] = ['zh-rCN', 'zh-rTW', 'ko-KR']
  const localizers = languages.map((language) => {
    const index = getItemTranslationIndex(language)
    return (name: string) => index.getItemNames().get(name) || index.toChinese(name) || name
  })
  const reference = getMarketItemReference()
  const basePairs = buildOfficialItemCategoryPairs(data.bases || {}, localizers)
  marketItemCategoryPairs = mergeOfficialItemCategoryPairs(basePairs, reference.categories, reference.lookup)
  return marketItemCategoryPairs
}

async function getFilterStatData(language: UiLanguage, realm: MarketRealm = defaultRealm): Promise<import('../src/engine/marketStatPicker.js').MarketStatPickerData> {
  const dataRoot = path.join(app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'public'), 'pob-lua', 'Data')
  marketStatPickerCatalog ??= new MarketStatPickerCatalog(getXiletradeDataCatalog(),
    dataRoot,
    (['zh-rCN', 'zh-rTW', 'ko-KR'] as const).map((locale) => (name: string) => getItemTranslationIndex(locale).toChinese(name) || name),
    path.join(app.getAppPath(), app.isPackaged ? 'dist' : 'public', 'data', 'poe2db-unique-catalog.json'),
    path.join(app.getAppPath(), app.isPackaged ? 'dist' : 'public', 'data', 'poe2db-named-modifiers.json'),
    path.join(app.getAppPath(), app.isPackaged ? 'dist' : 'public', 'data', 'poe2-passive-modifiers.json'))
  const fallback = () => marketStatPickerCatalog!.getWithScopes(language)
  if (!marketViewManager) return fallback()
  let officialStats = marketOfficialStatsPromises.get(realm)
  if (!officialStats) {
    officialStats = marketViewManager.fetchStats(realm)
    marketOfficialStatsPromises.set(realm, officialStats)
    void officialStats.catch(() => {
      if (marketOfficialStatsPromises.get(realm) === officialStats) marketOfficialStatsPromises.delete(realm)
    })
  }
  try {
    const translator = new MarketPageTranslator(getMarketPageTranslation(language))
    const entries = buildOfficialMarketStatEntries(await officialStats, (source) => translator.translate(source, true))
    if (entries.length) return marketStatPickerCatalog.getWithOfficialStats(language, entries)
  } catch {
    // The local catalog keeps the filter picker usable while the official endpoint is unavailable.
  }
  return fallback()
}

const pobItemBridge = new PobItemBridge(pobLuaService, getXiletradeDataCatalog())

/** Loads the display catalog and the canonical English catalog for a realm. */
async function createMarketStatCatalog(realm: MarketRealm): Promise<MarketStatCatalogBundle> {
  const existing = marketStatCatalogPromises.get(realm)
  if (existing) return existing
  const pending = (async () => {
    const source = getXiletradeDataCatalog()
    const display = source.get(realm === 'cn' ? 'zh-CN' : 'en-US')
    const canonical = source.get('en-US')
    const snapshot = (catalog: typeof display, targetRealm: MarketRealm): CatalogSnapshot => ({
      realm: targetRealm,
      fetchedAt: new Date(0).toISOString(),
      payloadHash: `xiletrade:${catalog.upstreamCommit}:${catalog.locale}`,
      entries: catalog.entries.map((entry) => ({
        ...entry,
        option: entry.option?.options?.length
          ? { options: entry.option.options.map((option) => ({ id: String(option.id), text: option.text })) }
          : undefined,
      })),
    })
    return { display: snapshot(display, realm), canonical: snapshot(canonical, 'global') }
  })()
  marketStatCatalogPromises.set(realm, pending)
  void pending.catch(() => { marketStatCatalogPromises.delete(realm) })
  return pending
}

/**
 * Builds a stat-ID lookup from the official catalogs. CN entries are kept for
 * display while the global catalog supplies PoB's canonical English text.
 * This keeps parameterized stats data-driven and avoids per-affix mappings.
 */
async function createMarketStatTextResolver(realm: MarketRealm): Promise<(queryStatId: string) => MarketStatTextResolution | undefined> {
  if (!tradeProvider) return () => undefined
  const existing = marketStatResolverPromises.get(realm)
  if (existing) return existing
  const pending = (async () => {
    const { display: displayCatalog, canonical: canonicalCatalog } = await createMarketStatCatalog(realm)
    const displayById = new Map(displayCatalog.entries.map((entry) => [entry.id, entry.text]))
    const canonicalById = new Map(canonicalCatalog.entries.map((entry) => [entry.id, entry.text]))
    if (realm === 'cn') {
      for (const [queryStatId, displayText] of displayById) {
        const canonicalText = canonicalById.get(queryStatId)
        if (canonicalText) itemTranslations.registerStatTranslation(displayText, canonicalText)
      }
    }
    return (queryStatId: string) => {
      const displayText = displayById.get(queryStatId)
      const canonicalText = canonicalById.get(queryStatId)
      return displayText || canonicalText ? { displayText, canonicalText } : undefined
    }
  })()
  marketStatResolverPromises.set(realm, pending)
  void pending.catch(() => { marketStatResolverPromises.delete(realm) })
  return pending
}

type StatCanonicalizer = (value: string, group?: LibraryModifierGroup, context?: CanonicalStatContext, nextLine?: string) => CanonicalStatMatch | undefined

function createStatCanonicalizer(language: ItemRawLanguage): StatCanonicalizer {
  const catalog = getXiletradeDataCatalog()
  const locales = new Set([xiletradeLocaleFor(language), 'en' as const, 'zh-CN' as const, 'zh-TW' as const, 'ko-KR' as const])
  const matchers = [...locales].map((locale) => new XiletradeModifierMatcher(catalog.bundle(locale)))
  return (value, group = 'explicit', context = {}, nextLine = '') => (
    matchXiletradeModifier(matchers, value, group, context, nextLine)
  )
}

function xiletradeLocaleFor(language: ItemRawLanguage): 'en' | 'zh-CN' | 'zh-TW' | 'ko-KR' {
  return language === 'zh-rCN' ? 'zh-CN' : language === 'zh-rTW' ? 'zh-TW' : language === 'ko-KR' ? 'ko-KR' : 'en'
}

function containsLocalizedItemText(value: string): boolean {
  return /[\u3400-\u9fff\uac00-\ud7af]/u.test(value)
}

function canonicalEnglishItemText(value: string | undefined, preferredLanguage?: ItemRawLanguage): string | undefined {
  const trimmed = value?.trim()
  if (!trimmed || /(?:\?{2,}|\uFFFD)/u.test(trimmed)) return undefined
  if (!containsLocalizedItemText(trimmed)) return trimmed
  const languages: ItemRawLanguage[] = preferredLanguage && preferredLanguage !== 'en'
    ? [preferredLanguage]
    : ['zh-rCN', 'zh-rTW', 'ko-KR']
  for (const language of languages) {
    const translated = getItemTranslationIndex(language).toEnglish(trimmed)
    if (translated && !containsLocalizedItemText(translated) && !/(?:\?{2,}|\uFFFD)/u.test(translated)) return translated
  }
  return undefined
}

function localizedIdentityCandidates(item: LibraryItemSnapshot): Array<{ language: ItemRawLanguage; name?: string; baseType?: string }> {
  return Object.entries(item.localized || {}).flatMap(([locale, localized]) => {
    const language = locale === 'zh-CN' ? 'zh-rCN'
      : locale === 'zh-TW' ? 'zh-rTW'
        : locale === 'ko-KR' ? 'ko-KR' : locale === 'en' ? 'en' : undefined
    return language ? [{ language, name: localized.name, baseType: localized.baseType }] : []
  })
}

function globalTradeIdentity(item: LibraryItemSnapshot): { name?: string; baseType?: string } {
  const localized = localizedIdentityCandidates(item)
  const resolve = (value: string | undefined, field: 'name' | 'baseType'): string | undefined => {
    const direct = canonicalEnglishItemText(value)
    if (direct) return direct
    for (const candidate of localized) {
      const translated = canonicalEnglishItemText(candidate[field], candidate.language)
      if (translated) return translated
    }
    return undefined
  }
  const name = resolve(item.name, 'name')
  const baseType = resolve(item.baseType, 'baseType')
    || getXiletradeDataCatalog().resolveBaseType('en', item.baseType)
  return {
    ...(name ? { name } : {}),
    ...(baseType ? { baseType } : {}),
  }
}

function projectTradeItemForRealm(realm: MarketRealm, item: LibraryItemSnapshot, catalog: CatalogSnapshot): LibraryItemSnapshot {
  const locale = realm === 'cn' ? 'zh-CN' : 'en'
  const source = getXiletradeDataCatalog()
  const identity = realm === 'global' ? globalTradeIdentity(item) : {}
  const context = source.resolveItemContext(locale, {
    ...item,
    ...(identity.name ? { name: identity.name } : {}),
    ...(identity.baseType ? { baseType: identity.baseType } : {}),
  })
  const canonicalName = realm === 'global' ? canonicalEnglishItemText(context.canonicalName) : undefined
  const canonicalBaseType = realm === 'global' ? canonicalEnglishItemText(context.canonicalBaseType) : undefined
  const matcher = new XiletradeModifierMatcher(source.bundle(locale))
  return {
    ...structuredClone(item),
    ...(canonicalName ? { name: canonicalName } : {}),
    ...(canonicalBaseType ? { baseType: canonicalBaseType } : {}),
    itemClass: context.itemClass,
    ...(context.itemClassOrigin ? { itemClassOrigin: context.itemClassOrigin } : {}),
    tradeCategory: context.tradeCategory,
    modifiers: projectTradeModifiers(item.modifiers, context, matcher, catalog,
      new XiletradeModifierMatcher(source.bundle(realm === 'cn' ? 'en' : 'zh-CN')),
      (['zh-TW', 'ko-KR'] as const).map((locale) => new XiletradeModifierMatcher(source.bundle(locale))),
    ),
  }
}

function resolveMarketItemText(realm: MarketRealm, value: string): { canonicalText?: string } {
  if (realm !== 'cn') return { canonicalText: value }
  return { canonicalText: itemTranslations.toEnglish(value) || itemTranslations.statToEnglish(value) || value }
}

interface GameClipboardParseResult {
  raw: string
  unresolved: string[]
  evidence?: XiletradeItemParseResult['evidence']
  localized?: XiletradeItemParseResult['localized']
}

interface GameClipboardParseOptions {
  /** Price checks may use the resolved subset; library imports must be complete. */
  strict?: boolean
  /** Optional official-catalog canonicalization for localized stat lines. */
  canonicalizeStat?: StatCanonicalizer
}

function usableLocalizedText(value: string | undefined): string | undefined {
  if (!value || /(?:\?{2,}|\uFFFD)/u.test(value)) return undefined
  return value
}

function translatePobRawForPriceCheck(value: string): GameClipboardParseResult {
  const normalized = value.replace(/\r\n/g, '\n').trim()
  const language = detectItemRawLanguage(normalized)
  const locale = xiletradeLocaleFor(language)
  const lines = normalized.split('\n')
  if (language === 'en' && lines.every((line) => modifierTextLocale(line) === 'en')) {
    return { raw: normalized, unresolved: [] }
  }
  const translations = getItemTranslationIndex(language)
  const catalog = getXiletradeDataCatalog()
  const canonicalizeStat = createStatCanonicalizer(language)
  const headerEnd = lines.findIndex((line) => /^Implicits:\s*\d+$/i.test(line.trim()))
  const output = lines.slice(0, headerEnd + 1)
  const header = /^Rarity:\s*(\S+)/i
  const metadata = /^(?:(?:Rarity|Item Level|LevelReq|Quality|Sockets|Implicits|Unique ID|Rune|Passive|Variant(?: Alt)?|Radius|Limited to|Source|Catalyst|\u5907\u6ce8(?:\u4fe1\u606f)?)\s*[:\uff1a]|(?:Twice Corrupted|Corrupted|Sanctified|Mirrored|Split|Unidentified)\s*$|Requires Class\b)/i
  const rarityIndex = lines.findIndex((line) => header.test(line.trim()))
  const rarity = lines[rarityIndex]?.trim().match(header)?.[1]?.toLowerCase()
  const nameCount = rarity === 'unique' || rarity === 'rare' || rarity === 'relic' ? 2 : 1
  for (let index = rarityIndex + 1; rarityIndex >= 0 && index <= rarityIndex + nameCount; index++) {
    if (index >= lines.length || metadata.test(lines[index].trim())) break
    const name = lines[index].trim()
    lines[index] = translations.toEnglish(name) || catalog.resolveBaseType(locale, name) || lines[index]
    if (index < output.length) output[index] = lines[index]
  }
  const name = lines[rarityIndex + 1]?.trim()
  const baseType = lines[rarityIndex + nameCount]?.trim()
  const context = catalog.resolveItemContext(locale, { name, baseType })
  let implicits = headerEnd < 0 ? 0 : Number(lines[headerEnd].match(/\d+/)?.[0])
  const unresolved: string[] = []
  const modifiers: NonNullable<GameClipboardParseResult['evidence']>['modifiers'] = []
  for (let index = headerEnd + 1; index < lines.length; index++) {
    const rawLine = lines[index]
    const line = rawLine.trim()
    if (!line || (rarityIndex >= 0 && index <= rarityIndex + nameCount) || metadata.test(line)) {
      output.push(rawLine)
      continue
    }
    const prefix = line.match(/^(?:\{[^}]+\})+/u)?.[0] || ''
    const body = line.slice(prefix.length).trim()
    const group = /\{rune(?::[^}]*)?\}/i.test(prefix) ? 'rune'
      : /\{enchant\}/i.test(prefix) ? 'enchant'
        : implicits > 0 || /\{implicit\}/i.test(prefix) ? 'implicit' : 'explicit'
    if (implicits > 0) implicits--
    if (modifierTextLocale(body, locale) === 'en') {
      output.push(rawLine)
      continue
    }
    const match = canonicalizeStat(body, group, context)
    // Lua interprets # as a range placeholder and requires a concrete roll.
    const canonicalText = match?.tradeValue === null && match.canonicalText.includes('#')
      ? body
      : match?.canonicalText || getItemTranslationIndex(language === 'en' ? 'zh-rCN' : language).statToEnglish(body)
    if (!canonicalText) unresolved.push(body)
    output.push(canonicalText ? prefix + canonicalText : rawLine)
    const { ranges, text } = parseTierAnnotations(body)
    const sourceTags: (typeof modifiers)[number]['sourceTags'] = [group, ...(['fractured', 'crafted', 'desecrated'] as const).filter((tag) => prefix.includes(`{${tag}}`))]
    modifiers.push({
      displayOrder: modifiers.length,
      group,
      sourceTags,
      original: { locale: match?.sourceLocale ?? modifierTextLocale(body, locale), lines: [body], displayText: body },
      canonicalText,
      currentValues: [...text.matchAll(/[-+]?\d+(?:\.\d+)?/g)].map(([roll]) => Number(roll)),
      tierRanges: ranges,
      tradeValue: match?.tradeValue,
      queryStatId: match?.queryStatId,
      candidateStatIds: match?.candidateStatIds ?? (match?.queryStatId ? [match.queryStatId] : []),
      status: match?.queryStatId ? 'resolved' : match?.candidateStatIds?.length ? 'ambiguous' : 'unresolved',
    })
  }
  return {
    raw: output.join('\n'),
    unresolved: [...new Set(unresolved)],
    ...(modifiers.length ? { evidence: {
      parser: 'xiletrade-compatible', schemaVersion: 1, locale, originalText: normalized,
      upstreamCommit: catalog.get(locale).upstreamCommit,
      parsedAt: new Date().toISOString(), modifiers,
    } } : {}),
  }
}

function gameClipboardToPobRaw(value: string, options: GameClipboardParseOptions = {}): GameClipboardParseResult {
  const normalized = value.replace(/\r\n/g, '\n').trim()
  const language = detectItemRawLanguage(normalized)
  if (language === 'en') return { raw: normalized, unresolved: [] }
  const translations = getItemTranslationIndex(language)
  const sections = normalized.split(/^--------+$/m).map((section) => section.split('\n').map((line) => line.trim()).filter(Boolean)).filter((section) => section.length)
  if (sections.length < 2) throw new Error('Clipboard does not contain a supported Path of Exile 2 item')
  const firstSection = sections[0]
  const rarityIndex = firstSection.findIndex((line) => /^(?:Rarity|稀有度|희귀도)\s*[：:]/iu.test(line))
  // The game places the item name and base type before the first separator,
  // immediately after the rarity line. Older clipboard layouts may put them
  // in a separate section, so retain that fallback for compatibility.
  const header = rarityIndex >= 0 ? firstSection.slice(0, rarityIndex + 1) : firstSection
  const inlineNames = rarityIndex >= 0 ? firstSection.slice(rarityIndex + 1) : []
  // Depending on the client version, the game may put a warning such as
  // "You cannot use this item" in the header and move the name/base type to
  // the next section. Select the last two name-like lines rather than treating
  // that warning as the item name.
  const nameNoise = /^(?:You cannot use|你无法使用|您无法使用|你無法使用|사용할 수 없는|이 아이템을 사용할 수 없습니다)/iu
  const nameMetadata = /^(?:物品类别|物品類別|物品種類|稀有度|Rarity|品质|品質|物理伤害|物理傷害|元素伤害|元素傷害|暴击率|暴擊率|每秒攻击次数|每秒攻擊次數|需求|插槽|物品等级|物品等級|Item Level|Sockets|Quality|품질|소켓|요구|아이템 레벨|물리 피해|원소 피해|치명타 확률|초당 공격 횟수)\s*[：:]/iu
  const nameCandidates = (lines: string[]) => lines.filter((line) => line && !nameNoise.test(line) && !nameMetadata.test(line))
  let names = nameCandidates(inlineNames).slice(-2)
  if (names.length < 2) {
    for (const section of sections.slice(1)) {
      const candidates = nameCandidates(section)
      if (candidates.length >= 2) {
        names = candidates.slice(-2)
        break
      }
    }
  }
  const field = (patterns: RegExp[]) => header.find((line) => patterns.some((pattern) => pattern.test(line)))?.split(/:\s*|：\s*/).slice(1).join(':').trim()
  const raritySource = field([/^Rarity\s*:/i, /^稀有度\s*[：:]/u, /^희귀도\s*[：:]/u]) || ''
  const rarity = /unique|傳奇|传奇|유니크|고유/i.test(raritySource) ? 'UNIQUE'
    : /rare|稀有|희귀/i.test(raritySource) ? 'RARE'
      : /magic|魔法|마법/i.test(raritySource) ? 'MAGIC' : 'NORMAL'
  const displayName = names[0] || ''
  const displayBaseType = names[1] || names[0] || ''
  const baseType = translations.toEnglish(displayBaseType)
    || getXiletradeDataCatalog().resolveBaseType(xiletradeLocaleFor(language), displayBaseType)
    || (/^[\x20-\x7e]+$/.test(displayBaseType) ? displayBaseType : '')
  const name = translations.toEnglish(displayName) || (/^[\x20-\x7e]+$/.test(displayName) ? displayName : '')
  if (!baseType) throw new Error(`Unsupported item base language: ${displayBaseType}`)
  const itemLevelLine = sections.flat().find((line) => /^(?:Item Level|物品等级|物品等級|아이템 레벨)\s*[：:]/iu.test(line))
  const itemLevel = itemLevelLine?.match(/\d+/)?.[0]
  const itemLevelSection = sections.findIndex((section) => section.some((line) => line === itemLevelLine))
  // Jewel metadata is part of the game's clipboard format, but it appears in
  // the section before the item level. Keep it in the canonical PoB raw so
  // unique jewels retain their limit/radius behavior when saved manually.
  const metadataLines: string[] = []
  for (const line of sections.flat()) {
    const cleaned = line.replace(/\s*\((?:augmented|强化|強化)\)\s*$/iu, '').trim()
    const limited = cleaned.match(/^(?:Limited to|仅限|僅限)\s*[：:]\s*(\d+)(?:\s+Historic)?$/iu)
    if (limited) {
      metadataLines.push(`Limited to: ${limited[1]}${/\s+Historic$/iu.test(cleaned) ? ' Historic' : ''}`)
      continue
    }
    const radius = cleaned.match(/^(?:Radius|范围|範圍)\s*[：:]\s*(Variable|变量|變數|Very Small|极小|極小|Small|小型|Medium-Small|中小|中小型|Medium|中型|Large|大型|Very Large|极大|極大|Massive|巨大)$/iu)
    if (radius) {
      const value = radius[1].toLowerCase() === 'variable' || radius[1] === '变量' || radius[1] === '變數'
        ? 'Variable'
        : radius[1]
            .replace(/^极小$/u, 'Very Small')
            .replace(/^極小$/u, 'Very Small')
            .replace(/^小型$/u, 'Small')
            .replace(/^中小$/u, 'Medium-Small')
            .replace(/^中小型$/u, 'Medium-Small')
            .replace(/^中型$/u, 'Medium')
            .replace(/^大型$/u, 'Large')
            .replace(/^极大$/u, 'Very Large')
            .replace(/^極大$/u, 'Very Large')
            .replace(/^巨大$/u, 'Massive')
      metadataLines.push(`Radius: ${value}`)
    }
  }
  const qualityLine = sections.flat().find((line) => /^(?:Quality|品质|品質|품질)\s*[：:]/iu.test(line))
  const quality = qualityLine?.match(/([+-]?\d+(?:\.\d+)?)\s*%/u)?.[1]
  if (quality) metadataLines.push(`Quality: ${quality}`)
  const socketsLine = sections.flat().find((line) => /^(?:Sockets|插槽|소켓)\s*[：:]/iu.test(line))
  const socketText = socketsLine?.split(/[：:]/u).slice(1).join(':').match(/[SJ]/gi)?.join(' ')
  if (socketText) metadataLines.push(`Sockets: ${socketText}`)
  const requirementLine = sections.flat().find((line) => /^(?:需求|Requirements?|요구)\s*[：:]/iu.test(line))
  const levelRequirement = requirementLine?.match(/(?:等级|等級|Level)\s*(\d+)/iu)?.[1]
  if (levelRequirement) metadataLines.push(`LevelReq: ${levelRequirement}`)

  const modifierLines: Array<{ text: string; tags: string[]; implicit: boolean }> = []
  const unresolved: string[] = []
  const footerMarker = /^(?:Corrupted|Twice Corrupted|Sanctified|Sanctified Item|已腐化|已污染|被腐化|已腐化|双重腐化|圣化|圣化物品|Split|分裂|分裂之物|引路石掉落|Waystone Drop|타락|이중 타락|분열|웨이스톤 드롭)$/iu
  let footerMode = false
  let pendingMarkerTags = new Set<string>()
  for (const section of sections.slice(Math.max(2, itemLevelSection + 1))) {
    if (footerMode) continue
    if (section.some((line) => footerMarker.test(line))) {
      footerMode = true
      continue
    }
    const isFlavorSection = section.some((line) => /^(?:[“"]|'.*')/u.test(line))
      || section.every((line) => /[，。！？；、——…]$/u.test(line))
    // The client also copies interaction hints (for example how to remove a
    // cosmetic effect). They are presentation text, not item modifiers.
    const isInteractionHint = section.some((line) => /^(?:使用|放置到|右键点击|按住|Use|Place|Right[- ]click|Hold)\b/iu.test(line))
    if (isFlavorSection || isInteractionHint) continue
    const markerLine = section.find((line) => /^\{.*\}$/u.test(line)) || ''
    const markerTags = new Set<string>()
    if (/(?:基底属性|基底屬性|Base Properties|기본 속성)/iu.test(markerLine)) markerTags.add('implicit')
    if (/(?:强化|強化|강화)\s*\}?$/iu.test(markerLine) || /(?:腐化强化|腐化強化|타락 강화)/iu.test(markerLine)) markerTags.add('enchant')
    if (/(?:破碎的|碎裂的|Fractured|분열된)/iu.test(markerLine)) markerTags.add('fractured')
    if (/(?:打造的|製作的|Crafted|제작된)/iu.test(markerLine)) markerTags.add('crafted')
    if (/(?:亵渎的|褻瀆的|Desecrated|모독된)/iu.test(markerLine)) markerTags.add('desecrated')
    for (const tag of pendingMarkerTags) markerTags.add(tag)
    const markerOnly = markerLine !== '' && section.every((line) => /^\{.*\}$/u.test(line))
    if (markerOnly) {
      pendingMarkerTags = markerTags
      continue
    }
    pendingMarkerTags = new Set<string>()
    const implicit = markerTags.has('implicit')
    for (const sourceLine of section) {
      if (/^\{.*\}$/u.test(sourceLine) || footerMarker.test(sourceLine)) continue
      const rune = /\((?:rune|符文)\)$/i.test(sourceLine)
      const cleaned = sourceLine.replace(/\s*\((?:rune|符文)\)\s*$/i, '').replace(/^\{[^}]+\}/, '').trim()
      const statGroup: LibraryModifierGroup = rune
        ? 'rune'
        : markerTags.has('enchant') ? 'enchant'
          : markerTags.has('implicit') ? 'implicit'
            : 'explicit'
      const translated = options.canonicalizeStat?.(cleaned, statGroup)?.canonicalText
        || translations.statToEnglish(cleaned)
        || (/^[\x20-\x7e]+$/.test(cleaned) ? cleaned : undefined)
      if (translated && !/^(?:Requirements?|Sockets?|Quality|Physical Damage|Elemental Damage|Critical Hit Chance|Attacks per Second|Weapon Range|Armour|Evasion|Energy Shield|Ward|Spirit|Charm Slots|Requires)\s*:/i.test(translated)) {
        const tags = [...markerTags]
        if (rune) tags.push('rune')
        modifierLines.push({
          text: translated,
          tags: [...new Set(tags)],
          // Unique base properties and granted skills are implicit item data in
          // PoB, even when the game clipboard puts them in separate sections.
          implicit: !rune && (implicit || /^Grants Skill:/i.test(translated)),
        })
      } else if (!translated && cleaned && !/^[-—]+$/u.test(cleaned)) {
        unresolved.push(sourceLine)
      }
    }
  }
  const uniqueModifiers = [...new Map(modifierLines.map((modifier) => [`${modifier.tags.join(',')}:${modifier.text}`, modifier])).values()]
  const uniqueUnresolved = [...new Set(unresolved)]
  if (options.strict && uniqueUnresolved.length) {
    throw new Error(`Unsupported ${language} item lines: ${uniqueUnresolved.join(' | ')}`)
  }
  if (!uniqueModifiers.length && uniqueUnresolved.length) {
    const detail = ` Unsupported ${language} item lines: ${uniqueUnresolved.join(' | ')}`
    throw new Error(`No supported modifiers could be resolved from the game clipboard.${detail}`)
  }
  // Unknown localized lines are deliberately excluded from PoB raw. They are
  // retained as diagnostics so a partial query can still use all recognized
  // modifiers without silently submitting an unsafe approximation.
  if (uniqueUnresolved.length) console.warn(`[PriceCheck] Unsupported ${language} item lines: ${uniqueUnresolved.join(' | ')}`)
  // PoB counts rune/enchant/base-implicit lines in the implicit header. This
  // keeps corrupted enchants and rune effects in their native parser section.
  const implicitCount = uniqueModifiers.filter((modifier) => modifier.tags.includes('rune') || modifier.tags.includes('enchant') || modifier.implicit).length
  const raw = [`Rarity: ${rarity}`]
  if ((rarity === 'RARE' || rarity === 'UNIQUE') && name && name !== baseType) raw.push(name)
  raw.push(baseType)
  if (itemLevel) raw.push(`Item Level: ${itemLevel}`)
  raw.push(...[...new Set(metadataLines)])
  raw.push(`Implicits: ${implicitCount}`)
  raw.push(...uniqueModifiers.map((modifier) => {
    const tags = modifier.tags.filter((tag) => tag !== 'implicit')
    const prefix = `${modifier.implicit ? '{implicit}' : ''}${tags.map((tag) => `{${tag}}`).join('')}`
    return `${prefix}${modifier.text}`
  }))
  const footerLines = sections.flat()
  if (footerLines.some((line) => /^(?:Twice Corrupted|双重腐化|이중 타락)$/iu.test(line))) raw.push('Twice Corrupted')
  else if (footerLines.some((line) => /^(?:Corrupted|已腐化|已污染|被腐化|已腐化|타락)$/iu.test(line))) raw.push('Corrupted')
  return { raw: raw.join('\n'), unresolved: uniqueUnresolved }
}

function parseGameClipboardItem(value: string, options: GameClipboardParseOptions = {}): XiletradeItemParseResult {
  const language = detectItemRawLanguage(value)
  const translations = getItemTranslationIndex(language)
  const locale = language === 'zh-rCN' ? 'zh-CN'
    : language === 'zh-rTW' ? 'zh-TW'
      : language === 'ko-KR' ? 'ko-KR' : 'en'
  return parseXiletradeItemText(value, {
    strict: options.strict,
    language: {
      locale,
      toEnglish: (text) => translations.toEnglish(text),
      statToEnglish: (text) => translations.statToEnglish(text),
    },
    resolveBaseType: (text) => getXiletradeDataCatalog().resolveBaseType(locale, text),
    resolveBaseTypeFromName: (text) => getXiletradeDataCatalog().resolveBaseType(locale, text, { allowContains: true }),
    canonicalizeStat: options.canonicalizeStat
      ? (text, group, itemClass, nextLine) => options.canonicalizeStat?.(text, group, itemClass, nextLine)
      : createStatCanonicalizer(language),
    parsingRules: getXiletradeDataCatalog().get(locale).rules,
    upstreamCommit: getXiletradeDataCatalog().get(locale).upstreamCommit,
  })
}

async function priceCheckSnapshot(request: TradePriceCheckPrepareRequest) {
  const target = request.target
  if (!target || typeof target !== 'object') throw new Error('Invalid price check target')
  const statResolver = await createMarketStatTextResolver(request.realm).catch(() => () => undefined)
  if (target.kind === 'library') {
    const entryId = validateShortString(target.entryId, 'library entry ID', 128)
    let entry = equipmentLibrary.get(entryId)
    if (!entry) throw new Error('Equipment library entry not found')
    if (!Array.isArray(entry.item.modifierSnapshots)) {
      const migrated = await pobItemBridge.normalize(entry.item.raw, {
        itemClass: entry.item.itemClass,
        itemClassOrigin: entry.item.itemClassOrigin,
        tradeCategory: entry.item.tradeCategory,
        rarity: entry.view.rarity,
        name: entry.view.name,
        baseType: entry.view.baseType,
        identified: entry.view.identified,
      })
      migrated.view.iconUrl = entry.view.iconUrl
      migrated.view.localized = entry.view.localized
      migrated.view.modifiers.forEach((modifier, index) => {
        if (entry?.view.modifiers[index]?.localized) modifier.localized = entry.view.modifiers[index].localized
      })
      entry = equipmentLibrary.updateItem(entryId, migrated, { touchUpdatedAt: false })
    }
    // Library entries are already canonical snapshots. Re-running translation
    // and Lua after the one-time legacy migration could reorder or drop
    // multi-line evidence, so price checks project directly from persistence.
    return canonicalToLegacySnapshot({ item: entry.item, view: entry.view }, entry.view, request.realm)
  }
  if (target.kind !== 'raw' || typeof target.raw !== 'string' || !target.raw.trim() || target.raw.length > 100_000) {
    throw new Error('Invalid PoB item raw')
  }
  const parsedRaw = looksLikeGameClipboardItem(target.raw)
    ? parseGameClipboardItem(target.raw)
    : translatePobRawForPriceCheck(target.raw)
  if (looksLikeGameClipboardItem(target.raw)) {
    const parsed = parsedRaw as XiletradeItemParseResult
    const context = getXiletradeDataCatalog().resolveItemContext(parsed.evidence.locale, {
        itemClass: parsed.view.itemClass,
        itemClassOrigin: parsed.view.itemClassOrigin,
        rarity: parsed.view.rarity,
        name: parsed.view.name,
        baseType: parsed.view.baseType,
    })
    const view = {
      ...parsed.view,
      itemClass: context.itemClass ?? parsed.view.itemClass,
      ...(context.itemClassOrigin ? { itemClassOrigin: context.itemClassOrigin } : {}),
      tradeCategory: context.tradeCategory,
    }
    return canonicalToLegacySnapshot({
      item: {
        format: 'pob2-item',
        raw: parsed.raw,
        parseEvidence: parsed.evidence,
        itemClass: view.itemClass,
        ...(view.itemClassOrigin ? { itemClassOrigin: view.itemClassOrigin } : {}),
        tradeCategory: view.tradeCategory,
        tradeDataVersion: `xiletrade:${getXiletradeDataCatalog().get('en-US').upstreamCommit}`,
      },
      view,
    }, view, request.realm)
  }
  const normalized = await pobItemBridge.normalize(parsedRaw.raw)
  if (parsedRaw.evidence) normalized.item.parseEvidence = parsedRaw.evidence
  applyXiletradeParseEvidence(normalized.view, parsedRaw.evidence)
  const evidenceLocale = parsedRaw.evidence?.locale
  const name = parsedRaw.localized?.name || itemTranslations.toChinese(normalized.view.name)
  const baseType = parsedRaw.localized?.baseType || itemTranslations.toChinese(normalized.view.baseType)
  const modifiers = normalized.view.modifiers.map((modifier) => {
    const fallback = modifier.tradeStatIds.map((id) => statResolver(id)).find(Boolean)
    const canonicalText = usableLocalizedText(modifier.text) || usableLocalizedText(fallback?.canonicalText)
    const localized = usableLocalizedText(canonicalText ? itemTranslations.statToChinese(canonicalText) : undefined)
      || usableLocalizedText(fallback?.displayText)
    const canonicalModifier = canonicalText ? { ...modifier, text: canonicalText } : modifier
    return { ...canonicalModifier, ...(localized ? { localized: { 'zh-CN': localized, ...modifier.localized } } : {}) }
  })
  return canonicalToLegacySnapshot(normalized, {
    ...normalized.view,
    modifiers,
    ...((name || baseType) ? { localized: { [evidenceLocale || 'zh-CN']: { name: name || normalized.view.name, baseType: baseType || normalized.view.baseType } } } : {}),
  }, request.realm)
}

let marketRuneNames: Map<string, string> | undefined
function marketRuneName(name: string): string | undefined {
  if (!marketRuneNames) {
    const file = path.join(app.getAppPath(), app.isPackaged ? 'dist' : 'public', 'data', 'rune-details.json')
    const data = JSON.parse(readFileSync(file, 'utf8')) as { lookup: Record<string, { name: string; localizedNames?: Record<string, string> }> }
    marketRuneNames = new Map()
    for (const rune of Object.values(data.lookup)) {
      for (const alias of [rune.name, ...Object.values(rune.localizedNames || {})]) {
        marketRuneNames.set(alias, rune.name)
      }
    }
  }
  return marketRuneNames.get(name)
}

async function convertMarketListing(payload: unknown, ref: MarketDomListingRef) {
  const resolveStatText = await createMarketStatTextResolver(ref.realm).catch(() => undefined)
  return convertOfficialMarketListing(payload, ref, {
    getPobData: (request) => pobLuaService.getMarketPobData(request),
    translateCnItem: (text) => itemTranslations.toEnglish(text),
    translateCnStat: (text) => itemTranslations.statToEnglish(text),
    resolveStatText,
    translateRune: marketRuneName,
  })
}

async function normalizeFetchedMarketListing(ref: MarketDomListingRef) {
  if (!marketViewManager) throw new Error('Market browser is unavailable')
  const payload = await marketViewManager.fetchListing(ref)
  const imported = await convertMarketListing(payload, ref)
  const normalized = await pobItemBridge.normalize(imported.item.raw)
  applyMarketListingPreview(normalized, imported)
  return { normalized, source: imported.source }
}

async function createMarketListingPreviewEntry(ref: MarketDomListingRef): Promise<EquipmentLibraryEntry> {
  const { normalized, source } = await normalizeFetchedMarketListing(ref)
  const now = new Date().toISOString()
  return {
    schemaVersion: 3,
    id: `market-preview:${ref.realm}:${ref.listingId}`,
    fingerprint: fingerprintLibraryItem(normalized.item),
    item: structuredClone(normalized.item),
    view: structuredClone(normalized.view),
    sources: [structuredClone(source)],
    collectionRoot: 'market',
    tags: [],
    archived: false,
    createdAt: now,
    updatedAt: now,
  }
}

async function savePriceCheckListing(ref: MarketDomListingRef) {
  const { normalized, source } = await normalizeFetchedMarketListing(ref)
  const entry = equipmentLibrary.upsert(normalized, source, { collectionRoot: 'market' })
  notifyLibraryChanged()
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('market:sidebar-request', 'items')
  return entry
}

if (hasSingleInstanceLock) void app.whenReady().then(async () => {
  clientLogger.info('app', 'ready', { version: app.getVersion(), language: uiLanguage, realm: defaultRealm })
  Menu.setApplicationMenu(null)
  ipcMain.on('pob2:get-system-locale', (event) => {
    const applicationLocale = app.getLocale()
    const systemLocale = app.getSystemLocale()
    // Prefer a Chinese/Korean application locale when available. Windows can
    // expose a different legacy system code-page locale (for example zh-MO)
    // even while the user's active UI/region is zh-CN.
    event.returnValue = /^(?:zh|ko)(?:[-_]|$)/i.test(applicationLocale) ? applicationLocale : systemLocale
  })
  ipcMain.handle('knowledge:read-page', async (event, path: unknown) => {
    requireMainWindowSender(event)
    const { readKnowledgePage } = await import('./knowledgePage.js')
    return readKnowledgePage(path)
  })
  ipcMain.handle('pob2:auth-storage-load', (event) => {
    requireMainWindowSender(event)
    const available = safeStorage.isEncryptionAvailable()
    const exists = existsSync(authStoragePath)
    console.info(`[Auth] storage load available=${available} exists=${exists} path=${authStoragePath}`)
    if (!available || !exists) return null
    try {
      return safeStorage.decryptString(readFileSync(authStoragePath))
    } catch (error) {
      console.warn(`[Auth] storage decrypt failed path=${authStoragePath}`, error)
      return null
    }
  })
  ipcMain.handle('pob2:auth-storage-save', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (typeof value !== 'string' || value.length < 2 || value.length > 32_000) throw new Error('Invalid auth session')
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure auth storage is unavailable')
    mkdirSync(path.dirname(authStoragePath), { recursive: true })
    const encrypted = safeStorage.encryptString(value)
    writeFileSync(authStoragePath, encrypted)
    try {
      const persisted = safeStorage.decryptString(readFileSync(authStoragePath))
      if (persisted !== value) throw new Error('Auth session verification failed')
    } catch (error) {
      console.error(`[Auth] storage verification failed path=${authStoragePath}`, error)
      throw error
    }
    console.info(`[Auth] session persisted path=${authStoragePath} bytes=${encrypted.byteLength}`)
  })
  ipcMain.handle('pob2:auth-storage-clear', (event) => {
    requireMainWindowSender(event)
    setAgentOwner()
    agentMcp.clear()
    console.info(`[Auth] storage clear path=${authStoragePath}`)
    try { if (existsSync(authStoragePath)) unlinkSync(authStoragePath) } catch { /* best effort */ }
  })
  try {
    const saved = JSON.parse(readFileSync(path.join(userDataPath, 'price-check', 'settings.json'), 'utf8')) as { enabled?: unknown; hotkey?: unknown }
    registerPriceCheckHotkey(saved.enabled === true, typeof saved.hotkey === 'string' ? saved.hotkey : DEFAULT_PRICE_CHECK_HOTKEY)
  } catch { /* Price checking is disabled until settings are synchronized. */ }
  registerControllerCoopIpc(requireMainWindowSender, () => controllerCoop)
  ipcMain.handle('macro:get-state', (event) => {
    requireMainWindowSender(event)
    if (!macroService) throw new Error('Macro service is unavailable')
    return macroService.getState()
  })
  ipcMain.handle('controller-coop:install-driver', async (event) => {
    requireMainWindowSender(event)
    await downloadAndOpenVirtualGamepadDriver()
  })
  ipcMain.handle('macro:set-global-enabled', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (typeof value !== 'boolean' || !macroService) throw new Error('Invalid macro global switch')
    return macroService.setGlobalEnabled(value)
  })
  ipcMain.handle('macro:set-game-only', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (typeof value !== 'boolean' || !macroService) throw new Error('Invalid macro game-only switch')
    return macroService.setGameOnly(value)
  })
  ipcMain.handle('macro:save', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!macroService || !value || typeof value !== 'object' || JSON.stringify(value).length > 500_000) throw new Error('Invalid macro')
    return macroService.saveMacro(value)
  })
  ipcMain.handle('macro:delete', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!macroService || typeof value !== 'string' || value.length > 128) throw new Error('Invalid macro ID')
    return macroService.deleteMacro(value)
  })
  ipcMain.handle('macro:capture-trigger', async (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!macroService || (value !== 'keyboard' && value !== 'mouse')) throw new Error('Invalid macro input mode')
    return macroService.captureTrigger(value as MacroInputMode)
  })
  ipcMain.handle('macro:cancel-capture', (event) => {
    requireMainWindowSender(event)
    macroService?.cancelCapture()
  })
  ipcMain.handle('macro:start-recording', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!macroService || !value || typeof value !== 'object') throw new Error('Invalid macro recording request')
    const input = value as { mode?: unknown; macroId?: unknown; triggerCode?: unknown }
    if (input.mode !== 'keyboard' && input.mode !== 'mouse' || typeof input.macroId !== 'string' || !input.macroId || input.macroId.length > 128) {
      throw new Error('Invalid macro recording request')
    }
    if (input.triggerCode != null && (typeof input.triggerCode !== 'string' || input.triggerCode.length > 96)) throw new Error('Invalid macro trigger code')
    return macroService.startRecording(input.mode, input.macroId, input.triggerCode == null ? undefined : input.triggerCode)
  })
  ipcMain.handle('macro:stop-recording', (event) => {
    requireMainWindowSender(event)
    if (!macroService) throw new Error('Macro service is unavailable')
    return macroService.stopRecording()
  })
  ipcMain.handle('macro:start', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!macroService || typeof value !== 'string' || value.length > 128) throw new Error('Invalid macro ID')
    return macroService.startMacro(value)
  })
  ipcMain.handle('macro:stop', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!macroService || typeof value !== 'string' || value.length > 128) throw new Error('Invalid macro ID')
    return macroService.stopMacro(value)
  })
  ipcMain.handle('macro:stop-all', (event) => {
    requireMainWindowSender(event)
    macroService?.stopAll()
  })
  ipcMain.handle('auto-potion:get-state', (event) => {
    requireMainWindowSender(event)
    if (!autoPotionService) throw new Error('自动喝药仅支持 Windows')
    return autoPotionService.getState()
  })
  ipcMain.handle('auto-potion:set-enabled', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (typeof value !== 'boolean' || !autoPotionService) throw new Error('Invalid auto potion switch')
    return autoPotionService.setEnabled(value)
  })
  ipcMain.handle('auto-potion:update-resource', (event, resource: unknown, value: unknown) => {
    requireMainWindowSender(event)
    if ((resource !== 'life' && resource !== 'mana') || !value || typeof value !== 'object' || JSON.stringify(value).length > 4_096 || !autoPotionService) {
      throw new Error('Invalid auto potion resource configuration')
    }
    return autoPotionService.updateResource(resource as AutoPotionResource, value)
  })
  powerMonitor.on('resume', () => marketMonitoring?.refreshTargets())

  const iconPath = getAppIconPath()
  if (process.platform === 'darwin' && existsSync(iconPath)) {
    app.dock?.setIcon(iconPath)
  }

  if (!rendererUrl) {
    registerAppProtocol()
  }
  registerBaiduTongjiRequestHeaders()

  ipcMain.handle('pob2:import-wegame', async (_event, url: unknown) => {
    const shareCode = parseWeGameShareCode(url)
    return requestPoe2dbBuild(shareCode)
  })
  ipcMain.handle('pob2:import-poe-ninja', async (event, url: unknown) => {
    requireMainWindowSender(event)
    return importPoeNinjaBuild(url)
  })
  ipcMain.handle('pob2:open-build-file', async (event) => {
    const window = requireMainWindowSender(event)
    const result = await dialog.showOpenDialog(window, {
      title: desktopText(uiLanguage, 'Open SuperPoE Build', '打开 SuperPoE 构筑', '開啟 SuperPoE 構築', 'SuperPoE 빌드 열기'),
      filters: [{ name: 'SuperPoE Build', extensions: ['spoe'] }],
      properties: ['openFile'],
    })
    if (result.canceled || !result.filePaths[0]) return { canceled: true }
    return readNativeBuildFile(result.filePaths[0])
  })
  ipcMain.handle('game-radar:open-diagnostics', event => {
    requireGameRadarSender(event)
    if (!gameOverlayProbe) throw new Error('Game radar is unavailable')
    gameOverlayProbe.openDiagnostics()
  })
  ipcMain.handle('game-radar:get-diagnostics', event => {
    if (event.senderFrame !== event.sender.mainFrame || !gameOverlayProbe?.isDiagnosticsSender(event.sender)) {
      throw new Error('Unauthorized radar diagnostics request')
    }
    return gameOverlayProbe.getDiagnostics()
  })
  ipcMain.handle('game-radar:copy-diagnostics', event => {
    if (event.senderFrame !== event.sender.mainFrame || !gameOverlayProbe?.isDiagnosticsSender(event.sender)) {
      throw new Error('Unauthorized radar diagnostics request')
    }
    clipboard.writeText(JSON.stringify(gameOverlayProbe.getDiagnostics(), null, 2))
  })
  ipcMain.handle('game-radar:get-status', event => {
    requireGameRadarSender(event)
    return gameOverlayProbe?.getStatus() ?? null
  })
  ipcMain.handle('game-overlays:set-controller-coop-enabled', (event, enabled: unknown) => {
    requireMainWindowSender(event)
    if (typeof enabled !== 'boolean') throw new Error('Invalid controller coop overlay state')
    if (!gameOverlayProbe) throw new Error('Game overlays are unavailable')
    gameOverlayProbe.setControllerCoopOverlayEnabled(enabled)
  })
  ipcMain.handle('game-overlays:set-enabled', (event, enabled: unknown) => {
    requireMainWindowSender(event)
    if (typeof enabled !== 'boolean') throw new Error('Invalid game overlays state')
    if (!gameOverlayProbe) throw new Error('Game overlays are unavailable')
    if (gameOverlayProbe.getStatus().overlaysEnabled === enabled) return
    gameOverlayProbe.setOverlaysEnabled(enabled)
    timerWindowManager?.setOverlayPaused(!enabled)
    referenceOverlayWindowManager?.setOverlayPaused(!enabled)
  })
  ipcMain.handle('equipment-calculator:open', async (event) => {
    requireMainWindowSender(event)
    enableEquipmentCalculator()
  })
  ipcMain.handle('game-radar:set-enabled', (event, enabled: unknown) => {
    requireGameRadarSender(event)
    if (typeof enabled !== 'boolean') throw new Error('Invalid game radar state')
    if (!gameOverlayProbe) throw new Error('Game radar is unavailable')
    gameOverlayProbe.setEnabled(enabled)
  })
  ipcMain.handle('game-radar:set-route', (event, mode: unknown, target: unknown) => {
    requireGameRadarSender(event)
    if (!gameRadarRouteModes.some(option => option === mode) || typeof target !== 'string') {
      throw new Error('Invalid game radar route setting')
    }
    if (!gameOverlayProbe) throw new Error('Game radar is unavailable')
    gameOverlayProbe.setRoute(mode as GameRadarRouteMode, target)
  })
  ipcMain.handle('game-radar:set-multi-route', (event, enabled: unknown) => {
    requireGameRadarSender(event)
    if (typeof enabled !== 'boolean') throw new Error('Invalid game radar multi-route state')
    if (!gameOverlayProbe) throw new Error('Game radar is unavailable')
    gameOverlayProbe.setMultiRoute(enabled)
  })
  ipcMain.handle('game-radar:set-show-outline', (event, enabled: unknown) => {
    requireGameRadarSender(event)
    if (typeof enabled !== 'boolean') throw new Error('Invalid game radar outline state')
    if (!gameOverlayProbe) throw new Error('Game radar is unavailable')
    gameOverlayProbe.setShowOutline(enabled)
  })
  ipcMain.handle('game-radar:set-icon-layer', (event, layer: unknown, enabled: unknown) => {
    requireGameRadarSender(event)
    const match = gameRadarIconLayers.find(option => option === layer)
    if (!match || typeof enabled !== 'boolean') {
      throw new Error('Invalid game radar icon layer')
    }
    if (!gameOverlayProbe) throw new Error('Game radar is unavailable')
    gameOverlayProbe.setIconLayer(match, enabled)
  })
  ipcMain.handle('game-radar:set-marker-scale', (event, scale: unknown) => {
    requireGameRadarSender(event)
    if (!isGameRadarMarkerScale(scale)) throw new Error('Invalid game radar marker scale')
    if (!gameOverlayProbe) throw new Error('Game radar is unavailable')
    gameOverlayProbe.setMarkerScale(scale)
  })
  ipcMain.handle('game-radar:set-outline-opacity', (event, opacity: unknown) => {
    requireGameRadarSender(event)
    if (!isGameRadarOutlineOpacity(opacity)) throw new Error('Invalid game radar outline opacity')
    if (!gameOverlayProbe) throw new Error('Game radar is unavailable')
    gameOverlayProbe.setOutlineOpacity(opacity)
  })
  ipcMain.handle('game-radar:open-settings', event => {
    requireMainWindowSender(event)
    gameOverlayProbe?.openSettings()
  })
  ipcMain.handle('game-overlays:get-toolbar-actions', event => {
    requireMainWindowSender(event)
    return gameOverlayProbe?.getToolbarClickActions() ?? null
  })
  ipcMain.handle('game-overlays:set-toolbar-action', (event, id: unknown, action: unknown) => {
    requireMainWindowSender(event)
    if (!gameOverlayProbe) throw new Error('Game overlays are unavailable')
    return gameOverlayProbe.setToolbarClickAction(id, action)
  })
  ipcMain.handle('game-overlays:get-toolbar-visibility', event => {
    requireMainWindowSender(event)
    return gameOverlayProbe?.getToolbarVisibility() ?? null
  })
  ipcMain.handle('game-overlays:set-toolbar-visibility', (event, id: unknown, visible: unknown) => {
    requireMainWindowSender(event)
    if (!gameOverlayProbe) throw new Error('Game overlays are unavailable')
    return gameOverlayProbe.setToolbarVisibility(id, visible)
  })
  ipcMain.handle('game-overlays:activate-feature', (event, id: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !gameOverlayProbe) throw new Error('Unauthorized game overlay toolbar request')
    if (gameOverlayProbe.isToolbarSender(event.sender)) gameOverlayProbe.activateToolbarFeature(id)
    else if (gameOverlayProbe.isRadialMenuSender(event.sender)) gameOverlayProbe.activateRadialFeature(id)
    else throw new Error('Unauthorized game overlay toolbar request')
  })
  ipcMain.handle('game-overlays:close-radial-menu', event => {
    if (event.senderFrame !== event.sender.mainFrame || !gameOverlayProbe?.isRadialMenuSender(event.sender)) {
      throw new Error('Unauthorized game overlay radial menu request')
    }
    gameOverlayProbe.closeRadialMenu()
  })
  ipcMain.handle('game-overlays:open-page', event => {
    if (event.senderFrame !== event.sender.mainFrame || !gameOverlayProbe?.isToolbarSender(event.sender)) {
      throw new Error('Unauthorized game overlay toolbar request')
    }
    const window = showMainWindow()
    window.webContents.send('game-overlays:open-requested')
  })
  ipcMain.on('game-overlays:move-toolbar', (event, dx: unknown, dy: unknown) => {
    if (event.senderFrame !== event.sender.mainFrame || !gameOverlayProbe?.isToolbarSender(event.sender)) return
    gameOverlayProbe.moveToolbar(dx, dy)
  })
  ipcMain.handle('game-overlays:finish-toolbar-move', event => {
    if (event.senderFrame !== event.sender.mainFrame || !gameOverlayProbe?.isToolbarSender(event.sender)) {
      throw new Error('Unauthorized game overlay toolbar request')
    }
    gameOverlayProbe.finishToolbarMove()
  })
  ipcMain.handle('campaign-statistics:get', (event, page: unknown) => {
    requireMainWindowSender(event)
    if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 0) throw new Error('Invalid statistics page')
    if (!timerWindowManager) throw new Error('Timer is unavailable')
    return timerWindowManager.getCampaignStatistics(page)
  })
  ipcMain.handle('campaign-log-tracking:get', (event) => {
    requireMainWindowSender(event)
    return getCampaignLogTrackingState()
  })
  ipcMain.handle('campaign-log-tracking:set-enabled', (event, enabled: unknown) => {
    requireMainWindowSender(event)
    if (typeof enabled !== 'boolean') throw new Error('Invalid log tracking state')
    setCampaignLogTrackingEnabled(enabled)
    if (enabled) {
      timerWindowManager?.setVisible(true, 'campaign')
    } else {
      timerWindowManager?.setVisible(false)
      timerWindowManager?.leaveCampaignMode()
    }
    return getCampaignLogTrackingState()
  })
  ipcMain.handle('pob2:open-timer', (event) => {
    requireMainWindowSender(event)
    timerWindowManager?.show()
  })
  ipcMain.handle('pob2:open-timer-settings', event => {
    requireMainWindowSender(event)
    if (!timerWindowManager) throw new Error('Timer is unavailable')
    timerWindowManager.showSettings()
  })
  ipcMain.handle('pob2:get-timer-visibility', (event) => {
    requireMainWindowSender(event)
    return timerWindowManager?.isVisible() ?? false
  })
  ipcMain.handle('pob2:set-timer-visibility', (event, visible: unknown, mode: unknown) => {
    requireMainWindowSender(event)
    if (typeof visible !== 'boolean') throw new Error('Invalid timer visibility')
    if (mode !== undefined && mode !== 'map' && mode !== 'campaign' && mode !== 'system') throw new Error('Invalid timer mode')
    if (!timerWindowManager) throw new Error('Timer is unavailable')
    timerWindowManager.setVisible(visible, mode)
    return timerWindowManager.isVisible()
  })
  ipcMain.handle('timer:open-campaign-statistics', (event) => {
    if (!timerWindowManager) throw new Error('Timer is unavailable')
    timerWindowManager.enterCampaign(event.sender.id)
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error('Main window is unavailable')
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    mainWindow.moveTop()
    mainWindow.webContents.send('campaign-statistics:open-requested')
  })
  ipcMain.handle('timer:get-state', (event) => {
    if (!timerWindowManager) throw new Error('Timer is unavailable')
    return timerWindowManager.getState(event.sender.id)
  })
  ipcMain.handle('timer:set-mode', (event, value: unknown) => {
    if (value !== 'map' && value !== 'campaign' && value !== 'system') throw new Error('Invalid timer mode')
    timerWindowManager?.setMode(event.sender.id, value)
  })
  ipcMain.handle('timer:set-opacity', (event, value: unknown) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid timer opacity')
    timerWindowManager?.setOpacity(event.sender.id, value)
  })
  ipcMain.handle('timer:start', (event) => {
    timerWindowManager?.start(event.sender.id)
  })
  ipcMain.handle('timer:pause', (event) => {
    timerWindowManager?.pause(event.sender.id)
  })
  ipcMain.handle('timer:finish', (event) => {
    timerWindowManager?.finish(event.sender.id)
  })
  ipcMain.handle('timer:reset', (event) => {
    timerWindowManager?.reset(event.sender.id)
  })
  ipcMain.handle('timer:resize', (event, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid timer size')
    const size = value as { width?: unknown; height?: unknown }
    const width = typeof size.width === 'number' && Number.isFinite(size.width) ? size.width : 0
    const height = typeof size.height === 'number' && Number.isFinite(size.height) ? size.height : 0
    if (width <= 0 || height <= 0 || width > 2_000 || height > 2_000) throw new Error('Invalid timer size')
    timerWindowManager?.resize(event.sender.id, { width, height })
  })
  ipcMain.handle('timer:close', (event) => {
    timerWindowManager?.close(event.sender.id)
  })
  ipcMain.handle('timer:move-by', (event, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid timer movement')
    const { x, y } = value as { x?: unknown; y?: unknown }
    if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) throw new Error('Invalid timer movement')
    timerWindowManager?.moveBy(event.sender.id, { x: Math.round(x), y: Math.round(y) })
  })
  ipcMain.handle('timer:minimize', (event) => {
    timerWindowManager?.minimize(event.sender.id)
  })
  ipcMain.handle('timer:open-settings', (event) => {
    timerWindowManager?.openSettings(event.sender.id)
  })
  ipcMain.handle('timer:open-campaign', (event) => {
    timerWindowManager?.openCampaign(event.sender.id)
  })
  ipcMain.handle('timer:close-settings', (event) => {
    if (!timerWindowManager?.ownsSettings(event.sender.id) && !timerWindowManager?.ownsCampaign(event.sender.id)) throw new Error('Unauthorized timer settings request')
    timerWindowManager.close(event.sender.id)
  })
  ipcMain.handle('timer:set-skin', (event, value: unknown) => {
    if (value !== 'obsidian' && value !== 'ember' && value !== 'frost' && value !== 'strip') throw new Error('Invalid timer skin')
    timerWindowManager?.setSkin(event.sender.id, value)
  })
  ipcMain.handle('pob2:save-build-file-copy', async (event, value: unknown) => {
    const window = requireMainWindowSender(event)
    const payload = validateNativeBuildFilePayload(value)
    const result = await dialog.showSaveDialog(window, {
      title: desktopText(uiLanguage, 'Save a Copy of the SuperPoE Build', '保存 SuperPoE 构筑副本', '儲存 SuperPoE 構築副本', 'SuperPoE 빌드 사본 저장'),
      defaultPath: path.join(app.getPath('documents'), payload.fileName),
      filters: [{ name: 'SuperPoE Build', extensions: ['spoe'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    const filePath = result.filePath.toLowerCase().endsWith(SUPERPOE_BUILD_EXTENSION)
      ? result.filePath
      : `${result.filePath}${SUPERPOE_BUILD_EXTENSION}`
    writeFileSync(filePath, payload.content, 'utf8')
    return { canceled: false, filePath }
  })
  ipcMain.handle('pob2:save-analysis-image', async (event, value: unknown) => {
    const window = requireMainWindowSender(event)
    const payload = validateAnalysisImagePayload(value)
    const result = await dialog.showSaveDialog(window, {
      title: desktopText(uiLanguage, 'Save Build Gains Image', '保存构筑收益图片', '儲存構築收益圖片', '구성 수익 이미지 저장'),
      defaultPath: path.join(app.getPath('pictures'), payload.fileName),
      filters: [{ name: 'PNG Image', extensions: ['png'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    const filePath = result.filePath.toLowerCase().endsWith('.png') ? result.filePath : `${result.filePath}.png`
    const base64 = payload.dataUrl.slice('data:image/png;base64,'.length)
    writeFileSync(filePath, Buffer.from(base64, 'base64'))
    return { canceled: false, filePath }
  })
  ipcMain.handle('pob2:capture-analysis-image', async (event, value: unknown) => {
    const window = requireMainWindowSender(event)
    const payload = validateAnalysisImageCapturePayload(value)
    const debuggerApi = window.webContents.debugger
    const alreadyAttached = debuggerApi.isAttached()
    if (!alreadyAttached) debuggerApi.attach('1.3')
    try {
      await debuggerApi.sendCommand('Page.enable')
      const result = await debuggerApi.sendCommand('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: true,
        clip: {
          x: payload.x,
          y: payload.y,
          width: payload.width,
          height: payload.height,
          scale: payload.scale,
        },
      }) as { data?: unknown }
      if (typeof result.data !== 'string' || !result.data) throw new Error('Chromium returned an empty analysis image')
      return { dataUrl: `data:image/png;base64,${result.data}` }
    } finally {
      // Do not detach a debugger that was attached by DevTools or another
      // integration before this request.
      if (!alreadyAttached && debuggerApi.isAttached()) debuggerApi.detach()
    }
  })
  ipcMain.handle('pob2:copy-analysis-image', (event, value: unknown) => {
    requireMainWindowSender(event)
    const image = nativeImage.createFromDataURL(validateAnalysisImageDataUrl(value))
    if (image.isEmpty()) throw new Error('Invalid analysis image')
    clipboard.writeImage(image)
    return { copied: true }
  })
  ipcMain.handle('pob2:open-backup-file', async (event) => {
    const window = requireMainWindowSender(event)
    const result = await dialog.showOpenDialog(window, {
      title: desktopText(uiLanguage, 'Open SuperPoE Backup', '打开 SuperPoE 备份', '開啟 SuperPoE 備份', 'SuperPoE 백업 열기'),
      filters: [{ name: 'SuperPoE Backup', extensions: [SUPERPOE_BACKUP_EXTENSION] }],
      properties: ['openFile'],
    })
    if (result.canceled || !result.filePaths[0]) return { canceled: true }
    const filePath = path.resolve(result.filePaths[0])
    if (path.extname(filePath).toLowerCase() !== `.${SUPERPOE_BACKUP_EXTENSION}`) throw new Error('Only SuperPoE backup files can be opened')
    const content = readFileSync(filePath, 'utf8')
    if (!content || Buffer.byteLength(content, 'utf8') > MAX_SUPERPOE_BACKUP_FILE_SIZE) throw new Error('Invalid SuperPoE backup file size')
    return { canceled: false, filePath, content }
  })
  ipcMain.handle('pob2:save-backup-file', async (event, value: unknown) => {
    const window = requireMainWindowSender(event)
    const payload = validateBackupFilePayload(value)
    const result = await dialog.showSaveDialog(window, {
      title: desktopText(uiLanguage, 'Save SuperPoE Backup', '保存 SuperPoE 备份', '儲存 SuperPoE 備份', 'SuperPoE 백업 저장'),
      defaultPath: path.join(app.getPath('documents'), payload.fileName),
      filters: [{ name: 'SuperPoE Backup', extensions: [SUPERPOE_BACKUP_EXTENSION] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    const filePath = result.filePath.toLowerCase().endsWith(`.${SUPERPOE_BACKUP_EXTENSION}`)
      ? result.filePath
      : `${result.filePath}.${SUPERPOE_BACKUP_EXTENSION}`
    writeFileSync(filePath, payload.content, 'utf8')
    return { canceled: false, filePath }
  })
  ipcMain.handle('pob2:export-diagnostic-log', async (event) => {
    const window = requireMainWindowSender(event)
    const stamp = new Date().toISOString().replace(/[.:]/g, '-').replace(/Z$/, '')
    const result = await dialog.showSaveDialog(window, {
      title: desktopText(uiLanguage, 'Export SuperPoE Diagnostic Log', '导出 SuperPoE 诊断日志', '匯出 SuperPoE 診斷記錄', 'SuperPoE 진단 로그 내보내기'),
      defaultPath: path.join(app.getPath('documents'), `SuperPoE-diagnostics-${stamp}.json`),
      filters: [{ name: 'JSON Diagnostic Log', extensions: ['json'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    const filePath = result.filePath.toLowerCase().endsWith('.json') ? result.filePath : `${result.filePath}.json`
    clientLogger.exportDiagnosticLog(filePath, {
      appVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      rendererMode: rendererUrl ? 'development' : 'packaged',
      language: uiLanguage,
      realm: defaultRealm,
    })
    clientLogger.info('diagnostics', 'exported', { eventCount: 'included-in-export' })
    return { canceled: false, filePath }
  })
  ipcMain.handle('pob2:open-diagnostic-log-directory', async (event) => {
    requireMainWindowSender(event)
    const error = await shell.openPath(clientLogger.directory)
    if (error) throw new Error(error)
  })
  ipcMain.handle('pob2:collect-backup-data', (event): SuperPoeBackupMainData => {
    requireMainWindowSender(event)
    return {
      equipmentLibrary: equipmentLibrary.exportData(),
      marketMonitoring: marketMonitoring?.exportData() || null,
    }
  })
  ipcMain.handle('pob2:restore-backup-data', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object' || JSON.stringify(value).length > 80_000_000) throw new Error('Invalid backup main data')
    const input = value as Partial<SuperPoeBackupMainData>
    const previousEquipment = equipmentLibrary.exportData()
    const previousMonitoring = marketMonitoring?.exportData() || null
    try {
      if (input.equipmentLibrary != null) equipmentLibrary.restoreData(input.equipmentLibrary)
      if (input.marketMonitoring != null) {
        if (!marketMonitoring) throw new Error('Market monitoring is unavailable')
        marketMonitoring.restoreData(input.marketMonitoring, input.equipmentLibrary != null
          ? () => equipmentLibrary.sidebarSnapshot().searches
          : undefined)
      }
      notifyLibraryChanged()
    } catch (error) {
      try { equipmentLibrary.restoreData(previousEquipment) } catch { /* keep the original restore error */ }
      if (previousMonitoring != null && marketMonitoring) {
        try { marketMonitoring.restoreData(previousMonitoring) } catch { /* keep the original restore error */ }
      }
      throw error
    }
  })
  ipcMain.handle('pob2:register-build-file-association', async (event) => {
    requireMainWindowSender(event)
    if (process.platform !== 'win32') return { registered: false, isDefault: false, settingsOpened: false, reason: 'unsupported-platform' }
    return registerWindowsBuildFileAssociation()
  })
  ipcMain.handle('pob2:set-ui-scale', (event, value: unknown) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0.8 || value > 1.5) {
      throw new Error('Invalid UI scale factor')
    }
    event.sender.setZoomFactor(value)
    return event.sender.getZoomFactor()
  })
  ipcMain.handle('pob2:get-window-borderless', event => {
    requireMainWindowSender(event)
    return mainWindowFrame?.isBorderless ?? false
  })
  ipcMain.handle('pob2:set-window-borderless', (event, value: unknown) => {
    const window = requireMainWindowSender(event)
    if (typeof value !== 'boolean') throw new Error('Invalid window borderless state')
    return setMainWindowBorderless(window, value)
  })
  ipcMain.handle('equipment-try-on:open', (event, value: unknown) => {
    const parent = requireMainWindowSender(event)
    if (!equipmentTryOnWindowManager) throw new Error('Equipment try-on window is unavailable')
    equipmentTryOnWindowManager.open(parent, validateEquipmentTryOnOpenRequest(value))
  })
  ipcMain.handle('equipment-try-on:close', (event) => {
    if (!equipmentTryOnWindowManager) throw new Error('Equipment try-on window is unavailable')
    equipmentTryOnWindowManager.close(event.sender.id)
  })
  ipcMain.handle('equipment-try-on:get-payload', (event) => {
    if (!equipmentTryOnWindowManager) throw new Error('Equipment try-on window is unavailable')
    return equipmentTryOnWindowManager.getPayload(event.sender.id)
  })
  ipcMain.handle('equipment-calculator:close', (event) => {
    if (!equipmentCalculatorWindowManager) throw new Error('Equipment calculator is unavailable')
    equipmentCalculatorWindowManager.close(event.sender)
  })
  ipcMain.handle('equipment-calculator:get-payload', (event) => {
    if (!equipmentCalculatorWindowManager) throw new Error('Equipment calculator is unavailable')
    return equipmentCalculatorWindowManager.getPayload(event.sender)
  })
  ipcMain.handle('equipment-calculator:get-listening', (event) => {
    if (!equipmentCalculatorWindowManager) throw new Error('Equipment calculator is unavailable')
    if (!equipmentCalculatorWindowManager.owns(event.sender)) throw new Error('Unauthorized equipment calculator request')
    return equipmentCalculatorListening
  })
  ipcMain.handle('equipment-calculator:set-listening', (event, enabled: unknown) => {
    if (!equipmentCalculatorWindowManager) throw new Error('Equipment calculator is unavailable')
    if (!equipmentCalculatorWindowManager.owns(event.sender)) throw new Error('Unauthorized equipment calculator request')
    if (typeof enabled !== 'boolean') throw new Error('Invalid equipment calculator listening state')
    return setEquipmentCalculatorListening(enabled)
  })
  ipcMain.handle('equipment-calculator:get-opacity', (event) => {
    if (!equipmentCalculatorWindowManager) throw new Error('Equipment calculator is unavailable')
    return equipmentCalculatorWindowManager.getOpacity(event.sender)
  })
  ipcMain.handle('equipment-calculator:set-opacity', (event, value: unknown) => {
    if (!equipmentCalculatorWindowManager) throw new Error('Equipment calculator is unavailable')
    equipmentCalculatorWindowManager.setOpacity(event.sender, value)
  })
  ipcMain.handle('pob2:restart-as-admin', async (event) => {
    const fromMain = mainWindow?.webContents.id === event.sender.id
    const fromPriceCheck = priceCheckWindowManager?.owns(event.sender.id) === true
    if (!fromMain && !fromPriceCheck) throw new Error('Unauthorized administrator restart request')
    if (process.platform !== 'win32') return { status: 'unsupported' as const }
    if (processIsElevated(process.pid) === true) return { status: 'already-elevated' as const }

    const argumentsList = process.argv.slice(1)
    const argumentExpression = argumentsList.map(quotePowerShellArgument).join(', ')
    // UAC launches the child with a refreshed environment. Explicitly carry
    // the Vite renderer URL across so a development instance does not fall
    // back to the packaged app:// renderer after elevation.
    const rendererEnvironment = (['ELECTRON_RENDERER_URL', 'SUPERPOE_USER_DATA'] as const)
      .filter((name) => Boolean(process.env[name]))
      .map((name) => `$env:${name} = ${quotePowerShellArgument(process.env[name]!)}`)
      .join('; ')
    const command = [
      rendererEnvironment,
      `$arguments = @(${argumentExpression})`,
      `Start-Process -FilePath ${quotePowerShellArgument(process.execPath)} -ArgumentList $arguments -WorkingDirectory ${quotePowerShellArgument(process.cwd())} -Verb RunAs`,
    ].filter(Boolean).join('; ')
    // Release the lock before creating the elevated process. If the old
    // instance keeps it until after Start-Process returns, the new instance
    // can start during that window, fail the single-instance check, and exit
    // before the old process releases the lock.
    app.releaseSingleInstanceLock()
    try {
      await execFileAsync('powershell.exe', ['-NoProfile', '-Command', command], { windowsHide: true })
      setTimeout(() => app.quit(), 250)
      return { status: 'started' as const }
    } catch {
      // UAC cancellation leaves the current process alive. Restore the lock
      // so a cancelled elevation does not leave a second instance possible.
      if (!app.requestSingleInstanceLock()) {
        setTimeout(() => app.quit(), 250)
        return { status: 'started' as const }
      }
      return { status: 'cancelled' as const }
    }
  })
  ipcMain.handle('pob2:detect-game-directory', async (event, value: unknown) => {
    requireMainWindowSender(event)
    if (value !== 'cn' && value !== 'global') throw new Error('Invalid game directory realm')
    const result = await detectGameDirectory(value, gameWindowService?.getRunningGameExecutablePath(value))
    clientLogger.info('settings', 'game-directory-detected', {
      realm: value,
      status: result.status,
      source: result.source || 'none',
    })
    return result
  })
  ipcMain.handle('pob2:launch-game', async (event, value: unknown): Promise<GameLaunchResult> => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object') throw new Error('Invalid game launch request')
    const input = value as { realm?: unknown; directory?: unknown; language?: unknown }
    const realm = input.realm
    if (realm !== 'global') throw new Error('Quick launch is available only for the global client')
    if (!isUiLanguage(input.language)) throw new Error('Invalid game launch language')
    const directory = typeof input.directory === 'string' && input.directory.trim()
      ? input.directory.trim().slice(0, 4_096)
      : undefined
    const runningPath = gameWindowService?.getRunningGameExecutablePath(realm)
    if (runningPath) {
      gameWindowService?.focusGame()
      return { realm, status: 'running', executablePath: runningPath }
    }
    const result = await launchGameClient({
      directory,
      language: input.language,
      runningExecutablePath: runningPath,
    })
    clientLogger.info('game', 'quick-launch', {
      realm,
      status: result.status,
      language: result.languageArgument || 'default',
    })
    return result
  })
  ipcMain.handle('live-filter:detect-directory', async (event, value: unknown) => {
    requireMainWindowSender(event)
    if (value !== 'cn' && value !== 'global') throw new Error('Invalid filter directory realm')
    const defaultDirectory = path.dirname(getGameBuildPlannerDirectory())
    const defaultExists = existsSync(defaultDirectory)
    const filterFiles = defaultExists
      ? readdirSync(defaultDirectory)
          .filter((name) => name.toLowerCase().endsWith('.filter'))
          .sort((a, b) => a.localeCompare(b))
      : []
    const game = defaultExists
      ? undefined
      : await detectGameDirectory(value, gameWindowService?.getRunningGameExecutablePath(value))
    const result = {
      realm: value,
      checkedAt: new Date().toISOString(),
      defaultDirectory,
      defaultExists,
      filterFiles,
      game,
    }
    clientLogger.info('live-filter', 'filter-directory-detected', {
      realm: value,
      defaultExists,
      filterFiles: filterFiles.length,
      gameStatus: game?.status ?? 'skipped',
      gameSource: game?.source ?? 'none',
    })
    return result
  })
  ipcMain.handle('pob2:choose-game-directory', async (event, value: unknown) => {
    const window = requireMainWindowSender(event)
    const input = value && typeof value === 'object' ? value as { realm?: unknown; currentDirectory?: unknown } : { realm: value }
    const realm = input.realm
    if (realm !== 'cn' && realm !== 'global') throw new Error('Invalid game directory realm')
    const currentDirectory = typeof input.currentDirectory === 'string' && existsSync(input.currentDirectory)
      ? input.currentDirectory
      : undefined
    const result = await dialog.showOpenDialog(window, {
      title: desktopText(uiLanguage, 'Select the game directory', '选择游戏目录', '選擇遊戲目錄', '게임 폴더 선택'),
      ...(currentDirectory ? { defaultPath: currentDirectory } : {}),
      properties: ['openDirectory'],
    })
    if (result.canceled || !result.filePaths[0]) return { realm, status: 'not-found', canceled: true, checkedAt: new Date().toISOString() }
    const inspected = inspectGameDirectory(realm, result.filePaths[0])
    clientLogger.info('settings', 'game-directory-selected', {
      realm,
      status: inspected.status,
      source: inspected.source || 'none',
    })
    return inspected
  })
  ipcMain.handle('pob2:set-app-context', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object') throw new Error('Invalid application context')
    const context = value as { defaultRealm?: unknown; language?: unknown; priceCheckEnabled?: unknown; priceCheckHotkey?: unknown; gameDirectory?: unknown }
    const realm = context.defaultRealm
    if (realm !== 'cn' && realm !== 'global') throw new Error('Invalid default realm')
    if (!isUiLanguage(context.language)) throw new Error('Invalid UI language')
    const realmChanged = defaultRealm !== realm
    defaultRealm = realm
    uiLanguage = context.language
    const gameDirectory = typeof context.gameDirectory === 'string' && context.gameDirectory.trim()
      ? context.gameDirectory.trim().slice(0, 4_096)
      : undefined
    gameLogTimerController?.setContext(
      realm,
      gameDirectory,
      gameWindowService?.getRunningGameExecutablePath(realm),
    )
    broadcastCampaignLogTrackingState()
    if (realmChanged) marketViewManager?.setRealm(realm)
    marketViewManager?.setLanguage(uiLanguage)
    opportunityOverlay?.setLanguage(uiLanguage)
    priceCheckCoordinator?.updateApplicationContext()
    const hotkey = typeof context.priceCheckHotkey === 'string' ? context.priceCheckHotkey : DEFAULT_PRICE_CHECK_HOTKEY
    const registration = registerPriceCheckHotkey(context.priceCheckEnabled === true, hotkey)
    mkdirSync(path.join(userDataPath, 'price-check'), { recursive: true })
    writeFileSync(path.join(userDataPath, 'price-check', 'settings.json'), JSON.stringify({ enabled: context.priceCheckEnabled === true, hotkey, registration }), 'utf8')
    return registration
  })
  ipcMain.handle('price-check:open', async (event, value: unknown) => {
    const fromMain = mainWindow?.webContents.id === event.sender.id
    const fromPriceCheck = priceCheckWindowManager?.owns(event.sender.id) === true
    if (!fromMain && !fromPriceCheck) throw new Error('Unauthorized price check sender')
    if (!value || typeof value !== 'object' || JSON.stringify(value).length > 500_000) throw new Error('Invalid price check request')
    const input = value as PriceCheckOpenRequest
    if (!input.source || (input.source.kind !== 'raw' && input.source.kind !== 'library')) throw new Error('Invalid price check source')
    if (input.mode != null && input.mode !== 'price-check' && input.mode !== 'find-better') throw new Error('Invalid price check mode')
    if (input.slotName != null && (typeof input.slotName !== 'string' || input.slotName.length > 80)) throw new Error('Invalid price check slot')
    if (input.buildContext != null) {
      if (typeof input.buildContext !== 'object'
        || typeof input.buildContext.xml !== 'string'
        || !input.buildContext.xml
        || input.buildContext.xml.length > 10_000_000
        || typeof input.buildContext.slotName !== 'string'
        || !input.buildContext.slotName
        || input.buildContext.slotName.length > 80) {
        throw new Error('Invalid price check build context')
      }
      if (input.buildContext.buildRevision != null
        && (typeof input.buildContext.buildRevision !== 'number' || !Number.isFinite(input.buildContext.buildRevision))) {
        throw new Error('Invalid price check build revision')
      }
      if (input.buildContext.activeItemSetId != null
        && (typeof input.buildContext.activeItemSetId !== 'string' || input.buildContext.activeItemSetId.length > 128)) {
        throw new Error('Invalid price check item set')
      }
      if (input.buildContext.activeWeaponSet != null && input.buildContext.activeWeaponSet !== 1 && input.buildContext.activeWeaponSet !== 2) {
        throw new Error('Invalid price check weapon set')
      }
    }
    if (!priceCheckCoordinator || !priceCheckWindowManager) throw new Error('Price checker is unavailable')
    priceCheckWindowManager.show()
    return priceCheckCoordinator.open(input)
  })
  ipcMain.handle('find-better:open', async (event, value: unknown) => {
    const parent = requireMainWindowSender(event)
    if (!priceCheckCoordinator || !findBetterWindowManager) throw new Error('Find-better search is unavailable')
    const input = validateFindBetterOpenRequest(value)
    priceCheckWindowManager?.hide(false)
    findBetterWindowManager.show(parent)
    return priceCheckCoordinator.open(input)
  })
  ipcMain.handle('find-better:get-state', (event) => {
    if (!findBetterWindowManager) throw new Error('Find-better search is unavailable')
    return findBetterWindowManager.getState(event.sender.id)
  })
  ipcMain.handle('find-better:search', async (event, value: unknown) => {
    if (!findBetterWindowManager?.owns(event.sender.id) || !priceCheckCoordinator || !value || typeof value !== 'object') throw new Error('Invalid find-better search')
    const input = value as { leagueId?: unknown; criteria?: unknown }
    const criteria = validatePriceCheckCriteria(input.criteria)
    if (!criteria.findBetter) throw new Error('Find-better criteria are required')
    return priceCheckCoordinator.search(validateShortString(input.leagueId, 'trade league', 128), criteria)
  })
  ipcMain.handle('find-better:fetch-page', (event, value: unknown) => {
    if (!findBetterWindowManager?.owns(event.sender.id) || !priceCheckCoordinator || typeof value !== 'number') throw new Error('Invalid find-better page')
    return priceCheckCoordinator.fetchPage(value)
  })
  ipcMain.handle('find-better:visit-hideout', (event, value: unknown) => {
    if (!findBetterWindowManager?.owns(event.sender.id) || !priceCheckCoordinator || typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid find-better listing')
    return priceCheckCoordinator.visitHideout(value)
  })
  ipcMain.handle('find-better:favorite', async (event, value: unknown) => {
    if (!findBetterWindowManager?.owns(event.sender.id) || !priceCheckCoordinator || typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid find-better listing')
    const reference = priceCheckCoordinator.listingReference(value)
    const entry = await savePriceCheckListing(reference)
    return { ok: true as const, entryId: entry.id }
  })
  ipcMain.handle('find-better:open-in-trade-center', (event, value: unknown) => {
    if (!findBetterWindowManager?.owns(event.sender.id) || typeof value !== 'string') throw new Error('Invalid trade page')
    const url = new URL(value)
    const realm = priceCheckCoordinator?.snapshot().realm || defaultRealm
    const expectedHost = realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'
    if (url.hostname !== expectedHost || !url.pathname.startsWith('/trade2/')) throw new Error('Invalid trade page')
    if (!marketViewManager || !mainWindow || mainWindow.isDestroyed()) throw new Error('Trade center is unavailable')
    marketViewManager.openSource(realm, url.toString())
    findBetterWindowManager.hide(event.sender.id)
    mainWindow.show()
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
    mainWindow.moveTop()
    mainWindow.webContents.send('market:open-trade-center')
  })
  ipcMain.handle('find-better:hide', (event) => {
    if (!findBetterWindowManager) throw new Error('Find-better search is unavailable')
    findBetterWindowManager.hide(event.sender.id)
  })
  ipcMain.handle('price-check:get-state', (event) => {
    if (!priceCheckWindowManager || (!priceCheckWindowManager.owns(event.sender.id) && !priceCheckWindowManager.ownsDetail(event.sender.id)) || !priceCheckCoordinator) throw new Error('Unauthorized price check sender')
    return priceCheckCoordinator.snapshot()
  })
  ipcMain.handle('price-check:search', async (event, value: unknown) => {
    if (!priceCheckWindowManager?.owns(event.sender.id) || !priceCheckCoordinator || !value || typeof value !== 'object') throw new Error('Invalid price check search')
    const input = value as { leagueId?: unknown; criteria?: unknown }
    return priceCheckCoordinator.search(validateShortString(input.leagueId, 'trade league', 128), validatePriceCheckCriteria(input.criteria))
  })
  ipcMain.handle('price-check:fetch-page', (event, value: unknown) => {
    if (!priceCheckWindowManager?.owns(event.sender.id) || !priceCheckCoordinator || typeof value !== 'number') throw new Error('Invalid price check page')
    return priceCheckCoordinator.fetchPage(value)
  })
  ipcMain.handle('price-check:open-trade-page', (event, value: unknown) => {
    if (!priceCheckWindowManager?.owns(event.sender.id) || typeof value !== 'string') throw new Error('Invalid trade page')
    const url = new URL(value)
    if (!['www.pathofexile.com', 'poe.game.qq.com'].includes(url.hostname)) throw new Error('Invalid trade page')
    void shell.openExternal(url.toString())
  })
  ipcMain.handle('price-check:visit-hideout', (event, value: unknown) => {
    if (!priceCheckWindowManager?.owns(event.sender.id) || !priceCheckCoordinator || typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) {
      throw new Error('Invalid price check listing')
    }
    return priceCheckCoordinator.visitHideout(value)
  })
  ipcMain.handle('price-check:favorite', async (event, value: unknown) => {
    const ownsPriceCheck = priceCheckWindowManager?.owns(event.sender.id) || priceCheckWindowManager?.ownsDetail(event.sender.id)
    if (!ownsPriceCheck || !priceCheckCoordinator || typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) {
      throw new Error('Invalid price check listing')
    }
    const reference = priceCheckCoordinator.listingReference(value)
    const entry = await savePriceCheckListing(reference)
    return { ok: true as const, entryId: entry.id }
  })
  ipcMain.handle('price-check:open-in-trade-center', (event, value: unknown) => {
    if (!priceCheckWindowManager?.owns(event.sender.id) || typeof value !== 'string') throw new Error('Invalid trade page')
    const url = new URL(value)
    const realm = priceCheckCoordinator?.snapshot().realm || defaultRealm
    const expectedHost = realm === 'cn' ? 'poe.game.qq.com' : 'www.pathofexile.com'
    if (url.hostname !== expectedHost || !url.pathname.startsWith('/trade2/')) throw new Error('Invalid trade page')
    if (!marketViewManager || !mainWindow || mainWindow.isDestroyed()) throw new Error('Trade center is unavailable')
    marketViewManager.openSource(realm, url.toString())
    // The checker normally restores game focus after hiding. During this
    // navigation the destination is SuperPoE itself, so suppress that delayed
    // game-focus callback or it will steal focus back from the trade center.
    priceCheckWindowManager?.hide(false)
    mainWindow.show()
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
    mainWindow.moveTop()
    mainWindow.webContents.send('market:open-trade-center')
  })
  ipcMain.handle('price-check:show-detail', (event, value: unknown) => {
    if (!priceCheckWindowManager?.owns(event.sender.id) || typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) {
      throw new Error('Invalid price check listing')
    }
    priceCheckWindowManager.showDetail(value)
  })
  ipcMain.handle('price-check:hide-detail', (event) => {
    if (!priceCheckWindowManager || (!priceCheckWindowManager.owns(event.sender.id) && !priceCheckWindowManager.ownsDetail(event.sender.id))) {
      throw new Error('Unauthorized price check sender')
    }
    priceCheckWindowManager.hideDetail()
  })
  ipcMain.handle('price-check:get-detail-state', (event) => {
    if (!priceCheckWindowManager?.ownsDetail(event.sender.id)) throw new Error('Unauthorized price check sender')
    return priceCheckWindowManager.getDetailState()
  })
  ipcMain.handle('price-check:hide', (event) => {
    if (!priceCheckWindowManager || (!priceCheckWindowManager.owns(event.sender.id) && !priceCheckWindowManager.ownsDetail(event.sender.id))) throw new Error('Unauthorized price check sender')
    priceCheckWindowManager.hide()
  })
  ipcMain.handle('market:activate', (event, value: unknown) => {
    const bounds = validateMarketBounds(event, value)
    if (!marketViewManager) throw new Error('Market browser is unavailable')
    marketViewManager.activate(bounds)
    return marketViewManager.getState()
  })
  ipcMain.handle('market:deactivate', (event) => {
    requireMainWindowSender(event)
    marketViewManager?.deactivate()
  })
  ipcMain.handle('market:set-dialog-open', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (typeof value !== 'boolean') throw new Error('Invalid market dialog state')
    marketViewManager?.setDialogOpen(value)
  })
  ipcMain.handle('market:reset-browser-state', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object') throw new Error('Invalid market reset request')
    const input = value as Partial<MarketBrowserResetRequest>
    if (input.realm !== 'cn' && input.realm !== 'global') throw new Error('Invalid market reset realm')
    if (typeof input.clearCredentials !== 'boolean') throw new Error('Invalid market credential reset option')
    if (marketBrowserResetScheduled) return
    marketBrowserResetScheduled = true

    try {
      writeMarketBrowserResetMarker(userDataPath, input.realm, input.clearCredentials)
    } catch (error) {
      marketBrowserResetScheduled = false
      marketLogger.error('market-browser', 'reset-marker-write-failed', {
        realm: input.realm,
        clearCredentials: input.clearCredentials,
        error,
      })
      throw error
    }

    marketLogger.info('market-browser', 'partition-reset-scheduled', {
      realm: input.realm,
      clearCredentials: input.clearCredentials,
    })
    setTimeout(() => {
      marketViewManager?.dispose()
      app.relaunch()
      app.exit(0)
    }, 250)
  })
  ipcMain.handle('market:focus-search', (event) => {
    requireMainWindowSender(event)
    marketViewManager?.focusMarketSearch()
  })
  ipcMain.handle('market:set-bounds', (event, value: unknown) => {
    const bounds = validateMarketBounds(event, value)
    marketViewManager?.setBounds(bounds)
  })
  ipcMain.handle('market:navigate', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!['back', 'forward', 'reload', 'stop', 'home'].includes(String(value))) {
      throw new Error('Invalid market navigation command')
    }
    marketViewManager?.navigate(value as MarketNavigationCommand)
  })
  ipcMain.handle('market:login', (event) => {
    requireMainWindowSender(event)
    marketViewManager?.login()
  })
  ipcMain.handle('market:open-external', (event) => {
    requireMainWindowSender(event)
    marketViewManager?.openCurrentExternal()
  })
  ipcMain.handle('market:page-command', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (value !== 'open-filter-drawer' && value !== 'search' && value !== 'clear') {
      throw new Error('Invalid market page command')
    }
    return marketViewManager?.sendPageCommand(value as MarketPageCommand)
  })
  ipcMain.handle('market:close-filter-overlays', (event) => {
    requireMainWindowSender(event)
    marketViewManager?.closeFilterOverlays()
  })
  ipcMain.handle('market:get-filter-view', (event, compact: unknown) => {
    requireMainWindowSender(event)
    if (!marketViewManager) throw new Error('Market browser is unavailable')
    if (compact !== undefined && typeof compact !== 'boolean') throw new Error('Invalid market filter view mode')
    return marketViewManager.getFilterView(compact === true)
  })
  ipcMain.handle('market-enhancement:add-affix-filter', async (event, value: unknown) => {
    if (!marketViewManager) throw new Error('Market browser is unavailable')
    if (!marketViewManager.getRealmForSender(event.sender)) throw new Error('Unauthorized market enhancement request')
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid affix filter request')
    const request = value as Record<string, unknown>
    const text = validateShortString(request.text, 'market affix text', 2_048)
    const statId = typeof request.statId === 'string' ? validateShortString(request.statId, 'market stat ID', 512) : undefined
    const normalize = (input: unknown): string => String(input ?? '').replace(/\s+/gu, ' ').trim().toLocaleLowerCase()
    const normalizeStatId = (input: unknown): string => normalize(input).replace(/^stat\./u, '')
    const normalizeAffixText = (input: unknown): string => normalize(input)
      .replace(/\[\s*-?\d+(?:\.\d+)?(?:\s*[-–—]\s*-?\d+(?:\.\d+)?)?\s*\]/gu, '#')
      .replace(/-?\d+(?:\.\d+)?/gu, '#')
      .replace(/#+/gu, '#')
    const textKey = normalize(text)
    const affixTextKey = normalizeAffixText(text)
    const statIdKey = normalizeStatId(statId)
    const view = await marketViewManager.getFilterView(false)
    const control = view.controls.find((candidate) => candidate.kind === 'choice' && candidate.field === 'stats')
    if (!control || control.kind !== 'choice') {
      return { ok: false, reason: 'stats-control-unavailable' }
    }
    const option = control.options.find((candidate) => {
      const valueKey = normalizeStatId(candidate.value)
      if (statIdKey && valueKey === statIdKey) return true
      const labelKey = normalizeAffixText(candidate.label)
      const sourceKey = normalizeAffixText(candidate.source)
      return Boolean(textKey) && (labelKey === affixTextKey || sourceKey === affixTextKey)
    })
    if (!option) {
      return { ok: false, reason: 'stat-not-matched' }
    }
    if (control.selected.includes(option.key)) return { ok: true, alreadySelected: true }
    await marketViewManager.applyFilterMutation({ action: 'select', token: control.token, key: option.key })
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('market:filter-view-invalidated')
    return { ok: true }
  })
  ipcMain.handle('market:apply-filter-mutation', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!marketViewManager) throw new Error('Market browser is unavailable')
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid market filter mutation')
    const mutation = value as Record<string, unknown>
    const action = mutation.action
    if (!['select', 'deselect', 'stat-remove', 'stat-toggle', 'native-choice', 'set-range', 'set-weight', 'set-text', 'set-toggle', 'set-select',
      'group-toggle', 'group-remove', 'stat-group-add', 'stat-group-operator', 'stat-group-toggle', 'stat-group-remove',
      'stat-group-range', 'prune-stats', 'ensure-instant-buyout'].includes(String(action))) {
      throw new Error('Invalid market filter mutation')
    }
    if (action === 'ensure-instant-buyout') return marketViewManager.applyFilterMutation({ action: 'ensure-instant-buyout' })
    if (action === 'stat-group-add') {
      const key = validateShortString(mutation.key, 'market stat group option', 4_000)
      return marketViewManager.applyFilterMutation({ action: 'stat-group-add', key })
    }
    if (action === 'prune-stats') {
      if (!Array.isArray(mutation.statIds) || mutation.statIds.length > 1_000) throw new Error('Invalid market stat list')
      const statIds = mutation.statIds.map((id) => validateShortString(id, 'market stat ID', 200))
      return marketViewManager.applyFilterMutation({ action: 'prune-stats', statIds })
    }
    const token = validateShortString(mutation.token, 'market filter token', 180)
    if (!/^sp-[A-Za-z0-9-]+$/.test(token)) throw new Error('Invalid market filter token')
    if (action === 'select' || action === 'deselect') {
      const key = validateShortString(mutation.key, 'market filter option', 4_000)
      return marketViewManager.applyFilterMutation({ action, token, key })
    }
    if (action === 'set-range' || action === 'stat-group-range') {
      const rangeText = (value: unknown, name: string) => {
        if (typeof value !== 'string' || value.length > 32 || !/^(?:-?\d+(?:\.\d+)?)?$/.test(value)) throw new Error(`Invalid ${name}`)
        return value
      }
      const min = rangeText(mutation.min ?? '', 'market filter minimum')
      const max = rangeText(mutation.max ?? '', 'market filter maximum')
      return marketViewManager.applyFilterMutation(action === 'set-range'
        ? { action, token, min, max }
        : { action: 'stat-group-range', token, min, max })
    }
    if (action === 'set-weight') {
      const value = mutation.value ?? ''
      if (typeof value !== 'string' || value.length > 32 || !/^(?:-?\d+(?:\.\d+)?)?$/.test(value)) {
        throw new Error('Invalid market filter weight')
      }
      return marketViewManager.applyFilterMutation({ action: 'set-weight', token, value })
    }
    if (action === 'set-text' || action === 'set-select') {
      const valueText = validateShortString(mutation.value ?? '', 'market filter value', 512, true)
      return marketViewManager.applyFilterMutation(action === 'set-text'
        ? { action: 'set-text', token, value: valueText }
        : { action: 'set-select', token, value: valueText })
    }
    if (action === 'set-toggle') {
      if (typeof mutation.checked !== 'boolean') throw new Error('Invalid market filter toggle value')
      return marketViewManager.applyFilterMutation({ action: 'set-toggle', token, checked: mutation.checked })
    }
    if (action === 'stat-group-operator') {
      const key = validateShortString(mutation.key, 'market stat group option', 4_000)
      return marketViewManager.applyFilterMutation({ action: 'stat-group-operator', token, key })
    }
    return marketViewManager.applyFilterMutation({ action: action as 'stat-remove' | 'stat-toggle' | 'native-choice' | 'group-toggle'
      | 'group-remove' | 'stat-group-toggle' | 'stat-group-remove', token })
  })
  ipcMain.handle('market:focus-listing', (event, value: unknown) => {
    requireMainWindowSender(event)
    const listingId = validateShortString(value, 'listing ID', 128)
    if (!/^[A-Za-z0-9_-]+$/.test(listingId)) throw new Error('Invalid listing ID')
    marketViewManager?.focusPageListing(listingId)
  })
  ipcMain.handle('market:visit-page-listing', (event, value: unknown) => {
    requireMainWindowSender(event)
    const listingId = validateShortString(value, 'listing ID', 128)
    if (!/^[A-Za-z0-9_-]+$/.test(listingId)) throw new Error('Invalid listing ID')
    if (!marketViewManager) throw new Error('Market browser is unavailable')
    marketViewManager.visitCurrentPageListing(listingId)
  })
  ipcMain.handle('market:get-state', (event) => {
    requireMainWindowSender(event)
    if (!marketViewManager) throw new Error('Market browser is unavailable')
    return marketViewManager.getState()
  })
  ipcMain.handle('community:activate', async (event, value: unknown) => {
    const bounds = validateMarketBounds(event, value)
    if (!communityViewManager) throw new Error('Community browser is unavailable')
    return communityViewManager.activate(bounds)
  })
  ipcMain.handle('community:deactivate', (event) => {
    requireMainWindowSender(event)
    communityViewManager?.deactivate()
  })
  ipcMain.handle('community:set-bounds', (event, value: unknown) => {
    const bounds = validateMarketBounds(event, value)
    communityViewManager?.setBounds(bounds)
  })
  ipcMain.handle('community:navigate', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!['home', 'back', 'forward', 'reload', 'stop'].includes(String(value))) {
      throw new Error('Invalid community navigation command')
    }
    communityViewManager?.navigate(value as CommunityNavigationCommand)
  })
  ipcMain.handle('community:open-external', (event) => {
    requireMainWindowSender(event)
    communityViewManager?.openExternal()
  })
  ipcMain.handle('community:reload', (event) => {
    requireMainWindowSender(event)
    communityViewManager?.reload()
  })
  ipcMain.handle('community:get-state', (event) => {
    requireMainWindowSender(event)
    if (!communityViewManager) throw new Error('Community browser is unavailable')
    return communityViewManager.getState()
  })
  ipcMain.handle('reference:activate', (event, value: unknown) => {
    const bounds = validateReferenceBounds(event, value)
    if (!referenceViewManager) throw new Error('Reference browser is unavailable')
    return referenceViewManager.activate(bounds)
  })
  ipcMain.handle('reference:deactivate', (event) => {
    requireMainWindowSender(event)
    referenceViewManager?.deactivate()
  })
  ipcMain.handle('reference:set-bounds', (event, value: unknown) => {
    const bounds = validateReferenceBounds(event, value)
    referenceViewManager?.setBounds(bounds)
  })
  ipcMain.handle('reference:open-tab', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!referenceViewManager) throw new Error('Reference browser is unavailable')
    return referenceViewManager.openTab(validateReferenceSite(value))
  })
  ipcMain.handle('reference:activate-tab', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (typeof value !== 'string' || value.length < 1 || value.length > 96) throw new Error('Invalid reference tab')
    referenceViewManager?.activateTab(value)
  })
  ipcMain.handle('reference:close-tab', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (typeof value !== 'string' || value.length < 1 || value.length > 96) throw new Error('Invalid reference tab')
    if (!referenceViewManager) throw new Error('Reference browser is unavailable')
    referenceViewManager.closeTab(value)
    return referenceViewManager.getState()
  })
  ipcMain.handle('reference:navigate', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!['home', 'back', 'forward', 'reload', 'stop'].includes(String(value))) {
      throw new Error('Invalid reference navigation command')
    }
    referenceViewManager?.navigate(value as ReferenceNavigationCommand)
  })
  ipcMain.handle('reference:open-external', (event) => {
    requireMainWindowSender(event)
    referenceViewManager?.openExternal()
  })
  ipcMain.handle('reference:get-state', (event) => {
    requireMainWindowSender(event)
    if (!referenceViewManager) throw new Error('Reference browser is unavailable')
    return referenceViewManager.getState()
  })
  ipcMain.handle('reference-overlay:open', (event) => {
    requireMainWindowSender(event)
    if (!gameOverlayProbe?.getStatus().overlaysEnabled) throw new Error('Game overlays are turned off')
    if (!referenceOverlayWindowManager) throw new Error('Reference overlay is unavailable')
    referenceOverlayWindowManager.open()
  })
  ipcMain.handle('reference-overlay:close', (event) => {
    requireReferenceOverlaySender(event).close(event.sender)
  })
  ipcMain.handle('reference-overlay:activate', (event, value: unknown) => {
    return requireReferenceOverlaySender(event).activate(event.sender, value)
  })
  ipcMain.handle('reference-overlay:deactivate', (event) => {
    requireReferenceOverlaySender(event).deactivate(event.sender)
  })
  ipcMain.handle('reference-overlay:set-bounds', (event, value: unknown) => {
    requireReferenceOverlaySender(event).setBounds(event.sender, value)
  })
  ipcMain.handle('reference-overlay:get-opacity', (event) => {
    return requireReferenceOverlaySender(event).getOpacity(event.sender)
  })
  ipcMain.handle('reference-overlay:set-opacity', (event, value: unknown) => {
    requireReferenceOverlaySender(event).setOpacity(event.sender, value)
  })
  ipcMain.handle('reference-overlay:open-tab', (event, value: unknown) => {
    return requireReferenceOverlaySender(event).openTab(event.sender, value)
  })
  ipcMain.handle('reference-overlay:activate-tab', (event, value: unknown) => {
    requireReferenceOverlaySender(event).activateTab(event.sender, value)
  })
  ipcMain.handle('reference-overlay:close-tab', (event, value: unknown) => {
    return requireReferenceOverlaySender(event).closeTab(event.sender, value)
  })
  ipcMain.handle('reference-overlay:navigate', (event, value: unknown) => {
    requireReferenceOverlaySender(event).navigate(event.sender, value)
  })
  ipcMain.handle('reference-overlay:open-external', (event) => {
    requireReferenceOverlaySender(event).openExternal(event.sender)
  })
  ipcMain.handle('reference-overlay:get-state', (event) => {
    return requireReferenceOverlaySender(event).getState(event.sender)
  })
  ipcMain.handle('currency-market:list-leagues', (event, realm: unknown) => {
    requireMainWindowSender(event)
    if (realm !== 'cn' && realm !== 'global') throw new Error('Invalid currency market realm')
    if (!currencyMarketService) throw new Error(desktopText(uiLanguage, 'Currency market service is unavailable', '通货行情服务不可用', '通貨行情服務無法使用', '통화 시세 서비스를 사용할 수 없습니다'))
    return currencyMarketService.listLeagues(realm)
  })
  ipcMain.handle('currency-market:get', (event, realm: unknown, value: unknown, leagueId: unknown) => {
    requireMainWindowSender(event)
    const activeRealm = defaultRealm
    if (realm !== activeRealm) throw new Error('区服已切换，请重试。')
    if (value != null && typeof value !== 'boolean') throw new Error('Invalid currency market refresh flag')
    if (!currencyMarketService) throw new Error(desktopText(uiLanguage, 'Currency market service is unavailable', '通货行情服务不可用', '通貨行情服務無法使用', '통화 시세 서비스를 사용할 수 없습니다'))
    if (leagueId !== undefined && (typeof leagueId !== 'string' || !leagueId.trim() || leagueId.length > 128 || /[\x00-\x1f]/.test(leagueId))) throw new Error('Invalid league')
    return currencyMarketService.get(activeRealm, value === true, leagueId)
  })
  ipcMain.handle('currency-market:peek', (event, realm: unknown, leagueId: unknown) => {
    requireMainWindowSender(event)
    const activeRealm = defaultRealm
    if (realm !== activeRealm) throw new Error('区服已切换，请重试。')
    if (typeof leagueId !== 'string' || !leagueId.trim() || leagueId.length > 128 || /[\x00-\x1f]/.test(leagueId)) throw new Error('Invalid league')
    return currencyMarketService?.peek(activeRealm, leagueId)
  })
  ipcMain.handle('live-filter:request', async (event, realm: unknown, league: unknown, op: unknown, value: unknown, expectedId: unknown) => {
    const owner = requireMainWindowSender(event)
    const service = liveFilterService
    const activeRealm = defaultRealm
    if (!service || realm !== activeRealm || typeof league !== 'string' || !league.trim() || league.length > 128 || /[\x00-\x1f]/.test(league)) throw new Error('无效的过滤器区服或赛季。')
    if (op === 'get') return service.get(activeRealm, league)
    if (typeof expectedId !== 'string' || expectedId.length > 36) throw new Error('无效的过滤器方案。')
    if (op === 'pick-base-file') {
      const result = await dialog.showOpenDialog(owner, { properties: ['openFile'], filters: [{ name: 'Path of Exile 2', extensions: ['filter'] }] })
      return result.canceled || !result.filePaths[0] ? null : result.filePaths[0]
    }
    if (op === 'base' && typeof value !== 'string') {
      const result = await dialog.showOpenDialog(owner, { properties: ['openFile'], filters: [{ name: 'Path of Exile 2', extensions: ['filter'] }] })
      if (result.canceled || !result.filePaths[0]) return undefined
      if (realm !== defaultRealm || service !== liveFilterService) throw new Error('区服已切换，请重试。')
      return service.run(activeRealm, league, 'base', result.filePaths[0], expectedId)
    }
    if (op === 'pick-filter-directory') {
      const result = await dialog.showOpenDialog(owner, { properties: ['openDirectory', 'createDirectory'] })
      if (result.canceled || !result.filePaths[0]) return undefined
      if (realm !== defaultRealm || service !== liveFilterService) throw new Error('区服已切换，请重试。')
      return service.run(activeRealm, league, 'set-filter-directory', result.filePaths[0], expectedId)
    }
    if (op === 'save-plan' || op === 'preview-plan' || op === 'install' || op === 'refresh'
      || op === 'create-plan' || op === 'select-plan' || op === 'rename-plan' || op === 'duplicate-plan' || op === 'delete-plan' || op === 'pause' || op === 'uninstall'
      || op === 'base' || op === 'set-base' || op === 'clear-base' || op === 'peek-plan' || op === 'set-settings'
      || op === 'scan-base-filters' || op === 'set-filter-directory' || op === 'clear-filter-directory' || op === 'inspect-base' || op === 'pick-base-file') {
      return service.run(activeRealm, league, op, value, expectedId)
    }
    throw new Error('无效的过滤器操作。')
  })

  const neverSinkCachePath = path.join(userDataPath, 'live-filter', 'neversink-catalog.json')
  const NEVER_SINK_CACHE_TTL_MS = 6 * 60 * 60_000
  const fetchNeverSink: NeverSinkFetch = (url, init) => net.fetch(url, init)
  let neverSinkCacheLoaded = false
  let neverSinkCatalogCache: NeverSinkCatalog | undefined
  let neverSinkCatalogRequest: Promise<NeverSinkCatalog> | undefined

  const readNeverSinkCache = () => {
    if (neverSinkCacheLoaded) return
    neverSinkCacheLoaded = true
    try {
      neverSinkCatalogCache = normalizeNeverSinkCatalog(JSON.parse(readFileSync(neverSinkCachePath, 'utf8')))
    } catch { /* 没有缓存或缓存损坏时继续在线获取。 */ }
  }

  const writeNeverSinkCache = (catalog: NeverSinkCatalog) => {
    if (catalog.source !== 'github' && catalog.source !== 'jsdelivr') return
    neverSinkCatalogCache = catalog
    try {
      mkdirSync(path.dirname(neverSinkCachePath), { recursive: true })
      writeFileSync(neverSinkCachePath, JSON.stringify(catalog), 'utf8')
    } catch (cause) {
      console.warn('[Live filter] Failed to cache NeverSink catalog:', cause)
    }
  }

  const catalogIsFresh = (catalog: NeverSinkCatalog) => {
    const checkedAt = catalog.checkedAt ? Date.parse(catalog.checkedAt) : Number.NaN
    return Number.isFinite(checkedAt) && Date.now() - checkedAt >= 0 && Date.now() - checkedAt < NEVER_SINK_CACHE_TTL_MS
  }

  ipcMain.handle('live-filter:neversink-list', async (event, forceValue: unknown) => {
    requireMainWindowSender(event)
    readNeverSinkCache()
    const force = forceValue === true
    if (!force && neverSinkCatalogCache && catalogIsFresh(neverSinkCatalogCache)) {
      return { ...neverSinkCatalogCache, source: 'cache', stale: false }
    }
    if (neverSinkCatalogRequest) return neverSinkCatalogRequest
    neverSinkCatalogRequest = (async () => {
      const catalog = await loadNeverSinkCatalog({
        fetchImpl: fetchNeverSink,
        cached: neverSinkCatalogCache,
        onDiagnostic: (message) => console.warn(`[Live filter] NeverSink catalog: ${message}`),
      })
      writeNeverSinkCache(catalog)
      return catalog
    })().finally(() => { neverSinkCatalogRequest = undefined })
    return neverSinkCatalogRequest
  })

  ipcMain.handle('live-filter:neversink-download', async (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object') throw new Error('无效的下载参数。')
    const input = value as { url?: unknown; tag?: unknown }
    if (typeof input.url !== 'string' || typeof input.tag !== 'string') throw new Error('无效的下载参数。')
    const url = new URL(input.url)
    let baseName = path.basename(url.pathname)
    try { baseName = decodeURIComponent(baseName) } catch { /* 保留原始编码 */ }
    const name = baseName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().slice(0, 180)
    if (!name.toLowerCase().endsWith('.filter')) throw new Error('只能下载 .filter 文件。')
    const safeTag = input.tag.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim().slice(0, 64) || 'latest'
    const downloaded = await downloadNeverSinkFilter(fetchNeverSink, input.url)
    const buffer = Buffer.from(downloaded.bytes)
    if (!buffer.length || buffer.length > 16 * 1024 * 1024) throw new Error('下载文件为空或超过 16 MB。')
    const dir = path.join(userDataPath, 'live-filter', 'downloads')
    mkdirSync(dir, { recursive: true })
    const target = path.join(dir, `NeverSink-${safeTag}-${name}`)
    writeFileSync(target, buffer)
    return { path: target }
  })

  ipcMain.handle('live-filter:manage', async (event, realm: unknown, planId: unknown, op: unknown, value: unknown) => {
    requireMainWindowSender(event)
    const service = liveFilterService
    if (!service || realm !== defaultRealm || typeof planId !== 'string' || planId.length > 64 || typeof op !== 'string') throw new Error('无效的方案操作。')
    return service.runOnPlan(defaultRealm, planId, op as Parameters<LiveFilterService['runOnPlan']>[2], value)
  })

  ipcMain.on('market-monitor:ready', (event) => {
    const realm = marketViewManager?.getRealmForSender(event.sender)
    if (!realm) return
    if (rendererUrl) console.info(`[Market monitor] preload ready realm=${realm}`)
    marketMonitoring?.handlePreloadReady(realm)
  })
  ipcMain.on('market-page:listings', (event, value: unknown) => {
    const realm = marketViewManager?.getRealmForSender(event.sender)
    if (!realm || !mainWindow || mainWindow.isDestroyed()) return
    const rawListings = value && typeof value === 'object' && Array.isArray((value as { listings?: unknown }).listings)
      ? (value as { listings: unknown[] }).listings
      : []
    const listings: MarketPageListingSummary[] = []
    for (const raw of rawListings.slice(0, 20)) {
      if (!raw || typeof raw !== 'object') continue
      const candidate = raw as Record<string, unknown>
      const listingId = typeof candidate.listingId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(candidate.listingId)
        ? candidate.listingId
        : undefined
      if (!listingId) continue
      const text = (value: unknown, max: number): string | undefined => {
        if (typeof value !== 'string') return undefined
        const normalized = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
        return normalized ? normalized.slice(0, max) : undefined
      }
      const name = text(candidate.name, 180) || `Item ${listingId}`
      const queryId = typeof candidate.queryId === 'string' && isValidSearchCode(candidate.queryId) ? candidate.queryId : undefined
      const rarity = typeof candidate.rarity === 'string' && ['normal', 'magic', 'rare', 'unique', 'other'].includes(candidate.rarity)
        ? candidate.rarity as MarketPageListingRarity
        : undefined
      const iconUrl = typeof candidate.iconUrl === 'string'
        && /^https?:\/\//iu.test(candidate.iconUrl)
        ? candidate.iconUrl.slice(0, 4_096)
        : undefined
      const rawWeaponStats = candidate.weaponStats && typeof candidate.weaponStats === 'object' && !Array.isArray(candidate.weaponStats)
        ? candidate.weaponStats as Record<string, unknown>
        : undefined
      const readDps = (value: unknown): number | undefined => {
        const number = typeof value === 'number' ? value : Number(value)
        return Number.isFinite(number) && number >= 0 && number < 1_000_000_000 ? Math.round(number * 100) / 100 : undefined
      }
      const totalDps = readDps(rawWeaponStats?.totalDps)
      const physicalDps = readDps(rawWeaponStats?.physicalDps)
      const elementalDps = readDps(rawWeaponStats?.elementalDps)
      const chaosDps = readDps(rawWeaponStats?.chaosDps)
      const weaponStats: MarketPageWeaponStats | undefined = totalDps === undefined ? undefined : {
        totalDps,
        ...(physicalDps !== undefined ? { physicalDps } : {}),
        ...(elementalDps !== undefined ? { elementalDps } : {}),
        ...(chaosDps !== undefined ? { chaosDps } : {}),
      }
      const rawDefenseStats = candidate.defenseStats && typeof candidate.defenseStats === 'object' && !Array.isArray(candidate.defenseStats)
        ? candidate.defenseStats as Record<string, unknown>
        : undefined
      const armour = readDps(rawDefenseStats?.armour)
      const evasion = readDps(rawDefenseStats?.evasion)
      const energyShield = readDps(rawDefenseStats?.energyShield)
      const runicWard = readDps(rawDefenseStats?.runicWard)
      const block = readDps(rawDefenseStats?.block)
      const spirit = readDps(rawDefenseStats?.spirit)
      const defenseStats: MarketPageDefenseStats | undefined = [armour, evasion, energyShield, runicWard, block, spirit].every((value) => value === undefined)
        ? undefined
        : {
          ...(armour !== undefined ? { armour } : {}),
          ...(evasion !== undefined ? { evasion } : {}),
          ...(energyShield !== undefined ? { energyShield } : {}),
          ...(runicWard !== undefined ? { runicWard } : {}),
          ...(block !== undefined ? { block } : {}),
          ...(spirit !== undefined ? { spirit } : {}),
        }
      const affixes = Array.isArray(candidate.affixes)
        ? candidate.affixes
          .filter((affix): affix is string => typeof affix === 'string')
          .map((affix) => text(affix, 500))
          .filter((affix): affix is string => Boolean(affix))
          .slice(0, 32)
        : []
      const affixGroupKinds: MarketListingAffixGroupKind[] = ['implicit', 'prefix', 'suffix', 'other']
      const affixGroups: MarketPageAffixGroup[] = Array.isArray(candidate.affixGroups)
        ? candidate.affixGroups.flatMap((rawGroup): MarketPageAffixGroup[] => {
          if (!rawGroup || typeof rawGroup !== 'object' || Array.isArray(rawGroup)) return []
          const group = rawGroup as Record<string, unknown>
          const kind = typeof group.kind === 'string' && affixGroupKinds.includes(group.kind as MarketListingAffixGroupKind)
            ? group.kind as MarketListingAffixGroupKind
            : undefined
          if (!kind || !Array.isArray(group.values)) return []
          const values: string[] = []
          const tierRanks: Array<number | null> = []
          for (const [index, rawValue] of group.values.entries()) {
            const value = text(rawValue, 500)
            if (!value) continue
            values.push(value)
            const rank = Array.isArray(group.tierRanks) ? group.tierRanks[index] : null
            tierRanks.push(typeof rank === 'number' && Number.isInteger(rank) && rank >= 0 && rank <= 100 ? rank : null)
            if (values.length === 32) break
          }
          return values.length ? [{ kind, values, tierRanks }] : []
        }).slice(0, affixGroupKinds.length)
        : []
      const detailLines = Array.isArray(candidate.detailLines)
        ? candidate.detailLines
          .filter((line): line is string => typeof line === 'string')
          .map((line) => text(line, 500))
          .filter((line): line is string => Boolean(line))
          .slice(0, 64)
        : []
      const summaryStats = Array.isArray(candidate.summaryStats)
        ? candidate.summaryStats
          .filter((stat): stat is string => typeof stat === 'string')
          .map((stat) => text(stat, 500))
          .filter((stat): stat is string => Boolean(stat))
          .slice(0, 8)
        : []
      const priceAmount = text(candidate.priceAmount, 32)
      const priceCurrency = text(candidate.priceCurrency, 120)
      const priceIconUrl = typeof candidate.priceIconUrl === 'string'
        && /^https?:\/\//iu.test(candidate.priceIconUrl)
        ? candidate.priceIconUrl.slice(0, 4_096)
        : undefined
      listings.push({
        realm,
        listingId,
        ...(queryId ? { queryId } : {}),
        // The preload snapshot is taken from the page's rendered DOM, so its
        // names, prices, and affixes already use the selected page language.
        name,
        ...(text(candidate.baseType, 120) ? { baseType: text(candidate.baseType, 120) } : {}),
        ...(rarity ? { rarity } : {}),
        ...(iconUrl ? { iconUrl } : {}),
        ...(weaponStats ? { weaponStats } : {}),
        ...(defenseStats ? { defenseStats } : {}),
        ...(text(candidate.price, 120) ? { price: text(candidate.price, 120) } : {}),
        ...(priceAmount ? { priceAmount } : {}),
        ...(priceCurrency ? { priceCurrency } : {}),
        ...(priceIconUrl ? { priceIconUrl } : {}),
        ...(text(candidate.seller, 120) ? { seller: text(candidate.seller, 120) } : {}),
        ...(affixes.length ? { affixes } : {}),
        ...(affixGroups.length ? { affixGroups } : {}),
        ...(summaryStats.length ? { summaryStats } : {}),
        ...(detailLines.length ? { detailLines } : {}),
      })
    }
    mainWindow.webContents.send('market:page-listings', { realm, listings })
  })
  ipcMain.handle('market-filter-picker:item-categories', (event) => {
    if (!marketViewManager?.getRealmForSender(event.sender)) throw new Error('Invalid market sender')
    return getMarketItemCategoryPairs()
  })
  ipcMain.handle('market-filter-picker:stats', (event, language: unknown) => {
    if (!marketViewManager?.getRealmForSender(event.sender) || !isUiLanguage(language)) throw new Error('Invalid market sender or language')
    return getFilterStatData(language, marketViewManager.getRealmForSender(event.sender)!)
  })
  ipcMain.on('market-monitor:state', (event, value: unknown) => {
    const realm = marketViewManager?.getRealmForSender(event.sender)
    if (!realm) return
    if (rendererUrl && value && typeof value === 'object') {
      const state = value as { searchId?: unknown; connectionStatus?: unknown; retryAttempt?: unknown; lastErrorCode?: unknown }
      console.info(`[Market monitor] state realm=${realm} search=${String(state.searchId || '')} status=${String(state.connectionStatus || '')} retry=${String(state.retryAttempt || 0)} error=${String(state.lastErrorCode || '')}`)
    }
    marketMonitoring?.handleRuntime(realm, value)
  })
  ipcMain.on('market-monitor:result', (event, value: unknown) => {
    const realm = marketViewManager?.getRealmForSender(event.sender)
    if (!realm) return
    if (rendererUrl && value && typeof value === 'object') {
      const result = value as { searchId?: unknown; listingIds?: unknown; resultTokens?: unknown }
      console.info(`[Market monitor] result realm=${realm} search=${String(result.searchId || '')} listings=${Array.isArray(result.listingIds) ? result.listingIds.length : 0} tokens=${Array.isArray(result.resultTokens) ? result.resultTokens.length : 0}`)
    }
    marketMonitoring?.handleLiveResult(realm, value)
  })
  ipcMain.on('market-monitor:frame', (event, value: unknown) => {
    const realm = marketViewManager?.getRealmForSender(event.sender)
    if (!realm) return
    if (!rendererUrl || !value || typeof value !== 'object') return
    const frame = value as { searchId?: unknown; keys?: unknown; auth?: unknown; count?: unknown; resultCount?: unknown; resultType?: unknown; resultLength?: unknown; resultKeys?: unknown; invalidCharacters?: unknown }
    const keys = Array.isArray(frame.keys) ? frame.keys.filter((key): key is string => typeof key === 'string').slice(0, 12).join(',') : ''
    const resultKeys = Array.isArray(frame.resultKeys) ? frame.resultKeys.filter((key): key is string => typeof key === 'string').slice(0, 12).join(',') : ''
    console.info(`[Market monitor] frame realm=${realm} search=${String(frame.searchId || '')} keys=${keys} auth=${frame.auth === true} count=${String(frame.count ?? '')} results=${String(frame.resultCount ?? '')} resultType=${String(frame.resultType ?? '')} resultLength=${String(frame.resultLength ?? '')} resultKeys=${resultKeys} invalidChars=${String(frame.invalidCharacters ?? '')}`)
  })
  ipcMain.on('market-monitor:telemetry', (event, value: unknown) => {
    const realm = marketViewManager?.getRealmForSender(event.sender)
    if (!realm) return
    marketMonitoring?.handleLiveFrame(realm, value)
  })
  ipcMain.on('market-opportunity:action', (event, value: unknown) => {
    if (!opportunityOverlay?.ownsWebContents(event.sender) || typeof value !== 'string'
      || !['select', 'next', 'skip', 'close', 'pause', 'complete', 'attempt', 'open-app'].includes(value.split(':')[0])) return
    opportunityOverlay.handleAction(value)
  })
  ipcMain.handle('market:get-monitoring', (event) => {
    requireMainWindowSender(event)
    if (!marketMonitoring) throw new Error('Market monitoring is unavailable')
    return marketMonitoring.snapshot()
  })
  ipcMain.handle('market:set-monitor-target', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!marketMonitoring || !value || typeof value !== 'object') throw new Error('Invalid monitoring target')
    const input = value as { targetId?: unknown; status?: unknown }
    const targetId = validateShortString(input.targetId, 'purchase target ID', 128)
    const status = input.status
    if (status !== 'armed' && status !== 'paused' && status !== 'completed') throw new Error('Invalid monitoring target status')
    return marketMonitoring.setTarget(targetId, status)
  })
  ipcMain.handle('market:copy-saved-search-to-monitoring', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!marketMonitoring) throw new Error('Market monitoring is unavailable')
    const search = equipmentLibrary.getSearch(validateShortString(value, 'saved search ID', 128))
    if (!search || search.validity === 'invalid') throw new Error('Invalid searches cannot be monitored')
    return marketMonitoring.monitorSearch(search)
  })
  ipcMain.handle('market:monitor-current-search', async (event, value: unknown) => {
    requireMainWindowSender(event)
    const monitoring = marketMonitoring
    const market = marketViewManager
    if (!monitoring || !market) throw new Error('Market monitoring is unavailable')
    const name = validateShortString(value, 'monitor name', MAX_MONITOR_NAME_LENGTH)
    const reference = await market.captureCurrentSearch()
    return monitoring.monitorSearch({ ...reference, name })
  })
  ipcMain.handle('market:delete-monitor-target', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!marketMonitoring) throw new Error('Market monitoring is unavailable')
    return marketMonitoring.deleteTarget(validateShortString(value, 'purchase target ID', 128))
  })
  ipcMain.handle('market:set-monitor-priority', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!marketMonitoring || !value || typeof value !== 'object') throw new Error('Invalid monitoring priority')
    const input = value as { targetId?: unknown; priority?: unknown }
    const targetId = validateShortString(input.targetId, 'purchase target ID', 128)
    if (!['high', 'normal', 'low'].includes(String(input.priority))) throw new Error('Invalid monitoring priority')
    return marketMonitoring.setPriority(targetId, input.priority as MonitorTaskPriority)
  })
  ipcMain.handle('market:set-monitor-paused', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!marketMonitoring || typeof value !== 'boolean') throw new Error('Invalid global monitoring state')
    marketMonitoring.setGlobalPaused(value)
    return marketMonitoring.snapshot()
  })
  ipcMain.handle('market:update-monitor-settings', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!marketMonitoring || !value || typeof value !== 'object') throw new Error('Invalid monitoring settings')
    marketMonitoring.updateSettings(value as Partial<MarketMonitorSettings>)
    return marketMonitoring.snapshot()
  })
  ipcMain.handle('market:preview-monitor-sound', (event) => {
    requireMainWindowSender(event)
    if (!marketMonitoring || !opportunityOverlay) throw new Error('Market monitoring is unavailable')
    const settings = marketMonitoring.snapshot().settings
    opportunityOverlay.previewSound(settings.soundVolume, settings.soundId)
  })
  ipcMain.handle('market:preview-opportunity-overlay', (event) => {
    requireMainWindowSender(event)
    if (!marketMonitoring || !opportunityOverlay) throw new Error('Market monitoring is unavailable')
    opportunityOverlay.previewWindow()
  })
  ipcMain.handle('market:attempt-opportunity', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!marketMonitoring) throw new Error('Market monitoring is unavailable')
    return marketMonitoring.attemptOpportunity(validateShortString(value, 'opportunity ID', 128))
  })

  ipcMain.on('market-enhancement:status-request', (event, value: unknown) => {
    try {
      const realm = requireMarketSender(event)
      const listingIds = value && typeof value === 'object' && Array.isArray((value as { listingIds?: unknown }).listingIds)
        ? (value as { listingIds: unknown[] }).listingIds
          .filter((id): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id))
          .slice(0, 250)
        : []
      event.sender.send('market-enhancement:status-result', { states: equipmentLibrary.marketStates(realm, listingIds) })
    } catch {
      // Ignore messages from stale or untrusted web contents.
    }
  })

  ipcMain.on('market-enhancement:try-on', (event, value: unknown) => {
    let listingId = ''
    try {
      const realm = requireMarketSender(event)
      const input = value && typeof value === 'object' ? value as { requestId?: unknown; ref?: unknown } : {}
      if (input.ref && typeof input.ref === 'object') {
        const candidateId = (input.ref as { listingId?: unknown }).listingId
        if (typeof candidateId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(candidateId)) listingId = candidateId
      }
      const requestId = validateShortString(input.requestId, 'try-on request ID', 128)
      const ref = validateListingRef(input.ref, realm)
      listingId = ref.listingId
      const operationKey = `${realm}:${ref.listingId}`
      const previous = tryOnOperations.get(operationKey) || Promise.resolve()
      const operation = previous.catch(() => {}).then(async () => {
        if (!mainWindow || mainWindow.isDestroyed()) throw new Error('Main window is unavailable')
        const entry = await createMarketListingPreviewEntry(ref)
        mainWindow.webContents.send('market:try-on-request', { requestId, entry })
        if (!event.sender.isDestroyed()) event.sender.send('market-enhancement:try-on-result', { requestId, listingId: ref.listingId })
      }).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        if (!event.sender.isDestroyed()) event.sender.send('market-enhancement:try-on-result', { requestId, listingId: ref.listingId, error: message.slice(0, 300) })
      }).finally(() => {
        if (tryOnOperations.get(operationKey) === operation) tryOnOperations.delete(operationKey)
      })
      tryOnOperations.set(operationKey, operation)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      if (!event.sender.isDestroyed() && listingId) {
        event.sender.send('market-enhancement:try-on-result', { listingId, error: message.slice(0, 300) })
      }
    }
  })

  ipcMain.on('market-enhancement:copy-pob', (event, value: unknown) => {
    let listingId = ''
    try {
      const realm = requireMarketSender(event)
      const input = value && typeof value === 'object' ? value as { requestId?: unknown; ref?: unknown } : {}
      if (input.ref && typeof input.ref === 'object') {
        const candidateId = (input.ref as { listingId?: unknown }).listingId
        if (typeof candidateId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(candidateId)) listingId = candidateId
      }
      const requestId = validateShortString(input.requestId, 'copy request ID', 128)
      const ref = validateListingRef(input.ref, realm)
      listingId = ref.listingId
      const operationKey = `${realm}:${ref.listingId}`
      const previous = copyPobOperations.get(operationKey) || Promise.resolve()
      const operation = previous.catch(() => {}).then(async () => {
        const entry = await createMarketListingPreviewEntry(ref)
        if (!entry.item.raw) throw new Error('The listing did not provide a PoB item text')
        clipboard.writeText(entry.item.raw)
        if (!event.sender.isDestroyed()) event.sender.send('market-enhancement:copy-pob-result', { requestId, listingId: ref.listingId })
      }).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        if (!event.sender.isDestroyed()) event.sender.send('market-enhancement:copy-pob-result', { requestId, listingId: ref.listingId, error: message.slice(0, 300) })
      }).finally(() => {
        if (copyPobOperations.get(operationKey) === operation) copyPobOperations.delete(operationKey)
      })
      copyPobOperations.set(operationKey, operation)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      if (!event.sender.isDestroyed() && listingId) {
        event.sender.send('market-enhancement:copy-pob-result', { listingId, error: message.slice(0, 300) })
      }
    }
  })

  ipcMain.on('market-enhancement:favorite-toggle', (event, value: unknown) => {
    let listingId = ''
    try {
      const realm = requireMarketSender(event)
      const input = value && typeof value === 'object' ? value as { requestId?: unknown; ref?: unknown } : {}
      if (input.ref && typeof input.ref === 'object') {
        const candidateId = (input.ref as { listingId?: unknown }).listingId
        if (typeof candidateId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(candidateId)) listingId = candidateId
      }
      const requestId = validateShortString(input.requestId, 'favorite request ID', 128)
      const ref = validateListingRef(input.ref, realm)
      listingId = ref.listingId
      const operationKey = `${realm}:${ref.listingId}`
      const previous = favoriteOperations.get(operationKey) || Promise.resolve()
      const operation = previous.catch(() => {}).then(async () => {
        const active = equipmentLibrary.marketStates(realm, [ref.listingId])[0]?.active === true
        if (active) {
          equipmentLibrary.removeSource(`market:${realm}:${ref.listingId}`)
          notifyLibraryChanged()
          if (!event.sender.isDestroyed()) event.sender.send('market-enhancement:favorite-result', { requestId, listingId: ref.listingId, active: false })
          return
        }
        const { normalized, source } = await normalizeFetchedMarketListing(ref)
        equipmentLibrary.upsert(normalized, source, { collectionRoot: 'market' })
        notifyLibraryChanged()
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('market:sidebar-request', 'items')
        if (!event.sender.isDestroyed()) event.sender.send('market-enhancement:favorite-result', { requestId, listingId: ref.listingId, active: true })
      }).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        if (!event.sender.isDestroyed()) event.sender.send('market-enhancement:favorite-result', { requestId, listingId: ref.listingId, active: false, error: message.slice(0, 300) })
      }).finally(() => {
        if (favoriteOperations.get(operationKey) === operation) favoriteOperations.delete(operationKey)
      })
      favoriteOperations.set(operationKey, operation)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      if (!event.sender.isDestroyed() && listingId) {
        event.sender.send('market-enhancement:favorite-result', { listingId, active: false, error: message.slice(0, 300) })
      }
    }
  })

  ipcMain.handle('market:list-library', async (event, value: unknown) => {
    requireMainWindowSender(event)
    const input = value && typeof value === 'object' ? value as Partial<EquipmentLibraryFilter> : {}
    const filter: EquipmentLibraryFilter = {}
    if (input.realm === 'cn' || input.realm === 'global') filter.realm = input.realm
    if (typeof input.query === 'string') filter.query = input.query.slice(0, 200)
    if (typeof input.includeArchived === 'boolean') filter.includeArchived = input.includeArchived
    if (input.collectionRoot === 'market' || input.collectionRoot === 'build' || input.collectionRoot === 'custom') filter.collectionRoot = input.collectionRoot
    if ('folderId' in input) filter.folderId = input.folderId == null ? null : validateShortString(input.folderId, 'folder ID', 128)
    if (['all', 'market-favorite', 'pob-import', 'equipment-favorite', 'price-check', 'manual'].includes(String(input.sourceKind))) {
      filter.sourceKind = input.sourceKind
    }
    const entries = equipmentLibrary.list(filter)
    if (input.includeAffixTiers === true && entries.some(hasMissingFavoriteAffixTiers)) {
      const data = await getFilterStatData('en').catch(() => undefined)
      if (data?.scopes) addMissingFavoriteAffixTiers(entries, data.scopes, data.entries)
    }
    return entries
  })
  ipcMain.handle('market:get-sidebar', (event) => {
    requireMainWindowSender(event)
    return equipmentLibrary.sidebarSnapshot()
  })
  ipcMain.handle('market:create-folder', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object') throw new Error('Invalid folder request')
    const input = value as Partial<EquipmentLibraryFolderInput>
    if (input.scope !== 'items' && input.scope !== 'searches') throw new Error('Invalid folder scope')
    const folder = equipmentLibrary.createFolder({
      scope: input.scope,
      ...(input.scope === 'items' ? { collectionRoot: validateCollectionRoot(input.collectionRoot) } : {}),
      name: validateShortString(input.name, 'folder name', 120),
      ...(typeof input.parentId === 'string' ? { parentId: validateShortString(input.parentId, 'parent folder ID', 128) } : {}),
    })
    notifyLibraryChanged()
    return folder
  })
  ipcMain.handle('market:update-folder', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object') throw new Error('Invalid folder update')
    const input = value as Partial<EquipmentLibraryFolderPatch>
    const patch: EquipmentLibraryFolderPatch = { id: validateShortString(input.id, 'folder ID', 128) }
    if ('name' in input) patch.name = validateShortString(input.name, 'folder name', 120)
    if ('parentId' in input) patch.parentId = input.parentId == null ? null : validateShortString(input.parentId, 'parent folder ID', 128)
    if ('beforeId' in input) patch.beforeId = input.beforeId == null ? null : validateShortString(input.beforeId, 'sibling folder ID', 128)
    if (typeof input.expanded === 'boolean') patch.expanded = input.expanded
    const folder = equipmentLibrary.updateFolder(patch)
    notifyLibraryChanged()
    return folder
  })
  ipcMain.handle('market:delete-folder', (event, value: unknown) => {
    requireMainWindowSender(event)
    const deleted = equipmentLibrary.deleteFolder(validateShortString(value, 'folder ID', 128))
    if (deleted) notifyLibraryChanged()
    return deleted
  })
  ipcMain.handle('market:select-folder', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object') throw new Error('Invalid folder selection')
    const input = value as { scope?: unknown; folderId?: unknown }
    if (input.scope !== 'items' && input.scope !== 'searches') throw new Error('Invalid folder scope')
    const folderId = input.folderId == null ? undefined : validateShortString(input.folderId, 'folder ID', 128)
    const snapshot = equipmentLibrary.selectFolder(input.scope as LibraryTreeScope, folderId)
    notifyLibraryChanged()
    return snapshot
  })
  ipcMain.handle('market:save-search', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object') throw new Error('Invalid saved search')
    const input = value as Partial<SavedMarketSearchInput>
    const reference = marketViewManager?.getCurrentSearch()
    if (!reference) throw new Error('The current page is not a valid official trade search')
    const search = equipmentLibrary.saveSearch({
      ...reference,
      name: validateShortString(input.name, 'search name', 160),
      ...(typeof input.note === 'string' && input.note.trim() ? { note: input.note.slice(0, 4_000) } : {}),
      ...(typeof input.folderId === 'string' ? { folderId: validateShortString(input.folderId, 'folder ID', 128) } : {}),
    })
    notifyLibraryChanged()
    return search
  })
  ipcMain.handle('market:replace-search-current', (event, value: unknown) => {
    requireMainWindowSender(event)
    const id = validateShortString(value, 'saved search ID', 128)
    const current = marketViewManager?.getCurrentSearch()
    if (!current) throw new Error('The current page is not a valid official trade search')
    const existing = equipmentLibrary.getSearch(id)
    if (!existing) throw new Error('Saved search not found')
    const search = equipmentLibrary.replaceSearchReference(id, { ...current, name: existing.name, note: existing.note, folderId: existing.folderId })
    notifyLibraryChanged()
    return search
  })
  ipcMain.handle('market:recover-search', async (event, value: unknown) => {
    requireMainWindowSender(event)
    const id = validateShortString(value, 'saved search ID', 128)
    const existing = equipmentLibrary.getSearch(id)
    if (!existing || !existing.querySnapshot || !tradeProvider) throw new Error('This saved search cannot be recovered automatically')
    const recreated = await tradeProvider.recreateSearch(existing.realm, existing.leagueId, existing.querySnapshot.body)
    const current = marketViewManager?.getCurrentSearch()
    const reference = current?.searchCode === recreated.searchId && current.realm === existing.realm
      ? current
      : {
          realm: existing.realm,
          leagueId: existing.leagueId,
          searchCode: recreated.searchId,
          canonicalUrl: recreated.url,
          captureSource: existing.querySnapshot.source,
          querySnapshot: existing.querySnapshot,
        } as const
    const search = equipmentLibrary.replaceSearchReference(id, { ...reference, name: existing.name, note: existing.note, folderId: existing.folderId })
    notifyLibraryChanged()
    return search
  })
  ipcMain.handle('market:update-search', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object') throw new Error('Invalid saved search update')
    const input = value as Partial<SavedMarketSearchPatch>
    const patch: SavedMarketSearchPatch = { id: validateShortString(input.id, 'saved search ID', 128) }
    if ('name' in input) patch.name = validateShortString(input.name, 'search name', 160)
    if ('note' in input) patch.note = typeof input.note === 'string' ? input.note.slice(0, 4_000) : ''
    if ('folderId' in input) patch.folderId = input.folderId == null ? null : validateShortString(input.folderId, 'folder ID', 128)
    if ('beforeId' in input) patch.beforeId = input.beforeId == null ? null : validateShortString(input.beforeId, 'saved search sort target', 128)
    const search = equipmentLibrary.updateSearch(patch)
    notifyLibraryChanged()
    return search
  })
  ipcMain.handle('market:delete-search', (event, value: unknown) => {
    requireMainWindowSender(event)
    const deleted = equipmentLibrary.deleteSearch(validateShortString(value, 'saved search ID', 128))
    if (deleted) notifyLibraryChanged()
    return deleted
  })
  ipcMain.handle('market:open-search', (event, value: unknown) => {
    requireMainWindowSender(event)
    const search = equipmentLibrary.getSearch(validateShortString(value, 'saved search ID', 128))
    if (!search || !marketViewManager) throw new Error('Saved search not found')
    if (search.validity === 'invalid') throw new Error('This saved search is invalid and must be updated')
    marketViewManager.openSource(search.realm, search.canonicalUrl)
  })
  ipcMain.handle('market:visit-hideout', async (event, value: unknown) => {
    requireMainWindowSender(event)
    const entry = equipmentLibrary.get(validateShortString(value, 'library entry ID', 128))
    const source = entry?.sources.find((candidate) => candidate.kind === 'market-favorite')
    if (!source || !marketViewManager) throw new Error('Market listing source not found')
    return marketViewManager.visitHideout({
      realm: source.realm, listingId: source.listingId, queryId: source.queryId, sourceUrl: source.sourceUrl,
    })
  })
  ipcMain.handle('market:update-library', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object') throw new Error('Invalid equipment library metadata')
    const input = value as Partial<EquipmentLibraryMetadataPatch>
    const patch: EquipmentLibraryMetadataPatch = { id: validateShortString(input.id, 'library entry ID', 128) }
    if ('collectionRoot' in input) patch.collectionRoot = validateCollectionRoot(input.collectionRoot)
    if ('folderId' in input) patch.folderId = input.folderId == null ? null : validateShortString(input.folderId, 'folder ID', 128)
    if ('folder' in input) patch.folder = typeof input.folder === 'string' ? input.folder.slice(0, 120) : ''
    if ('note' in input) patch.note = typeof input.note === 'string' ? input.note.slice(0, 4_000) : ''
    if ('tags' in input) patch.tags = Array.isArray(input.tags)
      ? input.tags.filter((tag): tag is string => typeof tag === 'string').slice(0, 32).map((tag) => tag.slice(0, 64))
      : []
    if (typeof input.archived === 'boolean') patch.archived = input.archived
    const entry = equipmentLibrary.updateMetadata(patch)
    notifyLibraryChanged()
    return entry
  })
  ipcMain.handle('market:move-library', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object') throw new Error('Invalid equipment library move')
    const input = value as Partial<EquipmentLibraryMoveInput>
    if (!Array.isArray(input.entryIds) || !input.entryIds.length || input.entryIds.length > 5_000) throw new Error('Invalid equipment library entry IDs')
    const entryIds = input.entryIds.map((id) => validateShortString(id, 'library entry ID', 128))
    const targetFolderId = input.targetFolderId == null ? undefined : validateShortString(input.targetFolderId, 'folder ID', 128)
    const result = equipmentLibrary.moveEquipment({ entryIds, ...(targetFolderId ? { targetFolderId } : {}) })
    notifyLibraryChanged()
    return result
  })
  ipcMain.handle('market:delete-library', (event, value: unknown) => {
    requireMainWindowSender(event)
    const deleted = equipmentLibrary.delete(validateShortString(value, 'library entry ID', 128))
    if (deleted) notifyLibraryChanged()
    return deleted
  })
  ipcMain.handle('market:delete-libraries', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!Array.isArray(value) || value.length > 5_000) throw new Error('Invalid equipment library entry IDs')
    const ids = value.map((id) => validateShortString(id, 'library entry ID', 128))
    const deleted = equipmentLibrary.deleteMany(ids)
    if (deleted) notifyLibraryChanged()
    return deleted
  })
  ipcMain.handle('market:remove-library-source', (event, value: unknown) => {
    requireMainWindowSender(event)
    const result = equipmentLibrary.removeSource(validateShortString(value, 'library source key', 512))
    if (result.entry || result.removedEntryId) notifyLibraryChanged()
    return result
  })
  ipcMain.handle('market:open-library-source', (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object') throw new Error('Invalid library source request')
    const input = value as { entryId?: unknown; sourceKey?: unknown }
    const entry = equipmentLibrary.get(validateShortString(input.entryId, 'library entry ID', 128))
    const sourceKey = validateShortString(input.sourceKey, 'library source key', 512)
    const source = entry?.sources.find((candidate) => candidate.sourceKey === sourceKey)
    if (!source) throw new Error('Equipment library source not found')
    if (source.kind === 'market-favorite') {
      if (!marketViewManager) throw new Error('Market browser is unavailable')
      marketViewManager.openSource(source.realm, source.sourceUrl)
      return { kind: source.kind }
    }
    return { kind: source.kind }
  })
  ipcMain.handle('market:save-equipment-item', async (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object' || JSON.stringify(value).length > 500_000) {
      throw new Error('Invalid equipment library item')
    }
    const input = value as EquipmentLibraryItemInput
    if (typeof input.raw !== 'string' || !input.raw.trim()) throw new Error('Invalid PoB item raw')
    const now = new Date().toISOString()
    let source: EquipmentLibrarySource
    if (input.source?.kind === 'equipment-favorite') {
      const buildId = validateShortString(input.source.buildId, 'build ID', 128)
      const equipmentSetId = validateShortString(input.source.equipmentSetId, 'equipment set ID', 128)
      const itemId = validateShortString(input.source.itemId, 'item ID', 128)
      source = { ...input.source, buildId, equipmentSetId, itemId, sourceKey: equipmentSourceKey(buildId, equipmentSetId, itemId), capturedAt: now, updatedAt: now }
    } else if (input.source?.kind === 'pob-import') {
      const buildId = validateShortString(input.source.buildId, 'build ID', 128)
      const pobItemId = validateShortString(input.source.pobItemId, 'PoB item ID', 128)
      source = { ...input.source, buildId, pobItemId, sourceKey: pobSourceKey(buildId, pobItemId), capturedAt: now, updatedAt: now }
    } else if (input.source?.kind === 'manual') {
      source = { kind: 'manual' as const, sourceKey: `manual:${randomUUID()}`, capturedAt: now, updatedAt: now }
    } else {
      throw new Error('Invalid equipment library source')
    }
    // Manual entries may come directly from the game's localized clipboard.
    // Normalize those through the same data-driven converter used by the
    // price checker, while leaving canonical PoB Raw untouched.
    const parsedInput: GameClipboardParseResult = looksLikeGameClipboardItem(input.raw)
      ? parseGameClipboardItem(input.raw)
      : translatePobRawForPriceCheck(input.raw)
    const normalized = await pobItemBridge.normalize(
      parsedInput.raw,
      parsedInput.evidence?.itemClass
        ? { itemClass: parsedInput.evidence.itemClass }
        : {},
    )
    if (parsedInput.evidence) normalized.item.parseEvidence = parsedInput.evidence
    applyXiletradeParseEvidence(normalized.view, parsedInput.evidence)
    normalized.item.itemClass = normalized.view.itemClass
    normalized.item.itemClassOrigin = normalized.view.itemClassOrigin
    normalized.item.tradeCategory = normalized.view.tradeCategory
    normalized.view.iconUrl = input.iconUrl || itemIcons.resolve(normalized.view.rarity, normalized.view.name, normalized.view.baseType)
    let localized = input.localized
    let localizedModifiers: string[] | undefined
    if (input.source?.kind === 'manual' && !localized) {
      const parsedLocale = parsedInput.evidence?.locale || 'zh-CN'
      const localizedName = usableLocalizedText(parsedInput.localized?.name) || usableLocalizedText(itemTranslations.toChinese(normalized.view.name))
      const localizedBaseType = usableLocalizedText(parsedInput.localized?.baseType) || usableLocalizedText(itemTranslations.toChinese(normalized.view.baseType))
      if (localizedName || localizedBaseType) {
        localized = { [parsedLocale]: { name: localizedName || normalized.view.name, baseType: localizedBaseType || normalized.view.baseType } }
      }
      const translatedModifiers = normalized.view.modifiers.map((modifier) => {
        const evidence = parsedInput.evidence?.modifiers.find((candidate) => candidate.canonicalText === modifier.text)
        return usableLocalizedText(evidence?.original.displayText)
          || (parsedLocale === 'zh-CN' ? usableLocalizedText(itemTranslations.statToChinese(modifier.text)) : undefined)
      })
      localizedModifiers = translatedModifiers.some(Boolean)
        ? normalized.view.modifiers.map((modifier, index) => translatedModifiers[index] || modifier.text)
        : undefined
      normalized.view.modifiers.forEach((modifier, index) => {
        const evidence = parsedInput.evidence?.modifiers.find((candidate) => candidate.canonicalText === modifier.text)
        const translated = usableLocalizedText(evidence?.original.displayText) || localizedModifiers?.[index]
        if (translated && translated !== modifier.text) modifier.localized = { ...modifier.localized, [evidence?.original.locale ?? parsedLocale]: translated }
      })
    }
    const parsedCanonicalTexts = new Set(normalized.view.modifiers.map((modifier) => modifier.text))
    for (const evidence of parsedInput.evidence?.modifiers || []) {
      const projectedLines = evidence.canonicalText?.split('\n').map((line) => line.trim()).filter(Boolean) || []
      if (evidence.canonicalText && (parsedCanonicalTexts.has(evidence.canonicalText) || projectedLines.some((line) => parsedCanonicalTexts.has(line)))) continue
      normalized.view.modifiers.push({
        id: `unsupported-${evidence.displayOrder}`,
        displayOrder: normalized.view.modifiers.length,
        group: evidence.group,
        sourceTags: evidence.sourceTags,
        text: evidence.canonicalText || evidence.original.displayText,
        unsupported: true,
        localized: { [evidence.original.locale]: evidence.original.displayText },
        tradeStatIds: evidence.queryStatId ? [evidence.queryStatId] : evidence.candidateStatIds,
        ...parsedTradeValue(evidence),
      })
    }
    normalized.view.localized = localized
    const displayLocale = localized && Object.keys(localized)[0] as keyof NonNullable<typeof localized> | undefined
    const localizedDisplay = displayLocale ? localized?.[displayLocale] : undefined
    source.display = {
      locale: displayLocale || 'en',
      name: localizedDisplay?.name || normalized.view.name,
      baseType: localizedDisplay?.baseType || normalized.view.baseType,
      iconUrl: normalized.view.iconUrl,
      ...(localizedModifiers ? { modifiers: localizedModifiers } : {}),
    }
    const collectionRoot = input.collectionRoot == null ? undefined : validateCollectionRoot(input.collectionRoot)
    const folderId = input.folderId == null ? undefined : validateShortString(input.folderId, 'folder ID', 128)
    const entry = equipmentLibrary.upsert(normalized, source, { collectionRoot, folderId })
    notifyLibraryChanged()
    return entry
  })
  ipcMain.handle('market:search-equipment', async (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object' || JSON.stringify(value).length > 500_000) {
      throw new Error('Invalid equipment search request')
    }
    const input = value as Partial<EquipmentTradeSearchRequest>
    if (input.realm !== 'cn' && input.realm !== 'global') throw new Error('Invalid market realm')
    if (typeof input.raw !== 'string' || !input.raw.trim()) throw new Error('Invalid PoB item raw')
    if (!tradeProvider || !marketViewManager) throw new Error('Trade provider is unavailable')
    const requestedLeague = typeof input.leagueId === 'string' && input.leagueId.trim()
      ? validateShortString(input.leagueId, 'trade league', 128)
      : undefined
    const leagueId = requestedLeague || (await tradeProvider.leagues(input.realm))[0]?.id
    if (!leagueId) throw new Error('No active trade league is available')
    try {
      const normalized = await pobItemBridge.normalize(input.raw)
      const criteria = input.criteria == null ? undefined : validatePriceCheckCriteria(input.criteria)
      const result = await tradeProvider.search(input.realm, leagueId, canonicalToLegacySnapshot(normalized, normalized.view, input.realm), criteria)
      marketViewManager.openSource(input.realm, result.url)
      const { resolvedItem: _resolvedItem, listingIds: _listingIds, listingReferences: _listingReferences, ...response } = result
      return response
    } catch (error) {
      console.error(`[Market search] equipment failed realm=${input.realm} league=${leagueId}`, error)
      throw error
    }
  })
  ipcMain.handle('market:search-library', async (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object') throw new Error('Invalid equipment library search request')
    const input = value as { entryId?: unknown; realm?: unknown; leagueId?: unknown }
    const realm = input.realm
    if (realm !== 'cn' && realm !== 'global') throw new Error('Invalid market realm')
    const entry = equipmentLibrary.get(validateShortString(input.entryId, 'library entry ID', 128))
    if (!entry) throw new Error('Equipment library entry not found')
    const leagueId = validateShortString(input.leagueId, 'trade league', 128)
    if (!tradeProvider || !marketViewManager) throw new Error('Trade provider is unavailable')
    try {
      const legacyItem = canonicalToLegacySnapshot(
        { item: entry.item, view: entry.view },
        { ...entry.view, iconUrl: entry.view.iconUrl, localized: entry.view.localized },
        realm,
      )
      const criteria = (input as { criteria?: unknown }).criteria == null ? undefined : validatePriceCheckCriteria((input as { criteria?: unknown }).criteria)
      const result = await tradeProvider.search(realm, leagueId, legacyItem, criteria)
      marketViewManager.openSource(realm, result.url)
      const { resolvedItem: _resolvedItem, listingIds: _listingIds, listingReferences: _listingReferences, ...response } = result
      return response
    } catch (error) {
      console.error(`[Market search] library failed realm=${realm} league=${leagueId} entry=${entry.id}`, error)
      throw error
    }
  })
  ipcMain.handle('market:prepare-price-check', async (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object' || JSON.stringify(value).length > 500_000) throw new Error('Invalid price check request')
    const input = value as Partial<TradePriceCheckPrepareRequest>
    if (input.realm !== 'cn' && input.realm !== 'global') throw new Error('Invalid market realm')
    if (!tradeProvider) throw new Error('Trade provider is unavailable')
    const item = await priceCheckSnapshot(input as TradePriceCheckPrepareRequest)
    return (await tradeProvider.prepare(input.realm, item)).draft
  })
  ipcMain.handle('market:run-price-check', async (event, value: unknown) => {
    requireMainWindowSender(event)
    if (!value || typeof value !== 'object' || JSON.stringify(value).length > 500_000) throw new Error('Invalid price check request')
    const input = value as Partial<TradePriceCheckSearchRequest>
    if (input.realm !== 'cn' && input.realm !== 'global') throw new Error('Invalid market realm')
    if (!tradeProvider || !marketViewManager) throw new Error('Trade provider is unavailable')
    const leagueId = validateShortString(input.leagueId, 'trade league', 128)
    const criteria = validatePriceCheckCriteria(input.criteria)
    const item = await priceCheckSnapshot(input as TradePriceCheckSearchRequest)
    const result = await tradeProvider.search(input.realm, leagueId, item, criteria)
    const { resolvedItem: _resolvedItem, listingIds, listingReferences, ...response } = result
    if (input.previewListings === true) {
      const references = listingReferences?.length
        ? listingReferences
        : listingIds.map((listingId) => ({ listingId, queryId: result.searchId }))
      if (!references.length) return response.total === 0 ? { ...response, preview: [] } : response
      try {
        const referencesByQuery = new Map<string, string[]>()
        for (const reference of references) {
          const ids = referencesByQuery.get(reference.queryId) || []
          if (!ids.includes(reference.listingId)) ids.push(reference.listingId)
          referencesByQuery.set(reference.queryId, ids)
        }
        const previews = []
        const contextReferences: TradeSearchListingReference[] = []
        for (const [queryId, ids] of referencesByQuery) {
          for (let offset = 0; offset < ids.length; offset += MAX_PRICE_CHECK_FETCH_BATCH) {
            const batch = ids.slice(offset, offset + MAX_PRICE_CHECK_FETCH_BATCH)
            const payload = await marketViewManager.fetchListings(input.realm, batch, queryId)
            const batchPreviews = tradeListingPreviews(payload)
            previews.push(...batchPreviews)
            const previewIds = new Set(batchPreviews.map((preview) => preview.id))
            for (const listingId of batch) {
              if (previewIds.has(listingId)) contextReferences.push({ listingId, queryId })
            }
          }
        }
        const priceCheckContextId = createPriceCheckHideoutContext(input.realm, result.url, contextReferences)
        return {
          ...response,
          preview: previews,
          ...(priceCheckContextId ? { priceCheckContextId } : {}),
        }
      } catch {
        return response
      }
    }
    marketViewManager.openSource(input.realm, result.url)
    if (input.openInTradeCenter === true && !event.sender.isDestroyed()) {
      event.sender.send('market:open-trade-center')
    }
    return response
  })
  ipcMain.handle('market:visit-price-check-hideout', async (event, contextValue: unknown, listingValue: unknown) => {
    requireMainWindowSender(event)
    const contextId = validateShortString(contextValue, 'price check context ID', 128)
    const listingId = validateShortString(listingValue, 'listing ID', 128)
    prunePriceCheckHideoutContexts()
    const context = priceCheckHideoutContexts.get(contextId)
    const queryId = context?.listings.get(listingId)
    if (!context || !queryId || context.expiresAt <= Date.now()) {
      priceCheckHideoutContexts.delete(contextId)
      throw new Error('Price check listing has expired')
    }
    if (!marketViewManager) throw new Error('Market view is unavailable')
    return marketViewManager.visitHideout({
      realm: context.realm,
      listingId,
      queryId,
      sourceUrl: context.sourceUrl,
    })
  })
  ipcMain.handle('market:open-price-check-search', (event, realm: unknown, url: unknown) => {
    requireMainWindowSender(event)
    if (realm !== 'cn' && realm !== 'global') throw new Error('Invalid market realm')
    const search = parseOfficialSearchUrl(validateShortString(url, 'trade search URL', MAX_SEARCH_CODE_LENGTH + 2_048), realm)
    if (!search) throw new Error('Invalid trade search URL')
    if (!marketViewManager) throw new Error('Market view is unavailable')
    marketViewManager.openSource(realm, search.canonicalUrl)
    event.sender.send('market:open-trade-center')
  })
  ipcMain.handle('market:list-leagues', async (event, value: unknown) => {
    requireMainWindowSender(event)
    if (value !== 'cn' && value !== 'global') throw new Error('Invalid market realm')
    if (!tradeProvider) throw new Error('Trade provider is unavailable')
    return tradeProvider.leagues(value)
  })

  ipcMain.handle('pob2:lua-init', () => pobLuaService.initialize())
  const isAgentMainSender = (event: IpcMainEvent | IpcMainInvokeEvent) => Boolean(
    mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents && event.senderFrame === mainWindow.webContents.mainFrame,
  )
  const requireAgentMainSender = (event: IpcMainInvokeEvent) => {
    if (!isAgentMainSender(event)) throw new Error('Unauthorized assistant request')
  }
  const requireAgentQuickSender = (event: IpcMainInvokeEvent) => {
    if (!agentQuickWindow.owns(event)) throw new Error('Unauthorized quick question request')
  }
  ipcMain.handle('agent:recognize-image',(event,data)=>{requireAgentMainSender(event);return recognizeScreenshot(data)})
  ipcMain.handle('agent:grant-client',(event,name,build)=>{
    requireAgentMainSender(event)
    if(!workspaceEnabled)throw new Error('Workspace disabled')
    return agentMcp.grant(name,build?parseAgentQuestion({text:'snapshot',build}).build:undefined)
  })
  ipcMain.handle('agent:clients',event=>{requireAgentMainSender(event);return agentMcp.list()})
  ipcMain.handle('agent:revoke-client',(event,id)=>{requireAgentMainSender(event);agentMcp.revoke(id)})
  const localizeKnowledge=createKnowledgeLocale(path.join(userDataPath,'agent','knowledge-i18n'),()=>agentSettings.getModelProvider())
  ipcMain.handle('agent:localize-knowledge',(event,input,mode)=>{
    requireAgentMainSender(event)
    if(!workspaceEnabled && mode!=='cache')return {error:'unavailable'}
    return localizeKnowledge(input,mode)
  })
  agentSettings.start()
  ipcMain.handle('agent:get-settings', (event) => {
    requireAgentMainSender(event)
    return agentSettings.get()
  })
  ipcMain.handle('agent:save-shortcut', (event, value: unknown) => {
    requireAgentMainSender(event)
    return agentSettings.saveShortcut(value)
  })
  ipcMain.handle('agent:save-model', (event, value: unknown) => {
    requireAgentMainSender(event)
    return agentSettings.saveModel(value)
  })
  ipcMain.handle('agent:test-model', (event, value: unknown) => {
    requireAgentMainSender(event)
    return agentSettings.testModel(value)
  })
  ipcMain.on('agent:update-context', (event, value: { online?:boolean;workspaceEnabled?:boolean;owner?:unknown; language?: unknown; buildName?: unknown; comparisonSlots?: unknown } | undefined) => {
    if (!isAgentMainSender(event) || !isUiLanguage(value?.language)) return
    if(value.owner!==undefined&&(typeof value.owner!=='string'||!value.owner||value.owner.length>256))return
    workspaceEnabled=value.workspaceEnabled!==false
    agentService.setWorkspaceEnabled(workspaceEnabled)
    if(!workspaceEnabled){
      agentMcp.clear()
      for(const finish of catalogRequests.values())finish({items:[],error:'catalog_unavailable'})
    }
    setAgentOwner(typeof value.owner==='string'?value.owner:'')
    const buildName = typeof value?.buildName === 'string' ? value.buildName.slice(0, 256) : undefined
    const comparisonSlots = Array.isArray(value.comparisonSlots) ? value.comparisonSlots.slice(0, 96).filter((slot): slot is string => typeof slot === 'string' && slot.length <= 120) : undefined
    agentQuickWindow.updateContext({ buildName, comparisonSlots, language: value.language, online:value.online!==false })
  })
  ipcMain.on('agent:knowledge-result', (event, id: unknown, value: CatalogAnswer) => {
    if (!isAgentMainSender(event) || typeof id !== 'string' || !catalogRequests.has(id)) return
    if (!Array.isArray(value?.items) || value.items.length > 12 || JSON.stringify(value).length > 32000) return
    catalogRequests.get(id)?.(value)
  })
  ipcMain.on('agent:snapshot', (event, id: unknown, build: unknown) => {
    if (!isAgentMainSender(event)) return
    try { agentQuickWindow.acceptSnapshot(id, parseAgentQuestion({ text: 'EHP', build }).build) } catch { agentQuickWindow.acceptSnapshot(id) }
  })
  ipcMain.handle('agent:quick-context', (event) => {
    requireAgentQuickSender(event)
    return agentQuickWindow.context
  })
  ipcMain.handle('agent:quick-ask', async (event, text: unknown, itemTexts: unknown, comparisonSlot: unknown, comparisonCode: unknown, gameOnly: unknown) => {
    requireAgentQuickSender(event)
    const { sessionId } = agentService.getConversation()
    const build = mainWindow && gameOnly !== true ? await agentQuickWindow.requestSnapshot(mainWindow) : undefined
    if (sessionId !== agentService.getConversation().sessionId) throw new Error('Assistant session changed')
    requireAgentQuickSender(event)
    const question = parseAgentQuestion({ text, itemTexts, comparisonSlot, comparisonCode, build,
      policy: {mode:'fast', online:agentQuickWindow.context.online===true, library:false, history:false, goal:'balanced', budget:0, currency:'divine'} })
    agentService.ask(question, agentQuickWindow.context.language)
  })
  ipcMain.handle('agent:quick-close', (event) => {
    requireAgentQuickSender(event)
    const pid = agentQuickWindow.returnGamePid
    agentQuickWindow.close()
    const state = gameWindowService?.getState()
    if (pid && state && 'pid' in state && state.pid === pid) gameWindowService?.focusGame()
  })
  ipcMain.handle('agent:quick-open-panel', (event) => {
    requireAgentQuickSender(event)
    const window = mainWindow
    if (!window || window.isDestroyed()) return
    agentQuickWindow.close()
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    window.webContents.send('agent:open-panel')
  })
  ipcMain.handle('agent:get-conversation', (event) => {
    if (!agentQuickWindow.owns(event)) requireAgentMainSender(event)
    return agentService.getConversation()
  })
  ipcMain.handle('agent:new-conversation', (event,localSessions:unknown) => {
    if (!agentQuickWindow.owns(event)) requireAgentMainSender(event)
    const retained=Array.isArray(localSessions)&&!agentQuickWindow.owns(event)?localSessions.filter(id=>typeof id==='string').slice(0,100):[]
    agentService.newConversation(retained)
  })
  ipcMain.handle('agent:switch-conversation', (event, id: unknown) => {
    if (!agentQuickWindow.owns(event)) requireAgentMainSender(event)
    if (typeof id !== 'string' || id.length > 64) throw new Error('Invalid assistant session')
    agentService.switchConversation(id)
  })
  ipcMain.handle('agent:clear-conversation', (event, id: unknown, nextId?: unknown) => {
    if (!agentQuickWindow.owns(event)) requireAgentMainSender(event)
    if (typeof id !== 'string' || id.length > 64) throw new Error('Invalid assistant session')
    if (nextId !== undefined && (typeof nextId !== 'string' || nextId.length > 64)) throw new Error('Invalid assistant session')
    agentService.clearConversation(id, nextId)
  })
  ipcMain.handle('agent:preview',(event,value:unknown)=>{
    requireAgentMainSender(event)
    const preview=agentService.preview(parseAgentQuestion(value))
    const base=agentSettings.get().model.baseUrl
    if(preview.kind==='local'||!base)return preview
    const url=new URL(base)
    return {...preview,host:url.host,plain:url.protocol==='http:'&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname)}
  })
  ipcMain.handle('agent:ask', (event, value: unknown, signature?:unknown) => {
    requireAgentMainSender(event)
    const question=parseAgentQuestion(value)
    if(signature!==undefined&&agentService.preview(question).signature!==signature)throw new Error('Assistant preview expired')
    agentService.ask(question, agentQuickWindow.context.language)
  })
  const gearJobs=new Map<string,AbortController>()
  ipcMain.on('agent:stop-quote',(event,id:string)=>{
    requireAgentMainSender(event)
    gearJobs.get(id)?.abort()
  })
  ipcMain.handle('agent:quote-gear',async(event,id:string,base:string,unique:string,max:number)=>{
    requireAgentMainSender(event)
    if(typeof id!=='string'||!/^[\da-f-]{36}$/i.test(id)||gearJobs.size||!base||
      ![base,unique].every(v=>typeof v==='string'&&/^[a-zA-Z0-9 '’.,()-]{0,100}$/.test(v))||
      !Number.isFinite(max)||max<=0||max>100000)throw Error('请检查名称、预算，或等待当前查询完成')
    const realm=defaultRealm
    const local=(name:string)=>realm==='cn'&&name?getItemTranslationIndex('zh-rCN').toChinese(name)||name:name
    const job=new AbortController()
    const owner=agentOwner
    gearJobs.set(id,job)
    const timer=setTimeout(()=>job.abort(),30000)
    try{
      const result=await searchAgentOffers(realm,{base:local(base),unique:local(unique),category:'',maxPrice:max,currency:'divine',fire:false},job.signal)
      job.signal.throwIfAborted()
      if(owner!==agentOwner||realm!==defaultRealm)throw Error('账号或区服已切换')
      return {...result,realm}
    }finally{clearTimeout(timer);gearJobs.delete(id)}
  })
  ipcMain.handle('agent:open-source', (event, value: unknown) => {
    if (!agentQuickWindow.owns(event)) requireAgentMainSender(event)
    if (typeof value !== 'string' || !value.startsWith('https://') || !agentService.hasSource(value)) throw new Error('Unknown assistant source')
    return shell.openExternal(value)
  })
  ipcMain.handle('agent:cancel', (event, id: unknown) => {
    if (!agentQuickWindow.owns(event)) requireAgentMainSender(event)
    if (typeof id !== 'string' || id.length > 64) throw new Error('Invalid assistant task')
    agentService.cancel(id)
  })
  const labTrials = new Map<string, AbortController>()
  ipcMain.on('agent:cancel-trial', (event, id: unknown) => {
    if (typeof id === 'string' && id.length === 36) labTrials.get(event.sender.id + '/' + id)?.abort()
  })
  ipcMain.handle('pob2:lua-calculate', (_event, value: unknown) => {
    if (!value || typeof value !== 'object' || typeof (value as { xml?: unknown }).xml !== 'string') {
      throw new Error('Invalid PoB Lua calculation payload')
    }
    const payload = value as {
      xml: string
      agentTrial?:boolean
      trialId?:string
      configOverrides?:Record<string,boolean|number|string>
      skillGroupId?: string
      calcMode?: 'UNBUFFED' | 'BUFFED' | 'COMBAT' | 'EFFECTIVE'
      activeSkillIndex?: number
      statSetIndex?: number
      actor?: 'auto' | 'player' | 'minion'
      minionSkillIndex?: number
      minionStatSetIndex?: number
    }
    const xml = payload.xml
    if (!xml || xml.length > 10_000_000) throw new Error('Invalid PoB build XML')
    if (payload.calcMode && !['UNBUFFED', 'BUFFED', 'COMBAT', 'EFFECTIVE'].includes(payload.calcMode)) {
      throw new Error('Invalid PoB calculation mode')
    }
    if (payload.actor && !['auto', 'player', 'minion'].includes(payload.actor)) {
      throw new Error('Invalid PoB calculation actor')
    }
    if(payload.agentTrial===true){
      requireAgentMainSender(_event)
      const {trialId,agentTrial,...input} = payload
      if (typeof trialId !== 'string' || !/^[a-f0-9-]{36}$/i.test(trialId)) throw new Error('Invalid trial ID')
      const key = _event.sender.id + '/' + trialId
      if (labTrials.has(key)) throw new Error('Duplicate trial')
      const controller = new AbortController()
      labTrials.set(key, controller)
      const cancel = () => controller.abort()
      const sender = _event.sender
      sender.once('destroyed', cancel)
      return agentTrials({...input,xml,characterOnly:false,configOverrides:payload.configOverrides||{}},controller.signal)
        .finally(() => {
          sender.off('destroyed', cancel)
          labTrials.delete(key)
        })
    }
    return pobLuaService.calculate(payload)
  })
  ipcMain.handle('pob2:lua-calculate-batch', (_event, value: unknown) => {
    if (!value || typeof value !== 'object') throw new Error('Invalid PoB Lua attribute probe batch payload')
    const payload = value as { xml?: unknown; jobs?: unknown }
    if (typeof payload.xml !== 'string' || !payload.xml || payload.xml.length > 10_000_000) {
      throw new Error('Invalid PoB build XML')
    }
    if (!Array.isArray(payload.jobs) || payload.jobs.length > 100) {
      throw new Error('Invalid attribute probe batch jobs')
    }
    if (payload.jobs.some((job) => {
      if (!job || typeof job !== 'object') return true
      const entry = job as { id?: unknown; configOverrides?: unknown }
      return typeof entry.id !== 'string'
        || !entry.id
        || !entry.configOverrides
        || typeof entry.configOverrides !== 'object'
        || Array.isArray(entry.configOverrides)
    })) {
      throw new Error('Invalid attribute probe batch job')
    }
    return pobLuaService.calculateAttributeProbeBatch(payload as import('../src/types/calc.js').AttributeProbeBatchInput)
  })
  ipcMain.handle('pob2:lua-rank-skills', (_event, value: unknown) => {
    if (!value || typeof value !== 'object') throw new Error('Invalid PoB Lua skill ranking payload')
    const payload = value as { xml?: unknown; groupIds?: unknown; configOverrides?: unknown }
    if (typeof payload.xml !== 'string' || !payload.xml || payload.xml.length > 10_000_000) {
      throw new Error('Invalid PoB build XML')
    }
    if (!Array.isArray(payload.groupIds) || payload.groupIds.length > 100
      || payload.groupIds.some((id) => typeof id !== 'string' || !/^\d+$/.test(id))) {
      throw new Error('Invalid skill group IDs')
    }
    return pobLuaService.rankSkills(payload as {
      xml: string
      groupIds: string[]
      configOverrides?: Record<string, boolean | number | string>
    })
  })
  ipcMain.handle('pob2:lua-compare-equipment', (_event, value: unknown) => {
    if (!value || typeof value !== 'object') throw new Error('Invalid equipment comparison payload')
    const payload = value as {
      context?: {
        xml?: unknown
        buildRevision?: unknown
        activeItemSetId?: unknown
        activeWeaponSet?: unknown
        configFingerprint?: unknown
        configOverrides?: unknown
        activeSkillContext?: unknown
      }
      candidate?: { raw?: unknown; buildItemId?: unknown; source?: unknown; runeBehavior?: unknown; anointBehavior?: unknown }
      sourceSlotName?: unknown
      slotOnlyTooltips?: unknown
      contextKey?: unknown
    }
    if (!payload.context || typeof payload.context.xml !== 'string' || !payload.context.xml || payload.context.xml.length > 10_000_000) {
      throw new Error('Invalid equipment comparison build XML')
    }
    if (!payload.candidate || typeof payload.candidate.raw !== 'string' || !payload.candidate.raw || payload.candidate.raw.length > 200_000) {
      throw new Error('Invalid equipment comparison item')
    }
    for (const behavior of [payload.candidate.runeBehavior, payload.candidate.anointBehavior]) {
      if (behavior != null && behavior !== 'copy-current' && behavior !== 'keep' && behavior !== 'remove') {
        throw new Error('Invalid equipment comparison augment behavior')
      }
    }
    if (typeof payload.contextKey !== 'string' || !payload.contextKey || payload.contextKey.length > 128) {
      throw new Error('Invalid equipment comparison context')
    }
    if (payload.context.activeWeaponSet !== 1 && payload.context.activeWeaponSet !== 2) {
      throw new Error('Invalid equipment comparison weapon set')
    }
    if (payload.sourceSlotName != null && (typeof payload.sourceSlotName !== 'string' || payload.sourceSlotName.length > 80)) {
      throw new Error('Invalid equipment comparison slot')
    }
    return pobLuaService.compareEquipment(payload as import('../src/equipmentDifference/types.js').EquipmentDifferenceRequest & { contextKey: string })
  })
  ipcMain.handle('pob2:save-game-build', async (_event, value: unknown) => {
    const payload = validateGameBuildPayload(value)
    const result = await dialog.showSaveDialog({
      title: desktopText(uiLanguage, 'Save Game Build Planner File', '保存游戏规划器文件', '儲存遊戲構築規劃器檔案', '게임 빌드 플래너 파일 저장'),
      defaultPath: path.join(getGameBuildPlannerDirectory(), payload.fileName),
      filters: [{ name: 'Path of Exile 2 Build Planner', extensions: ['build'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    writeGameBuildFile(result.filePath, payload.content)
    return { canceled: false, filePath: result.filePath }
  })

  ipcMain.handle('pob2:install-game-build', async (_event, value: unknown) => {
    const payload = validateGameBuildPayload(value)
    const filePath = path.join(getGameBuildPlannerDirectory(), payload.fileName)
    writeGameBuildFile(filePath, payload.content)
    return { canceled: false, filePath }
  })

  ipcMain.on('updater:set-config', (_event, config: { channel?: UpdateChannel; intervalMinutes?: number }) => {
    if (config.channel) updateChannel = config.channel
    if (config.intervalMinutes && config.intervalMinutes >= 10) updateCheckIntervalMinutes = config.intervalMinutes
  })

  setupAutoUpdater(
    () => updateChannel,
    () => updateCheckIntervalMinutes,
  )

  // Warm the native engine without delaying the first window. Missing native
  // resources are expected in browser-only development and use Wasmoon.
  await pobLuaService.initialize()
  try {
    const migration = await equipmentLibrary.migrateLegacy(pobItemBridge)
    if (migration.migrated || migration.unresolved) {
      console.info(`[Equipment library] v1 migration: ${migration.migrated} migrated, ${migration.unresolved} unresolved`)
    }
  } catch (error) {
    console.error('[Equipment library] v1 migration failed; original file was left unchanged', error)
  }
  try {
    const migration = await equipmentLibrary.migrateTradeData(pobItemBridge)
    if (migration.migrated || migration.unresolved) {
      console.info(`[Equipment library] Xiletrade migration: ${migration.migrated} migrated, ${migration.unresolved} unresolved`)
    }
  } catch (error) {
    console.error('[Equipment library] Xiletrade migration failed; existing entries were left unchanged', error)
  }
  try {
    const repaired = await equipmentLibrary.repairCorruptedMarketTitles(pobItemBridge, (text) => itemTranslations.toEnglish(text))
    if (repaired) console.info(`[Equipment library] repaired ${repaired} corrupted localized item title(s)`)
  } catch (error) {
    console.error('[Equipment library] localized item title repair failed; original entries were left unchanged', error)
  }
  try {
    const enriched = equipmentLibrary.enrichManualPresentation(
      (text) => itemTranslations.toChinese(text),
      (text) => itemTranslations.statToChinese(text),
      (rarity, name, baseType) => itemIcons.resolve(rarity, name, baseType),
    )
    if (enriched) console.info(`[Equipment library] enriched ${enriched} custom item presentation(s)`)
  } catch (error) {
    console.error('[Equipment library] custom item presentation enrichment failed; canonical items were left unchanged', error)
  }
  const initialWindow=createWindow()
  const evaluationDir=process.env.SUPERPOE_AGENT_EVALUATION
  if(!app.isPackaged&&rendererUrl&&/^http:\/\/(localhost|127\.0\.0\.1):3000\/?$/.test(rendererUrl)&&evaluationDir){
    initialWindow.webContents.once('did-finish-load',()=>{
      void import('./agent/productEvaluation.js').then(m=>m.runProductEvaluation(createDesktopAgent,evaluationDir)).catch(e=>console.info('[evaluation] failed',e.name))
    })
  }
  if(!app.isPackaged && !desktopTest && rendererUrl==='http://127.0.0.1:3000' && process.env.SUPERPOE_VISIBLE_KNOWLEDGE==='1'){
    delete process.env.SUPERPOE_VISIBLE_KNOWLEDGE
    initialWindow.webContents.once('did-finish-load',()=>{
      void import('./agent/knowledgeJourney.js')
        .then(m=>m.knowledgeJourney(initialWindow,agentService,agentSettings.get().model.model))
        .catch(err=>console.error('[knowledge-test]',err.message))
    })
  }
  if(desktopTest){
    const output=desktopTest
    initialWindow.webContents.once('did-finish-load',()=>{
      void import('./agent/desktopJourney.js').then(m=>m.desktopJourney(initialWindow,agentService,output)).catch(e=>console.info('[desktop-journey] failed',String(e).slice(0,120)))
    })
  }
  if(!app.isPackaged&&rendererUrl&&process.env.SUPERPOE_VERIFY_JOURNEYS==='1'){
    initialWindow.webContents.once('did-finish-load',()=>{
      void import('./agent/providerSmoke.js').then(({verifyJourneys})=>verifyJourneys(createDesktopAgent)).catch(()=>console.info('[agent-journey] unavailable'))
    })
  }
  if (!app.isPackaged && rendererUrl && process.env.SUPERPOE_LIVE_AGENT_SMOKE==='1') {
    initialWindow.webContents.once('did-finish-load',()=>{
      void import('./agent/providerSmoke.js').then(({verifyProvider})=>verifyProvider(agentSettings,readAgentCatalog))
    })
  }
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  clientLogger.info('app', 'window-all-closed', { platform: process.platform })
  if (process.platform !== 'darwin') app.quit()
})

app.on('will-quit', () => {
  clientLogger.info('app', 'will-quit')
  globalShortcut.unregisterAll()
})

app.on('quit', (_event, exitCode) => {
  clientLogger.info('app', 'quit', { pid: process.pid, exitCode })
})

app.on('before-quit', () => {
  agentMcp.clear()
  isQuitting = true
  clientLogger.info('app', 'before-quit')
  autoPotionService?.dispose()
  autoPotionService = null
  controllerCoop?.dispose()
  controllerCoop = null
  gamepads?.dispose()
  gamepads = null
  macroService?.dispose()
  macroService = null
  disposeTimerServices()
  liveFilterService?.dispose()
  communityViewManager?.dispose()
  referenceViewManager?.dispose()
  referenceOverlayWindowManager?.dispose()
  marketViewManager?.dispose()
  pobLuaService.dispose()
})
