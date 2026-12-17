interface UniqueModifierSet {
  implicit?: unknown
  explicit?: unknown
  mutated?: unknown
}

interface UniqueCatalogEntry {
  en?: {
    name?: unknown
    base?: unknown
    modifiers?: UniqueModifierSet
  }
}

interface UniqueCatalogPayload {
  entries?: unknown
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function modifierLines(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((line) => {
    const normalized = text(line)
      .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, '-')
      .replace(/\s+/g, ' ')
    return normalized ? [normalized] : []
  })
}

/**
 * PoB's generated unique list lags behind the live trade catalog after a new
 * league. Convert the bundled PoE2DB supplement into PoB's raw unique format so
 * the existing stat-scope matcher can resolve the same item properties.
 */
export function buildSupplementalUniqueLines(catalog: unknown, existingNames: Iterable<string>): string[] {
  const payload = catalog && typeof catalog === 'object' && !Array.isArray(catalog)
    ? catalog as UniqueCatalogPayload
    : undefined
  if (!Array.isArray(payload?.entries)) return []
  const seen = new Set([...existingNames].map((name) => name.trim().toLocaleLowerCase()).filter(Boolean))
  const lines: string[] = []
  for (const raw of payload.entries) {
    const entry = raw && typeof raw === 'object' && !Array.isArray(raw)
      ? raw as UniqueCatalogEntry
      : undefined
    const name = text(entry?.en?.name)
    const base = text(entry?.en?.base)
    const key = name.toLocaleLowerCase()
    if (!name || !base || seen.has(key)) continue
    seen.add(key)
    const modifiers = entry?.en?.modifiers
    const implicit = modifierLines(modifiers?.implicit).map((line) => `{implicit}${line}`)
    const explicit = [...modifierLines(modifiers?.explicit), ...modifierLines(modifiers?.mutated)]
    lines.push([name, base, ...implicit, ...explicit].join('\n'))
  }
  return lines
}
