import { host } from 'nsh'
import type { AgentWorkflowDependencies } from '@/agent/core/agentWorkflowTools'
import { matchesEquipmentLibrarySearch, normalizeEquipmentLibraryQuery } from '@/engine/equipmentLibrarySearch'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import type { AgentBuildSnapshot } from '@/types/agent'
import type { EquipmentCollectionRoot, MarketRealm } from '@/types/market'
import { agentEquipmentTools } from './AgentEquipmentComparison'
import { folderName, readCandidate, readLibrary } from './AgentEquipmentLibrary'
import type { CurrencyResponse } from './CurrencyPage'
import { readSearchIndex } from './equipmentSearch'
import { findTradeModifiers } from './priceAffixes'

declare const __SUPERPOE_NSH_MARKET__: boolean
declare const __SUPERPOE_NSH_TREE__: boolean

function librarySearch(realm: MarketRealm, signal: AbortSignal): NonNullable<AgentWorkflowDependencies['listEquipment']> {
  // References are opaque, stable within one turn, and never expose listing or storage IDs.
  const references = new Map<string, string>()
  return async (root, query) => {
    const scope = root === 'market' ? realm : root
    const { items, folders } = await readLibrary(scope)
    signal.throwIfAborted()
    const index = await readSearchIndex({ items, folders, scope: root === 'market' ? { root, realm } : { root } }, () => !signal.aborted)
    signal.throwIfAborted()
    const term = normalizeEquipmentLibraryQuery(query)
    const matches = items.filter(item => matchesEquipmentLibrarySearch(index.get(item.id) ?? [], term))
    const candidates = []
    for (const item of matches.slice(0, 12)) {
      const { raw } = await readCandidate(scope, item)
      signal.throwIfAborted()
      const id = references.get(item.id) ?? crypto.randomUUID()
      references.set(item.id, id)
      candidates.push({ id, collectionRoot: root, folder: folderName(folders, item.folderId),
        view: { name: item.name, baseType: item.baseType }, item: { raw } })
    }
    return { items: candidates, count: matches.length }
  }
}

function passiveIndex(session: ActiveBuildSession, signal: AbortSignal) {
  // Minimal imports may have no Tree Spec. Other tools remain usable.
  let tree
  try { tree = session.object.getTreeState() } catch { return undefined }
  const version = tree?.treeVersion
  let nodes: AgentBuildSnapshot['nodes']
  return async () => {
    if (!version || nodes) return nodes
    const resource = await host.call<string>('tree.data', { version })
    signal.throwIfAborted()
    const data = parseTreeDataResource(JSON.parse(resource), version)
    const allocated = new Set(tree.nodes)
    nodes = Object.entries(data.nodes).map(([id, node]) => ({ id, name: node.name, allocated: allocated.has(id) }))
    return nodes
  }
}

export function agentWorkflow(session: ActiveBuildSession | null, realm: MarketRealm, root: EquipmentCollectionRoot | undefined,
  signal: AbortSignal): AgentWorkflowDependencies {
  return {
    realm: () => realm, tradeDrafts: __SUPERPOE_NSH_MARKET__, equipment: agentEquipmentTools(),
    loadNodes: __SUPERPOE_NSH_TREE__ && session ? passiveIndex(session, signal) : undefined,
    attributeProbeBatch: ({ xml, jobs }) => host.call('build.probe', { xml, jobs }, { timeout: 0 }),
    libraryRoot: root, listEquipment: __SUPERPOE_NSH_MARKET__ && root ? librarySearch(realm, signal) : undefined,
    findModifiers: __SUPERPOE_NSH_MARKET__ ? async query => findTradeModifiers(realm, query) : undefined,
    currencyMarket: async () => {
      const { snapshot, status } = await host.call<CurrencyResponse>('currencyMarket.read', { realm, force: false })
      if (!snapshot || snapshot.realm !== realm || status === 'failed') return undefined
      const { fetchedAtMs, league, rows, divineInExalted } = snapshot
      const source = realm === 'cn' ? 'poecurrency' : 'poe2scout'
      return { cacheStatus: status === 'stale' ? 'stale' : 'fresh', snapshot: {
        realm, source, sourceLeague: league ?? undefined, fetchedAt: new Date(fetchedAtMs).toISOString(),
        divineInExalted: divineInExalted ?? undefined,
        items: rows.map(({ id, name, exalted, anomalous, sourceDetails }) => ({
          id, name, priceExalted: exalted ?? undefined,
          priceDivine: exalted && divineInExalted ? exalted / divineInExalted : undefined,
          quality: anomalous ? 'anomalous' : !exalted ? 'missing' : 'good',
          updatedAt: sourceDetails?.kind === 'cn' ? sourceDetails.updatedAt ?? undefined : undefined,
        })),
      } }
    },
  }
}
