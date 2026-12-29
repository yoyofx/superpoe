import markdown from '../../CHANGELOG.md?raw'

export const releases = markdown.split(/^## /m).slice(1).map(section => {
  const [title, ...lines] = section.trim().split(/\r?\n/)
  const entries = lines.filter(line => line.startsWith('- ')).map(line => line.slice(2))
  return { title, entries }
})
