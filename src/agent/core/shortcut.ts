export const DEFAULT_AGENT_SHORTCUT = 'Ctrl+Shift+F8'

const MODIFIERS = ['Ctrl', 'Alt', 'Shift', 'Super'] as const
const KEYS = /^(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Up|Down|Left|Right)$/

export function normalizeAgentShortcut(value: string): string | null {
  if (value.length > 48) return null
  const parts = value.split('+')
  const key = parts.pop() ?? ''
  const modifiers = MODIFIERS.filter((modifier) => parts.includes(modifier))
  if (!KEYS.test(key) || modifiers.length !== parts.length || !modifiers.some((modifier) => modifier !== 'Shift')) return null
  return [...modifiers, key].join('+')
}

export function recordAgentShortcut(event: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>): string | null {
  const key = event.code.replace(/^(?:Key|Digit|Arrow)/, '')
  const parts = [event.ctrlKey ? 'Ctrl' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', event.metaKey ? 'Super' : '', key]
  return normalizeAgentShortcut(parts.filter(Boolean).join('+'))
}
