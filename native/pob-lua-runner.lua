local debugLogging = os.getenv("SUPERPOE_LUA_DEBUG") == "1"
print = function(...)
	if not debugLogging then return end
	local values = {}
	for index = 1, select("#", ...) do
		values[index] = tostring(select(index, ...))
	end
	io.stderr:write(table.concat(values, "\t"), "\n")
	io.stderr:flush()
end

local bundlePath = arg[1]
if not bundlePath or bundlePath == "" then
	error("PoB Lua bundle path is required")
end
local projectLuaBundlePath = arg[2]
if not projectLuaBundlePath or projectLuaBundlePath == "" then
	error("SuperPoE Lua bundle path is required")
end

local separator = package.config:sub(1, 1)
local function join(left, right)
	if left:sub(-1) == separator then return left .. right end
	return left .. separator .. right
end

package.path = table.concat({
	join(bundlePath, "?.lua"),
	join(bundlePath, "?" .. separator .. "init.lua"),
	join(bundlePath, "Classes" .. separator .. "?.lua"),
	join(bundlePath, "Modules" .. separator .. "?.lua"),
	join(bundlePath, "Data" .. separator .. "?.lua"),
	join(projectLuaBundlePath, "?.lua"),
	join(projectLuaBundlePath, "?" .. separator .. "init.lua"),
	package.path,
}, ";")

if jit and jit.off then jit.off() end

-- SimpleGraphic embeds this module in the original PoB2 desktop runtime.
-- Calculations only require the string-compatible surface used by Common.lua.
local utf8lib = {
	len = function(value) return #value end,
	sub = string.sub,
	gsub = string.gsub,
	find = string.find,
	match = string.match,
	reverse = string.reverse,
	next = function(value, index, offset)
		index = index or 0
		offset = offset or 1
		local nextIndex = index + offset
		if nextIndex < 1 or nextIndex > #value + 1 then return nil end
		return nextIndex
	end,
}
package.loaded["lua-utf8"] = utf8lib
_G.utf8 = utf8lib

local json = require("dkjson")
local equipmentDifference = require("EquipmentDifference")
local attributeProbeBatch = require("AttributeProbeBatch")
local equipmentDifferenceSessions = {}

local ok, loadError = pcall(dofile, join(bundlePath, "HeadlessWrapper.lua"))
if not ok then error("PoB initialization failed: " .. tostring(loadError)) end
if jit and jit.off then jit.off() end
local tradeQueryWeights = require("TradeQueryWeights")
local skillGroupRuntime = require("SkillGroupRuntime")
skillGroupRuntime.install()
require("BuildLoadRuntime").install()

local function safeNum(value)
	if value == nil then return nil end
	if type(value) ~= "number" then return value end
	if value ~= value or value == math.huge or value == -math.huge then return nil end
	return value
end

local function normalizeXml(xmlText)
	return xmlText:gsub("(<Item%f[%s>][^>]*>)(.-)(</Item>)", function(open, body, close)
		body = body:gsub(
			"(%a+) Resistance is ([%+%-]?[%d%.]+)%%",
			function(element, value)
				if element == "Fire" or element == "Cold" or element == "Lightning" or element == "Chaos" then
					return value .. "% to " .. element .. " Resistance"
				end
				return element .. " Resistance is " .. value .. "%"
			end
		)
		body = body:gsub("([%+%-]?[%d%.]+) to maximum Runic Ward", "%1 to maximum Ward")
		body = body:gsub("(%d+[%d%.]*)%% increased Runic Ward", "%1%% increased Ward")
		return open .. body .. close
	end)
end

-- Project-owned compatibility for the known WeGame item lines. The
-- upstream PoB Lua bundle remains untouched; only this runner adapts input.
if modLib and type(modLib.parseMod) == "function" and not modLib.__superpoeItemCompatibility then
	local nativeParseMod = modLib.parseMod
	modLib.parseMod = function(line, ...)
		if type(line) == "string" then
			local prefixEffect = line:match("^(%d+[%d%.]*)%% increased Effect of Prefixes$")
			if prefixEffect then
				return { modLib.createMod("LocalPrefixEffect", "INC", tonumber(prefixEffect)) }, nil
			end
			local suffixEffect = line:match("^(%d+[%d%.]*)%% increased Effect of Suffixes$")
			if suffixEffect then
				return { modLib.createMod("LocalSuffixEffect", "INC", tonumber(suffixEffect)) }, nil
			end
		end
		return nativeParseMod(line, ...)
	end
	require("ItemAffixCompatibility").install(modLib)
	modLib.__superpoeItemCompatibility = true
end

local function scalar(value)
	local valueType = type(value)
	if valueType == "string" or valueType == "number" or valueType == "boolean" then return value end
	return nil
end

local function displayNumber(value)
	value = safeNum(value)
	if value == nil then return nil end
	return tostring(value)
end

local function displayStat(key, values)
	local normalized = {}
	for _, value in ipairs(values or {}) do
		if value ~= nil and value ~= "" then table.insert(normalized, tostring(value)) end
	end
	if #normalized == 0 then return nil end
	return { key = key, values = normalized }
end

local function normalizeItem(payload)
	local raw = payload and payload.raw
	if type(raw) ~= "string" or raw == "" then
		return { success = false, error = "Empty PoB item input" }
	end
	local okItem, itemOrError = pcall(function()
		local item = new("Item")
		item:ParseRaw(raw)
		return item
	end)
	if not okItem then
		return { success = false, error = "PoB Item parse failed: " .. tostring(itemOrError) }
	end
	local item = itemOrError
	if not item or not item.baseName then
		return { success = false, error = "PoB Item base type was not recognized" }
	end
	local properties = {}
	local requirements = {}
	local armourData = item.armourData or {}
	local function addNumberProperty(key, value)
		local display = displayNumber(value)
		if display and tonumber(display) ~= 0 then table.insert(properties, displayStat(key, { display })) end
	end
	addNumberProperty("Armour", armourData.Armour)
	addNumberProperty("Evasion", armourData.Evasion)
	addNumberProperty("EnergyShield", armourData.EnergyShield)
	addNumberProperty("Ward", armourData.Ward)
	addNumberProperty("BlockChance", armourData.BlockChance)
	addNumberProperty("Spirit", item.spiritValue)
	addNumberProperty("CharmSlots", item.charmLimit)
	local weaponData = item.weaponData and item.weaponData[1]
	if weaponData then
		local function addDamageProperty(key, min, max)
			min, max = displayNumber(min), displayNumber(max)
			if min and max and tonumber(min) ~= 0 and tonumber(max) ~= 0 then
				table.insert(properties, displayStat(key, { min .. "-" .. max }))
			end
		end
		addDamageProperty("PhysicalDamage", weaponData.PhysicalMin, weaponData.PhysicalMax)
		addDamageProperty("FireDamage", weaponData.FireMin, weaponData.FireMax)
		addDamageProperty("ColdDamage", weaponData.ColdMin, weaponData.ColdMax)
		addDamageProperty("LightningDamage", weaponData.LightningMin, weaponData.LightningMax)
		addDamageProperty("ChaosDamage", weaponData.ChaosMin, weaponData.ChaosMax)
		if displayNumber(weaponData.CritChance) then table.insert(properties, displayStat("CriticalChance", { displayNumber(weaponData.CritChance) .. "%" })) end
		if displayNumber(weaponData.AttackRate) then table.insert(properties, displayStat("AttackRate", { displayNumber(weaponData.AttackRate) })) end
		if displayNumber(weaponData.range) then table.insert(properties, displayStat("WeaponRange", { displayNumber(weaponData.range) })) end
	end
	local itemRequirements = item.requirements or {}
	local function addRequirement(key, value)
		local display = displayNumber(value)
		if display and tonumber(display) ~= 0 then table.insert(requirements, displayStat(key, { display })) end
	end
	addRequirement("Level", itemRequirements.level)
	addRequirement("Strength", itemRequirements.strMod or itemRequirements.str)
	addRequirement("Dexterity", itemRequirements.dexMod or itemRequirements.dex)
	addRequirement("Intelligence", itemRequirements.intMod or itemRequirements.int)
	local modifiers = {}
	local modifierSupport = {}
	local displayOrder = 0
	local function appendModifiers(lines, group, taggedRunes)
		for _, modLine in ipairs(lines or {}) do
			local clipboardRune = false
			for _, tag in ipairs(modLine.modTags or {}) do
				if tag == "clipboard_rune" then clipboardRune = true break end
			end
			if taggedRunes ~= nil and taggedRunes ~= clipboardRune then goto continue end
			local text = StripEscapes(modLine.line or ""):gsub("^%s+", ""):gsub("%s+$", "")
			if text ~= "" then
				local supported = not modLine.extra and modLine.modList ~= nil and #modLine.modList > 0
				local sourceTags = {}
				for _, tag in ipairs({ "rune", "enchant", "fractured", "crafted", "desecrated", "mutated", "corrupted" }) do
					if modLine[tag] or (tag == "rune" and clipboardRune) then table.insert(sourceTags, tag) end
				end
				table.insert(modifiers, {
					id = group .. "-" .. displayOrder,
					displayOrder = displayOrder,
					group = group,
					sourceTags = sourceTags,
					text = text,
					unsupported = not supported,
					tradeStatIds = {},
				})
				table.insert(modifierSupport, {
					group = group,
					text = text,
					supported = supported,
				})
				displayOrder = displayOrder + 1
			end
			::continue::
		end
	end
	appendModifiers(item.runeModLines, "rune")
	appendModifiers(item.enchantModLines, "rune", true)
	appendModifiers(item.enchantModLines, "enchant", false)
	appendModifiers(item.implicitModLines, "implicit")
	appendModifiers(item.explicitModLines, "explicit")
	local itemType = item.type or (item.base and item.base.type)
	local socketParts = {}
	for line in raw:gmatch("[^\r\n]+") do
		local socketLine = line:match("^Sockets:%s*(.+)$")
		if socketLine and socketLine ~= "" then table.insert(socketParts, socketLine) end
	end
	local socketText = #socketParts > 0 and table.concat(socketParts, " ") or nil
	local socketCount = tonumber(item.itemSocketCount) or tonumber(item.jewelSocketCount) or 0
	return {
		success = true,
		item = {
			format = "pob2-item",
			raw = item:BuildRaw(),
			modifierSupport = modifierSupport,
			itemClass = itemType,
		},
		view = {
			rarity = item.rarity or "NORMAL",
			name = item.title or item.baseName,
			baseType = item.baseName,
			itemLevel = safeNum(item.itemLevel),
			quality = safeNum(item.quality),
			sockets = socketText or (socketCount > 0 and string.rep("S ", socketCount):gsub(" $", "") or nil),
			properties = properties,
			requirements = requirements,
			corrupted = item.corrupted or false,
			identified = not item.unidentified,
			normalizationKnown = true,
			itemClass = itemType,
			modifiers = modifiers,
		},
	}
end

local marketStatForms, marketStatOptions
local function getMarketPobData(payload)
	local result = { forms = {}, options = {} }
	if #payload.statHashes > 0 or #payload.optionIds > 0 then
		if not marketStatForms then
			marketStatForms = {}
			for _, entry in ipairs(require("Data.StatDescriptions.stat_descriptions")) do
				local key = tostring(HashStats(entry.stats))
				local forms = marketStatForms[key] or {}
				for _, form in ipairs(entry[1] or {}) do
					if not form.gem_quality then
						table.insert(forms, { text = form.text, limits = form.limit, rules = { unpack(form) } })
					end
				end
				marketStatForms[key] = forms
			end
		end
		for _, hash in ipairs(payload.statHashes) do result.forms[hash] = marketStatForms[hash] end
		if #payload.optionIds > 0 then
			if not marketStatOptions then
				marketStatOptions = {}
				for _, category in ipairs(LoadModule("Data/TradeSiteStats")) do
					for _, entry in ipairs(category.entries) do
						if entry.id:find("|", 1, true) then marketStatOptions[entry.id] = entry.text end
					end
				end
			end
			for _, id in ipairs(payload.optionIds) do result.options[id] = marketStatOptions[id] end
		end
	end
	if payload.socketedItemRaw then
		local item = new("Item")
		item:ParseRaw(payload.socketedItemRaw)
		if not item.base or item.itemSocketCount ~= #item.runes then
			error("PoB could not read the listing's socketed equipment")
		end
		for _, name in ipairs(item.runes) do
			if name ~= "None" and not data.itemMods.Runes[name] then return result end
		end
		-- ParseRaw only rebuilds when the input already contains rune lines.
		-- Generate those lines from the actual augments, including Bonded effects.
		item:UpdateRunes()
		result.runeLines = {}
		for _, mod in ipairs(item.runeModLines) do table.insert(result.runeLines, mod.line) end
	end
	return result
end

local function describeSupportGems(payload)
	local runtimeData = (build and build.data) or data
	if not runtimeData or not runtimeData.skills or not runtimeData.describeStats then
		return { success = false, error = "PoB skill data is unavailable" }
	end
	local entries = {}
	for _, requestGem in ipairs(payload and payload.gems or {}) do
		local skillId = type(requestGem.skillId) == "string" and requestGem.skillId or ""
		local grantedEffect = runtimeData.skills[skillId]
		local lines = {}
		local seen = {}
		if grantedEffect and grantedEffect.support then
			local level = math.max(1, math.floor(tonumber(requestGem.level) or 1))
			local quality = math.max(0, math.floor(tonumber(requestGem.quality) or 0))
			local instance = { level = level, quality = quality, actorLevel = level }
			local levelStats = grantedEffect.levels[level] or grantedEffect.levels[1] or {}
			if levelStats.manaMultiplier and levelStats.reservationMultiplier
				and levelStats.manaMultiplier == levelStats.reservationMultiplier then
				table.insert(lines, string.format("Cost & Reservation Multiplier: %d%%", levelStats.manaMultiplier + 100))
			elseif levelStats.reservationMultiplier then
				table.insert(lines, string.format("Reservation Multiplier: %d%%", levelStats.reservationMultiplier + 100))
			elseif levelStats.manaMultiplier then
				table.insert(lines, string.format("Cost Multiplier: %d%%", levelStats.manaMultiplier + 100))
			end
			if levelStats.spiritReservationFlat then
				table.insert(lines, string.format("Additional Reservation: %d Spirit", levelStats.spiritReservationFlat))
			end
			for _, statSet in ipairs(grantedEffect.statSets or {}) do
				local stats = calcLib.buildSkillInstanceStats(instance, grantedEffect, statSet, false)
				local descriptions = runtimeData.describeStats(stats, statSet.statDescriptionScope)
				for _, description in ipairs(descriptions) do
					local line = StripEscapes(description):gsub("^%s+", ""):gsub("%s+$", "")
					if line ~= "" and not seen[line] then
						seen[line] = true
						table.insert(lines, line)
					end
				end
			end
		end
		table.insert(entries, { skillId = skillId, lines = lines })
	end
	return { success = true, data = entries }
end

local function readConfigSnapshot(build)
	local configTab = build and build.configTab
	if not configTab then return nil end
	local configSet = configTab.configSets[configTab.activeConfigSetId]
	if not configSet then return nil end
	local snapshot = {
		activeConfigSetId = configTab.activeConfigSetId,
		activeConfigSetTitle = configSet.title or "Default",
		sections = {},
		options = {},
	}
	local section = "General"
	local seenSections = {}
	for _, varData in ipairs(LoadModule("Modules/ConfigOptions")) do
		if varData.section then
			section = StripEscapes(varData.section)
			if not seenSections[section] then
				seenSections[section] = true
				table.insert(snapshot.sections, section)
			end
		elseif varData.var and varData.type then
			local control = configTab.varControls[varData.var]
			local visible = true
			if control then
				local shownOk, shown = pcall(function() return control:GetProperty("shown") end)
				visible = shownOk and not not shown
			end
			local current = scalar(configSet.input[varData.var])
			local defaultValue = scalar(configTab:GetDefaultState(varData.var, type(current)))
			local option = {
				key = varData.var,
				section = section,
				type = varData.type,
				label = StripEscapes(varData.label or varData.var),
				visible = visible,
				valid = visible or current == nil or current == defaultValue,
				value = current,
				defaultValue = defaultValue,
				placeholder = scalar(configSet.placeholder[varData.var]),
			}
			if type(varData.tooltip) == "string" then option.tooltip = StripEscapes(varData.tooltip) end
			if type(varData.list) == "table" then
				option.choices = {}
				for _, choice in ipairs(varData.list) do
					local value = scalar(type(choice) == "table" and choice.val or choice)
					if value ~= nil then
						table.insert(option.choices, {
							value = value,
							label = StripEscapes(type(choice) == "table" and choice.label or tostring(choice)),
						})
					end
				end
			end
			table.insert(snapshot.options, option)
		end
	end
	return snapshot
end

local function calculate(payload)
	local xmlText = payload and payload.xml
	if type(xmlText) ~= "string" or xmlText == "" then
		return { success = false, error = "Empty XML input" }
	end

	-- PoB reports OnFrame/load errors through launch.promptMsg instead of
	-- raising them. Clear the previous request's prompt before loading the
	-- next build so one invalid build cannot poison the long-lived sidecar.
	if launch then launch.promptMsg = nil end
	local loaded, loadBuildError = pcall(loadBuildFromXML, normalizeXml(xmlText), "superpoe-build")
	if not loaded then
		local prompt = launch and launch.promptMsg
		if launch then launch.promptMsg = nil end
		if prompt then
			return { success = false, error = "Build load error: " .. tostring(prompt) }
		end
		return { success = false, error = "loadBuildFromXML failed: " .. tostring(loadBuildError) }
	end

	build = (launch and launch.main and launch.main.modes and launch.main.modes["BUILD"]) or build
	if not build then return { success = false, error = "Build object not available after load" } end
	if launch and launch.promptMsg then
		local prompt = tostring(launch.promptMsg)
		launch.promptMsg = nil
		return { success = false, error = "Build load error: " .. prompt }
	end
	local characterOnly = payload.characterOnly == true
	local calcsModule = build.calcsTab and build.calcsTab.calcs
	local dpsSocketGroups = build.skillsTab and build.skillsTab.socketGroupList or {}
	local dpsDisplayNameOriginal
	local function restoreDpsDisplayName()
		if dpsDisplayNameOriginal and calcsModule then
			calcsModule.getActiveSkillDisplayName = dpsDisplayNameOriginal
			dpsDisplayNameOriginal = nil
		end
	end
	if not characterOnly and calcsModule and calcsModule.getActiveSkillDisplayName then
		dpsDisplayNameOriginal = calcsModule.getActiveSkillDisplayName
		calcsModule.getActiveSkillDisplayName = function(activeSkill)
			local name = dpsDisplayNameOriginal(activeSkill)
			return skillGroupRuntime.markActiveSkillName(build, activeSkill, name)
		end
	end
	local requestedGroupId = payload.skillGroupId ~= nil and tostring(payload.skillGroupId) or nil
	if requestedGroupId == "" then requestedGroupId = nil end
	local requestedGroup

	local calculated, envOrError = pcall(function()
		local calcsTab = build.calcsTab
		if not calcsTab then error("calcs tab not available") end
		local hasOverrides = type(payload.configOverrides) == "table" and next(payload.configOverrides) ~= nil
		if hasOverrides and build.configTab then
			local configSet = build.configTab.configSets[build.configTab.activeConfigSetId]
			for key, value in pairs(payload.configOverrides) do configSet.input[key] = value end
			build.configTab:BuildModList()
		end
		-- Build loading already calculates the MAIN environment. The character
		-- panel only reads that output and does not need a second MAIN + CALCS pass.
		local mainSocketGroup = tonumber(build.mainSocketGroup) or 1
		if characterOnly and not hasOverrides and calcsTab.mainEnv
			and (tonumber(calcsTab.input.skill_number) or 1) == mainSocketGroup then
			return calcsTab.mainEnv
		end
		local validModes = { UNBUFFED = true, BUFFED = true, COMBAT = true, EFFECTIVE = true }
		if validModes[payload.calcMode] then
			calcsTab.input.misc_buffMode = payload.calcMode
		elseif not validModes[calcsTab.input.misc_buffMode] then
			calcsTab.input.misc_buffMode = "EFFECTIVE"
		end
		if requestedGroupId then
			local resolvedIndex, resolvedGroup = skillGroupRuntime.resolveGroup(build, requestedGroupId)
			if not resolvedGroup then
				error("Skill group not found: " .. tostring(requestedGroupId))
			end
			calcsTab.input.skill_number = resolvedIndex
			requestedGroup = resolvedGroup
		else
			calcsTab.input.skill_number = tonumber(build.mainSocketGroup) or 1
		end

		local socketGroup = build.skillsTab and build.skillsTab.socketGroupList[calcsTab.input.skill_number]
		if socketGroup then
			local activeSkills = socketGroup.displaySkillListCalcs or socketGroup.displaySkillList
			local activeSkillIndex = tonumber(payload.activeSkillIndex) or socketGroup.mainActiveSkillCalcs or 1
			if activeSkills and activeSkills[activeSkillIndex] then
				socketGroup.mainActiveSkillCalcs = activeSkillIndex
				local activeEffect = activeSkills[activeSkillIndex].activeEffect
				local source = activeEffect and activeEffect.srcInstance
				local skillPartIndex = tonumber(payload.skillPartIndex)
				if skillPartIndex and source and activeEffect and activeEffect.grantedEffect and (activeEffect.grantedEffect.parts or {})[skillPartIndex] then
					source.skillPartCalcs = skillPartIndex
				end
				local statSetIndex = tonumber(payload.statSetIndex)
				if statSetIndex and source and activeEffect and activeEffect.grantedEffect and (activeEffect.grantedEffect.statSets or {})[statSetIndex] then
					source.statSetCalcs = source.statSetCalcs or {}
					source.statSetCalcs[activeEffect.grantedEffect.id] = statSetIndex
				end
				local minionSkillIndex = tonumber(payload.minionSkillIndex)
				if source and minionSkillIndex then source.skillMinionSkillCalcs = minionSkillIndex end
				local minionStatSetIndex = tonumber(payload.minionStatSetIndex)
				if source and minionStatSetIndex and activeEffect.grantedEffect then
					source.skillMinionSkillStatSetIndexLookupCalcs = source.skillMinionSkillStatSetIndexLookupCalcs or {}
					local lookup = source.skillMinionSkillStatSetIndexLookupCalcs
					lookup[activeEffect.grantedEffect.id] = lookup[activeEffect.grantedEffect.id] or {}
					lookup[activeEffect.grantedEffect.id][minionSkillIndex or source.skillMinionSkillCalcs or 1] = minionStatSetIndex
				end
			end
		end
		if GlobalCache and GlobalCache.cachedData then wipeGlobalCache() end
		calcsTab.mainEnv = nil
		calcsTab.mainOutput = nil
		build.buildFlag = true
		calcsTab:BuildOutput()
		if requestedGroupId then
			local activeSkills = requestedGroup.displaySkillListCalcs or requestedGroup.displaySkillList
			if not activeSkills or #activeSkills == 0 then
				error("Skill group has no calculated active skills: " .. tostring(requestedGroupId))
			end
			local selectedIndex = tonumber(payload.activeSkillIndex) or tonumber(requestedGroup.mainActiveSkillCalcs) or 1
			local expectedSkill = activeSkills[selectedIndex]
			if not expectedSkill then
				error("Active skill option " .. tostring(selectedIndex) .. " was not found in skill group " .. tostring(requestedGroupId))
			end
			local calculatedMainSkill = calcsTab.calcsEnv and calcsTab.calcsEnv.player and calcsTab.calcsEnv.player.mainSkill
			if not calculatedMainSkill or calculatedMainSkill.socketGroup ~= requestedGroup then
				error("Calculated active skill did not match requested skill group")
			end
			if tonumber(requestedGroup.mainActiveSkillCalcs) ~= selectedIndex then
				error("Active skill option " .. tostring(selectedIndex) .. " did not match the calculated skill")
			end
			local expectedId = expectedSkill.activeEffect and expectedSkill.activeEffect.grantedEffect
				and expectedSkill.activeEffect.grantedEffect.id
			local actualId = calculatedMainSkill.activeEffect and calculatedMainSkill.activeEffect.grantedEffect
				and calculatedMainSkill.activeEffect.grantedEffect.id
			if expectedId ~= actualId then
				error("Calculated active skill did not match requested option")
			end
		end
		if payload.skillGroupId or payload.calcMode or payload.activeSkillIndex or payload.skillPartIndex or payload.statSetIndex
			or payload.actor or payload.minionSkillIndex or payload.minionStatSetIndex then
			return calcsTab.calcsEnv
		end
		return calcsTab.mainEnv
	end)
	if not calculated then
		restoreDpsDisplayName()
		return { success = false, error = "Calculation failed: " .. tostring(envOrError) }
	end

	local env = envOrError
	local output = env and env.player and env.player.output
	if not output then
		restoreDpsDisplayName()
		return { success = false, error = "No output data produced" }
	end

	-- Keep PoB's selected Full DPS entries separate from the complete list of
	-- enabled runtime skills. The UI uses the latter for ranking, while the
	-- former remains the authoritative breakdown of output.FullDPS.
	local fullSkillDpsOutput = output.SkillDPS
	local allSkillDpsOutput = fullSkillDpsOutput
	local allDpsTotal = safeNum(output.FullDPS)
	if not characterOnly then
		local calcsTab = build.calcsTab
		local socketGroups = build.skillsTab and build.skillsTab.socketGroupList
		local needsAllSkillPass = not fullSkillDpsOutput or #fullSkillDpsOutput == 0
		if socketGroups then
			for _, socketGroup in ipairs(socketGroups) do
				if socketGroup.enabled and not socketGroup.includeInFullDPS then
					needsAllSkillPass = true
					break
				end
			end
		end
		if needsAllSkillPass and calcsTab and calcsTab.calcs and socketGroups then
			local originalInclude = {}
			for index, socketGroup in ipairs(socketGroups) do
				originalInclude[index] = socketGroup.includeInFullDPS
				if socketGroup.enabled then socketGroup.includeInFullDPS = true end
			end
			local rebuiltOk, rebuilt = pcall(function()
				return calcsTab.calcs.calcFullDPS(build, "CALCULATOR", {}, { env = nil })
			end)
			for index, socketGroup in ipairs(socketGroups) do
				socketGroup.includeInFullDPS = originalInclude[index]
			end
			if rebuiltOk and rebuilt and rebuilt.skills and #rebuilt.skills > 0 then
				allSkillDpsOutput = rebuilt.skills
				allDpsTotal = safeNum(rebuilt.combinedDPS)
			end
		end
	end
	restoreDpsDisplayName()

	local powerStatList = _G.data and _G.data.powerStatList
	local data = {}
	local fields = {
		"Str", "Dex", "Int", "Life", "LifeUnreserved", "Mana", "ManaUnreserved", "Spirit",
		"EnergyShield", "Armour", "Evasion", "ArmourPhysicalDamageReduction", "PhysicalDamageReduction",
		"EvadeChance", "DeflectChance", "DeflectEffect", "FireResist", "FireResistTotal", "ColdResist", "ColdResistTotal",
		"LightningResist", "LightningResistTotal", "ChaosResist", "ChaosResistTotal", "BlockChance",
		"SpellBlockChance", "EffectiveBlockChance", "TotalDPS", "FullDPS", "FullDotDPS", "GemLevel", "AverageHit",
		"Speed", "HitSpeed", "CritChance", "CritMultiplier", "PowerChargesMax", "FrenzyChargesMax",
		"EnduranceChargesMax", "MovementSpeedMod", "EffectiveMovementSpeedMod", "ActionSpeedMod", "Ward",
		"LifeRegen", "ManaRegen", "EnergyShieldRegen",
	}
	for _, field in ipairs(fields) do data[field] = safeNum(output[field]) end
	-- Keep an unavailable resistance gap distinct from a verified zero.
	for _, key in ipairs({"MissingFireResist", "MissingColdResist", "MissingLightningResist", "MissingChaosResist"}) do
		if type(output[key]) == "number" then data[key] = output[key] end
	end
	for _, key in ipairs({"ReqStr","ReqDex","ReqInt","ReqLevel","SpiritUnreserved"}) do
		if type(output[key]) == "number" then data[key] = output[key]
		elseif output[key.."String"] == 0 then data[key] = 0 end
	end
	-- PoB2 exposes attribute maxima but keeps levels on the individual sources.
	if data.ReqLevel == nil and type(env.requirementsTable) == "table" then
		local highest
		for _, row in pairs(env.requirementsTable) do
			local req = row.sourceItem and row.sourceItem.requirements
			local level = tonumber(req and req.level or row.sourceGem and row.sourceGem.reqLevel)
			if level then highest = math.max(highest or 0, level, tonumber(req and req.runeLevel) or 0) end
		end
		data.ReqLevel = highest
	end
	data.AllDPS = allDpsTotal
	-- Consult the actual equipped item's state after CalcSetup. An unknown
	-- modifier is only irrelevant when PoB itself reports its bond inactive.
	for slot, equipped in pairs(env.player.itemList or {}) do
		for _, line in ipairs(equipped.runeModLines or {}) do
			local state = equipped.activeBondedState
			local enabled = state == "all" or (state == "idol" and line.augmentType == "Idol" and not line.fromIdolUnlockSource)
			if line.bonded and not enabled and line.line and type(slot) == "string" then
				data.InactiveBonded = data.InactiveBonded or {}
				data.InactiveBonded[slot] = data.InactiveBonded[slot] or {}
				table.insert(data.InactiveBonded[slot], StripEscapes(line.line))
			end
		end
	end
	local mainSkill = env.player and env.player.mainSkill
	if output.GemLevel ~= nil then
		data.SkillLevel = safeNum(output.GemLevel)
	elseif mainSkill and mainSkill.activeEffect then
		data.SkillLevel = safeNum((mainSkill.activeEffect.srcInstance and mainSkill.activeEffect.srcInstance.level) or mainSkill.activeEffect.level)
	end
	data.CharacterLevel = safeNum(env.player and env.player.level)
	data.AscendClassName = build.spec and build.spec.curAscendClassName or build.ascendClassName
	data.ClassName = build.spec and build.spec.curClassName or build.className
	data.allocatedNodes = 0
	if build.spec then
		for _ in pairs(build.spec.allocNodes or {}) do data.allocatedNodes = data.allocatedNodes + 1 end
	end
	-- Expose the complete PoB2 power-stat surface to project-owned analysis
	-- pages. All metrics are read from this one calculation output.
	data.PowerStats = {}
	if powerStatList and powerStatList.GetFromOutput then
		for _, statData in ipairs(powerStatList) do
			if statData.stat then
				local readOk, value = pcall(powerStatList.GetFromOutput, output, statData)
				if readOk then
					value = safeNum(value)
					if type(value) == "number" then data.PowerStats[statData.stat] = value end
				end
			end
		end
	end

	local dpsSkillMetadataByKey = {}
	local function getDpsSkillMetadata(activeSkill)
		return skillGroupRuntime.activeSkillMetadata(activeSkill)
	end
	local function registerDpsSkillMetadata(activeSkill)
		if not activeSkill then return end
		local key = skillGroupRuntime.activeSkillKey(build, activeSkill)
		if not key then return end
		local metadata = getDpsSkillMetadata(activeSkill)
		if not metadata or not metadata.skillId then return end
		dpsSkillMetadataByKey[key] = metadata
	end
	for _, socketGroup in ipairs(dpsSocketGroups or {}) do
		local activeSkills = socketGroup.displaySkillListCalcs or socketGroup.displaySkillList or {}
		for _, activeSkill in ipairs(activeSkills) do
			registerDpsSkillMetadata(activeSkill)
		end
	end
	for _, activeSkill in ipairs((env.player and env.player.activeSkillList) or {}) do
		registerDpsSkillMetadata(activeSkill)
	end

	local function encodeSkillDpsEntries(skillList)
		local encoded = {}
		for _, skill in ipairs(skillList or {}) do
			local parsed = skillGroupRuntime.parseDpsMarker(skill.name)
			local displayName = parsed.name or ""
			local groupId = parsed.groupId
			local activeSkillIndex = parsed.activeSkillIndex
			local skillId = parsed.skillId
			local key = groupId and (groupId
				.. "|" .. tostring(activeSkillIndex or "")
				.. "|" .. tostring(skillId or "")) or nil
			local metadata = key and dpsSkillMetadataByKey[key] or nil
			if not metadata and groupId and skillId then
				metadata = dpsSkillMetadataByKey[groupId .. "|" .. tostring(activeSkillIndex or "") .. "|" .. skillId]
			end
			if displayName == "" and metadata and metadata.parentSkillName then
				displayName = metadata.parentSkillName
			end
			table.insert(encoded, {
				name = displayName,
				dps = safeNum(skill.dps),
				count = skill.count,
				trigger = skill.trigger,
				skillPart = skill.skillPart,
				groupId = groupId,
				runtimeGroupIndex = groupId and skillGroupRuntime.findGroupIndexById(build, groupId) or nil,
				activeSkillIndex = activeSkillIndex,
				skillId = skillId or (metadata and metadata.skillId) or nil,
				hidden = metadata and metadata.hidden or false,
				parentSkillId = metadata and metadata.parentSkillId,
				parentSkillName = metadata and metadata.parentSkillName,
				kind = (metadata and metadata.hidden) and "trigger" or ((skill.trigger and skill.trigger ~= "") and "trigger" or (skill.source and "dot" or "main")),
				skillType = metadata and metadata.skillType or "other",
			})
		end
		return encoded
	end

	if not characterOnly then
		data.SkillGroups = skillGroupRuntime.snapshot(build)
		data.FullSkillDPS = encodeSkillDpsEntries(fullSkillDpsOutput)
		data.AllSkillDPS = encodeSkillDpsEntries(allSkillDpsOutput)
		-- Keep the old field useful for existing stat panels and older callers.
		data.SkillDPS = #data.FullSkillDPS > 0 and data.FullSkillDPS or data.AllSkillDPS
	end

	if not characterOnly then
	local playerMainSkill = env.player and env.player.mainSkill
	if playerMainSkill and playerMainSkill.activeEffect then
		local calcsTab = build.calcsTab
		local socketGroup = build.skillsTab and build.skillsTab.socketGroupList[calcsTab.input.skill_number]
		local displaySkills = socketGroup and (socketGroup.displaySkillListCalcs or socketGroup.displaySkillList) or {}
		local activeSkillIndex = socketGroup and (socketGroup.mainActiveSkillCalcs or 1) or 1
		local playerActiveEffect = playerMainSkill.activeEffect
		local function hasDamage(actorOutput)
			return actorOutput and ((safeNum(actorOutput.TotalDPS) or 0) ~= 0
				or (safeNum(actorOutput.AverageHit) or 0) ~= 0
				or (safeNum(actorOutput.TotalDot) or 0) ~= 0)
		end
		local minionActor = env.minion and env.minion.mainSkill and env.minion or nil
		local playerHasDamage = hasDamage(env.player.output)
		local minionHasDamage = minionActor and hasDamage(minionActor.output) or false
		local requestedActor = payload.actor or "auto"
		local detailActor = requestedActor == "minion" and minionActor or env.player
		if requestedActor == "auto" and minionActor then
			detailActor = minionActor
		end
		local mainSkill = detailActor.mainSkill
		local activeEffect = mainSkill.activeEffect
		local actorOutput = detailActor.output or {}
		local selectedSkillPartIndex = mainSkill.skillPart or (activeEffect.srcInstance and activeEffect.srcInstance.skillPartCalcs) or 1
		local selectedStatSetIndex = activeEffect.statSetCalcs and activeEffect.statSetCalcs.index or 1
		local details = {
			mode = calcsTab.input.misc_buffMode,
			actor = detailActor == minionActor and "minion" or "player",
			hasMinion = minionActor ~= nil,
			playerHasDamage = playerHasDamage,
			minionHasDamage = minionHasDamage,
			minionName = minionActor and StripEscapes(minionActor.minionData and minionActor.minionData.name or "Minion") or nil,
			activeSkillIndex = activeSkillIndex,
			activeSkills = {},
			skillPartIndex = selectedSkillPartIndex,
			skillParts = {},
			statSetIndex = selectedStatSetIndex,
			statSets = {},
			skillType = "other",
			damageSource = "skill",
			damageTypes = {},
			dpsFormula = {},
			modifiers = {},
			speedModifiers = {},
			critModifiers = {},
			skillDamage = {},
			weaponDamage = {},
			gains = {},
			gainTotals = {},
			conversions = {},
			conversionTotals = {},
			effects = { aurasAndBuffs = {}, combatBuffs = {}, cursesAndDebuffs = {} },
			averageHit = safeNum(actorOutput.AverageHit),
			averageDamage = safeNum(actorOutput.AverageDamage),
			speed = safeNum(actorOutput.Speed),
			effectiveRate = safeNum(actorOutput.HitSpeed or actorOutput.Speed),
			hitChance = safeNum(actorOutput.HitChance),
			dpsMultiplier = safeNum(actorOutput.DpsMultiplier),
			quantityMultiplier = safeNum(actorOutput.QuantityMultiplier) or 1,
			totalDps = safeNum(actorOutput.TotalDPS),
			manaPerSecondCost = type(actorOutput.ManaPerSecondCost) == "number" and safeNum(actorOutput.ManaPerSecondCost) or nil,
			manaCost = type(actorOutput.ManaCost) == "number" and safeNum(actorOutput.ManaCost) or nil,
			critChance = safeNum(actorOutput.CritChance),
			critMultiplier = safeNum(actorOutput.CritMultiplier),
		}
		details.groupId = socketGroup and skillGroupRuntime.ensureGroupId(build.skillsTab, socketGroup) or nil
		details.runtimeGroupIndex = tonumber(calcsTab.input.skill_number)
		for index, skill in ipairs(displaySkills) do
			local activeEffect = skill.activeEffect
			local grantedEffect = activeEffect and activeEffect.grantedEffect
			local metadata = skillGroupRuntime.activeSkillMetadata(skill)
			local optionLabel = StripEscapes(calcsTab.calcs.getActiveSkillDisplayName(skill) or "")
			if optionLabel == "" then
				optionLabel = metadata.parentSkillName or (metadata.hidden and "Triggered skill" or "")
			end
			table.insert(details.activeSkills, {
				index = index,
				label = optionLabel,
				skillId = metadata.skillId or (grantedEffect and grantedEffect.id),
				trigger = skill.infoTrigger,
				skillPart = skill.skillPartName,
				hidden = metadata.hidden,
				parentSkillId = metadata.parentSkillId,
				parentSkillName = metadata.parentSkillName,
				skillType = metadata.skillType,
			})
		end
		for index, part in ipairs(activeEffect.grantedEffect.parts or {}) do
			table.insert(details.skillParts, { index = index, label = StripEscapes(part.name or "Part " .. index) })
		end
		for index, statSet in ipairs(activeEffect.grantedEffect.statSets or {}) do
			table.insert(details.statSets, { index = index, label = statSet.label })
		end
		if minionActor then
			details.minionSkills = {}
			details.minionStatSets = {}
			local source = playerActiveEffect.srcInstance
			details.minionSkillIndex = source.skillMinionSkillCalcs or 1
			for index, skill in ipairs(minionActor.activeSkillList or {}) do
				local skillStatSets = {}
				for statSetIndex, statSet in ipairs(skill.activeEffect.grantedEffect.statSets or {}) do
					table.insert(skillStatSets, { index = statSetIndex, label = StripEscapes(statSet.label or skill.activeEffect.grantedEffect.name or "") })
				end
				local skillParts = {}
				for partIndex, part in ipairs(skill.activeEffect.grantedEffect.parts or {}) do
					table.insert(skillParts, { index = partIndex, label = StripEscapes(part.name or "Part " .. partIndex) })
				end
				table.insert(details.minionSkills, { index = index, label = StripEscapes(skill.activeEffect.grantedEffect.name), statSets = skillStatSets, skillParts = skillParts })
			end
			local minionEffect = minionActor.mainSkill.activeEffect
			details.minionStatSetIndex = minionEffect.statSetCalcs and minionEffect.statSetCalcs.index or 1
			for index, statSet in ipairs(minionEffect.grantedEffect.statSets or {}) do
				table.insert(details.minionStatSets, { index = index, label = statSet.label })
			end
		end

		local grantedEffect = activeEffect.grantedEffect
		local currentReferenceLevel = details.actor == "minion"
			and safeNum(activeEffect.level)
			or safeNum(data.SkillLevel)
		currentReferenceLevel = math.max(1, math.floor(currentReferenceLevel or 1))
		details.levelReferenceCurrent = currentReferenceLevel
		details.levelReferences = {}
		local lastReferenceLevel = math.max(40, currentReferenceLevel)
		for level = math.min(currentReferenceLevel, 40), lastReferenceLevel do
			local levelStats = grantedEffect and grantedEffect.levels and grantedEffect.levels[level]
			if levelStats then
				local reference = {
					level = level,
					requiredLevel = safeNum(levelStats.levelRequirement),
					costs = {},
					spiritReservation = safeNum(levelStats.spiritReservationFlat),
					cooldown = safeNum(levelStats.cooldown),
					storedUses = safeNum(levelStats.storedUses),
					critChance = safeNum(levelStats.critChance),
					attackSpeedMultiplier = safeNum(levelStats.attackSpeedMultiplier),
					attackTime = safeNum(levelStats.attackTime),
					baseMultiplier = safeNum(levelStats.baseMultiplier),
					statSets = {},
				}
				local costNames = {}
				for resource in pairs(levelStats.cost or {}) do table.insert(costNames, resource) end
				table.sort(costNames)
				for _, resource in ipairs(costNames) do
					table.insert(reference.costs, { resource = resource, value = safeNum(levelStats.cost[resource]) })
				end
				local instance = { level = level, quality = 0, actorLevel = levelStats.levelRequirement or level }
				for index, statSet in ipairs(grantedEffect.statSets or {}) do
					local statSetLevel = statSet.levels[level] or statSet.levels[1] or {}
					local statReference = {
						index = index,
						label = StripEscapes(statSet.label or grantedEffect.name or ""),
						critChance = safeNum(statSetLevel.critChance),
						baseMultiplier = safeNum(statSetLevel.baseMultiplier),
						damageRanges = {},
						lines = {},
					}
					local stats = calcLib.buildSkillInstanceStats(instance, grantedEffect, statSet, false)
					for _, damageType in ipairs({ "physical", "lightning", "cold", "fire", "chaos" }) do
						local minimum = 0
						local maximum = 0
						local found = false
						for statName, statValue in pairs(stats) do
							if type(statName) == "string"
								and statName:find("minimum", 1, true)
								and statName:find(damageType, 1, true)
								and statName:find("damage", 1, true) then
								local maximumName = statName:gsub("minimum", "maximum", 1)
								local minimumValue = safeNum(statValue)
								local maximumValue = safeNum(stats[maximumName])
								if minimumValue and maximumValue then
									minimum = minimum + minimumValue
									maximum = maximum + maximumValue
									found = true
								end
							end
						end
						if found then
							table.insert(statReference.damageRanges, { type = damageType, min = minimum, max = maximum })
						end
					end
					for _, description in ipairs(build.data.describeStats(stats, statSet.statDescriptionScope)) do
						local line = StripEscapes(description):gsub("^%s+", ""):gsub("%s+$", "")
						if line ~= "" then table.insert(statReference.lines, line) end
					end
					table.insert(reference.statSets, statReference)
				end
				table.insert(details.levelReferences, reference)
			end
		end

		local flags = activeEffect.statSetCalcs and activeEffect.statSetCalcs.skillFlags
			or activeEffect.statSet and activeEffect.statSet.skillFlags or {}
		local skillTypes = mainSkill.skillTypes or activeEffect.grantedEffect and activeEffect.grantedEffect.skillTypes or {}
		local isAttack = flags.attack or SkillType and skillTypes[SkillType.Attack]
		local isSpell = flags.spell or SkillType and skillTypes[SkillType.Spell]
		details.skillType = isAttack and "attack" or isSpell and "spell" or "other"
		local sourceOutput = actorOutput
		local sourceBreakdown = detailActor.breakdown or {}
		local cfg = mainSkill.skillCfg
		local weaponData
		local weaponItem
		local weaponHand
		local actor = mainSkill.actor or detailActor
		local sourceResolver = require("DamageSourceResolver")
		local sourceTypeFor = sourceResolver.create(build, env, actor)
		if flags.weapon1Attack and actorOutput.MainHand then
			details.damageSource = "mainHand"
			sourceOutput = actorOutput.MainHand
			sourceBreakdown = sourceBreakdown.MainHand or sourceBreakdown
			cfg = mainSkill.weapon1Cfg
			weaponData = actor and actor.weaponData1
			weaponItem = actor and actor.itemList and actor.itemList["Weapon 1"]
			weaponHand = "mainHand"
		elseif flags.weapon2Attack and actorOutput.OffHand then
			details.damageSource = "offHand"
			sourceOutput = actorOutput.OffHand
			sourceBreakdown = sourceBreakdown.OffHand or sourceBreakdown
			cfg = mainSkill.weapon2Cfg
			weaponData = actor and actor.weaponData2
			weaponItem = actor and actor.itemList and actor.itemList["Weapon 2"]
			weaponHand = "offHand"
		end
		details.averageHit = safeNum(sourceOutput.AverageHit or actorOutput.AverageHit)
		details.averageDamage = safeNum(sourceOutput.AverageDamage or actorOutput.AverageDamage)
		details.effectiveRate = safeNum(actorOutput.HitSpeed or actorOutput.Speed)
		details.hitChance = safeNum(sourceOutput.HitChance or actorOutput.HitChance)

		if details.skillType == "spell" then
			local skillData = mainSkill.skillData or {}
			local grantedEffectLevel = activeEffect.grantedEffectLevel or {}
			local baseMultiplier = safeNum(grantedEffectLevel.baseMultiplier or skillData.baseMultiplier) or 1
			local skillName = activeEffect.grantedEffect and activeEffect.grantedEffect.name or activeEffect.name or "Skill"
			for _, damageType in ipairs({ "Physical", "Lightning", "Cold", "Fire", "Chaos" }) do
				local min = safeNum(skillData[damageType .. "Min"]) or 0
				local max = safeNum(skillData[damageType .. "Max"]) or 0
				if min ~= 0 or max ~= 0 then
					table.insert(details.skillDamage, {
						damageType = damageType:lower(),
						min = min,
						max = max,
						source = StripEscapes(skillName),
						sourceType = "skill",
						skillLevel = details.actor == "minion" and safeNum(activeEffect.level) or data.SkillLevel,
						baseMultiplier = baseMultiplier,
					})
				end
			end
		end

		if weaponData and weaponHand then
			for _, damageType in ipairs({ "Physical", "Lightning", "Cold", "Fire", "Chaos" }) do
				local min = safeNum(weaponData[damageType .. "Min"]) or 0
				local max = safeNum(weaponData[damageType .. "Max"]) or 0
				if min ~= 0 or max ~= 0 then
					table.insert(details.weaponDamage, {
						hand = weaponHand,
						damageType = damageType:lower(),
						min = min,
						max = max,
						source = StripEscapes(weaponItem and weaponItem.modSource or details.minionName or weaponHand),
						sourceType = sourceTypeFor(weaponItem and weaponItem.modSource) or "equipment",
					})
				end
			end
		end

		local modList = mainSkill.skillModList
		local function copyLines(lines)
			local result = {}
			for _, line in ipairs(lines or {}) do
				if type(line) == "string" then table.insert(result, (StripEscapes(line))) end
			end
			return result
		end
		local function splitList(value)
			local result = {}
			for entry in tostring(value or ""):gmatch("[^,]+") do
				entry = entry:match("^%s*(.-)%s*$")
				if entry ~= "" then table.insert(result, (StripEscapes(entry))) end
			end
			return result
		end
		details.critChance = safeNum(sourceOutput.CritChance or actorOutput.CritChance)
		details.critMultiplier = safeNum(sourceOutput.CritMultiplier or actorOutput.CritMultiplier)
		details.critChanceBreakdown = copyLines(sourceBreakdown.CritChance)
		details.critMultiplierBreakdown = copyLines(sourceBreakdown.CritMultiplier)
		local function addModifiers(bucket, damageType, modType, names)
			for _, entry in ipairs(modList:Tabulate(modType, cfg, unpack(names))) do
				table.insert(details.modifiers, {
					bucket = bucket,
					damageType = damageType,
					stat = entry.mod.name,
					value = safeNum(entry.value) or 0,
					source = StripEscapes(entry.mod.source or "Unknown"),
					sourceType = sourceTypeFor(entry.mod.source),
				})
			end
		end
		local function addCritModifiers(stat)
			for _, bucketInfo in ipairs({ { bucket = "base", modType = "BASE" }, { bucket = "increased", modType = "INC" }, { bucket = "more", modType = "MORE" } }) do
				for _, entry in ipairs(modList:Tabulate(bucketInfo.modType, cfg, stat)) do
					local value = safeNum(entry.value) or 0
					if value ~= 0 then
						table.insert(details.critModifiers, {
							bucket = bucketInfo.bucket,
							stat = stat,
							value = value,
							source = StripEscapes(entry.mod.source or "Unknown"),
							sourceType = sourceTypeFor(entry.mod.source),
						})
					end
				end
			end
		end
		addCritModifiers("CritChance")
		addCritModifiers("CritMultiplier")
		local function addSpeedModifiers(bucket, modType)
			for _, entry in ipairs(modList:Tabulate(modType, cfg, "Speed")) do
				table.insert(details.speedModifiers, {
					bucket = bucket,
					value = safeNum(entry.value) or 0,
					source = StripEscapes(entry.mod.source or "Unknown"),
					sourceType = sourceTypeFor(entry.mod.source),
				})
			end
		end
		addSpeedModifiers("increased", "INC")
		addSpeedModifiers("more", "MORE")
		local function addGainModifiers(fromType, toType, stat)
			for _, entry in ipairs(modList:Tabulate("BASE", cfg, stat)) do
				table.insert(details.gains, {
					fromType = fromType,
					toType = toType,
					stat = entry.mod.name,
					value = safeNum(entry.value) or 0,
					source = StripEscapes(entry.mod.source or "Unknown"),
					sourceType = sourceTypeFor(entry.mod.source),
				})
			end
		end
		local function addConversionModifiers(fromType, toType, stat)
			for _, entry in ipairs(modList:Tabulate("BASE", cfg, stat)) do
				table.insert(details.conversions, {
					fromType = fromType,
					toType = toType,
					stat = entry.mod.name,
					value = safeNum(entry.value) or 0,
					source = StripEscapes(entry.mod.source or "Unknown"),
					sourceType = sourceTypeFor(entry.mod.source),
				})
			end
		end
		details.averageHitBreakdown = copyLines(sourceBreakdown.AverageHit)
		details.dpsFormula = copyLines(detailActor.breakdown and detailActor.breakdown.TotalDPS)
		details.effects.aurasAndBuffs = splitList(actorOutput.BuffList)
		details.effects.combatBuffs = splitList(actorOutput.CombatList)
		details.effects.cursesAndDebuffs = splitList(actorOutput.CurseList)
		local damageNames = {
			physical = { "PhysicalDamage" },
			lightning = { "LightningDamage", "ElementalDamage" },
			cold = { "ColdDamage", "ElementalDamage" },
			fire = { "FireDamage", "ElementalDamage" },
			chaos = { "ChaosDamage" },
		}
		local allMore = modList:More(cfg, "Damage")
		table.insert(details.damageTypes, {
			type = "all",
			increased = safeNum(modList:Sum("INC", cfg, "Damage")) or 0,
			more = safeNum((allMore - 1) * 100) or 0,
			hitMin = safeNum(sourceOutput.TotalMin),
			hitMax = safeNum(sourceOutput.TotalMax),
			averageHit = safeNum(sourceOutput.AverageHit or actorOutput.AverageHit),
		})
		addModifiers("increased", "all", "INC", { "Damage" })
		addModifiers("more", "all", "MORE", { "Damage" })
		local damageTypeKeys = { "physical", "lightning", "cold", "fire", "chaos" }
		for _, toType in ipairs(damageTypeKeys) do
			local toTitle = toType:sub(1, 1):upper() .. toType:sub(2)
			addGainModifiers("all", toType, "DamageAs" .. toTitle)
			addGainModifiers("all", toType, "DamageGainAs" .. toTitle)
			addGainModifiers("all", toType, "SkillDamageGainAs" .. toTitle)
			addGainModifiers("elemental", toType, "SkillElementalDamageGainAs" .. toTitle)
			addGainModifiers("nonChaos", toType, "NonChaosDamageAs" .. toTitle)
			addGainModifiers("nonChaos", toType, "NonChaosDamageGainAs" .. toTitle)
			addGainModifiers("nonChaos", toType, "SkillNonChaosDamageGainAs" .. toTitle)
			addGainModifiers("elemental", toType, "ElementalDamageGainAs" .. toTitle)
			addConversionModifiers("all", toType, "SkillDamageConvertTo" .. toTitle)
			addConversionModifiers("all", toType, "DamageConvertTo" .. toTitle)
			for _, fromType in ipairs(damageTypeKeys) do
				local fromTitle = fromType:sub(1, 1):upper() .. fromType:sub(2)
				addGainModifiers(fromType, toType, fromTitle .. "DamageAs" .. toTitle)
				addGainModifiers(fromType, toType, fromTitle .. "DamageGainAs" .. toTitle)
				addGainModifiers(fromType, toType, "Skill" .. fromTitle .. "DamageGainAs" .. toTitle)
				addConversionModifiers(fromType, toType, "Skill" .. fromTitle .. "DamageConvertTo" .. toTitle)
				addConversionModifiers(fromType, toType, fromTitle .. "DamageConvertTo" .. toTitle)
				if fromType ~= "chaos" then
					addConversionModifiers(fromType, toType, "NonChaosDamageConvertTo" .. toTitle)
				end
				if fromType == "lightning" or fromType == "cold" or fromType == "fire" then
					addGainModifiers(fromType, toType, "ElementalDamageAs" .. toTitle)
					addConversionModifiers(fromType, toType, "ElementalDamageConvertTo" .. toTitle)
				end
			end
		end
		addGainModifiers("all", "random", "DamageGainAsRandom")
		addGainModifiers("physical", "random", "PhysicalDamageGainAsRandom")
		addGainModifiers("physical", "random", "PhysicalDamageGainAsColdOrLightning")
		local randomGainMods = {}
		for _, entry in ipairs(details.gains) do
			if entry.stat == "DamageGainAsRandom" or entry.stat == "PhysicalDamageGainAsRandom" or entry.stat == "PhysicalDamageGainAsColdOrLightning" then
				table.insert(randomGainMods, entry)
			end
		end
		if #randomGainMods > 0 then
			local filteredGains = {}
			for _, entry in ipairs(details.gains) do
				local derived = false
				for _, randomEntry in ipairs(randomGainMods) do
					local prefix = randomEntry.stat == "DamageGainAsRandom" and "DamageGainAs" or "PhysicalDamageGainAs"
					local isDerivedName = entry.stat == prefix .. "Fire" or entry.stat == prefix .. "Cold" or entry.stat == prefix .. "Lightning"
					local sameValue = math.abs(entry.value - randomEntry.value) < 0.0001 or math.abs(entry.value * 3 - randomEntry.value) < 0.0001
					if entry.source == randomEntry.source and isDerivedName and sameValue then derived = true break end
				end
				if not derived then table.insert(filteredGains, entry) end
			end
			details.gains = filteredGains
		end
		local gainTable = mainSkill.gainTable or {}
		local conversionTable = mainSkill.conversionTable or {}
		for _, fromType in ipairs(damageTypeKeys) do
			local fromTitle = fromType:sub(1, 1):upper() .. fromType:sub(2)
			for _, toType in ipairs(damageTypeKeys) do
				local toTitle = toType:sub(1, 1):upper() .. toType:sub(2)
				local gain = safeNum(gainTable[fromTitle] and gainTable[fromTitle][toTitle]) or 0
				local conversion = safeNum(conversionTable[fromTitle] and conversionTable[fromTitle][toTitle]) or 0
				if gain ~= 0 then table.insert(details.gainTotals, { fromType = fromType, toType = toType, value = gain * 100 }) end
				if conversion ~= 0 then table.insert(details.conversionTotals, { fromType = fromType, toType = toType, value = conversion * 100 }) end
			end
		end
		for _, damageType in ipairs(damageTypeKeys) do
			local title = damageType:sub(1, 1):upper() .. damageType:sub(2)
			local names = damageNames[damageType]
			local conversionTable = mainSkill.conversionTable or {}
			local gainTable = mainSkill.gainTable or {}
			local skillData = mainSkill.skillData or {}
			local grantedEffectLevel = activeEffect.grantedEffectLevel or {}
			local baseMultiplier = safeNum(grantedEffectLevel.baseMultiplier or skillData.baseMultiplier) or 1
			local roundDamage = function(value)
				return value >= 0 and math.floor(value + 0.5) or math.ceil(value - 0.5)
			end
			local convertedDamageFor = function(targetTitle)
				local convertedMin, convertedMax = 0, 0
				for _, originType in ipairs(damageTypeKeys) do
					local originTitle = originType:sub(1, 1):upper() .. originType:sub(2)
					local originBaseMin = safeNum(sourceOutput[originTitle .. "MinBase"]) or 0
					local originBaseMax = safeNum(sourceOutput[originTitle .. "MaxBase"]) or 0
					local conversion = conversionTable[originTitle] and safeNum(conversionTable[originTitle][targetTitle]) or 0
					convertedMin = convertedMin + originBaseMin * (conversion or 0)
					convertedMax = convertedMax + originBaseMax * (conversion or 0)
				end
				if convertedMin ~= 0 and convertedMax ~= 0 then
					convertedMin = roundDamage(convertedMin)
					convertedMax = roundDamage(convertedMax)
				end
				return convertedMin, convertedMax
			end
			local baseMin = safeNum(sourceOutput[title .. "MinBase"]) or 0
			local baseMax = safeNum(sourceOutput[title .. "MaxBase"]) or 0
			local flatAddedMin = safeNum(modList:Sum("BASE", cfg, title .. "Min")) or 0
			local flatAddedMax = safeNum(modList:Sum("BASE", cfg, title .. "Max")) or 0
			local flatAddedMultiplier = calcLib.mod(modList, cfg, "Added" .. damageType .. "Damage", "AddedDamage")
			local baseInputMin = baseMultiplier ~= 0 and baseMin / baseMultiplier or 0
			local baseInputMax = baseMultiplier ~= 0 and baseMax / baseMultiplier or 0
			local baseSourceMin = baseInputMin - flatAddedMin * flatAddedMultiplier
			local baseSourceMax = baseInputMax - flatAddedMax * flatAddedMultiplier
			local conversionFactor = conversionTable[title] and (safeNum(conversionTable[title].mult) or 1) or 1
			local retainedMin = baseMin * conversionFactor
			local retainedMax = baseMax * conversionFactor
			local conversionMin, conversionMax = convertedDamageFor(title)
			local gainMin, gainMax = 0, 0
			for _, fromType in ipairs(damageTypeKeys) do
				local fromTitle = fromType:sub(1, 1):upper() .. fromType:sub(2)
				local fromBaseMin = safeNum(sourceOutput[fromTitle .. "MinBase"]) or 0
				local fromBaseMax = safeNum(sourceOutput[fromTitle .. "MaxBase"]) or 0
				local fromConversion = conversionTable[fromTitle] and (safeNum(conversionTable[fromTitle].mult) or 0) or 0
				local gain = gainTable[fromTitle] and (safeNum(gainTable[fromTitle][title]) or 0) or 0
				if gain > 0 then
					local convertedFromMin, convertedFromMax = convertedDamageFor(fromTitle)
					gainMin = gainMin + (fromBaseMin * fromConversion + convertedFromMin) * gain
					gainMax = gainMax + (fromBaseMax * fromConversion + convertedFromMax) * gain
				end
			end
			local summedMin = safeNum(sourceOutput[title .. "SummedMinBase"]) or (retainedMin + conversionMin + gainMin)
			local summedMax = safeNum(sourceOutput[title .. "SummedMaxBase"]) or (retainedMax + conversionMax + gainMax)
			local increasedFactor = 1 + (safeNum(modList:Sum("INC", cfg, "Damage", unpack(names))) or 0) / 100
			local more = modList:More(cfg, "Damage", unpack(names))
			local moreMin = modList:More(cfg, "Min" .. title .. "Damage")
			local moreMax = modList:More(cfg, "Max" .. title .. "Damage")
			local increasedMin = roundDamage(summedMin * increasedFactor)
			local increasedMax = roundDamage(summedMax * increasedFactor)
			local moreStageMin = roundDamage(summedMin * increasedFactor * more * moreMin)
			local moreStageMax = roundDamage(summedMax * increasedFactor * more * moreMax)
			local nonCritAverage = safeNum(sourceOutput[title .. "HitAverage"])
			local critAverage = safeNum(sourceOutput[title .. "CritAverage"])
			local critChance = (safeNum(sourceOutput.CritChance or actorOutput.CritChance) or 0) / 100
			local finalAverage
			if nonCritAverage ~= nil or critAverage ~= nil then
				finalAverage = (nonCritAverage or 0) * (1 - critChance) + (critAverage or 0) * critChance
			end
			local normalMin = safeNum(sourceOutput[title .. "StoredHitMin"])
			local normalMax = safeNum(sourceOutput[title .. "StoredHitMax"])
			local normalStoredAverage = safeNum(sourceOutput[title .. "StoredHitAvg"])
			local criticalMin = safeNum(sourceOutput[title .. "StoredCritMin"])
			local criticalMax = safeNum(sourceOutput[title .. "StoredCritMax"])
			local criticalStoredAverage = safeNum(sourceOutput[title .. "StoredCritAvg"])
			local expectedStoredAverage = (normalStoredAverage ~= nil or criticalStoredAverage ~= nil)
				and ((normalStoredAverage or 0) * (1 - critChance) + (criticalStoredAverage or 0) * critChance)
				or nil
			table.insert(details.damageTypes, {
				type = damageType,
				addedMin = safeNum(modList:Sum("BASE", cfg, title .. "Min")),
				addedMax = safeNum(modList:Sum("BASE", cfg, title .. "Max")),
				increased = safeNum(modList:Sum("INC", cfg, "Damage", unpack(names))) or 0,
				more = safeNum((more - 1) * 100) or 0,
				moreMin = safeNum((moreMin - 1) * 100) or 0,
				moreMax = safeNum((moreMax - 1) * 100) or 0,
				hitMin = safeNum(sourceOutput[title .. "Min"]),
				hitMax = safeNum(sourceOutput[title .. "Max"]),
				nonCritAverage = nonCritAverage,
				critAverage = critAverage,
				finalAverage = finalAverage,
				effectiveMultiplier = safeNum(sourceOutput[title .. "EffMult"]),
				stages = {
					baseMin = baseMin,
					baseMax = baseMax,
					baseSourceMin = baseSourceMin,
					baseSourceMax = baseSourceMax,
					flatAddedMin = flatAddedMin,
					flatAddedMax = flatAddedMax,
					flatAddedMultiplier = flatAddedMultiplier,
					baseInputMin = baseInputMin,
					baseInputMax = baseInputMax,
					baseMultiplier = baseMultiplier,
					retainedMin = retainedMin,
					retainedMax = retainedMax,
					conversionFactor = conversionFactor,
					conversionMin = conversionMin,
					conversionMax = conversionMax,
					gainMin = gainMin,
					gainMax = gainMax,
					summedMin = summedMin,
					summedMax = summedMax,
					increasedFactor = increasedFactor,
					increasedMin = increasedMin,
					increasedMax = increasedMax,
					moreFactor = more,
					moreMinFactor = moreMin,
					moreMaxFactor = moreMax,
					moreStageMin = moreStageMin,
					moreStageMax = moreStageMax,
					normalMin = normalMin,
					normalMax = normalMax,
					normalAverage = normalStoredAverage,
					criticalMin = criticalMin,
					criticalMax = criticalMax,
					criticalAverage = criticalStoredAverage,
					expectedAverage = expectedStoredAverage,
					effectiveMin = safeNum(sourceOutput[title .. "Min"]),
					effectiveMax = safeNum(sourceOutput[title .. "Max"]),
					effectiveAverage = finalAverage,
					effectiveMultiplier = safeNum(sourceOutput[title .. "EffMult"]),
				},
				breakdown = copyLines(sourceBreakdown[title]),
				effectiveBreakdown = copyLines(sourceBreakdown[title .. "EffMult"]),
			})
			addModifiers("addedMin", damageType, "BASE", { title .. "Min" })
			addModifiers("addedMax", damageType, "BASE", { title .. "Max" })
			addModifiers("increased", damageType, "INC", names)
			addModifiers("more", damageType, "MORE", names)
			addModifiers("more", damageType, "MORE", { "Min" .. title .. "Damage", "Max" .. title .. "Damage" })
		end
		local detailRate = safeNum(actorOutput.HitSpeed or actorOutput.Speed) or 0
		local detailHitChance = safeNum(sourceOutput.HitChance or actorOutput.HitChance) or 100
		local detailDpsMultiplier = safeNum(actorOutput.DpsMultiplier) or 1
		local detailQuantityMultiplier = safeNum(actorOutput.QuantityMultiplier) or 1
		for _, damageType in ipairs(details.damageTypes) do
			if damageType.type ~= "all" and damageType.finalAverage then
				damageType.finalDps = damageType.finalAverage * detailHitChance / 100 * detailRate * detailDpsMultiplier * detailQuantityMultiplier
			end
		end
		for _, effect in ipairs(playerMainSkill.effectList or {}) do
			local skill = effect.grantedEffect
			if skill and skill.support and skill.id then
				details.appliedSupports = details.appliedSupports or {}
				table.insert(details.appliedSupports, skill.id)
			end
		end
		data.SkillDetails = details
	end
	end
	if payload.includeConfig then data.CalculationConfig = readConfigSnapshot(build) end

	return { success = true, data = data }
end

local function calculateAttributeProbeBatch(payload)
	return attributeProbeBatch.calculate(payload)
end

local function rankSkills(payload)
	local xmlText = payload and payload.xml
	if type(xmlText) ~= "string" or xmlText == "" then
		return { success = false, error = "Empty XML input" }
	end

	if launch then launch.promptMsg = nil end
	local loaded, loadBuildError = pcall(loadBuildFromXML, normalizeXml(xmlText), "superpoe-skill-ranking")
	if not loaded then
		local prompt = launch and launch.promptMsg
		if launch then launch.promptMsg = nil end
		if prompt then
			return { success = false, error = "Build load error: " .. tostring(prompt) }
		end
		return { success = false, error = "loadBuildFromXML failed: " .. tostring(loadBuildError) }
	end

	build = (launch and launch.main and launch.main.modes and launch.main.modes["BUILD"]) or build
	if launch and launch.promptMsg then
		local prompt = tostring(launch.promptMsg)
		launch.promptMsg = nil
		return { success = false, error = "Build load error: " .. prompt }
	end
	if not build or not build.calcsTab then
		return { success = false, error = "Build calculation object not available after load" }
	end

	if type(payload.configOverrides) == "table" and build.configTab then
		local configSet = build.configTab.configSets[build.configTab.activeConfigSetId]
		for key, value in pairs(payload.configOverrides) do configSet.input[key] = value end
		build.configTab:BuildModList()
	end

	local calcsTab = build.calcsTab
	local combat = payload.calcMode == "COMBAT"
	calcsTab.input.misc_buffMode = combat and "COMBAT" or "EFFECTIVE"
	local entries = {}
	for _, groupId in ipairs(payload.groupIds or {}) do
		local resolvedIndex, resolvedGroup = skillGroupRuntime.resolveGroup(build, groupId)
		if not resolvedGroup then
			table.insert(entries, {
				groupId = tostring(groupId),
				dps = 0,
				valid = false,
				error = "Skill group not found",
			})
		else
			local canonicalGroupId = skillGroupRuntime.ensureGroupId(build.skillsTab, resolvedGroup) or tostring(groupId)
			local calculated, result = pcall(function()
				calcsTab.input.skill_number = resolvedIndex
				if GlobalCache and GlobalCache.cachedData then wipeGlobalCache() end
				calcsTab.mainEnv = nil
				calcsTab.mainOutput = nil
				build.buildFlag = true
				calcsTab:BuildOutput()
				local calculatedMainSkill = calcsTab.calcsEnv and calcsTab.calcsEnv.player
					and calcsTab.calcsEnv.player.mainSkill
				if calculatedMainSkill and calculatedMainSkill.socketGroup
					and calculatedMainSkill.socketGroup ~= resolvedGroup then
					error("Calculated active skill did not match requested skill group")
				end
				local env = calcsTab.calcsEnv
				if combat and (not calculatedMainSkill or calculatedMainSkill.socketGroup ~= resolvedGroup) then
					error("Unverified skill group")
				end
				local actor = env and env.player
				if combat and env.minion and env.minion.mainSkill then actor = env.minion end
				local output = actor and actor.output
				return safeNum(output and output.TotalDPS)
			end)
			if calculated and result ~= nil then
				table.insert(entries, {
					groupId = canonicalGroupId,
					mode = combat and "COMBAT" or nil,
					runtimeGroupIndex = resolvedIndex,
					dps = result,
					valid = true,
				})
			else
				table.insert(entries, {
					groupId = canonicalGroupId,
					runtimeGroupIndex = resolvedIndex,
					dps = 0,
					valid = false,
					error = calculated and "No effective DPS output" or tostring(result),
				})
			end
		end
	end

	return { success = true, data = entries }
end

local function compareEquipment(payload)
	if type(payload) ~= "table" then
		return { success = false, error = { code = "invalid-item", message = "Invalid equipment comparison payload" } }
	end
	return equipmentDifference.compare(payload, equipmentDifferenceSessions)
end

local function generateTradeQuery(payload)
	local xmlText = payload and payload.xml
	if type(xmlText) ~= "string" or xmlText == "" then
		return { success = false, error = "Empty XML input" }
	end
	if type(payload.slotName) ~= "string" or payload.slotName == "" then
		return { success = false, error = "Equipped slot is required" }
	end

	if launch then launch.promptMsg = nil end
	local loaded, loadBuildError = pcall(loadBuildFromXML, normalizeXml(xmlText), "superpoe-trade-query")
	if not loaded then
		local prompt = launch and launch.promptMsg
		if launch then launch.promptMsg = nil end
		if prompt then return { success = false, error = "Build load error: " .. tostring(prompt) } end
		return { success = false, error = "loadBuildFromXML failed: " .. tostring(loadBuildError) }
	end

	build = (launch and launch.main and launch.main.modes and launch.main.modes["BUILD"]) or build
	if not build then return { success = false, error = "Build object not available after load" } end
	if launch and launch.promptMsg then
		local prompt = tostring(launch.promptMsg)
		launch.promptMsg = nil
		return { success = false, error = "Build load error: " .. prompt }
	end
	if type(payload.configOverrides) == "table" and build.configTab then
		local configSet = build.configTab.configSets[build.configTab.activeConfigSetId]
		for key, value in pairs(payload.configOverrides) do configSet.input[key] = value end
		build.configTab:BuildModList()
	end
	if payload.skillGroupId then
		local index, group = skillGroupRuntime.resolveGroup(build, payload.skillGroupId)
		if not group then return { success = false, error = "Trade skill group unavailable" } end
		build.mainSocketGroup = index
		build.calcsTab.input.skill_number = index
	end
	if GlobalCache and GlobalCache.cachedData then wipeGlobalCache() end
	if build.calcsTab then
		build.calcsTab.mainEnv = nil
		build.calcsTab.mainOutput = nil
		build.buildFlag = true
		build.calcsTab:BuildOutput()
	end
	return tradeQueryWeights.generate(build, payload)
end

local function send(value)
	io.stdout:write(json.encode(value), "\n")
	io.stdout:flush()
end

send({ type = "ready", protocolVersion = 1, runtime = jit and jit.version or "lua" })

for line in io.lines() do
	local request, _, decodeError = json.decode(line)
	if not request then
		send({ success = false, error = "Invalid JSON request: " .. tostring(decodeError) })
	else
		local handled, result = pcall(function()
			if request.type == "normalizeItem" then return normalizeItem(request.payload) end
			if request.type == "getMarketPobData" then return getMarketPobData(request.payload) end
			if request.type == "calculate" then return calculate(request.payload) end
			if request.type == "calculateAttributeProbeBatch" then return calculateAttributeProbeBatch(request.payload) end
			if request.type == "rankSkills" then return rankSkills(request.payload) end
			if request.type == "compareEquipment" then return compareEquipment(request.payload) end
			if request.type == "generateTradeQuery" then return generateTradeQuery(request.payload) end
			if request.type == "describeSupportGems" then return describeSupportGems(request.payload) end
			error("Unknown request type: " .. tostring(request.type))
		end)
		if handled then
			send({ id = request.id, success = true, data = result })
		else
			send({ id = request.id, success = false, error = tostring(result) })
		end
	end
end
