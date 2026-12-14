import { clonePobXmlNode, getPobXmlDirectChildren, parsePobXml, serializePobXml, type PobXmlElement } from '@/engine/pobXmlAst'

export type ConfigSetEdit =
  | { type: 'create'; title: string; duplicate: boolean }
  | { type: 'rename'; title: string }
  | { type: 'delete' }
  | { type: 'restore' }

function configAndSets(root: PobXmlElement): { config: PobXmlElement; sets: PobXmlElement[] } {
  const configs = getPobXmlDirectChildren(root, 'Config')
  if (configs.length > 1) throw new Error('PoB XML contains multiple Config sections')
  const config = configs[0] || { kind: 'element' as const, elem: 'Config', attrib: {}, children: [] }
  if (!configs.length) root.children.push(config)
  let sets = getPobXmlDirectChildren(config, 'ConfigSet')
  if (!sets.length) {
    const legacy = config.children.filter(node => node.kind === 'element' && ['Input', 'Placeholder', 'CustomModifierBlock'].includes(node.elem))
    config.children = config.children.filter(node => !legacy.includes(node))
    const initial: PobXmlElement = { kind: 'element', elem: 'ConfigSet', attrib: { id: '1', title: 'Default' }, children: legacy }
    config.children.push(initial)
    config.attrib.activeConfigSet = '1'
    sets = [initial]
  }
  const ids = new Set<string>()
  for (const set of sets) {
    const id = set.attrib.id
    if (!/^\d+$/.test(id || '') || Number(id) < 1 || !Number.isSafeInteger(Number(id)) || ids.has(String(Number(id)))) {
      throw new Error('Invalid or duplicate configuration set ID')
    }
    ids.add(String(Number(id)))
  }
  return { config, sets }
}

function activeSet(config: PobXmlElement, sets: PobXmlElement[]): PobXmlElement {
  return sets.find(set => Number(set.attrib.id) === (Number(config.attrib.activeConfigSet) || 1)) || sets[0]
}

function safeTitle(title: string): string {
  const value = title.trim()
  if (!value || value.length > 48) throw new Error('Configuration name must contain 1–48 characters')
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function editConfigSets(xml: string, importedXml: string, edit: ConfigSetEdit): string {
  const document = parsePobXml(xml)
  const { config, sets } = configAndSets(document.root)
  const active = activeSet(config, sets)
  const imported = configAndSets(parsePobXml(importedXml).root)
  const baseline = imported.sets.find(set => Number(set.attrib.id) === Number(active.attrib.id))
    || activeSet(imported.config, imported.sets)

  if (edit.type === 'create') {
    const maxId = Math.max(...[...sets, ...imported.sets].map(set => Number(set.attrib.id)))
    if (maxId >= Number.MAX_SAFE_INTEGER) throw new Error('No configuration set IDs available')
    const copy = clonePobXmlNode(edit.duplicate ? active : activeSet(imported.config, imported.sets)) as PobXmlElement
    copy.attrib.id = String(maxId + 1)
    copy.attrib.title = safeTitle(edit.title)
    config.children.push(copy)
    config.attrib.activeConfigSet = copy.attrib.id
  } else if (edit.type === 'rename') {
    active.attrib.title = safeTitle(edit.title)
  } else if (edit.type === 'delete') {
    if (sets.length <= 1) throw new Error('The last configuration set cannot be deleted')
    config.children.splice(config.children.indexOf(active), 1)
    config.attrib.activeConfigSet = sets.find(set => set !== active)!.attrib.id
  } else {
    const originalInputs = getPobXmlDirectChildren(baseline, 'Input').map(clonePobXmlNode)
    const firstInput = active.children.findIndex(node => node.kind === 'element' && node.elem === 'Input')
    const remaining = active.children.filter(node => node.kind !== 'element' || node.elem !== 'Input')
    const index = firstInput < 0 ? remaining.length : Math.min(firstInput, remaining.length)
    remaining.splice(index, 0, ...originalInputs)
    active.children = remaining
  }
  return serializePobXml(document)
}
