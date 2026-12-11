import { useState, type DragEvent } from 'react'
import { ArrowDown, ArrowUp, EyeOff, GripVertical, PauseCircle, Plus } from 'lucide-react'
import type { FilterPlanRule } from '@/types/filterPlan'
import { useFilterLabel } from '../i18n'
import { useLiveFilterStore } from '../store'
import { Button, IconButton } from '../shared/ui'

export function ruleSummary(rule: FilterPlanRule, l: (en: string, cn: string, tw?: string) => string): string {
  const parts: string[] = []
  const unitLabel = (unit: string) => unit === 'exalted'
    ? l('Exalted', '崇高石', '崇高石')
    : unit === 'divine'
      ? l('Divine', '神圣石', '神聖石')
      : unit === 'chaos'
        ? l('Chaos', '混沌石', '混沌石')
        : l('Annulment', '剥离石', '剝離石')
  if (rule.items.enabled && rule.items.ids.length) parts.push(l(`${rule.items.ids.length} items`, `${rule.items.ids.length} 项物品`, `${rule.items.ids.length} 項物品`))
  if (rule.price.enabled && (rule.price.min || rule.price.max)) {
    const min = rule.price.min ? `≥ ${rule.price.min.value} ${unitLabel(rule.price.min.unit)}` : ''
    const max = rule.price.max ? `< ${rule.price.max.value} ${unitLabel(rule.price.max.unit)}` : ''
    parts.push([l('Item price', '单件价格', '單件價格'), min, max].filter(Boolean).join(' '))
  }
  for (const [key, label] of [['stackSize', '堆叠数量'], ['itemLevel', '物品等级'], ['sockets', '插槽数'], ['unidentifiedTier', '未鉴定阶级']] as const) {
    const condition = rule.drop[key]
    if (condition?.enabled) parts.push(`${label} ${condition.clauses.map((clause) => `${clause.op} ${clause.value}`).join(' ')}`)
  }
  if (rule.rarity?.enabled) {
    parts.push(rule.rarity.value === 'Normal'
      ? l('Normal', '普通', '普通')
      : rule.rarity.value === 'Magic'
        ? l('Magic', '魔法', '魔法')
        : rule.rarity.value === 'Rare'
          ? l('Rare', '稀有', '稀有')
          : l('Unique', '传奇', '傳奇'))
  }
  if (!parts.length) parts.push(l('Choose match conditions', '选择匹配条件', '選擇符合條件'))
  const action = !rule.enabled
    ? l('Disabled', '已停用', '已停用')
    : rule.hidden ? l('Hide', '隐藏', '隱藏') : l('Show', '显示', '顯示')
  return [action, ...parts].join(' · ')
}

export function RuleList() {
  const l = useFilterLabel()
  const rules = useLiveFilterStore((state) => state.draft?.rules ?? [])
  const activeRuleId = useLiveFilterStore((state) => state.activeRuleId)
  const setActive = useLiveFilterStore((state) => state.setActiveRuleId)
  const moveRule = useLiveFilterStore((state) => state.moveRule)
  const addRule = useLiveFilterStore((state) => state.addRule)
  const [dragId, setDragId] = useState<string>()
  const active = rules.find((rule) => rule.id === activeRuleId) ?? rules[0]
  const index = active ? rules.indexOf(active) : -1

  const onDragStart = (event: DragEvent<HTMLLIElement>, id: string) => {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', id)
    setDragId(id)
  }
  const onDrop = (event: DragEvent<HTMLLIElement>, targetId: string) => {
    event.preventDefault()
    const id = event.dataTransfer.getData('text/plain') || dragId
    setDragId(undefined)
    if (!id || id === targetId) return
    const from = rules.findIndex((rule) => rule.id === id)
    const to = rules.findIndex((rule) => rule.id === targetId)
    if (from >= 0 && to >= 0) moveRule(id, to - from)
  }

  return <div className="fl-rule-list-wrap">
    <ol className="fl-rule-list" aria-label={l('Rule order', '规则顺序', '規則順序')}>
      {rules.map((rule, position) => (
        <li key={rule.id} draggable
          className={`fl-rule-item ${active?.id === rule.id ? 'fl-rule-active' : ''} ${dragId === rule.id ? 'fl-rule-dragging' : ''}`}
          onDragStart={(event) => onDragStart(event, rule.id)}
          onDragOver={(event) => event.preventDefault()}
          onDragEnd={() => setDragId(undefined)}
          onDrop={(event) => onDrop(event, rule.id)}
        >
          <span className="fl-rule-grip" title={l('Drag to reorder', '拖动排序', '拖曳排序')}><GripVertical /></span>
          <button type="button" aria-current={active?.id === rule.id ? 'true' : undefined} className="fl-rule-item-main" onClick={() => setActive(rule.id)}>
            <span className="fl-rule-item-title">
              <em>{position + 1}</em>
              <strong className={rule.enabled ? '' : 'fl-line-through'}>{rule.name || l('Rule name', '规则名称', '規則名稱')}</strong>
              {rule.hidden && <span className="fl-rule-icon-ember" title={l('Hides items', '隐藏物品', '隱藏物品')}><EyeOff /></span>}
              {!rule.enabled && <span className="fl-rule-icon-faint" title={l('Disabled', '已停用', '已停用')}><PauseCircle /></span>}
            </span>
            <span className="fl-rule-item-summary">{ruleSummary(rule, l)}</span>
          </button>
        </li>
      ))}
    </ol>
    <div className="fl-rule-list-foot">
      <IconButton label={l('Move current rule up', '上移当前规则', '上移目前規則')} disabled={index <= 0} onClick={() => active && moveRule(active.id, -1)}><ArrowUp /></IconButton>
      <IconButton label={l('Move current rule down', '下移当前规则', '下移目前規則')} disabled={index < 0 || index >= rules.length - 1} onClick={() => active && moveRule(active.id, 1)}><ArrowDown /></IconButton>
      <Button size="sm" className="fl-rule-add" disabled={rules.length >= 500} onClick={addRule}><Plus />{l('Add rule', '新增规则', '新增規則')}</Button>
    </div>
  </div>
}
