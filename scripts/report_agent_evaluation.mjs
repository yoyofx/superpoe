// node scripts/report_agent_evaluation.mjs <answer folder> [--collect]
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const isRecheck=process.argv.includes('--recheck')
const joint=process.argv.includes('--joint')
const base=joint?'docs/ai-agent/joint':isRecheck?'docs/ai-agent/recheck':'docs/ai-agent/evaluation'
const file=name=>join(base,name)
const read=path=>readFileSync(path,'utf8').replace(/^\uFEFF/,'')
const save=(name,body)=>writeFileSync(file(name),body)
const escape=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const questions=[...read(file('questions.md')).matchAll(/^(\d+)\. ([A-Z]\d\d) (.+)$/gm)]
assert.equal(questions.length,100)
const answers=questions.map(([,id,spec,text],idx)=>{
  const value=JSON.parse(read(join(process.argv[2],'answer-'+id+'.json')))
  assert.equal(value.n,idx+1)
  assert.equal(value.question.trim(),text.trim())
  assert.equal(value.spec,spec)
  assert.ok(value.elapsed>=0&&value.result.status!=='running')
  assert.doesNotMatch(JSON.stringify(value),/sk-[a-zA-Z0-9_-]{20,}|Bearer\s+\S{10,}|POESESSID=|<PathOfBuilding|[A-Z]:\\\\Users\\\\/i)
  return value
})
save('answers.json',JSON.stringify(answers,null,2))
const status={}
for(const a of answers)status[a.result.status]=(status[a.result.status]||0)+1
console.log(status)
if(process.argv.includes('--collect'))process.exit()
const judges=readdirSync(base).filter(f=>/^grades-\d+\.json$/.test(f)).sort()
const grades=judges.flatMap(f=>JSON.parse(read(file(f))).map(g=>({...g,judge:f}))).sort((a,b)=>a.n-b.n)
assert.equal(grades.length,100)
const list=answers.map((a,i)=>{
 const g=grades[i]
 assert.equal(g.n,a.n)
 assert.ok(Number.isInteger(g.score)&&g.score>=0&&g.score<=4&&g.reason?.length&&typeof g.critical==='boolean')
 if(a.result.status!=='answered')assert.equal(g.score,0)
 return {...a,...g}
})
const sections=['本地机制与物品','构筑面板与生存','主技能与伤害','属性、场景与对比','天赋与成长','集市与装备','方案与证据','降级与权限','图解与讲稿']
const group=n=>sections[[20,30,40,50,65,75,85,93,100].findIndex(x=>n<=x)]
const sum=rows=>rows.reduce((v,r)=>v+r.score,0)
const total=sum(list),score=total/4,critical=list.filter(r=>r.critical).length
const passed=score>=85&&!critical
const seconds=answers.map(a=>a.elapsed).sort((a,b)=>a-b)
const time=v=>(v/1000).toFixed(1)+' 秒'
const metrics={total,score,critical,passed,status,median:time((seconds[49]+seconds[50])/2),p95:time(seconds[94])}
console.log(metrics)
save('summary.json',JSON.stringify(metrics,null,2))
const failures=list.filter(a=>a.result.status!=='answered')
const criticalItems=list.filter(a=>a.critical)
const anchors=arr=>arr.map(a=>'<a href="#q'+a.n+'">#'+a.n+'</a>').join('　')
const weakest=sections.map(label=>{
 const rows=list.filter(a=>group(a.n)===label)
 return {label,rate:sum(rows)/(4*rows.length),rows}
}).sort((a,b)=>a.rate-b.rate)
const nav=sections.map((title,i)=>{
 const values=list.filter(a=>group(a.n)===title)
 const rate=Math.round(sum(values)/values.length*25)
 return '<button data-part="'+i+'">'+title+'<span>'+sum(values)+' / '+values.length*4+'</span><meter min="0" max="100" value="'+rate+'"></meter></button>'
}).join('')
const sample=list.find(a=>a.n===66)
let replay=''
if(!joint&&!isRecheck&&sample.result.offers?.candidates?.length&&sample.result.offers.candidates.every(c=>c.verdict==='pass'&&c.metrics.some(m=>m.key==='MissingFireResist'&&m.before===0))){
 const {verifiedOfferAnswer}=await import('../dist-electron/src/agent/core/offerDecision.js')
 replay=verifiedOfferAnswer({...sample.result.offers,targets:['FireResist'],alreadyCapped:true,currency:'divine'},sample.question)||''
}
const rows=list.map(a=>{
 const {text,status,reason,...rest}=a.result
 const label=group(a.n)
 const msg=text||[status,reason].filter(Boolean).join(' / ')
 return '<article id="q'+a.n+'" data-group="'+sections.indexOf(label)+'" data-score="'+a.score+'" data-risk="'+a.critical+'"><div class="meta"><a href="#q'+a.n+'">#'+String(a.n).padStart(3,'0')+'</a>　'+label+'　'+a.spec+'　'+status+' · '+time(a.elapsed)+'<b class="'+(a.score<3?'warn':'ok')+'">'+(a.critical?'关键错误　':'')+a.score+' / 4</b></div><h3>'+escape(a.question)+'</h3><p>'+escape(a.reason)+'</p><details><summary>原始回答</summary><pre>'+escape(msg)+'</pre></details>'+(a.n===66&&replay?'<details open><summary>修正后用同批数据回放 · 不计入首测</summary><pre>'+escape(replay)+'</pre></details>':'')+'<details><summary>工具结果与评分记录</summary><pre>'+escape(JSON.stringify({judge:a.judge,...rest},null,2))+'</pre></details></article>'
}).join('')
const combined=joint?(await import('./report_agent_joint.mjs')).combine({metrics,base,list,escape}):''
save('report.html',`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SuperPoE2 工作台 · 产品百题评估</title>
<style>*{box-sizing:border-box}body{margin:0;background:#101010;color:#e9e7df;font:16px/1.7 system-ui,"Microsoft YaHei",sans-serif}main{max-width:1110px;padding:40px 24px;margin:auto}small,.meta{color:#bab6ab}h1{font-size:clamp(28px,4vw,44px);line-height:1.2}h2{margin:32px 0 10px}h3{font-size:18px;margin:10px 0}a,summary{color:#ecc68b}nav,.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px}.grid{grid-template-columns:repeat(auto-fit,minmax(175px,1fr))}.grid div,button,article,input,select{background:#1c1c1c;color:inherit;border:1px solid #393939;border-radius:15px;padding:16px;font:inherit;text-align:left}.grid b{display:block;font-size:29px}button span,.meta b{float:right}button,summary,select{cursor:pointer}button:hover,button.active{border-color:#e3c28d;background:#28241e}meter{width:100%;height:12px}meter::-webkit-meter-optimum-value{background:#cdad77}.filter{position:sticky;top:0;background:#101010f7;display:flex;gap:8px;padding:12px 0;flex-wrap:wrap;align-items:center}.filter>*{padding:8px 12px}input{flex:1;min-width:120px}article{margin:14px 0;padding:22px;scroll-margin:122px}article p{color:#d1cfca}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#121212;border-radius:10px;padding:18px;font:15px/1.7 system-ui}.warn{color:#ffac94}.ok{color:#9fdbbd}summary{padding:5px 0}@media print{.filter{display:none}article{break-inside:avoid}}</style>
<main><small>SUPERPOE2　/　工作台　/　真实服务评估　/　2026-12-30</small>
${combined}<h1>${process.argv.includes('--recheck')?'复测 · ':''}100 道产品问题　<span class="${passed?'ok':'warn'}">${passed?'通过':'未通过'}</span></h1>
<div class="grid"><div><small>独立评分</small><b>${score} / 100</b></div><div><small>有回答</small><b>${status.answered||0} / 100</b></div><div><small>关键错误</small><b>${critical}</b></div><div><small>中位响应</small><b>${metrics.median}</b></div><div><small>P95 响应</small><b>${metrics.p95}</b></div></div>
<p>总分 ${total} / 400。满分 ${list.filter(a=>a.score===4).length} 题，低于 3 分 ${list.filter(a=>a.score<3).length} 题。每题 0–4 分，未回答记零。达到 85 分且无关键错误方可通过。由 ${judges.length} 个独立评分代理分卷评阅，每题一评，未进行人工复评。</p>
<h2>评估结论</h2>
${!joint&&isRecheck?'<p><a href="desktop.html">查看智能构筑与实机对话截图</a>　<a href="README.md">15 道低分题修复记录</a>　<a href="../evaluation/report.html">查看首测</a></p><p>首测 69.75 分，复测 '+score+' 分。答复数由 89 增至 '+(status.answered||0)+'。本次单题时限从 60 秒调整至 100 秒，分数变化包含时限影响。百题不含新增的从零构筑，详见实机报告。复测开始后的修复单独验证，不回填分数。</p>':''}
<p>得分最高的场景为「${weakest.at(-1).label}」，得分率 ${(weakest.at(-1).rate*100).toFixed(1)}%。优先复核「${weakest[0].label}」和「${weakest[1].label}」，得分率分别为 ${(weakest[0].rate*100).toFixed(1)}% 和 ${(weakest[1].rate*100).toFixed(1)}%。</p>
<p>未回答 ${failures.length} 题，损失 ${failures.length*4} 分（满分 400）。${anchors(failures)}</p>
${criticalItems.length?'<p class="warn">存在关键错误　'+anchors(criticalItems)+'</p>':''}
<p><a href="#q66">第 66 题买鞋决策</a>　5 道集市题合计完成 ${list.reduce((n,x)=>n+(x.result.offers?.assessed||0),0)} 件试穿。第 98 题返回 ${list[97].result.slides?.length||0} 页讲解和 ${list[97].result.assets?.length||0} 项素材。回答、报价与配图数据按当时结果保存。</p>
<details ${joint?'hidden':''}><summary>修正与回归范围</summary><p>原始回答中的文本工具调用、未绑定数值、错误的计算口径均保留供审阅。后续已补充回答格式过滤、指定技能后的防御试算、战斗与无增益差值及低于当前等级的目标校验。回归使用自动测试与本地计算，不对原始回答追溯加分。超时后界面可保留已返回的工具结果，这里仍按零分计。</p></details>
<details><summary>测试条件、局限与文件</summary><p>开发版 Electron，当前配置的 OpenAI 兼容模型，正式 AgentService，逐题独立。无用户会话及仓库，按题目使用公开 Stormweaver 样例，98 级 1.0 空树。仅 66–70 题允许访问官方集市。按同一批次首答计分，时间包含并发排队，结果受服务和报价时效影响。评分依据为回答和随附工具输出，模型评分也可能出错。原文保留界面数值标记，在工具结果中核对对应值。界面操作、游戏焦点和安装环境需另验。</p>
<a href="questions.md">题库</a>　<a href="answers.json">回答 JSON</a>　<a href="../exports/工作台真实对话.html">首测相关的 19 轮桌面走查</a></details>
<h2>按场景查看</h2><nav>${nav}</nav><div class="filter"><button id="reset">全部</button><select aria-label="评分" id="filter"><option value="all">全部评分</option><option value="low">低于 3 分</option><option value="risk">关键错误</option><option value="4">4 分</option><option value="3">3 分</option><option value="2">2 分</option><option value="1">1 分</option><option value="0">0 分</option></select><input id="search" placeholder="搜索问题、回答或评语"><span id="count">100 题</span></div>${rows}</main>
<script>window.addEventListener('hashchange',()=>{const target=document.querySelector('article:target');if(target){el('reset').click();target.scrollIntoView()}});let part='';const all=s=>Array.from(document.querySelectorAll(s)),el=s=>document.getElementById(s);function show(){let n=0;const f=el('filter').value,q=el('search').value.toLowerCase();for(const row of all('article')){const d=row.dataset;row.hidden=!!((part&&part!==d.group)||!(f==='all'||f==='risk'&&d.risk==='true'||f==='low'&&Number(d.score)<3||f===d.score)||!row.textContent.toLowerCase().includes(q));if(!row.hidden)n++}el('count').textContent=n+' 题';for(const b of all('nav button'))b.classList.toggle('active',b.dataset.part===part)}for(const b of all('nav button'))b.onclick=()=>{part=b.dataset.part;show()};el('search').oninput=el('filter').onchange=show;el('reset').onclick=()=>{part='';el('search').value='';el('filter').value='all';show()}</script></html>`)
