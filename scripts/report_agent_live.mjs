// Extract only public fixture answers and structured evidence. Never copy raw logs, URLs or session IDs.
import { readFileSync,writeFileSync,existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
const root=fileURLToPath(new URL('../docs/ai-agent/task-audit/',import.meta.url))
if(!process.argv[2])throw Error('Specify a single desktop test directory')
const source=resolve(process.argv[2])
const read=path=>readFileSync(path,'utf8').replace(/^\uFEFF/,'')
const cases=JSON.parse(read(resolve(root,'batch.template.json'))).cases
const log=resolve(source,'market.jsonl')
const market=existsSync(log)?read(log).trim().split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s)):[]
const safe=value=>String(value??'').replace(/https?:\/\/\S+|[A-Za-z0-9_=-]{90,}|[A-Z]:\\[^\n]+/gi,'（已隐去）')
const hash=v=>createHash('sha256').update(v).digest('hex')
const batch=hash(source).slice(0,12)
const reviews=process.argv[3]?JSON.parse(read(process.argv[3])):{batch}
if(reviews.batch!==batch)throw Error('Review is for a different run')
if(process.argv[3]) {
  if(Object.keys(reviews).length!==cases.length+1)throw Error('Incomplete review')
  for(const {id} of cases){
    const r=reviews[id]
    if(!Array.isArray(r?.points)||r.points.length!==3||!r.points.every(p=>[0,0.5,1].includes(p))||
       !Array.isArray(r.reasons)||r.reasons.length!==3||!r.reasons.every(t=>typeof t==='string'&&t.trim())||
       typeof r.critical!=='boolean')throw Error('Invalid review for '+id)
  }
}
const rows=cases.map(({id,expected,turns})=>{
  const records=turns.map(({question},i)=>{
    const file=resolve(source,id+'-'+(i+1))
    if(!existsSync(file+'.json'))return {question,status:'未执行'}
    const t=JSON.parse(read(file+'.json'))
    if(t.q!==question&&!t.q.startsWith(question+'（引用：'))throw Error('Unexpected question '+id)
    const start=Date.parse(t.at)
    const queries=market.filter(q=>Date.parse(q.at)>=start&&Date.parse(q.at)<=start+t.elapsed).map(q=>{
      const f=q.body.query.filters
      const p=f.trade_filters.filters.price
      return {realm:q.realm,league:q.league,category:f.type_filters.filters.category?.option,max:p.max,currency:p.option,
        sort:Object.entries(q.body.sort).map(([k,v])=>k+':'+v).join(','),
        groups:q.body.query.stats.map(s=>[s.type,s.filters.length]),total:q.total,fetched:q.count}
    })
    const o=t.result?.offers
    const plans=t.result?.project?.plans?.map(p=>({objective:p.objective,before:p.before?.[p.objective],after:p.after?.[p.objective],path:p.path,refunds:p.refunds}))
    return {question:t.q,status:t.status,at:t.at,elapsed:t.elapsed,session:t.session?.slice(0,12),fixture:t.fixture?.slice(0,12),
      answer:safe(t.answer||t.result?.text||t.result?.reason),error:safe(t.error||t.blocked),actions:t.actions?.map(safe),
      screenshot:existsSync(file+'.png')?hash(readFileSync(file+'.png')):undefined,
      tools:t.result?.trace?.attempts?.map(a=>a.tool+(a.ok?'':' × '+(a.error||'失败'))),queries,plans,
      offers:o&&{assessed:o.assessed,error:o.error,rejected:o.rejected,items:o.candidates.map(c=>({name:safe(c.name),price:c.price,verdict:c.verdict,reasons:c.reasons.map(safe),
        metrics:c.metrics.filter(m=>/DPS|SpiritUnreserved|RequirementsMet|FireResist|MovementSpeed/.test(m.key)).map(({key,before,after})=>[key,before,after])}))},
      maps:t.ui?.maps,images:t.ui?.images}
  })
  const complete=records.every(t=>['answered','local'].includes(t.status)&&t.answer&&!t.error&&t.screenshot)&&new Set(records.map(r=>r.session)).size===1
  return {id,expected,records,complete,review:reviews[id]}
})
const turns=rows.flatMap(r=>r.records)
const total=turns.filter(t=>t.at).length
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const graded=rows.filter(r=>r.review)
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>工作台实机记录</title><style>body{max-width:1060px;margin:5vh auto;padding:0 5vw;background:#141414;color:#eee;font:16px/1.65 system-ui}small,p{color:#bbb}b{color:#ffd48a}details{background:#222;padding:14px 18px;margin:9px 0;border-radius:12px}summary{cursor:pointer}article{white-space:pre-wrap;overflow-wrap:anywhere;border-top:1px solid #444;padding:14px 0}code{color:#a8dbc5;font:13px/1.6 monospace}h3{margin:4px 0}</style><small>SUPERPOE2　/　AI 工作台　/　'+batch+'</small><h1>实机复核　'+total+' / 63 轮有记录</h1><p>同一批次，包含故障注入和受阻轮次。'+rows.filter(r=>r.complete).length+' 场三轮均返回回答且有截图，独立评审 '+graded.length+' / 21 场。'+(graded.length===21?'逐轮任务分 '+graded.reduce((s,r)=>s+r.review.points.reduce((a,b)=>a+b,0),0)+' / 63。':'')+'回答与截图只证明执行情况。完整验收还需核验计算和交互。未导出私人截图、登录凭据或原始构筑码。</p><p>公开样例 Stormweaver 迁移到 1.0 测试树，部分场景原有精魂和属性不足。D06 与 D08 的括号为明确提供的引用。D07 第二轮注入限流，D07-live 为对照。查询统计只含成功返回的官方请求。</p>'+
rows.map(({id,expected,records,review,complete})=>'<details><summary><b>'+id+'　'+(review?esc(review.points.join(' / ')):complete?'待评审':'证据不全')+'</b>　'+esc(records[0].question)+'</summary><p>核验要求　'+esc([expected].flat().join('　'))+'</p>'+records.map((t,i)=>'<article><h3>'+(i+1)+'　'+esc(t.question)+'</h3><small>'+esc(t.status)+'　'+(t.elapsed/1000||0).toFixed(1)+' 秒　'+esc(t.error)+'　'+esc(t.actions?.join(' · '))+'</small>\n'+esc(t.answer)+'\n<code>'+esc(t.tools?.join(' → '))+'</code>'+(review?'<p><b>评审　</b>'+esc(review.reasons[i])+'</p>':'')+'<details><summary>请求与计算记录</summary><code>'+esc(JSON.stringify({...t,answer:undefined,question:undefined},null,2))+'</code></details></article>').join('')+'</details>').join('')+'</html>'
writeFileSync(resolve(root,'live.json'),JSON.stringify({batch,rows},null,2))
writeFileSync(resolve(root,'live.html'),html)
console.log({batch,total,graded:graded.length})

