import { cleanup, host, signal } from 'nsh'
import { checkSource, syncDue, syncInterval, updateRecord, type SyncRecord } from './buildSync'
import { savedVersion, type LibraryEntry, type OpenBuild } from './builds'

export function createBuildSync(app: {
  entries: () => LibraryEntry[]; current: () => OpenBuild | null; locked: () => boolean
  write: (action: () => Promise<void>) => Promise<void>; refresh: () => Promise<void>
  setCurrent: (build: OpenBuild) => void; error: (reason: unknown) => void
}) {
  const checking = signal('')
  const failed = signal(new Map<string, { revision: number; retry: number; message: string }>())
  let disposed = false
  let timer: ReturnType<typeof setTimeout>
  const editing = (id: string) => app.current()?.session.buildId === id
  function valid(entry: LibraryEntry) {
    const open = app.current()
    if (disposed || app.locked()) return false
    if (open && open.session.buildId === entry.id && (open.savedVersion?.fileRevision !== entry.fileRevision
      || open.metadata.sourceUrl !== entry.sourceUrl || open.metadata.source !== entry.source)) return false
    return app.entries().some(item => item.id === entry.id && item.fileRevision === entry.fileRevision
      && item.lastOpenedAt === entry.lastOpenedAt && item.source === entry.source && item.sourceUrl === entry.sourceUrl)
  }
  async function change(entry: LibraryEntry, action: 'sync' | 'toggle' | 'restore') {
    if (!valid(entry) || !entry.sourceUrl || !['wegame', 'poe-ninja'].includes(entry.source ?? '')) return
    const record = await host.call<SyncRecord>('build.open', { id: entry.id })
    if (!valid(entry) || record.fileRevision !== entry.fileRevision || record.metadata.sourceUrl !== entry.sourceUrl) return
    let settings = record.autoUpdate ?? { enabled: false }
    if (action === 'toggle') settings = { enabled: !settings.enabled, backup: settings.backup }
    if (action === 'sync') {
      if (!settings.enabled) return
      if (!settings.pending || editing(entry.id)) settings = await checkSource(record, async () => {
        const method = entry.source === 'wegame' ? 'build.importWeGame' : 'build.importPoeNinja'
        return (await host.call<{ code: string }>(method, { url: entry.sourceUrl }, { timeout: 0 })).code
      })
    }
    if (!valid(entry) || (action === 'restore' && editing(entry.id))) return
    const next = updateRecord(record, settings, action === 'restore' ? 'restore' : editing(entry.id) ? 'defer' : 'apply')
    await app.write(async () => {
      await host.call('build.save', { record: next, expected: savedVersion(record) }, { timeout: 0 })
      const open = app.current()
      if (open && editing(entry.id) && open.savedVersion?.fileRevision === record.fileRevision) {
        app.setCurrent({ ...open, fileRevision: next.fileRevision, savedVersion: savedVersion(next), autoUpdate: next.autoUpdate })
      }
      await app.refresh()
    })
  }
  async function run() {
    for (const entry of app.entries()) {
      if (disposed || app.locked()) break
      const failure = failed().get(entry.id)
      if (!syncDue(entry.sync, editing(entry.id), Date.now()) || (failure?.revision === entry.fileRevision && failure.retry > Date.now())) continue
      checking.set(entry.id)
      try { await change(entry, 'sync') } catch (error) {
        failed.set(new Map(failed()).set(entry.id, { revision: entry.fileRevision, retry: Date.now() + syncInterval, message: String(error) }))
      } finally { checking.set('') }
    }
    if (!disposed) timer = setTimeout(() => void run(), 3000)
  }
  timer = setTimeout(() => void run(), 1000)
  cleanup(() => { disposed = true; clearTimeout(timer) })
  return {
    checking,
    failure(entry: LibraryEntry) {
      const failure = failed().get(entry.id)
      return failure?.revision === entry.fileRevision ? failure.message : entry.sync?.lastError
    },
    change: (entry: LibraryEntry, action: 'toggle' | 'restore') => void change(entry, action).catch(app.error),
  }
}
