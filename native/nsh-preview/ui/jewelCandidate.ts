import { parseEquipmentItemRaw } from '@/engine/equipment'

// Library previews and manual pastes must use the same PoB2 jewel bases.
export function parseJewelCandidate(raw: string) {
  const text = raw.trim()
  if (text.length > 32_768 || !/^Rarity:\s*(?:NORMAL|MAGIC|RARE|UNIQUE|RELIC)\s*$/i.test(text.split(/\r?\n/, 1)[0])) return null
  const item = parseEquipmentItemRaw(text)
  return /^(?:(?:Time-Lost )?(?:Ruby|Emerald|Sapphire|Diamond)|Timeless Jewel)$/i.test(item.baseType) ? item : null
}
