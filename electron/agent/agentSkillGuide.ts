import { existsSync, readFileSync } from 'node:fs'

import { parseSkillGuide, type SkillGuideEntry } from '../../src/agent/core/skills/parseSkillGuide.js'

let builtinGuide: ReadonlyMap<string, SkillGuideEntry> | undefined

export function loadBuiltinSkillGuide(): ReadonlyMap<string, SkillGuideEntry> {
  if (builtinGuide) return builtinGuide

  const paths = [
    new URL('../../../src/agent/core/skills/SKILL.md', import.meta.url), // Compiled desktop app.
    new URL('../../src/agent/core/skills/SKILL.md', import.meta.url), // Source runtime and tests.
  ]
  try {
    const file = paths.find((path) => existsSync(path))
    if (!file) throw new Error('Built-in SKILL.md is missing')

    builtinGuide = parseSkillGuide(readFileSync(file, 'utf8'))
  } catch (error) {
    console.warn('[agent] Could not load the built-in Skills guide', error)
  }
  return builtinGuide ??= new Map()
}
