import {readFileSync,writeFileSync,readdirSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
export function combine({metrics,base,list,escape:e}){
 const read=f=>JSON.parse(readFileSync(join(base,f),'utf8').replace(/^\uFEFF/,''))
 const cases=read('scenarios.json')
 const scores=readdirSync(base).filter(f=>/^scored-\d.json$/.test(f)).flatMap(read)
 assert.equal(cases.length,10)
 assert.equal(scores.length,10)
 let total=0,critical=0,blocked=0,weak=0
 const rounds=cases.flatMap(c=>c.turns)
 const ms=rounds.filter(t=>t.status!=='blocked').map(t=>t.elapsed).sort((a,b)=>a-b)
 const pct=q=>ms.length?(ms[Math.ceil(ms.length*q)-1]/1000).toFixed(1)+' 秒':'—'
 const cards=cases.map((c,i)=>{
   assert.equal(c.id,'S'+String(i+1).padStart(2,'0'))
   const g=scores.find(r=>r.id===c.id)
   assert.ok(g&&g.points.length===4&&g.points.every(x=>x===0||x===1)&&g.reasons.length===4&&g.reasons.every(x=>typeof x==='string'&&x.trim())&&typeof g.critical==='boolean')
   assert.ok(!g.points[3]||g.points.every(Boolean))
   assert.equal(c.turns.length,3)
   c.turns.forEach((t,k)=>{if(['blocked','timeout','failed','no-task'].includes(t.status))assert.equal(g.points[k],0)})
   const points=g.critical?0:g.points.reduce((a,b)=>a+b)
   total+=points
   const issue=c.turns.find(t=>t.blocked)?.blocked
   if(issue)blocked++
   if(points<3)weak++
   if(g.critical)critical++
   return '<details class="case" id="'+c.id+'"><summary>'+c.id+'　'+e(c.title)+'　<b class="'+(points<3?'warn':'ok')+'">'+points+' / 4</b>　'+(issue?'环境受阻 ':'')+(g.critical?'关键错误':'')+'</summary><p>'+e(c.scope)+'</p>'+c.turns.map((t,j)=>{
     const image=c.id+'-'+(j+1)+'.png'
     const pic=existsSync(join(base,image))?'<a href="'+image+'"><img loading="lazy" style="width:100%" src="'+image+'" alt="第 '+(j+1)+' 轮工作台截图"></a>':''
     return '<h3>'+g.points[j]+' / 1　'+e(t.q)+'</h3><small>'+e(t.status)+' · '+(t.elapsed/1000).toFixed(1)+' 秒 · '+e(t.actions.join(' / '))+'</small><p>'+e(g.reasons[j])+'</p><pre>'+e(t.answer||t.result?.text||t.error||t.blocked||t.ui?.text||t.status)+'</pre>'+pic+'<details><summary>验收条件、原始记录与工具数据</summary><pre>'+e(t.requirement)+'\n'+e(JSON.stringify(t,null,2))+'</pre></details>'
   }).join('')+'<p>连续交付 '+g.points[3]+' / 1　'+e(g.reasons[3])+'</p></details>'
 }).join('')
 const a=metrics.score,b=total*2.5,value=Number((a*.6+b*.4).toFixed(2))
 const pass=metrics.passed&&b>=85&&!weak&&!critical&&!blocked
 const old=[1,2,3,4,5].flatMap(k=>read('../recheck/grades-'+k+'.json'))
 const low=list.filter(r=>r.score<3)
 const changes=old.filter(g=>g.score<3).map(g=>'<a href="#q'+g.n+'">#'+g.n+'　'+g.score+' → '+list[g.n-1].score+'</a>').join('　')
 const summary={a,b,total,value,pass,weak,critical:critical+metrics.critical,blocked,median:pct(.5),p95:pct(.95),completed:rounds.filter(r=>['local','answered'].includes(r.status)).length}
 writeFileSync(join(base,'joint-summary.json'),JSON.stringify(summary,null,2))
 console.log(summary)
 const defects=low.map(r=>'| [问答 '+r.n+'](report.html#q'+r.n+') | '+(r.n<=20?'R06':r.n<=50?'R02 / R04':r.n<=65?'R04':r.n<=75?'R03':r.n<=85?'R05':r.n<=93?'R07':'R08')+' | '+r.score+' | '+r.reason.replaceAll('|',' / ')+' |')
 for(const c of cases){
   const g=scores.find(x=>x.id===c.id)
   if(!g.points.every(Boolean)||g.critical)defects.push('| '+c.id+' | '+c.scope.split(' · ')[0]+' | '+(g.critical?0:g.points.reduce((a,b)=>a+b))+' | '+g.reasons.filter((_,i)=>!g.points[i]).join(' ').replaceAll('|',' / ')+' |')
 }
 writeFileSync(join(base,'defects.md'),'# 联合批次回归清单\n\n| 项目 | 任务 | 分数 | 复核依据 |\n|---|---|---|---|\n'+defects.join('\n')+'\n')
 const replay=existsSync(join(base,'replay.json'))?read('replay.json'):[]
 const reviews=readdirSync(base).filter(f=>/^replay-scores-\d+\.json$/.test(f)).flatMap(read)
 const grade=new Map()
 const tally={S:0,Q:0},counts={S:0,Q:0}
 for(const g of reviews){
   const id=g.id||'Q'+g.n
   assert.ok(!grade.has(id)&&replay.some(r=>r.id===id)&&typeof g.critical==='boolean')
   if(g.id)assert.ok(g.points.length===4&&g.reasons.length===4&&g.points.every(v=>[0,1].includes(v))&&(!g.points[3]||g.points.every(Boolean)))
   const mark=g.critical?0:g.score??g.points.reduce((a,b)=>a+b)
   assert.ok(Number.isInteger(mark)&&mark>=0&&mark<=4)
   tally[id[0]]+=mark;counts[id[0]]++
   grade.set(id,'<b class="'+(mark>=3?'ok':'warn')+'">'+mark+' / 4</b>　'+(g.critical?'关键错误':''))
   const row=replay.find(r=>r.id===id)
   row.review=g.id?g.reasons.map((s,i)=>'<p>'+g.points[i]+' / 1　'+e(s)+'</p>').join(''):'<p>'+e(g.reason)+'</p>'
 }
 const results='<p>独立复评　低分题 '+tally.Q+' / '+counts.Q*4+'（'+counts.Q+' 题）　复合场景 '+tally.S+' / '+counts.S*4+'（'+counts.S+' 场）　关键错误 '+reviews.filter(g=>g.critical).length+'。未复跑 S09，不能据此推算全量成绩。整套报价与符文说明调整在复评之后，未计入得分。</p>'
 const extra=existsSync(join(base,'verification.json'))?read('verification.json'):[]
 const additional=existsSync(join(base,'verification-scores.json'))?read('verification-scores.json'):[]
 const price=existsSync(join(base,'quote-check.json'))?read('quote-check.json'):[]
 const pricing=price.length?'<details class="supplement"><summary>S01　限流处理后 · 整场复跑</summary>'+price.map(t=>'<h3>'+e(t.q)+'</h3><pre>'+e(t.answer||t.error||t.status)+'</pre><img loading="lazy" style="max-width:100%" src="'+e(t.image)+'" alt="限流后复跑">').join('')+'</details>':''
 const reviewSupplement=id=>{
   const grade=additional.find(g=>g.id===id)
   if(!grade)return '未评分'
   assert.ok(grade.points.length===4&&grade.points.every(n=>n===0||n===1)&&grade.reasons.length===4)
   return '独立评分 '+(grade.critical?0:grade.points.reduce((a,b)=>a+b))+' / 4'+grade.reasons.map((reason,i)=>'<p>'+grade.points[i]+' / 1　'+e(reason)+'</p>').join('')
 }
 const supplemental=extra.length?'<h2>追加实测 · 不计入前两批分数</h2>'+extra.map(r=>'<details class="supplement"><summary>'+e(r.id)+'　'+e(r.title)+'</summary><p>'+e(r.note)+'</p>'+reviewSupplement(r.id)+r.turns.map(t=>'<h3>'+e(t.q)+'</h3><pre>'+e(t.answer||t.result?.text||t.error||t.status)+'</pre>'+(t.image?'<a href="'+e(t.image)+'"><img loading="lazy" alt="追加实测" style="max-width:100%" src="'+e(t.image)+'"></a>':'')).join('')+'</details>').join(''):''
 const checks=results+replay.map(r=>'<details class="case" id="repeat-'+r.id+'"><summary>'+(grade.get(r.id)||'待评')+e(r.id)+'　'+e(r.title)+'</summary>'+(r.review||'')+'<p>'+e(r.note)+'</p>'+r.turns.map(t=>'<h3>'+e(t.q||t.question)+'</h3><pre>'+e(t.answer||t.result?.text||t.result?.status||t.error||t.status)+'</pre>'+(t.image?'<a href="'+e(t.image)+'"><img loading="lazy" style="max-width:100%" src="'+e(t.image)+'"></a>':'')+'<details><summary>复核数据</summary><pre>'+e(JSON.stringify(t,null,2))+'</pre></details>').join('')+'</details>').join('')
 return '<style>.supplement{padding:12px 0;border-top:1px solid #444}.supplement pre{white-space:pre-wrap;overflow-wrap:anywhere}.supplement summary{cursor:pointer}.case{border-top:1px solid #444;padding:15px 0}.case summary{cursor:pointer}.case pre{white-space:pre-wrap;overflow-wrap:anywhere}.case img{border-radius:12px}</style><h1>联合验收　<span class="'+(pass?'ok':'warn')+'">'+(pass?'通过':'未通过')+'</span></h1><div class="grid"><div><small>综合 / 100</small><b>'+value.toFixed(2)+'</b></div><div><small>A · 百题</small><b>'+a+'</b></div><div><small>B · 连续对话</small><b>'+b+'</b></div><div><small>关键错误</small><b>'+summary.critical+'</b></div><div><small>受阻场景</small><b>'+blocked+'</b></div></div><p>A 占 60%，B 占 40%。两组均须达到 85 分，每场至少 3 分，零关键错误且无受阻。复合场景 '+total+' / 40，'+weak+' 场低于 3 分。未执行项按零分保留。两组目标均为 95 分。</p><p>同口径百题上次 86，本次变化 '+(a-86).toFixed(2)+' 分。上次低分项逐题变化　'+changes+'</p><p><a href="README.md">环境与核验记录</a>　<a href="defects.md">回归清单</a>　<a href="scenarios.json">连续对话原始数据</a></p><p><a href="S10.pptx">四页 PPTX</a>　<a href="S10.html">离线讲解</a>　<a href="QA.md">文件核验</a></p><h2>首次验收 · 十个复合场景</h2><p>30 轮中 '+summary.completed+' 轮收到答复。已执行轮次中位耗时 '+pct(.5)+'，P95 '+pct(.95)+'。取消 '+rounds.filter(t=>t.cancel).length+'，超时 '+rounds.filter(t=>t.status==="timeout"||t.result?.reason==="timeout").length+'。未自动判定重复操作或权限异常，请查看每轮操作日志和评语。</p>'+cards+'<h2>修复后的回归 · 不回填首评</h2><p>以下为独立保存的复跑输出。标为受阻或未核验的项目仍须补测。首评关键问题为 S02 回答声称已撤销但没有对应证据。</p>'+checks+supplemental+pricing
}
