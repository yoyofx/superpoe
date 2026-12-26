import type { ReferenceCategory, ReferenceSiteConfig } from '@/types/reference'

export type ReferenceSiteChange = { action: 'save'; id: string; name: string; url: string; category?: ReferenceCategory }
  | { action: 'remove'; id: string }
  | { action: 'toggleFavorite'; id: string }
  | { action: 'restoreDefaults' }

interface ReferenceSitesBridge {
  read: () => Promise<ReferenceSiteConfig[]>
  change: (operation: ReferenceSiteChange) => Promise<ReferenceSiteConfig[]>
}

export function createReferenceSitesStore(bridge: ReferenceSitesBridge) {
  const listeners = new Set<(sites: ReferenceSiteConfig[]) => void>()
  let latest: ReferenceSiteConfig[] | undefined
  let pending = Promise.resolve()

  function run(action: () => Promise<ReferenceSiteConfig[]>) {
    const result = pending.then(async () => {
      const sites = await action()
      latest = sites
      for (const listener of listeners) listener(sites)
      return sites
    })
    pending = result.then(() => undefined, () => undefined)
    return result
  }

  return {
    read: () => run(() => bridge.read()),
    change: (operation: ReferenceSiteChange) => run(() => bridge.change(operation)),
    subscribe(listener: (sites: ReferenceSiteConfig[]) => void) {
      listeners.add(listener)
      if (latest) listener(latest)
      return () => { listeners.delete(listener) }
    },
  }
}
