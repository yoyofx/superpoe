// Usage: node scripts/report_desktop_journeys.mjs <run directories...>
import {readFileSync,writeFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const folder='docs/ai-agent/'
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const runs=process.argv.slice(2).map(dir=>readdirSync(dir).filter(n=>/^desktop-\d+\.json$/.test(n)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).map(n=>({...JSON.parse(readFileSync(join(dir,n))),img:readFileSync(join(dir,n.replace('.json','.png'))).toString('base64')})))
const main=runs[0]
assert.equal(main.length,9)
main.forEach(({task})=>assert.equal(task.result.status,'answered'))
for(const [i,budget] of [100,50,50,3].entries()){
 const {task:{result:{offers:o}},evidence:e}=main[i]
 assert.equal(o.maxPrice,budget)
 assert.equal(o.maxLossPercent,i===2?5:0)
 assert.ok(o.targets.includes('ChaosResist'))
 assert.ok(o.assessed>0&&o.assessed===e.offers)
 for(const c of o.candidates){
  assert.ok(c.price<=budget)
  const metric=name=>c.metrics.find(m=>name==='DPS'?m.key.endsWith('DPS'):m.key===name)
  if(c.verdict==='pass'){
   assert.ok(metric('ChaosResist').delta>0)
   assert.ok(metric('DPS').before>0&&metric('DPS').after>=metric('DPS').before*(1-o.maxLossPercent/100))
  }
 }
}
const plans=i=>main[i].task.result.project.plans
assert.ok(plans(4).some(p=>p.objective==='SkillDPS')&&plans(4).some(p=>p.objective==='TotalEHP'))
assert.ok(plans(5)[0].path.length<=3&&plans(5)[0].objective==='TotalEHP')
assert.deepEqual(main[6].task.result.project.growth.steps.map(s=>s.level),[99,100])
assert.equal(main[6].evidence.levels,2)
const slides=i=>main[i].task.result.project.slides
assert.equal(slides(7).length,2)
assert.deepEqual(slides(7)[0],slides(8)[0])
assert.ok(slides(8)[1].body.includes('抗性')&&slides(8)[1].body!==slides(7)[1].body)
if(runs[1]){
 const second=runs[1]
 assert.equal(second.length,5)
 second.forEach(({task})=>assert.equal(task.result.status,'answered'))
 const o=second[0].task.result.offers
 assert.ok(o.maxPrice===3&&o.targets.includes('FireResist')&&o.assessed>0)
 const combo=second[1].task.result.project.plans[0]
 assert.deepEqual(combo.steps.map(s=>s.kind),['offer','tree'])
 assert.ok(combo.path.length<=3&&combo.after.TotalEHP<combo.before.TotalEHP&&combo.before.SkillDPS===combo.after.SkillDPS)
 assert.ok(second[2].task.result.project.plans.every(p=>p.path.length<=3))
 for(const i of [3,4])assert.ok(second[i].task.result.project.charts.length>=2)
}
if(runs[2]){
 const audit=runs[2].map(t=>t.task.result)
 assert.equal(audit.length,5)
 audit.forEach(r=>assert.equal(r.status,'answered'))
 assert.ok(audit[0].sources.some(s=>s.entity?.id==='Shock'))
 assert.ok(audit[1].project.charts.some(c=>c.title.includes('承伤')))
 assert.ok(audit[2].project.charts.some(c=>c.title.includes('未确认')))
 const up=audit[3].project.plans[0],down=audit[4].project.plans[0]
 assert.equal(up.after.TotalEHP,down.before.TotalEHP)
 assert.deepEqual(down.refunds,up.path.slice(-2).reverse())
}
const comparison={A1:'offers',A2:'market',A5:'tree',B2:'revisions',C1:'ignite',C2:'summary',C3:'damage'}
const sideBySide=(label,img)=>{
 const key=comparison[label],dir=process.argv[2]+'/..'
 if(!key)return ''
 let prototype
 try{prototype=readFileSync(join(dir,'ui-'+key+'.png')).toString('base64')}catch{return ''}
 return '<details><summary>并排核对原型与实机</summary><div class="side"><div>原型 · 模拟示意<img loading="lazy" alt="原型" src="data:image/png;base64,'+prototype+'"></div><div>实机 · '+label+'<img loading="lazy" alt="实机" src="data:image/png;base64,'+img+'"></div></div><small>对照同类交互，角色与问题可能不同。点击图片可放大。</small></details>'
}
const cases=runs.flatMap((run,j)=>run.map(({task:t,q,img,evidence:e},i)=>{
 const r=t.result,o=r.offers,p=r.project
 const label=String.fromCharCode(65+j)+(i+1)
 const facts=[t.result.status,Math.round((t.finishedAt-t.startedAt)/100)/10+' 秒',o&&('取回 '+o.fetched+' 件 · 试穿 '+o.assessed+' 件 · 展示 '+e.offers+' 件'),p?.plans.length?'方案 '+p.plans.length+' 条':'',p?.growth?'逐级 '+e.levels+' 行':'',p?.slides.length?'草稿 '+p.slides.length+' 页':''].filter(Boolean).join('　')
 return {label,q,html:'<section id="'+label+'"><small>'+label+'　'+esc(facts)+'</small><h2>'+esc(q)+'</h2>'+(q!==t.question?'<p>继承条件后的提问　'+esc(t.question)+'</p>':'')+'<pre>'+esc(r.text||r.reason||r.status)+'</pre>'+sideBySide(label,img)+'<details><summary>展开当时的工作台截图</summary><img loading="lazy" src="data:image/png;base64,'+img+'" alt="'+label+'"></details></section>'}
}))
const product=readFileSync(folder+'ai-workspace-product.md','utf8')
const rows=Array.from(product.matchAll(/^\| ([A-H]\d\d) \[([^\]]+)\]\([^)]*#([^)]+)\) \| ([^|]+)\| ([^|]+)\|/gm),([,id,name,key,action,rule])=>({id,name,key:id==='C05'?'tree':key,action,rule}))
assert.equal(rows.length,56)
const source=readFileSync(folder+'ai-workspace-prototype.html','utf8')
const extras=Array.from(source.match(/const journeys = \{([^}]+)\}/)[1].matchAll(/(\w+):'([^']+)'/g),([,key,name],i)=>({key,name,id:'J'+(i+1),action:'对话旅程',rule:'核对实际任务与多轮结果'}))
const link={B04:'C1',B05:'C1',A02:'C1',J1:'B5 C2',J5:'B4 C3',J9:'A8',A01:'A1',A03:'A1',E02:'B2',E03:'B2',C03:'B4 C3',C02:'B5 C2',C05:'A5 A6 A7 C4 C5',D03:'A1',D05:'A1 A2 A3 A4',D06:'A1',H05:'A1',J2:'A1',J3:'A5',J4:'A2',J7:'A7',J10:'A8 A9'}
const map=[...rows,...extras].map(({id,name,key,action,rule})=>'<tr><td>'+id+'</td><td><a href="SuperPoE2-AI.html#'+key+'">'+name+'</a></td><td>'+esc(action)+'<br><small>'+esc(rule)+'</small></td><td>'+(link[id]?'部分覆盖 '+link[id].split(' ').map(k=>'<a href="#'+k+'">'+k+'</a>').join(' '):'未单独验收')+'</td></tr>').join('')
writeFileSync(folder+'exports/工作台真实对话.html',`<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SuperPoE2 工作台 · 实机对话</title><style>.side{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(400px,100%),1fr));gap:16px}img{cursor:zoom-in}img.zoom{position:fixed;inset:0;background:#080808e8;z-index:5;height:100vh;width:100vw;object-fit:contain;cursor:zoom-out}summary{padding:6px 0}body{font:16px/1.7 system-ui;background:#090909;color:#eee;margin:auto;max-width:1150px;padding:4vw}small,p{color:#bfb9ad}nav{position:sticky;top:0;background:#111e;padding:14px 0;display:flex;gap:18px;overflow:auto;white-space:nowrap}a,summary{color:#e9c68c;cursor:pointer}pre{font:inherit;white-space:pre-wrap;background:#171717;padding:18px;border-radius:15px}section{padding:30px 0;scroll-margin:60px;border-bottom:1px solid #333}img{width:100%;border-radius:12px}table{border-collapse:collapse}td{border-bottom:1px solid #343434;padding:12px;vertical-align:top}td:nth-child(2){min-width:100px}</style>
<small>SUPERPOE2　/　ELECTRON　/　开发版</small><h1>真实工作台的连续对话</h1><p>使用仓库 Stormweaver 样例、1.0 空树、当前配置模型及 PoB。每组从独立会话开始，在正式界面填入问题并确认发送。记录当时程序返回的文字和截图。实际报价仅对应查询时间。</p><p>B2 的组合方案降低了有效生命。B4 和 B5 记录的是修正完整 DPS 标识和体检口径之前的回答，不能作为计算正确的证明。首组验证了预算与损失限制、双路线、逐级加点和第二页改稿。首轮测试中发现文字推荐与默认展示不同步、部分解释与实算不符。保留下方原记录供核对。未完成的项目单列在末尾。此处不计入百题独立评分。</p>
<p>第三组 C1 至 C5 从无构筑查机制开始，随后载入临时构筑、体检、核对伤害、加点、转入分支再退点。C2、C4 当时的回答用了未绑定的数值标记，保留在下方。C4 与 C5 的分支交接通过数值及退点顺序核对。</p>
<nav>${cases.map(c=>'<a href="#'+c.label+'">'+c.label+'</a>').join('')}<a href="#map">67 个入口</a></nav>${cases.map(c=>c.html).join('')}<section id="map"><h2>56 项规格与 11 条扩展旅程</h2><table>${map}</table></section><script>document.addEventListener("click",e=>{if(e.target.tagName==="IMG")e.target.classList.toggle("zoom")});document.addEventListener("keydown",e=>{if(e.key==="Escape")document.querySelectorAll(".zoom").forEach(x=>x.classList.remove("zoom"))})</script></html>`)
console.log('Checked',cases.length,'desktop turns,',rows.length+extras.length,'prototype entries')
