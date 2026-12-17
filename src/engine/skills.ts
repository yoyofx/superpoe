import { XMLParser } from 'fast-xml-parser'
import { decodeCodeToXml } from './buildCode.js'
import type { PobBuildObject } from './pobBuildObject.js'
import type { RuntimeSkillGem, RuntimeSkillGroup } from '../types/calc.js'

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value == null) return []
  return Array.isArray(value) ? value : [value]
}

export function normalizeGemValue(key: 'level' | 'quality', value: number): number {
  const rounded = Math.round(value)
  return key === 'level' ? Math.min(40, Math.max(1, rounded)) : Math.min(100, Math.max(0, rounded))
}

export type BuildGem = RuntimeSkillGem
export type BuildSkillGroup = RuntimeSkillGroup

export interface BuildSkillSet {
  id: string
  title: string
}

export interface BuildSkills {
  activeSkillSetId: string
  skillSets: BuildSkillSet[]
  activeGroupId: string
  groups: BuildSkillGroup[]
}

export function parseSkillsXml(xml: string): BuildSkills {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    parseAttributeValue: false,
  })
  const build = parser.parse(xml)?.PathOfBuilding2
  const skills = build?.Skills
  if (!skills) return { activeSkillSetId: '', skillSets: [], activeGroupId: '', groups: [] }
  const sets = asArray<Record<string, unknown>>(skills.SkillSet as Record<string, unknown> | Record<string, unknown>[] | undefined)
  const activeId = String(skills.activeSkillSet ?? sets[0]?.id ?? '')
  const activeSet = sets.find((set) => String(set.id ?? '') === activeId) || sets[0]
  const skillSets = sets.map((set, index) => ({
    id: String(set.id ?? index + 1),
    title: String(set.title ?? set.name ?? `Skill Set ${index + 1}`),
  }))
  const rawGroups = asArray<Record<string, unknown>>(activeSet?.Skill as Record<string, unknown> | Record<string, unknown>[] | undefined).map((skill, index) => {
    const gems = asArray<Record<string, unknown>>(skill.Gem as Record<string, unknown> | Record<string, unknown>[] | undefined).map((gem) => ({
      name: String(gem.nameSpec ?? gem.skillId ?? 'Unknown skill').replace(/&apos;/g, "'"),
      skillId: String(gem.skillId ?? ''),
      gemId: String(gem.gemId ?? ''),
      variantId: String(gem.variantId ?? ''),
      level: Number(gem.level ?? 1),
      quality: Number(gem.quality ?? 0),
      enabled: String(gem.enabled ?? 'true') === 'true',
    }))
    const weaponSets = [1, 2, 3].filter((set) => String(skill[`set${set}`] ?? 'true') !== 'false')
    return {
      id: `xml:${activeId}:${index + 1}`,
      xmlIndex: index + 1,
      skillSetId: activeId,
      editable: true,
      editableGemIndexes: gems.map((_, gemIndex) => gemIndex),
      xmlGemCount: gems.length,
      enabled: String(skill.enabled ?? 'true') === 'true',
      includeInFullDps: String(skill.includeInFullDPS ?? '') === 'true',
      source: skill.source == null ? undefined : String(skill.source),
      slot: skill.slot == null ? undefined : String(skill.slot),
      label: skill.label == null ? undefined : String(skill.label),
      weaponSets,
      gems,
      activeSkills: [],
      mainActiveSkill: Number(skill.mainActiveSkill ?? 1),
      mainActiveSkillCalcs: Number(skill.mainActiveSkillCalcs ?? 1),
      removed: String(skill.removed ?? '') === 'true',
    }
  })
  const groups = rawGroups
    .filter((group) => !group.removed && group.gems.length > 0)
    .map(({ removed: _removed, ...group }) => group)
  const requestedMainIndex = Number(build?.Build?.mainSocketGroup ?? 1)
  const rawMainGroup = rawGroups[requestedMainIndex - 1]
  const activeGroupId = rawMainGroup && !rawMainGroup.removed && rawMainGroup.gems.length > 0
    ? rawMainGroup.id
    : groups[0]?.id ?? ''
  return { activeSkillSetId: activeId, skillSets, activeGroupId, groups }
}

export function parseSkillsObject(object: PobBuildObject): BuildSkills {
  return parseSkillsXml(object.toXml())
}

export function parseSkillsCode(code: string): BuildSkills {
  return parseSkillsXml(decodeCodeToXml(code))
}
