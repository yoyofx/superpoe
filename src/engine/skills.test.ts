import { describe, expect, it } from 'vitest'
import { parseSkillsXml } from '@/engine/skills'

describe('parseSkillsXml', () => {
  it('keeps skill gems separate from equipment sockets', () => {
    const result = parseSkillsXml(`<?xml version="1.0"?><PathOfBuilding2><Build mainSocketGroup="1"/><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true"><Gem nameSpec="Spark" skillId="SparkPlayer" level="20" quality="20"/><Gem nameSpec="Pierce" skillId="SupportPierce" level="1" quality="0"/></Skill></SkillSet></Skills></PathOfBuilding2>`)
    expect(result.activeGroupId).toBe('xml:1:1')
    expect(result.groups).toHaveLength(1)
    expect(result.groups[0].id).toBe('xml:1:1')
    expect(result.groups[0].xmlIndex).toBe(1)
    expect(result.groups[0].editable).toBe(true)
    expect(result.groups[0].gems.map((gem) => gem.name)).toEqual(['Spark', 'Pierce'])
  })

  it('exposes all SkillSets while parsing only the active set groups', () => {
    const result = parseSkillsXml(`<?xml version="1.0"?><PathOfBuilding2><Build mainSocketGroup="1"/><Skills activeSkillSet="2"><SkillSet id="1" title="Mapping"><Skill><Gem nameSpec="Spark" skillId="SparkPlayer"/></Skill></SkillSet><SkillSet id="2" title="Boss"><Skill><Gem nameSpec="Comet" skillId="CometPlayer"/></Skill></SkillSet></Skills></PathOfBuilding2>`)

    expect(result.skillSets).toEqual([
      { id: '1', title: 'Mapping' },
      { id: '2', title: 'Boss' },
    ])
    expect(result.activeSkillSetId).toBe('2')
    expect(result.groups[0].id).toBe('xml:2:1')
    expect(result.groups[0].gems[0]?.name).toBe('Comet')
  })

  it('skips removed skills while preserving original XML indices and main group mapping', () => {
    const result = parseSkillsXml(`<?xml version="1.0"?><PathOfBuilding2><Build mainSocketGroup="3"/><Skills activeSkillSet="1"><SkillSet id="1"><Skill enabled="true"><Gem nameSpec="Spark" skillId="SparkPlayer"/></Skill><Skill enabled="true" removed="true"><Gem nameSpec="Removed" skillId="RemovedSkill"/></Skill><Skill enabled="true" includeInFullDPS="true"><Gem nameSpec="Comet" skillId="CometPlayer"/></Skill></SkillSet></Skills></PathOfBuilding2>`)

    expect(result.groups.map((group) => group.id)).toEqual(['xml:1:1', 'xml:1:3'])
    expect(result.groups.map((group) => group.xmlIndex)).toEqual([1, 3])
    expect(result.groups.map((group) => group.editableGemIndexes)).toEqual([[0], [0]])
    expect(result.groups[1]?.includeInFullDps).toBe(true)
    expect(result.activeGroupId).toBe('xml:1:3')
  })
})
