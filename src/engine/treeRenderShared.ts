import type { AscendancyClass, TreeConnectorQuad, TreeData, TreeNode } from '@/types/tree'

export const NODE_RADIUS: Record<string, number> = {
  Normal: 5,
  Notable: 9,
  Keystone: 13,
  ClassStart: 16,
  AscendClassStart: 12,
  Mastery: 8,
  JewelSocket: 9,
  Socket: 5,
}

export const NODE_COLOR: Record<string, string> = {
  Normal: '#888',
  Notable: '#C8A05A',
  Keystone: '#D45A5A',
  ClassStart: '#6AA84F',
  AscendClassStart: '#6AA84F',
  Mastery: '#6A8FC8',
  JewelSocket: '#C87ADA',
  Socket: '#888',
}

const ASCENDANCY_CENTER_MARGIN = 300
export const CLASS_START_MARKER = {
  active: '#f2d78b',
  inactive: '#76674c',
  rectangles: [[-25, -7, 50, 14], [-7, -25, 14, 50]],
} as const

const BGTREE_VISIBLE_DIAMETER_RATIO = 0.8

export interface AscendancyProjection {
  ascendancyName: string
  sourceX: number
  sourceY: number
  targetX: number
  targetY: number
  scale: number
  backgroundSize: number
  frameSize: number
}

export function matchesAscendancy(asc: AscendancyClass, id: string): boolean {
  return asc.id === id || asc.name === id
}

export function getSelectedAscendancyProjection(
  treeData: TreeData,
  selectedClassId: string,
  selectedAscendancyId: string,
): AscendancyProjection | null {
  const cls = treeData.constants.classes?.[selectedClassId]
  const ascendancy = cls?.ascendancies?.find((asc) => matchesAscendancy(asc, selectedAscendancyId))
  if (!cls?.background || !ascendancy?.background) return null

  const startNode = cls.startNodeId ? treeData.nodes[cls.startNodeId] : undefined
  if (!startNode) return null

  const targetX = cls.background.x
  const targetY = cls.background.y
  const sourceX = ascendancy.background.x
  const sourceY = ascendancy.background.y
  const maxRadius = Object.values(treeData.nodes).reduce((max, node) => {
    if (node.ascendancyName !== ascendancy.name) return max
    return Math.max(max, Math.hypot(node.x - sourceX, node.y - sourceY))
  }, Math.max(ascendancy.background.width, ascendancy.background.height) / 2)
  const startRadius = Math.hypot(startNode.x - targetX, startNode.y - targetY)
  const boundaryRadius = Math.max(1, startRadius - ASCENDANCY_CENTER_MARGIN)
  const scale = maxRadius > 0 ? Math.min(1, boundaryRadius / maxRadius) : 1

  return {
    ascendancyName: ascendancy.name,
    sourceX,
    sourceY,
    targetX,
    targetY,
    scale,
    backgroundSize: startRadius * 2,
    frameSize: (startRadius * 2) / BGTREE_VISIBLE_DIAMETER_RATIO,
  }
}

export function projectPoint(x: number, y: number, projection: AscendancyProjection): [number, number] {
  return [
    projection.targetX + (x - projection.sourceX) * projection.scale,
    projection.targetY + (y - projection.sourceY) * projection.scale,
  ]
}

export function getRenderTreePoint(node: TreeNode, projection: AscendancyProjection | null): [number, number] {
  if (projection && node.ascendancyName === projection.ascendancyName) {
    return projectPoint(node.x, node.y, projection)
  }
  return [node.x, node.y]
}

export function shouldProjectConnector(connector: TreeConnectorQuad, projection: AscendancyProjection | null): boolean {
  return !!projection && connector.ascendancyName === projection.ascendancyName
}

export function isExternalAscendancyConnector(node1?: TreeNode, node2?: TreeNode): boolean {
  if (!node1 || !node2) return false
  return Boolean(node1.ascendancyName) !== Boolean(node2.ascendancyName)
}

export type ConnectorState = 'normal' | 'intermediate' | 'intermediateactive'
export type ConnectorRenderState = 'Normal' | 'Intermediate' | 'Active'
export type ConnectorPrefix = 'Character' | 'CharacterAscendancy' | 'CharacterPlanned'

function connectorStateName(state: ConnectorRenderState): ConnectorState {
  if (state === 'Active') return 'intermediateactive'
  if (state === 'Intermediate') return 'intermediate'
  return 'normal'
}

function normalizeConnectorPrefix(connectionArt: string | boolean): ConnectorPrefix {
  if (typeof connectionArt === 'string') {
    if (connectionArt.includes('Ascendancy')) return 'CharacterAscendancy'
    if (connectionArt.includes('Planned')) return 'CharacterPlanned'
  } else if (connectionArt) {
    return 'CharacterAscendancy'
  }
  return 'Character'
}

export function connectorUrl(version: string, connectionArt: string | boolean, type: string, state: ConnectorRenderState): string {
  const prefix = normalizeConnectorPrefix(connectionArt)
  const suffix = String(parseConnectorOrbit(type))
  return `/assets/connectors/${version}/${prefix}_orbit_${connectorStateName(state)}${suffix}.png`
}

function parseConnectorOrbit(type: string): number {
  if (type === 'LineConnector') return 0
  const match = /^Orbit(\d+)$/.exec(type)
  const orbit = match ? Number(match[1]) : 0
  if (orbit === 1) return 9
  if (orbit === 2) return 8
  if (orbit === 3) return 6
  if (orbit === 4) return 5
  if (orbit === 5) return 4
  if (orbit === 6) return 3
  if (orbit === 7) return 7
  if (orbit === 8) return 2
  if (orbit === 9) return 1
  return orbit
}
