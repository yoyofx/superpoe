import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('pob2EquipmentCalculator', {
  close: () => ipcRenderer.invoke('equipment-calculator:close') as Promise<void>,
  getPayload: () => ipcRenderer.invoke('equipment-calculator:get-payload') as Promise<import('../src/types/equipmentCalculator.js').EquipmentCalculatorPayload | null>,
  getListening: () => ipcRenderer.invoke('equipment-calculator:get-listening') as Promise<boolean>,
  setListening: (enabled: boolean) => ipcRenderer.invoke('equipment-calculator:set-listening', enabled) as Promise<boolean>,
  getOpacity: () => ipcRenderer.invoke('equipment-calculator:get-opacity') as Promise<number>,
  setOpacity: (opacity: number) => ipcRenderer.invoke('equipment-calculator:set-opacity', opacity) as Promise<void>,
  onPayload: (callback: (payload: import('../src/types/equipmentCalculator.js').EquipmentCalculatorPayload) => void) => {
    const handler = (_event: unknown, payload: import('../src/types/equipmentCalculator.js').EquipmentCalculatorPayload) => callback(payload)
    ipcRenderer.on('equipment-calculator:payload', handler)
    return () => { ipcRenderer.removeListener('equipment-calculator:payload', handler) }
  },
  onListeningChanged: (callback: (enabled: boolean) => void) => {
    const handler = (_event: unknown, enabled: boolean) => callback(enabled)
    ipcRenderer.on('equipment-calculator:listening-changed', handler)
    return () => { ipcRenderer.removeListener('equipment-calculator:listening-changed', handler) }
  },
})

contextBridge.exposeInMainWorld('pob2Desktop', {
  initPobLua: () => ipcRenderer.invoke('pob2:lua-init'),
  comparePobLuaEquipment: (payload: unknown) => ipcRenderer.invoke('pob2:lua-compare-equipment', payload),
})
