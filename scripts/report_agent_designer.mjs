// Local Electron dev journey using the public fixture only.
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const dir=process.argv[2]
const read=name=>readFileSync(join(dir,name))
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const html=[]
const add=(id,title,body)=>{
 const png=read(id+'.png')
 assert.equal(png.toString('ascii',1,4),'PNG')
 html.push('<section id="'+id+'"><h2>'+esc(title)+'</h2><p>'+esc(body)+'</p><img alt="'+esc(title)+'" loading="lazy" src="data:image/png;base64,'+png.toString('base64')+'"></section>')
}
const data=JSON.parse(read('build.json'))
assert.match(data[0],/猎首.*电球/)
assert.match(data[1],/20 神圣/)
assert.ok(data[2].includes('45918'))
add('build','猎首电球 · 生存优先',data[0])
add('budget','追问「改成 20 神圣」',data[1])
add('tree','围绕 #45918 重新规划','从职业起点连接到指定天赋。节点栏可以点选定位。')
for(let n=0;n<5;n++){
 const id='desktop-'+n
 const {task,q,evidence}=JSON.parse(read(id+'.json'))
 const r=task.result
 const text=r.text||[r.status,r.reason].join(' ')
 assert.doesNotMatch(text,/sk-[a-zA-Z0-9_-]{20,}|Bearer\s+\S{10,}|POESESSID=|<PathOfBuilding/i)
 const labels=['官方集市试穿','技能比较','防御词缀','空树退点','生存和输出双路线']
 const proof=[r.offers?'完成 '+r.offers.assessed+' 件试穿':'',evidence.maps?'已渲染天赋图':'',r.project?.plans?.length?'返回 '+r.project.plans.length+' 条路线':''].filter(Boolean).join(' · ')
 add(id,labels[n]+' · '+q,text+'\n\n'+proof)
}
writeFileSync('docs/ai-agent/recheck/desktop.html','<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>智能构筑与实机对话复核</title><style>body{max-width:1180px;margin:auto;background:#111;color:#eee;padding:4vw;font:16px/1.7 system-ui}h2{font-size:20px}p{white-space:pre-wrap;color:#ccc}img{width:100%;border-radius:16px;border:1px solid #444}a{color:#b6e8d0}section{margin-top:48px}small{color:#ebc88f}</style><small>SUPERPOE2　/　AI 工作台　/　开发版 Electron</small><h1>智能构筑与实机对话复核</h1><a href="report.html">返回百题评分</a><p>前三轮由本机 PoB 生成临时方案。另开会话后用 98 级 Stormweaver 样例复核五轮对话，包含官方集市和本地工具直接返回的结果。截图保留当时可见区域，长内容请结合文字查看。这里的修复验证不替换百题作答或分数。</p>'+html.join('')+'</html>')
