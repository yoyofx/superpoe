export interface SkillGuideEntry {
  description: string
  instructions: string
}

export function parseSkillGuide(source: string): ReadonlyMap<string, SkillGuideEntry> {
  const guide = new Map<string, SkillGuideEntry>()
  const markdown = source.replace(/\r\n/g, '\n')
  const sections = markdown.split(/^## (skill_[a-z_]+)[ \t]*$/m)
  for (let index = 1; index < sections.length; index += 2) {
    const name = sections[index]
    const [description, ...details] = sections[index + 1].trim().split(/\n[ \t]*\n/)
    const instructions = details.join('\n\n').trim()
    if (description && instructions) guide.set(name, { description: description.replace(/\n/g, ' '), instructions })
  }
  return guide
}
