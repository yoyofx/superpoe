import { countEquippedItems, parseEquipmentObject } from '@/engine/equipment'
import { parseSkillsObject } from '@/engine/skills'
import { resolveTreeAscendancy, resolveTreeClass, type TreeClassCatalog } from '@/engine/treeClassResolution'
import { previewPlatform } from './platform'
import { decodeCodeToXml, encodeBuildCode, encodeXmlToCode, getEncodeClassPayload } from '@/engine/buildCode'
import { createActiveBuildSession, createActiveBuildSessionFromXml, type ActiveBuildSession } from '@/engine/pobBuildSession'
import type { BuildRealm, TreeData } from '@/types/tree'
import type { SourceSync, SyncRecord } from './buildSync'
import type { BuildSearchDetails } from './buildLibrarySearch'
import {
  createSuperPoeBuildFile,
  MAX_SUPERPOE_BUILD_FILE_SIZE,
  parseSuperPoeBuildFile,
  type SuperPoeBuildEnvelope,
  type SuperPoeBuildRecord,
} from '@/engine/superPoeBuildFile'

interface LibraryVersion {
  fileRevision: number
  updatedAt: string
  contentHash: string | null
}

export interface OpenBuild {
  autoUpdate?: SourceSync
  savedVersion?: LibraryVersion
  session: ActiveBuildSession
  metadata: SuperPoeBuildRecord['metadata']
  fileRevision: number
}

export interface LibraryEntry extends LibraryVersion {
  source?: string
  sourceUrl?: string
  sync?: Omit<SourceSync, 'backup' | 'pending'> & { backup: boolean; pending: boolean }
  id: string
  name: string
  lastOpenedAt: string | null
  realm: BuildRealm | null
  tags: string[] | null
  search?: BuildSearchDetails | null
}

function unsavedBuild(session: ActiveBuildSession, name: string, realm: BuildRealm): OpenBuild {
  const now = new Date().toISOString()
  return {
    session,
    metadata: { name, tags: [], realm, source: 'pob', createdAt: now, updatedAt: now, lastOpenedAt: now },
    fileRevision: 0,
  }
}

export interface NewBuildInput {
  name: string
  realm: BuildRealm
  classId: string
  ascendancyId: string
}

export function createLocalBuild(tree: TreeData, input: NewBuildInput): OpenBuild {
  const { classId, ascendancyId, realm } = input
  const name = input.name.trim()
  const player = tree.constants.classes[classId]
  if (!name || !player || (ascendancyId && !player.ascendancies.some(asc => (asc.id || asc.name) === ascendancyId))) {
    throw new Error('Invalid new build details')
  }
  const selection = getEncodeClassPayload(tree, classId, ascendancyId)
  const { xml } = encodeBuildCode({
    ...selection,
    ascendClassId: selection.ascendClassId || '0',
    treeVersion: tree.version.version,
    nodes: [],
  })
  const build = unsavedBuild(createActiveBuildSessionFromXml(crypto.randomUUID(), xml), name, realm)
  build.metadata.source = 'local'
  return build
}

export function fromPobCode(code: string, name: string, realm: BuildRealm): OpenBuild {
  if (code.length > MAX_SUPERPOE_BUILD_FILE_SIZE) throw new Error('PoB code exceeds the supported size')
  return unsavedBuild(createActiveBuildSession(crypto.randomUUID(), code.trim()), name, realm)
}

export function fromRemotePob(code: string, name: string, source: 'poe-ninja' | 'wegame', sourceUrl: string): OpenBuild {
  const xml = decodeCodeToXml(code, 30_000_000)
  const build = unsavedBuild(createActiveBuildSessionFromXml(crypto.randomUUID(), xml), name, source === 'wegame' ? 'cn' : 'global')
  build.metadata.source = source
  build.metadata.sourceUrl = sourceUrl
  return build
}

export async function fromSpoe(content: string): Promise<OpenBuild> {
  const { envelope, xml } = await parseSuperPoeBuildFile(content)
  const { id, metadata } = envelope.data
  return {
    session: createActiveBuildSessionFromXml(id, xml),
    metadata,
    fileRevision: envelope.revision,
  }
}

export function fromLibrary(record: SyncRecord): OpenBuild {
  return {
    autoUpdate: record.autoUpdate,
    savedVersion: savedVersion(record),
    session: createActiveBuildSession(record.id, record.pob.code),
    metadata: record.metadata,
    fileRevision: record.fileRevision,
  }
}

export function savedVersion(record: SuperPoeBuildRecord & { fileRevision: number }): LibraryVersion {
  return { fileRevision: record.fileRevision, updatedAt: record.metadata.updatedAt, contentHash: record.pob.contentHash }
}

export interface ImportPreview {
  incoming: OpenBuild
  conflict?: LibraryEntry
  character: string
  treeVersion: string
  nodes: number
  weaponNodes: number
  equipment: number
  skills: number
}

export async function describeImport(incoming: OpenBuild, conflict: LibraryEntry | undefined,
  catalog: (version: string) => Promise<TreeClassCatalog | undefined>): Promise<ImportPreview> {
  const object = incoming.session.object
  const tree = object.getTreeState()
  const classes = await catalog(tree.treeVersion)
  const player = classes && resolveTreeClass({ constants: classes }, tree)?.[1]
  const ascId = resolveTreeAscendancy(player, tree)
  const asc = player?.ascendancies.find(entry => (entry.id || entry.name) === ascId)
  const character = [player?.displayName || player?.name || tree.className || tree.classInternalId || tree.classId,
    asc?.displayName || asc?.name || tree.ascendancyName || tree.ascendancyInternalId].filter(Boolean).join(' · ')
  return {
    incoming, conflict, character, treeVersion: tree.treeVersion.replace('_', '.'), nodes: tree.nodes.length,
    weaponNodes: new Set([...(tree.weaponSet1Nodes ?? []), ...(tree.weaponSet2Nodes ?? [])]).size,
    equipment: countEquippedItems(parseEquipmentObject(object)),
    skills: parseSkillsObject(object).groups.length,
  }
}

export function importDraft(preview: ImportPreview, target: OpenBuild | null, replace: boolean, copySuffix: string): OpenBuild {
  const { incoming, conflict } = preview
  if (conflict && replace) {
    const { fileRevision, updatedAt, contentHash } = conflict
    return { ...incoming, fileRevision: Math.max(incoming.fileRevision, fileRevision),
      savedVersion: { fileRevision, updatedAt, contentHash } }
  }
  if (conflict) {
    const name = incoming.metadata.name.slice(0, 80 - copySuffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + copySuffix
    return { ...incoming, metadata: { ...incoming.metadata, name },
      session: createActiveBuildSessionFromXml(crypto.randomUUID(), incoming.session.object.toXml()) }
  }
  if (!replace) return incoming
  if (!target) throw new Error('No current build')
  // Keep the local identity and annotations, but the imported payload owns the source and realm.
  const { source, sourceUrl, realm } = incoming.metadata
  return { ...target, autoUpdate: incoming.autoUpdate, metadata: { ...target.metadata, source, sourceUrl, realm },
    session: createActiveBuildSessionFromXml(target.session.buildId, incoming.session.object.toXml()) }
}

export async function serializeBuild(build: OpenBuild, name: string, realm: BuildRealm) {
  const snapshot = build.session.object.snapshot()
  const fileRevision = build.fileRevision + 1
  if (!Number.isSafeInteger(fileRevision)) throw new Error('Invalid build revision')
  const now = new Date().toISOString()
  const content = await createSuperPoeBuildFile({
    ...build.metadata,
    realm,
    id: build.session.buildId!,
    name: name.trim(),
    code: encodeXmlToCode(snapshot.xml),
    xml: snapshot.xml,
    updatedAt: now,
    revision: fileRevision,
    appVersion: '0.1.0-nsh',
    channel: 'dev',
    platform: previewPlatform,
  })
  if (content.length > MAX_SUPERPOE_BUILD_FILE_SIZE) throw new Error('SuperPoE build exceeds the supported size')
  const { data } = JSON.parse(content) as SuperPoeBuildEnvelope
  return { content, record: { ...data, fileRevision, autoUpdate: build.autoUpdate } }
}
