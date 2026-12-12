import { TreePixiCanvas } from '@/components/TreePixiCanvas'
import { inspectJewelRadius } from '@/engine/pobLuaClient'
import { useTranslation } from '@/i18n/useTranslation'
import { useTreeStore } from '@/store/treeStore'

export function ElectronTreePixiCanvas() {
  const { lang } = useTranslation()
  return <TreePixiCanvas lang={lang} useCanvasState={useTreeStore}
    getCanvasState={useTreeStore.getState} inspectJewelRadius={inspectJewelRadius} />
}
