import { contextBridge, ipcRenderer } from 'electron'
import type { GameOverlayToolbarEntry } from './gameOverlayToolbar.js'

contextBridge.exposeInMainWorld('pob2OverlayToolbar', {
  onChanged: (callback: (entries: GameOverlayToolbarEntry[]) => void) => {
    ipcRenderer.on('game-overlays:toolbar-changed', (_event, entries: GameOverlayToolbarEntry[]) => callback(entries))
  },
  openSettings: () => ipcRenderer.invoke('game-overlays:open-page') as Promise<void>,
})
