const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { app, BrowserWindow } = require('electron')

const root = process.argv[2]
app.setPath('userData', join(root, 'electron-zip-window'))
app.disableHardwareAcceleration()

app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 720, height: 460, title: 'Electron filter ZIP download fixture' })
  await window.loadFile(join(root, 'filter-zip.html'))
  const fixtures = JSON.parse(readFileSync(join(root, 'electron-filter-zip-fixtures.json'), 'utf8'))
  for (const [sample, fixture] of Object.entries(fixtures)) {
    const received = new Promise((resolve, reject) => {
      window.webContents.session.once('will-download', (_event, item, contents) => {
        try {
          assert.equal(contents, window.webContents)
          assert.equal(item.getFilename(), `${fixture.detail.name}.zip`)
          item.setSavePath(join(root, `electron-zip-${sample}.zip`))
          item.once('done', (_event, state) => state === 'completed' ? resolve() : reject(new Error(`Electron ZIP ${state}`)))
        } catch (error) { item.cancel(); reject(error) }
      })
    })
    await Promise.all([received, window.webContents.executeJavaScript(`window.downloadFixtureZip(${JSON.stringify(fixture)})`)])
  }
  console.log('PASS Electron downloadZip exported both saved-plan archives from its renderer')
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
