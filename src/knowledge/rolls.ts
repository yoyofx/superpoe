type Group = '版本' | '变体'
const header = /^(版本|变体) (\d+) ·\s*(.*)$/
export function rollOptions(lines: readonly string[], kind: Group) {
  return lines.flatMap((line) => {
    const m = line.match(header)
    return m?.[1] === kind ? [{ id: m[2], label: m[3] }] : []
  })
}
export function rollPreview(
  lines: readonly string[],
  version: string,
  variant: string,
  roll: '原始' | '下限' | '中点' | '上限',
) {
  return lines.flatMap((line) => {
    if (header.test(line)) return []
    const gates = [...line.matchAll(/【(版本|变体) ([\d, ]+)】/g)]
    if (
      !gates.every((m) =>
        m[2]
          .split(',')
          .map((id) => id.trim())
          .includes(m[1] === '版本' ? version : variant),
      )
    )
      return []
    const text = line.replace(/【(?:版本|变体) [\d, ]+】/g, '')
    if (roll === '原始') return [text]
    return [
      text.replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (_, a, b) => {
        const lo = Math.min(+a, +b),
          hi = Math.max(+a, +b)
        if (!Number.isFinite(lo + hi)) return _
        return String(roll === '下限' ? lo : roll === '上限' ? hi : Number(((lo + hi) / 2).toFixed(6)))
      }),
    ]
  })
}
