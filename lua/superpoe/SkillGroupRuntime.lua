local M = {}

local installed = false
local unpackValues = unpack or table.unpack

local function pack(...)
	return { n = select("#", ...), ... }
end

local function safeString(value)
	if value == nil then return "" end
	return tostring(value)
end

local function stripText(value)
	if type(value) ~= "string" then return "" end
	if type(StripEscapes) == "function" then
		return StripEscapes(value)
	end
	return (value:gsub("%^%d", ""))
end

local function stableHash(value)
	local first = 5381
	local second = 52711
	for index = 1, #value do
		local byte = value:byte(index)
		first = (first * 33 + byte) % 2147483647
		second = (second * 65599 + byte) % 2147483647
	end
	return string.format("%08x%08x", first, second)
end

local function xmlOriginId(skillSetId, xmlIndex)
	return "xml:" .. tostring(skillSetId) .. ":" .. tostring(xmlIndex)
end

local function snapshotXmlGems(node)
	local gems = {}
	for _, child in ipairs(node or {}) do
		if type(child) == "table" and child.elem == "Gem" then
			local attrib = child.attrib or {}
			gems[#gems + 1] = {
				skillId = safeString(attrib.skillId),
				gemId = safeString(attrib.gemId),
				nameSpec = safeString(attrib.nameSpec),
			}
		end
	end
	return gems
end

local function annotateXmlSkills(xml)
	if type(xml) ~= "table" then return end
	local counts = {}
	for _, node in ipairs(xml) do
		if type(node) == "table" and node.elem == "Skill" then
			counts[1] = (counts[1] or 0) + 1
			node.__superpoeXmlIndex = counts[1]
			node.__superpoeXmlSkillSetId = 1
		elseif type(node) == "table" and node.elem == "SkillSet" then
			local skillSetId = tonumber(node.attrib and node.attrib.id) or 1
			counts[skillSetId] = counts[skillSetId] or 0
			for _, child in ipairs(node) do
				if type(child) == "table" and child.elem == "Skill" then
					counts[skillSetId] = counts[skillSetId] + 1
					child.__superpoeXmlIndex = counts[skillSetId]
					child.__superpoeXmlSkillSetId = skillSetId
				end
			end
		end
	end
end

local function firstGemSkillId(gem)
	if type(gem) ~= "table" then return "" end
	if gem.skillId ~= nil then return safeString(gem.skillId) end
	if gem.gemData and gem.gemData.grantedEffectId then return safeString(gem.gemData.grantedEffectId) end
	if gem.grantedEffect and gem.grantedEffect.id then return safeString(gem.grantedEffect.id) end
	return ""
end

local function gemIdentity(gem)
	if type(gem) ~= "table" then return "" end
	local skillId = firstGemSkillId(gem)
	local gemId = ""
	if gem.gemData then gemId = safeString(gem.gemData.gameId or gem.gemData.id) end
	if gemId == "" then gemId = safeString(gem.gemId) end
	if skillId ~= "" or gemId ~= "" then
		return skillId .. ":" .. gemId
	end
	return safeString(gem.nameSpec)
end

local function groupSignature(group)
	local sets = {}
	for set = 1, 3 do
		if group["set" .. set] ~= false then sets[#sets + 1] = tostring(set) end
	end
	local gems = group.gemList or {}
	local gemParts = {}
	for index, gem in ipairs(gems) do
		gemParts[index] = gemIdentity(gem)
	end
	return table.concat({
		safeString(group.source),
		safeString(group.slot),
		safeString(group.label),
		table.concat(sets, ","),
		table.concat(gemParts, ","),
	}, "|")
end

local function canonicalizeGroups(skillsTab)
	local groups = skillsTab and skillsTab.socketGroupList
	if type(groups) ~= "table" then return end
	local occurrences = {}
	for _, group in ipairs(groups) do
		if type(group) == "table" then
			if group.__superpoeXmlIndex then
				group.__superpoeId = xmlOriginId(group.__superpoeXmlSkillSetId or 1, group.__superpoeXmlIndex)
			else
				local signature = groupSignature(group)
				local hash = stableHash(signature)
				local ordinal = (occurrences[hash] or 0) + 1
				occurrences[hash] = ordinal
				group.__superpoeId = "gen:" .. hash .. ":" .. tostring(ordinal)
				group.__superpoeGeneratedSignature = signature
			end
		end
	end
end

local function ensureGroupId(skillsTab, group)
	if type(group) ~= "table" then return nil end

	local loadingNode = skillsTab and skillsTab.__superpoeLoadingNode
	if loadingNode and loadingNode.__superpoeXmlIndex then
		if loadingNode.attrib and loadingNode.attrib.removed == "true" then
			group.__superpoeId = nil
			return nil
		end
		local skillSetId = skillsTab.__superpoeLoadingSkillSetId
			or loadingNode.__superpoeXmlSkillSetId
			or 1
		group.__superpoeXmlIndex = loadingNode.__superpoeXmlIndex
		group.__superpoeXmlSkillSetId = skillSetId
		group.__superpoeXmlGems = snapshotXmlGems(loadingNode)
		group.__superpoeId = xmlOriginId(skillSetId, loadingNode.__superpoeXmlIndex)
		return group.__superpoeId
	end

	if group.__superpoeXmlIndex then
		group.__superpoeId = xmlOriginId(group.__superpoeXmlSkillSetId or 1, group.__superpoeXmlIndex)
		return group.__superpoeId
	end

	canonicalizeGroups(skillsTab)
	for _, candidate in ipairs(skillsTab and skillsTab.socketGroupList or {}) do
		if candidate == group then return group.__superpoeId end
	end

	local signature = groupSignature(group)
	local hash = stableHash(signature)
	local ordinal = 1
	for _, candidate in ipairs(skillsTab and skillsTab.socketGroupList or {}) do
		if candidate ~= group and not candidate.__superpoeXmlIndex
			and groupSignature(candidate) == signature then
			ordinal = ordinal + 1
		end
	end
	group.__superpoeId = "gen:" .. hash .. ":" .. tostring(ordinal)
	group.__superpoeGeneratedSignature = signature
	return group.__superpoeId
end

local function serializeGem(gem)
	local gemData = gem.gemData
	local grantedEffect = gem.grantedEffect or (gemData and gemData.grantedEffect)
	local name = gem.nameSpec or (gemData and gemData.name) or (grantedEffect and grantedEffect.name) or "Unknown skill"
	local skillId = gem.skillId
		or (gemData and gemData.grantedEffectId)
		or (grantedEffect and grantedEffect.id)
		or ""
	return {
		name = stripText(name),
		skillId = safeString(skillId),
		gemId = safeString(gemData and gemData.gameId or gem.gemId),
		variantId = safeString(gemData and gemData.variantId),
		level = tonumber(gem.level) or 1,
		quality = tonumber(gem.quality) or 0,
		enabled = gem.enabled ~= false,
		fromItem = gem.fromItem == true and true or nil,
		fromTree = gem.fromTree == true and true or nil,
	}
end

function M.activeSkillMetadata(activeSkill)
	local activeEffect = activeSkill and activeSkill.activeEffect
	local grantedEffect = activeEffect and activeEffect.grantedEffect
	local sourceGem = activeEffect and (activeEffect.gemData
		or (activeEffect.srcInstance and activeEffect.srcInstance.gemData))
	local parentGrantedEffect = sourceGem and sourceGem.grantedEffect
	local skillId = grantedEffect and grantedEffect.id
	local parentSkillId = parentGrantedEffect and parentGrantedEffect.id
	if parentSkillId == skillId then parentSkillId = nil end
	local parentSkillName = sourceGem and stripText(sourceGem.name or sourceGem.baseTypeName or "") or ""
	if parentSkillName == "" then parentSkillName = nil end
	local flags = activeEffect and (activeEffect.statSetCalcs and activeEffect.statSetCalcs.skillFlags
		or activeEffect.statSet and activeEffect.statSet.skillFlags) or {}
	local skillTypes = activeSkill and (activeSkill.skillTypes or (grantedEffect and grantedEffect.skillTypes)) or {}
	local isAttack = flags.attack or (SkillType and SkillType.Attack and skillTypes[SkillType.Attack])
	local isSpell = flags.spell or (SkillType and SkillType.Spell and skillTypes[SkillType.Spell])
	return {
		skillId = skillId,
		skillPart = activeSkill and activeSkill.skillPartName or nil,
		trigger = activeSkill and activeSkill.infoTrigger or nil,
		hidden = grantedEffect and grantedEffect.hidden == true or false,
		parentSkillId = parentSkillId,
		parentSkillName = parentSkillName,
		skillType = isAttack and "attack" or isSpell and "spell" or "other",
	}
end

function M.findActiveSkillIndex(group, activeSkill)
	if type(group) ~= "table" or type(activeSkill) ~= "table" then return nil end
	local lists = { group.displaySkillListCalcs, group.displaySkillList }
	for _, list in ipairs(lists) do
		if type(list) == "table" then
			for index, candidate in ipairs(list) do
				if candidate == activeSkill then return index end
			end
		end
	end

	local activeEffect = activeSkill.activeEffect
	local targetId = activeEffect and activeEffect.grantedEffect and activeEffect.grantedEffect.id
	if not targetId then return nil end
	local targetSource = activeEffect and activeEffect.srcInstance
	for _, list in ipairs(lists) do
		if type(list) == "table" and #list > 0 then
			local singleMatch
			local matchCount = 0
			for index, candidate in ipairs(list) do
				local candidateEffect = candidate and candidate.activeEffect
				local candidateId = candidateEffect and candidateEffect.grantedEffect and candidateEffect.grantedEffect.id
				if candidateId == targetId then
					if targetSource and candidateEffect.srcInstance == targetSource then
						return index
					end
					matchCount = matchCount + 1
					singleMatch = index
				end
			end
			if matchCount == 1 then return singleMatch end
		end
	end
	return nil
end

function M.activeSkillIdentity(build, activeSkill)
	local group = activeSkill and activeSkill.socketGroup
	if not group then return nil end
	local skillsTab = build and build.skillsTab
	local groupId = ensureGroupId(skillsTab, group)
	if not groupId then return nil end
	local metadata = M.activeSkillMetadata(activeSkill)
	return {
		groupId = groupId,
		activeSkillIndex = M.findActiveSkillIndex(group, activeSkill),
		skillId = metadata.skillId,
	}
end

function M.activeSkillKey(build, activeSkill)
	local identity = M.activeSkillIdentity(build, activeSkill)
	if not identity then return nil end
	return identity.groupId
		.. "|" .. tostring(identity.activeSkillIndex or "")
		.. "|" .. tostring(identity.skillId or "")
end

function M.markActiveSkillName(build, activeSkill, displayName)
	local identity = M.activeSkillIdentity(build, activeSkill)
	if not identity then return displayName end
	return displayName
		.. "@@SUPERPOE_DPS:" .. identity.groupId
		.. "|" .. tostring(identity.activeSkillIndex or "")
		.. "|" .. tostring(identity.skillId or "")
		.. "@@"
end

function M.parseDpsMarker(value)
	local text = tostring(value or "")
	local plain, groupId, indexText, skillId = text:match("^(.-)@@SUPERPOE_DPS:([^|]+)|([^|]*)|(.-)@@$")
	if plain then
		return {
			name = plain,
			groupId = groupId,
			activeSkillIndex = tonumber(indexText),
			skillId = skillId ~= "" and skillId or nil,
		}
	end
	local legacyName, legacyGroup, legacySkill = text:match("^(.-)@@SUPERPOE_DPS:([^:]+):(.-)@@$")
	if legacyName then
		return {
			name = legacyName,
			groupId = legacyGroup,
			skillId = legacySkill ~= "" and legacySkill or nil,
		}
	end
	return { name = text }
end

function M.findGroupIndexById(build, groupId)
	local skillsTab = build and build.skillsTab
	local groups = skillsTab and skillsTab.socketGroupList or {}
	canonicalizeGroups(skillsTab)
	local target = tostring(groupId)
	for index, group in ipairs(groups) do
		if group.__superpoeId == target then return index, group end
	end
	return nil, nil
end

function M.resolveGroup(build, groupId, fallback)
	local skillsTab = build and build.skillsTab
	local groups = skillsTab and skillsTab.socketGroupList or {}
	if groupId == nil or tostring(groupId) == "" then
		local fallbackIndex = tonumber(fallback) or tonumber(build and build.mainSocketGroup) or 1
		return fallbackIndex, groups[fallbackIndex]
	end
	local index, group = M.findGroupIndexById(build, groupId)
	if group then return index, group end
	local numeric = tonumber(groupId)
	if numeric and numeric >= 1 then
		return numeric, groups[numeric]
	end
	return nil, nil
end

local function serializeActiveSkills(group, calcsModule)
	local activeSkills = {}
	local list = group.displaySkillListCalcs or group.displaySkillList or {}
	for index, skill in ipairs(list) do
		local metadata = M.activeSkillMetadata(skill)
		local label = ""
		if calcsModule and type(calcsModule.getActiveSkillDisplayName) == "function" then
			local ok, value = pcall(calcsModule.getActiveSkillDisplayName, skill)
			if ok and type(value) == "string" then label = stripText(value) end
		end
		if label == "" then
			local grantedEffect = skill.activeEffect and skill.activeEffect.grantedEffect
			label = stripText(grantedEffect and grantedEffect.name or skill.name or "")
		end
		activeSkills[#activeSkills + 1] = {
			index = index,
			label = label,
			skillId = metadata.skillId,
			trigger = metadata.trigger,
			skillPart = metadata.skillPart,
			hidden = metadata.hidden,
			parentSkillId = metadata.parentSkillId,
			parentSkillName = metadata.parentSkillName,
			skillType = metadata.skillType,
		}
	end
	return activeSkills
end

function M.snapshot(build)
	local skillsTab = build and build.skillsTab
	local calcsModule = build and build.calcsTab and build.calcsTab.calcs
	canonicalizeGroups(skillsTab)
	local groups = {}
	for runtimeIndex, group in ipairs(skillsTab and skillsTab.socketGroupList or {}) do
		local id = group.__superpoeId or ensureGroupId(skillsTab, group)
		local serializedGems = {}
		for _, gem in ipairs(group.gemList or {}) do
			serializedGems[#serializedGems + 1] = serializeGem(gem)
		end
		local originGems = group.__superpoeXmlGems
		local editableGemIndexes = {}
		for index, gem in ipairs(serializedGems) do
			local origin = originGems and originGems[index]
			if origin then
				local skillMatches = origin.skillId ~= "" and origin.skillId == gem.skillId
				local gemMatches = origin.gemId ~= "" and origin.gemId == gem.gemId
				local nameMatches = origin.nameSpec ~= "" and stripText(origin.nameSpec) == gem.name
				if skillMatches or gemMatches or nameMatches then
					editableGemIndexes[#editableGemIndexes + 1] = index - 1
				end
			end
		end
		local weaponSets = {}
		for set = 1, 3 do
			if group["set" .. set] ~= false then weaponSets[#weaponSets + 1] = set end
		end
		local label = stripText(group.displayLabel or group.label or "")
		groups[#groups + 1] = {
			id = id,
			runtimeIndex = runtimeIndex,
			xmlIndex = group.__superpoeXmlIndex,
			skillSetId = group.__superpoeXmlSkillSetId and tostring(group.__superpoeXmlSkillSetId) or nil,
			editable = group.__superpoeXmlIndex ~= nil,
			editableGemIndexes = editableGemIndexes,
			xmlGemCount = originGems and #originGems or 0,
			enabled = group.enabled ~= false,
			includeInFullDps = group.includeInFullDPS == true,
			source = group.source,
			slot = group.slot,
			label = label ~= "" and label or nil,
			weaponSets = weaponSets,
			gems = serializedGems,
			activeSkills = serializeActiveSkills(group, calcsModule),
			mainActiveSkill = tonumber(group.mainActiveSkill) or 1,
			mainActiveSkillCalcs = tonumber(group.mainActiveSkillCalcs) or 1,
		}
	end
	local mainIndex = tonumber(build and build.mainSocketGroup) or 1
	return {
		activeSkillSetId = tostring(skillsTab and skillsTab.activeSkillSetId or 1),
		mainGroupId = groups[mainIndex] and groups[mainIndex].id or nil,
		groups = groups,
	}
end

function M.install()
	if installed then return true end
	local skillsTabClass = common and common.classes and common.classes.SkillsTab
	if not skillsTabClass then return false end
	installed = true

	local originalLoad = skillsTabClass.Load
	if originalLoad and not skillsTabClass.__superpoeGroupLoadWrapped then
		skillsTabClass.Load = function(self, xml, fileName)
			self.__superpoeLoadingNode = nil
			self.__superpoeLoadingSkillSetId = nil
			annotateXmlSkills(xml)
			return originalLoad(self, xml, fileName)
		end
		skillsTabClass.__superpoeGroupLoadWrapped = true
	end

	local originalLoadSkill = skillsTabClass.LoadSkill
	if originalLoadSkill and not skillsTabClass.__superpoeGroupLoadSkillWrapped then
		skillsTabClass.LoadSkill = function(self, node, skillSetId)
			local previousNode = self.__superpoeLoadingNode
			local previousSkillSetId = self.__superpoeLoadingSkillSetId
			self.__superpoeLoadingNode = node
			self.__superpoeLoadingSkillSetId = skillSetId
			local results = pack(originalLoadSkill(self, node, skillSetId))
			self.__superpoeLoadingNode = previousNode
			self.__superpoeLoadingSkillSetId = previousSkillSetId
			return unpackValues(results, 1, results.n)
		end
		skillsTabClass.__superpoeGroupLoadSkillWrapped = true
	end

	local originalProcessSocketGroup = skillsTabClass.ProcessSocketGroup
	if originalProcessSocketGroup and not skillsTabClass.__superpoeGroupProcessWrapped then
		skillsTabClass.ProcessSocketGroup = function(self, socketGroup)
			local results = pack(originalProcessSocketGroup(self, socketGroup))
			ensureGroupId(self, socketGroup)
			return unpackValues(results, 1, results.n)
		end
		skillsTabClass.__superpoeGroupProcessWrapped = true
	end

	return true
end

M.ensureGroupId = ensureGroupId
M.canonicalizeGroups = canonicalizeGroups

return M
