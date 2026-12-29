import { writeFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-wasm'
import { toolbarOrder, toolbarWidth } from '../../src/types/gameOverlays.ts'
import { toolbarFeatureIcons, toolbarSettingsIcon } from '../../src/components/overlays/toolbarIcons.ts'
import { superpoe2ToolbarLogoDataUrl } from '../../src/components/overlays/superpoe2ToolbarLogo.ts'

// The settings preview and Win32 window use the same sprites. Keep the paths
// shared with Electron; neither NSH renderer needs an SVG decoder or browser.
const definitions = `<defs>
  <linearGradient id="panel" x2="0" y2="1"><stop stop-color="#24261d"/><stop offset="1" stop-color="#171911"/></linearGradient>
  <clipPath id="logo"><rect x="14" y="13" width="24" height="24" rx="5"/></clipPath>
  <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4.5"/></filter>
  <filter id="dot" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="1.5"/></filter>
</defs>`
function base(width, glow) {
  return `<rect x="7" y="7" width="${width - 14}" height="36" rx="7" fill="#6fe78d" opacity="${glow * 0.34}" filter="url(#glow)"/>
    <rect x="8.5" y="8.5" width="${width - 17}" height="33" rx="5.5" fill="url(#panel)" stroke="#58745c"/>
    <path d="M14 9.5H${width - 14}" stroke="white" opacity=".06"/><path d="M14 40.5H${width - 14}" stroke="black" opacity=".45"/>
    <rect x="8.5" y="8.5" width="${width - 17}" height="33" rx="5.5" fill="none" stroke="#8fcf98" opacity="${glow * 0.72}"/>
    <image x="14" y="13" width="24" height="24" clip-path="url(#logo)" xlink:href="${superpoe2ToolbarLogoDataUrl}"/>`
}
const tones = {
  Off: ['#b8ab91', 'none'], Waiting: ['#e6c47d', 'none'], Active: ['#9cdbb4', '#56ae7414'], Failed: ['#eeab96', '#d0634b1a'],
  Market: ['#d9c387', '#c4a6630f'], Settings: ['#d8c290', 'none'],
}
const radar = toolbarFeatureIcons['map-radar'], timer = toolbarFeatureIcons['map-timer']
const sprites = [
  [radar, 'Off', 'RadarOff'], [radar, 'Waiting'], [radar, 'Active', 'RadarActive'], [radar, 'Failed'],
  [timer, 'Off', 'TimerOff'], [timer, 'Active', 'TimerActive'],
  [toolbarFeatureIcons['market-enhancement'], 'Market', 'Market'],
  [toolbarFeatureIcons['reference-browser'], 'Market', 'Reference'],
  [toolbarFeatureIcons.macros, 'Off', 'MacrosOff'],
  [toolbarFeatureIcons.macros, 'Active', 'MacrosActive'],
  [toolbarFeatureIcons['equipment-calculator'], 'Off', 'CalculatorOff'],
  [toolbarFeatureIcons['equipment-calculator'], 'Active', 'CalculatorActive'],
  [toolbarSettingsIcon, 'Settings', 'Settings'],
]
function button(icon, tone, state) {
  const settings = tone === 'Settings'
  const [normal, bg] = tones[tone]
  const color = state && settings ? '#f2dfb2' : normal
  const fill = [bg, '#503f2494', '#42331d'][state]
  const glyph = icon.replace('<svg ', `<svg x="${settings ? 6 : 5}" y="${settings ? 6 : 5}" width="${settings ? 16 : 18}" height="${settings ? 16 : 18}" `).replaceAll('currentColor', color)
  const dot = settings || tone === 'Market' ? '' : `<g opacity="${tone === 'Off' ? 0.72 : 1}">
    ${tone === 'Off' ? '' : `<circle cx="20.5" cy="20.5" r="3.5" fill="${color}" filter="url(#dot)"/>`}
    <circle cx="20.5" cy="20.5" r="3" fill="${color}" stroke="#1a1c14"/></g>`
  return `<g transform="translate(0 ${state === 2 ? 1 : 0})">
    <rect x="${settings ? 0.5 : 1.5}" y="1.5" width="${settings ? 27 : 25}" height="25" rx="4.5" fill="${fill}" stroke="${state ? '#806b46' : 'none'}"/>
    ${glyph}${dot}</g>`
}
function png(width, height, body, zoom) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}">${definitions}${body}</svg>`
  const renderer = new Resvg(svg, { fitTo: { mode: 'zoom', value: zoom } })
  const image = renderer.render()
  const data = Buffer.from(image.asPng())
  image.free()
  renderer.free()
  return data
}
export function toolbarAssets(output) {
  const preview = (w, h, svg) => `data:image/png;base64,${png(w, h, svg, 2).toString('base64')}`
  const assets = {}
  const width = toolbarWidth(toolbarOrder.length)
  for (let count = 0; count <= toolbarOrder.length; count++) {
    const w = toolbarWidth(count)
    assets[`toolbarBase${count}`] = preview(w, 50, base(w, 0.44))
  }
  // Two glow endpoints, then paired buttons (idle/hover/press).
  let atlas = base(width, 0.26) + `<g transform="translate(0 50)">${base(width, 0.58)}</g>`
  sprites.forEach(([icon, tone, name], index) => {
    if (name) assets[`toolbar${name}`] = preview(28, 28, button(icon, tone, 0))
    for (let state = 0; state < 3; state++) {
      const x = ((index % 2) * 3 + state) * 28, y = 100 + Math.floor(index / 2) * 28
      atlas += `<g transform="translate(${x} ${y})">${button(icon, tone, state)}</g>`
    }
  })
  writeFileSync(`${output}.toolbar.png`, png(width, 100 + Math.ceil(sprites.length / 2) * 28, atlas, 3))
  return assets
}
