import { afterEach, expect, it, vi } from 'vitest'
import { useTreeStore } from '@/store/treeStore'

vi.mock('@/i18n/translationLoader', async (loadOriginal) => ({
  ...await loadOriginal<typeof import('@/i18n/translationLoader')>(),
  loadTranslations: async () => undefined,
}))

const original = useTreeStore.getState()

afterEach(() => {
  vi.unstubAllGlobals()
  useTreeStore.setState(original, true)
})

function treeResource(version: string) {
  return Response.json({
    version: { version }, nodes: {}, groups: {},
    constants: { classes: {}, min_x: 0, max_x: 0, min_y: 0, max_y: 0 },
  })
}

it('loads the imported tree version even while cold-start tree data is pending', async () => {
  let finishBoot!: (response: Response) => void
  const boot = new Promise<Response>((resolve) => { finishBoot = resolve })
  const fetchTree = vi.fn((url: string) => url.includes('0_5') ? boot : Promise.resolve(treeResource('0_4')))
  vi.stubGlobal('fetch', fetchTree)

  useTreeStore.setState({ treeVersion: '0_5', treeData: null })
  const bootLoad = useTreeStore.getState().loadTreeData()
  await vi.waitFor(() => expect(fetchTree).toHaveBeenCalledWith('/data/tree-web-0_5.json'))

  useTreeStore.setState({ treeVersion: '0_4' })
  const importedLoad = useTreeStore.getState().loadTreeData()
  expect(useTreeStore.getState().loadTreeData()).toBe(importedLoad)
  await importedLoad
  finishBoot(treeResource('0_5'))
  await bootLoad

  expect(useTreeStore.getState().treeData?.version.version).toBe('0_4')
  expect(useTreeStore.getState().loading).toBe(false)
})
