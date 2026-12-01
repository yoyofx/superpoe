declare const __SUPERPOE_NSH_WINDOWS__: boolean

export const previewPlatform = typeof __SUPERPOE_NSH_WINDOWS__ !== 'undefined' && !__SUPERPOE_NSH_WINDOWS__
  ? 'darwin'
  : 'win32'
