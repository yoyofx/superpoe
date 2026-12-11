import { useId, useMemo } from 'react'
import { Info, PackageSearch, Trash2 } from 'lucide-react'
import { filterPlanPriceInExalted, filterPlanRates } from '@/engine/filterPlanConfig'
import type { FilterPlanItem, FilterPlanRule, FilterPriceBound } from '@/types/filterPlan'
import { useFilterLabel } from '../i18n'
import { useLiveFilterStore } from '../store'
import { Button, Chip, IconButton, Select, Switch, TextInput } from '../shared/ui'
import { EffectSection } from './EffectSection'

const CHIPS_LIMIT = 8
const units = [['exalted', 'Exalted', '崇高石'], ['divine', 'Divine', '神圣石'], ['chaos', 'Chaos', '混沌石'], ['annulment', 'Annulment', '剥离石']] as const
const operators = ['>=', '>', '=', '<', '<='] as const
const dropFields = [['stackSize', 'Stack size', '堆叠数量'], ['itemLevel', 'Item level', '物品等级'], ['sockets', 'Sockets', '插槽数'], ['unidentifiedTier', 'Unidentified tier', '未鉴定阶级']] as const
const rarities = ['Normal', 'Magic', 'Rare', 'Unique'] as const

function itemLabelOf(catalog: FilterPlanItem[], id: string) {
  const item = catalog.find((entry) => entry.id === id)
  return item ? `${item.localName || item.name}${item.gemLevel !== undefined ? ` · Lv.${item.gemLevel}` : ''}` : id
}

function PriceBoundEditor({ label, point, rates, onChange }: { label: string; point?: FilterPriceBound; rates: Partial<Record<FilterPriceBound['unit'], number>>; onChange: (point?: FilterPriceBound) => void }) {
  const l = useFilterLabel()
  const converted = point?.unit === 'annulment' && point.value !== 0 ? filterPlanPriceInExalted(point, rates) : undefined
  return <div className="fl-price-bound">
    <span className="fl-price-bound-label">{label}</span>
    <div className="fl-price-bound-row">
      <TextInput type="number" min={0} step={0.01} placeholder={l('No limit', '不限', '不限')} aria-label={`${label} ${l('value', '数值', '數值')}`}
        value={point?.value ?? ''} onChange={(event) => onChange(event.target.value === '' ? undefined : { value: Number(event.target.value), unit: point?.unit ?? 'divine' })} />
      <Select value={point?.unit ?? 'divine'} ariaLabel={`${label} ${l('unit', '单位', '單位')}`}
        options={units.map(([unit, en, cn]) => ({ value: unit, label: l(en, cn, cn) }))}
        onValueChange={(unit) => onChange({ value: point?.value ?? 0, unit: unit as FilterPriceBound['unit'] })} />
    </div>
    {converted !== undefined && <span className="fl-price-bound-convert" title={l('Converted at the current market rate', '按当前行情折算', '按目前行情折算')}>
      ≈ {converted >= 100 ? converted.toFixed(0) : converted.toFixed(2)} {l('exalted', '崇高石', '崇高石')}
    </span>}
  </div>
}

function DropCondition({ rule, onChange }: { rule: FilterPlanRule; onChange: (patch: Partial<FilterPlanRule>) => void }) {
  const l = useFilterLabel()
  const drop = rule.drop
  const set = (key: keyof typeof drop, value: NonNullable<(typeof drop)[keyof typeof drop]> | undefined) => onChange({ drop: { ...drop, [key]: value } })
  return <div className="fl-drop-editor">
    {dropFields.map(([key, en, cn]) => {
      const condition = drop[key] ?? { enabled: false, clauses: [] }
      return <div key={key} className="fl-drop-field">
        <Switch label={l(en, cn, cn)} checked={condition.enabled} onCheckedChange={(enabled) => set(key, { enabled, clauses: condition.clauses.length ? condition.clauses : [{ op: '>=', value: 1 }] })} />
        {condition.enabled && <>
          {condition.clauses.map((clause, index) => (
            <div key={index} className="fl-drop-clause">
              <Select value={clause.op} ariaLabel={`${l(en, cn, cn)} ${index + 1}`} options={operators.map((op) => ({ value: op, label: op }))} onValueChange={(op) => set(key, { enabled: true, clauses: condition.clauses.map((entry, i) => i === index ? { ...entry, op: op as typeof entry.op } : entry) })} />
              <TextInput type="number" min={0} max={100000} aria-label={`${l(en, cn, cn)} ${index + 1}`} value={clause.value} onChange={(event) => set(key, { enabled: true, clauses: condition.clauses.map((entry, i) => i === index ? { ...entry, value: event.target.valueAsNumber } : entry) })} />
              {condition.clauses.length > 1 && <Button size="sm" variant="ghost" onClick={() => set(key, { enabled: true, clauses: condition.clauses.filter((_, i) => i !== index) })}>{l('Remove', '移除', '移除')}</Button>}
            </div>
          ))}
          {condition.clauses.length < 2 && <Button size="sm" variant="ghost" onClick={() => set(key, { enabled: true, clauses: [...condition.clauses, { op: '<=', value: 20 }] })}>{l('Add bound', '添加区间边界', '新增區間邊界')}</Button>}
        </>}
      </div>
    })}
    <div className="fl-drop-field">
      <Switch label={l('Rarity', '稀有度', '稀有度')} checked={!!rule.rarity?.enabled} onCheckedChange={(enabled) => onChange({ rarity: enabled ? { enabled: true, value: rule.rarity?.value ?? 'Rare' } : undefined })} />
      {rule.rarity?.enabled && <Select value={rule.rarity.value} ariaLabel={l('Item rarity', '物品稀有度', '物品稀有度')} options={rarities.map((rarity) => ({ value: rarity, label: rarity }))} onValueChange={(value) => onChange({ rarity: { enabled: true, value: value as typeof rule.rarity.value } })} />}
    </div>
  </div>
}

function RulePurpose({ rule }: { rule: FilterPlanRule }) {
  const l = useFilterLabel()
  const conditions: string[] = []
  const priceParts: string[] = []
  let requiresItemSelection = false
  const hasSelectedItems = rule.items.enabled && rule.items.ids.length > 0
  const unitLabel = (unit: FilterPriceBound['unit']) => unit === 'exalted'
    ? l('Exalted Orb', '崇高石', '崇高石')
    : unit === 'divine'
      ? l('Divine Orb', '神圣石', '神聖石')
      : unit === 'chaos'
        ? l('Chaos Orb', '混沌石', '混沌石')
        : l('Annulment Orb', '剥离石', '剝離石')
  if (rule.items.enabled && rule.items.ids.length) {
    conditions.push(l(`is one of the ${rule.items.ids.length} selected items`, `属于已选的 ${rule.items.ids.length} 项物品`, `屬於已選的 ${rule.items.ids.length} 項物品`))
  }
  if (rule.price.enabled) {
    if (rule.price.min) priceParts.push(`≥ ${rule.price.min.value} ${unitLabel(rule.price.min.unit)}`)
    if (rule.price.max) priceParts.push(`< ${rule.price.max.value} ${unitLabel(rule.price.max.unit)}`)
    if (priceParts.length) conditions.push(l(`has an item price ${priceParts.join(' and ')}`, `单件价格 ${priceParts.join(' 且 ')}`, `單件價格 ${priceParts.join(' 且 ')}`))
  }
  for (const [key, en, cn] of dropFields) {
    const condition = rule.drop[key]
    if (!condition?.enabled || !condition.clauses.length) continue
    requiresItemSelection = true
    const label = l(en, cn, cn)
    conditions.push(`${label} ${condition.clauses.map((clause) => `${clause.op} ${clause.value}`).join(' 且 ')}`)
  }
  if (rule.rarity?.enabled) {
    requiresItemSelection = true
    const rarity = rule.rarity.value === 'Normal'
      ? l('Normal', '普通', '普通')
      : rule.rarity.value === 'Magic'
        ? l('Magic', '魔法', '魔法')
        : rule.rarity.value === 'Rare'
          ? l('Rare', '稀有', '稀有')
          : l('Unique', '传奇', '傳奇')
    conditions.push(l(`has ${rarity} rarity`, `稀有度为${rarity}`, `稀有度為${rarity}`))
  }
  const action = rule.hidden
    ? l('hide it and apply the effects below', '隐藏物品，并套用下方特效', '隱藏物品，並套用下方特效')
    : l('show it and apply the effects below', '显示物品，并套用下方特效', '顯示物品，並套用下方特效')
  const text = !rule.enabled
    ? l('This rule is disabled. It does not match anything and is left out of generated filters.', '这条规则已停用，不会参与匹配，也不会写入生成的过滤器。', '這條規則已停用，不會參與符合，也不會寫入產生的篩選器。')
    : !conditions.length
      ? l('No match conditions are enabled, so this rule cannot catch any item. Enable at least one condition under “Match conditions”.', '还没有启用匹配条件，因此不会命中任何物品。请在“匹配条件”中至少启用一项。', '還沒有啟用符合條件，因此不會命中任何物品。請在「符合條件」中至少啟用一項。')
      : requiresItemSelection && !hasSelectedItems
        ? l('Drop and rarity conditions only apply to selected items. Enable the item condition and choose items first, or this rule will not be written to the generated filter.', '掉落和稀有度条件只对已选物品生效。请先启用物品条件并选择物品，否则这条规则不会写入生成的过滤器。', '掉落和稀有度條件只對已選物品生效。請先啟用物品條件並選擇物品，否則這條規則不會寫入產生的篩選器。')
        : l(
          `When an item ${conditions.join(', and ')}, ${action}. Rules above it take priority.`,
          `当物品${conditions.join('，且')}时，${action}。越靠上的规则越先匹配。`,
          `當物品${conditions.join('，且')}時，${action}。越靠上的規則越先符合。`,
        )
  return <div className={`fl-rule-purpose${rule.enabled ? '' : ' is-disabled'}`}>
    <Info aria-hidden="true" />
    <div>
      <strong>{l('What this rule does', '这条规则会做什么', '這條規則會做什麼')}</strong>
      <p>{text}</p>
    </div>
  </div>
}

export function RuleEditor({ rule, index }: { rule: FilterPlanRule; index: number }) {
  const l = useFilterLabel()
  const store = useLiveFilterStore()
  const catalog = useLiveFilterStore((state) => state.catalog)
  const snapshot = useLiveFilterStore((state) => state.scope?.snapshot)
  const rates = useMemo(() => filterPlanRates(snapshot), [snapshot])
  const conditionId = useId()
  const hasItems = rule.items.ids.length > 0
  const hasPrice = Boolean(rule.price.min || rule.price.max)
  const itemOn = rule.items.enabled && hasItems
  const priceOn = rule.price.enabled && hasPrice
  const itemLocked = itemOn && !priceOn
  const priceLocked = priceOn && !itemOn
  const lowerExalted = rule.price.min ? filterPlanPriceInExalted(rule.price.min, rates) : undefined
  const upperExalted = rule.price.max ? filterPlanPriceInExalted(rule.price.max, rates) : undefined
  const sameUnit = Boolean(rule.price.min && rule.price.max && rule.price.min.unit === rule.price.max.unit && rule.price.min.value >= rule.price.max.value)
  const crossUnit = lowerExalted !== undefined && upperExalted !== undefined ? lowerExalted >= upperExalted : undefined
  const inverted = priceOn && (crossUnit ?? sameUnit)
  const onChange = (patch: Partial<FilterPlanRule>) => store.updateRule(rule.id, patch)

  return <div className="fl-rule-editor">
    <header className="fl-rule-editor-head">
      <span className="fl-rule-index">{index + 1}</span>
      <TextInput aria-label={`${l('Rule', '规则', '規則')} ${index + 1} ${l('name', '名称', '名稱')}`} value={rule.name} onChange={(event) => onChange({ name: event.target.value })} />
      <Switch checked={rule.enabled} onCheckedChange={(enabled) => onChange({ enabled })} label={l('Enabled', '启用', '啟用')} />
      <Switch checked={rule.hidden} onCheckedChange={(hidden) => onChange({ hidden })} label={l('Hide items', '隐藏物品', '隱藏物品')} />
      <IconButton label={l(`Delete rule ${rule.name}`, `删除规则 ${rule.name}`, `刪除規則 ${rule.name}`)} variant="danger" onClick={() => store.removeRule(rule.id)}><Trash2 /></IconButton>
    </header>

    <RulePurpose rule={rule} />
    {rule.hidden && <p className="fl-rule-hidden-note">{l('This rule hides matching items; they remain visible while holding Alt, so the effects below still apply.', '这条规则会隐藏命中的物品；隐藏物品在游戏内按住 Alt 仍可见，所以下面的特效照样会生效。', '這條規則會隱藏命中的物品；隱藏物品在遊戲內按住 Alt 仍可見，所以下面的特效照樣會生效。')}</p>}

    <section className="fl-rule-section" aria-labelledby={`${conditionId}-title`}>
      <h3 id={`${conditionId}-title`}>{l('Match conditions', '匹配条件', '符合條件')}</h3>
      <div className="fl-condition-grid">
        <div className="fl-condition-card">
          <div className="fl-condition-head">
            <h4>{l('Item condition', '物品条件', '物品條件')}</h4>
            <Switch checked={itemOn} disabled={!hasItems || itemLocked} onCheckedChange={(next) => onChange({ items: { ...rule.items, enabled: next } })} label={l('Enabled', '启用', '啟用')} describedBy={`${conditionId}-items`} />
          </div>
          <div className="fl-condition-tools">
            <Button size="sm" variant={hasItems ? 'secondary' : 'primary'} onClick={() => store.setPicker({ kind: 'rule-items', ruleId: rule.id })}><PackageSearch />{hasItems ? l(`Selected ${rule.items.ids.length} · Edit`, `已选 ${rule.items.ids.length} 项 · 修改`, `已選 ${rule.items.ids.length} 項 · 修改`) : l('Choose items', '选择物品', '選擇物品')}</Button>
            {hasItems && <Button size="sm" variant="ghost" onClick={() => onChange({ items: { ...rule.items, ids: [], enabled: false } })}>{l('Clear', '清空', '清空')}</Button>}
          </div>
          {hasItems && <div className="fl-chip-row">
            {rule.items.ids.slice(0, CHIPS_LIMIT).map((id) => <Chip key={id} tone="gold" onRemove={() => onChange({ items: { ...rule.items, ids: rule.items.ids.filter((entry) => entry !== id) } })}>{itemLabelOf(catalog, id)}</Chip>)}
            {rule.items.ids.length > CHIPS_LIMIT && <Chip>{l(`${rule.items.ids.length - CHIPS_LIMIT} more`, `另有 ${rule.items.ids.length - CHIPS_LIMIT} 项`, `另有 ${rule.items.ids.length - CHIPS_LIMIT} 項`)}</Chip>}
          </div>}
          <p id={`${conditionId}-items`} className="fl-condition-hint">
            {!hasItems ? l('Choose items first, then enable this condition.', '先选择物品，再启用此条件。', '先選擇物品，再啟用此條件。')
              : itemLocked ? l('The only enabled condition. Enable the price condition to turn this off.', '当前唯一启用的条件。启用价格条件后可关闭。', '目前唯一啟用的條件。啟用價格條件後可關閉。')
              : itemOn ? l('Matches the intersection of the selected items and price range.', '只匹配所选物品与价格区间的交集。', '只符合所選物品與價格區間的交集。')
              : l('Turned off. Selected items are kept.', '已关闭。所选物品已保留。', '已關閉。所選物品已保留。')}
          </p>
        </div>
        <div className="fl-condition-card">
          <div className="fl-condition-head">
            <h4>{l('Price condition', '价格条件', '價格條件')}</h4>
            <Switch checked={priceOn} disabled={!hasPrice || priceLocked} onCheckedChange={(next) => onChange({ price: { ...rule.price, enabled: next } })} label={l('Enabled', '启用', '啟用')} describedBy={`${conditionId}-price`} />
          </div>
          <div className="fl-price-grid">
            <PriceBoundEditor label={l('From (inclusive)', '下限（含）', '下限（含）')} point={rule.price.min} rates={rates} onChange={(min) => onChange({ price: { ...rule.price, min } })} />
            <PriceBoundEditor label={l('To (exclusive)', '上限（不含）', '上限（不含）')} point={rule.price.max} rates={rates} onChange={(max) => onChange({ price: { ...rule.price, max } })} />
          </div>
          <p id={`${conditionId}-price`} className={`fl-condition-hint ${inverted ? 'fl-text-ember' : ''}`}>
            {inverted ? l('The lower bound is not below the upper bound; this rule matches nothing.', '下限不低于上限，这条规则不会命中任何物品。请调整数值或单位。', '下限不低於上限，這條規則不會命中任何物品。請調整數值或單位。')
              : !hasPrice ? l('Fill a price range first, then enable this condition.', '先填写价格区间，再启用此条件。', '先填寫價格區間，再啟用此條件。')
              : priceLocked ? l('The only enabled condition. Enable the item condition to turn this off.', '当前唯一启用的条件。启用物品条件后可关闭。', '目前唯一啟用的條件。啟用物品條件後可關閉。')
              : !priceOn ? l('Turned off. The entered range is kept.', '已关闭。填写的价格区间已保留。', '已關閉。填寫的價格區間已保留。')
              : l('Leave the upper bound empty for no cap.', '留空上限表示不封顶。', '留空上限表示不封頂。')}
          </p>
        </div>
      </div>
      <div className="fl-drop-card">
        <h4>{l('Drop conditions', '掉落条件', '掉落條件')}<small>{l('Optional. Filter by stack size, item level and more.', '可选。按堆叠数量、物品等级等进一步筛选。', '可選。按堆疊數量、物品等級等進一步篩選。')}</small></h4>
        <DropCondition rule={rule} onChange={onChange} />
      </div>
    </section>

    <section className="fl-rule-section" aria-label={l('Display & effects', '显示与特效', '顯示與特效')}>
      <h3>{l('Display & effects', '显示与特效', '顯示與特效')}</h3>
      <EffectSection rule={rule} />
    </section>
  </div>
}
