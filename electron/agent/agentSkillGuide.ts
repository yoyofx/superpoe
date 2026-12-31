import { existsSync, readFileSync } from 'node:fs'

interface SkillGuideEntry {
  description: string
  instructions: string
}

let builtinGuide: ReadonlyMap<string, SkillGuideEntry> | undefined

export function builtinSkillFile() {
  const paths = [
    new URL('../../../src/agent/core/skills/SKILL.md', import.meta.url), // Compiled desktop app.
    new URL('../../src/agent/core/skills/SKILL.md', import.meta.url), // Source runtime and tests.
  ]
  return paths.find(path=>existsSync(path))
}

export function loadBuiltinSkillGuide(): ReadonlyMap<string, SkillGuideEntry> {
  if (builtinGuide) return builtinGuide
  const guide = new Map<string, SkillGuideEntry>()
  try {
    const file = builtinSkillFile()
    if (!file) throw new Error('Built-in SKILL.md is missing')

    const markdown = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
    const sections = markdown.split(/^## (skill_[a-z_]+)[ \t]*$/m)
    for (let index = 1; index < sections.length; index += 2) {
      const name = sections[index]
      const [description, ...details] = sections[index + 1].trim().split(/\n[ \t]*\n/)
      const instructions = details.join('\n\n').trim()
      if (description && instructions) guide.set(name, { description: description.replace(/\n/g, ' '), instructions })
    }
  } catch (error) {
    console.warn('[agent] Could not load the built-in Skills guide', error)
  }
  builtinGuide = guide
  return guide
}
