function textSection(image: Uint8Array) {
  const view = new DataView(image.buffer, image.byteOffset, image.byteLength)
  if (image.length < 64 || view.getUint16(0, true) !== 0x5a4d) return
  const pe = view.getUint32(0x3c, true)
  if (pe + 24 > image.length || view.getUint32(pe, true) !== 0x4550) return
  const sectionCount = view.getUint16(pe + 6, true)
  const firstSection = pe + 24 + view.getUint16(pe + 20, true)
  if (firstSection + 40 * sectionCount > image.length) return
  for (let section = 0; section < sectionCount; section++) {
    const entry = firstSection + section * 40
    if (view.getUint32(entry, true) !== 0x7865742e || view.getUint32(entry + 4, true) !== 0x74) continue
    const rva = view.getUint32(entry + 12, true)
    const size = view.getUint32(entry + 16, true)
    const start = view.getUint32(entry + 20, true)
    if (start + size > image.length) return
    const code = image.subarray(start, start + size)
    return { code, view, start, rva }
  }
}

export function gameStatesRva(image: Uint8Array): number | undefined {
  const section = textSection(image)
  if (!section) return
  const { code, view, start, rva } = section
  // RIP-relative GameStates signature published in GameHelper2 StaticOffsetsPatterns.cs.
  let slot: number | undefined
  let end = code.indexOf(0xf8, 25)
  while (end !== -1 && end + 6 <= code.length) {
    const at = end - 25
    if (view.getUint32(start + end - 2, true) === 0x48f88b48 && view.getUint32(start + end + 2, true) === 0x50244489 &&
        code[at] === 0x48 && code[at + 1] === 0x39 && code[at + 2] === 0x2d &&
        code[at + 7] === 0x0f && code[at + 8] === 0x85 && code[at + 13] === 0xb9 && code[at + 18] === 0xe8) {
      if (slot !== undefined) return
      slot = rva + at + 7 + view.getInt32(start + at + 3, true)
    }
    end = code.indexOf(0xf8, end + 1)
  }
  return slot
}

export function gameCullRva(image: Uint8Array): number | undefined {
  const section = textSection(image)
  if (!section) return
  const { code, view, start, rva } = section
  // GameHelper2 GameCullSizeFallback: ignore ambiguous matches and truncated operands.
  let address: number | undefined
  for (let at = code.indexOf(0x48); at !== -1 && at + 10 <= code.length; at = code.indexOf(0x48, at + 1)) {
    if (view.getUint32(start + at, true) !== 0x7f558d48 || view.getUint16(start + at + 4, true) !== 0x052b) continue
    if (address !== undefined) return
    address = rva + at + 10 + view.getInt32(start + at + 6, true)
  }
  return address
}
