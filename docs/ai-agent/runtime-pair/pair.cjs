const {app}=require('electron')
const path=require('node:path')
const root=path.join(process.env.APPDATA,'SuperPoE2')
app.setPath('userData',root)
app.disableHardwareAcceleration()
app.whenReady().then(async()=>{
 const {AgentSettingsStore}=await import(require('node:url').pathToFileURL(path.resolve('dist-electron/electron/agent/agentSettings.js')).href)
 const provider=new AgentSettingsStore(path.join(root,'agent/settings.json'),()=>{}).getModelProvider()
 if(!provider)throw Error('no-provider')
 if(process.env.PI_PRECHECK!=='1'){
 globalThis.spModel=provider
 await import('./pair.mjs')
 }
 console.log('lab complete')
 app.exit(0)
}).catch(e=>{console.error('init error',e.reason||e.name,String(e.message).slice(0,100));app.exit(1)})


