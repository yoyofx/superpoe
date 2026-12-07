import { decodeCodeToXml } from '@/engine/buildCode'
import { getPobXmlDirectChildren, parsePobXml } from '@/engine/pobXmlAst'
import { resolveTreeAscendancy, resolveTreeClass, type TreeClassCatalog } from '@/engine/treeClassResolution'

export interface BuildSearchDetails {
  version: string
  names: string[]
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
  const tree = getPobXmlDirectChildren(root, 'Tree')[0]
  const specs = tree ? getPobXmlDirectChildren(tree, 'Spec') : []
  const index = Number.parseInt(tree?.attrib.activeSpec ?? '1', 10) - 1
  const spec = (specs[index] ?? specs[0])?.attrib ?? {}
  // A legacy single-spec build may only have names in its Build header. With
  // several specs that header can describe a different spec than the active one.
  const build = (specs.length <= 1 ? getPobXmlDirectChildren(root, 'Build')[0]?.attrib : undefined) ?? {}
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
  return { version, names }
}
