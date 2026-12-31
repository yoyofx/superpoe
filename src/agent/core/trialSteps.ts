import type { TrialStep } from '../../types/agentProject.js'
import type { EquipmentLibraryEntry } from '../../types/market.js'
import type { AgentBuildSnapshot } from '../../types/agent.js'
import type { TreeData } from '../../types/tree.js'
import {parseSkillsXml} from '../../engine/skills.js'
import { fitsEquipmentLibrarySlot } from '../../engine/equipmentLibrarySlot.js'
import { revise, type Mode } from './lab.js'

export function gemIdentity(xml:string,groupId:string,index:number){
 const gem=parseSkillsXml(xml).groups.find(g=>g.id===groupId)?.gems[index-1]
 return gem?.skillId||gem?.gemId||gem?.name
}
export function applyTrialSteps(
  build: AgentBuildSnapshot,
  steps: TrialStep[],
  tree: TreeData | undefined,
  items: ReadonlyMap<string, EquipmentLibraryEntry>,
) {
  if (!steps.length || steps.length > 32) throw new Error('方案操作数量无效')
  let xml = build.xml,
    mode: Mode = 'COMBAT'
  const path: string[] = [],
    changes: string[] = []
  for (const step of steps) {
    switch (step.kind) {
      case 'mode':
        mode = step.mode
        changes.push(mode)
        break
      case 'tree': {
        if(step.version&&step.version!==tree?.version.version)throw new Error('天赋树版本变化，请重新选择节点')
        const result = revise(xml, step, tree)
        xml = result.xml
        path.push(...result.path)
        changes.push('天赋 +' + result.path.length + ' / -' + step.refunds.length)
        break
      }
      case 'gem':
        if(step.skill&&gemIdentity(xml,step.groupId,step.index)!==step.skill)throw new Error('技能组位置发生变化，请重新选择宝石')
        xml = revise(xml, { gem: step }).xml
        changes.push(step.groupId + ' #' + step.index + (step.enabled ? ' 启用' : ' 停用'))
        break
      case 'offer': {
        const slot=build.slots?.find(s=>s.name===step.slot)
        if(!slot||!step.raw||step.raw.length>16000||!/^Rarity:/i.test(step.raw)) throw Error('报价快照已不可用，请重新搜索')
        xml=revise(xml,{item:{slot:slot.name,set:slot.itemSetId,raw:step.raw}}).xml
        changes.push(step.slot+' · '+step.name+'（历史试穿）')
        break
      }
      case 'item': {
        const entry = items.get(step.id),
          slot = build.slots?.find((s) => s.name === step.slot)
        if (
          !entry ||
          !slot ||
          entry.archived ||
          !entry.item.raw ||
          entry.updatedAt !== step.updatedAt ||
          /^Jewel /i.test(slot.name) ||
          !fitsEquipmentLibrarySlot(entry, slot.name)
        )
          throw new Error('候选装备已变化或不适用于该槽位')
        xml = revise(xml, { item: { raw: entry.item.raw, set: slot.itemSetId, slot: slot.name } }).xml
        changes.push(slot.name + ' · ' + (entry.view.name || entry.view.baseType))
        break
      }
      default:
        throw new Error('未知操作')
    }
  }
  return { xml, mode, path, changes }
}
