import { contextBridge, ipcRenderer } from 'electron'
import './gameRadarPreload.js'
import type { AgentBridge, AgentConversation } from '../src/types/agent.js'
import type { GameOverlayClickAction, GameOverlayClickActions, GameOverlayClickFeatureId, GameOverlayFeatureId, GameOverlayToolbarVisibility } from '../src/types/gameOverlays.js'

contextBridge.exposeInMainWorld('readKnowledgePage', (path: string) => ipcRenderer.invoke('knowledge:read-page', path))

contextBridge.exposeInMainWorld('pob2GameOverlays', {
  getToolbarActions: () => ipcRenderer.invoke('game-overlays:get-toolbar-actions') as Promise<GameOverlayClickActions | null>,
  setToolbarAction: (id: GameOverlayClickFeatureId, action: GameOverlayClickAction) =>
    ipcRenderer.invoke('game-overlays:set-toolbar-action', id, action) as Promise<GameOverlayClickActions>,
  getToolbarVisibility: () => ipcRenderer.invoke('game-overlays:get-toolbar-visibility') as Promise<GameOverlayToolbarVisibility | null>,
  setToolbarVisibility: (id: GameOverlayFeatureId, visible: boolean) =>
    ipcRenderer.invoke('game-overlays:set-toolbar-visibility', id, visible) as Promise<GameOverlayToolbarVisibility>,
  setControllerCoopEnabled: (enabled: boolean) => ipcRenderer.invoke('game-overlays:set-controller-coop-enabled', enabled) as Promise<void>,
  setEnabled: (enabled: boolean) => ipcRenderer.invoke('game-overlays:set-enabled', enabled) as Promise<void>,
  openReferenceOverlay: () => ipcRenderer.invoke('reference-overlay:open') as Promise<void>,
  openEquipmentCalculator: () => ipcRenderer.invoke('equipment-calculator:open') as Promise<void>,
  onOpenRequested: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('game-overlays:open-requested', handler)
    return () => { ipcRenderer.removeListener('game-overlays:open-requested', handler) }
  },
  onOpenControllerCoopRequested: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('game-overlays:open-controller-coop-requested', handler)
    return () => { ipcRenderer.removeListener('game-overlays:open-controller-coop-requested', handler) }
  },
  onOpenMacrosRequested: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('game-overlays:open-macros-requested', handler)
    return () => { ipcRenderer.removeListener('game-overlays:open-macros-requested', handler) }
  },
})

const agent: AgentBridge = {
  onKnowledgeQuery(callback) {
    const handler = (_event: Electron.IpcRendererEvent, id: string, query: Parameters<typeof callback>[0]) => {
      void callback(query).then(value => ipcRenderer.send('agent:knowledge-result', id, value),
        () => ipcRenderer.send('agent:knowledge-result', id, { items: [], error: 'catalog_unavailable' }))
    }
    ipcRenderer.on('agent:knowledge-query', handler)
    return () => ipcRenderer.removeListener('agent:knowledge-query', handler)
  },
  getConversation: () => ipcRenderer.invoke('agent:get-conversation'),
  preview: request=>ipcRenderer.invoke('agent:preview',request),
  ask: (request,signature) => ipcRenderer.invoke('agent:ask', request,signature),
  cancel: (id) => ipcRenderer.invoke('agent:cancel', id),
  quoteGear:(id,base,unique,max)=>ipcRenderer.invoke('agent:quote-gear',id,base,unique,max),
  stopQuote:id=>ipcRenderer.send('agent:stop-quote',id),
  openSource: (url) => ipcRenderer.invoke('agent:open-source', url),
  newConversation: (localSessions?:string[]) => ipcRenderer.invoke('agent:new-conversation',localSessions),
  switchConversation: (id) => ipcRenderer.invoke('agent:switch-conversation', id),
  clearConversation: (id, nextId) => ipcRenderer.invoke('agent:clear-conversation', id, nextId),
  recognizeImage:data=>ipcRenderer.invoke('agent:recognize-image',data),
  grantClient:(name,build)=>ipcRenderer.invoke('agent:grant-client',name,build),
  listClients:()=>ipcRenderer.invoke('agent:clients'),
  revokeClient:id=>ipcRenderer.invoke('agent:revoke-client',id),
  localizeKnowledge: (input, mode) => ipcRenderer.invoke('agent:localize-knowledge',input,mode),
  getSettings: () => ipcRenderer.invoke('agent:get-settings'),
  saveShortcut: (value) => ipcRenderer.invoke('agent:save-shortcut', value),
  saveModel: (value) => ipcRenderer.invoke('agent:save-model', value),
  testModel: (value) => ipcRenderer.invoke('agent:test-model', value),
  updateContext: (value) => ipcRenderer.send('agent:update-context', value),
  onSnapshotRequested(callback) {
    const handler = (_event: unknown, id: string) => {
      let build
      try { build = callback() } catch { /* The active build may have closed. */ }
      ipcRenderer.send('agent:snapshot', id, build)
    }
    ipcRenderer.on('agent:snapshot-requested', handler)
    return () => { ipcRenderer.removeListener('agent:snapshot-requested', handler) }
  },
  onOpenPanel(callback) {
    const handler = () => callback()
    ipcRenderer.on('agent:open-panel', handler)
    return () => { ipcRenderer.removeListener('agent:open-panel', handler) }
  },
  onConversation(callback) {
    const handler = (_event: unknown, value: AgentConversation) => callback(value)
    ipcRenderer.on('agent:conversation', handler)
    return () => { ipcRenderer.removeListener('agent:conversation', handler) }
  },
}
contextBridge.exposeInMainWorld('pob2Agent', agent)

contextBridge.exposeInMainWorld('pob2CampaignStats', {
  getStatistics: (page = 0) => ipcRenderer.invoke('campaign-statistics:get', page) as Promise<import('../src/types/campaignStats.js').CampaignStatistics>,
  getLogTrackingState: () => ipcRenderer.invoke('campaign-log-tracking:get') as Promise<import('../src/types/campaignStats.js').CampaignLogTrackingState>,
  setLogTrackingEnabled: (enabled: boolean) => ipcRenderer.invoke('campaign-log-tracking:set-enabled', enabled) as Promise<import('../src/types/campaignStats.js').CampaignLogTrackingState>,
  onLogTrackingStateChanged: (callback: (state: import('../src/types/campaignStats.js').CampaignLogTrackingState) => void) => {
    const handler = (_event: unknown, state: unknown) => {
      if (!state || typeof state !== 'object') return
      const value = state as { enabled?: unknown; logPath?: unknown }
      if (typeof value.enabled !== 'boolean' || (value.logPath !== null && typeof value.logPath !== 'string')) return
      callback({ enabled: value.enabled, logPath: value.logPath })
    }
    ipcRenderer.on('campaign-log-tracking:changed', handler)
    return () => { ipcRenderer.removeListener('campaign-log-tracking:changed', handler) }
  },
  onOpenRequested: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('campaign-statistics:open-requested', handler)
    return () => { ipcRenderer.removeListener('campaign-statistics:open-requested', handler) }
  },
})

contextBridge.exposeInMainWorld('pob2Desktop', {
  authStorage: {
    load: () => ipcRenderer.invoke('pob2:auth-storage-load') as Promise<string | null>,
    save: (value: string) => ipcRenderer.invoke('pob2:auth-storage-save', value) as Promise<void>,
    clear: () => ipcRenderer.invoke('pob2:auth-storage-clear') as Promise<void>,
  },
  getSystemLocale: () => ipcRenderer.sendSync('pob2:get-system-locale') as string,
  importWeGame: (url: string) => ipcRenderer.invoke('pob2:import-wegame', url),
  importPoeNinja: (url: string) => ipcRenderer.invoke('pob2:import-poe-ninja', url),
  openBuildFile: () => ipcRenderer.invoke('pob2:open-build-file'),
  saveBuildFileCopy: (payload: { content: string; fileName: string }) => ipcRenderer.invoke('pob2:save-build-file-copy', payload),
  captureAnalysisImage: (payload: { x: number; y: number; width: number; height: number; scale?: number }) => ipcRenderer.invoke('pob2:capture-analysis-image', payload),
  saveAnalysisImage: (payload: { dataUrl: string; fileName: string }) => ipcRenderer.invoke('pob2:save-analysis-image', payload),
  copyAnalysisImage: (dataUrl: string) => ipcRenderer.invoke('pob2:copy-analysis-image', dataUrl),
  openBackupFile: () => ipcRenderer.invoke('pob2:open-backup-file'),
  saveBackupFile: (payload: { content: string; fileName: string }) => ipcRenderer.invoke('pob2:save-backup-file', payload),
  exportDiagnosticLog: () => ipcRenderer.invoke('pob2:export-diagnostic-log') as Promise<{ canceled: boolean; filePath?: string }>,
  openDiagnosticLogDirectory: () => ipcRenderer.invoke('pob2:open-diagnostic-log-directory') as Promise<void>,
  openTimer: () => ipcRenderer.invoke('pob2:open-timer') as Promise<void>,
  openTimerSettings: () => ipcRenderer.invoke('pob2:open-timer-settings') as Promise<void>,
  getTimerVisibility: () => ipcRenderer.invoke('pob2:get-timer-visibility') as Promise<boolean>,
  setTimerVisibility: (visible: boolean, mode?: 'map' | 'campaign' | 'system') => ipcRenderer.invoke('pob2:set-timer-visibility', visible, mode) as Promise<boolean>,
  onTimerVisibilityChanged: (callback: (visible: boolean) => void) => {
    const handler = (_event: unknown, visible: boolean) => callback(visible)
    ipcRenderer.on('timer:visibility-changed', handler)
    return () => { ipcRenderer.removeListener('timer:visibility-changed', handler) }
  },
  collectBackupData: () => ipcRenderer.invoke('pob2:collect-backup-data'),
  restoreBackupData: (main: import('../src/engine/superPoeBackup.js').SuperPoeBackupMainData) => ipcRenderer.invoke('pob2:restore-backup-data', main),
  registerBuildFileAssociation: () => ipcRenderer.invoke('pob2:register-build-file-association'),
  onOpenBuildFile: (callback: (result: { canceled: boolean; filePath?: string; content?: string; error?: string }) => void) => {
    const handler = (_event: unknown, result: { canceled: boolean; filePath?: string; content?: string; error?: string }) => callback(result)
    ipcRenderer.on('pob2:open-build-file', handler)
    return () => { ipcRenderer.removeListener('pob2:open-build-file', handler) }
  },
  saveGameBuild: (payload: { content: string; fileName: string }) => ipcRenderer.invoke('pob2:save-game-build', payload),
  installGameBuild: (payload: { content: string; fileName: string }) => ipcRenderer.invoke('pob2:install-game-build', payload),
  setUiScale: (factor: number) => ipcRenderer.invoke('pob2:set-ui-scale', factor),
  getWindowBorderless: () => ipcRenderer.invoke('pob2:get-window-borderless') as Promise<boolean>,
  setWindowBorderless: (borderless: boolean) => ipcRenderer.invoke('pob2:set-window-borderless', borderless) as Promise<boolean>,
  onWindowBorderlessChanged: (callback: (borderless: boolean) => void) => {
    const handler = (_event: unknown, borderless: boolean) => callback(borderless)
    ipcRenderer.on('pob2:window-borderless-changed', handler)
    return () => { ipcRenderer.removeListener('pob2:window-borderless-changed', handler) }
  },
  restartAsAdministrator: () => ipcRenderer.invoke('pob2:restart-as-admin') as Promise<{ status: 'started' | 'already-elevated' | 'cancelled' | 'unsupported' }>,
  detectGameDirectory: (realm: 'cn' | 'global') => ipcRenderer.invoke('pob2:detect-game-directory', realm) as Promise<import('../src/types/gameDirectory.js').GameDirectoryDetectionResult>,
  chooseGameDirectory: (realm: 'cn' | 'global', currentDirectory?: string) => ipcRenderer.invoke('pob2:choose-game-directory', { realm, currentDirectory }) as Promise<import('../src/types/gameDirectory.js').GameDirectoryDetectionResult>,
  launchGame: (request: import('../src/types/gameDirectory.js').GameLaunchRequest) => ipcRenderer.invoke('pob2:launch-game', request) as Promise<import('../src/types/gameDirectory.js').GameLaunchResult>,
  setAppContext: (context: { defaultRealm: 'cn' | 'global'; language: 'en' | 'zh-rCN' | 'zh-rTW' | 'ko-KR'; priceCheckEnabled: boolean; priceCheckHotkey: string; gameDirectory?: string }) => ipcRenderer.invoke('pob2:set-app-context', context),
  initPobLua: () => ipcRenderer.invoke('pob2:lua-init'),
  cancelAgentTrial: (id:string) => ipcRenderer.send('agent:cancel-trial',id),
  calculatePobLua: (payload: import('../src/types/calc.js').SkillCalculationSelection & { xml: string }) => ipcRenderer.invoke('pob2:lua-calculate', payload),
  calculatePobLuaBatch: (payload: import('../src/types/calc.js').AttributeProbeBatchInput) => ipcRenderer.invoke('pob2:lua-calculate-batch', payload),
  rankPobLuaSkills: (payload: import('../src/types/calc.js').RankSkillsInput) => ipcRenderer.invoke('pob2:lua-rank-skills', payload),
  comparePobLuaEquipment: (payload: import('../src/equipmentDifference/types.js').EquipmentDifferenceRequest & { contextKey: string }) => ipcRenderer.invoke('pob2:lua-compare-equipment', payload),
  openEquipmentTryOn: (payload: import('../src/types/tryOn.js').EquipmentTryOnOpenRequest) => ipcRenderer.invoke('equipment-try-on:open', payload),
})

const controllerCoop: import('../src/types/controllerCoop.js').CoopBridge = {
  getState: () => ipcRenderer.invoke('controller-coop:get-state'),
  installVirtualGamepadDriver: () => ipcRenderer.invoke('controller-coop:install-driver'),
  captureTrigger: mode => ipcRenderer.invoke('controller-coop:capture-trigger', mode),
  recordSteps: (mode, trigger) => ipcRenderer.invoke('controller-coop:record-steps', mode, trigger),
  cancelCapture: () => ipcRenderer.invoke('controller-coop:cancel-capture'),
  command: command => ipcRenderer.invoke('controller-coop:command', command),
  onStateChanged: callback => {
    const handler = (_event: unknown, state: import('../src/types/controllerCoop.js').CoopState) => callback(state)
    ipcRenderer.on('controller-coop:state-changed', handler)
    return () => { ipcRenderer.removeListener('controller-coop:state-changed', handler) }
  },
}
contextBridge.exposeInMainWorld('pob2ControllerCoop', controllerCoop)

contextBridge.exposeInMainWorld('pob2Macros', {
  getState: () => ipcRenderer.invoke('macro:get-state') as Promise<import('../src/types/macro.js').MacroState>,
  setGlobalEnabled: (enabled: boolean) => ipcRenderer.invoke('macro:set-global-enabled', enabled) as Promise<import('../src/types/macro.js').MacroState>,
  setGameOnly: (enabled: boolean) => ipcRenderer.invoke('macro:set-game-only', enabled) as Promise<import('../src/types/macro.js').MacroState>,
  save: (macro: import('../src/types/macro.js').MacroDefinition) => ipcRenderer.invoke('macro:save', macro) as Promise<import('../src/types/macro.js').MacroState>,
  delete: (id: string) => ipcRenderer.invoke('macro:delete', id) as Promise<import('../src/types/macro.js').MacroState>,
  captureTrigger: (mode: import('../src/types/macro.js').MacroInputMode) => ipcRenderer.invoke('macro:capture-trigger', mode) as Promise<import('../src/types/macro.js').MacroTrigger | null>,
  cancelCapture: () => ipcRenderer.invoke('macro:cancel-capture') as Promise<void>,
  startRecording: (payload: { mode: import('../src/types/macro.js').MacroInputMode; macroId: string; triggerCode?: string }) => ipcRenderer.invoke('macro:start-recording', payload) as Promise<import('../src/types/macro.js').MacroState>,
  stopRecording: () => ipcRenderer.invoke('macro:stop-recording') as Promise<{ state: import('../src/types/macro.js').MacroState; steps: import('../src/types/macro.js').MacroStep[] }>,
  start: (id: string) => ipcRenderer.invoke('macro:start', id) as Promise<import('../src/types/macro.js').MacroState>,
  stop: (id: string) => ipcRenderer.invoke('macro:stop', id) as Promise<import('../src/types/macro.js').MacroState>,
  stopAll: () => ipcRenderer.invoke('macro:stop-all') as Promise<void>,
  onStateChanged: (callback: (state: import('../src/types/macro.js').MacroState) => void) => {
    const handler = (_event: unknown, state: import('../src/types/macro.js').MacroState) => callback(state)
    ipcRenderer.on('macro:state-changed', handler)
    return () => { ipcRenderer.removeListener('macro:state-changed', handler) }
  },
  onInputFeedback: (callback: (event: import('../src/types/macro.js').MacroInputFeedback) => void) => {
    const handler = (_event: unknown, event: import('../src/types/macro.js').MacroInputFeedback) => callback(event)
    ipcRenderer.on('macro:input-feedback', handler)
    return () => { ipcRenderer.removeListener('macro:input-feedback', handler) }
  },
})

contextBridge.exposeInMainWorld('pob2AutoPotion', {
  getState: () => ipcRenderer.invoke('auto-potion:get-state') as Promise<import('../src/types/autoPotion.js').AutoPotionState>,
  setEnabled: (enabled: boolean) => ipcRenderer.invoke('auto-potion:set-enabled', enabled) as Promise<import('../src/types/autoPotion.js').AutoPotionState>,
  updateResource: (resource: import('../src/types/autoPotion.js').AutoPotionResourceKey, value: import('../src/types/autoPotion.js').AutoPotionResourceConfig) => ipcRenderer.invoke('auto-potion:update-resource', resource, value) as Promise<import('../src/types/autoPotion.js').AutoPotionState>,
  onStateChanged: (callback: (state: import('../src/types/autoPotion.js').AutoPotionState) => void) => {
    const handler = (_event: unknown, state: import('../src/types/autoPotion.js').AutoPotionState) => callback(state)
    ipcRenderer.on('auto-potion:state-changed', handler)
    return () => { ipcRenderer.removeListener('auto-potion:state-changed', handler) }
  },
})

contextBridge.exposeInMainWorld('superpoePriceCheck', {
  open: (request: import('../src/types/market.js').PriceCheckOpenRequest) => ipcRenderer.invoke('price-check:open', request),
})

contextBridge.exposeInMainWorld('superpoeFindBetter', {
  open: (request: import('../src/types/market.js').PriceCheckOpenRequest) => ipcRenderer.invoke('find-better:open', request),
})

contextBridge.exposeInMainWorld('pob2TryOn', {
  close: () => ipcRenderer.invoke('equipment-try-on:close'),
  getPayload: () => ipcRenderer.invoke('equipment-try-on:get-payload') as Promise<import('../src/types/tryOn.js').EquipmentTryOnOpenRequest | null>,
  onPayload: (callback: (payload: import('../src/types/tryOn.js').EquipmentTryOnOpenRequest) => void) => {
    const handler = (_event: unknown, payload: import('../src/types/tryOn.js').EquipmentTryOnOpenRequest) => callback(payload)
    ipcRenderer.on('equipment-try-on:payload', handler)
    return () => { ipcRenderer.removeListener('equipment-try-on:payload', handler) }
  },
})

contextBridge.exposeInMainWorld('pob2Market', {
  activate: (bounds: import('../src/types/market.js').MarketBounds) => ipcRenderer.invoke('market:activate', bounds),
  setDialogOpen: (open: boolean) => ipcRenderer.invoke('market:set-dialog-open', open) as Promise<void>,
  resetBrowserState: (request: import('../src/types/market.js').MarketBrowserResetRequest) =>
    ipcRenderer.invoke('market:reset-browser-state', request) as Promise<void>,
  deactivate: () => ipcRenderer.invoke('market:deactivate'),
  focusSearch: () => ipcRenderer.invoke('market:focus-search'),
  setBounds: (bounds: import('../src/types/market.js').MarketBounds) => ipcRenderer.invoke('market:set-bounds', bounds),
  navigate: (command: import('../src/types/market.js').MarketNavigationCommand) => ipcRenderer.invoke('market:navigate', command),
  login: () => ipcRenderer.invoke('market:login'),
  openExternal: () => ipcRenderer.invoke('market:open-external'),
  marketPageCommand: (command: import('../src/types/market.js').MarketPageCommand) =>
    ipcRenderer.invoke('market:page-command', command) as Promise<void>,
  closeFilterOverlays: () => ipcRenderer.invoke('market:close-filter-overlays') as Promise<void>,
  getFilterView: (compact = false) => ipcRenderer.invoke('market:get-filter-view', compact) as
    Promise<import('../src/types/marketFilter.js').MarketFilterView>,
  applyFilterMutation: (mutation: import('../src/types/marketFilter.js').MarketFilterMutation) =>
    ipcRenderer.invoke('market:apply-filter-mutation', mutation) as Promise<import('../src/types/marketFilter.js').MarketFilterView>,
  focusPageListing: (listingId: string) => ipcRenderer.invoke('market:focus-listing', listingId) as Promise<void>,
  visitPageListing: (listingId: string) => ipcRenderer.invoke('market:visit-page-listing', listingId) as Promise<void>,
  getState: () => ipcRenderer.invoke('market:get-state') as Promise<import('../src/types/market.js').MarketViewState>,
  listLibrary: (filter: import('../src/types/market.js').EquipmentLibraryFilter) => ipcRenderer.invoke('market:list-library', filter) as Promise<import('../src/types/market.js').EquipmentLibraryEntry[]>,
  getSidebar: () => ipcRenderer.invoke('market:get-sidebar') as Promise<import('../src/types/market.js').EquipmentLibrarySidebarSnapshot>,
  createFolder: (input: import('../src/types/market.js').EquipmentLibraryFolderInput) => ipcRenderer.invoke('market:create-folder', input) as Promise<import('../src/types/market.js').EquipmentLibraryFolder>,
  updateFolder: (patch: import('../src/types/market.js').EquipmentLibraryFolderPatch) => ipcRenderer.invoke('market:update-folder', patch) as Promise<import('../src/types/market.js').EquipmentLibraryFolder>,
  deleteFolder: (id: string) => ipcRenderer.invoke('market:delete-folder', id) as Promise<boolean>,
  selectFolder: (scope: import('../src/types/market.js').LibraryTreeScope, folderId?: string) => ipcRenderer.invoke('market:select-folder', { scope, folderId }) as Promise<import('../src/types/market.js').EquipmentLibrarySidebarSnapshot>,
  saveSearch: (input: import('../src/types/market.js').SavedMarketSearchInput) => ipcRenderer.invoke('market:save-search', input) as Promise<import('../src/types/market.js').SavedMarketSearch>,
  updateSearch: (patch: import('../src/types/market.js').SavedMarketSearchPatch) => ipcRenderer.invoke('market:update-search', patch) as Promise<import('../src/types/market.js').SavedMarketSearch>,
  replaceSearchFromCurrent: (id: string) => ipcRenderer.invoke('market:replace-search-current', id) as Promise<import('../src/types/market.js').SavedMarketSearch>,
  recoverSearch: (id: string) => ipcRenderer.invoke('market:recover-search', id) as Promise<import('../src/types/market.js').SavedMarketSearch>,
  deleteSearch: (id: string) => ipcRenderer.invoke('market:delete-search', id) as Promise<boolean>,
  openSearch: (id: string) => ipcRenderer.invoke('market:open-search', id) as Promise<void>,
  visitHideout: (entryId: string) => ipcRenderer.invoke('market:visit-hideout', entryId) as Promise<import('../src/types/market.js').MarketVisitHideoutResult>,
  updateLibrary: (patch: import('../src/types/market.js').EquipmentLibraryMetadataPatch) => ipcRenderer.invoke('market:update-library', patch) as Promise<import('../src/types/market.js').EquipmentLibraryEntry>,
  moveLibrary: (input: import('../src/types/market.js').EquipmentLibraryMoveInput) => ipcRenderer.invoke('market:move-library', input) as Promise<import('../src/types/market.js').EquipmentLibraryMoveResult>,
  deleteLibrary: (id: string) => ipcRenderer.invoke('market:delete-library', id) as Promise<boolean>,
  deleteLibraries: (ids: string[]) => ipcRenderer.invoke('market:delete-libraries', ids) as Promise<number>,
  removeLibrarySource: (sourceKey: string) => ipcRenderer.invoke('market:remove-library-source', sourceKey),
  openLibrarySource: (entryId: string, sourceKey: string) => ipcRenderer.invoke('market:open-library-source', { entryId, sourceKey }) as Promise<{ kind: import('../src/types/market.js').EquipmentLibrarySourceKind }>,
  saveEquipmentItem: (input: import('../src/types/market.js').EquipmentLibraryItemInput) => ipcRenderer.invoke('market:save-equipment-item', input) as Promise<import('../src/types/market.js').EquipmentLibraryEntry>,
  searchEquipmentItem: (input: import('../src/types/market.js').EquipmentTradeSearchRequest) => ipcRenderer.invoke('market:search-equipment', input) as Promise<import('../src/types/market.js').TradeSearchResult>,
  searchLibrary: (input: import('../src/types/market.js').TradeSearchRequest) => ipcRenderer.invoke('market:search-library', input) as Promise<import('../src/types/market.js').TradeSearchResult>,
  preparePriceCheck: (input: import('../src/types/market.js').TradePriceCheckPrepareRequest) => ipcRenderer.invoke('market:prepare-price-check', input) as Promise<import('../src/types/market.js').TradePriceCheckDraft>,
  openPriceCheckSearch: (realm: import('../src/types/market.js').MarketRealm, url: string): Promise<void> => ipcRenderer.invoke('market:open-price-check-search', realm, url),
  runPriceCheck: (input: import('../src/types/market.js').TradePriceCheckSearchRequest) => ipcRenderer.invoke('market:run-price-check', input) as Promise<import('../src/types/market.js').TradeSearchResult>,
  visitPriceCheckHideout: (contextId: string, listingId: string) => ipcRenderer.invoke('market:visit-price-check-hideout', contextId, listingId) as Promise<import('../src/types/market.js').MarketVisitHideoutResult>,
  listLeagues: (realm: import('../src/types/market.js').MarketRealm) => ipcRenderer.invoke('market:list-leagues', realm) as Promise<import('../src/types/market.js').TradeLeague[]>,
  getMonitoring: () => ipcRenderer.invoke('market:get-monitoring') as Promise<import('../src/types/market.js').MarketMonitoringSnapshot>,
  copySavedSearchToMonitoring: (searchId: string) => ipcRenderer.invoke('market:copy-saved-search-to-monitoring', searchId) as Promise<import('../src/types/market.js').PurchaseTarget>,
  monitorCurrentSearch: (name: string) => ipcRenderer.invoke('market:monitor-current-search', name) as Promise<import('../src/types/market.js').PurchaseTarget>,
  setMonitorTarget: (targetId: string, status: import('../src/types/market.js').PurchaseTargetStatus) => ipcRenderer.invoke('market:set-monitor-target', { targetId, status }) as Promise<import('../src/types/market.js').PurchaseTarget>,
  setMonitorPriority: (targetId: string, priority: import('../src/types/market.js').MonitorTaskPriority) => ipcRenderer.invoke('market:set-monitor-priority', { targetId, priority }) as Promise<import('../src/types/market.js').PurchaseTarget>,
  deleteMonitorTarget: (targetId: string) => ipcRenderer.invoke('market:delete-monitor-target', targetId) as Promise<boolean>,
  setMonitoringPaused: (paused: boolean) => ipcRenderer.invoke('market:set-monitor-paused', paused) as Promise<import('../src/types/market.js').MarketMonitoringSnapshot>,
  updateMonitorSettings: (patch: Partial<import('../src/types/market.js').MarketMonitorSettings>) => ipcRenderer.invoke('market:update-monitor-settings', patch) as Promise<import('../src/types/market.js').MarketMonitoringSnapshot>,
  previewMonitorSound: () => ipcRenderer.invoke('market:preview-monitor-sound') as Promise<void>,
  previewOpportunityOverlay: () => ipcRenderer.invoke('market:preview-opportunity-overlay') as Promise<void>,
  attemptMonitorOpportunity: (id: string) => ipcRenderer.invoke('market:attempt-opportunity', id) as Promise<import('../src/types/market.js').MarketOpportunityAttemptResult>,
  onStateChanged: (callback: (state: import('../src/types/market.js').MarketViewState) => void) => {
    const handler = (_event: unknown, state: import('../src/types/market.js').MarketViewState) => callback(state)
    ipcRenderer.on('market:state-changed', handler)
    return () => { ipcRenderer.removeListener('market:state-changed', handler) }
  },
  onPageListings: (callback: (payload: { realm: import('../src/types/market.js').MarketRealm; listings: import('../src/types/market.js').MarketPageListingSummary[] }) => void) => {
    const handler = (_event: unknown, payload: { realm: import('../src/types/market.js').MarketRealm; listings: import('../src/types/market.js').MarketPageListingSummary[] }) => callback(payload)
    ipcRenderer.on('market:page-listings', handler)
    return () => { ipcRenderer.removeListener('market:page-listings', handler) }
  },
  onFilterPickerState: (callback: (state: import('../src/types/market.js').MarketFilterPickerState) => void) => {
    const handler = (_event: unknown, state: import('../src/types/market.js').MarketFilterPickerState) => callback(state)
    ipcRenderer.on('market:filter-picker-state', handler)
    return () => { ipcRenderer.removeListener('market:filter-picker-state', handler) }
  },
  onLibraryChanged: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('market:library-changed', handler)
    return () => { ipcRenderer.removeListener('market:library-changed', handler) }
  },
  onSidebarRequest: (callback: (scope: import('../src/types/market.js').LibraryTreeScope) => void) => {
    const handler = (_event: unknown, scope: import('../src/types/market.js').LibraryTreeScope) => callback(scope)
    ipcRenderer.on('market:sidebar-request', handler)
    return () => { ipcRenderer.removeListener('market:sidebar-request', handler) }
  },
  onTryOnRequest: (callback: (entry: import('../src/types/market.js').EquipmentLibraryEntry) => void) => {
    const handler = (_event: unknown, payload: { entry?: import('../src/types/market.js').EquipmentLibraryEntry }) => {
      if (payload?.entry) callback(payload.entry)
    }
    ipcRenderer.on('market:try-on-request', handler)
    return () => { ipcRenderer.removeListener('market:try-on-request', handler) }
  },
  onMonitoringChanged: (callback: (snapshot: import('../src/types/market.js').MarketMonitoringSnapshot) => void) => {
    const handler = (_event: unknown, snapshot: import('../src/types/market.js').MarketMonitoringSnapshot) => callback(snapshot)
    ipcRenderer.on('market:monitoring-changed', handler)
    return () => { ipcRenderer.removeListener('market:monitoring-changed', handler) }
  },
  onOpenMonitoring: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('market:open-monitoring', handler)
    return () => { ipcRenderer.removeListener('market:open-monitoring', handler) }
  },
  onOpenTradeCenter: (callback: (options?: { borderless?: boolean }) => void) => {
    const handler = (_event: unknown, options?: { borderless?: boolean }) => callback(options)
    ipcRenderer.on('market:open-trade-center', handler)
    return () => { ipcRenderer.removeListener('market:open-trade-center', handler) }
  },
  onEscape: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('market:escape', handler)
    return () => { ipcRenderer.removeListener('market:escape', handler) }
  },
})

contextBridge.exposeInMainWorld('pob2Community', {
  activate: (bounds: import('../src/types/market.js').MarketBounds) => ipcRenderer.invoke('community:activate', bounds) as Promise<import('../src/types/community.js').CommunityViewState>,
  deactivate: () => ipcRenderer.invoke('community:deactivate') as Promise<void>,
  setBounds: (bounds: import('../src/types/market.js').MarketBounds) => ipcRenderer.invoke('community:set-bounds', bounds) as Promise<void>,
  navigate: (command: import('../src/types/community.js').CommunityNavigationCommand) => ipcRenderer.invoke('community:navigate', command) as Promise<void>,
  openExternal: () => ipcRenderer.invoke('community:open-external') as Promise<void>,
  reload: () => ipcRenderer.invoke('community:reload') as Promise<void>,
  getState: () => ipcRenderer.invoke('community:get-state') as Promise<import('../src/types/community.js').CommunityViewState>,
  onStateChanged: (callback: (state: import('../src/types/community.js').CommunityViewState) => void) => {
    const handler = (_event: unknown, state: import('../src/types/community.js').CommunityViewState) => callback(state)
    ipcRenderer.on('community:state-changed', handler)
    return () => { ipcRenderer.removeListener('community:state-changed', handler) }
  },
  onEscape: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('community:escape', handler)
    return () => { ipcRenderer.removeListener('community:escape', handler) }
  },
})

contextBridge.exposeInMainWorld('pob2Reference', {
  activate: (bounds: import('../src/types/market.js').MarketBounds) => ipcRenderer.invoke('reference:activate', bounds) as Promise<import('../src/types/reference.js').ReferenceBrowserState>,
  deactivate: () => ipcRenderer.invoke('reference:deactivate') as Promise<void>,
  setBounds: (bounds: import('../src/types/market.js').MarketBounds) => ipcRenderer.invoke('reference:set-bounds', bounds) as Promise<void>,
  openTab: (site: import('../src/types/reference.js').ReferenceSiteConfig) => ipcRenderer.invoke('reference:open-tab', site) as Promise<import('../src/types/reference.js').ReferenceBrowserState>,
  activateTab: (id: string) => ipcRenderer.invoke('reference:activate-tab', id) as Promise<void>,
  closeTab: (id: string) => ipcRenderer.invoke('reference:close-tab', id) as Promise<import('../src/types/reference.js').ReferenceBrowserState>,
  navigate: (command: import('../src/types/reference.js').ReferenceNavigationCommand) => ipcRenderer.invoke('reference:navigate', command) as Promise<void>,
  openExternal: () => ipcRenderer.invoke('reference:open-external') as Promise<void>,
  getState: () => ipcRenderer.invoke('reference:get-state') as Promise<import('../src/types/reference.js').ReferenceBrowserState>,
  onStateChanged: (callback: (state: import('../src/types/reference.js').ReferenceBrowserState) => void) => {
    const handler = (_event: unknown, state: import('../src/types/reference.js').ReferenceBrowserState) => callback(state)
    ipcRenderer.on('reference:state-changed', handler)
    return () => { ipcRenderer.removeListener('reference:state-changed', handler) }
  },
  onOpenRequested: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('reference:open-requested', handler)
    return () => { ipcRenderer.removeListener('reference:open-requested', handler) }
  },
  onPoeNinjaImport: (callback: (event: import('../src/types/reference.js').ReferencePoeNinjaImportEvent) => void) => {
    const handler = (_event: unknown, value: import('../src/types/reference.js').ReferencePoeNinjaImportEvent) => callback(value)
    ipcRenderer.on('reference:poe-ninja-import', handler)
    return () => { ipcRenderer.removeListener('reference:poe-ninja-import', handler) }
  },
})

contextBridge.exposeInMainWorld('pob2CurrencyMarket', {
  listLeagues: (realm: import('../src/types/market.js').MarketRealm) => ipcRenderer.invoke('currency-market:list-leagues', realm) as Promise<import('../src/types/currencyMarket.js').CurrencyMarketLeague[]>,
  get: (realm: import('../src/types/market.js').MarketRealm, forceRefresh = false, leagueId?: string) => ipcRenderer.invoke('currency-market:get', realm, forceRefresh, leagueId) as Promise<import('../src/types/currencyMarket.js').CurrencyMarketState>,
  peek: (realm: import('../src/types/market.js').MarketRealm, leagueId: string) => ipcRenderer.invoke('currency-market:peek', realm, leagueId) as Promise<import('../src/types/currencyMarket.js').CurrencyMarketState | undefined>,
  onChanged: (callback: (state: import('../src/types/currencyMarket.js').CurrencyMarketState) => void) => {
    const handler = (_event: unknown, state: import('../src/types/currencyMarket.js').CurrencyMarketState) => callback(state)
    ipcRenderer.on('currency-market:changed', handler)
    return () => { ipcRenderer.removeListener('currency-market:changed', handler) }
  },
})

contextBridge.exposeInMainWorld('pob2LiveFilter', {
  get: (realm: string, league: string) => ipcRenderer.invoke('live-filter:request', realm, league, 'get'),
  run: (realm: string, league: string, operation: string, value: unknown, expectedId: string) => ipcRenderer.invoke('live-filter:request', realm, league, operation, value, expectedId),
  manage: (realm: string, planId: string, operation: string, value: unknown) => ipcRenderer.invoke('live-filter:manage', realm, planId, operation, value),
  detectDirectory: (realm: string) => ipcRenderer.invoke('live-filter:detect-directory', realm),
  neversinkList: (force?: boolean) => ipcRenderer.invoke('live-filter:neversink-list', force === true),
  neversinkDownload: (payload: { url: string; tag: string }) => ipcRenderer.invoke('live-filter:neversink-download', payload),
  onChanged: (callback: (state: import('../src/types/liveFilter.js').LiveFilterState) => void) => {
    const handler = (_event: unknown, state: import('../src/types/liveFilter.js').LiveFilterState) => callback(state)
    ipcRenderer.on('live-filter:changed', handler)
    return () => { ipcRenderer.removeListener('live-filter:changed', handler) }
  },
})

contextBridge.exposeInMainWorld('pob2Updater', {
  check: (channel?: string) => ipcRenderer.invoke('updater:check', channel),
  install: () => ipcRenderer.invoke('updater:install'),
  testDownload: (channel: 'release' | 'dev') => ipcRenderer.invoke('updater:test-download', channel),
  cancelDownloadTest: () => ipcRenderer.invoke('updater:cancel-download-test'),
  getDownloadTest: () => ipcRenderer.invoke('updater:get-download-test'),
  onDownloadTest: (callback: (state: import('../src/types/appUpdater.js').DownloadTestState) => void) => {
    const handler = (_event: unknown, state: import('../src/types/appUpdater.js').DownloadTestState) => callback(state)
    ipcRenderer.on('updater:download-test-state', handler)
    return () => ipcRenderer.removeListener('updater:download-test-state', handler)
  },
  restartsAfterInstall: process.platform === 'win32',
  ready: () => ipcRenderer.send('updater:renderer-ready'),
  setConfig: (config: { channel?: string; intervalMinutes?: number }) => ipcRenderer.send('updater:set-config', config),
  setProxyDomains: (domains: string[]) => ipcRenderer.send('updater:set-proxy-domains', domains),
  getProxyDomains: () => ipcRenderer.invoke('updater:get-proxy-domains') as Promise<{ builtin: string[]; user: string[] }>,
  restartTimer: () => ipcRenderer.send('updater:restart-timer'),
  onState: (callback: (state: import('../src/types/appUpdater.js').UpdateState) => void) => {
    const handler = (_event: unknown, state: import('../src/types/appUpdater.js').UpdateState) => callback(state)
    ipcRenderer.on('updater:state', handler)
    return () => ipcRenderer.removeListener('updater:state', handler)
  },
})
