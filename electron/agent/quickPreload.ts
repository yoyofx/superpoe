import { contextBridge, ipcRenderer } from 'electron'
import type { AgentContext, AgentConversation, AgentQuickBridge } from '../../src/types/agent.js'

function subscribe<T>(channel: string, callback: (value: T) => void): () => void {
  const handler = (_event: unknown, value: T) => callback(value)
  ipcRenderer.on(channel, handler)
  return () => { ipcRenderer.removeListener(channel, handler) }
}

const bridge: AgentQuickBridge = {
  getConversation: () => ipcRenderer.invoke('agent:get-conversation'),
  cancel: (id) => ipcRenderer.invoke('agent:cancel', id),
  openSource: (url) => ipcRenderer.invoke('agent:open-source', url),
  newConversation: () => ipcRenderer.invoke('agent:new-conversation'),
  switchConversation: (id) => ipcRenderer.invoke('agent:switch-conversation', id),
  clearConversation: (id) => ipcRenderer.invoke('agent:clear-conversation', id),
  onConversation: (callback) => subscribe<AgentConversation>('agent:conversation', callback),
  ask: (text, itemTexts, comparisonSlot, comparisonCode, gameOnly) => ipcRenderer.invoke('agent:quick-ask', text, itemTexts, comparisonSlot, comparisonCode, gameOnly),
  getContext: () => ipcRenderer.invoke('agent:quick-context'),
  onContext: (callback) => subscribe<AgentContext>('agent:context', callback),
  close: () => ipcRenderer.invoke('agent:quick-close'),
  openPanel: () => ipcRenderer.invoke('agent:quick-open-panel'),
}
contextBridge.exposeInMainWorld('pob2AgentQuick', bridge)
