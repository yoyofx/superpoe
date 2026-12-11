import { webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { restoreBuildBeforeAutoUpdate, setBuildAutoUpdate, startBuildAutoUpdates } from '@/engine/buildAutoUpdate'
import { encodeXmlToCode } from '@/engine/buildCode'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import { useTreeStore } from '@/store/treeStore'
import type { SavedBuild } from '@/types/tree'

const tree = parseTreeDataResource(JSON.parse(readFileSync('public/data/tree-web-0_5.json', 'utf8')), '0_5')
const classId = Object.keys(tree.constants.classes)[0]
const nodeId = Object.keys(tree.nodes).find((id) => tree.nodes[id].type === 'Normal')
const url = 'https://poe.ninja/poe2/builds/test/character/test/test'

function buildCode(level: number) {
  return encodeXmlToCode(`<PathOfBuilding2><Build level="${level}"/><Tree><Spec treeVersion="0_5" classId="${classId}" nodes="${nodeId}"/></Tree></PathOfBuilding2>`)
}

const original: SavedBuild = {
  id: 'test', name: 'My build', source: 'poe-ninja', sourceUrl: url, realm: 'global',
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  treeVersion: '0_5', selectedClassId: classId, selectedAscendancyId: '', characterLevel: 85,
  importedBuildCode: buildCode(85), weaponSetMode: 0, nodeWeaponSets: {}, nodeAttributeSelections: {},
  masterySelections: {}, allocatedNodes: [],
}

const current = () => useTreeStore.getState().savedBuilds[0]
const fetchSource = vi.fn<() => Promise<{ code: string }>>()
let runner: ReturnType<typeof startBuildAutoUpdates> | undefined
let isEditing = false

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-12-08T00:00:00Z'))
  const storage = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) })
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setInterval, clearInterval, pob2Desktop: { importPoeNinja: fetchSource } }))
  vi.stubGlobal('crypto', webcrypto)
  useTreeStore.setState({ savedBuilds: [original], treeData: tree })
  isEditing = false
  fetchSource.mockReset()
})

afterEach(() => {
  runner?.dispose()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('saved build auto-updates', () => {
  it('updates the library and restores its previous content, then waits for another source version', async () => {
    fetchSource.mockResolvedValue({ code: buildCode(91) })
    runner = startBuildAutoUpdates(() => false, () => {})
    setBuildAutoUpdate(original.id, true)
    await vi.waitFor(() => expect(current().characterLevel).toBe(91))
    expect(current().name).toBe(original.name)
    expect(current().autoUpdate?.backup?.importedBuildCode).toBe(original.importedBuildCode)
    useTreeStore.getState().loadSavedBuilds()
    restoreBuildBeforeAutoUpdate(original.id)
    expect(current().characterLevel).toBe(85)
    expect(current().autoUpdate?.enabled).toBe(true)
    await vi.advanceTimersByTimeAsync(4 * 60_000)
    expect(fetchSource).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60_000 + 15_000)
    await vi.waitFor(() => expect(fetchSource).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(Date.parse(current().autoUpdate?.lastCheckedAt || '')).toBeGreaterThanOrEqual(Date.parse('2026-12-08T00:05:00Z')))
    expect(current().characterLevel).toBe(85)
  })

  it('queues a new version until editing ends and backs up the most recent local save', async () => {
    isEditing = true
    fetchSource.mockResolvedValue({ code: buildCode(91) })
    runner = startBuildAutoUpdates(() => isEditing, () => {})
    setBuildAutoUpdate(original.id, true)
    await vi.waitFor(() => expect(current().autoUpdate?.pending?.characterLevel).toBe(91))
    expect(current().characterLevel).toBe(85)
    useTreeStore.getState().updateSavedBuild(original.id, (build) => ({ ...build, characterLevel: 88, importedBuildCode: buildCode(88) }))
    isEditing = false
    runner.wake()
    await vi.waitFor(() => expect(current().characterLevel).toBe(91))
    expect(current().autoUpdate?.backup?.characterLevel).toBe(88)
    expect(current().autoUpdate?.pending).toBeUndefined()
  })

  it('clears a failed check when the source is unchanged, even without local tree data', async () => {
    const fetchTree = vi.fn().mockRejectedValue(new Error('Tree data unavailable'))
    vi.stubGlobal('fetch', fetchTree)
    useTreeStore.setState({ treeData: null })
    fetchSource.mockRejectedValueOnce(new Error('Source unavailable'))
      .mockResolvedValue({ code: original.importedBuildCode! })
    runner = startBuildAutoUpdates(() => false, () => {})
    setBuildAutoUpdate(original.id, true)
    await vi.waitFor(() => expect(current().autoUpdate?.lastError).toBe('Source unavailable'))

    await vi.advanceTimersByTimeAsync(5 * 60_000 + 15_000)
    await vi.waitFor(() => expect(current().autoUpdate?.sourceHash).toBeDefined())
    expect(current().autoUpdate?.lastError).toBeUndefined()
    expect(current().autoUpdate?.lastAppliedAt).toBeUndefined()
    expect(current().updatedAt).toBe(original.updatedAt)
    expect(fetchTree).not.toHaveBeenCalled()
  })

  it('keeps local content on failure, retries automatically, and discards a response after the switch is turned off', async () => {
    let finishRetry: (value: { code: string }) => void = () => {}
    fetchSource.mockRejectedValueOnce(new Error('Source unavailable'))
      .mockImplementationOnce(() => new Promise((resolve) => { finishRetry = resolve }))
    const progress = vi.fn()
    runner = startBuildAutoUpdates(() => false, progress)
    setBuildAutoUpdate(original.id, true)
    await vi.waitFor(() => expect(current().autoUpdate?.lastError).toBe('Source unavailable'))
    expect(current().characterLevel).toBe(85)
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 15_000)
    await vi.waitFor(() => expect(fetchSource).toHaveBeenCalledTimes(2))
    setBuildAutoUpdate(original.id, false)
    finishRetry({ code: buildCode(91) })
    await vi.waitFor(() => expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ checkingId: null })))
    expect(current().characterLevel).toBe(85)
    expect(current().autoUpdate?.enabled).toBe(false)
    expect(current().autoUpdate?.backup).toBeUndefined()
  })
})
