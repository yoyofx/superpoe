import { contextBridge, ipcRenderer } from 'electron'
import type { GameOverlayToolbarEntry } from './gameOverlayToolbar.js'

contextBridge.exposeInMainWorld('pob2OverlayToolbar', {
  onChanged: (callback: (entries: GameOverlayToolbarEntry[]) => void) => {
    ipcRenderer.on('game-overlays:toolbar-changed', (_event, entries: GameOverlayToolbarEntry[]) => callback(entries))
  },
  activateFeature: (id: string) => ipcRenderer.invoke('game-overlays:activate-feature', id) as Promise<void>,
  closeRadialMenu: () => ipcRenderer.invoke('game-overlays:close-radial-menu') as Promise<void>,
  openSettings: () => ipcRenderer.invoke('game-overlays:open-page') as Promise<void>,
  moveBy: (dx: number, dy: number) => ipcRenderer.send('game-overlays:move-toolbar', dx, dy),
  finishMove: () => ipcRenderer.invoke('game-overlays:finish-toolbar-move') as Promise<void>,
})
