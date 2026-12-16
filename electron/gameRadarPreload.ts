import { contextBridge, ipcRenderer } from 'electron'
import type { GameRadarLog, GameRadarRouteMode, GameRadarStatus } from '../src/types/gameRadar.js'

import type { GameRadarIconLayer } from '../src/types/gameRadarIcons.js'

contextBridge.exposeInMainWorld('pob2GameRadar', {
  getStatus: () => ipcRenderer.invoke('game-radar:get-status') as Promise<GameRadarStatus | null>,
  openDiagnostics: () => ipcRenderer.invoke('game-radar:open-diagnostics') as Promise<void>,
  getDiagnostics: () => ipcRenderer.invoke('game-radar:get-diagnostics') as Promise<GameRadarLog>,
  copyDiagnostics: () => ipcRenderer.invoke('game-radar:copy-diagnostics') as Promise<void>,
  openSettings: () => ipcRenderer.invoke('game-radar:open-settings') as Promise<void>,
  setEnabled: (enabled: boolean) => ipcRenderer.invoke('game-radar:set-enabled', enabled) as Promise<void>,
  setShowOutline: (enabled: boolean) => ipcRenderer.invoke('game-radar:set-show-outline', enabled) as Promise<void>,
  setIconLayer: (layer: GameRadarIconLayer, enabled: boolean) => ipcRenderer.invoke('game-radar:set-icon-layer', layer, enabled) as Promise<void>,
  setMarkerScale: (scale: number) => ipcRenderer.invoke('game-radar:set-marker-scale', scale) as Promise<void>,
  setOutlineOpacity: (opacity: number) => ipcRenderer.invoke('game-radar:set-outline-opacity', opacity) as Promise<void>,
  setMultiRoute: (enabled: boolean) => ipcRenderer.invoke('game-radar:set-multi-route', enabled) as Promise<void>,
  setRoute: (mode: GameRadarRouteMode, target: string) => ipcRenderer.invoke('game-radar:set-route', mode, target) as Promise<void>,
  onStatusChanged: (callback: (status: GameRadarStatus) => void) => {
    const handler = (_event: unknown, status: GameRadarStatus) => callback(status)
    ipcRenderer.on('game-radar:status-changed', handler)
    return () => { ipcRenderer.removeListener('game-radar:status-changed', handler) }
  },
})
