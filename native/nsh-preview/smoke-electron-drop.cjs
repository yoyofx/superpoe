const assert = require('node:assert/strict')
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { app, BrowserWindow, screen } = require('electron')

const root = process.argv[2]
app.setPath('userData', join(root, 'electron-drop-window'))
app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 380, height: 360, useContentSize: true, resizable: false, alwaysOnTop: true, title: 'Electron drop preview fixture' })
  await window.loadFile(join(root, 'drop.html'))
  const rules = JSON.parse(readFileSync(join(root, 'drop-scenes.json'), 'utf8'))
  const results = {}
  const defaultLabelColors = { text: [200, 200, 200, 1], border: [0, 0, 0, 0], background: [0, 0, 0, 0.7] }
  const evaluate = script => window.webContents.executeJavaScript(script)
  for (const [name, rule] of Object.entries(rules)) {
    const result = await evaluate(`(async () => {
      window.renderDrop(${JSON.stringify(rule)})
      await document.fonts.ready
      const scene = document.querySelector('.fl-loot-scene')
      const label = scene.querySelector('.fl-loot-label')
      const { x, y, width, height } = scene.getBoundingClientRect()
      const beam = scene.querySelector('.fl-loot-beam')
      const icon = scene.querySelector('svg')
      const style = getComputedStyle(label)
      const animation = beam.getAnimations()[0]
      if (animation) { animation.pause(); animation.currentTime = 1300; await animation.ready }
      return {
        bounds: { x: Math.round(x + (width - 260) / 2), y: Math.round(y), width: 260, height: Math.ceil(height) },
        name: label.textContent, font: style.fontSize, textColor: style.color, borderColor: style.borderTopColor, pulse: !!animation,
        backgroundColor: style.backgroundColor,
        temporary: beam.textContent, icon: icon?.outerHTML ?? null, iconWidth: icon?.getBoundingClientRect().width ?? 0,
        facts: Array.from(document.querySelectorAll('.fl-facts div'), row => row.querySelector('dt').textContent + ': ' + row.querySelector('dd').textContent),
      }
    })()`)
    const content = window.getContentBounds()
    const { x, y, width, height } = result.bounds
    const origin = screen.dipToScreenPoint({ x: content.x + x, y: content.y + y })
    const scale = screen.getDisplayMatching(content).scaleFactor
    writeFileSync(join(root, `electron-drop-${name}.json`), JSON.stringify({ ...origin, width, height, scale }))
    const image = join(root, `electron-drop-${name}.png`)
    for (let attempt = 0; !existsSync(image) && attempt < 100; attempt++) await delay(100)
    assert.ok(existsSync(image), `Windows did not capture ${name}`)
    assert.equal(result.name, rule.name)
    assert.equal(result.temporary, rule.effects.beam?.temporary ? 'Temp' : '')
    const field = Object.keys(defaultLabelColors).find(field => name.startsWith(`${field}-`))
    if (field) {
      const channels = rule.effects[field]
      const expected = channels ?? defaultLabelColors[field]
      const expectedAlpha = channels ? (channels[3] ?? 255) / 255 : expected[3]
      const rendered = result[`${field}Color`]
      const [red, green, blue, alpha = 1] = rendered.match(/[\d.]+/g).map(Number)
      assert.deepEqual([red, green, blue], expected.slice(0, 3))
      assert.ok(Math.abs(alpha - expectedAlpha) < 0.005)
    }
    results[name] = result
  }
  if (results.styled) {
    assert.equal(results.styled.font, '22px')
    assert.equal(results.edited.font, '15px')
    assert.equal(results.defaults.font, '18px')
    assert.match(results.styled.icon, /rgb\(179, 128, 245\)/)
    assert.equal(results.defaults.icon, null)
    assert.deepEqual(results.styled.facts, ['Beam: Cyan · Temp', 'Minimap icon: PurpleStar · 1', 'Font: 44Size · #fff0b4', 'Sound: Built-in sound 6 · Volume 150'])
    assert.ok(results.defaults.facts.every(fact => fact.endsWith(': Game default')))
  } else if (results['beam-temporary']) {
    assert.equal(results['beam-temporary'].facts[0], 'Beam: Orange · Temp')
    assert.equal(results['beam-persistent'].facts[0], 'Beam: Orange')
    assert.equal(results['beam-default'].facts[0], 'Beam: Game default')
  } else if (results['icon-color']) {
    const expected = [
      ['icon-color', 'GreenStar · 1', 22], ['icon-shape', 'GreenSquare · 1', 22],
      ['icon-large', 'GreenSquare · 0', 28], ['icon-small', 'GreenSquare · 2', 16], ['icon-default', 'Game default', 0],
    ]
    for (const [sample, summary, width] of expected) {
      assert.equal(results[sample].facts[1], `Minimap icon: ${summary}`)
      assert.equal(results[sample].iconWidth, width)
    }
  }
  writeFileSync(join(root, 'electron-drop-reference.json'), JSON.stringify(results, null, 2))
  console.log('PASS Electron window rendered LootScene and EffectSummary for all fixture rules')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
