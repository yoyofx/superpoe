import { decodeCodeToXml, encodeXmlToCode } from '@/engine/buildCode'
import { normalizePobBuildXml } from '@/engine/pobItemCompatibility'
import { createActiveBuildSessionFromXml } from '@/engine/pobBuildSession'
import { MAX_SUPERPOE_BUILD_FILE_SIZE, type SuperPoeBuildRecord } from '@/engine/superPoeBuildFile'

export const syncInterval = 5 * 60_000
type Payload = SuperPoeBuildRecord['pob']
export interface SourceSync {
  enabled: boolean
  sourceHash?: string
  lastCheckedAt?: number
  lastAppliedAt?: number
  lastError?: string
  pending?: Payload
  backup?: Payload
}
export type SyncRecord = SuperPoeBuildRecord & { fileRevision: number; autoUpdate?: SourceSync }

function sourceText(xml: string) {
  return normalizePobBuildXml(xml).xml.trim().replace(/\r\n/g, '\n')
}
async function hash(xml: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(xml))
  return 'sha256:' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
}
export async function initialSync(code: string): Promise<SourceSync> {
  return { enabled: true, sourceHash: await hash(sourceText(decode(code))), lastCheckedAt: Date.now() }
}
export function syncDue(state: Pick<SourceSync, 'enabled' | 'lastCheckedAt'> & { pending?: boolean } | undefined, editing: boolean, now: number) {
  return state?.enabled && ((!editing && state.pending) || !state.lastCheckedAt || now - state.lastCheckedAt >= syncInterval)
}
function decode(code: string) {
  if (!code || code.length > MAX_SUPERPOE_BUILD_FILE_SIZE) throw new Error('Invalid source build size')
  return decodeCodeToXml(code, 30_000_000)
}
export async function checkSource(record: SyncRecord, fetchCode: () => Promise<string>): Promise<SourceSync> {
  const previous = record.autoUpdate!
  try {
    const xml = sourceText(decode(await fetchCode()))
    const sourceHash = await hash(xml)
    let pending = previous.pending
    if (xml === sourceText(decode(record.pob.code))) pending = undefined
    else if (sourceHash !== previous.sourceHash) {
      const session = createActiveBuildSessionFromXml(record.id, xml)
      try {
        session.object.getTreeState()
        const snapshot = session.object.toXml()
        const code = encodeXmlToCode(snapshot)
        if (code.length > MAX_SUPERPOE_BUILD_FILE_SIZE) throw new Error('Source build exceeds the supported size')
        pending = { code, contentHash: await hash(snapshot) }
      } finally { session.dispose() }
    }
    return { ...previous, sourceHash, pending, lastCheckedAt: Date.now(), lastError: undefined }
  } catch (error) {
    return { ...previous, lastCheckedAt: Date.now(), lastError: String(error).slice(0, 300) }
  }
}
export function updateRecord(record: SyncRecord, settings: SourceSync, operation: 'defer' | 'apply' | 'restore'): SyncRecord {
  const fileRevision = record.fileRevision + 1
  if (!Number.isSafeInteger(fileRevision)) throw new Error('Invalid build revision')
  const next = { ...record, fileRevision, autoUpdate: settings }
  if (operation === 'defer') return next
  const restore = operation === 'restore'
  const payload = restore ? settings.backup : settings.pending
  if (!payload) return next
  next.autoUpdate = { ...settings, pending: undefined, lastError: undefined }
  if (payload.contentHash !== record.pob.contentHash || restore) {
    next.pob = payload
    next.metadata = { ...record.metadata, updatedAt: new Date().toISOString() }
    next.autoUpdate.backup = restore ? undefined : record.pob
    next.autoUpdate.lastAppliedAt = restore ? undefined : Date.now()
  }
  return next
}
