import { decodeCodeToXml } from '@/engine/buildCode'
import { normalizePobBuildCode } from '@/engine/pobItemCompatibility'
import { requestPoe2dbImport } from '@/engine/poe2dbImport'
import { requestPoeNinjaImport } from '@/engine/poeNinjaImport'
import { prepareSavedBuildContent, useTreeStore } from '@/store/treeStore'
import type { SavedBuild, SavedBuildAutoUpdate, SavedBuildContent } from '@/types/tree'

const SYNC_INTERVAL = 5 * 60_000

export function canCheckBuildUpdate(build: SavedBuild): build is SavedBuild & { sourceUrl: string } {
  return Boolean(build.sourceUrl && (build.source === 'poe-ninja' || build.source === 'wegame'))
}

export function fetchBuildUpdate(build: SavedBuild & { sourceUrl: string }): Promise<{ code: string }> {
  return build.source === 'poe-ninja'
    ? requestPoeNinjaImport(build.sourceUrl)
    : requestPoe2dbImport(build.sourceUrl)
}

export function setBuildAutoUpdate(id: string, enabled: boolean): void {
  useTreeStore.getState().updateSavedBuild(id, (build) => {
    if (!canCheckBuildUpdate(build) || Boolean(build.autoUpdate?.enabled) === enabled) return build
    return { ...build, autoUpdate: { enabled, backup: build.autoUpdate?.backup } }
  })
}

export function restoreBuildBeforeAutoUpdate(id: string): void {
  useTreeStore.getState().updateSavedBuild(id, (build) => {
    const settings = build.autoUpdate
    if (!settings?.backup) return build
    return replaceSavedContent(build, settings.backup, {
      ...settings, backup: undefined, pending: undefined, lastAppliedAt: undefined,
    })
  })
}

function savedContent(build: SavedBuildContent): SavedBuildContent {
  const {
    treeVersion, selectedClassId, selectedAscendancyId, characterLevel, importedBuildCode,
    weaponSetMode, activeWeaponSet, nodeWeaponSets, nodeAttributeSelections, masterySelections,
    allocatedNodes, calculationProfiles, activeCalculationProfileId,
  } = build
  return {
    treeVersion, selectedClassId, selectedAscendancyId, characterLevel, importedBuildCode,
    weaponSetMode, activeWeaponSet, nodeWeaponSets, nodeAttributeSelections, masterySelections,
    allocatedNodes, calculationProfiles, activeCalculationProfileId,
  }
}

function replaceSavedContent(build: SavedBuild, content: SavedBuildContent, autoUpdate: SavedBuildAutoUpdate): SavedBuild {
  // Include optional keys so restoring an older snapshot also removes fields absent from it.
  return {
    ...build, ...savedContent(content),
    autoUpdate, nativeRevision: (build.nativeRevision || 0) + 1, updatedAt: new Date().toISOString(),
  }
}

function applyUpdate(build: SavedBuild, content: SavedBuildContent, settings: SavedBuildAutoUpdate): SavedBuild {
  return replaceSavedContent(build, content, {
    ...settings, pending: undefined, backup: savedContent(build), lastAppliedAt: new Date().toISOString(),
    lastError: undefined,
  })
}

function sourceXml(code: string): string {
  return decodeCodeToXml(code).trim().replace(/\r\n/g, '\n')
}

function matchesSource(code: string | null | undefined, xml: string): boolean {
  if (!code) return false
  try { return sourceXml(normalizePobBuildCode(code)) === xml }
  catch { return false }
}

async function hashSource(xml: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(xml))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function createImportedBuildAutoUpdate(code: string): Promise<SavedBuildAutoUpdate> {
  const xml = sourceXml(normalizePobBuildCode(code.trim()))
  return { enabled: true, sourceHash: await hashSource(xml), lastCheckedAt: new Date().toISOString() }
}

export interface BuildAutoUpdateProgress {
  checkingId: string | null
  writeFailures: ReadonlyMap<string, string>
}

export function startBuildAutoUpdates(isEditing: (id: string) => boolean, onProgress: (progress: BuildAutoUpdateProgress) => void) {
  const writeFailures = new Map<string, { settings: SavedBuildAutoUpdate; retryAt: number; message: string }>()
  let disposed = false
  let running = false
  let checkingId: string | null = null

  function report() {
    onProgress({ checkingId, writeFailures: new Map(Array.from(writeFailures, ([id, failure]) => [id, failure.message])) })
  }

  function updateCurrent(snapshot: SavedBuild, update: (current: SavedBuild) => SavedBuild) {
    if (disposed) return
    useTreeStore.getState().updateSavedBuild(snapshot.id, (current) => {
      return current.autoUpdate === snapshot.autoUpdate && current.sourceUrl === snapshot.sourceUrl && current.source === snapshot.source
        ? update(current)
        : current
    })
  }

  async function sync(build: SavedBuild & { sourceUrl: string; autoUpdate: SavedBuildAutoUpdate }) {
    const previous = build.autoUpdate
    if (previous.pending && !isEditing(build.id)) {
      const content = previous.pending
      updateCurrent(build, (current) => {
        if (current.importedBuildCode === content.importedBuildCode) {
          return { ...current, autoUpdate: { ...previous, pending: undefined } }
        }
        return applyUpdate(current, content, previous)
      })
      return
    }

    try {
      const code = normalizePobBuildCode((await fetchBuildUpdate(build)).code.trim())
      if (disposed) return
      const xml = sourceXml(code)
      const hash = await hashSource(xml)
      let content = previous.pending
      if (hash !== previous.sourceHash) {
        content = matchesSource(build.importedBuildCode, xml) ? undefined : await prepareSavedBuildContent(code)
      }
      updateCurrent(build, (current) => {
        const settings: SavedBuildAutoUpdate = {
          ...previous, sourceHash: hash, lastCheckedAt: new Date().toISOString(), lastError: undefined,
        }
        if (!content || matchesSource(current.importedBuildCode, xml)) {
          return { ...current, autoUpdate: { ...settings, pending: undefined } }
        }
        return isEditing(current.id)
          ? { ...current, autoUpdate: { ...settings, pending: content } }
          : applyUpdate(current, content, settings)
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      updateCurrent(build, (current) => ({
        ...current, autoUpdate: { ...previous, lastCheckedAt: new Date().toISOString(), lastError: message },
      }))
    }
  }

  function due(build: SavedBuild): build is SavedBuild & { sourceUrl: string; autoUpdate: SavedBuildAutoUpdate } {
    const settings = build.autoUpdate
    if (!settings?.enabled || !canCheckBuildUpdate(build)) return false
    const writeFailure = writeFailures.get(build.id)
    if (writeFailure?.settings === settings && Date.now() < writeFailure.retryAt) return false
    if (settings.pending && !isEditing(build.id)) return true
    const lastCheck = Date.parse(settings.lastCheckedAt || '')
    return !Number.isFinite(lastCheck) || Date.now() - lastCheck >= SYNC_INTERVAL
  }

  async function run() {
    if (disposed || running) return
    running = true
    try {
      while (!disposed) {
        const builds = useTreeStore.getState().savedBuilds
        for (const [id, failure] of writeFailures) {
          if (!builds.some((build) => build.id === id && build.autoUpdate === failure.settings)) writeFailures.delete(id)
        }
        const build = builds.find(due)
        if (!build) break
        checkingId = build.id
        report()
        try {
          await sync(build)
          writeFailures.delete(build.id)
        } catch (error) {
          writeFailures.set(build.id, {
            settings: build.autoUpdate,
            retryAt: Date.now() + SYNC_INTERVAL,
            message: error instanceof Error ? error.message : String(error),
          })
        }
      }
    } finally {
      running = false
      checkingId = null
      if (!disposed) report()
    }
  }

  const wake = () => { if (!running && !disposed) queueMicrotask(() => void run()) }
  const unsubscribe = useTreeStore.subscribe((state, previous) => {
    if (state.savedBuilds !== previous.savedBuilds) wake()
  })
  const timer = window.setInterval(wake, 15_000)
  window.addEventListener('online', wake)
  wake()

  return {
    wake,
    dispose() {
      disposed = true
      unsubscribe()
      window.clearInterval(timer)
      window.removeEventListener('online', wake)
    },
  }
}
