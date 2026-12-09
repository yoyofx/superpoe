type RulesHelpLabel = (en: string, cn: string, tw: string, ko: string) => string

export const rulesHelpLabel = (t: RulesHelpLabel) => t('Rules help', '规则说明', '規則說明', '규칙 도움말')

export function rulesHelpContent(t: RulesHelpLabel) {
  return {
    title: t('Rules help', '规则使用说明', '規則使用說明', '규칙 도움말'),
    heading: t('A rule means “if this, then that”', '一条规则就是「如果…就…」', '一條規則就是「如果…就…」', '규칙은 “조건이 맞으면 이렇게 처리한다”는 뜻입니다'),
    intro: t(
      'The match conditions decide which drops this rule catches. The display/hide switch and effects decide what happens after a match. All enabled conditions in the same rule must match.',
      '匹配条件决定哪些掉落会命中这条规则；显示/隐藏和特效决定命中后游戏里怎么表现。同一条规则里启用的条件需要同时满足。',
      '符合條件決定哪些掉落會命中這條規則；顯示/隱藏和特效決定命中後遊戲裡怎麼表現。同一條規則裡啟用的條件需要同時滿足。',
      '일치 조건은 이 규칙이 적용되는 드롭을 정합니다. 표시/숨기기와 효과는 일치한 뒤의 동작을 정합니다. 한 규칙에서 켠 조건은 모두 충족해야 합니다.',
    ),
    steps: [
      t(
        'Example: “item price ≥ 1 Divine” → show the item with this rule’s beam, icon and sound.',
        '例子：单件价格 ≥ 1 神圣石 → 显示物品，并使用这条规则设置的光柱、图标和音效。',
        '例子：單件價格 ≥ 1 神聖石 → 顯示物品，並使用這條規則設定的光柱、圖示和音效。',
        '예: “아이템 가격 ≥ 1 신성한 오브” → 아이템을 표시하고 이 규칙의 빛기둥, 아이콘, 소리를 적용합니다.',
      ),
      t(
        'Rules match from top to bottom. After the first rule catches an item, lower rules no longer process it.',
        '规则从上到下依次匹配；同一件物品被上面的规则命中后，下面的规则不会再处理它。',
        '規則從上到下依次符合；同一件物品被上面的規則命中後，下面的規則不會再處理它。',
        '규칙은 위에서 아래로 적용됩니다. 아이템이 처음 일치한 규칙에서 처리되면 아래 규칙은 그 아이템을 처리하지 않습니다.',
      ),
      t(
        'Price tiers are not live in-game checks. When the filter is generated, current prices put items into a static list; changes apply after auto refresh or save.',
        '价格档不是游戏内实时判断：生成过滤器时按当前行情把物品写进静态名单；行情变化后要等自动刷新或保存重新生成。',
        '價格檔不是遊戲內即時判斷：產生篩選器時按目前行情把物品寫進靜態名單；行情變化後要等自動重新整理或儲存重新產生。',
        '게임 내에서 가격 구간을 실시간으로 판단하지 않습니다. 필터를 생성할 때 현재 가격으로 고정 목록을 만들고, 가격 변화는 자동 새로고침이나 저장으로 다시 생성한 뒤 반영됩니다.',
      ),
      t(
        'Hide rules make matching items hidden by default (hold Alt to reveal them). A rule that would hide an item worth 1 Divine or more is blocked as unsafe.',
        '隐藏规则会让命中的物品默认不显示（按住 Alt 仍可见）。会隐藏「价值 ≥1 神圣石」物品的规则会被安全兜底拦截。',
        '隱藏規則會讓命中的物品預設不顯示（按住 Alt 仍可見）。會隱藏「價值 ≥1 神聖石」物品的規則會被安全防護攔截。',
        '숨기기 규칙과 일치하는 아이템은 기본적으로 보이지 않습니다(Alt를 누르면 표시). 신성한 오브 1개 이상의 가치가 있는 아이템을 숨기는 규칙은 안전을 위해 차단됩니다.',
      ),
    ],
    footer: t(
      'The default plan’s four price tiers (Exalted / Chaos / Annulment / Divine) are just four ready-made rules of this kind.',
      '默认方案的四个价格档（崇高/混沌/剥离/神圣）就是四条预置好的例子。',
      '預設方案的四個價格檔（崇高/混沌/剝離/神聖）就是四條預設好的例子。',
      '기본 계획의 네 가격 구간(엑잘티드 / 카오스 / 소멸 / 신성)은 이런 규칙을 미리 만든 예입니다.',
    ),
  }
}
