import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { TreeData, TreeNode } from '../src/types/tree.ts'

type Language = 'en' | 'zh-rCN' | 'zh-rTW' | 'ko-KR'

const LOCALES: ReadonlyArray<[Language, 'en' | 'zh-CN' | 'zh-TW' | 'ko-KR']> = [
  ['en', 'en'],
  ['zh-rCN', 'zh-CN'],
  ['zh-rTW', 'zh-TW'],
  ['ko-KR', 'ko-KR'],
]

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PUBLIC_DIR = path.join(ROOT, 'public')
const DATA_DIR = path.join(PUBLIC_DIR, 'data')

function passiveNameKey(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[’‘`]/g, "'")
    .toLocaleLowerCase()
    .replace(/[\s\u3000.,:;'"`()[\]{}·•—–-]+/g, '')
    .trim()
}

function normalizeText(value: string): string {
  return value.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
}

async function loadTreeAliases(version: string): Promise<Map<string, string[]>> {
  const aliases = new Map<string, string[]>()
  try {
    const raw = await readFile(path.join(PUBLIC_DIR, 'pob-lua', 'TreeData', version, 'tree.lua'), 'utf8')
    for (const match of raw.matchAll(/\n\t\t\[(\d+)\]=\{([\s\S]*?)\n\t\t\},/g)) {
      const body = match[2]
      const name = body.match(/\bname="((?:\\.|[^"])*)"/)?.[1]
      const stringId = body.match(/\bstringId="((?:\\.|[^"])*)"/)?.[1]
      if (!name || !stringId) continue
      const suffix = stringId.match(/^(?:passive_keystone_|keystone_)(.+)$/i)?.[1]?.replace(/_+$/, '')
      if (!suffix) continue
      const alias = suffix.split('_').filter(Boolean)
        .map((word) => word[0].toUpperCase() + word.slice(1))
        .join(' ')
      if (alias && alias !== name) aliases.set(match[1], [alias])
    }
  } catch {
    // The display name still works when the optional Lua alias source is absent.
  }
  return aliases
}

async function installLocalTranslations(): Promise<void> {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!rawUrl.startsWith('/')) throw new Error(`Unexpected translation asset URL: ${rawUrl}`)
    try {
      return new Response(await readFile(path.join(PUBLIC_DIR, rawUrl.slice(1))))
    } catch {
      return new Response('', { status: 404 })
    }
  }) as typeof fetch
}

function isNamedPassive(node: TreeNode): boolean {
  if (!node.name?.trim() || !node.stats?.length) return false
  return node.type === 'Notable'
    || node.type === 'Keystone'
    || Boolean(node.isNotable)
    || Boolean(node.isKeystone)
}

async function main(): Promise<void> {
  const version = process.argv[2] || '1_0'
  if (!/^\d+_\d+$/.test(version)) throw new Error(`Invalid passive tree version: ${version}`)

  const treePath = path.join(DATA_DIR, `tree-web-${version}.json`)
  const treeRaw = await readFile(treePath, 'utf8')
  const tree = JSON.parse(treeRaw) as TreeData
  const candidates = new Map<string, TreeNode[]>()
  for (const node of Object.values(tree.nodes || {})) {
    if (!isNamedPassive(node)) continue
    const key = passiveNameKey(node.name)
    if (!key) continue
    const nodes = candidates.get(key) || []
    nodes.push(node)
    candidates.set(key, nodes)
  }

  const selected: TreeNode[] = []
  let ambiguous = 0
  for (const nodes of candidates.values()) {
    const signatures = new Set(nodes.map((node) => JSON.stringify(node.stats || [])))
    if (signatures.size !== 1) {
      ambiguous += 1
      continue
    }
    selected.push([...nodes].sort((left, right) => Number(left.id) - Number(right.id) || left.id.localeCompare(right.id))[0])
  }
  selected.sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id))

  await installLocalTranslations()
  const translations = await import('../src/i18n/translationLoader.ts')
  for (const [language] of LOCALES) {
    if (language !== 'en') await translations.loadTranslations(language)
  }
  const aliasesById = await loadTreeAliases(version)

  const entries = selected.map((node) => {
    const names: Record<string, string> = {}
    const stats: Record<string, string[]> = {}
    for (const [language, locale] of LOCALES) {
      const localize = (value: string) => translations.normalizeDisplayTags(
        translations.translateGameText(normalizeText(value), language),
      ).trim()
      names[locale] = localize(node.name) || normalizeText(node.name)
      stats[locale] = (node.stats || []).map(localize).filter(Boolean)
    }
    const aliases = aliasesById.get(node.id) || []
    return {
      id: node.id,
      type: node.type,
      ...(node.ascendancyName ? { ascendancy: node.ascendancyName } : {}),
      name: names,
      ...(aliases.length ? { aliases } : {}),
      stats,
    }
  })

  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    treeVersion: version,
    source: {
      path: `data/tree-web-${version}.json`,
      sha256: createHash('sha256').update(treeRaw).digest('hex'),
      upstream: 'PathOfBuilding-PoE2 TreeData',
    },
    entryCount: entries.length,
    ambiguousNameCount: ambiguous,
    entries,
  }
  const outputPath = path.join(DATA_DIR, 'poe2-passive-modifiers.json')
  await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8')
  console.log(`[ok] PoB passive modifiers: ${entries.length} entries (${ambiguous} ambiguous names skipped) -> ${outputPath}`)
}

await main()
