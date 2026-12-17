import itemBaseData from '../../../public/data/item-bases.json'
import { normalizeItemBaseIndex, resolveItemBaseData } from '@/engine/itemBaseData'
import { deriveItemDisplayRequirements, deriveItemDisplayStats } from '@/engine/itemDisplayStats'
import { equipmentSlotNamesEqual } from '@/engine/equipmentSlot'
import { getSocketSlotInfo } from '@/engine/paperDollLayout'
import type { EquipmentItem, EquipmentSet } from '@/types/equipment'
import type { EquipmentDiffStat } from '@/equipmentDifference/types'
import { formatUiNumber } from '@/i18n/uiLocale'
import type { Language } from '@/i18n/translationLoader'

const bases = normalizeItemBaseIndex(itemBaseData).bases

export function equipmentProperties(item: EquipmentItem) {
  const base = resolveItemBaseData(item.baseType, bases)
  const noRequirements = item.modifiers?.some(modifier => /^Has no Attribute Requirements$/i.test(modifier.text))
  return {
    base,
    stats: deriveItemDisplayStats(item, base),
    requirements: noRequirements ? {} : deriveItemDisplayRequirements(item, base),
    noRequirements: !!noRequirements,
  }
}

export interface EquipmentSocketContent { name: string; item?: EquipmentItem }

export function equipmentSocketContents(item: EquipmentItem, set: EquipmentSet, items: Record<string, EquipmentItem>, slotName: string): EquipmentSocketContent[] {
  const contents: EquipmentSocketContent[] = item.runes.map(name => ({ name }))
  const socketed = set.slots.flatMap(slot => {
    const socket = getSocketSlotInfo(slot.name)
    const socketItem = items[slot.itemId]
    return socket && socketItem && equipmentSlotNamesEqual(socket.parent, slotName) ? [{ index: socket.index, item: socketItem }] : []
  }).sort((left, right) => left.index - right.index)
  const normalize = (value: string) => value.replace(/[^a-z0-9]+/gi, '').toLowerCase()
  for (const socket of socketed) {
    const names = new Set([socket.item.name, socket.item.baseType].map(normalize))
    const existing = contents.findIndex(content => !content.item && names.has(normalize(content.name)))
    if (existing >= 0) contents[existing] = { name: socket.item.name, item: socket.item }
    else contents.push({ name: socket.item.name, item: socket.item })
  }
  while (contents.length < item.socketCount) contents.push({ name: '' })
  return contents
}

export function compactSocketLayout<T>(contents: T[], width: number, height: number, scale: number) {
  const rows: T[][] = []
  for (let index = 0; index < contents.length; index += 2) rows.push(contents.slice(index, index + 2))
  if (!rows.length) return { rows, size: 0, gap: 0 }
  const gap = Math.max(0, Math.min(Math.max(2, 10 * scale), width / 3, height / (rows.length * 2)))
  const columns = Math.min(2, contents.length)
  const size = Math.max(0, Math.min(Math.max(16, 72 * scale),
    (width - gap * (columns - 1)) / columns, (height - gap * (rows.length - 1)) / rows.length))
  return { rows, size, gap }
}

export function formatEquipmentDifference(stat: EquipmentDiffStat, language: Language) {
  const format = (stat.format || '.1f').replace(/^[+ -]/, '')
  const decimals = format.match(/\.(\d+)f/)?.[1]
  const precision = decimals ? Number(decimals) : format.includes('d') ? 0 : 1
  const suffix = format.replace(/d|f|\.\d+f/, '').replace(/%%/g, '%')
  const number = (value: number, max: number) => (value >= 0 ? '+' : '-') + formatUiNumber(Math.abs(value), language, {
    minimumFractionDigits: 0, maximumFractionDigits: max,
  })
  const delta = number(Number.isFinite(stat.displayDelta) ? stat.displayDelta : 0, precision) + suffix
  const percent = stat.percent == null ? '' : ' (' + number(stat.percent, 1) + '%)'
  return delta + percent
}
