import { useRef, useState } from 'react'
import { Sparkles, Plus, HelpCircle, ListFilter } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { useFilterLabel } from '../i18n'
import { useLiveFilterStore } from '../store'
import { rulesHelpContent, rulesHelpLabel } from '../shared/rulesHelp'
import { rulesPrimerContent } from '../shared/rulesPrimer'
import { Button, EmptyState, Panel, Popover } from '../shared/ui'
import { RuleEditor } from './RuleEditor'
import { RuleList } from './RuleList'

function RulesHelp() {
  const { lang } = useTranslation()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLSpanElement>(null)
  const help = rulesHelpContent(lang)
  return <span ref={anchor} className="fl-help-anchor">
    <Button size="sm" variant="ghost" aria-pressed={open} onClick={() => setOpen(!open)}><HelpCircle />{rulesHelpLabel(lang)}</Button>
    <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={help.title} className="fl-help-popover">
      <h4>{help.heading}</h4>
      <p className="fl-muted">{help.intro}</p>
      <ol className="fl-help-steps">
        {help.steps.map(step => <li key={step}>{step}</li>)}
      </ol>
      <p className="fl-muted">{help.footer}</p>
    </Popover>
  </span>
}

function RulesPrimer() {
  const primer = rulesPrimerContent(useTranslation().lang)
  return <div className="fl-rules-primer">
    <div className="fl-rules-primer-head">
      <span className="fl-rules-primer-mark" aria-hidden="true"><ListFilter /></span>
      <div className="fl-rules-primer-copy">
        <h4>{primer.title}</h4>
        <p>{primer.intro}</p>
      </div>
    </div>
    <ol className="fl-rules-primer-flow">
      {primer.steps.map((step, index) => <li key={step}><b>{index + 1}</b>{step}</li>)}
    </ol>
  </div>
}

export function RulesModule() {
  const l = useFilterLabel()
  const rules = useLiveFilterStore((state) => state.draft?.rules ?? [])
  const activeRuleId = useLiveFilterStore((state) => state.activeRuleId)
  const addRule = useLiveFilterStore((state) => state.addRule)
  const setActive = useLiveFilterStore((state) => state.setActiveRuleId)
  const active = rules.find((rule) => rule.id === activeRuleId) ?? rules[0]
  return <Panel title={l('Custom rules', '自定义规则', '自訂規則')}
    description={l(
      'Rules turn conditions into visible results: “when these item, price or drop conditions match, show/hide the item and use these effects.” The first matching rule wins.',
      '规则把条件变成游戏里的结果：“命中这些物品、价格或掉落条件时，显示或隐藏物品，并使用这套特效。”从上往下匹配，首条命中生效。',
      '規則把條件變成遊戲裡的結果：「命中這些物品、價格或掉落條件時，顯示或隱藏物品，並使用這套特效。」從上往下符合，首條命中生效。',
    )}
    actions={<RulesHelp />}
    bodyClassName="fl-rules-module-body">
    <RulesPrimer />
    <div className="fl-rules-layout">
      <div className="fl-rules-left">
        <RuleList />
      </div>
      <div className="fl-rules-right">
        {active
          ? <RuleEditor key={active.id} rule={active} index={rules.indexOf(active)} />
          : <EmptyState icon={<Sparkles />} title={l('No custom rules yet', '还没有自定义规则', '還沒有自訂規則')}
              description={l('Add a rule to give items or price ranges a drop effect.', '新增一条规则，为指定物品或价格区间设置掉落效果。', '新增一條規則，為指定物品或價格區間設定掉落效果。')}
              action={<Button variant="primary" onClick={() => { addRule(); }}><Plus />{l('Add rule', '新增规则', '新增規則')}</Button>} />}
      </div>
    </div>
  </Panel>
}
