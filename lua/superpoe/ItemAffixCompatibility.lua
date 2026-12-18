local compatibility = {}

local bondedCondition = "CanUseBondedModifiers"
local idolUnlockLine = "Idols socketed in this item gain the benefits of their Bonded modifiers"
local otherIdolUnlockLine = "Other Idols socketed in this item gain the benefits of their Bonded modifiers"

-- Use the declared socket names and the current base's augment catalog. If
-- two kinds of augment contribute the same line, its scope is ambiguous.
local function getNamedAugmentLineTypes(item)
	local names = {}
	for _, line in ipairs(item.rawLines or {}) do
		local name = line:match("^Rune: (.+)$")
		if name then names[#names + 1] = name end
	end
	local broadType, specificType = item:GetSocketedAugmentTypes()
	local typesByLine = {}
	for socket = 1, item.itemSocketCount or 0 do
		local name = names[socket]
		local augment = name and name == item.runes[socket] and data.itemMods.Runes[name]
		for slotType, effects in pairs(augment or {}) do
			if slotType == broadType or slotType == specificType
				or (effects.type == "SoulCore" and item.socketedSoulCoreTypes[slotType]) then
				for _, line in ipairs(effects) do
					local existing = typesByLine[line]
					if existing == nil then
						typesByLine[line] = effects.type
					elseif existing ~= effects.type then
						typesByLine[line] = false
					end
				end
			end
		end
	end
	return typesByLine
end

local function installLocalIdolBonding(itemClass)
	local buildModList = itemClass.BuildModList
	itemClass.BuildModList = function(item)
		local lines = item.runeModLines
		local unlock
		for _, line in ipairs(lines or {}) do
			if line.line == idolUnlockLine and not line.extra and item:CheckModLineVariant(line) then
				unlock = true
				break
			end
		end
		if not unlock or not item.base then return buildModList(item) end
		local typesByLine = getNamedAugmentLineTypes(item)
		if typesByLine[idolUnlockLine] ~= "Idol" then return buildModList(item) end

		-- The upstream build step copies these modifiers into the item's own
		-- mod list. Remove only the global unlock tag on verified local mods.
		local originalMods = {}
		for _, line in ipairs(lines) do
			if typesByLine[line.line] == "Idol" and line.line:match("^Bonded: ") and not line.extra and not line.range then
				originalMods[line] = line.modList
				line.modList = copyTable(line.modList)
				for _, mod in ipairs(line.modList) do
					for index = #mod, 1, -1 do
						local tag = mod[index]
						if tag.type == "Condition" and tag.var == bondedCondition and not tag.neg then
							table.remove(mod, index)
						end
					end
				end
			end
		end
		local ok, message = pcall(buildModList, item)
		for line, mods in pairs(originalMods) do line.modList = mods end
		if not ok then error(message, 0) end
	end
end

local function installFlaskSlotCompatibility()
	local itemsTabClass = common and common.classes and common.classes.ItemsTab
	if not itemsTabClass or itemsTabClass.superpoeFlaskSlotCompatibilityInstalled then return end
	local isItemValidForSlot = itemsTabClass.IsItemValidForSlot
	if type(isItemValidForSlot) ~= "function" then return end

	itemsTabClass.IsItemValidForSlot = function(self, item, slotName, ...)
		if isItemValidForSlot(self, item, slotName, ...) then return true end
		if type(item) ~= "table" or item.type ~= "Flask" or not item.base then return false end
		local subType = item.base.subType
		if slotName == "Flask 1" and subType == "Life" then return true end
		if slotName == "Flask 2" and subType == "Mana" then return true end
		return false
	end
	itemsTabClass.superpoeFlaskSlotCompatibilityInstalled = true
end

function compatibility.install(modLib)
	if modLib.superpoeItemAffixCompatibilityInstalled then return end
	if not common.classes.Item then LoadModule("Classes/Item") end
	local itemClass = common.classes.Item
	-- Newer PoB versions handle bonded rune and idol scope in their item class.
	local useBondedCompatibility = itemClass and not itemClass.GetActiveModListForSlotNum
	if useBondedCompatibility then installLocalIdolBonding(itemClass) end
	installFlaskSlotCompatibility()
	local parseMod = modLib.parseMod
	modLib.parseMod = function(line, ...)
		local mods, extra = parseMod(line, ...)
		if (not mods or extra) and type(line) == "string" then
			local percent = tonumber(line:match("^Gain (%d+)%% of maximum Life as Extra maximum Runic Ward$"))
			if percent then
				return {
					modLib.createMod("Ward", "BASE", 1, { type = "PercentStat", stat = "Life", percent = percent }),
				}, nil
			end
			if line == idolUnlockLine or line == otherIdolUnlockLine then
				return { modLib.createMod("SocketedIdolsUseBondedModifiers", "FLAG", true) }, nil
			end
			if useBondedCompatibility then
				local body = line:match("^Bonded: ([^\r\n]+)$")
				if body then
					local bodyMods, bodyExtra = parseMod(body, ...)
					if bodyMods and bodyMods[1] and not bodyExtra then
						local bondedMods = copyTable(bodyMods)
						for _, mod in ipairs(bondedMods) do
							mod[#mod + 1] = { type = "Condition", var = bondedCondition }
						end
						return bondedMods, nil
					end
				end
			end
		end
		return mods, extra
	end
	modLib.superpoeItemAffixCompatibilityInstalled = true
end

return compatibility
