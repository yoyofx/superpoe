import type { Input } from './extract.ts'

// Parsers are scoped to generated data tables. Never evaluate Lua expressions, callbacks or item text.
export const quotes = (body: string) => [...body.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1].replace(/\\"/g, '"'))
export const field = (body: string, key: string) =>
  body.match(new RegExp('\\b' + key + ' = "([^"]*)"'))?.[1]
export const list = (body: string, key: string) =>
  quotes(body.match(new RegExp('\\b' + key + ' = \\{([^}]*)\\}'))?.[1] ?? '')
export function values(body: string, fields: Record<string, string>) {
  return Object.entries(fields).flatMap(([key, label]) => {
    const value = body.match(new RegExp('\\b' + key + ' = (-?[\\d.]+|true|false)\\b'))?.[1]
    return value ? [label + ' · ' + (value === 'true' ? '是' : value === 'false' ? '否' : value)] : []
  })
}
export function* blocks(source: Input, pattern: RegExp) {
  const text = source.text.replace(/\r/g, '')
  for (const match of text.matchAll(pattern)) yield { id: match[1], body: match[2] }
}

// A later assignment to the same key replaces the earlier definition in a Lua table.
export function definitions(source: Input, pattern: RegExp) {
  return new Map(Array.from(blocks(source, pattern), entry => [entry.id, entry.body] as const))
}
