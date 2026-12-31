import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LuaFactory } from 'wasmoon'
import { decodeBuildCode } from '@/engine/buildCode'
import { applyBrowserCompatibility } from '@/engine/pobLuaBrowserCompatibility'
import {
  calculateAttributeProbeBatchWithLuaEngine,
  calculateWithLuaEngine,
  inspectEquipmentWithLuaEngine,
  installBuildHelpers,
  installHostCompatibility,
  rankSkillsWithLuaEngine,
  type PobLuaManifest,
} from '@/engine/pobLuaRuntime'

const rootDir = fileURLToPath(new URL('../..', import.meta.url))
const fixturePath = resolve(rootDir, 'builds/0.4_风暴编织者.build')
const luaBundleDir = resolve(rootDir, 'public/pob-lua')
const projectLuaBundleDir = resolve(rootDir, 'public/superpoe-lua')
const wasmPath = resolve(rootDir, 'node_modules/wasmoon/dist/glue.wasm')

let luaFactory: LuaFactory
let luaWasm: Awaited<ReturnType<LuaFactory['getLuaModule']>>
let lua: Awaited<ReturnType<LuaFactory['createEngine']>>

beforeAll(async () => {
  const manifest = JSON.parse(
    readFileSync(resolve(luaBundleDir, 'manifest.json'), 'utf8'),
  ) as PobLuaManifest

  luaFactory = new LuaFactory(wasmPath)
  luaWasm = await luaFactory.getLuaModule()

  for (const entry of manifest.files) {
    if (!entry.path.endsWith('.lua')) continue
    luaFactory.mountFileSync(
      luaWasm,
      `/${entry.path}`,
      applyBrowserCompatibility(entry.path, readFileSync(resolve(luaBundleDir, entry.path), 'utf8')),
    )
  }
  const projectManifest = JSON.parse(
    readFileSync(resolve(projectLuaBundleDir, 'manifest.json'), 'utf8'),
  ) as PobLuaManifest
  for (const entry of projectManifest.files) {
    if (!entry.path.endsWith('.lua')) continue
    luaFactory.mountFileSync(
      luaWasm,
      `/superpoe-lua/${entry.path}`,
      readFileSync(resolve(projectLuaBundleDir, entry.path), 'utf8'),
    )
  }
  luaFactory.mountFileSync(luaWasm, '/manifest.xml', '<PoBVersion><Version number="browser"/></PoBVersion>')

  lua = await luaFactory.createEngine()
  installHostCompatibility(lua)
  lua.doStringSync('print = function(...) end')
  lua.doFileSync('/HeadlessWrapper.lua')
  installBuildHelpers(lua)
}, 30000)

afterAll(() => {
  lua?.global.close()
})

describe('PoB Lua front-end runtime', () => {
  it('loads the project equipment bridge from its separate Lua bundle', () => {
    expect(lua.doStringSync('return type(require("EquipmentDifference").compare)')).toBe('function')
  })

  it('formats integral floats like the LuaJIT runtime used by desktop PoB2', () => {
    expect(lua.doStringSync('return tostring(90.0)')).toBe('90')
    expect(lua.doStringSync('return tostring(90.25)')).toBe('90.25')
  })

  it('accepts unique mana flask bases in Flask 2 by their Mana subtype', () => {
    lua.global.set('__testAnemicFlaskRaw', ['Rarity: UNIQUE', 'Cradle of Blood', 'Anemic Flask', 'Implicits: 0'].join('\n'))
    try {
      expect(lua.doStringSync(`
        local item = new("Item"):Item(__testAnemicFlaskRaw)
        return build.itemsTab:IsItemValidForSlot(item, "Flask 2")
      `)).toBe(true)
      expect(lua.doStringSync(`
        local item = new("Item"):Item(__testAnemicFlaskRaw)
        return build.itemsTab:IsItemValidForSlot(item, "Flask 1")
      `)).toBe(false)
    } finally {
      lua.doStringSync('__testAnemicFlaskRaw = nil')
    }
  })

  it('parses equipment semantics and distinguishes local modifiers', () => {
    const ring = [
      'Rarity: RARE',
      'Test Circle',
      'Ruby Ring',
      'Implicits: 0',
      '+30 to maximum Life',
      'Fire Resistance is +44%',
    ].join('\n')
    const weapon = [
      'Rarity: RARE',
      'Test Cry',
      'Sinister Quarterstaff',
      'Implicits: 0',
      '25% increased Attack Speed',
      '+3 to Level of all Attack Skills',
    ].join('\n')

    const result = inspectEquipmentWithLuaEngine(lua, [ring, weapon])

    expect(result.errors).toEqual({})
    expect(result.results).toHaveLength(2)
    const ringMods = result.results[0]?.lines.flatMap((line) => line.modifiers) || []
    expect(ringMods).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Life', type: 'BASE', value: 30, scope: 'global' }),
      expect.objectContaining({ name: 'FireResist', type: 'BASE', value: 44, scope: 'global' }),
    ]))
    const weaponMods = result.results[1]?.lines.flatMap((line) => line.modifiers) || []
    expect(weaponMods).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Speed', type: 'INC', value: 25, scope: 'local' }),
      expect.objectContaining({ type: 'BASE', value: 3, scope: 'global' }),
    ]))
  }, 30000)

  it('parses extra Runic Ward from maximum Life and Mana', () => {
    const gainWard = 'Gain 5% of maximum Life as Extra maximum Runic Ward'
    const gainWardFromMana = 'Gain 5% of maximum Mana as Extra maximum Runic Ward'
    const raw = [
      'Rarity: RARE', 'Test Ring', 'Ruby Ring', 'Implicits: 1',
      `{enchant}{rune}${gainWard}`, gainWardFromMana,
    ].join('\n')

    const result = inspectEquipmentWithLuaEngine(lua, [raw])

    expect(result.errors).toEqual({})
    expect(result.results[0]?.lines).toEqual(expect.arrayContaining([
      expect.objectContaining({
        text: gainWard,
        group: 'rune',
        parsed: true,
        modifiers: [expect.objectContaining({
          name: 'LifeGainAsWard', type: 'BASE', scope: 'global', value: 5,
        })],
      }),
      expect.objectContaining({
        text: gainWardFromMana,
        parsed: true,
        modifiers: [expect.objectContaining({
          name: 'ManaGainAsWard', type: 'BASE', scope: 'global', value: 5,
        })],
      }),
    ]))
  })

  it('keeps the Fox Idol itself and a Rune conditional under the Other Idols modifier', () => {
    const chest = [
      'Rarity: UNIQUE', 'Morior Invictus', 'Grand Regalia', 'Sockets: S S',
      'Rune: Fox Idol', 'Rune: Rune of Foundations', 'Implicits: 3',
      '{enchant}{rune}Bonded: +20 to maximum Life',
      '{enchant}{rune}Bonded: +5% to Quality of all Skills',
      '{enchant}{rune}Other Idols socketed in this item gain the benefits of their Bonded modifiers',
    ].join('\n')
    lua.global.set('__testBondedChest', chest)
    try {
      expect(lua.doStringSync(`
        local function qualityOf(mods)
          for _, mod in ipairs(mods) do
            if mod.name == "GemProperty" and mod.type == "LIST" then
              return mod.value and mod.value.value
            end
          end
        end
        local item = new("Item"):Item(__testBondedChest)
        assert(item.socketedIdolsUseBondedModifiers)
        assert(not qualityOf(item:GetActiveModListForSlotNum(1, false)))
        return qualityOf(item:GetActiveModListForSlotNum(1, true))
      `)).toBe(5)
      expect(lua.doStringSync(`
        local function lifeOf(mods)
          local total = 0
          for _, mod in ipairs(mods) do
            if mod.name == "Life" and mod.type == "BASE" then total = total + mod.value end
          end
          return total
        end
        local item = new("Item"):Item(__testBondedChest)
        local activeModList = item:GetActiveModListForSlotNum(1, false)
        return lifeOf(activeModList)
      `)).toBe(0)
      expect(lua.doStringSync(`
        local function lifeOf(mods)
          local total = 0
          for _, mod in ipairs(mods) do
            if mod.name == "Life" and mod.type == "BASE" then total = total + mod.value end
          end
          return total
        end
        local item = new("Item"):Item(__testBondedChest)
        local activeModList = item:GetActiveModListForSlotNum(1, true)
        return lifeOf(activeModList)
      `)).toBe(20)
      expect(lua.doStringSync(`
        local item = new("Item"):Item((__testBondedChest:gsub("Rune: Fox Idol", "Rune: None")))
        local activeModList = item:GetActiveModListForSlotNum(1, false)
        local count = 0
        for _, mod in ipairs(activeModList) do
          if mod.name == "GemProperty" and mod.type == "LIST" then count = count + 1 end
        end
        return count
      `)).toBe(0)
    } finally {
      lua.doStringSync('__testBondedChest = nil')
    }
  })

  it('calculates local armour values without introducing decimal modifier text', () => {
    lua.global.set('__testArmourItemRaw', [
      'Rarity: RARE',
      'Hate Hold',
      'Runeforged Grand Bracers',
      'Item Level: 83',
      'Quality: +20%',
      'Implicits: 0',
      '+166 to Evasion Rating',
      '90% increased Evasion Rating',
      '40% increased Evasion Rating',
    ].join('\n'))

    const evasion = lua.doStringSync(`
      local item = new("Item"):Item(__testArmourItemRaw)
      return item.armourData and item.armourData.Evasion
    `)

    expect(evasion).toBe(759)
  })

  it('unwraps minion, companion and ally equipment modifiers with recipients', () => {
    const summonItem = [
      'Rarity: RARE',
      'Test Circle',
      'Ruby Ring',
      'Implicits: 0',
      'Minions deal 10% increased Damage',
      'Companions deal 12% increased Damage',
      'Allies in your Presence Gain 20% of Damage as Extra Chaos Damage',
      'Allies in your Presence deal 1 to 15 added Attack Lightning Damage',
      'You and Allies in your Presence have 12% increased Attack Speed',
    ].join('\n')

    const result = inspectEquipmentWithLuaEngine(lua, [summonItem])
    const modifiers = result.results[0]?.lines.flatMap((line) => line.modifiers) || []

    expect(result.errors).toEqual({})
    expect(modifiers).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Damage', type: 'INC', value: 10, recipient: 'minion', wrapper: 'MinionModifier' }),
      expect.objectContaining({ name: 'Damage', type: 'INC', value: 12, recipient: 'companion', wrapper: 'MinionModifier' }),
      expect.objectContaining({ name: 'DamageGainAsChaos', type: 'BASE', value: 20, recipient: 'ally', wrapper: 'ExtraAura' }),
      expect.objectContaining({ name: 'LightningMin', type: 'BASE', value: 1, recipient: 'ally', wrapper: 'ExtraAura' }),
      expect.objectContaining({ name: 'LightningMax', type: 'BASE', value: 15, recipient: 'ally', wrapper: 'ExtraAura' }),
      expect.objectContaining({ name: 'Speed', type: 'INC', value: 12, recipient: 'player-and-allies', wrapper: 'ExtraAura' }),
    ]))
  }, 30000)

  it('extracts and scopes attack, spell, elemental, projectile, melee and minion skill levels', () => {
    const skillItem = [
      'Rarity: RARE',
      'Test Level',
      'Ruby Ring',
      'Implicits: 0',
      '+3 to Level of all Attack Skills',
      '+3 to Level of all Melee Skills',
      '+2 to Level of all Projectile Skills',
      '+2 to Level of all Spell Skills',
      '+2 to Level of all Cold Skills',
      '+1 to Level of all Fire Skills',
      '+1 to Level of all Lightning Skills',
      '+1 to Level of all Chaos Skills',
      '+2 to Level of all Physical Skills',
      '+2 to Level of all Minion Skills',
    ].join('\n')

    const result = inspectEquipmentWithLuaEngine(lua, [skillItem])
    const modifiers = result.results[0]?.lines.flatMap((line) => line.modifiers) || []
    const skillLevels = modifiers.filter((modifier) => modifier.name === 'SkillLevel')
    const keywordOf = (modifier: (typeof skillLevels)[number]) => modifier.tags.find((tag) => tag.type === 'SkillLevel')?.keyword

    expect(result.errors).toEqual({})
    expect(skillLevels.map(keywordOf)).toEqual(expect.arrayContaining([
      'attack', 'melee', 'projectile', 'spell', 'cold', 'fire', 'lightning', 'chaos', 'physical', 'minion',
    ]))
    expect(skillLevels).toHaveLength(10)
    expect(skillLevels).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 3, recipient: 'player', wrapper: 'GemProperty' }),
      expect.objectContaining({ value: 2, recipient: 'minion', wrapper: 'GemProperty' }),
    ]))
  }, 30000)

  it('recovers skill groups after an unsupported tree in the same runtime', () => {
    const xml = readFileSync(resolve(rootDir, 'scripts/spec/fixtures/stormweaver.xml'), 'utf8')
    const failed = calculateWithLuaEngine(lua, xml.replace(/treeVersion="[^"]*"/, 'treeVersion="unsupported_test"'))
    expect(failed.success).toBe(false)
    expect(failed.error).toContain('unsupported_test')
    const result = calculateWithLuaEngine(lua, xml)
    expect(result.success, result.error).toBe(true)
    expect(result.data?.SkillGroups?.groups.length).toBeGreaterThan(0)
  }, 30000)

  it.skipIf(!existsSync(fixturePath))('calculates the Stormweaver import-code fixture', () => {
    const code = readFileSync(fixturePath, 'utf8').trim()
    const decoded = decodeBuildCode(code)

    const result = calculateWithLuaEngine(lua, decoded.xml)

    expect(result.success, result.error).toBe(true)
    expect(result.data).toBeDefined()
    expect(result.data?.CharacterLevel).toBe(100)
    expect(result.data?.ClassName).toBe('Sorceress')
    expect(result.data?.AscendClassName).toBe('Stormweaver')
    expect(result.data?.allocatedNodes).toBeGreaterThan(100)
    expect(result.data?.Str).toBeGreaterThan(70)
    expect(result.data?.Dex).toBeGreaterThan(70)
    expect(result.data?.Int).toBeGreaterThan(200)
    expect(result.data?.Life).toBeGreaterThan(1400)
    expect(result.data?.Mana).toBeGreaterThan(1800)
    expect(result.data?.EnergyShield).toBeGreaterThan(1800)
    expect(result.data?.Spirit).toBeDefined()
    expect(result.data?.PhysicalDamageReduction).toBeDefined()
    expect(result.data?.DeflectionRating).toBeDefined()
    expect(result.data?.DeflectChance).toBeDefined()
    expect(result.data?.DeflectEffect).toBeDefined()
    expect(result.data?.EffectiveBlockChance).toBeDefined()
    expect(result.data?.EffectiveMovementSpeedMod).toBeDefined()
    expect(result.data?.FireResistTotal).toBeDefined()
    expect(result.data?.ColdResistTotal).toBeDefined()
    expect(result.data?.LightningResistTotal).toBeDefined()
    expect(result.data?.ChaosResistTotal).toBeDefined()
      expect(result.data?.PowerStats?.FullDPS).toBeDefined()
      expect(result.data?.PowerStats?.TotalEHP).toBeDefined()
      expect(result.data?.PowerStats?.EnergyShieldLeechRate).toBeDefined()
      expect(result.data?.PowerStats?.MeleeAvoidChance).toBeDefined()
      expect(result.data?.PowerStats?.SpellAvoidChance).toBeDefined()
      expect(result.data?.PowerStats?.ProjectileAvoidChance).toBeDefined()
      expect(result.data?.PowerStats?.BleedChance).toBeDefined()
      expect(result.data?.PowerStats?.FreezeChance).toBeDefined()
      expect(result.data?.PowerStats?.IgniteChance).toBeDefined()
      expect(result.data?.PowerStats?.ShockChance).toBeDefined()
      expect(result.data?.PowerStats?.EffectiveLootRarityMod).toBeDefined()
      expect(result.data?.SkillLevel).toBeGreaterThan(0)
      const typedDamage = (result.data?.SkillDetails?.damageTypes || []).filter((entry) => entry.type !== 'all' && Number.isFinite(entry.finalAverage))
      expect(typedDamage.every((entry) => Number.isFinite(entry.stages?.baseMin)
        && Number.isFinite(entry.stages?.summedMin)
        && Number.isFinite(entry.stages?.moreStageMin)
        && Number.isFinite(entry.stages?.effectiveAverage))).toBe(true)
    const virtualModifier = calculateWithLuaEngine(lua, decoded.xml, {
      configOverrides: { customMods: '+100 to maximum Life' },
    })
    expect(virtualModifier.success, virtualModifier.error).toBe(true)
    expect(virtualModifier.data?.Life).toBeGreaterThan(result.data?.Life || 0)
    expect(['attack', 'spell', 'other']).toContain(result.data?.SkillDetails?.skillType)

    const batch = calculateAttributeProbeBatchWithLuaEngine(lua, {
      code: 'stormweaver-fixture',
      xml: decoded.xml,
      jobs: [
        {
          id: 'life',
          characterOnly: true,
          configOverrides: { customMods: '+100 to maximum Life' },
        },
        {
          id: 'damage',
          calcMode: 'EFFECTIVE',
          configOverrides: { customMods: '+1% increased Damage' },
        },
      ],
    })
    expect(batch.success, batch.error).toBe(true)
    const lifeEntry = batch.data?.find((entry) => entry.id === 'life')
    expect(lifeEntry?.success, lifeEntry?.error).toBe(true)
    expect(lifeEntry?.data?.Life).toBeCloseTo(virtualModifier.data?.Life || 0, 8)
    expect(lifeEntry?.data?.PowerStats?.TotalEHP).toBeDefined()
    const damageEntry = batch.data?.find((entry) => entry.id === 'damage')
    expect(damageEntry?.success, damageEntry?.error).toBe(true)
    const directDamage = calculateWithLuaEngine(lua, decoded.xml, {
      calcMode: 'EFFECTIVE',
      configOverrides: { customMods: '+1% increased Damage' },
    })
    expect(damageEntry?.data?.FullDPS).toBeCloseTo(directDamage.data?.FullDPS || 0, 8)
    expect(damageEntry?.data?.TotalDPS).toBeCloseTo(directDamage.data?.TotalDPS || 0, 8)

    if (result.data?.SkillDetails?.skillType === 'spell') {
      expect(result.data.SkillDetails.skillDamage?.length).toBeGreaterThan(0)
      expect(result.data.SkillDetails.weaponDamage).toEqual([])
    } else if (result.data?.SkillDetails?.skillType === 'attack') {
      expect(result.data.SkillDetails.skillDamage).toEqual([])
    }

    const ranking = rankSkillsWithLuaEngine(lua, decoded.xml, ['1'])
    expect(ranking.success, ranking.error).toBe(true)
    expect(ranking.data).toHaveLength(1)
    expect(ranking.data?.map((entry) => entry.groupId)).toEqual(['xml:1:1'])
    expect(ranking.data?.every((entry) => Number.isFinite(entry.dps))).toBe(true)

    const minionXml = decoded.xml.replace(
      /<Skill mainActiveSkillCalcs="1"[\s\S]*?<\/Skill>/,
      '<Skill mainActiveSkillCalcs="1" includeInFullDPS="nil" enabled="true" mainActiveSkill="1">\n'
        + '<Gem level="20" skillId="SummonSkeletalSnipersPlayer" enabled="true" enableGlobal2="false" enableGlobal1="true" '
        + 'gemId="Metadata/Items/Gems/SkillGemSkeletalSniper" nameSpec="Skeletal Sniper" variantId="SkeletalSniper" quality="0" count="1"/>\n'
        + '</Skill>',
    )
    const minionResult = calculateWithLuaEngine(lua, minionXml, { skillGroupId: '1', actor: 'auto' })
    expect(minionResult.success, minionResult.error).toBe(true)
    expect(minionResult.data?.SkillDetails).toEqual(expect.objectContaining({
      actor: 'minion',
      hasMinion: true,
      playerHasDamage: false,
      minionHasDamage: true,
      minionName: 'Skeletal Sniper',
    }))
    expect(minionResult.data?.SkillDetails?.minionSkills?.length).toBeGreaterThan(1)
    expect(minionResult.data?.SkillDetails?.totalDps).toBeGreaterThan(0)

    const alternateMinionSkill = calculateWithLuaEngine(lua, minionXml, {
      skillGroupId: '1',
      actor: 'minion',
      minionSkillIndex: 2,
    })
    expect(alternateMinionSkill.success, alternateMinionSkill.error).toBe(true)
    expect(alternateMinionSkill.data?.SkillDetails?.minionSkillIndex).toBe(2)
  }, 30000)
})
