import { useRef, useState } from 'react'
import { Sparkles, Plus, HelpCircle, ListFilter } from 'lucide-react'
import { useFilterLabel } from '../i18n'
import { useLiveFilterStore } from '../store'
import { Button, EmptyState, Panel, Popover } from '../shared/ui'
import { RuleEditor } from './RuleEditor'
import { RuleList } from './RuleList'

function RulesHelp() {
  const l = useFilterLabel()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLSpanElement>(null)
  return <span ref={anchor} className="fl-help-anchor">
    <Button size="sm" variant="ghost" aria-pressed={open} onClick={() => setOpen(!open)}><HelpCircle />{l('Rules help', '规则说明', '規則說明')}</Button>
    <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={l('Rules help', '规则使用说明', '規則使用說明')} className="fl-help-popover">
      <h4>{l('A rule means “if this, then that”', '一条规则就是「如果…就…」', '一條規則就是「如果…就…」')}</h4>
      <p className="fl-muted">{l(
        'The match conditions decide which drops this rule catches. The display/hide switch and effects decide what happens after a match. All enabled conditions in the same rule must match.',
        '匹配条件决定哪些掉落会命中这条规则；显示/隐藏和特效决定命中后游戏里怎么表现。同一条规则里启用的条件需要同时满足。',
        '符合條件決定哪些掉落會命中這條規則；顯示/隱藏和特效決定命中後遊戲裡怎麼表現。同一條規則裡啟用的條件需要同時滿足。',
      )}</p>
      <ol className="fl-help-steps">
        <li>{l('Example: “item price ≥ 1 Divine” → show the item with this rule’s beam, icon and sound.', '例子：单件价格 ≥ 1 神圣石 → 显示物品，并使用这条规则设置的光柱、图标和音效。', '例子：單件價格 ≥ 1 神聖石 → 顯示物品，並使用這條規則設定的光柱、圖示和音效。')}</li>
        <li>{l('Rules match from top to bottom. After the first rule catches an item, lower rules no longer process it.', '规则从上到下依次匹配；同一件物品被上面的规则命中后，下面的规则不会再处理它。', '規則從上到下依次符合；同一件物品被上面的規則命中後，下面的規則不會再處理它。')}</li>
        <li>{l('Price tiers are not live in-game checks. When the filter is generated, current prices put items into a static list; changes apply after auto refresh or save.', '价格档不是游戏内实时判断：生成过滤器时按当前行情把物品写进静态名单；行情变化后要等自动刷新或保存重新生成。', '價格檔不是遊戲內即時判斷：產生篩選器時按目前行情把物品寫進靜態名單；行情變化後要等自動重新整理或儲存重新產生。')}</li>
        <li>{l('Hide rules make matching items hidden by default (hold Alt to reveal them). A rule that would hide an item worth 1 Divine or more is blocked as unsafe.', '隐藏规则会让命中的物品默认不显示（按住 Alt 仍可见）。会隐藏「价值 ≥1 神圣石」物品的规则会被安全兜底拦截。', '隱藏規則會讓命中的物品預設不顯示（按住 Alt 仍可見）。會隱藏「價值 ≥1 神聖石」物品的規則會被安全防護攔截。')}</li>
      </ol>
      <p className="fl-muted">{l(
        'The default plan’s four price tiers (Exalted / Chaos / Annulment / Divine) are just four ready-made rules of this kind.',
        '默认方案的四个价格档（崇高/混沌/剥离/神圣）就是四条预置好的例子。',
        '預設方案的四個價格檔（崇高/混沌/剝離/神聖）就是四條預設好的例子。',
      )}</p>
    </Popover>
  </span>
}

function RulesPrimer() {
  const l = useFilterLabel()
  return <div className="fl-rules-primer">
    <div className="fl-rules-primer-head">
      <span className="fl-rules-primer-mark" aria-hidden="true"><ListFilter /></span>
      <div className="fl-rules-primer-copy">
        <h4>{l('Rules decide what is shown, and how', '规则决定“显示什么、怎么显示”', '規則決定「顯示什麼、怎麼顯示」')}</h4>
        <p>{l(
          'Each rule is an “if this, then that” instruction. All enabled conditions must match; the rule then shows or hides the item and applies its effects.',
          '每条规则都是一条“如果…就…”指令：启用的匹配条件同时满足后，规则才会决定显示或隐藏物品，并套用光柱、图标和音效。',
          '每條規則都是一條「如果…就…」指令：啟用的符合條件同時滿足後，規則才會決定顯示或隱藏物品，並套用光柱、圖示和音效。',
        )}</p>
      </div>
    </div>
    <ol className="fl-rules-primer-flow">
      <li><b>1</b>{l('Match items, price and drop conditions', '匹配物品、价格和掉落条件', '符合物品、價格和掉落條件')}</li>
      <li><b>2</b>{l('Top to bottom; first match wins', '从上到下，首个命中生效', '從上到下，首個命中生效')}</li>
      <li><b>3</b>{l('Show or hide, then apply effects', '显示或隐藏，再套用特效', '顯示或隱藏，再套用特效')}</li>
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
