type LibraryPurposeLabel = (en: string, cn: string, tw: string, ko: string) => string

export function libraryPurposeContent(t: LibraryPurposeLabel) {
  return {
    label: t('Why live filters', '为什么需要实时过滤器', '為什麼需要即時篩選器', '실시간 필터가 필요한 이유'),
    title: t('Market prices change. The in-game .filter does not.', '行情会变，游戏里的 .filter 不会自己变。',
      '行情會變，遊戲裡的 .filter 不會自己變。', '시세는 변하지만 게임의 .filter 파일은 저절로 바뀌지 않습니다.'),
    description: t(
      'The game cannot read market prices, so a normal filter is just a fixed item list. This module reprices items with the latest quotes, applies your show/hide rules and effects, then writes a game-ready filter. Install once and it keeps updating.',
      '游戏过滤器读不到行情，普通过滤器只是一份静态名单。这里会按最新报价重新分档，套用你设置的显示、隐藏和特效，再写回游戏；安装一次后自动更新，不用每次手动改文件。',
      '遊戲篩選器讀不到行情，一般篩選器只是一份靜態名單。這裡會依最新報價重新分檔，套用你設定的顯示、隱藏和特效，再寫回遊戲；安裝一次後自動更新，不必每次手動改檔案。',
      '게임에서 시세를 읽을 수 없으므로 일반 필터는 고정된 아이템 목록입니다. 최신 시세로 가격 구간을 다시 나누고 표시·숨기기 규칙과 효과를 적용한 뒤 게임용 필터를 만듭니다. 한 번 설치하면 계속 업데이트됩니다.',
    ),
    steps: [
      {
        title: t('Fetch latest quotes', '获取最新行情', '取得最新行情', '최신 시세 가져오기'),
        description: t('Read current prices on the refresh interval.', '按刷新间隔读取当前报价。', '依重新整理間隔讀取目前報價。', '새로고침 간격에 맞춰 현재 시세를 읽습니다.'),
      },
      {
        title: t('Apply your rules', '套用你的规则', '套用你的規則', '내 규칙 적용'),
        description: t('Price tiers and conditions decide how items appear.', '价格档和条件决定物品怎么显示。', '價格檔和條件決定物品怎麼顯示。', '가격 구간과 조건에 따라 아이템의 표시 방식을 정합니다.'),
      },
      {
        title: t('Write back to the game', '自动写回游戏', '自動寫回遊戲', '게임용 필터에 자동 반영'),
        description: t('Regenerate the .filter and keep it updated after install.', '重新生成 .filter，安装后持续自动更新。', '重新產生 .filter，安裝後持續自動更新。', '.filter 파일을 다시 만들고 설치 후에도 계속 업데이트합니다.'),
      },
    ],
  }
}
