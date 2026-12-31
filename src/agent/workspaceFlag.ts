import { useSyncExternalStore } from 'react'
const key = 'superpoe.agent.workspace'
const event = 'agent-workspace-change'
function read() {
  try {
    return localStorage.getItem(key) !== 'off'
  } catch {
    return true
  }
}
function subscribe(cb: () => void) {
  window.addEventListener(event, cb)
  window.addEventListener('storage', cb)
  return () => {
    window.removeEventListener(event, cb)
    window.removeEventListener('storage', cb)
  }
}
export const useWorkspaceEnabled = () => useSyncExternalStore(subscribe, read, () => true)
export function changeWorkspace(enabled: boolean) {
  localStorage.setItem(key, enabled ? 'on' : 'off')
  window.dispatchEvent(new Event(event))
}
