// PoB can calculate the copied effects verbatim as enchants. This tag keeps
// them distinguishable from actual enchants in SuperPoE views and comparisons.
export const CLIPBOARD_RUNE_TAG = 'clipboard_rune'
export const UNKNOWN_RUNE_SOCKET = 'Unknown'

export function hasClipboardRuneTag(line: string): boolean {
  const tags = line.match(/\{tags:([^}]+)\}/)?.[1].split(',')
  return tags?.includes(CLIPBOARD_RUNE_TAG) ?? false
}
