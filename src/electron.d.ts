import type { DownloadTestState, UpdateChannel, UpdateState } from './types/appUpdater'

export {}

export interface UpdateInfo {
  version: string
  currentVersion: string
  channel: 'release' | 'dev'
  downloadUrl: string
  fileName: string
  size?: number
  releaseDate: string
}

export type UpdateCheckStatus = 'available' | 'up-to-date' | 'error'

export interface UpdateCheckResult {
  status: UpdateCheckStatus
  channel: 'release' | 'dev'
  currentVersion: string
  update?: UpdateInfo
  error?: string
}

export interface ProxyDomainsInfo {
  builtin: string[]
  user: string[]
}

declare global {
  interface Window {
    pob2Agent?: import('./types/agent').AgentBridge
    pob2AgentQuick?: import('./types/agent').AgentQuickBridge
    pob2GameOverlays?: {
      getToolbarActions(): Promise<import('./types/gameOverlays').GameOverlayClickActions | null>
      setToolbarAction(id: import('./types/gameOverlays').GameOverlayClickFeatureId, action: import('./types/gameOverlays').GameOverlayClickAction): Promise<import('./types/gameOverlays').GameOverlayClickActions>
      getToolbarVisibility(): Promise<import('./types/gameOverlays').GameOverlayToolbarVisibility | null>
      setToolbarVisibility(id: import('./types/gameOverlays').GameOverlayFeatureId, visible: boolean): Promise<import('./types/gameOverlays').GameOverlayToolbarVisibility>
      setEnabled(enabled: boolean): Promise<void>
      setControllerCoopEnabled(enabled: boolean): Promise<void>
      openReferenceOverlay(): Promise<void>
      openEquipmentCalculator(): Promise<void>
      onOpenRequested(callback: () => void): () => void
      onOpenControllerCoopRequested(callback: () => void): () => void
      onOpenMacrosRequested(callback: () => void): () => void
    }
    pob2EquipmentCalculator?: {
      close(): Promise<void>
      getPayload(): Promise<import('./types/equipmentCalculator').EquipmentCalculatorPayload | null>
      getListening(): Promise<boolean>
      setListening(enabled: boolean): Promise<boolean>
      getOpacity(): Promise<number>
      setOpacity(opacity: number): Promise<void>
      onPayload(callback: (payload: import('./types/equipmentCalculator').EquipmentCalculatorPayload) => void): () => void
      onListeningChanged(callback: (enabled: boolean) => void): () => void
    }
    pob2GameRadar?: {
      openDiagnostics(): Promise<void>
      getDiagnostics(): Promise<import('./types/gameRadar').GameRadarLog>
      copyDiagnostics(): Promise<void>
      openSettings(): Promise<void>
      getStatus(): Promise<import('./types/gameRadar').GameRadarStatus | null>
      setEnabled(enabled: boolean): Promise<void>
      setMultiRoute(enabled: boolean): Promise<void>
      setShowOutline(enabled: boolean): Promise<void>
      setIconLayer(layer: import('./types/gameRadarIcons').GameRadarIconLayer, enabled: boolean): Promise<void>
      setMarkerScale(scale: number): Promise<void>
      setOutlineOpacity(opacity: number): Promise<void>
      setRoute(mode: import('./types/gameRadar').GameRadarRouteMode, target: string): Promise<void>
      onStatusChanged(callback: (status: import('./types/gameRadar').GameRadarStatus) => void): () => void
    }
    pob2CampaignStats?: {
      getStatistics(page?: number): Promise<import('@/types/campaignStats').CampaignStatistics>
      getLogTrackingState(): Promise<import('@/types/campaignStats').CampaignLogTrackingState>
      setLogTrackingEnabled(enabled: boolean): Promise<import('@/types/campaignStats').CampaignLogTrackingState>
      onLogTrackingStateChanged(callback: (state: import('@/types/campaignStats').CampaignLogTrackingState) => void): () => void
      onOpenRequested(callback: () => void): () => void
    }
    superpoePriceCheck?: {
      open(request: import('@/types/market').PriceCheckOpenRequest): Promise<import('@/types/market').PriceCheckContextState>
      getState?(): Promise<import('@/types/market').PriceCheckContextState>
      search?(leagueId: string, criteria: import('@/types/market').TradePriceCheckCriteria): Promise<import('@/types/market').PriceCheckContextState>
      fetchPage?(page: number): Promise<import('@/types/market').PriceCheckContextState>
      openTradePage?(url: string): Promise<void>
      openInTradeCenter?(url: string): Promise<void>
      visitHideout?(listingId: string): Promise<import('@/types/market').MarketVisitHideoutResult>
      favorite?(listingId: string): Promise<{ ok: true; entryId: string }>
      showDetail?(listingId: string): Promise<void>
      hideDetail?(): Promise<void>
      getDetailState?(): Promise<{ state?: import('@/types/market').PriceCheckContextState; listingId?: string }>
      hide?(): Promise<void>
      setUiScale?(factor: number): Promise<number>
      restartAsAdministrator?(): Promise<{ status: 'started' | 'already-elevated' | 'cancelled' | 'unsupported' }>
      onState?(callback: (state: import('@/types/market').PriceCheckContextState) => void): () => void
      onDetailState?(callback: (value: { state?: import('@/types/market').PriceCheckContextState; listingId?: string }) => void): () => void
    }
    superpoeFindBetter?: {
      open(request: import('@/types/market').PriceCheckOpenRequest): Promise<import('@/types/market').PriceCheckContextState>
      getState?(): Promise<import('@/types/market').PriceCheckContextState>
      search?(leagueId: string, criteria: import('@/types/market').TradePriceCheckCriteria): Promise<import('@/types/market').PriceCheckContextState>
      fetchPage?(page: number): Promise<import('@/types/market').PriceCheckContextState>
      openInTradeCenter?(url: string): Promise<void>
      visitHideout?(listingId: string): Promise<import('@/types/market').MarketVisitHideoutResult>
      favorite?(listingId: string): Promise<{ ok: true; entryId: string }>
      hide?(): Promise<void>
      setUiScale?(factor: number): Promise<number>
      onState?(callback: (state: import('@/types/market').PriceCheckContextState) => void): () => void
    }
    pob2Desktop?: {
      authStorage?: {
        load(): Promise<string | null>
        save(value: string): Promise<void>
        clear(): Promise<void>
      }
      getSystemLocale(): string
      importWeGame(url: string): Promise<{ code: string; sourceUrl: string }>
      importPoeNinja(url: string): Promise<{ code: string; sourceUrl: string; suggestedName: string }>
      openBuildFile(): Promise<{ canceled: boolean; filePath?: string; content?: string }>
      saveBuildFileCopy(payload: { content: string; fileName: string }): Promise<{ canceled: boolean; filePath?: string }>
      captureAnalysisImage?(payload: { x: number; y: number; width: number; height: number; scale?: number }): Promise<{ dataUrl: string }>
      saveAnalysisImage?(payload: { dataUrl: string; fileName: string }): Promise<{ canceled: boolean; filePath?: string }>
      copyAnalysisImage?(dataUrl: string): Promise<{ copied: boolean }>
      openBackupFile(): Promise<{ canceled: boolean; filePath?: string; content?: string }>
      saveBackupFile(payload: { content: string; fileName: string }): Promise<{ canceled: boolean; filePath?: string }>
      exportDiagnosticLog(): Promise<{ canceled: boolean; filePath?: string }>
      openDiagnosticLogDirectory(): Promise<void>
      openTimer(): Promise<void>
      openTimerSettings(): Promise<void>
      getTimerVisibility(): Promise<boolean>
      setTimerVisibility(visible: boolean, mode?: 'map' | 'campaign' | 'system'): Promise<boolean>
      onTimerVisibilityChanged(callback: (visible: boolean) => void): () => void
      collectBackupData(): Promise<import('@/engine/superPoeBackup').SuperPoeBackupMainData>
      restoreBackupData(main: import('@/engine/superPoeBackup').SuperPoeBackupMainData): Promise<void>
      registerBuildFileAssociation(): Promise<{ registered: boolean; isDefault: boolean; settingsOpened: boolean; reason?: 'unsupported-platform' }>
      onOpenBuildFile(callback: (result: { canceled: boolean; filePath?: string; content?: string; error?: string }) => void): () => void
      saveGameBuild(payload: { content: string; fileName: string }): Promise<{ canceled: boolean; filePath?: string }>
      installGameBuild(payload: { content: string; fileName: string }): Promise<{ canceled: false; filePath: string }>
      setUiScale(factor: number): Promise<number>
      getWindowBorderless(): Promise<boolean>
      setWindowBorderless(borderless: boolean): Promise<boolean>
      onWindowBorderlessChanged(callback: (borderless: boolean) => void): () => void
      restartAsAdministrator(): Promise<{ status: 'started' | 'already-elevated' | 'cancelled' | 'unsupported' }>
      detectGameDirectory(realm: import('@/types/gameDirectory').GameDirectoryRealm): Promise<import('@/types/gameDirectory').GameDirectoryDetectionResult>
      chooseGameDirectory(realm: import('@/types/gameDirectory').GameDirectoryRealm, currentDirectory?: string): Promise<import('@/types/gameDirectory').GameDirectoryDetectionResult>
      launchGame(request: import('@/types/gameDirectory').GameLaunchRequest): Promise<import('@/types/gameDirectory').GameLaunchResult>
      setAppContext(context: { defaultRealm: import('@/types/tree').BuildRealm; language: import('@/i18n/translationLoader').Language; priceCheckEnabled: boolean; priceCheckHotkey: string; gameDirectory?: string }): Promise<void>
      initPobLua(): Promise<{
        available: boolean
        backend: 'luajit' | 'wasmoon'
        runtime?: string
        error?: string
      }>
      cancelAgentTrial?(id:string):void
      calculatePobLua(payload: import('@/types/calc').SkillCalculationSelection & { xml: string;agentTrial?:boolean;trialId?:string }): Promise<import('@/types/calc').CalcApiResponse>
      calculatePobLuaBatch(payload: import('@/types/calc').AttributeProbeBatchInput): Promise<import('@/types/calc').AttributeProbeBatchResponse>
      rankPobLuaSkills(payload: import('@/types/calc').RankSkillsInput): Promise<import('@/types/calc').SkillDpsRankResponse>
      comparePobLuaEquipment(payload: import('@/equipmentDifference/types').EquipmentDifferenceRequest & { contextKey: string }): Promise<import('@/equipmentDifference/types').EquipmentDifferenceResult>
      openEquipmentTryOn(payload: import('@/types/tryOn').EquipmentTryOnOpenRequest): Promise<void>
    }
    pob2Timer?: {
      getState(): Promise<{
        mode: 'map' | 'campaign' | 'system'
        state: 'idle' | 'running' | 'paused' | 'finished'
        elapsed: number
        gameRunning: boolean
        opacity: number
        mapAreaId: string | null
        campaign: {
          runId: number | null
          status: 'idle' | 'running' | 'paused' | 'completed'
          elapsed: number
          currentSegment: 'act1' | 'act2' | 'act3' | 'act4' | 'act5' | 'act6' | null
          currentAreaId: string | null
          segments: Array<{ key: 'act1' | 'act2' | 'act3' | 'act4' | 'act5' | 'act6'; elapsed: number; status: 'current' | 'completed' | 'pending' }>
        }
      }>
      setMode(mode: 'map' | 'campaign' | 'system'): Promise<void>
      setOpacity(opacity: number): Promise<void>
      start(): Promise<void>
      pause(): Promise<void>
      finish(): Promise<void>
      reset(): Promise<void>
      resize(size: { width: number; height: number }): Promise<void>
      moveBy(delta: { x: number; y: number }): Promise<void>
      close(): Promise<void>
      minimize(): Promise<void>
      openSettings(): Promise<void>
      openCampaign(): Promise<void>
      openCampaignStatistics(): Promise<void>
      closeSettings(): Promise<void>
      setSkin(skin: 'obsidian' | 'ember' | 'frost' | 'strip'): Promise<void>
      onSkinChanged(callback: (skin: string) => void): () => void
      onStateChanged(callback: (state: Awaited<ReturnType<NonNullable<Window['pob2Timer']>['getState']>>) => void): () => void
    }
    pob2TryOn?: {
      close(): Promise<void>
      getPayload(): Promise<import('@/types/tryOn').EquipmentTryOnOpenRequest | null>
      onPayload(callback: (payload: import('@/types/tryOn').EquipmentTryOnOpenRequest) => void): () => void
    }
    pob2Market?: {
      activate(bounds: import('@/types/market').MarketBounds): Promise<import('@/types/market').MarketViewState>
      deactivate(): Promise<void>
      setDialogOpen(open: boolean): Promise<void>
      resetBrowserState(request: import('@/types/market').MarketBrowserResetRequest): Promise<void>
      focusSearch(): Promise<void>
      setBounds(bounds: import('@/types/market').MarketBounds): Promise<void>
      navigate(command: import('@/types/market').MarketNavigationCommand): Promise<void>
      login(): Promise<void>
      openExternal(): Promise<void>
      marketPageCommand(command: import('@/types/market').MarketPageCommand): Promise<void>
      closeFilterOverlays(): Promise<void>
      getFilterView(compact?: boolean): Promise<import('@/types/marketFilter').MarketFilterView>
      applyFilterMutation(mutation: import('@/types/marketFilter').MarketFilterMutation): Promise<import('@/types/marketFilter').MarketFilterView>
      focusPageListing(listingId: string): Promise<void>
      visitPageListing(listingId: string): Promise<void>
      getState(): Promise<import('@/types/market').MarketViewState>
      listLibrary(filter?: import('@/types/market').EquipmentLibraryFilter): Promise<import('@/types/market').EquipmentLibraryEntry[]>
      getSidebar(): Promise<import('@/types/market').EquipmentLibrarySidebarSnapshot>
      createFolder(input: import('@/types/market').EquipmentLibraryFolderInput): Promise<import('@/types/market').EquipmentLibraryFolder>
      updateFolder(patch: import('@/types/market').EquipmentLibraryFolderPatch): Promise<import('@/types/market').EquipmentLibraryFolder>
      deleteFolder(id: string): Promise<boolean>
      selectFolder(scope: import('@/types/market').LibraryTreeScope, folderId?: string): Promise<import('@/types/market').EquipmentLibrarySidebarSnapshot>
      saveSearch(input: import('@/types/market').SavedMarketSearchInput): Promise<import('@/types/market').SavedMarketSearch>
      updateSearch(patch: import('@/types/market').SavedMarketSearchPatch): Promise<import('@/types/market').SavedMarketSearch>
      replaceSearchFromCurrent(id: string): Promise<import('@/types/market').SavedMarketSearch>
      recoverSearch(id: string): Promise<import('@/types/market').SavedMarketSearch>
      deleteSearch(id: string): Promise<boolean>
      openSearch(id: string): Promise<void>
      visitHideout(entryId: string): Promise<import('@/types/market').MarketVisitHideoutResult>
      updateLibrary(patch: import('@/types/market').EquipmentLibraryMetadataPatch): Promise<import('@/types/market').EquipmentLibraryEntry>
      moveLibrary(input: import('@/types/market').EquipmentLibraryMoveInput): Promise<import('@/types/market').EquipmentLibraryMoveResult>
      deleteLibrary(id: string): Promise<boolean>
      deleteLibraries(ids: string[]): Promise<number>
      removeLibrarySource(sourceKey: string): Promise<{ removedEntryId?: string; entry?: import('@/types/market').EquipmentLibraryEntry }>
      openLibrarySource(entryId: string, sourceKey: string): Promise<{ kind: import('@/types/market').EquipmentLibrarySourceKind }>
      saveEquipmentItem(input: import('@/types/market').EquipmentLibraryItemInput): Promise<import('@/types/market').EquipmentLibraryEntry>
      searchEquipmentItem(input: import('@/types/market').EquipmentTradeSearchRequest): Promise<import('@/types/market').TradeSearchResult>
      searchLibrary(input: import('@/types/market').TradeSearchRequest): Promise<import('@/types/market').TradeSearchResult>
      preparePriceCheck(input: import('@/types/market').TradePriceCheckPrepareRequest): Promise<import('@/types/market').TradePriceCheckDraft>
      openPriceCheckSearch(realm: import('@/types/market').MarketRealm, url: string): Promise<void>
      runPriceCheck(input: import('@/types/market').TradePriceCheckSearchRequest): Promise<import('@/types/market').TradeSearchResult>
      visitPriceCheckHideout(contextId: string, listingId: string): Promise<import('@/types/market').MarketVisitHideoutResult>
      listLeagues(realm: import('@/types/market').MarketRealm): Promise<import('@/types/market').TradeLeague[]>
      getMonitoring(): Promise<import('@/types/market').MarketMonitoringSnapshot>
      copySavedSearchToMonitoring(searchId: string): Promise<import('@/types/market').PurchaseTarget>
      monitorCurrentSearch(name: string): Promise<import('@/types/market').PurchaseTarget>
      setMonitorTarget(targetId: string, status: import('@/types/market').PurchaseTargetStatus): Promise<import('@/types/market').PurchaseTarget>
      setMonitorPriority(targetId: string, priority: import('@/types/market').MonitorTaskPriority): Promise<import('@/types/market').PurchaseTarget>
      deleteMonitorTarget(targetId: string): Promise<boolean>
      setMonitoringPaused(paused: boolean): Promise<import('@/types/market').MarketMonitoringSnapshot>
      updateMonitorSettings(patch: Partial<import('@/types/market').MarketMonitorSettings>): Promise<import('@/types/market').MarketMonitoringSnapshot>
      previewMonitorSound(): Promise<void>
      previewOpportunityOverlay(): Promise<void>
      attemptMonitorOpportunity(id: string): Promise<import('@/types/market').MarketOpportunityAttemptResult>
      onStateChanged(callback: (state: import('@/types/market').MarketViewState) => void): () => void
      onPageListings(callback: (payload: { realm: import('@/types/market').MarketRealm; listings: import('@/types/market').MarketPageListingSummary[] }) => void): () => void
      onFilterPickerState(callback: (state: import('@/types/market').MarketFilterPickerState) => void): () => void
      onLibraryChanged(callback: () => void): () => void
      onSidebarRequest(callback: (scope: import('@/types/market').LibraryTreeScope) => void): () => void
      onTryOnRequest(callback: (entry: import('@/types/market').EquipmentLibraryEntry) => void): () => void
      onMonitoringChanged(callback: (snapshot: import('@/types/market').MarketMonitoringSnapshot) => void): () => void
      onOpenMonitoring(callback: () => void): () => void
      onOpenTradeCenter(callback: (options?: { borderless?: boolean }) => void): () => void
      onEscape(callback: () => void): () => void
    }
    pob2Community?: {
      activate(bounds: import('@/types/market').MarketBounds): Promise<import('@/types/community').CommunityViewState>
      deactivate(): Promise<void>
      setBounds(bounds: import('@/types/market').MarketBounds): Promise<void>
      navigate(command: import('@/types/community').CommunityNavigationCommand): Promise<void>
      openExternal(): Promise<void>
      reload(): Promise<void>
      getState(): Promise<import('@/types/community').CommunityViewState>
      onStateChanged(callback: (state: import('@/types/community').CommunityViewState) => void): () => void
      onEscape(callback: () => void): () => void
    }
    pob2Reference?: {
      activate(bounds: import('@/types/market').MarketBounds): Promise<import('@/types/reference').ReferenceBrowserState>
      deactivate(): Promise<void>
      setBounds(bounds: import('@/types/market').MarketBounds): Promise<void>
      openTab(site: import('@/types/reference').ReferenceSiteConfig): Promise<import('@/types/reference').ReferenceBrowserState>
      activateTab(id: string): Promise<void>
      closeTab(id: string): Promise<import('@/types/reference').ReferenceBrowserState>
      navigate(command: import('@/types/reference').ReferenceNavigationCommand): Promise<void>
      openExternal(): Promise<void>
      getState(): Promise<import('@/types/reference').ReferenceBrowserState>
      onStateChanged(callback: (state: import('@/types/reference').ReferenceBrowserState) => void): () => void
      onOpenRequested(callback: () => void): () => void
      onPoeNinjaImport(callback: (event: import('@/types/reference').ReferencePoeNinjaImportEvent) => void): () => void
    }
    pob2ReferenceOverlayWindow?: {
      close(): Promise<void>
      getOpacity(): Promise<number>
      setOpacity(opacity: number): Promise<void>
    }
    pob2CurrencyMarket?: {
      listLeagues(realm: import('@/types/market').MarketRealm): Promise<import('@/types/currencyMarket').CurrencyMarketLeague[]>
      get(realm: import('@/types/market').MarketRealm, forceRefresh?: boolean, leagueId?: string): Promise<import('@/types/currencyMarket').CurrencyMarketState>
      peek(realm: import('@/types/market').MarketRealm, leagueId: string): Promise<import('@/types/currencyMarket').CurrencyMarketState | undefined>
      onChanged(callback: (state: import('@/types/currencyMarket').CurrencyMarketState) => void): () => void
    }
    pob2ControllerCoop?: import('./types/controllerCoop').CoopBridge
    pob2Macros?: {
      getState(): Promise<import('./types/macro').MacroState>
      setGlobalEnabled(enabled: boolean): Promise<import('./types/macro').MacroState>
      setGameOnly(enabled: boolean): Promise<import('./types/macro').MacroState>
      save(macro: import('./types/macro').MacroDefinition): Promise<import('./types/macro').MacroState>
      delete(id: string): Promise<import('./types/macro').MacroState>
      captureTrigger(mode: import('./types/macro').MacroInputMode): Promise<import('./types/macro').MacroTrigger | null>
      cancelCapture(): Promise<void>
      startRecording(payload: { mode: import('./types/macro').MacroInputMode; macroId: string; triggerCode?: string }): Promise<import('./types/macro').MacroState>
      stopRecording(): Promise<{ state: import('./types/macro').MacroState; steps: import('./types/macro').MacroStep[] }>
      start(id: string): Promise<import('./types/macro').MacroState>
      stop(id: string): Promise<import('./types/macro').MacroState>
      stopAll(): Promise<void>
      onStateChanged(callback: (state: import('./types/macro').MacroState) => void): () => void
      onInputFeedback(callback: (event: import('./types/macro').MacroInputFeedback) => void): () => void
    }
    pob2AutoPotion?: {
      getState(): Promise<import('./types/autoPotion').AutoPotionState>
      setEnabled(enabled: boolean): Promise<import('./types/autoPotion').AutoPotionState>
      updateResource(resource: import('./types/autoPotion').AutoPotionResourceKey, value: import('./types/autoPotion').AutoPotionResourceConfig): Promise<import('./types/autoPotion').AutoPotionState>
      onStateChanged(callback: (state: import('./types/autoPotion').AutoPotionState) => void): () => void
    }
    pob2LiveFilter?: {
      get(realm: import('@/types/market').MarketRealm, league: string): Promise<{ state: import('@/types/liveFilter').LiveFilterState; catalog: import('@/types/filterPlan').FilterPlanItem[] }>
      run(realm: import('@/types/market').MarketRealm, league: string, operation: 'scan-base-filters', value: null | undefined, expectedId: string): Promise<import('@/types/liveFilter').ScannedBaseFilter[]>
      run(realm: import('@/types/market').MarketRealm, league: string, operation: 'peek-plan', value: string, expectedId: string): Promise<import('@/types/liveFilter').LiveFilterPeekPlan>
      run(realm: import('@/types/market').MarketRealm, league: string, operation: 'inspect-base', value: string | null | undefined, expectedId: string): Promise<import('@/types/filterPlan').FilterBaselineInspection>
      run(realm: import('@/types/market').MarketRealm, league: string, operation: 'pick-base-file', value: null | undefined, expectedId: string): Promise<string | null>
      run(realm: import('@/types/market').MarketRealm, league: string, operation: import('@/types/liveFilter').LiveFilterOperation, value: import('@/types/filterPlan').FilterPlan | { plan: import('@/types/filterPlan').FilterPlan; quoteAt?: string; basePath?: string | null } | { name: string; basePath?: string } | { planId: string; enabled: boolean } | { intervalMinutes: number; paused?: boolean } | { quoteAt?: string; allowRecentQuote?: boolean } | string | boolean | null | undefined, expectedId: string): Promise<import('@/types/liveFilter').LiveFilterState>
      manage(realm: import('@/types/market').MarketRealm, planId: string, operation: import('@/types/liveFilter').LiveFilterOperation, value: string | boolean | { planId?: string; enabled: boolean } | undefined): Promise<import('@/types/liveFilter').LiveFilterState>
      detectDirectory(realm: import('@/types/market').MarketRealm): Promise<import('@/types/liveFilter').LiveFilterDirectoryDetection>
      neversinkList(force?: boolean): Promise<{
        tag: string
        assets: { name: string; size: number; url: string }[]
        source?: 'github' | 'jsdelivr' | 'cache' | 'fallback'
        stale?: boolean
        checkedAt?: string
      }>
      neversinkDownload(payload: { url: string; tag: string }): Promise<{ path: string }>
      onChanged(callback: (state: import('@/types/liveFilter').LiveFilterState) => void): () => void
    }
    pob2Updater?: {
      check(channel?: 'release' | 'dev'): Promise<UpdateCheckResult>
      install(): Promise<void>
      testDownload(channel: UpdateChannel): Promise<void>
      cancelDownloadTest(): Promise<void>
      getDownloadTest(): Promise<DownloadTestState | undefined>
      onDownloadTest(callback: (state: DownloadTestState) => void): () => void
      restartsAfterInstall: boolean
      ready(): void
      setConfig(config: { channel?: string; intervalMinutes?: number }): void
      setProxyDomains(domains: string[]): void
      getProxyDomains(): Promise<ProxyDomainsInfo>
      restartTimer(): void
      onState(callback: (state: UpdateState) => void): () => void
    }
  }
}
