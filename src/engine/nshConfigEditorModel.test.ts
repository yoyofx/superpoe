import { describe, expect, it } from 'vitest'
import { editConfigSets } from '../../native/nsh-preview/ui/ConfigEditorModel'
import { getPobXmlDirectChildren, parsePobXml } from '@/engine/pobXmlAst'

const original = '<PathOfBuilding2><Config activeConfigSet="1"><ConfigSet id="1" title="Imported"><Input name="level" number="80"/><Future value="keep"/></ConfigSet><ConfigSet id="2" title="Boss"><Input name="level" number="90"/></ConfigSet></Config><Unknown value="keep"/></PathOfBuilding2>'

function config(xml: string) {
  return getPobXmlDirectChildren(parsePobXml(xml).root, 'Config')[0]
}

describe('NSH configuration set edits', () => {
  it('creates an imported baseline or a copy of current inputs', () => {
    const edited = original.replace('number="80"', 'number="88"')
    const fresh = editConfigSets(edited, original, { type: 'create', title: 'Fresh & clean', duplicate: false })
    const copied = editConfigSets(edited, original, { type: 'create', title: 'Copy', duplicate: true })
    expect(config(fresh).attrib.activeConfigSet).toBe('3')
    expect(fresh).toContain('id="3" title="Fresh &amp; clean"><Input name="level" number="80"')
    expect(copied).toContain('id="3" title="Copy"><Input name="level" number="88"')
    expect(copied).toContain('<Unknown value="keep"></Unknown>')
  })

  it('renames, resets imported inputs, and preserves unrelated nodes', () => {
    const edited = original.replace('number="80"', 'number="88"').replace('<Future', '<Input name="other" boolean="true"/><Future')
    const renamed = editConfigSets(edited, original, { type: 'rename', title: 'New "name"' })
    const restored = editConfigSets(renamed, original, { type: 'restore' })
    expect(restored).toContain('title="New &quot;name&quot;"')
    expect(restored).toContain('name="level" number="80"')
    expect(restored).not.toContain('name="other"')
    expect(restored).toContain('<Future value="keep"></Future>')
    expect(restored).toContain('<Unknown value="keep"></Unknown>')
  })

  it('retains the original configuration when materializing legacy input', () => {
    const legacy = '<PathOfBuilding2><Config><Input name="level" number="80"/><Placeholder name="x" number="1"/></Config></PathOfBuilding2>'
    const result = editConfigSets(legacy, legacy, { type: 'create', title: 'Copy', duplicate: true })
    expect(getPobXmlDirectChildren(config(result), 'ConfigSet')).toHaveLength(2)
    expect(result.match(/name="level" number="80"/g)).toHaveLength(2)
    expect(result.match(/name="x" number="1"/g)).toHaveLength(2)
  })

  it('never deletes the last set and avoids reuse of imported IDs', () => {
    const single = editConfigSets(original, original, { type: 'delete' })
    expect(() => editConfigSets(single, original, { type: 'delete' })).toThrow('last configuration')
    expect(config(editConfigSets(single, original, { type: 'create', title: 'New', duplicate: false })).attrib.activeConfigSet).toBe('3')
  })

  it('rejects invalid titles and numerically duplicate set IDs', () => {
    expect(() => editConfigSets(original, original, { type: 'rename', title: '  ' })).toThrow('1–48')
    const duplicate = original.replace('id="2"', 'id="01"')
    expect(() => editConfigSets(duplicate, original, { type: 'delete' })).toThrow('duplicate')
  })
})
