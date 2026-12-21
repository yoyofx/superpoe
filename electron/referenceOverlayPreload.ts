import { contextBridge, ipcRenderer } from 'electron'
import type {
  ReferenceBrowserState,
  ReferenceNavigationCommand,
  ReferencePoeNinjaImportEvent,
  ReferenceSiteConfig,
} from '../src/types/reference.js'

contextBridge.exposeInMainWorld('pob2Reference', {
  activate: (bounds: unknown) => ipcRenderer.invoke('reference-overlay:activate', bounds) as Promise<ReferenceBrowserState>,
  deactivate: () => ipcRenderer.invoke('reference-overlay:deactivate') as Promise<void>,
  setBounds: (bounds: unknown) => ipcRenderer.invoke('reference-overlay:set-bounds', bounds) as Promise<void>,
  openTab: (site: ReferenceSiteConfig) => ipcRenderer.invoke('reference-overlay:open-tab', site) as Promise<ReferenceBrowserState>,
  activateTab: (id: string) => ipcRenderer.invoke('reference-overlay:activate-tab', id) as Promise<void>,
  closeTab: (id: string) => ipcRenderer.invoke('reference-overlay:close-tab', id) as Promise<ReferenceBrowserState>,
  navigate: (command: ReferenceNavigationCommand) => ipcRenderer.invoke('reference-overlay:navigate', command) as Promise<void>,
  openExternal: () => ipcRenderer.invoke('reference-overlay:open-external') as Promise<void>,
  getState: () => ipcRenderer.invoke('reference-overlay:get-state') as Promise<ReferenceBrowserState>,
  onStateChanged: (callback: (state: ReferenceBrowserState) => void) => {
    const handler = (_event: unknown, state: ReferenceBrowserState) => callback(state)
    ipcRenderer.on('reference-overlay:state-changed', handler)
    return () => { ipcRenderer.removeListener('reference-overlay:state-changed', handler) }
  },
  onOpenRequested: (callback: () => void) => {
    const handler = () => callback()
    ipcRenderer.on('reference-overlay:open-requested', handler)
    return () => { ipcRenderer.removeListener('reference-overlay:open-requested', handler) }
  },
  onPoeNinjaImport: (callback: (event: ReferencePoeNinjaImportEvent) => void) => {
    const handler = (_event: unknown, value: ReferencePoeNinjaImportEvent) => callback(value)
    ipcRenderer.on('reference-overlay:poe-ninja-import', handler)
    return () => { ipcRenderer.removeListener('reference-overlay:poe-ninja-import', handler) }
  },
})

contextBridge.exposeInMainWorld('pob2ReferenceOverlayWindow', {
  close: () => ipcRenderer.invoke('reference-overlay:close') as Promise<void>,
  getOpacity: () => ipcRenderer.invoke('reference-overlay:get-opacity') as Promise<number>,
  setOpacity: (opacity: number) => ipcRenderer.invoke('reference-overlay:set-opacity', opacity) as Promise<void>,
})
