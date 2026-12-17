import assert from 'node:assert/strict'
import test from 'node:test'
import { saveVerifiedUniqueEntry, indexUniqueCatalog, searchUniqueCatalog, uniqueCard, uniqueCatalogEntries, uniquePobRaw, uniquePreviewMatches } from '../ui/uniqueCatalog.ts'

const card = (name, base, explicit = []) => ({ name, base, requirements: ['Requires: Level 20'], modifiers: { implicit: [], explicit, mutated: [] } })
const supported = {
  id: 'supported', en: card('Test Helm', 'Test Base', ['Adds 10 Strength']),
  zhCN: card('测试头盔', '测试底材', ['增加 10 力量']),
  pobRaw: 'Rarity: UNIQUE\nTest Helm\nTest Base\nAdds 10 Strength',
}
const viewOnly = { id: 'view-only', en: card('Other Item', 'Other Base'), zhCN: null }
const index = indexUniqueCatalog([supported, viewOnly])

test('search covers bilingual names, bases, requirements and modifiers with normalized AND terms', () => {
  for (const text of ['test helm', 'ＴＥＳＴ BASE', 'level strength', '测试 头盔', '底材 力量']) {
    assert.deepEqual(searchUniqueCatalog(index, text).map(entry => entry.id), ['supported'], text)
  }
  assert.deepEqual(searchUniqueCatalog(index, 'unknown'), [])
  assert.equal(uniqueCard(viewOnly, 'zhCN').name, 'Other Item')
})

test('only entries with non-empty PoB text can be imported', () => {
  assert.equal(uniquePobRaw(viewOnly), null)
  assert.equal(uniquePobRaw({ ...viewOnly, pobRaw: ' \n ' }), null)
  assert.equal(uniquePobRaw(supported), supported.pobRaw)
  assert.ok(uniqueCatalogEntries.some(entry => uniquePobRaw(entry)))
  assert.ok(uniqueCatalogEntries.some(entry => !uniquePobRaw(entry)))
})

test('PoB preview must preserve exact identity, rarity and every raw line', () => {
  const preview = { summary: { name: 'Test Helm', baseType: 'Test Base', rarity: 'UNIQUE' }, raw: supported.pobRaw }
  assert.equal(uniquePreviewMatches(supported, preview), true)
  assert.equal(uniquePreviewMatches(supported, { ...preview, raw: 'Rarity: UNIQUE\nTest Base\nTest Helm' }), false)
  assert.equal(uniquePreviewMatches(supported, { ...preview, raw: preview.raw.replace('10 Strength', '9 Strength') }), false)
  assert.equal(uniquePreviewMatches(supported, { ...preview, summary: { ...preview.summary, name: 'Wrong' } }), false)
  assert.equal(uniquePreviewMatches(supported, { ...preview, summary: { ...preview.summary, baseType: 'Wrong' } }), false)
  assert.equal(uniquePreviewMatches(supported, { ...preview, summary: { ...preview.summary, rarity: 'RARE' } }), false)
  assert.equal(uniquePreviewMatches(viewOnly, preview), false)
})

test('catalog import previews first and refuses to save unsupported or changed items', async () => {
  let saves = 0, previews = 0
  const preview = async raw => { previews++; return { summary: { name: 'Test Helm', baseType: 'Test Base', rarity: 'UNIQUE' }, raw } }
  const save = async raw => { saves++; return raw }
  await assert.rejects(saveVerifiedUniqueEntry(viewOnly, preview, save), /view only/)
  assert.equal(previews, 0)
  await assert.rejects(saveVerifiedUniqueEntry(supported, async raw => ({ ...await preview(raw), raw: raw.replace('10 Strength', '9 Strength') }), save), /does not match/)
  assert.equal(saves, 0)
  assert.equal(await saveVerifiedUniqueEntry(supported, preview, save), supported.pobRaw)
  assert.equal(previews, 2)
  assert.equal(saves, 1)
})
