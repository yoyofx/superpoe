import { describe, expect, it, vi } from 'vitest'
import { encodeXmlToCode } from '@/engine/buildCode'
import type { TreeClassCatalog } from '@/engine/treeClassResolution'
import { readBuildSearchDetails } from '../../native/nsh-preview/ui/buildLibrarySearch'

const catalog = {
  classes: {
    '6': {
      integerId: 7,
      name: 'Sorceress',
      displayName: 'Localized Sorceress',
      ascendancies: [{ id: 'Stormweaver', name: 'Stormweaver', displayName: 'Localized Stormweaver', internalId: 'Sorceress1' }],
    },
  },
} as unknown as TreeClassCatalog

describe('NSH build library search details', () => {
  it('uses the active spec and prefers catalog display names', async () => {
    const code = encodeXmlToCode(`<PathOfBuilding2><Build level="92" className="Old class" ascendClassName="Old ascendancy"/>
      <Tree activeSpec="2">
        <Spec treeVersion="0_4" className="First class" nodes="100"/>
        <Spec treeVersion="0_5" classInternalId="7" ascendancyInternalId="Sorceress1" nodes="200, 201, , 202,"/>
      </Tree></PathOfBuilding2>`)
    const loadCatalog = vi.fn(async () => catalog)

    expect(await readBuildSearchDetails(code, loadCatalog)).toEqual({
      version: '0_5',
      names: ['Sorceress', 'Localized Sorceress', 'Stormweaver', 'Localized Stormweaver'],
      className: 'Localized Sorceress',
      ascendancyName: 'Localized Stormweaver',
      level: 92,
      passiveCount: 3,
    })
    expect(loadCatalog).toHaveBeenCalledOnce()
    expect(loadCatalog).toHaveBeenCalledWith('0_5')
  })

  it('uses legacy header names for a single spec and preserves an empty node list', async () => {
    const code = encodeXmlToCode(`<PathOfBuilding2><Build level="37" className="Monk" ascendClassName="Invoker"/>
      <Tree><Spec treeVersion="0_4" nodes=""/></Tree></PathOfBuilding2>`)

    expect(await readBuildSearchDetails(code, async () => undefined)).toEqual({
      version: '0_4', names: ['Monk', 'Invoker'], className: 'Monk', ascendancyName: 'Invoker', level: 37, passiveCount: 0,
    })
  })

  it('falls back to internal names when catalog display names are blank', async () => {
    const code = encodeXmlToCode(`<PathOfBuilding2><Tree>
      <Spec classInternalId="7" ascendancyInternalId="Sorceress1"/>
      </Tree></PathOfBuilding2>`)
    const unnamedCatalog = {
      classes: {
        '6': {
          integerId: 7, name: 'Sorceress', displayName: ' ',
          ascendancies: [{ id: 'Stormweaver', name: 'Stormweaver', displayName: ' ', internalId: 'Sorceress1' }],
        },
      },
    } as unknown as TreeClassCatalog

    expect(await readBuildSearchDetails(code, async () => unnamedCatalog)).toEqual({
      version: '', names: ['Sorceress', ' ', 'Stormweaver', ' '], className: 'Sorceress', ascendancyName: 'Stormweaver',
    })
  })

  it('does not borrow old header names for a multi-spec build', async () => {
    const code = encodeXmlToCode(`<PathOfBuilding2><Build level="invalid" className="Old class" ascendClassName="Old ascendancy"/>
      <Tree activeSpec="2"><Spec nodes="1"/><Spec treeVersion="bad"/></Tree></PathOfBuilding2>`)

    expect(await readBuildSearchDetails(code, async () => undefined)).toStrictEqual({ version: '', names: [] })
  })

  it('leaves an unselected ascendancy and missing metadata empty', async () => {
    const code = encodeXmlToCode(`<PathOfBuilding2><Build level="0" ascendClassName="Old ascendancy"/>
      <Tree><Spec classInternalId="7" ascendClassId="0"/></Tree></PathOfBuilding2>`)

    expect(await readBuildSearchDetails(code, async () => catalog)).toStrictEqual({
      version: '', names: ['Sorceress', 'Localized Sorceress'], className: 'Localized Sorceress',
    })
  })

  it('keeps the first-spec fallback for an invalid active index', async () => {
    const code = encodeXmlToCode(`<PathOfBuilding2><Tree activeSpec="99">
      <Spec className="First" nodes="1,2"/><Spec className="Second" nodes="3"/>
      </Tree></PathOfBuilding2>`)

    expect(await readBuildSearchDetails(code, async () => undefined)).toEqual({
      version: '', names: ['First'], className: 'First', passiveCount: 2,
    })
  })

  it('rejects absent or invalid codes without requesting a catalog', async () => {
    const loadCatalog = vi.fn(async () => catalog)
    expect(await readBuildSearchDetails(null, loadCatalog)).toBeNull()
    expect(await readBuildSearchDetails('not-a-code', loadCatalog)).toBeNull()
    expect(loadCatalog).not.toHaveBeenCalled()
  })
})
