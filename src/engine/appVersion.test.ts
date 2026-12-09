import { describe, expect, it } from 'vitest'
import packageMetadata from '../../package.json'
import {
  SUPERPOE_GAME_VERSION,
  SUPERPOE_PACKAGE_VERSION,
  SUPERPOE_PREVIEW_TARGET,
  SUPERPOE_RELEASE_STAGE,
  SUPERPOE_REVISION,
  SUPERPOE_VERSION,
  SUPERPOE_VERSION_LABEL,
} from '@/engine/appVersion'

describe('SuperPoE2 display version', () => {
  it('combines the supported game version with the SuperPoE revision', () => {
    expect(SUPERPOE_PACKAGE_VERSION).toBe(packageMetadata.version)
    expect(SUPERPOE_GAME_VERSION).toBe(packageMetadata.superpoe.gameVersion)
    expect(SUPERPOE_REVISION).toBe(packageMetadata.superpoe.revision)
    expect(SUPERPOE_RELEASE_STAGE).toBe('preview')
    expect(SUPERPOE_PREVIEW_TARGET).toBe('1.0')
    expect(SUPERPOE_VERSION).toBe('0.5.5.4')
  })

  it('uses the installer package version in the application label', () => {
    expect(SUPERPOE_VERSION_LABEL).toBe(`v${packageMetadata.version}`)
  })
})
