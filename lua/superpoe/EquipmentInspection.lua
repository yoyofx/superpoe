-- Shared by the browser Lua worker and the desktop LuaJIT runner.
local function scalarValue(value)
  local valueType = type(value)
  if valueType == "number" or valueType == "string" or valueType == "boolean" then
    return value
  end
  return nil
end

local function decodeFlags(value, source)
  local decoded = {}
  if type(value) ~= "number" then return decoded end
  for name, flag in pairs(source or {}) do
    if type(flag) == "number" and flag ~= 0 and not name:match("Mask$") and AND64(value, flag) == flag then
      table.insert(decoded, name)
    end
  end
  table.sort(decoded)
  return decoded
end

local function serializeTags(mod)
  local tags = {}
  for _, tag in ipairs(mod) do
    if type(tag) == "table" then
      local serialized = {}
      for key, value in pairs(tag) do
        if type(key) == "string" then
          local scalar = scalarValue(value)
          if scalar ~= nil then serialized[key] = scalar end
        end
      end
      table.insert(tags, serialized)
    end
  end
  return tags
end

local function appendTags(target, source)
  for _, tag in ipairs(source or {}) do
    table.insert(target, tag)
  end
  return target
end

local function minionRecipient(mod)
  for _, tag in ipairs(mod) do
    if type(tag) == "table" and tag.type == "SkillType"
      and SkillType and tag.skillType == SkillType.CreatesCompanion then
      return "companion"
    end
  end
  return "minion"
end

local function skillRecipient(keyword)
  local normalized = tostring(keyword or ""):lower()
  if normalized:find("companion", 1, true) then return "companion" end
  if normalized:find("minion", 1, true) then return "minion" end
  return "player"
end

local function skillLevelTag(value)
  local tag = {
    type = "SkillLevel",
    keyword = tostring(value.keyword or "all"):lower(),
  }
  for key, requirement in pairs(value.gemRequirements or {}) do
    local scalar = scalarValue(requirement)
    if type(key) == "string" and scalar ~= nil then tag[key] = scalar end
  end
  return tag
end

local function signature(mod)
  local value = scalarValue(mod.value)
  return table.concat({
    tostring(mod.name or ""),
    tostring(mod.type or ""),
    tostring(value),
    tostring(mod.flags or 0),
    tostring(mod.keywordFlags or 0),
  }, "|")
end

local function serializeMod(mod, line, group, scope, recipient, wrapper, inheritedTags)
  local name = tostring(mod.name or "Unknown")
  local value = mod.value
  local nested = type(value) == "table" and value.mod or nil
  if name == "GemProperty" and type(value) == "table"
    and value.key == "level" and type(value.value) == "number" then
    local tags = appendTags({}, inheritedTags)
    appendTags(tags, serializeTags(mod))
    table.insert(tags, skillLevelTag(value))
    return {{
      name = "SkillLevel",
      type = "BASE",
      value = value.value,
      flags = decodeFlags(mod.flags or 0, ModFlag),
      keywordFlags = decodeFlags(mod.keywordFlags or 0, KeywordFlag),
      tags = tags,
      scope = scope,
      recipient = skillRecipient(value.keyword),
      wrapper = "GemProperty",
      line = line,
      group = group,
    }}
  end
  if (name == "MinionModifier" or name == "ExtraAura") and type(nested) == "table" then
    local nestedRecipient = name == "MinionModifier"
      and minionRecipient(mod)
      or (value.onlyAllies and "ally" or "player-and-allies")
    local tags = appendTags({}, inheritedTags)
    appendTags(tags, serializeTags(mod))
    return serializeMod(nested, line, group, scope, nestedRecipient, name, tags)
  end

  local tags = appendTags({}, inheritedTags)
  appendTags(tags, serializeTags(mod))
  return {{
    name = name,
    type = tostring(mod.type or "Unknown"),
    value = scalarValue(value),
    flags = decodeFlags(mod.flags or 0, ModFlag),
    keywordFlags = decodeFlags(mod.keywordFlags or 0, KeywordFlag),
    tags = tags,
    scope = scope,
    recipient = recipient or "player",
    wrapper = wrapper,
    line = line,
    group = group,
  }}
end

local function inspectItem(raw)
  local item = new("Item"):Item(raw)
  if not item or not item.base then
    error("PoB could not resolve the item base")
  end

  local globalCounts = {}
  local globalList = item.modList or (item.slotModList and item.slotModList[1]) or {}
  for _, mod in ipairs(globalList) do
    if mod.source == item.modSource then
      local key = signature(mod)
      globalCounts[key] = (globalCounts[key] or 0) + 1
    end
  end

  local lines = {}
  local groups = {
    { name = "enchant", values = item.enchantModLines },
    { name = "rune", values = item.runeModLines },
    { name = "implicit", values = item.implicitModLines },
    { name = "explicit", values = item.explicitModLines },
  }
  for _, group in ipairs(groups) do
    for _, modLine in ipairs(group.values or {}) do
      local modifierGroup = group.name
      if modifierGroup == "enchant" then
        for _, tag in ipairs(modLine.modTags or {}) do
          if tag == "clipboard_rune" then modifierGroup = "rune" break end
        end
      end
      local entry = {
        text = tostring(modLine.line or modLine.extra or ""),
        group = modifierGroup,
        -- Metadata can be fully parsed without producing numeric modifiers.
        parsed = not modLine.extra,
        modifiers = {},
      }
      for _, mod in ipairs(modLine.modList or {}) do
        local key = signature(mod)
        local isGlobal = (globalCounts[key] or 0) > 0
        if isGlobal then globalCounts[key] = globalCounts[key] - 1 end
        local serialized = serializeMod(mod, entry.text, modifierGroup, isGlobal and "global" or "local")
        for _, nestedMod in ipairs(serialized) do
          table.insert(entry.modifiers, nestedMod)
        end
      end
      local level, keyword = entry.text:match("^%+(%d+) to Level of all (.-) Skills$")
      if level and keyword then
        local hasSkillLevel = false
        for _, parsedMod in ipairs(entry.modifiers) do
          if parsedMod.name == "SkillLevel" then hasSkillLevel = true end
        end
        if not hasSkillLevel then
          entry.modifiers = {}
          table.insert(entry.modifiers, {
            name = "SkillLevel",
            type = "BASE",
            value = tonumber(level),
            flags = {},
            keywordFlags = {},
            tags = {{ type = "SkillLevel", keyword = keyword:lower() }},
            scope = "global",
            recipient = skillRecipient(keyword),
            wrapper = "GemProperty",
            line = entry.text,
            group = modifierGroup,
          })
        end
      end
      table.insert(lines, entry)
    end
  end

  return {
    baseType = item.baseName,
    itemType = item.type,
    isWeapon = item.base.weapon ~= nil,
    isArmour = item.base.armour ~= nil,
    lines = lines,
  }
end

return inspectItem
