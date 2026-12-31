import { useState } from 'react'
import { rollOptions, rollPreview } from './rolls'
export function RollPreview({ lines }: { lines: readonly string[] }) {
  const versions = rollOptions(lines, '版本'),
    variants = rollOptions(lines, '变体')
  const [version, changeVersion] = useState(versions.find((v) => v.label === 'Current')?.id || versions[0]?.id || '')
  const [variant, changeVariant] = useState(variants[0]?.id || '')
  const [roll, setRoll] = useState<Parameters<typeof rollPreview>[3]>('原始')
  return (
    <>
      <div className="kw-tags">
        {versions.length > 0 && (
          <select aria-label="暗金版本" value={version} onChange={(e) => changeVersion(e.target.value)}>
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                版本 {v.id} · {v.label}
              </option>
            ))}
          </select>
        )}
        {variants.length > 0 && (
          <select aria-label="暗金变体" value={variant} onChange={(e) => changeVariant(e.target.value)}>
            {variants.map((v) => (
              <option key={v.id} value={v.id}>
                变体 {v.id} · {v.label}
              </option>
            ))}
          </select>
        )}
        {(['原始', '下限', '中点', '上限'] as const).map((r) => (
          <button key={r} aria-pressed={roll === r} onClick={() => setRoll(r)}>
            {r}
          </button>
        ))}
      </div>
      <small>模板预览 · 中点为算术平均值，可能无法实际取得。试穿请使用真实物品。</small>
      {rollPreview(lines, version, variant, roll).map((s, i) => (
        <p key={i}>{s}</p>
      ))}
    </>
  )
}
