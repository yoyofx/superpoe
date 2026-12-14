import type { Language } from '@/i18n/translationLoader'
import type { AttributeSelection, NodeAttributeSelections } from '@/engine/attributeNodes'
import type { NodeJewels } from '@/engine/buildCode'
import type { AllocMode, NodeWeaponSets } from '@/engine/passiveAllocation'
import type { JewelRadiusPreview, JewelRadiusSnapshot } from '@/types/jewelRadius'

export interface TreeRenderSnapshot {
  type: 'tree.snapshot'
  sessionId: string
  revision: number
  treeVersion: string
  language: Language
  classId: string
  ascendancyId: string
  allocatedNodes: string[]
  availableNodes: string[]
  weaponSetMode: AllocMode
  nodeWeaponSets: NodeWeaponSets
  nodeAttributeSelections: NodeAttributeSelections
  jewels: NodeJewels
  dynamicJewelSockets: string[]
  selectedNodeId: string | null
  jewelRadiusData?: JewelRadiusSnapshot
  jewelRadiusPreview?: JewelRadiusPreview
  searchMatchIds: string[]
  camera?: { serial: number; type: 'fit' | 'reset' | 'in' | 'out' | 'focus'; nodeId?: string }
  editEnabled: boolean
  diagnoseViewport?: boolean
}

export type TreeCanvasAction =
  | { type: 'tree.rendered'; socketId: string | null; jewelDrawn: boolean; projectedAscendancy: string | null;
      allocation?: { count: number; nodeIds: string[] } }
  | ({ type: 'tree.radiusDrawn'; inner: number; outer: number } & JewelRadiusPreview)
  | { type: 'tree.viewport'; width: number; height: number; bufferWidth: number; bufferHeight: number; dpr: number; zoom: number; hoveredNode: string | null; pointer: number[] }
  | { type: 'tree.toggle' | 'tree.cycleAttribute'; nodeId: string }
  | { type: 'tree.allocateWithAttribute'; nodeId: string; selection: AttributeSelection }
  | { type: 'tree.select'; nodeId: string | null }
  | { type: 'tree.zoom'; zoom: number }
  | { type: 'tree.undo' }
  | { type: 'tree.redo' }

export type TreeCanvasMessage = { type: 'tree.ready' } | (TreeCanvasAction & {
  sessionId: string
  revision: number
})
