const assert = require('node:assert/strict')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { app, BrowserWindow } = require('electron')

const root = process.argv[2]
app.setPath('userData', join(root, 'electron-share-window'))
app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 720, height: 460, title: 'Electron filter share dialog fixture' })
  await window.loadFile(join(root, 'filter-share.html'))
  const decoded = {}
  for (const name of ['global', 'global-draft', 'cn', 'legacy']) {
    const code = readFileSync(join(root, `nsh-share-${name}.txt`), 'utf8')
    assert.match(code, /^POE2F[A-Za-z0-9+/]+=*$/)
    const result = await window.webContents.executeJavaScript(`window.submitFixtureShare(${JSON.stringify(code)})`)
    assert.ok(result?.plan, `Electron's import dialog did not decode ${name}`)
    decoded[name] = result
  }
  writeFileSync(join(root, 'electron-share-decoded.json'), JSON.stringify(decoded, null, 2))
  console.log('PASS Electron import dialog decoded all NSH share codes before the save callback')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
