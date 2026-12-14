export type MarketShortcutTab = 'listings' | 'favorites' | 'searches'
export type MarketPanel = 'filters' | MarketShortcutTab | 'price' | 'find-better' | 'live' | 'opportunity-history' | null

export function isMarketShortcut(panel: MarketPanel): panel is MarketShortcutTab {
  return panel === 'listings' || panel === 'favorites' || panel === 'searches'
}

export function canProbeInitialFilter(panel: MarketPanel): boolean {
  return panel === null || panel === 'listings'
}

export function canSendOfficialFilter(panel: MarketPanel): boolean {
  return panel === 'filters' || panel === 'listings'
}

export function shortcutLoadCommand(tab: MarketShortcutTab): 'read-listings' | 'list-favorites' | 'list-searches' {
  switch (tab) {
    case 'listings': return 'read-listings'
    case 'favorites': return 'list-favorites'
    case 'searches': return 'list-searches'
  }
}
