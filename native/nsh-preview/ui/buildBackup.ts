import { previewPlatform } from './platform'
import { host } from 'nsh'
import { cleanAttributeSelections } from '@/engine/attributeNodes'
import { decodeBuildCode, encodeBuildCode, getBuildActiveWeaponSet, getEncodeClassPayload } from '@/engine/buildCode'
import { inferBuildRealm } from '@/engine/buildRealm'
import { createSuperPoeBackup, parseSuperPoeBackup } from '@/engine/superPoeBackup'
import { createSuperPoeBuildFile, MAX_SUPERPOE_BUILD_FILE_SIZE, type SuperPoeBuildEnvelope, type SuperPoeBuildRecord } from '@/engine/superPoeBuildFile'
import { createActiveBuildSessionFromXml } from '@/engine/pobBuildSession'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import type { ReferenceSiteConfig } from '@/types/reference'
import type { Language } from '@/i18n/translationLoader'
import type { MarketRealm } from '@/types/market'
import type { SavedBuild, TreeData } from '@/types/tree'

export type LibraryRecord = SuperPoeBuildRecord & { fileRevision: number }
export interface PreviewSettings {
  language: Language
  defaultRealm: MarketRealm
  confirmUnsavedExit: boolean
}

export interface BuildBackupSnapshot {
  builds: LibraryRecord[]
  settings: PreviewSettings
  referenceSites: ReferenceSiteConfig[]
  equipmentLibrary: unknown | null
  marketMonitoring: unknown | null
  marketSearches: unknown | null
}

export interface BuildBackupRestore {
  builds: LibraryRecord[]
  settings: Partial<PreviewSettings>
  referenceSites?: ReferenceSiteConfig[]
  equipmentLibrary: unknown | null
  marketMonitoring: unknown | null
  marketSearches: unknown | null
  skippedElectronEquipment: boolean
  skippedElectronMonitoring: boolean
}

const writer = { appVersion: '0.1.0-nsh', channel: 'dev', platform: previewPlatform } as const

function decode(code: string) {
  if (typeof code !== 'string' || code.length > MAX_SUPERPOE_BUILD_FILE_SIZE) throw new Error('Invalid backup PoB code')
  return decodeBuildCode(code, 30_000_000)
}

async function encodeLegacyTree(build: SavedBuild, trees: Map<string, TreeData>): Promise<string> {
  const { treeVersion, allocatedNodes, selectedClassId, selectedAscendancyId } = build
  if (typeof treeVersion !== 'string' || typeof selectedClassId !== 'string' || typeof selectedAscendancyId !== 'string'
    || !Array.isArray(allocatedNodes) || !allocatedNodes.every(id => typeof id === 'string' && /^\d+$/.test(id))) {
    throw new Error('Invalid saved passive tree')
  }
  let tree = trees.get(treeVersion)
  if (!tree) {
    const text = await host.call<string>('tree.data', { version: treeVersion })
    tree = parseTreeDataResource(JSON.parse(text), treeVersion)
    if (tree.version.version !== treeVersion) throw new Error('Saved passive tree version does not match its catalog')
    trees.set(treeVersion, tree)
  }
  if (!Object.hasOwn(tree.constants.classes, selectedClassId)) throw new Error('Unknown saved passive tree class')

  // Match Electron's portable build export for a saved tree with no active PoB object.
  const nodes = new Set(allocatedNodes)
  return encodeBuildCode({
    ...getEncodeClassPayload(tree, selectedClassId, selectedAscendancyId),
    treeVersion,
    nodes: [...nodes],
    nodeWeaponSets: build.nodeWeaponSets,
    nodeAttributeSelections: cleanAttributeSelections(tree.nodes, nodes, build.nodeAttributeSelections ?? {}),
    useSecondWeaponSet: build.activeWeaponSet === 2,
  }).code
}

export async function exportBuildBackup({ builds, settings, referenceSites, equipmentLibrary, marketMonitoring, marketSearches }: BuildBackupSnapshot): Promise<string> {
  const saved: SavedBuild[] = builds.map(({ id, metadata, pob, fileRevision }) => {
    const decoded = decode(pob.code)
    const session = createActiveBuildSessionFromXml(id, decoded.xml)
    try {
      const masterySelections = decoded.specs.length ? session.object.getTreeState().masterySelections : undefined
      return {
        id, name: metadata.name, description: metadata.description, tags: metadata.tags,
        realm: metadata.realm, source: metadata.source, sourceUrl: metadata.sourceUrl, createdAt: metadata.createdAt,
        updatedAt: metadata.updatedAt, lastOpenedAt: metadata.lastOpenedAt, nativeRevision: fileRevision,
        importedBuildCode: pob.code, treeVersion: decoded.treeVersion, selectedClassId: decoded.classId,
        selectedAscendancyId: decoded.ascendClassId, allocatedNodes: decoded.nodes,
        nodeWeaponSets: decoded.nodeWeaponSets, nodeAttributeSelections: decoded.nodeAttributeSelections,
        masterySelections: masterySelections ?? {}, weaponSetMode: 0, activeWeaponSet: getBuildActiveWeaponSet(pob.code),
      }
    } finally {
      session.dispose()
    }
  })
  return createSuperPoeBackup({ ...writer, rendererStorage: {
    'pob2-saved-builds': JSON.stringify(saved),
    'pob2-language': settings.language,
    'superpoe-global-settings': JSON.stringify({ defaultRealm: settings.defaultRealm, confirmUnsavedExit: settings.confirmUnsavedExit }),
    'superpoe-reference-sites': JSON.stringify(referenceSites),
  },
    main: { equipmentLibrary, marketMonitoring, ...(marketSearches == null ? {} : { marketSearches }) } })
}

export async function readBuildBackup(text: string): Promise<BuildBackupRestore> {
  const { data } = await parseSuperPoeBackup(text)
  const storage = data.rendererStorage
  const library = data.main.equipmentLibrary
  const electronEquipment = library !== null && typeof library === 'object'
    && 'schemaVersion' in library && library.schemaVersion === 3
    && 'entries' in library && Array.isArray(library.entries) && !('format' in library)
  const skippedElectronEquipment = !__SUPERPOE_NSH_MARKET__ && electronEquipment
  const equipmentLibrary = skippedElectronEquipment ? null : library
  const monitoring = data.main.marketMonitoring
  const skippedElectronMonitoring = !__SUPERPOE_NSH_MARKET__ && monitoring !== null && typeof monitoring === 'object'
    && 'schemaVersion' in monitoring && (monitoring.schemaVersion === 1 || monitoring.schemaVersion === 2)
    && 'purchaseTargets' in monitoring && Array.isArray(monitoring.purchaseTargets)
    && 'batches' in monitoring && Array.isArray(monitoring.batches)
    && 'opportunities' in monitoring && Array.isArray(monitoring.opportunities) && !('format' in monitoring)
  const marketMonitoring = skippedElectronMonitoring ? null : monitoring
  const marketSearches = data.main.marketSearches ?? null
  const builds: unknown = JSON.parse(storage['pob2-saved-builds'] ?? '[]')
  const settings: Partial<PreviewSettings> = {}
  const language = storage['pob2-language']
  if (language !== undefined) {
    if (language !== 'zh-rCN' && language !== 'en' && language !== 'zh-rTW' && language !== 'ko-KR') throw new Error('Invalid backup language')
    settings.language = language
  }
  const rawSettings = storage['superpoe-global-settings']
  if (rawSettings !== undefined) {
    const value = JSON.parse(rawSettings)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid backup settings')
    const { defaultRealm, confirmUnsavedExit } = value
    if (defaultRealm !== undefined) {
      if (defaultRealm !== 'cn' && defaultRealm !== 'global') throw new Error('Invalid backup realm')
      settings.defaultRealm = defaultRealm
    }
    if (confirmUnsavedExit !== undefined) {
      if (typeof confirmUnsavedExit !== 'boolean') throw new Error('Invalid backup exit setting')
      settings.confirmUnsavedExit = confirmUnsavedExit
    }
  }
  const rawSites = storage['superpoe-reference-sites']
  const referenceSites = rawSites === undefined ? undefined : JSON.parse(rawSites)
  if (rawSites !== undefined && !Array.isArray(referenceSites)) throw new Error('Invalid backup reference sites')
  if (storage['pob2-saved-builds'] === undefined && !Object.keys(settings).length && referenceSites === undefined
    && equipmentLibrary === null && marketMonitoring === null && marketSearches === null) {
    throw new Error('Backup contains no supported preview data')
  }
  if (!Array.isArray(builds)) throw new Error('Invalid saved build library')
  const records: LibraryRecord[] = []
  const ids = new Set<string>()
  const trees = new Map<string, TreeData>()
  for (const entry of builds) {
    if (!entry || typeof entry !== 'object') throw new Error('Invalid saved build')
    const build = entry as SavedBuild
    if (ids.has(build.id)) throw new Error('Duplicate build ID in backup')
    ids.add(build.id)
    const originalCode = build.importedBuildCode
    const legacy = originalCode == null || originalCode === ''
    const code = legacy ? await encodeLegacyTree(build, trees) : originalCode
    const { xml } = decode(code)
    const session = createActiveBuildSessionFromXml(build.id, xml)
    session.dispose()
    const content = await createSuperPoeBuildFile({ ...writer, id: build.id, name: build.name,
      description: build.description, tags: build.tags, realm: legacy ? inferBuildRealm(build) : build.realm, source: build.source, sourceUrl: build.sourceUrl,
      createdAt: build.createdAt, updatedAt: build.updatedAt, lastOpenedAt: build.lastOpenedAt,
      code, xml, revision: build.nativeRevision })
    const envelope = JSON.parse(content) as SuperPoeBuildEnvelope
    records.push({ ...envelope.data, fileRevision: envelope.revision })
  }
  return { builds: records, settings, referenceSites, equipmentLibrary, marketMonitoring, marketSearches, skippedElectronEquipment, skippedElectronMonitoring }
}
