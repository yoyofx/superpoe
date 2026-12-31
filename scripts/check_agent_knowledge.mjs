// Keep the standard restart script in charge of the visible dev instance.
import {spawn} from 'node:child_process'
if(process.platform!=='win32') throw Error('Requires Windows dev:restart')
if(process.env.SUPERPOE_DESKTOP_TEST) throw Error('Unset SUPERPOE_DESKTOP_TEST before running a visible test')
const child=spawn(process.execPath,[process.env.npm_execpath,'run','dev:restart'],{
  env:{...process.env,SUPERPOE_VISIBLE_KNOWLEDGE:'1'},stdio:'inherit'
})
child.on('exit',code=>{process.exitCode=code??1})
