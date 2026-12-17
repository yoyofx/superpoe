import { cleanup, effect, host, signal } from 'nsh'
import lookup from '@editor-icons'
import { resolveItemIcon, resolveItemIconName } from '@/engine/itemIcons'
import { resolveSkillIcon } from '@/engine/skillIcons'
import type { BuildGem } from '@/engine/skills'
import type { EquipmentItem } from '@/types/equipment'
import type { EquipmentSocketContent } from './equipmentDetailData'

const equipment = { lookup: { ...lookup.skills, ...lookup.equipment } }
const skills = { lookup: lookup.skills }

export const itemIconId = (item?: EquipmentItem) => item && resolveItemIcon(item, equipment)
export const socketIconId = (content: EquipmentSocketContent) => content.item
  ? itemIconId(content.item) : content.name ? resolveItemIconName(content.name, equipment) : undefined
export const gemIconId = (gem?: BuildGem) => gem && resolveSkillIcon(gem, skills)

// Scope the decoded URLs to the mounted panel. Editing a gem or switching a
// support should not read all the unchanged icons again.
export function editorIcons(visible: () => (string | undefined)[]) {
  const images = signal<Record<string, string>>({})
  let previous: Record<string, string> = {}
  effect(() => {
    const keys = new Set(visible().filter((key): key is string => !!key && /^\d+$/.test(key)))
    const keep: Record<string, string> = {}
    const missing: string[] = []
    for (const id of keys) {
      if (previous[id]) keep[id] = previous[id]
      else missing.push(id)
    }
    previous = keep
    images.set(keep)
    let disposed = false
    cleanup(() => { disposed = true })
    async function load() {
      for (let i = 0; i < missing.length; i += 32) {
        const batch = await host.call<Record<string, string>>('build.editorIcons', { ids: missing.slice(i, i + 32) })
        if (disposed) return
        previous = { ...previous, ...batch }
        images.set(previous)
      }
    }
    void load().catch(() => { /* Item names remain visible if an icon is unavailable. */ })
  })
  return (id?: string) => images()[id ?? '']
}
