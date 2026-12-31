import {readFileSync,writeFileSync,existsSync,copyFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const base=process.argv[3]||'docs/ai-agent/joint'
const from=process.argv[2]
const docs=readFileSync('docs/ai-agent/compound-acceptance.md','utf8').split(/^### S/gm).slice(1)
assert.equal(docs.length,10)
const cases=docs.map(d=>{
 const id='S'+d.slice(0,2)
 const title=d.split('\n')[0].slice(3).trim()
 const scope=d.split('\n')[2].trim()
 const turns=[...d.matchAll(/^\| ([123]) \| (.+?) \| (.+?) \|/gm)].map(([,n,q,requirement])=>{
   const file=id+'-'+n
   const t=JSON.parse(readFileSync(join(from,file+'.json'),'utf8'))
   if(id==='S10'&&n==='3'&&!existsSync(join(from,'wps-verified.json')))t.blocked='缺少 WPS 进行重开放映。'
   assert.equal(t.q,q)
   assert.ok(t.elapsed>=0&&t.status)
   if(t.ui)delete t.ui.rect
   if(t.result?.offers)for(const c of t.result.offers.candidates)c.id='candidate-'+t.result.offers.candidates.indexOf(c)
   if(t.result?.offers)delete t.result.offers.recommendedId
   const png=file+'.png'
   if(existsSync(join(from,png)))copyFileSync(join(from,png),join(base,png))
   return {...t,requirement}
 })
 assert.equal(turns.length,3)
 return {id,title,scope,turns}
})
const json=JSON.stringify(cases,null,2)
assert.doesNotMatch(json,/sk-[a-zA-Z0-9_-]{20,}|Bearer\s+\S{10,}|POESESSID=|<PathOfBuilding|[A-Z]:\\\\Users\\\\/i)
writeFileSync(join(base,'scenarios.json'),json)
for(const c of cases)console.log(c.id,c.turns.map(t=>[t.status,t.elapsed,t.result?.reason||'',t.actions]))
