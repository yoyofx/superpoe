import { describe, expect, it } from 'vitest'
import { encodeXmlToCode } from '@/engine/buildCode'
import { parseEquipmentObject } from '@/engine/equipment'
import { getActivePaperDollSlots } from '@/engine/paperDollLayout'
import { fromLibrary, fromPobCode, fromRemotePob, fromSpoe, serializeBuild } from '../../native/nsh-preview/ui/builds'

const xml = `<PathOfBuilding2>
  <Build level="1" className="Witch"/>
  <Tree activeSpec="1"><Spec treeVersion="1_0" classId="0" ascendClassId="0" nodes=""/></Tree>
  <Items activeItemSet="1" weaponSet="2" useSecondWeaponSet="false">
    <Item id="1">Rarity: NORMAL
First Wand</Item>
    <Item id="2">Rarity: NORMAL
Second Wand</Item>
    <Item id="15">Rarity: UNIQUE
Cradle of Blood
Anemic Flask</Item>
    <ItemSet id="1" weaponSet="2" useSecondWeaponSet="false">
      <Slot name="Weapon 1" itemId="1"/>
      <Slot name="Weapon 1 Swap" itemId="2"/>
      <Slot name="Flask 2" itemId="0"/>
    </ItemSet>
  </Items>
</PathOfBuilding2>`

describe('NSH equipment import', () => {
  it.each(['pob', 'wegame'] as const)('preserves weapon sets and mana flask through %s import and save', async source => {
    const code = encodeXmlToCode(xml)
    const build = source === 'pob'
      ? fromPobCode(code, 'Example', 'global')
      : fromRemotePob(code, 'Example', 'wegame', 'https://example.com/build')
    const imported = parseEquipmentObject(build.session.object)!
    expect(imported.itemSets[0]).toMatchObject({ weaponSet: 2, useSecondWeaponSet: true })
    expect(imported.itemSets[0].slots.find(slot => slot.name === 'Flask 2')?.itemId).toBe('15')
    expect(getActivePaperDollSlots(2).some(slot => slot.slotName === 'Weapon 1 Swap')).toBe(true)

    build.session.apply({ type: 'set-equipment-selection', itemSetId: '1', useSecondWeaponSet: false, section: 'items' })
    const { content, record } = await serializeBuild(build, 'Example', build.metadata.realm)
    for (const restored of [await fromSpoe(content), fromLibrary(record)]) {
      const equipment = parseEquipmentObject(restored.session.object)!
      expect(equipment.itemSets[0]).toMatchObject({ weaponSet: 1, useSecondWeaponSet: false })
      expect(equipment.itemSets[0].slots.find(slot => slot.name === 'Flask 2')?.itemId).toBe('15')
      expect(equipment.itemSets[0].slots.find(slot => slot.name === 'Weapon 1 Swap')?.itemId).toBe('2')
      expect(restored.session.object.toXml()).toContain('weaponSet="1"')
    }
  })
})
