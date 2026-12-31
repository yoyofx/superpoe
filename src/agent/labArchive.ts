import type { LabDraft } from './Lab'
import type { AgentBuildSnapshot } from '@/types/agent'
import { readTree, skillChoices } from './core/lab'
import { readSlots } from './labSnapshot'
import { digest } from '../knowledge/inputs'

const MAX = 32 * 1024 * 1024
const text = (v: unknown, n = 200) => typeof v === 'string' && v.length <= n
const strings = (v: unknown) => Array.isArray(v) && v.length <= 10000 && v.every((s) => text(s))
function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new Error('方案文件不完整或格式不受支持')
}
type Saved = {
  format: 1
  name: string
  weaponSet: 1 | 2
  config: AgentBuildSnapshot['configOverrides']
  profile?: string
  draft: Omit<LabDraft, 'requestIds'>
}

function validate(s: Saved) {
  requireValid(s?.format === 1 && text(s.name) && [1, 2].includes(s.weaponSet) && (!s.profile || text(s.profile)))
  requireValid(
    s.config &&
      typeof s.config === 'object' &&
      !Array.isArray(s.config) &&
      Object.entries(s.config).every(
        ([k, v]) =>
          !['constructor', '__proto__', 'prototype'].includes(k) &&
          text(k) &&
          (text(v, 2000) || typeof v === 'boolean' || Number.isFinite(v)),
      ),
  )
  const d = s.draft
  requireValid(
    Array.isArray(d?.versions) &&
      d.versions.length > 0 &&
      d.versions.length <= 128 &&
      ['COMBAT', 'UNBUFFED'].includes(d.mode) &&
      text(d.group),
  )
  const known = new Set<string>()
  let tree = ''
  for (const v of d.versions) {
    requireValid(v && text(v.id) && !!v.id && !known.has(v.id) && text(v.label, 4096) && strings(v.path))
    requireValid(known.size ? !!v.parent && known.has(v.parent) : v.id === 'base' && !v.parent)
    requireValid(
      text(v.xml, 10000000) &&
        /^\s*(?:<\?xml[^>]*>\s*)?<PathOfBuilding2[\s>]/.test(v.xml) &&
        !/<!(DOCTYPE|ENTITY)/i.test(v.xml),
    )
    const current = readTree(v.xml).treeVersion
    requireValid(/^\d+_\d+$/.test(current) && (!tree || tree === current))
    tree = current
    known.add(v.id)
  }
  requireValid(known.has(d.id) && Array.isArray(d.slides) && d.slides.length <= 250)
  const pages = new Set<string>()
  for (const page of d.slides) {
    requireValid(
      page &&
        text(page.id) &&
        !pages.has(page.id) &&
        known.has(page.version ?? 'base') &&
        text(page.title, 1000) &&
        text(page.body, 50000) &&
        text(page.notes, 50000),
    )
    pages.add(page.id)
    const p = page.image
    if (!p) continue
    requireValid(
      ['equipment', 'tree', 'skills'].includes(p.kind) &&
        (p.kind !== 'skills' || (strings(p.groups) && p.groups!.length > 0 && p.groups!.length <= 4)) &&
        (!p.nodes || strings(p.nodes)) &&
        (!p.slots || strings(p.slots)) &&
        (!p.caption || text(p.caption, 2000)),
    )
    if (p.padding !== undefined && (!Number.isFinite(p.padding) || p.padding < 20 || p.padding > 300))
      throw new Error('图片边距无效')
    if (p.hideMarks !== undefined && typeof p.hideMarks !== 'boolean') throw new Error('标注状态无效')
    if (p.marks)
      requireValid(
        Array.isArray(p.marks) &&
          p.marks.length <= 100 &&
          p.marks.every((m) => m && text(m.label, 500) && text(m.anchor)),
      )
  }
}
export async function archiveLab(build: AgentBuildSnapshot, draft: LabDraft) {
  const { versions, id, slides, group, mode } = draft
  const saved: Saved = {
    format: 1,
    name: build.name,
    weaponSet: build.weaponSet,
    config: build.configOverrides,
    profile: build.profileName,
    draft: { versions, id, slides, group, mode },
  }
  validate(saved)
  const raw = JSON.stringify(saved)
  const data = new Blob([await digest(raw), '\n', raw])
  if (data.size > MAX) throw new Error('方案超过 32 MiB，请精简后保存')
  return new Response(data.stream().pipeThrough(new CompressionStream('gzip'))).blob()
}
export async function openLabArchive(file: Blob) {
  requireValid(file.size <= MAX)
  const reader = file.stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let content = '',
    bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      requireValid(bytes <= MAX)
      content += decoder.decode(value, { stream: true })
    }
    content += decoder.decode()
  } finally {
    await reader.cancel()
  }
  const raw = content.slice(65)
  requireValid(content[64] === '\n' && (await digest(raw)) === content.slice(0, 64))
  const saved: Saved = JSON.parse(raw)
  validate(saved)
  const { name, weaponSet, config, profile, draft } = saved
  const xml = draft.versions[0].xml
  const build: AgentBuildSnapshot = {
    name,
    weaponSet,
    xml,
    configOverrides: config,
    profileName: profile,
    revision: 0,
    contextId: crypto.randomUUID(),
    slots: readSlots(xml, weaponSet),
    canUpdate: false,
  }
  const group = skillChoices(xml, weaponSet).some((c) => c.id === draft.group) ? draft.group : ''
  return { build, draft: { ...draft, group, requestIds: new Map<string, string>() } as LabDraft }
}
