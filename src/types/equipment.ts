export type ItemRarity = 'NORMAL' | 'MAGIC' | 'RARE' | 'UNIQUE' | string

export type EquipmentModifierGroup = 'enchant' | 'rune' | 'implicit' | 'explicit'

export interface EquipmentModifier {
  text: string
  tags: string[]
  group: EquipmentModifierGroup
}

export interface EquipmentItem {
  id: string
  rarity: ItemRarity
  name: string
  baseType: string
  itemLevel?: string
  levelReq?: string
  quality?: string
  sockets?: string
  socketCount: number
  runes: string[]
  lines: string[]
  modifiers?: EquipmentModifier[]
  raw: string
  imageUrl?: string
}

export interface EquipmentSlot {
  name: string
  itemId: string
  active: boolean
}

export interface EquipmentSet {
  id: string
  title: string
  weaponSet: 1 | 2 | 3
  useSecondWeaponSet: boolean
  slots: EquipmentSlot[]
}

export interface EquipmentData {
  itemsById: Record<string, EquipmentItem>
  itemSets: EquipmentSet[]
  activeItemSetId: string
}
