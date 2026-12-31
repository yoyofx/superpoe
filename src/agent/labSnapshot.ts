import type { AgentBuildSnapshot } from '@/types/agent'
import { parseEquipmentXml } from '@/engine/equipment'
import { encodeXmlToCode, getBuildActiveWeaponSet } from '@/engine/buildCode'
import { prepareSavedBuildContent, useTreeStore } from '@/store/treeStore'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import { readTree } from './core/lab'

export async function temporaryBuild(code: string, name = '临时构筑'): Promise<AgentBuildSnapshot> {
  code = code.trim()
  if (!/^[a-zA-Z0-9_+/-]+={0,2}$/.test(code) || code.length > 1000000) throw new Error('请粘贴有效的 PoB 构筑码')
  const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (s) => s.charCodeAt(0))
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  const decoder = new TextDecoder()
  let xml = '',
    size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 10000000) throw new Error('构筑内容过大')
      xml += decoder.decode(value, { stream: true })
    }
    xml += decoder.decode()
  } finally {
    await reader.cancel()
  }
  if (!/^\s*(?:<\?xml[^>]*>\s*)?<PathOfBuilding2[\s>]/.test(xml)) throw new Error('需要 PoB2 构筑码')
  const state = readTree(xml)
  const weaponSet = getBuildActiveWeaponSet(code)
  const slots = readSlots(xml, weaponSet)
  const chosen = new Set([...state.nodes, ...(state.weaponSet1Nodes || []), ...(state.weaponSet2Nodes || [])])
  const tree = await treeFor(xml).catch(() => undefined)
  const nodes =
    tree &&
    Object.values(tree.nodes)
      .filter((n) => n.name)
      .map((n) => ({ id: String(n.id), name: n.name, allocated: chosen.has(String(n.id)) }))
  return { name, xml, slots, nodes, contextId: crypto.randomUUID(), weaponSet, revision: 0, configOverrides: {} }
}
export function readSlots(xml: string, weaponSet: 1 | 2) {
  const equipment = parseEquipmentXml(xml)
  const set = equipment?.itemSets.find((s) => s.id === equipment.activeItemSetId) || equipment?.itemSets[0]
  return set?.slots
    .filter((s) => (/^Weapon [12]( Swap)?$/.test(s.name) ? s.name.endsWith(' Swap') === (weaponSet === 2) : s.active))
    .map((s) => {
      const item = equipment?.itemsById[s.itemId]
      return {
        name: s.name,
        itemId: s.itemId,
        itemSetId: set.id,
        itemName: item?.name || item?.baseType || '',
        raw: item?.raw || '',
      }
    })
}
export async function treeFor(xml: string) {
  const { treeVersion } = readTree(xml)
  if (!/^\d+_\d+$/.test(treeVersion)) throw new Error('树版本不受支持')
  const current = useTreeStore.getState().treeData
  if (current?.version.version === treeVersion) return current
  const result = await fetch('/data/tree-web-' + treeVersion + '.json')
  if (!result.ok || result.headers.get("content-type")?.includes("text/html")) throw new Error('缺少对应版本天赋树')
  const tree = parseTreeDataResource(await result.json(), treeVersion)
  if (tree.version.version !== treeVersion) throw new Error('天赋树版本不匹配')
  return tree
}
export function validateCopyName(name: string) {
  const key = name.trim().normalize('NFKC').toLowerCase()
  if (!key || name.length > 100) throw new Error('请输入 1 至 100 字的副本名称')
  if (useTreeStore.getState().savedBuilds.some((b) => b.name.trim().normalize('NFKC').toLowerCase() === key))
    throw new Error('构筑名称已存在，请更换名称')
}
export async function saveLabCopy(xml: string, name: string, id: string, build: AgentBuildSnapshot, check: () => void) {
  const content = await prepareSavedBuildContent(encodeXmlToCode(xml)).catch(error=>{
    if(error instanceof SyntaxError)throw Error('无法载入所需的天赋树，请保留方案文件并检查版本')
    throw error
  })
  const store = useTreeStore.getState()
  const previous=store.savedBuilds.find(s=>s.id===id)
  if(previous)throw Error('该方案已保存为「'+previous.name+'」，请在我的构筑中查看')
  check()
  validateCopyName(name)
  const date = new Date().toISOString()
  const origin = store.savedBuilds.find((b) => b.id === build.buildId)
  const savedBuilds = [
    {
      ...content,
      id,
      name,
      source: 'pob' as const,
      realm: origin?.realm || store.buildRealm,
      calculationProfiles: origin?.calculationProfiles,
      activeCalculationProfileId: origin?.activeCalculationProfileId,
      createdAt: date,
      updatedAt: date,
    },
    ...store.savedBuilds,
  ]
  localStorage.setItem('pob2-saved-builds', JSON.stringify(savedBuilds))
  useTreeStore.setState({ savedBuilds })
}
