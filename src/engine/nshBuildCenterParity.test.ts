import { describe, expect, it } from 'vitest'
import { buildCenterNavigation } from '../../native/nsh-preview/ui/buildLibrarySearch'

describe('native build center pagination', () => {
  it('closes an open row menu when changing pages', () => {
    expect(buildCenterNavigation(1, 'build-a', 17, 2)).toEqual({ page: 2, pages: 3, menu: '' })
    expect(buildCenterNavigation(2, 'build-b', 17, 2)).toEqual({ page: 2, pages: 3, menu: 'build-b' })
  })

  it('persists the clamped page when deleting entries shrinks the result', () => {
    const afterDelete = buildCenterNavigation(3, 'build-c', 9)
    expect(afterDelete).toEqual({ page: 2, pages: 2, menu: '' })
    expect(buildCenterNavigation(afterDelete.page, afterDelete.menu, 17)).toEqual({ page: 2, pages: 3, menu: '' })
  })

  it('keeps a valid first page for empty results and bounds navigation', () => {
    expect(buildCenterNavigation(2, 'build-a', 0)).toEqual({ page: 1, pages: 1, menu: '' })
    expect(buildCenterNavigation(1, '', 16, 0)).toEqual({ page: 1, pages: 2, menu: '' })
    expect(buildCenterNavigation(1, '', 16, 3)).toEqual({ page: 2, pages: 2, menu: '' })
  })
})
