import {useRef,useState,useLayoutEffect,type CSSProperties} from 'react'
import {Gauge,ChevronDown,CircleHelp,Infinity as Unlimited,HardDrive} from 'lucide-react'
import {depthFor,levels,profiles,type Depth} from './core/thinking'
import type {DeskPolicy} from './DeskPreferences'
import './thinking.css'

const names={instant:'极速',fast:'快速',auto:'标准',deep:'深入',expert:'专家',maximum:'极致',explore:'自主探索'}
const tips={
  instant:'快速解释一个词缀或游戏机制。',
  fast:'查询技能来源、使用门槛和辅助搭配。',
  auto:'适合日常构筑问答，例如规划接下来 5 点天赋。',
  deep:'适合按预算搜索装备、试穿并核对收益。',
  expert:'从伤害、生存、成本等角度比较多套方案。',
  maximum:'围绕核心装备规划整套构筑，交叉复核关键结论。',
  explore:'让助手持续探索备选方案，最多 40 分钟，可随时停止。',
}
export function ThinkingControl({policy,change,model,locked}:{policy:DeskPolicy;change:(p:DeskPolicy)=>void;model:string;locked:boolean}){
  const anchor=useRef<HTMLButtonElement>(null)
  const popup=useRef<HTMLDialogElement>(null)
  const [open,setOpen]=useState(false)
  const [help,setHelp]=useState(false)
  const local=policy.mode==='local'
  const depth=local&&policy.depth&&levels.includes(policy.depth)?policy.depth:depthFor(policy)
  const config=profiles[depth]
  const index=levels.indexOf(depth)
  const name=local?'仅本地':names[depth]
  function choose(d:Depth){change({...policy,depth:d,mode:profiles[d].mode})}
  useLayoutEffect(()=>{
    const node=popup.current
    if(!node||!open)return
    const move=()=>{
      const rect=anchor.current!.getBoundingClientRect()
      node.style.left=Math.max(10,Math.min(rect.left,innerWidth-node.offsetWidth-10))+'px'
      node.style.top=Math.max(10,Math.min(rect.top-node.offsetHeight-8,innerHeight-node.offsetHeight-10))+'px'
    }
    node.showModal()
    move()
    const observer=new ResizeObserver(move)
    observer.observe(node)
    window.addEventListener('resize',move)
    return ()=>{observer.disconnect();window.removeEventListener('resize',move);node.close()}
  },[open])
  const rows=[
    ['模型推理强度',config.effort,'向模型请求的思考强度，越高通常耗时越长。'],
    ['历史预算',config.historyK+'K tokens',policy.history?'估算可带入的近期对话量。过长时优先保留最新问题和工具结果。':'已关闭历史对话，本次不会带入旧问答。'],
    ['单次生成',config.outputK+'K tokens','每次模型请求的生成上限，可能包含内部推理消耗。'],
    ['对话主循环',config.rounds+' 轮','一次提问最多往返模型的轮数，最后一轮用于回答。'],
    ['工具调用',config.tools+' 次',depth==='explore'?'初始 30 次，取得新结果后按需追加。连续重复或无进展时提前停止。':'一次技能操作可能需要多个底层工具，查询无结果也会计次。'],
    ['独立复核',config.reviews?config.reviews+' 次':'关闭','使用工具后额外检查结论，有反馈时再请求一次合并答案。'],
    ['服务重试',config.retries+' 次','单次请求收到 502 或 503 时，等待后重试。'],
    ['任务时限',config.seconds/60+' 分钟','含工具执行、等待和复核。任务完成会提前结束。'],
  ]
  return <>
    <button className="think-trigger" ref={anchor} disabled={locked} aria-haspopup="dialog" aria-expanded={open}
      aria-label={'思考深度 · '+name} onClick={()=>{setHelp(false);setOpen(true)}}>
      {local?<HardDrive/>:<Gauge/>}{name}<ChevronDown/>
    </button>
    {open&&<dialog ref={popup} className="think-dialog" aria-label="思考深度" onCancel={()=>setOpen(false)}
      onClick={e=>{if(e.target===e.currentTarget)setOpen(false)}}>
      <div className="think-inner">
        <header><span>思考深度</span><strong aria-live="polite">{name}</strong>
          <button aria-label="参数说明" aria-expanded={help} onClick={()=>setHelp(!help)}><CircleHelp size={16}/><b>说明</b></button></header>
        <div className="think-rail">
          <div className="think-track" style={{'--fill':(local?0:Math.min(5,index)*20)+'%'} as CSSProperties}>
            <div>{levels.slice(0,6).map((d,i)=><i key={d} data-on={!local&&index>=i}/>)}</div>
            <input type="range" min={0} max={5} step={1} value={Math.min(index,5)} aria-label="选择思考深度"
              aria-valuetext={names[levels[Math.min(index,5)]]} onChange={e=>choose(levels[Number(e.target.value)])}
              onClick={e=>{if(local||depth==='explore')choose(levels[Number(e.currentTarget.value)])}}/>
          </div>
          <button title="自主探索" aria-label="自主探索" aria-pressed={!local&&depth==='explore'} onClick={()=>choose('explore')}><Unlimited size={21}/></button>
        </div>
        <nav>{levels.slice(0,6).map(d=><button key={d} aria-pressed={!local&&depth===d} onClick={()=>choose(d)}>{names[d]}</button>)}</nav>
        {!local&&<p>{tips[depth]}</p>}
        {!local&&<div className="think-summary"><span>最多 {config.rounds} 轮</span><span>{config.tools} 次工具调用</span><span>{config.seconds/60} 分钟</span></div>}
        {!local&&depth==='explore'&&<p>按进展追加调用，可能产生较高的 API 费用。</p>}
        {help&&<section aria-label="当前档位参数">

            {local?<p>本地模式没有模型轮次、推理强度或生成额度。关闭后恢复「{names[depth]}」，最多 {config.rounds} 轮、{config.tools} 次工具调用。</p>:<>
            <strong>{model||'尚未配置模型'}</strong>
            <p>以下是智能对话的上限。更高档位可能增加等待时间与 API 费用。实际窗口由服务商决定，推理强度和生成上限若不兼容会尝试降级。</p>
            {rows.map(([label,value,hint])=><div key={label}><b>{label}</b><em>{value}</em><small>{hint}</small></div>)}
            </>}
        </section>}
        {local&&<div className="think-effects">
          <strong>仅本地模式的影响</strong>
          <p><b>停用</b>模型问答、自动规划与多步分析、资料 AI 翻译。助手不会联网查资料或搜索官方集市。</p>
          <p><b>保留</b>本机知识库检索。关联 BD 后可用本地 PoB 体检、技能计算和装备对比。</p>
          <small>仅影响工作台对话。手动打开网页、下载资料和游戏内快捷提问等功能仍可能联网。</small>
          {local&&<p>关闭后恢复「{names[depth]}」。{!policy.online?'联网查询已在偏好中关闭，恢复模型后仍不可用。':!model?'还需在助手设置中配置模型。':'也可直接选择上方任一档位。'}</p>}
        </div>}
        {!local&&!help&&<small className="think-effect-hint">开启仅本地后，助手将停用模型问答和联网查询。</small>}
        <footer><button type="button" role="switch"  aria-checked={local} title={local?'关闭并恢复「'+names[depth]+'」':'开启仅本地模式'}
          onClick={()=>local?choose(depth):change({...policy,mode:'local',depth})}>
          <HardDrive size={15}/>仅本地<span aria-hidden="true" className="think-switch"/>
        </button>
          <button onClick={()=>setOpen(false)}>完成</button></footer>
      </div>
    </dialog>}
  </>
}
