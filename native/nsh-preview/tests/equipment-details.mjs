import assert from 'node:assert/strict'
import test from 'node:test'
import { parseEquipmentItemRaw } from '../../../src/engine/equipment.ts'
import { compactSocketLayout, equipmentProperties, equipmentSocketContents, formatEquipmentDifference } from '../ui/equipmentDetailData.ts'

const helmet = parseEquipmentItemRaw([
  'Rarity: UNIQUE', 'The Vertex', 'Tribal Mask', 'Item Level: 83', 'Quality: 20',
  'Sockets: S J', 'Rune: Idol of Eeshta', 'LevelReq: 50', 'Implicits: 0',
  'Has no Attribute Requirements',
].join('\n'), '1')
const jewel = parseEquipmentItemRaw('Rarity: RARE\nTest Jewel\nDiamond\nImplicits: 0', '2')
const set = {
  id: '1', title: 'Main', useSecondWeaponSet: false,
  slots: [
    { name: 'Helmet', itemId: '1', active: true },
    { name: 'Helmet Jewel Socket 1', itemId: '2', active: true },
  ],
}

test('item properties use the shared base calculation and respect no attribute requirements', () => {
  const properties = equipmentProperties(helmet)
  assert.equal(properties.base?.type, 'Helmet')
  assert.ok(properties.stats.some(stat => stat.key === 'evasion'))
  assert.ok(properties.stats.some(stat => stat.key === 'energyShield'))
  assert.deepEqual(properties.requirements, {})
  assert.equal(properties.noRequirements, true)
  const ordinary = equipmentProperties({ ...helmet, modifiers: [] })
  assert.ok(ordinary.requirements.dex > 0)
  assert.ok(ordinary.requirements.int > 0)
})

test('socket contents include runes, socketed jewels and unoccupied slots', () => {
  assert.deepEqual(equipmentSocketContents(helmet, set, { 1: helmet, 2: jewel }, 'Helmet').map(entry => entry.name), ['Idol of Eeshta', 'Test Jewel'])
  assert.deepEqual(equipmentSocketContents(helmet, set, { 1: helmet }, 'Helmet').map(entry => entry.name), ['Idol of Eeshta', ''])
  assert.deepEqual(equipmentSocketContents({ ...helmet, runes: ['Test Jewel'] }, set, { 1: helmet, 2: jewel }, 'Helmet').map(entry => entry.name), ['Test Jewel', ''])
  assert.deepEqual(equipmentSocketContents(helmet, set, { 1: helmet, 2: jewel }, 'Boots').map(entry => entry.name), ['Idol of Eeshta', ''])
})

test('difference values keep PoB signs, units and precision', () => {
  assert.equal(formatEquipmentDifference({ displayDelta: -3.25, format: '.1f%%', percent: -12.35 }, 'en'), '-3.3% (-12.4%)')
  assert.equal(formatEquipmentDifference({ displayDelta: 1500, format: 'd' }, 'en'), '+1,500')
})

test('paper doll socket overlay forms centered pairs and fits narrow slots', () => {
  const content = ['rune', 'jewel', 'empty']
  const result = compactSocketLayout(content, 55, 50, 0.4)
  assert.deepEqual(result.rows, [['rune', 'jewel'], ['empty']])
  assert.equal(result.gap, 4)
  assert.ok(result.size > 0)
  assert.ok(result.size * 2 + result.gap <= 55)
  assert.ok(result.size * 2 + result.gap <= 50)
  const narrow = compactSocketLayout(content, 18, 32, 0.1)
  assert.ok(narrow.size * 2 + narrow.gap <= 18)
  assert.ok(narrow.size * 2 + narrow.gap <= 32)
  const single = compactSocketLayout(['rune'], 30, 30, 0.4)
  assert.deepEqual(single.rows, [['rune']])
  assert.ok(single.size <= 30)
  assert.deepEqual(compactSocketLayout([], 30, 30, 0.4), { rows: [], size: 0, gap: 0 })
})
