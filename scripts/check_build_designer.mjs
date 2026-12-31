import { build } from 'esbuild'
import { readdirSync } from 'node:fs'
await build({
  entryPoints: ['src/agent/core/designer.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: 'node_modules/.cache/agent-designer.mjs',
})
const { designBuild, parseUniques } = await import('../node_modules/.cache/agent-designer.mjs')
const json = (s) => JSON.parse(readFileSync('public/data/' + s + '.json'))
const bases = json('item-bases').bases
const dir = 'public/pob-lua/Data/Uniques/'
const uniques = parseUniques(
  readdirSync(dir)
    .filter((n) => n.endsWith('.lua'))
    .map((n) => readFileSync(dir + n, 'utf8')),
  readFileSync('public/data/Translate/zh-rCN/Uniques.txt.csv', 'utf8'),
  bases,
)
const data = {
  bases,
  uniques,
  tree: json('tree-web-1_0'),
  skills: Object.values(json('skill-catalog').entries),
  label: (n) => n.name,
}
// Run after build:electron:main. Real sidecar, no model or user data.
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const folder = process.platform === 'darwin' ? 'darwin-arm64' : process.platform + '-' + process.arch
const child = spawn(
  resolve('native/bin', folder, process.platform === 'win32' ? 'luajit.exe' : 'luajit'),
  [resolve(process.env.SUPERPOE_TEST_RUNNER||'native/pob-lua-runner.lua'), resolve('public/pob-lua'), resolve('public/superpoe-lua')],
  { cwd: resolve('public/pob-lua'), windowsHide: true },
)
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
const timeout = setTimeout(() => child.kill(), 300000)
let id = 0
async function request(type, payload) {
  child.stdin.write(JSON.stringify({ type, id: ++id, payload }) + '\n')
  const reply = JSON.parse((await lines.next()).value)
  assert.equal(reply.id, id)
  assert.equal(reply.data.success, true, String(reply.data.error).slice(0, 240))
  return reply.data
}
try {
  assert.equal(JSON.parse((await lines.next()).value).type, 'ready')

  if(process.argv.includes('--quotes')){
    await build({entryPoints:['src/agent/core/gearQuote.ts'],bundle:true,format:'esm',platform:'node',outfile:'node_modules/.cache/check-quotes.mjs'})
    const {gearQuote}=await import('../node_modules/.cache/check-quotes.mjs')
    const calc=q=>request('calculate',q)
    const signal=new AbortController().signal
    const r=await designBuild({text:'围绕猎首做一套电球 BD，预算30神圣，生存优先'},data,calc,signal,()=>{})
    const offer=(base,unique)=>{
      const item=r.gear.find(x=>x.raw.split('\n').includes(base)&&(!unique||x.raw.includes(unique)))
      assert.ok(item,base)
      return {league:'fixture',realm:'global',offers:[{raw:item.raw.replace('+65 to maximum Life','+85 to maximum Life'),id:base,amount:unique?6:1,currency:'divine'}]}
    }
    const test=fn=>gearQuote(r,fn,calc,signal,()=>{})
    const full=await test(async(_,b,u)=>offer(b,u))
    console.log(full.cost,full.trials)
    assert.equal(full.cost,r.gear.length+5)
    assert.equal(full.trials.length,2)
    assert.ok(!full.trials[0].includes(r.candidates[0].ehp.toFixed(1)))
    const multi=await test(async(_,b,u)=>{
      const result=offer(b,u)
      if(b==='Ruby Ring'||b==='Sapphire Ring'){
        const original=result.offers[0]
        result.offers.push({...original,id:b+'-life',amount:2,raw:original.raw.replace('+85 to maximum Life','+125 to maximum Life')})
      }
      return result
    })
    assert.equal(multi.attempts.length,4)
    assert.equal(multi.trials.length,2)
    assert.equal(multi.cost,full.cost+2)
    console.log('checked alternatives',multi.cost,multi.trials)
    const partial=await test(async(_,b,u)=>u?{...offer(b,u),offers:[]}:offer(b,u))
    assert.equal(partial.missing,1)
    assert.equal(partial.trials.length,0)
    await assert.rejects(test(async(_,b,u)=>({...offer(b,u),league:u?'a':'b'})),/赛季/)
  }else if(process.argv.includes('--supports')){
    await build({entryPoints:['electron/agent/supportTrials.ts'],bundle:true,format:'esm',platform:'node',outfile:'node_modules/.cache/check-supports.mjs'})
    const {compareSupports,supportGroup}=await import('../node_modules/.cache/check-supports.mjs')
    const xml=readFileSync('scripts/spec/fixtures/stormweaver.xml','utf8').replace(/<Tree[^>]*>[\s\S]*?<\/Tree>/,'<Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="1" ascendancyInternalId="Sorceress1" masteryEffects="" nodes=""></Spec></Tree>').replace(/mainSocketGroup="1"/,'').replace(/<Skill\b[^>]*>\s*<Gem [^>]*skillId="FirestormPlayer"[\s\S]*?<\/Skill>/,s=>s+'\n'+s.replace(/<Gem [^>]*skillId="Support[^>]+\/>/,''))
    console.log(supportGroup({xml,weaponSet:1,damageBasis:'group:xml:1:7'},'第二组辅助')?.id)
    for(const boss of [false,true]){
      const trial=await compareSupports({xml,weaponSet:1,damageBasis:'group:xml:1:7',configOverrides:{}},'第二组辅助',async q=>{const r=await request('calculate',q);const d=r.data.SkillDetails;console.log(d?.groupId,d?.mode,d?.actor,d?.totalDps,d?.manaPerSecondCost);return r},new AbortController().signal,boss)
      console.log(trial)
      assert.ok(trial&&trial.group==='xml:1:8'&&trial.text.includes('每秒耗蓝'))
    }
  }else if (process.argv.includes('--ui')) {
    globalThis.calculateDesign = (q) => request('calculate', q)
    await import('./check_agent_evidence.mjs')
  } else
    for (const text of [
      '围绕闪电箭设计一套BD，30级，只算升级点',
      '围绕闪电箭设计一套BD，65级，只算升级点',
      '围绕猎首做一套电球 BD，预算30神圣，生存优先',
      '围绕 #45918 构筑一套电球 BD',
      '围绕闪电箭设计一套BD',
      '围绕战士设计一套BD',
      '围绕武僧设计一套BD',
      '围绕女猎手设计一套BD',
      '围绕佣兵设计一套BD',
      '围绕火球设计一套BD',
      '围绕混沌设计一套BD',
    ]) {
      const r = await designBuild(
        { text },
        data,
        async (q) => {
          const a = await request('calculate', q)
          const d = a.data
          console.log(
            d.ClassName,
            d.AscendClassName,
            d.ReqStr,
            d.ReqDex,
            d.ReqInt,
            d.SkillDetails?.groupId,
            d.SkillDetails?.totalDps,
          )
          return a
        },
        new AbortController().signal,
        () => {},
      )
      assert.equal(r.candidates.length, 2)
      for (const c of r.candidates) {
        assert.ok(c.dps > 0 && c.ehp > 0 && c.path.length <= 89 && c.ascend.length <= 6)
        if(text.includes('只算升级点'))assert.ok(c.path.length===r.level-1&&c.ascend.length===0&&!c.xml.includes('UNIQUE'))
        else if(/猎首|#45918|闪电箭/.test(text))assert.ok(c.path.length===89 && c.ascend.length===6)
        const selected=new Set([...c.path,...c.ascend])
        const roots = Object.values(data.tree.nodes).filter(n=>n.type==='ClassStart'||n.type==='AscendClassStart')
        const queue=roots.map(n=>n.id)
        for(const id of queue){
          const n=data.tree.nodes[id]
          for(const next of [...(n.in||[]),...(n.out||[])])if(selected.delete(next))queue.push(next)
        }
        assert.equal(selected.size,0,'unreachable allocated passives')
        assert.equal(new Set(c.path).size, c.path.length)
        if (text.includes('#')) assert.ok(c.path.includes('45918'))
        if (text.includes('猎首')) assert.ok(c.xml.includes('Headhunter'))
        if (text.includes('闪电箭')) assert.equal(r.main, '闪电箭矢')
      }
      console.log(
        r.core,
        r.profession,
        r.ascendancy,
        r.groups.map((g) => g.map((x) => x.name)),
        r.candidates.map((c) => [c.path.length, c.ascend.length, c.dps, c.ehp, c.issues]),
      )
    }
} finally {
  clearTimeout(timeout)
  child.kill()
}
