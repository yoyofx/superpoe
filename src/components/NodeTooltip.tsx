import { useMemo } from 'react'
import { NodeTooltipView } from './NodeTooltipView'
import { useTreeStore } from '@/store/treeStore'

export function NodeTooltip() {
  const treeData = useTreeStore((s) => s.treeData)
  const className = useTreeStore((s) => s.treeData?.constants.classes[s.selectedClassId]?.name)
  const hoveredNodeId = useTreeStore((s) => s.hoveredNodeId)
  const mouseX = useTreeStore((s) => s.mouseX)
  const mouseY = useTreeStore((s) => s.mouseY)
  const nodeAttributeSelections = useTreeStore((s) => s.nodeAttributeSelections)
  const getActivePobTreeJewelItems = useTreeStore((s) => s.getActivePobTreeJewelItems)
  const pobBuildRevision = useTreeStore((s) => s.pobBuildRevision)
  const language = useTreeStore((s) => s.language)
  useTreeStore((s) => s.translationRevision)

  const passiveJewels = useMemo(() => {
    return getActivePobTreeJewelItems()
  }, [getActivePobTreeJewelItems, pobBuildRevision])
  const nodeId = hoveredNodeId || ''
  const node = nodeId && treeData ? treeData.nodes[nodeId] : undefined
  return <NodeTooltipView node={node} selection={nodeAttributeSelections[nodeId]} className={className} language={language}
    mouseX={mouseX} mouseY={mouseY} socketedJewel={passiveJewels[nodeId]} />
}
