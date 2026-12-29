import { releases } from '@/engine/releaseNotes'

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
