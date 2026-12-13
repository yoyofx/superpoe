import { webcrypto } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeCodeToXml, encodeXmlToCode } from '@/engine/buildCode'
import { checkSource, initialSync, syncDue, syncInterval, updateRecord, type SyncRecord } from '../../native/nsh-preview/ui/buildSync'
import { prepareCustomItem } from '../../native/nsh-preview/ui/customItem'

function code(level: number, newline = '\n') {
  return encodeXmlToCode(`<PathOfBuilding2>${newline}<Build level="${level}"/><Tree><Spec treeVersion="0_5" classId="0" nodes="123"/></Tree></PathOfBuilding2>`)
}
const date = '2026-01-01T00:00:00Z'
function build(): SyncRecord {
  return { id: 'one', fileRevision: 3, autoUpdate: { enabled: true }, pob: { code: code(85), contentHash: 'original' },
    metadata: { name: 'My build', tags: ['local'], source: 'poe-ninja', realm: 'global', createdAt: date, updatedAt: date, lastOpenedAt: date } }
}

describe('NSH source updates', () => {
  beforeEach(() => { vi.stubGlobal('crypto', webcrypto) })
  afterEach(() => vi.unstubAllGlobals())
  it('waits five minutes, but applies a pending update as soon as the editor closes', () => {
    const state = { enabled: true, lastCheckedAt: 10, pending: true }
    expect(syncDue(state, true, syncInterval)).toBe(false)
    expect(syncDue(state, true, 10 + syncInterval)).toBe(true)
    expect(syncDue(state, false, 11)).toBe(true)
    expect(syncDue({ ...state, enabled: false }, false, 11)).toBe(false)
  })
  it('queues during edits, backs up the latest save, and does not reapply a restored update', async () => {
    const record = build()
    const queued = updateRecord(record, await checkSource(record, async () => code(91)), 'defer')
    expect(queued.pob).toEqual(record.pob)
    expect(queued.fileRevision).toBe(4)
    const edited = { ...queued, pob: { code: code(88), contentHash: 'local' } }
    const applied = updateRecord(edited, { ...edited.autoUpdate!, lastError: 'Connection lost' }, 'apply')
    expect(applied.autoUpdate?.lastError).toBeUndefined()
    expect(decodeCodeToXml(applied.pob.code)).toContain('level="91"')
    expect(applied.metadata.tags).toEqual(['local'])
    expect(applied.autoUpdate?.backup).toEqual(edited.pob)
    const restored = updateRecord(applied, applied.autoUpdate!, 'restore')
    expect(restored.pob).toEqual(edited.pob)
    expect(restored.autoUpdate?.backup).toBeUndefined()
    expect((await checkSource(restored, async () => code(91))).pending).toBeUndefined()
  })
  it('normalizes line endings, retains local edits and recovers from unusable responses', async () => {
    const record = build()
    record.autoUpdate = await initialSync(code(80, '\r\n'))
    const failed = await checkSource(record, async () => encodeXmlToCode('<PathOfBuilding2/>'))
    expect(failed.lastError).toBeTruthy()
    expect(failed.sourceHash).toBe(record.autoUpdate.sourceHash)
    const checked = await checkSource({ ...record, autoUpdate: failed }, async () => code(80))
    expect(checked.lastError).toBeUndefined()
    expect(checked.pending).toBeUndefined()
    expect(updateRecord(record, checked, 'apply').pob).toBe(record.pob)
  })
})

describe('NSH custom item clipboard', () => {
  const read = async (path: string) => existsSync('public' + path) ? readFileSync('public' + path, 'utf8') : null
  it('passes PoB headers through and preserves each socket, including bonded effects', async () => {
    const raw = ['Rarity: Rare','Onslaught Relic','Warmonger Bow','--------','Sockets: S S','Sockets: S','--------','Item Level: 81','--------',
      'Adds 9 to 15 Cold Damage (rune)','Bonded: 30% increased Freeze Buildup (rune)'].join('\r\n')
    const item = await prepareCustomItem(raw, read)
    expect(item.raw).toContain('Sockets: S S S\nRune: Unknown\nRune: Unknown\nRune: Unknown')
    expect(item.raw).toContain('{tags:clipboard_rune}{enchant}{unscalable}Bonded: 30% increased Freeze Buildup')
    expect(await prepareCustomItem(item.raw, read)).toEqual({ raw: item.raw })
  })
  it('translates Chinese using packaged data, rejecting unknown affixes', async () => {
    const raw = '物品类别: 胸甲\n稀有度: 稀有\n暴怒 之术\n懦夫护甲\n--------\n物品等级: 81\n--------\n+128 护甲'
    expect((await prepareCustomItem(raw, read)).raw).toContain('Dastard Armour\nItem Level: 81\nImplicits: 0\n+128 to Armour')
    await expect(prepareCustomItem(raw + '\n未知效果测试', read)).rejects.toThrow('Unsupported item lines')
  })
})
