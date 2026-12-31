import {SkillName} from './SkillBreakdown'
import {SkillLink} from './KnowledgeLinks'
import type { AnalysisCards as Cards } from './core/analysisEvidence'

type Label=(en:string,cn:string,tw:string,ko:string)=>string
function n(value:number|null|undefined,suffix=''){
  return value==null||!Number.isFinite(value)?'—':value.toLocaleString(undefined,{maximumFractionDigits:2})+suffix
}

export function AnalysisCards({data,l}:{data:Cards;l:Label}){
  const elements:Record<string,string>={
    Fire:l('Fire','火焰','火焰','화염'),Cold:l('Cold','冰霜','冰霜','냉기'),
    Lightning:l('Lightning','闪电','閃電','번개'),Chaos:l('Chaos','混沌','混沌','카오스'),Physical:l('Physical','物理','物理','물리')
  }
  const metric=(key:string)=>{
    const name=elements[key.replace(/(Resist|MaximumHitTaken)$/,'')]
    if(name)return name+' · '+(key.endsWith('Resist')?l('Resistance','抗性','抗性','저항'):l('Max hit','最大承伤','最大承傷','최대 피격'))
    const labels:Record<string,string>={
      Life:l('Life','生命','生命','생명력'),Mana:l('Mana','魔力','魔力','마나'),EnergyShield:l('Energy shield','能量护盾','能量護盾','에너지 보호막'),
      Armour:l('Armour','护甲','護甲','방어도'),Evasion:l('Evasion','闪避','閃避','회피'),TotalEHP:'EHP',SkillDPS:l('Skill DPS','技能 DPS','技能 DPS','스킬 DPS'),FullDPS:l('Full DPS','完整 DPS','完整 DPS','전체 DPS')
    }
    return labels[key]??key
  }
  const study=data.contributions
  const modes=data.defence
  const states={pass:l('Met','达标','達標','충족'),fail:l('Failed','未达标','未達標','미달'),unknown:l('Unknown','未验证','未驗證','미확인')}
  const boss=l('Boss','普通首领','普通首領','보스')
  const normal=l('Non-boss','非首领','非首領','일반')
  return <>
    {modes?.length===2&&<section className="poe-agent-result agent-analysis">
      <strong>{l('Defence by mode','防御状态对照','防禦狀態對照','상태별 방어')}</strong>
      <table><thead><tr><th>{l('Metric','指标','指標','항목')}</th><th>{l('Unbuffed','无增益','無增益','버프 없음')}</th><th>{l('Combat','战斗','戰鬥','전투')}</th></tr></thead>
      <tbody><tr><th>EHP</th>{modes.map(r=><td key={r.mode}>{n(r.ehp)}</td>)}</tr>
      {modes[0].resistance.map(({type})=><tr key={type}><th>{elements[type]} · {l('Res / cap','抗性 / 上限','抗性 / 上限','저항 / 최대')}</th>
        {modes.map(r=>{const x=r.resistance.find(v=>v.type===type)
          return <td key={r.mode} data-state={x?.current!=null&&x.cap!=null&&x.current<x.cap?'fail':undefined} title={l('Uncapped','未封顶','未封頂','최대치 적용 전')+' '+n(x?.total,'%')}>{n(x?.current,'%')} / {n(x?.cap,'%')}</td>})}</tr>)}
      {Object.keys(modes[0].maximumHits).map(k=><tr key={k}><th>{elements[k.replace('MaximumHitTaken','')]} · {l('Max hit','单次承伤','單次承傷','최대 피격')}</th>{modes.map(r=><td key={r.mode}>{n(r.maximumHits[k])}</td>)}</tr>)}
      </tbody></table><small>{l('— Unknown · Hover resistance for uncapped value','— 未取得 · 悬停抗性查看未封顶数值','— 未取得 · 滑過抗性查看未封頂數值','— 미확인 · 저항에 마우스를 올려 총 수치 확인')}</small>
    </section>}
    {data.supports?.map(s=><section className="poe-agent-result agent-analysis" key={s.group+String(s.boss)}>
      <strong><SkillLink name={s.name}><SkillName name={s.name}/></SkillLink> · {s.boss?boss+' / EFFECTIVE':l('Support removal','辅助拆除','輔助移除','보조 제거')+' / COMBAT'}</strong>
      <table><thead><tr><th>{s.boss?l('Enemy','敌人','敵人','적'):l('Removed','移除','移除','제거')}</th><th>DPS</th><th>{l('DPS loss','损失','損失','손실')}</th><th>{l('Mana/s','耗蓝/秒','耗魔/秒','마나/초')}</th><th>{l('Net/s','净回/秒','淨回/秒','순 회복/초')}</th></tr></thead>
      <tbody>{s.rows.map((row,i)=>{const net=row.regen!=null&&row.mana!=null?row.regen-row.mana:null
        return <tr key={i}><th>{s.boss?(i?boss:normal):i?<SkillLink name={row.name}><SkillName name={row.name}/></SkillLink>:l('Original','原连法','原連線','기본')}</th><td>{n(row.dps)}</td><td>{n(row.loss)}</td><td>{n(row.mana)}</td><td data-state={net!=null&&net<0?'fail':undefined}>{n(net)}</td></tr>})}</tbody></table>
      {s.interaction!=null&&<p>{l('Additional joint loss','组合额外损失','組合額外損失','추가 손실')} {n(s.interaction)} DPS</p>}
      {!!s.skipped&&<p>{l('Not tested','未试算','未試算','미검증')} {s.skipped}</p>}
      <small>{l('Net = regeneration − cost. — Unknown','净回 = 回复 − 消耗。— 未取得','淨回 = 回復 − 消耗。— 未取得','순 회복 = 재생 − 소모. — 미확인')}</small>
    </section>)}
    {study&&<section className="poe-agent-result agent-analysis">
      <strong>{l('Contribution','贡献度','貢獻度','기여도')} · {metric(study.metric)} · {n(study.base)}</strong>
      <table><thead><tr><th>{l('Removed','移除','移除','제거')}</th><th>{l('After','移除后','移除後','이후')}</th><th>{l('Loss','损失','損失','손실')}</th></tr></thead>
      <tbody>{study.rows.map((r,i)=><tr key={i}><th>{r.ids.map(id=>study.labels?.[id]?study.labels[id]+' ('+id+')':id).join(' + ')}</th><td>{n(r.value)}</td><td>{n(r.loss)}</td></tr>)}</tbody></table>
      {study.interaction!=null&&<small>{l('Interaction','组合额外损失','組合額外損失','상호작용')} {n(study.interaction)}</small>}
      {!study.complete&&<small>{l('Partial results','部分未验证','部分未驗證','일부 미확인')}</small>}
    </section>}
    {data.verification?.map(v=><section key={v.id} className="poe-agent-result agent-analysis"><strong>{l('Checks','方案验证','方案驗證','검증')} · {v.id}</strong>
      <table><tbody>{v.checks.map((c,i)=><tr key={i}><th>{metric(c.metric)} {{up:'↑',down:'↓',flat:'≈',atLeast:'≥',atMost:'≤'}[c.direction]} {c.threshold}</th><td>{n(c.before)} → {n(c.after)}</td><td data-state={c.status}>{states[c.status]}</td></tr>)}</tbody></table>
    </section>)}
  </>
}
