import { parseSkillsXml } from '@/engine/skills'
import { loadSkillCatalog, resolveSkillCatalogEntry, getLocalizedSkillName } from '@/engine/skillCatalog'
import { parseEquipmentXml } from '@/engine/equipment'
import { loadItemIconIndex, resolveItemIcon } from '@/engine/itemIcons'
import { getTreeAssetSprite, loadTreeAssetIndex } from '@/engine/treeAssetIndex'
import type { TreeData } from '@/types/tree'
import type { ImageSpec, StorySlide } from '@/types/agentProject'
import { readTree } from './core/lab'

type Point = { x: number; y: number }
export async function renderPicture(xml: string, spec: ImageSpec, tree?: TreeData, annotate = true) {
  const canvas = document.createElement('canvas')
  canvas.width = 1600
  canvas.height = 1000
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#101113'
  ctx.fillRect(0, 0, 1600, 1000)
  const anchors = new Map<string, Point>()
  const images = new Map<string, Promise<HTMLImageElement | null>>()
  function load(src?: string) {
    if (!src?.startsWith('/assets/')) return Promise.resolve(null)
    if (!images.has(src)) {
      const image = new Image()
      image.src = src
      images.set(
        src,
        image.decode().then(
          () => image,
          () => null,
        ),
      )
    }
    return images.get(src)!
  }
  if (spec.kind === 'skills') {
    const groups = parseSkillsXml(xml).groups
    const list = spec.groups || []
    if (!list.length || list.length > 4) throw Error('每张技能图可显示 1 到 4 组')
    const catalog = await loadSkillCatalog()
    const height = 940 / list.length
    for (const [i, id] of list.entries()) {
      const group = groups.find((g) => g.id === id)
      if (!group?.gems.length) throw Error('对应技能组已失效，请重新选择')
      const y = 30 + i * height
      const big = list.length === 1
      const sets = group.weaponSets.filter((n) => n <= 2)
      ctx.fillStyle = '#1f1f1f'
      ctx.beginPath()
      ctx.roundRect(28, y, 1544, height - 14, 18)
      ctx.fill()
      anchors.set(id, { x: 50, y: y + 30 })
      ctx.fillStyle = '#e8c994'
      ctx.font = big ? 'bold 44px sans-serif' : 'bold 29px sans-serif'
      ctx.fillText(
        [
          group.label || group.gems[0].name,
          id,
          group.enabled ? '启用' : '禁用',
          group.includeInFullDps ? '计入 Full DPS' : '',
          sets.length ? '武器组 ' + sets.join('/') : '',
        ]
          .filter(Boolean)
          .join('  ·  '),
        55,
        y + (big ? 82 : 46),
        1460,
      )
      const w = 1490 / group.gems.length
      for (const [j, gem] of group.gems.entries()) {
        const detail = resolveSkillCatalogEntry(gem, catalog)
        const icon = await load(detail?.icon || undefined)
        const x = 55 + w * j
        const size = Math.max(1, Math.min(big ? 260 : 130, height - 170, w - 18))
        const top = y + 68 + (height - 170 - size) / 2
        ctx.globalAlpha = gem.enabled ? 1 : 0.55
        if (icon && size > 0) ctx.drawImage(icon, x + (w - size) / 2, top, size, size)
        ctx.textAlign = 'center'
        if (!icon) {
          ctx.fillStyle = '#393632'
          ctx.fillRect(x + (w - size) / 2, top, size, size)
          ctx.font = 'bold ' + Math.floor(size * 0.45) + 'px sans-serif'
          ctx.fillStyle = '#e8c994'
          ctx.fillText(gem.name.slice(0, 1), x + w / 2, top + size * 0.66, size)
        }
        ctx.fillStyle = '#eee'
        ctx.font = big ? 'bold 42px sans-serif' : 'bold 24px sans-serif'
        ctx.fillText(
          getLocalizedSkillName(gem, detail, 'zh-rCN') || gem.name,
          x + w / 2,
          top + size + (big ? 62 : 29),
          w - 12,
        )
        ctx.font = big ? '32px sans-serif' : '21px sans-serif'
        ctx.fillStyle = '#bbb'
        ctx.fillText(
          'Lv. ' + gem.level + '   品质 ' + gem.quality + '%' + (gem.enabled ? '' : ' · 禁用'),
          x + w / 2,
          top + size + (big ? 117 : 58),
          w - 12,
        )
        ctx.textAlign = 'left'
        ctx.globalAlpha = 1
      }
    }
  } else if (spec.kind === 'equipment') {
    const gear = parseEquipmentXml(xml)
    const set = gear?.itemSets.find((s) => s.id === gear.activeItemSetId) || gear?.itemSets[0]
    const slots =
      set?.slots.filter(
        (s) => gear?.itemsById[s.itemId] && (spec.slots?.length ? spec.slots.includes(s.name) : s.active),
      ) || []
    if (!slots.length) throw new Error('找不到已装备的槽位')
    const index = await loadItemIconIndex()
    const cols = slots.length === 1 ? 1 : Math.ceil(Math.sqrt(slots.length * 1.55))
    const w = 1540 / cols,
      h = 940 / Math.ceil(slots.length / cols)
    for (const [i, s] of slots.entries()) {
      const item = gear!.itemsById[s.itemId]
      const x = 30 + (i % cols) * w,
        y = 30 + Math.floor(i / cols) * h
      anchors.set(s.name, { x: x + 40, y: y + 40 })
      ctx.fillStyle = '#1d1e20'
      ctx.beginPath()
      ctx.roundRect(x + 6, y + 6, w - 12, h - 12, 18)
      ctx.fill()
      ctx.fillStyle = '#e8c994'
      ctx.font = 'bold 26px sans-serif'
      ctx.fillText(s.name, x + 25, y + 48, w - 52)
      const img = await load(resolveItemIcon(item, index))
      const big = slots.length === 1
      if (img) {
        const scale = Math.min((big ? 450 : w - 55) / img.width, (h - 125) / img.height, 4)
        ctx.drawImage(
          img,
          x + (big ? 540 : w) / 2 - (img.width * scale) / 2,
          y + h / 2 - (img.height * scale) / 2,
          img.width * scale,
          img.height * scale,
        )
      }
      ctx.fillStyle = '#eee'
      ctx.font = '25px sans-serif'
      ctx.fillText(item.name || item.baseType, x + 25, y + h - 35, w - 52)
      if (big) {
        ctx.fillStyle = '#f4d49f'
        ctx.font = 'bold 46px sans-serif'
        ctx.fillText(item.name || item.baseType, 590, 176, 900)
        ctx.font = '32px sans-serif'
        ctx.fillStyle = '#c8c8c8'
        ctx.fillText(
          [
            item.rarity,
            item.itemLevel && '物品等级 ' + item.itemLevel,
            item.levelReq && '需求等级 ' + item.levelReq,
            item.quality && '品质 ' + item.quality,
          ]
            .filter(Boolean)
            .join('   ·   '),
          590,
          238,
          900,
        )
        ctx.fillStyle = '#ffffff26'
        ctx.fillRect(590, 280, 860, 2)
        ctx.fillStyle = '#e7e7e7'
        const lines = [...item.runes.map((r) => '符文 · ' + r), ...(item.modifiers || []).map((m) => m.text)]
        const height = Math.min(48, 590 / Math.max(1, lines.length))
        ctx.font = Math.min(32, height * 0.8) + 'px sans-serif'
        lines.forEach((line, j) => ctx.fillText(line, 590, 342 + height * j, 900))
      }
    }
  } else {
    const state = readTree(xml)
    if (!tree || tree.version.version !== state.treeVersion) throw new Error('缺少对应版本的天赋树')
    const all = Object.values(tree.nodes).filter(
      (n) => Number.isFinite(n.x) && Number.isFinite(n.y) && n.type !== 'OnlyImage',
    )
    const picked = new Set([...state.nodes, ...(state.weaponSet1Nodes || []), ...(state.weaponSet2Nodes || [])])
    const selection = new Set(spec.nodes?.length ? spec.nodes : picked)
    const focus = spec.whole ? all : all.filter((n) => selection.has(String(n.id)))
    if (!focus.length) throw new Error('范围内没有可用节点')
    const xs = focus.map((n) => n.x),
      ys = focus.map((n) => n.y)
    const x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      y0 = Math.min(...ys),
      y1 = Math.max(...ys)
    const padding = Math.max(20, Math.min(300, spec.padding ?? 80))
    const scale = Math.min((1600 - 2 * padding) / Math.max(500, x1 - x0), (1000 - 2 * padding) / Math.max(500, y1 - y0))
    for (const n of all)
      anchors.set(String(n.id), { x: 800 + (n.x - (x0 + x1) / 2) * scale, y: 500 + (n.y - (y0 + y1) / 2) * scale })
    const sprites = await loadTreeAssetIndex(state.treeVersion)
    for (const n of all) {
      const a = anchors.get(String(n.id))!
      for (const target of n.out || []) {
        const b = anchors.get(String(target))
        if (!b) continue
        const on = picked.has(String(n.id)) && picked.has(String(target))
        ctx.strokeStyle = on ? '#e6bb79' : '#414448'
        ctx.lineWidth = on ? 4 : 1.5
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.stroke()
      }
    }
    for (const n of all) {
      const id = String(n.id),
        { x, y } = anchors.get(id)!
      if (x < 0 || y < 0 || x > 1600 || y > 1000) continue
      const r = Math.max(3, Math.min(36, scale * (n.type === 'Normal' ? 32 : 53)))
      const sprite = r >= 6 ? getTreeAssetSprite(sprites, n.icon) : null
      const img = sprite ? await load(sprite.src) : null
      ctx.save()
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.clip()
      ctx.fillStyle = picked.has(id) ? '#d9ac63' : '#353739'
      ctx.fill()
      if (img && sprite) ctx.drawImage(img, sprite.x, sprite.y, sprite.width, sprite.height, x - r, y - r, 2 * r, 2 * r)
      ctx.restore()
      ctx.lineWidth = picked.has(id) ? 3 : 1
      ctx.strokeStyle = picked.has(id) ? '#ffe29e' : '#696969'
      ctx.stroke()
    }
  }
  if (spec.kind === 'tree' && !spec.whole && spec.nodes?.length && tree) {
    const target = spec.nodes[spec.nodes.length - 1]
    const node = tree.nodes[target]
    if (node) {
      ctx.fillStyle = '#141414e8'
      ctx.fillRect(34, 830, 1532, 136)
      ctx.fillStyle = '#edcd94'
      ctx.font = 'bold 38px sans-serif'
      ctx.fillText((node.name || target) + '   ·   #' + target, 64, 888, 1460)
      ctx.fillStyle = '#f0f0f0'
      ctx.font = '30px sans-serif'
      ctx.fillText((node.stats || []).join(' · '), 64, 935, 1460)
    }
  }
  const visible = [...anchors].filter(([, p]) => p.x >= 0 && p.x <= 1600 && p.y >= 0 && p.y <= 1000)
  const points = new Map(visible)
  const marks = (spec.hideMarks ? [] : spec.marks || []).map((m) => ({ ...m, point: points.get(m.anchor) }))
  const placed: number[][] = []
  if (annotate)
    marks.forEach(({ point, label }, i) => {
      if (!point) return
      const x = Math.max(8, Math.min(point.x + 42, 1190))
      const y0 = Math.max(48, Math.min(point.y - 52, spec.kind === 'tree' ? 800 : 940))
      const y =
        Array.from({ length: 30 }, (_, n) => y0 + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 52).find(
          (v) =>
            v >= 48 &&
            v <= (spec.kind === 'tree' ? 800 : 940) &&
            placed.every(([a, b]) => Math.abs(a - x) > 390 || Math.abs(b - v) > 50),
        ) ?? y0
      placed.push([x, y])
      ctx.strokeStyle = '#ecd29d'
      ctx.beginPath()
      ctx.moveTo(point.x, point.y)
      ctx.lineTo(x, y)
      ctx.stroke()
      ctx.fillStyle = '#ecd29d'
      ctx.fillRect(x, y - 30, 384, 46)
      ctx.fillStyle = '#141414'
      ctx.font = 'bold 23px sans-serif'
      ctx.fillText(i + 1 + ' · ' + label, x + 10, y, 360)
    })
  return { url: canvas.toDataURL('image/png'), marks, anchors: visible.map(([id]) => id) }
}

export async function makeDeck(slides: StorySlide[], resolve: (version: string) => string, tree?: TreeData) {
  const { default: Pptx } = await import('pptxgenjs')
  const ppt = new Pptx()
  ppt.layout = 'LAYOUT_WIDE'
  ppt.title = '构筑讲解'
  ppt.author = 'SuperPoE2'
  for (const [i, s] of slides.entries()) {
    const page = ppt.addSlide()
    page.background = { color: '101113' }
    const label = { fontFace: 'Microsoft YaHei', color: 'E7C692', margin: 0 }
    page.addText(
      'SUPERPOE2     /     BUILD NOTES                                      ' + String(i + 1).padStart(2, '0'),
      { ...label, x: 0.65, y: 0.48, w: 12, h: 0.36, fontSize: 12, bold: true },
    )
    page.addText(s.title, {
      ...label,
      x: 0.65,
      y: 1.1,
      w: 12,
      h: 0.82,
      fontSize: 30,
      color: 'FFFFFF',
      bold: true,
      fit: 'shrink',
    })
    page.addText(s.body, {
      ...label,
      x: 0.65,
      y: 2.25,
      w: s.image ? 4.2 : 11.9,
      h: 4.4,
      fontSize: 18,
      color: 'DEDEDE',
      valign: 'top',
      fit: 'shrink',
      paraSpaceAfter: 9,
    })
    if (s.image) {
      const pic = await renderPicture(resolve(s.version || 'base'), s.image, tree, false)
      page.addImage({ data: pic.url, x: 5.1, y: 2, w: 7.8, h: 4.875 })
      pic.marks.forEach(({ point, label: text }, index) => {
        if (!point) return
        const x = 5.1 + (point.x * 7.8) / 1600,
          y = 2 + (point.y * 4.875) / 1000
        const left = Math.min(10.4, x + 0.35),
          top = Math.max(2, y - 0.55)
        page.addShape(ppt.ShapeType.line, {
          x: Math.min(left, x),
          y: top,
          w: Math.abs(x - left),
          h: y - top,
          flipH: left > x,
          line: { color: 'F6CC86', width: 2, endArrowType: 'triangle' },
        })
        page.addText(index + 1 + ' · ' + text, {
          ...label,
          color: '161616',
          fill: { color: 'E7C692' },
          x: left,
          y: top,
          w: 2.4,
          h: 0.32,
          fontSize: 12,
          fit: 'shrink',
        })
      })
    }
    page.addNotes(s.notes || s.body)
  }
  return ppt
}
