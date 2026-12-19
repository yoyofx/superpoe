import { hasClipboardRuneTag } from '@/engine/clipboardRunes'
import { normalizeEquipmentSlotName } from '@/engine/equipmentSlot'
import { XMLParser } from 'fast-xml-parser'
import { decodeCodeToXml, parseWeaponSet } from '@/engine/buildCode'
import type { PobBuildObject } from '@/engine/pobBuildObject'
import type { EquipmentData, EquipmentItem, EquipmentModifier, EquipmentModifierGroup, EquipmentSet } from '@/types/equipment'

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value == null) return []
  return Array.isArray(value) ? value : [value]
}

function parseItem(id: string, rawValue: unknown): EquipmentItem {
  const raw = String(rawValue ?? '').trim()
  const lines = raw.split(/\r?\n/).reduce<string[]>((result, line) => {
    if (!line.trim()) return result
    if (/^\s/.test(line) && result.length > 0) {
      result[result.length - 1] += ` ${line.trim()}`
    } else {
      result.push(line.trim())
    }
    return result
  }, [])
  const rarity = lines[0]?.replace(/^Rarity:\s*/i, '') || 'NORMAL'
  const isMetadataLine = (value: string | undefined) => !value || /^(?:Unique ID|Item Level|LevelReq|Quality|Sockets|Rune|Implicits):/i.test(value)
  const magicBase = rarity.toUpperCase() === 'MAGIC'
    ? lines[1]?.match(/^MAGIC\s+(.+?)\s+[a-f0-9]{8,}$/i)?.[1]
    : undefined
  const generatedRareBase = rarity.toUpperCase() === 'RARE'
    && /^RARE\s+\S+$/i.test(lines[1] || '')
    && !isMetadataLine(lines[2])
    ? lines[2]
    : undefined
  const name = magicBase || generatedRareBase || lines[1] || 'Unknown item'
  const baseType = magicBase || (!isMetadataLine(lines[2]) ? lines[2] : name)
  const valueOf = (label: string) => lines.find((line) => line.startsWith(label))?.slice(label.length).trim()
  const detailStart = lines.findIndex((line) => /^Implicits:\s*\d+/i.test(line))
  const implicitCount = detailStart >= 0 ? Number(lines[detailStart].match(/\d+/)?.[0] || 0) : 0
  const detailLines = detailStart >= 0 ? lines.slice(detailStart + 1) : lines.slice(3)
  const modifiers: EquipmentModifier[] = detailLines.map((line, index) => {
    const tags = Array.from(line.matchAll(/\{([^}]+)\}/g), (match) => match[1].toLowerCase())
    let group: EquipmentModifierGroup = index < implicitCount ? 'implicit' : 'explicit'
    if (tags.includes('rune') || hasClipboardRuneTag(line)) group = 'rune'
    else if (tags.includes('enchant')) group = 'enchant'
    return { text: line.replace(/\{[^}]+\}/g, '').trim(), tags, group }
  }).filter((modifier) => modifier.text)
  const socketValues = lines.filter((line) => line.startsWith('Sockets:')).map((line) => line.slice('Sockets:'.length).trim())
  const socketCount = socketValues.reduce((count, value) => count + (value.match(/\b(?:S|J)\b/g) || []).length, 0)
  const runes = lines.filter((line) => line.startsWith('Rune:')).map((line) => line.slice('Rune:'.length).trim())

  return {
    id,
    rarity,
    name,
    baseType,
    itemLevel: valueOf('Item Level:'),
    levelReq: valueOf('LevelReq:'),
    quality: valueOf('Quality:'),
    sockets: socketValues.join(' ') || undefined,
    socketCount,
    runes,
    lines: detailLines,
    modifiers,
    raw,
  }
}

/** Parse a standalone PoB item text without requiring a complete build XML. */
export function parseEquipmentItemRaw(raw: string, id = 'item'): EquipmentItem {
  return parseItem(id, raw)
}

export function parseEquipmentXml(xml: string): EquipmentData | null {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    textNodeName: '#text',
    parseAttributeValue: false,
    trimValues: false,
  })
  const itemsNode = parser.parse(xml)?.PathOfBuilding2?.Items
  if (!itemsNode) return null

  const itemsById: Record<string, EquipmentItem> = {}
  for (const node of asArray<Record<string, unknown>>(itemsNode.Item)) {
    const id = String(node.id ?? '')
    if (id) itemsById[id] = parseItem(id, node['#text'])
  }

  const itemSets: EquipmentSet[] = asArray<Record<string, unknown>>(itemsNode.ItemSet).map((node, index) => {
    const weaponSet = parseWeaponSet(node)
    return {
      id: String(node.id ?? index + 1),
      title: String(node.title ?? `Set ${index + 1}`),
      weaponSet,
      useSecondWeaponSet: weaponSet === 2,
      slots: asArray(node.Slot as Record<string, unknown> | Record<string, unknown>[] | undefined).map((slot) => ({
        name: String(slot.name ?? ''),
        itemId: String(slot.itemId ?? ''),
        active: slot.active == null || String(slot.active) === 'true',
      })).filter((slot) => slot.name),
    }
  })

  return {
    itemsById,
    itemSets,
    activeItemSetId: String(itemsNode.activeItemSet ?? itemSets[0]?.id ?? ''),
  }
}

/** Only occupied slots in the selected item and weapon sets contribute to the import preview. */
export function countEquippedItems(equipment: EquipmentData | null): number {
  if (!equipment) return 0
  const active = equipment.itemSets.find(set => set.id === equipment.activeItemSetId) ?? equipment.itemSets[0]
  if (!active) return 0
  return active.slots.filter(slot => {
    if (!slot.active || !slot.itemId || slot.itemId === '0') return false
    if (!Object.prototype.hasOwnProperty.call(equipment.itemsById, slot.itemId)) return false
    const slotName = normalizeEquipmentSlotName(slot.name)
    if (/^weapon [12]( swap)?$/.test(slotName)) return slotName.endsWith(' swap') === active.useSecondWeaponSet
    return true
  }).length
}

export function parseEquipmentObject(object: PobBuildObject): EquipmentData | null {
  return parseEquipmentXml(object.toXml())
}

export function parseEquipmentCode(code: string): EquipmentData | null {
  return parseEquipmentXml(decodeCodeToXml(code))
}
