import { decodeCodeToXml } from '@/engine/buildCode'
import { getPobXmlDirectChildren, parsePobXml, type PobXmlElement } from '@/engine/pobXmlAst'
import { resolveTreeAscendancy, resolveTreeClass, type TreeClassCatalog } from '@/engine/treeClassResolution'

export const BUILD_CENTER_PAGE_SIZE = 8

export function buildCenterNavigation(page: number, menu: string, total: number, targetPage = page) {
  const pages = Math.max(1, Math.ceil(total / BUILD_CENTER_PAGE_SIZE))
  const nextPage = Math.max(1, Math.min(targetPage, pages))
  return { page: nextPage, pages, menu: nextPage === page ? menu : '' }
}

export interface BuildSearchDetails {
  version: string
  names: string[]
  className?: string
  ascendancyName?: string
  level?: number
  passiveCount?: number
}

export function matchesCharacterName(names: readonly string[], query: string, translate: (name: string) => string): boolean {
  const needle = query.trim().toLowerCase()
  return !needle || names.some(name => name.toLowerCase().includes(needle)
    || translate(name).toLowerCase().includes(needle))
}

export async function readBuildSearchDetails(
  code: string | null,
  loadClassCatalog: (version: string) => Promise<TreeClassCatalog | undefined>,
): Promise<BuildSearchDetails | null> {
  if (!code) return null
  let root
  try {
    root = parsePobXml(decodeCodeToXml(code, 30_000_000)).root
  } catch {
    // A bad legacy payload does not prevent name, realm or tag searches.
    return null
  }
  return readCharacterDetails(root, loadClassCatalog)
}

export async function readCharacterDetails(
  root: PobXmlElement,
  loadClassCatalog: (version: string) => Promise<TreeClassCatalog | undefined>,
): Promise<BuildSearchDetails> {
  const tree = getPobXmlDirectChildren(root, 'Tree')[0]
  const specs = tree ? getPobXmlDirectChildren(tree, 'Spec') : []
  const index = Number.parseInt(tree?.attrib.activeSpec ?? '1', 10) - 1
  const spec = (specs[index] ?? specs[0])?.attrib ?? {}
  // A legacy single-spec build may only have names in its Build header. With
  // several specs that header can describe a different spec than the active one.
  const buildHeader = getPobXmlDirectChildren(root, 'Build')[0]?.attrib ?? {}
  const build = specs.length <= 1 ? buildHeader : {}
  const version = spec.treeVersion?.length <= 16 && /^\d+_\d+$/.test(spec.treeVersion) ? spec.treeVersion : ''
  const catalog = await loadClassCatalog(version)
  const player = catalog ? resolveTreeClass({ constants: catalog }, spec)?.[1] : undefined
  const ascendancyId = resolveTreeAscendancy(player, spec)
  const ascendancy = player?.ascendancies.find(asc => (asc.id || asc.name) === ascendancyId)
  const classNames = player ? [player.name, player.displayName] : [spec.className || build.className]
  const noAscendancy = spec.ascendClassId === '0' || spec.ascendClassId === 'nil'
  const ascendancyNames = ascendancy ? [ascendancy.name, ascendancy.displayName]
    : [spec.ascendClassName || (noAscendancy ? undefined : build.ascendClassName)]
  const names = [...classNames, ...ascendancyNames].filter((name): name is string => Boolean(name))
  const result: BuildSearchDetails = { version, names }
  const className = [player?.displayName, player?.name, spec.className, build.className]
    .map(value => value?.trim()).find(Boolean)
  const ascendancyName = [ascendancy?.displayName, ascendancy?.name,
    ...(noAscendancy ? [] : [spec.ascendClassName, build.ascendClassName])]
    .map(value => value?.trim()).find(Boolean)
  const level = Number(buildHeader.level)
  if (className) result.className = className
  if (ascendancyName) result.ascendancyName = ascendancyName
  if (Number.isSafeInteger(level) && level > 0) result.level = level
  if (spec.nodes !== undefined) result.passiveCount = spec.nodes.split(',').map(id => id.trim()).filter(Boolean).length
  return result
}
