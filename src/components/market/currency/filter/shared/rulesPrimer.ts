type RulesPrimerLabel = (en: string, cn: string, tw: string, ko: string) => string

export function rulesPrimerContent(t: RulesPrimerLabel) {
  return {
    title: t('Rules decide what is shown, and how', '规则决定“显示什么、怎么显示”', '規則決定「顯示什麼、怎麼顯示」', '규칙은 무엇을 어떻게 표시할지 결정합니다'),
    intro: t(
      'Each rule is an “if this, then that” instruction. All enabled conditions must match; the rule then shows or hides the item and applies its effects.',
      '每条规则都是一条“如果…就…”指令：启用的匹配条件同时满足后，规则才会决定显示或隐藏物品，并套用光柱、图标和音效。',
      '每條規則都是一條「如果…就…」指令：啟用的符合條件同時滿足後，規則才會決定顯示或隱藏物品，並套用光柱、圖示和音效。',
      '각 규칙은 “조건이 맞으면 이렇게 처리한다”는 지시입니다. 활성화된 조건이 모두 맞으면 아이템을 표시하거나 숨기고 규칙의 효과를 적용합니다.',
    ),
    steps: [
      t('Match items, price and drop conditions', '匹配物品、价格和掉落条件', '符合物品、價格和掉落條件', '아이템, 가격, 드롭 조건 확인'),
      t('Top to bottom; first match wins', '从上到下，首个命中生效', '從上到下，首個命中生效', '위에서 아래로 확인하고 첫 번째로 일치한 규칙 적용'),
      t('Show or hide, then apply effects', '显示或隐藏，再套用特效', '顯示或隱藏，再套用特效', '표시하거나 숨긴 뒤 효과 적용'),
    ],
  }
}
