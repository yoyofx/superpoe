import {existsSync,readFileSync,writeFileSync,copyFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const base='docs/ai-agent/joint'
const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''))
const items=read(join(base,'scenarios.json'))
const output=[]
const notes={
 S01:'核对天赋连通、宝石等级、装备需求及魔力。所有价格仍为预留，整套实时采购未验证。',
 S02:'首轮与末轮核对 #45918、退点、同组基线及实际焦点。另存不在本场范围内。',
 S03:'双槽实盘报价和单戒预览分开。没有购买，未核实跳转。',
 S04:'第一次修复验证中查价页面变动引发 Vite 整页刷新，中断 S04。这里从首轮重跑。对照战斗模式耗蓝与 EFFECTIVE 首领模式。',
 S05:'额外核验阶段条件与加点路径。模拟装备不代表实际可掉落或符合预算。',
 S06:'重载渲染器，只验证恢复与另存确认入口，未在用户资料中创建副本。',
 S07:'只有当前索引，无法验证历史版本比较。核对本地鞋子数据及符文。',
 S08:'仅第一轮能在开发环境补测。没有干净安装和登录恢复条件。',
 S10:'独立首次导出文件仍在报告顶部，未安装 WPS。'
}
const verify=process.argv.includes('--verify')
const quote=process.argv.includes('--quote')
const target=quote?'quote':verify?'verification':'replay'
const files=process.argv.slice(2).filter(s=>s!=='--verify'&&s!=='--quote')
if(verify){
  notes.S01='第二轮额外授权查询整套官方实价。没有购买。'
  notes.S04='补充触发技能来源与首领配置说明。'
  notes.S05='阶段装备、独立构筑码与重开复算。'
  notes.S07='离线核对符文基础值和实算净变化。未安装第二版资料。'
}
mkdirSync(join(base,target),{recursive:true})
for(const c of items){
 const folder=files.findLast(d=>existsSync(join(d,c.id+'-3.json')))
 if(!folder)continue
 const turns=c.turns.map((t,i)=>{
   const stem=c.id+'-'+(i+1)
   const record=read(join(folder,stem+'.json'))
   assert.equal(record.q,t.q)
   if(record.ui)delete record.ui.rect
   if(record.result?.offers){
      delete record.result.offers.recommendedId
      for(const [j,x] of record.result.offers.candidates.entries())x.id='candidate-'+j
   }
   if(existsSync(join(folder,stem+'.png'))){
     record.image=target+'/'+stem+'.png'
     copyFileSync(join(folder,stem+'.png'),join(base,record.image))
   }
   return {...record,requirement:t.requirement}
 })
 output.push({id:c.id,title:c.title,scope:c.scope,note:notes[c.id],turns})
}
const questions=read(join(base,'answers.json'))
for(const n of [1,20,32,38,40,99,100]){
 const file='answer-'+n+'.json'
 const folder=files.findLast(d=>existsSync(join(d,file)))
 if(!folder)continue
 const q=read(join(folder,file))
 assert.equal(q.question,questions[n-1].question)
 output.push({id:'Q'+n,title:q.question,note:'原百题低分项 · 新一次调用，保留历史首次评分。',turns:[q]})
}
if(quote)assert.ok(output.length===1&&output[0].id==='S01')
const json=JSON.stringify(quote?output[0].turns:output,null,2)
assert.doesNotMatch(json,/sk-[a-zA-Z0-9_-]{20,}|Bearer\s+\S{10,}|POESESSID=|<PathOfBuilding|[A-Z]:\\\\Users\\\\/i)
writeFileSync(join(base,quote?'quote-check.json':target+'.json'),json)
for(const r of output)console.log(r.id,r.turns.map(t=>t.status||t.result?.status))
