import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { LuaFactory } from 'wasmoon'
import { buildMarketStatScopeData, type MarketStatScopeData, type PobScopeSource } from '../src/engine/marketStatScope.js'
import { buildSupplementalUniqueLines } from '../src/engine/marketUniqueSupplement.js'

interface TradeStatGroup { entries?: Array<{ id?: string; text?: string }> }

/** Evaluate trusted, bundled PoB data as Lua rather than guessing its table syntax. */
export async function loadMarketStatScopes(dataRoot: string, descriptors: Array<[string, string]>,
  localizers: Array<(name: string) => string> = [], uniqueCatalogFile?: string): Promise<MarketStatScopeData> {
  const lua = await new LuaFactory().createEngine({ functionTimeout: 15000 })
  const read = (file: string) => readFileSync(path.join(dataRoot, file), 'utf8').replace(/^\uFEFF/, '')
  const pobRoot = path.resolve(dataRoot, '..')
  const readPob = (file: string) => readFileSync(path.join(pobRoot, file), 'utf8').replace(/^\uFEFF/, '')
  try {
    lua.doStringSync(`scopeBases = {}; scopeBaseVariants = {}; scopeMods = {}; scopeUniques = {}
      scopeBaseSink = setmetatable({}, {__index = scopeBases, __newindex = function(_, id, base)
        local name = base.name or id
        scopeBases[name] = base
        scopeBaseVariants[name] = scopeBaseVariants[name] or {}
        table.insert(scopeBaseVariants[name], base)
      end})`)
    for (const file of readdirSync(path.join(dataRoot, 'Bases')).filter((name) => name.endsWith('.lua')).sort()) {
      // PoB 0.25 returns a loader keyed by metadata ID; older chunks populate the sink directly.
      lua.doStringSync(`local loadBases = (function(...)\n${read('Bases/' + file)}\nend)(scopeBaseSink)
        if type(loadBases) == 'function' then loadBases(scopeBaseSink) end`)
    }
    for (const file of ['ModItem', 'ModJewel', 'ModFlask', 'ModCharm', 'ModItemExclusive']) {
      lua.doStringSync(`scopeMods[${JSON.stringify(file)}] = (function()\n${read(file + '.lua')}\nend)()`)
    }
    lua.doStringSync(`scopeModVeiled = (function()\n${read('ModVeiled.lua')}\nend)()`)

    lua.doStringSync(readPob('GameVersions.lua'))
    lua.doStringSync(`
      function copyTable(tbl, noRecurse)
        local copy = {}
        for key, value in pairs(tbl) do
          copy[key] = type(value) == 'table' and not noRecurse and copyTable(value) or value
        end
        return copy
      end
      bit = {
        band = function(a, b) return a & b end,
        bor = function(a, b) return a | b end,
        bxor = function(a, b) return a ~ b end,
        bnot = function(a) return ~a end,
      }
      function isValueInArray(tbl, val)
        for index, value in ipairs(tbl) do
          if value == val then return index end
        end
      end`)
    lua.doStringSync(read('Global.lua'))
    lua.doStringSync('scopeSkills = {}')
    const skillModules = ['act_dex', 'act_int', 'act_str', 'minion', 'other', 'spectre', 'sup_dex', 'sup_int', 'sup_str']
    for (const file of skillModules) {
      lua.doStringSync(`(function()\n${read('Skills/' + file + '.lua')}\nend)()(scopeSkills,
        function(...) return {} end, function(...) return {} end, function(...) return {} end)`)
    }
    lua.doStringSync(`scopeGemEffects = {}
      for id, effect in pairs(scopeSkills) do
        scopeGemEffects[id] = { support = effect.support, hidden = effect.hidden,
          fromItem = effect.fromItem, fromTree = effect.fromTree }
      end
      scopeSkills = nil
      scopeGems = (function()\n${read('Gems.lua')}\nend)()
      for _, gem in pairs(scopeGems) do
        gem.grantedEffect = scopeGemEffects[gem.grantedEffectId] or {}
      end`)

    const moduleData = readPob('Modules/Data.lua')
    const keystones = moduleData.match(/data\.keystones\s*=\s*(\{[\s\S]*?\n\})/)?.[1] || '{}'
    lua.doStringSync(`scopeKeystones = ${keystones}`)
    const latestTreeVersion = String(lua.doStringSync('return latestTreeVersion'))
    const treeFile = path.join(pobRoot, 'TreeData', latestTreeVersion, 'tree.lua')
    lua.doStringSync(existsSync(treeFile)
      ? `scopeTree = (function()\n${readFileSync(treeFile, 'utf8').replace(/^\uFEFF/, '')}\nend)()`
      : 'scopeTree = { nodes = {} }')
    // Some tree display names differ from the internal string ID that the
    // official trade options still use (for example Trarthan Ingenuity).
    // Derive aliases from the bundled tree instead of hardcoding item names.
    lua.doStringSync(`scopeTreeNameAliases = {}
      for _, node in pairs(scopeTree.nodes or {}) do
        if node.isKeystone and node.name then
          local stringId = tostring(node.stringId or '')
          local suffix = stringId:match('^passive_keystone_(.+)$') or stringId:match('^keystone_(.+)$')
          if suffix then
            suffix = suffix:gsub('_+$', '')
            local words = {}
            for word in suffix:gmatch('[^_]+') do
              words[#words + 1] = word:sub(1, 1):upper() .. word:sub(2)
            end
            local alias = table.concat(words, ' ')
            if alias ~= '' and alias ~= node.name then scopeTreeNameAliases[node.name] = alias end
          end
        end
      end`)
    lua.doStringSync(existsSync(path.join(dataRoot, 'TradeSiteStats.lua'))
      ? `scopeTradeStats = (function()\n${read('TradeSiteStats.lua')}\nend)()`
      : 'scopeTradeStats = {}')
    // PoB 1.0 trees no longer carry the PoE1 oil recipe marker that
    // Generated.lua uses to select Megalomaniac variants. Restore it only for
    // notables that the official catalog exposes as "Allocates ..." options.
    const suppliedAllocates = descriptors.flatMap(([, text]) => {
      const name = /^Allocates (.+)$/.exec(text.trim())?.[1]
      return name && !name.includes('#') ? [name] : []
    })
    lua.doStringSync(`scopeAllocatable = {}
      local hasTradeStats = #(scopeTradeStats or {}) > 0
      for _, group in ipairs(scopeTradeStats or {}) do
        for _, entry in ipairs(group.entries or {}) do
          local name = tostring(entry.text or ''):match('^Allocates (.+)$')
          if name and not name:find('#', 1, true) then scopeAllocatable[name] = true end
        end
      end
      if not hasTradeStats then
        for _, name in ipairs({ ${suppliedAllocates.map((name) => JSON.stringify(name)).join(', ')} }) do
          scopeAllocatable[name] = true
        end
      end
      scopeTree.nodes = scopeTree.nodes or {}
      local foundAllocatable = {}
      for _, node in pairs(scopeTree.nodes or {}) do
        if node.isNotable == true and not node.ascendancyName and node.name and scopeAllocatable[node.name] then
          node.recipe = node.recipe or { 'scope' }
          foundAllocatable[node.name] = true
        end
      end
      local virtualNodeId = -1
      for name in pairs(scopeAllocatable) do
        if not foundAllocatable[name] then
          scopeTree.nodes[virtualNodeId] = { name = name, isNotable = true, recipe = { 'scope' } }
          virtualNodeId = virtualNodeId - 1
        end
      end`)

    for (const file of readdirSync(path.join(dataRoot, 'Uniques')).filter((name) => name.endsWith('.lua')).sort()) {
      lua.doStringSync(`for _, raw in ipairs((function()\n${read('Uniques/' + file)}\nend)()) do table.insert(scopeUniques, raw) end`)
    }
    lua.doStringSync(`for _, raw in ipairs((function()\n${read('Uniques/Special/race.lua')}\nend)()) do table.insert(scopeUniques, raw) end`)
    lua.doStringSync(`data = {
        uniques = {},
        itemMods = { Exclusive = scopeMods.ModItemExclusive, Jewel = scopeMods.ModJewel },
        gems = scopeGems,
        keystones = scopeKeystones,
      }
      LoadModule = function(name)
        if name == 'Data/ModVeiled' then return scopeModVeiled end
        if name == 'TreeData/' .. latestTreeVersion .. '/tree.lua' then return scopeTree end
        error('Unsupported scope module: ' .. tostring(name))
      end
      (function()\n${read('Uniques/Special/Generated.lua')}\nend)()
      for _, raw in ipairs(data.uniques.generated or {}) do table.insert(scopeUniques, raw) end
      data.uniques.new = {}
      (function()\n${read('Uniques/Special/New.lua')}\nend)()
      for _, raw in ipairs(data.uniques.new or {}) do table.insert(scopeUniques, raw) end`)
    // The bundled deterministic-key patch uses table.sort after dkjson's _ENV
    // guard. Capture table locally for Lua 5.4 without modifying bundled files.
    const json = 'local table = table\n' + readFileSync(path.join(dataRoot, '..', 'dkjson.lua'), 'utf8')
    const encoded = lua.doStringSync(`local json = (function()\n${json}\nend)()
      local out = { bases = scopeBases, baseVariants = scopeBaseVariants, uniques = scopeUniques, mods = {}, exclusive = {}, tradeStats = scopeTradeStats, treeNameAliases = scopeTreeNameAliases }
      for file, mods in pairs(scopeMods) do
        local rows = {}
        for id, mod in pairs(mods) do
          local hashes, lines, descriptions = setmetatable({}, {__jsontype='array'}), setmetatable({}, {__jsontype='array'}), setmetatable({}, {__jsontype='array'})
          for hash, text in pairs(mod.tradeHashes or {}) do
            table.insert(hashes, tostring(hash)); table.insert(descriptions, { tostring(hash), text })
          end
          for _, line in ipairs(mod) do table.insert(lines, line) end
          table.insert(rows, { id=tostring(id), group=mod.group, level=mod.level, statOrder=mod.statOrder, affix=mod.affix,
            type=mod.type, weightKey=mod.weightKey, weightVal=mod.weightVal,
            weightMultiplierKey=mod.weightMultiplierKey, weightMultiplierVal=mod.weightMultiplierVal, hashes=hashes, lines=lines, descriptions=descriptions })
        end
        if file == 'ModItemExclusive' then out.exclusive = rows else out.mods[file] = rows end
      end
      return json.encode(out)`)
    const parsed = JSON.parse(encoded) as PobScopeSource & {
      tradeStats?: TradeStatGroup[]
      treeNameAliases?: Record<string, string>
    }
    const supplementalCatalog = uniqueCatalogFile || path.resolve(dataRoot, '../../data/poe2db-unique-catalog.json')
    let supplementalUniques: string[] = []
    if (existsSync(supplementalCatalog)) {
      try {
        supplementalUniques = buildSupplementalUniqueLines(
          JSON.parse(readFileSync(supplementalCatalog, 'utf8').replace(/^\uFEFF/, '')),
          parsed.uniques.map((unique) => unique.split(/\r?\n/, 1)[0]),
        )
      } catch {
        // A missing or older supplemental catalog must not disable PoB scopes.
      }
    }
    const source: PobScopeSource = {
      bases: parsed.bases, baseVariants: parsed.baseVariants, mods: parsed.mods,
      exclusive: parsed.exclusive, uniques: [...parsed.uniques, ...supplementalUniques],
    }
    const tradeDescriptors = (parsed.tradeStats || []).flatMap((group) =>
      (group.entries || []).flatMap((entry) => entry.id && entry.text ? [[entry.id, entry.text] as [string, string]] : []))
    const tradeIds = new Set(tradeDescriptors.map(([id]) => id))
    const optionBase = (id: string) => /^((?:explicit|implicit|fractured|crafted|desecrated|rune|enchant)\.stat_\d+)\|\d+$/.exec(id)?.[1]
    const tradeOptionBases = new Set(tradeDescriptors.flatMap(([id]) => {
      const base = optionBase(id)
      return base ? [base] : []
    }))
    const supplemental = descriptors.filter(([id]) => {
      if (tradeIds.has(id)) return false
      const base = optionBase(id)
      return !base || !tradeOptionBases.has(base)
    })
    const normalizeDescriptor = (text: string) => text.trim().toLocaleLowerCase().replace(/\s+/g, ' ')
    const tradeByText = new Map<string, Array<[string, string]>>()
    for (const entry of tradeDescriptors) {
      const key = normalizeDescriptor(entry[1])
      const values = tradeByText.get(key) || []
      values.push(entry)
      tradeByText.set(key, values)
    }
    const aliasDescriptors = Object.entries(parsed.treeNameAliases || {}).flatMap(([displayName, internalName]) => {
      const displayKey = normalizeDescriptor(displayName)
      const internalKey = normalizeDescriptor(internalName)
      if (!displayKey || !internalKey || displayKey === internalKey || tradeByText.has(displayKey)) return []
      const matches = tradeByText.get(internalKey) || []
      return matches.length === 1 && /\|\d+$/.test(matches[0][0])
        ? [[matches[0][0], displayName] as [string, string]]
        : []
    })
    return buildMarketStatScopeData(source, [...aliasDescriptors, ...tradeDescriptors, ...supplemental], localizers)
  } finally { lua.global.close() }
}
