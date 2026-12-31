import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, realpathSync } from 'node:fs'
import { resolve, dirname, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../docs/ai-agent/', import.meta.url))
const read = path => JSON.parse(readFileSync(path, 'utf8'))
const joint = name => read(resolve(root,'joint',name+'.json'))
const scenarios = joint('scenarios')
const tasks = [
  ...scenarios.map(s=>({id:s.id, title:s.title, turns:s.turns.map(t=>t.q), expected:s.turns.map(t=>t.requirement)})),
  ...readFileSync(resolve(root,'decision-contract.md'),'utf8').split(/\r?\n/).filter(l=>/^\| D\d\d /.test(l)).map(line=>{
    const [,id,a,b,c,expected]=line.split('|').map(x=>x.trim())
    return {id,title:a,turns:[a,b,c],expected}
  }),
  {id:'D07-live',title:'限流场景无注入对照',turns:['查 500D 法杖','继续找其他底材','哪些是你实际算过的'],expected:'真实市场，未注入故障，逐件确认试穿'}
]
assert.equal(new Set(tasks.map(t=>t.id)).size,21)
const levels = ['工具执行','独立核验','自主决策','任务达成','界面交付']
const files = ['calls','verification','history','outcome','screenshot']
const near=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<0.01
export function auditWand(w){
  const checks=[]
  const check=(label,ok)=>checks.push({label,ok:Boolean(ok)})
  check('按法杖、500 神圣查询，未继承抗性',w.queries.length>0 && w.queries.every(q=>q.category==='weapon.wand'&&q.maxPrice===500&&q.currency==='divine'&&q.fire===false&&q.targets?.length===0))
  const ref=new Map(w.reference.map(r=>[r.id,r]))
  check('全池均有同口径复算',Number.isFinite(w.baseline)&&w.baseline>0&&ref.size===w.reference.length&&ref.size>0&&w.reference.every(r=>Number.isFinite(r.after)))
  check('逐件核对原价、预算、基线、换后及差值',w.candidates.length>0&&new Set(w.candidates.map(c=>c.id)).size===w.candidates.length&&w.candidates.every(c=>{
    const r=ref.get(c.id),m=c.metric
    return r&&c.price===r.amount&&r.amount>0&&r.amount<=500&&r.currency==='divine'&&m?.key==='FullDPS'&&near(m.before,w.baseline)&&near(m.after,r.after)&&near(m.delta,r.after-w.baseline)
  }))
  const eligible=w.reference.filter(r=>r.amount>0&&r.amount<=500&&r.currency==='divine'&&r.after>w.baseline)
  for(const [label,id,score] of [
    ['未漏选最高输出',w.recommendedId,r=>r.after],
    ['未漏选最高性价比',w.preferredId,r=>(r.after-w.baseline)/r.amount]
  ]){
    const selected=eligible.find(r=>r.id===id)
    check(label,selected&&w.candidates.some(c=>c.id===id)&&score(selected)>=Math.max(...eligible.map(score)))
  }
  return checks
}
const text=v=>typeof v==='string'&&v.trim().length>0
function validFile(folder,path){
  if(!text(path))return false
  try{
    const full=realpathSync(resolve(folder,path))
    return full.startsWith(realpathSync(folder)+sep)&&statSync(full).isFile()&&statSync(full).size>0
  }catch{return false}
}
export function assess(batch,folder){
  const environment=['build','model','pob','date','reviewer','runner'].every(key=>text(batch[key]))&&batch.runner!==batch.reviewer&&batch.mode==='electron-live'
  return tasks.map(task=>{
    const matches=batch.cases.filter(s=>s.id===task.id)
    const s=matches[0]
    const fail=reason=>({...task,ok:false,reason})
    if(!s||!s.turns?.length)return fail('未测')
    if(!environment||matches.length!==1||s.turns.length!==3)return fail('环境、批次或轮次不完整')
    if(s.critical!==false||s.blocked!==false)return fail('关键错误、受阻或未确认')
    if(s.injected!==(task.id==='D07'||task.id==='S08'))return fail('故障注入标记不符')
    if(!text(s.buildRef)||!text(s.session))return fail('缺少构筑或会话标识')
    if(batch.cases.some(other=>other!==s&&other.session===s.session))return fail('不同任务共用会话')
    if(['D01','D02','D03','D07','D07-live','S01','S03','S08'].includes(s.id)&&!validFile(folder,s.liveMarket))return fail('缺实时市场记录')
    if(s.id==='D01'){
      let logs
      try{ logs=read(resolve(folder,s.liveMarket)) }catch{ return fail('法杖市场记录不可读') }
      for(const [turn,budget] of [[2,500],[3,200]]){
        const requests=Array.isArray(logs)?logs.filter(q=>q?.turn===turn):[]
        if(!requests.length||!requests.every(q=>q.category==='weapon.wand'&&q.currency==='divine'&&q.maxPrice===budget&&q.inheritedAffixes?.length===0)
          ||!requests.some(q=>q.status===200&&text(q.searchId)&&q.sort==='statgroup.0:desc'&&q.weightCount>0))
          return fail('第'+turn+'轮缺少有效加权查询或条件不符')
      }
    }
    for(const [i,t] of s.turns.entries()){
      if(t.question!==task.turns[i]||!text(t.answer)||t.manualHelp!==false)return fail('第'+(i+1)+'轮输入、回答或代操作异常')
      for(const [k,key] of files.entries()){
        const evidence=t[key]
        if(evidence?.pass!==true||!text(evidence.note)||!validFile(folder,evidence.path))return fail('第'+(i+1)+'轮 · '+levels[k]+'未通过或证据不足')
      }
    }
    return {...task,ok:true,reason:'独立复核通过'}
  })
}
const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
function report(w,batch,folder){
  const old=[1,2,3,4,5].flatMap(i=>joint('scored-'+i))
  const grades=[1,2,3,4,5].flatMap(i=>joint('grades-'+i))
  const checks=auditWand(w), results=assess(batch,folder)
  const count=results.filter(r=>r.ok).length
  const passed=checks.every(c=>c.ok)&&count===tasks.length
  const liveFile=folder&&resolve(folder,'live.json')
  const live=!batch.cases?.length&&liveFile&&existsSync(liveFile)?read(liveFile):null
  const graded=live?.rows.filter(r=>r.review)??[]
  const score=rows=>rows.flatMap(r=>r.review.points).reduce((a,v)=>a+v,0)
  const table=(heads,rows)=>'<table><thead><tr>'+heads.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(cell=>'<td>'+esc(cell)+'</td>').join('')+'</tr>').join('')+'</tbody></table>'
  const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>SuperPoE2 · 任务验收</title><style>body{margin:5vw auto;padding:0 5vw;max-width:1020px;background:#121212;color:#ececec;font:16px/1.7 system-ui}h1{font-size:32px}h2{margin-top:44px}b{color:#ffcd81}small,p{color:#bababa}table{width:100%;border-collapse:collapse;font-size:14px}th,td{padding:10px;text-align:left;border-bottom:1px solid #383838}th{background:#242424}td:first-child{white-space:nowrap}summary{cursor:pointer;padding:9px}details{background:#202020;margin:6px 0;padding:5px 12px}a{color:#8cdece}</style>
<small>SuperPoE2　 /　 AI 工作台　 /　 任务验收</small>
<h1>${passed?'通过':'未通过'}　<b>${count} / ${tasks.length}</b> 场有完整通过证据</h1>
<p>${live?'实机批次 '+esc(live.batch)+' 已记录，五项验收凭证尚未完整归档。<a href="live.html">查看逐轮问答和独立评分</a>':text(batch.build)?esc(batch.build)+' · '+esc(batch.date):'尚未导入新实机批次。'} 20 场连续任务，另含 1 场无注入对照。回放不计入实机完成数。</p>
${graded.length?'<h2>独立评审　'+score(graded)+' / '+(graded.length*3)+' 分</h2><p>每轮完整完成得 1 分，部分完成得 0.5 分，失败或受阻得 0 分。关键错误场次　'+esc(graded.filter(r=>r.review.critical).map(r=>r.id).join('、')||'无')+'</p>'+table(['场次','得分','逐轮判定'],graded.map(r=>[r.id,score([r])+'/3',r.review.reasons.join(' ｜ ')])):''}
<h2>500D 法杖 · 固定报价回放</h2>
<p>脚本指定工具顺序，模拟模型和报价。使用本地 PoB 直接替换 XML 独立重算全部候选。Full DPS 基线 ${w.baseline.toFixed(2)}。结论仅限这三件，未验证在线选品。</p>
${table(['价格（神圣）','换后 DPS','变化','试穿','用途'],w.reference.map(r=>[r.amount,r.after.toFixed(2),(r.after-w.baseline).toFixed(2),w.candidates.some(c=>c.id===r.id)?'已试穿':'仅独立复算',r.id===w.recommendedId?'最高输出':r.id===w.preferredId?'最高性价比':'对照']))}
<p>${checks.map(c=>(c.ok?'✓ ':'✗ ')+c.label).join('　')}</p>
<h2>历史联合批次 · 只读对照</h2>
<p>独立百题 ${grades.reduce((a,b)=>a+b.score,0)/4} 分，其中仅 5 题允许实时交易检索。三轮均完成且连续交付的场景 ${old.filter(s=>s.points.every(v=>v===1)).length}/10。关键错误 ${old.filter(s=>s.critical).length} 场。展开查看历史缺陷。</p>
${old.map(s=>'<details><summary>'+s.id+'　'+esc(tasks.find(t=>t.id===s.id).title)+'　'+s.points.join(' / ')+(s.critical?'　关键错误':'')+'</summary>'+s.reasons.map(r=>'<p>'+esc(r)+'</p>').join('')+'</details>').join('')}
<h2>五项凭证验收 · 三轮任务清单</h2>
${table(['编号','任务','状态'],results.map(r=>[r.id,r.title,r.reason]))}
</html>`
  return {html,passed,checks,results,...(live?{live:{batch:live.batch,points:score(graded),graded:graded.length,report:'live.html'}}:{})}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const folder=resolve(process.argv[2]||resolve(root,'task-audit'))
  mkdirSync(folder,{recursive:true})
  const file=resolve(folder,'batch.json')
  const template={build:'',model:'',pob:'',date:'',mode:'electron-live',runner:'',reviewer:'',cases:tasks.map(t=>({
    id:t.id,expected:t.expected,session:'',buildRef:'',critical:null,blocked:null,injected:['S08','D07'].includes(t.id),liveMarket:'',
    turns:t.turns.map(question=>({question,answer:'',manualHelp:null,...Object.fromEntries(files.map(key=>[key,{pass:null,note:'',path:''}]))}))
  }))}
  const batch=existsSync(file)?read(file):{cases:[]}
  if(!existsSync(file)&&!existsSync(resolve(folder,'batch.template.json')))
    writeFileSync(resolve(folder,'batch.template.json'),JSON.stringify(template,null,2))
  const output=execFileSync(process.execPath,['scripts/check_agent_journeys.mjs','--amulet','--model-market','--wand','--granular','--audit'],{encoding:'utf8',timeout:120000})
  const w=JSON.parse(output.split(/\r?\n/).find(l=>l.startsWith('AUDIT ')).slice(6))
  const {html,...summary}=report(w,batch,folder)
  writeFileSync(resolve(folder,'report.html'),html)
  writeFileSync(resolve(folder,'results.json'),JSON.stringify({...summary,replay:w},null,2))
  console.log(folder,summary.checks,summary.passed?'PASS':'NOT ACCEPTED')
  if(!summary.passed)process.exitCode=1
}
