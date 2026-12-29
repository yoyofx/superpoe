import changelogMarkdown from '../../CHANGELOG.md?raw'

// The changelog uses level-two release headings, bullet lists, and inline code.
const releases = changelogMarkdown
  .split(/^## /m)
  .slice(1)
  .map((section) => {
    const [title, ...lines] = section.trim().split(/\r?\n/)
    const entries = lines.filter(line => line.startsWith('- ')).map(line => line.slice(2))
    return { title, entries }
  })

export function Changelog() {
  return <div className="changelog-releases" lang="zh-CN">
    {releases.map(({ title, entries }) => <section className="about-island changelog-release" key={title}>
      <h2>{title}</h2>
      <ul>
        {entries.map(entry => <li key={entry}>
          {entry.split(/(`[^`]+`)/).map((part, index) => (
            part.startsWith('`') && part.endsWith('`') ? <code key={index}>{part.slice(1, -1)}</code> : part
          ))}
        </li>)}
      </ul>
    </section>)}
  </div>
}
