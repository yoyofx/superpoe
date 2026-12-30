import { cleanAttributeSelections, nextAttributeSelection, type NodeAttributeSelections } from '@/engine/attributeNodes'
import { getEncodeClassPayload } from '@/engine/buildCode'
import { parseJewelCandidate } from './jewelCandidate'
import { isJewelRadiusSocket } from '@/engine/jewelRadius'
import { allocateNode, buildAvailableAndDepends, deallocateNode, getImplicitRootIds, type AllocMode, type NodeWeaponSets } from '@/engine/passiveAllocation'
import { resolveTreeAscendancy, resolveTreeClass } from '@/engine/treeClassResolution'
import { getSinisterJewelSocketIds, isSinisterJewelSocket } from '@/engine/sinisterJewelSockets'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { PobBuildCommand, PobTreeState } from '@/engine/pobBuildObject'
import { getLocalizedSearchText, type Language, type PassiveLookup } from '@/i18n/translationLoader'
import type { TreeData, TreeNode } from '@/types/tree'
import type { TreeCanvasMessage, TreeRenderSnapshot } from '../tree/protocol'

export function isJewelSocket(node: TreeNode | undefined): boolean {
  return !!node && (node.isJewelSocket === true || node.type === 'JewelSocket' || node.type === 'Socket')
}

export function jewelEdit(session: ActiveBuildSession, treeData: TreeData, nodeId: string, revision: number, raw?: string): PobBuildCommand | null {
  if (session.revision !== revision || !isJewelSocket(treeData.nodes[nodeId])) return null
  const tree = session.object.getTreeState()
  if (treeData.version.version !== tree.treeVersion) return null
  if (raw === undefined) return tree.jewelSockets?.[nodeId]
    ? { type: 'set-tree-jewel-socket', nodeId, section: 'tree' } : null
  const dynamic = isSinisterJewelSocket(treeData.nodes[nodeId])
  if (dynamic ? !getSinisterJewelSocketIds(treeData, session.object.toXml()).has(nodeId) : !tree.nodes.includes(nodeId)) return null
  const text = raw.trim()
  const item = parseJewelCandidate(text)
  if (!item) throw new Error('Enter PoB jewel item text with a Rarity header and a supported jewel base.')
  if (dynamic && /^(?:UNIQUE|RELIC)$/i.test(item.rarity)) throw new Error('Sinister Jewel Sockets only accept non-unique jewels.')
  if (session.object.getPassiveJewelRaw(nodeId)?.raw === text) return null
  return { type: 'bind-tree-jewel-raw', nodeId, raw: text, dynamic, section: 'tree' }
}

export function projectPassiveTree(treeData: TreeData, tree: PobTreeState) {
  const player = resolveTreeClass(treeData, tree)
  if (!player) throw new Error('PoB class was not found in this tree version')
  const context = { treeData, selectedClassId: player[0], selectedAscendancyId: resolveTreeAscendancy(player[1], tree) }
  const allocated = new Set(tree.nodes)
  const weapon: NodeWeaponSets = {}
  for (const id of tree.weaponSet1Nodes || []) weapon[id] = 1
  for (const id of tree.weaponSet2Nodes || []) weapon[id] = 2
  const attributes: NodeAttributeSelections = {}
  for (const id of tree.attributeOverride?.strNodes || []) attributes[id] = 1
  for (const id of tree.attributeOverride?.dexNodes || []) attributes[id] = 2
  for (const id of tree.attributeOverride?.intNodes || []) attributes[id] = 3
  return { context, allocated, weapon, attributes }
}

export function classEdit(session: ActiveBuildSession, treeData: TreeData, classId: string, revision: number): PobBuildCommand | null {
  if (session.revision !== revision) return null
  const tree = session.object.getTreeState()
  const cls = treeData.constants.classes[classId]
  if (tree.treeVersion !== treeData.version.version || !cls?.startNodeId || !treeData.nodes[cls.startNodeId]
    || resolveTreeClass(treeData, tree)?.[0] === classId) return null
  const first = cls.ascendancies[0]
  const selectedAscendancyId = first?.id || first?.name || ''
  const ids = getEncodeClassPayload(treeData, classId, selectedAscendancyId)
  const roots = getImplicitRootIds({ treeData, selectedClassId: classId, selectedAscendancyId })
  return { type: 'replace-tree-state', section: 'tree', state: {
    ...tree, ...ids, ascendClassId: ids.ascendClassId || '0', ascendancyName: ids.ascendancyName || 'None',
    nodes: [...roots], secondaryAscendClassId: '0', weaponSet1Nodes: [], weaponSet2Nodes: [],
    attributeOverride: {}, masterySelections: {}, jewelSockets: {},
  } }
}

export function ascendancyEdit(session: ActiveBuildSession, treeData: TreeData, ascendancyId: string, revision: number): PobBuildCommand | null {
  if (session.revision !== revision) return null
  const tree = session.object.getTreeState()
  if (tree.treeVersion !== treeData.version.version) return null
  const player = resolveTreeClass(treeData, tree)
  if (!player) return null
  const [classId, cls] = player
  const previousId = resolveTreeAscendancy(cls, tree)
  if (previousId === ascendancyId) return null
  const next = cls.ascendancies.find((asc) => (asc.id || asc.name) === ascendancyId)
  if (ascendancyId && !next) return null
  const previous = cls.ascendancies.find((asc) => (asc.id || asc.name) === previousId)
  const removeNodes = previous ? Object.entries(treeData.nodes).filter(([, node]) => node.ascendancyName === previous.name).map(([id]) => id) : []
  const startNodes = [...getImplicitRootIds({ treeData, selectedClassId: classId, selectedAscendancyId: ascendancyId })]
    .filter((id) => treeData.nodes[id]?.type === 'AscendClassStart')
  const ids = getEncodeClassPayload(treeData, classId, ascendancyId)
  return { type: 'set-tree-ascendancy', ascendClassId: ids.ascendClassId || '0', ascendancyInternalId: ids.ascendancyInternalId,
    ascendancyName: ids.ascendancyName || 'None', removeNodes, startNodes, section: 'tree' }
}

export function searchTreeNodes(treeData: TreeData, language: Language, query: string, preview?: PassiveLookup) {
  const needle = query.trim().toLowerCase()
  return needle ? Object.entries(treeData.nodes).filter(([, node]) => node.type !== 'OnlyImage'
    && getLocalizedSearchText(node, language, preview).includes(needle)).map(([id]) => id) : []
}

// Lua derives the radii from the active spec's jewels, including their variant lines.
// Ordinary passive edits, searches and closing the picker should leave them intact.
export function jewelRadiusKey(tree: TreeData, state: TreeRenderSnapshot, spec: number, inspecting: boolean) {
  const bound = Object.entries(state.jewels).filter(([id]) =>
    isJewelRadiusSocket(tree.nodes[id]) && state.allocatedNodes.includes(id))
  return inspecting || bound.length ? JSON.stringify([state.treeVersion, spec, bound]) : null
}

export function createTreeSnapshot(session: ActiveBuildSession, sessionId: string, treeData: TreeData,
  language: Language, weaponSetMode: AllocMode, query: string, selectedNodeId: string | null = null): TreeRenderSnapshot {
  const tree = session.object.getTreeState()
  const { context, allocated, weapon, attributes } = projectPassiveTree(treeData, tree)
  const { availableNodes } = buildAvailableAndDepends(context, allocated, weapon)
  return {
    type: 'tree.snapshot', sessionId, revision: session.revision, treeVersion: tree.treeVersion,
    language, classId: context.selectedClassId, ascendancyId: context.selectedAscendancyId,
    allocatedNodes: tree.nodes, availableNodes: [...availableNodes], weaponSetMode,
    nodeWeaponSets: weapon, nodeAttributeSelections: attributes, jewels: session.object.getPassiveJewelItems(), selectedNodeId,
    dynamicJewelSockets: [...getSinisterJewelSocketIds(treeData, session.object.toXml())],
    searchMatchIds: searchTreeNodes(treeData, language, query),
    editEnabled: true,
  }
}

/** Only return an edit for the active session and the exact revision drawn. */
export function treeEdit(session: ActiveBuildSession, sessionId: string, treeData: TreeData,
  mode: AllocMode, action: TreeCanvasMessage, allocateSocket = false): PobTreeState | null {
  if (action.type === 'tree.ready' || action.sessionId !== sessionId || action.revision !== session.revision) return null
  if (action.type !== 'tree.toggle' && action.type !== 'tree.allocateWithAttribute' && action.type !== 'tree.cycleAttribute') return null
  const node = treeData.nodes[action.nodeId]
  if (!/^\d+$/.test(action.nodeId) || !node || ['OnlyImage', 'ClassStart', 'AscendClassStart'].includes(node.type)) return null
  const tree = session.object.getTreeState()
  if (treeData.version.version !== tree.treeVersion) return null
  const { context, allocated, weapon, attributes } = projectPassiveTree(treeData, tree)
  if (isJewelSocket(node) && (!allocateSocket || isSinisterJewelSocket(node) || allocated.has(action.nodeId) || action.type !== 'tree.toggle')) return null
  let nextAllocated = allocated
  let nextWeapon = weapon
  if (action.type === 'tree.cycleAttribute') {
    if (!allocated.has(action.nodeId) || !node.isAttribute) return null
    attributes[action.nodeId] = nextAttributeSelection(attributes[action.nodeId])
  } else {
    if (action.type === 'tree.allocateWithAttribute' && ![1, 2, 3].includes(action.selection)) return null
    if (action.type === 'tree.allocateWithAttribute' && allocated.has(action.nodeId)) return null
    const next = allocated.has(action.nodeId)
      ? deallocateNode(context, allocated, weapon, action.nodeId)
      : allocateNode(context, allocated, weapon, action.nodeId, mode)
    nextAllocated = next.allocatedNodes
    nextWeapon = next.nodeWeaponSets
    if (nextAllocated.size === allocated.size && [...nextAllocated].every((id) => allocated.has(id))) return null
    for (const id of nextAllocated) {
      if (!allocated.has(id) && treeData.nodes[id]?.isAttribute) {
        attributes[id] = action.type === 'tree.allocateWithAttribute' ? action.selection : 1
      }
    }
  }
  const weaponNodes = (set: 1 | 2) => Object.keys(nextWeapon).filter((id) => nextWeapon[id] === set)
  const cleaned = Object.entries(cleanAttributeSelections(treeData.nodes, nextAllocated, attributes))
  return {
    ...tree, nodes: [...nextAllocated], weaponSet1Nodes: weaponNodes(1), weaponSet2Nodes: weaponNodes(2),
    attributeOverride: {
      strNodes: cleaned.filter(([, value]) => value === 1).map(([id]) => id),
      dexNodes: cleaned.filter(([, value]) => value === 2).map(([id]) => id),
      intNodes: cleaned.filter(([, value]) => value === 3).map(([id]) => id),
    },
  }
}
