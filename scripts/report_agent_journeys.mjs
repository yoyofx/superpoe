// Combine the public-fixture replays and acceptance ledger into a self-contained local review.
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
const dir=process.argv[2]
const esc=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const load=name=>readFileSync(join(dir,name))
const ledger=readFileSync('docs/ai-agent/conversation-acceptance.md','utf8').split('## 实测记录')[1].split(/\r?\n/).filter(s=>s.startsWith('|T'))
if(ledger.length!==17)throw Error('Missing coverage')
const cases=[
['replay0','官方集市试穿','取回 10 件，试穿 3 件。推荐的鞋使混沌抗性提高 16 个百分点，技能 DPS 持平，但有效生命减少 440.07。模型只提到第二双的冰电抗损失，第一双也有相同损失，已由试算卡补充。'],
['replay1','三点天赋路线','第一条路线消耗 3 点，能量护盾提高 169，有效生命增加 415.57。仅比较附近试算的路线。'],
['replay2','同一构筑，两种状态','战斗与无增益有效生命相差 691.83，两组技能 DPS 相同。'],
['history-check','历史会话恢复','模拟重启后无活动构筑的旧会话。指定样例的已保存版本后，重新确认搜索并回放官方报价。没有重新发送玩家数据。'],
['journey1','天赋工作区','固定模型文本，真实 PoB 试算。右侧可切换候选路线、查看节点和展开地图。'],
['journey2','登录失效后恢复','固定返回 403。用户可打开集市完成验证，再按原条件重试。尚未验证真实重新登录。'],
['journey5','装备图与讲解稿','固定模型调用，使用实际样例数据渲染装备图片。第二轮改写第二页，导出文件包含第一页图片和修改后的第二页文字。']
]
const sections=cases.map(([file,title,note],i)=>{
 const turn=i<3?JSON.parse(load('sample-'+i+'.json')):null
 return '<section id="s'+i+'"><small>0'+(i+1)+'　/　'+(turn?'真实服务 · 工作台回放':'受控样例 · 工作台回放')+'</small><h2>'+title+'</h2>'+
 (turn?'<h3>'+esc(turn.question)+'</h3>':'')+'<p>'+note+'</p><img loading="lazy" alt="'+title+'" src="data:image/png;base64,'+load(file+'.png').toString('base64')+'">'+
 (turn?'<details><summary>查看模型原文</summary><pre>'+esc(turn.result.text)+'</pre></details>':'')+'</section>'
}).join('')
const rows=ledger.map(s=>'<tr>'+s.split('|').slice(1,-1).map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join('')
writeFileSync('docs/ai-agent/exports/工作台场景走查.html',`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SuperPoE2 · 工作台场景走查</title><style>
body{margin:auto;background:#101010;color:#ededed;font:16px/1.7 system-ui,"Microsoft YaHei";max-width:1100px;padding:4vw}nav{position:sticky;top:0;background:#101010f5;display:flex;gap:18px;overflow:auto;padding:16px 0;white-space:nowrap;border-bottom:1px solid #383838}
a,small,summary{color:#ebc88f;text-decoration:none}summary{cursor:pointer;padding:15px 0}h1{font-size:clamp(28px,5vw,48px);margin:8px 0}h2{margin:5px 0}p,td,pre{color:#ccc}
img{width:100%;border:1px solid #333;border-radius:16px;cursor:zoom-in}img.zoom{position:fixed;inset:0;height:100%;object-fit:contain;background:#080808f5;cursor:zoom-out;z-index:2}
section{padding-top:48px;scroll-margin:54px}pre{white-space:pre-wrap;font:inherit;background:#191919;padding:20px;border-radius:14px}table{border-collapse:collapse}td,th{text-align:left;border-bottom:1px solid #363636;vertical-align:top;padding:12px;font-size:14px}td:first-child{color:#efcf97}
</style><small>SUPERPOE2　/　AI 工作台</small><h1>从玩家的问题到试算证据</h1>
<p>整体仍在验收中。前三项使用真实模型、项目公开样例和本地 PoB。界面由桌面组件回放返回值，模型栏显示测试环境名称。报价为当时的搜索快照，不能用于当前交易。点击图片可放大。</p>
<nav>${cases.map(([,title],i)=>'<a href="#s'+i+'">'+title+'</a>').join('')}<a href="#coverage">17 项验收</a></nav>${sections}
<section id="coverage"><small>覆盖与缺口</small><h2>还需要验证什么</h2><table><tr><th>编号</th><th>已有证据</th><th>仍需验收</th></tr>${rows}</table></section>
<script>document.querySelectorAll('img').forEach(img=>img.onclick=()=>img.classList.toggle('zoom'));document.onkeydown=e=>{if(e.key==='Escape')document.querySelector('.zoom')?.classList.remove('zoom')}</script></html>`)
