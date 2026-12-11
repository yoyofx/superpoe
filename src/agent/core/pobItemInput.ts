export const MAX_AGENT_ITEM_LENGTH = 16_000
export const MAX_AGENT_BUILD_CODE_LENGTH = 1_000_000

export function isPobBuildClipboard(text: string): boolean {
  return /^eJ[A-Za-z0-9_-]{98,}={0,2}$/.test(text.trim())
}

/** PoB's item clipboard format preserves line endings and starts with a rarity header. */
export function isPobItemClipboard(text: string): boolean {
  return /^Rarity:[ \t]*(Normal|Magic|Rare|Unique|Relic)\s*\r?\n\S/i.test(text.trim())
}
