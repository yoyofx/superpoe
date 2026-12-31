import type { StorySlide } from '../types/agentProject'
import type { TreeData } from '../types/tree'
import { renderPicture } from './visuals'

// Lay out text in a measuring pass. Never trim a paragraph to fit a fixed card.
export async function guideImage(
  slides: StorySlide[],
  resolve: (id: string) => string,
  tree: TreeData | undefined,
  signal: AbortSignal,
) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  const title = 'bold 42px "Microsoft YaHei", sans-serif'
  const body = '28px "Microsoft YaHei", sans-serif'
  const lines = (text: string, font: string) => {
    ctx.font = font
    const output: string[] = []
    for (const paragraph of text.split('\n')) {
      let line = ''
      for (const ch of paragraph) {
        if (ctx.measureText(line + ch).width > 1070) {
          output.push(line)
          line = ''
        }
        line += ch
      }
      output.push(line)
    }
    return output
  }
  let height = 64
  const blocks = slides.map((slide, index) => {
    signal.throwIfAborted()
    const heading = lines(String(index + 1).padStart(2, '0') + '   ' + slide.title, title)
    const text = lines(slide.body, body)
    height += heading.length * 60 + text.length * 46 + 110 + (slide.image ? 700 : 0)
    if (height > 30000) throw Error('长图超过安全尺寸，请拆分讲解或导出离线攻略')
    return { slide, heading, text }
  })
  canvas.width = 1200
  canvas.height = height
  ctx.fillStyle = '#101113'
  ctx.fillRect(0, 0, 1200, height)
  ctx.textBaseline = 'top'
  let y = 64
  for (const { slide, heading, text } of blocks) {
    signal.throwIfAborted()
    ctx.fillStyle = '#e8c994'
    ctx.font = title
    for (const line of heading) {
      ctx.fillText(line, 64, y)
      y += 60
    }
    y += 16
    ctx.font = body
    ctx.fillStyle = '#ededed'
    for (const line of text) {
      ctx.fillText(line, 64, y)
      y += 46
    }
    if (slide.image) {
      const pic = await renderPicture(resolve(slide.version || 'base'), slide.image, tree)
      const image = new Image()
      image.src = pic.url
      await image.decode()
      ctx.drawImage(image, 64, y + 20, 1072, 670)
      y += 700
    }
    ctx.fillStyle = '#343434'
    ctx.fillRect(64, y + 36, 1072, 2)
    y += 94
  }
  return new Promise<Blob>((ok, fail) =>
    canvas.toBlob((blob) => (blob ? ok(blob) : fail(Error('长图生成失败'))), 'image/png'),
  )
}
