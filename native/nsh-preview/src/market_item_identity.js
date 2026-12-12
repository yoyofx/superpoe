(() => {
  const lower = value => typeof value === 'string' ? value.toLowerCase() : undefined
  const foilFrames = ['uniquefoil', 'foil', 'supporterfoil']
  const uniqueFrames = ['unique', ...foilFrames]
  function uniqueRarity(item) {
    const frame = item.frameType
    const frameId = lower(item.frameTypeId)
    const rarity = lower(item.rarity)
    const variation = item.foilVariation
    if ((frame != null && ![3, 9, 10].includes(frame))
      || (item.frameTypeId != null && !uniqueFrames.includes(frameId))
      || (item.rarity != null && !uniqueFrames.includes(rarity))
      || (variation != null && (!Number.isSafeInteger(variation) || variation < 0))
      || (item.isRelic != null && typeof item.isRelic !== 'boolean')) return undefined
    // The API's optional variation is an index: zero is a valid foil marker.
    if (variation != null || item.isRelic === true || frame === 9 || frame === 10
      || foilFrames.includes(frameId) || foilFrames.includes(rarity)) return 'uniquefoil'
    if (frame === 3 || frameId === 'unique' || rarity === 'unique') return 'unique'
  }

  function matches(item, expected) {
    if (!item || (item.baseType || item.typeLine) !== expected.base) return false
    if (expected.name != null) {
      return item.identified !== false && item.name === expected.name && uniqueRarity(item) === expected.rarity
    }
    const rarity = item.frameType == null ? lower(item.rarity) : ['normal', 'magic', 'rare'][item.frameType]
    return rarity === expected.rarity
  }
  return { matches, uniqueRarity }
})
