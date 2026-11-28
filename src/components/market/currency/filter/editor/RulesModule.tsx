import { useRef, useState } from 'react'
import { Sparkles, Plus, HelpCircle } from 'lucide-react'
import { useFilterLabel } from '../i18n'
import { useLiveFilterStore } from '../store'
import { Button, EmptyState, IconButton, Panel, Popover } from '../shared/ui'
import { RuleEditor } from './RuleEditor'
import { RuleList } from './RuleList'

function RulesHelp() {
  const l = useFilterLabel()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLSpanElement>(null)
  return <span ref={anchor} className="fl-help-anchor">
    <IconButton label={l('Price rules help', '价格规则说明', '價格規則說明')} aria-pressed={open} onClick={() => setOpen(!open)}><HelpCircle /></IconButton>
    <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={l('Price rules help', '价格规则说明', '價格規則說明')} className="fl-help-popover">
      <h4>{l('How prices map to the filter', '价格如何对应到过滤器', '價格如何對應到篩選器')}</h4>
      <p className="fl-muted">{l(
        'The game cannot read market prices, so SuperPoE2 bakes price tiers into the filter when it is generated.',
        '游戏里读不到行情，所以生成过滤器时把价格档位固化成物品名单。',
        '遊戲裡讀不到行情，所以產生篩選器時把價格檔位固化成物品名單。',
      )}</p>
      <ol className="fl-help-steps">
        <li>{l('The price range decides which items fall into this tier.', '价格区间决定物品落到哪个档位。', '價格區間決定物品落到哪個檔位。')}</li>
        <li>{l('Each tier becomes its own Show/Hide block with the chosen effects.', '每个档位生成一段独立的显示/隐藏块，并使用该档的特效。', '每個檔位產生一段獨立的顯示/隱藏區塊，並使用該檔的特效。')}</li>
        <li>{l('The generated list is static, so price changes only take effect after regeneration (auto refresh or save).', '生成的名单是静态的，价格变化要重新生成后才生效（自动刷新或保存时）。', '產生的名單是靜態的，價格變化要重新產生後才生效（自動重新整理或儲存時）。')}</li>
        <li>{l('Safety: a rule that would hide items worth 1 Divine Orb or more is marked unsafe and the file is not written.', '安全兜底：会隐藏「价值 ≥1 神圣石」物品的规则会被标记为不安全，本次不会写入文件。', '安全兜底：會隱藏「價值 ≥1 神聖石」物品的規則會被標記為不安全，本次不會寫入檔案。')}</li>
      </ol>
      <p className="fl-muted">{l(
        'The default plan’s four tiers (Exalted / Chaos / Annulment / Divine) work exactly this way.',
        '默认方案的四个价格档（崇高/混沌/剥离/神圣）就是这么工作的。',
        '預設方案的四個價格檔（崇高/混沌/剝離/神聖）就是這麼運作的。',
      )}</p>
    </Popover>
  </span>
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
      'Rules match in list order and the first match wins. Price rules use the latest market rates to sort items into tiers when the filter is generated; rate changes take effect after the next refresh.',
      '规则按列表顺序从上到下匹配，首条命中的规则生效。价格规则在生成过滤器时按最新行情把物品分入对应档位；行情变化在下次刷新后生效。',
      '規則按清單順序從上到下符合，首條命中的規則生效。價格規則在產生篩選器時按最新行情把物品分入對應檔位；行情變化在下次重新整理後生效。',
    )}
    actions={<RulesHelp />}
    bodyClassName="fl-rules-layout">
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
  </Panel>
}
