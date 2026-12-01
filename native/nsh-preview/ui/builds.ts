import { previewPlatform } from './platform'
import { decodeCodeToXml, encodeXmlToCode } from '@/engine/buildCode'
import { createActiveBuildSession, createActiveBuildSessionFromXml, type ActiveBuildSession } from '@/engine/pobBuildSession'
import {
  createSuperPoeBuildFile,
  MAX_SUPERPOE_BUILD_FILE_SIZE,
  parseSuperPoeBuildFile,
  type SuperPoeBuildEnvelope,
  type SuperPoeBuildRecord,
} from '@/engine/superPoeBuildFile'

export interface OpenBuild {
  session: ActiveBuildSession
  metadata: SuperPoeBuildRecord['metadata']
  fileRevision: number
}

export interface LibraryEntry {
  id: string
  name: string
  updatedAt: string
}

function unsavedBuild(session: ActiveBuildSession, name: string): OpenBuild {
  const now = new Date().toISOString()
  return {
    session,
    metadata: { name, tags: [], realm: 'global', source: 'pob', createdAt: now, updatedAt: now, lastOpenedAt: now },
    fileRevision: 0,
  }
}

export function fromPobCode(code: string, name: string): OpenBuild {
  if (code.length > MAX_SUPERPOE_BUILD_FILE_SIZE) throw new Error('PoB code exceeds the supported size')
  return unsavedBuild(createActiveBuildSession(crypto.randomUUID(), code.trim()), name)
}

export function fromRemotePob(code: string, name: string, source: 'poe-ninja' | 'wegame', sourceUrl: string): OpenBuild {
  const xml = decodeCodeToXml(code, 30_000_000)
  const build = unsavedBuild(createActiveBuildSessionFromXml(crypto.randomUUID(), xml), name)
  build.metadata.source = source
  build.metadata.sourceUrl = sourceUrl
  if (source === 'wegame') build.metadata.realm = 'cn'
  return build
}

export async function fromSpoe(content: string, existingIds: ReadonlySet<string>): Promise<OpenBuild> {
  const { envelope, xml } = await parseSuperPoeBuildFile(content)
  const { id, metadata } = envelope.data
  return {
    session: createActiveBuildSessionFromXml(existingIds.has(id) ? crypto.randomUUID() : id, xml),
    metadata,
    fileRevision: envelope.revision,
  }
}

export function fromLibrary(record: SuperPoeBuildRecord & { fileRevision: number }): OpenBuild {
  return {
    session: createActiveBuildSession(record.id, record.pob.code),
    metadata: record.metadata,
    fileRevision: record.fileRevision,
  }
}

export async function serializeBuild(build: OpenBuild, name: string) {
  const snapshot = build.session.object.snapshot()
  const fileRevision = build.fileRevision + 1
  const now = new Date().toISOString()
  const content = await createSuperPoeBuildFile({
    ...build.metadata,
    id: build.session.buildId!,
    name: name.trim(),
    code: encodeXmlToCode(snapshot.xml),
    xml: snapshot.xml,
    updatedAt: now,
    lastOpenedAt: now,
    revision: fileRevision,
    appVersion: '0.1.0-nsh',
    channel: 'dev',
    platform: previewPlatform,
  })
  if (content.length > MAX_SUPERPOE_BUILD_FILE_SIZE) throw new Error('SuperPoE build exceeds the supported size')
  const { data } = JSON.parse(content) as SuperPoeBuildEnvelope
  return { content, record: { ...data, fileRevision } }
}
