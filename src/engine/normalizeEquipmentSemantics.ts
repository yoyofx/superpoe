import type { EquipmentItemSemantics } from '@/types/equipmentSemantics'

function asDetachedArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function normalizeEquipmentSemantics(value: unknown): EquipmentItemSemantics | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const lines = asDetachedArray(record.lines).flatMap((rawLine) => {
    if (!rawLine || typeof rawLine !== 'object') return []
    const line = rawLine as Record<string, unknown>
    const group = String(line.group || 'explicit') as EquipmentItemSemantics['lines'][number]['group']
    const text = String(line.text || '')
    const modifiers = asDetachedArray(line.modifiers).flatMap((rawModifier) => {
      if (!rawModifier || typeof rawModifier !== 'object') return []
      const modifier = rawModifier as Record<string, unknown>
      return [{
        name: String(modifier.name || 'Unknown'),
        type: String(modifier.type || 'Unknown'),
        value: typeof modifier.value === 'number' || typeof modifier.value === 'string' || typeof modifier.value === 'boolean'
          ? modifier.value
          : null,
        flags: asDetachedArray(modifier.flags).map(String),
        keywordFlags: asDetachedArray(modifier.keywordFlags).map(String),
        tags: asDetachedArray(modifier.tags).filter((tag): tag is Record<string, string | number | boolean> => Boolean(tag && typeof tag === 'object')),
        scope: modifier.scope === 'global' ? 'global' as const : 'local' as const,
        recipient: ['minion', 'companion', 'ally', 'player-and-allies', 'enemy'].includes(String(modifier.recipient))
          ? String(modifier.recipient) as EquipmentItemSemantics['lines'][number]['modifiers'][number]['recipient']
          : 'player',
        wrapper: modifier.wrapper === 'MinionModifier' || modifier.wrapper === 'ExtraAura' || modifier.wrapper === 'GemProperty'
          ? modifier.wrapper as EquipmentItemSemantics['lines'][number]['modifiers'][number]['wrapper']
          : undefined,
        line: String(modifier.line || text),
        group,
      }]
    })
    return [{ text, group, parsed: line.parsed === true, modifiers }]
  })
  return {
    baseType: typeof record.baseType === 'string' ? record.baseType : undefined,
    itemType: typeof record.itemType === 'string' ? record.itemType : undefined,
    isWeapon: record.isWeapon === true,
    isArmour: record.isArmour === true,
    lines,
  }
}
