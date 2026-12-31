import type { Entity } from './catalog.ts'

export function emotionMaterials(rows: readonly Entity[]) {
  const materials = new Map<string, Entity>()
  for (const row of rows) {
    if (row.ref.kind !== 'craft' || !/^LiquidEmotions:.*\/(?:Endgame)?DistilledEmotion\d+$/.test(row.ref.id)) continue
    const key = row.name.split('Liquid ')[1]
    if (key) materials.set(key, row)
  }
  return materials
}

export function recipeMatches(row: Entity, slots: readonly string[]) {
  const recipe = row.passive?.recipe
  return recipe?.length === 3 && slots.every((key, i) => !key || key === recipe[i])
}

export function indexRecipes(rows: Entity[]) {
  const materials = emotionMaterials(rows)
  for (const [i, row] of rows.entries()) {
    const recipe = row.passive?.recipe
    if (!recipe?.length) continue
    const names = recipe.map(key => materials.get(key)?.zhCN || key)
    rows[i] = { ...row, aliases: [...row.aliases, '涂油配方', ...recipe, ...names, names.join(' + ')] }
  }
}
