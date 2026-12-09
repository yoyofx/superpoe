type GuideLabel = (en: string, cn: string, tw: string, ko: string) => string

export function newPlanGuideContent(t: GuideLabel) {
  return {
    chooseBase: {
      title: t('First, choose a base filter', '第一步：先选一个基础过滤器', '第一步：先選一個基礎篩選器', '먼저 기본 필터를 선택하세요'),
      description: t(
        'The base filter handles the fallback rules. Your custom rules only use their own conditions and effects. NeverSink is the recommended starting point.',
        '基础过滤器负责普通物品的兜底显示；自定义规则只使用自己的条件和特效。新手推荐使用 NeverSink。',
        '基礎篩選器負責一般物品的兜底顯示；自訂規則只使用自己的條件和特效。新手推薦使用 NeverSink。',
        '기본 필터는 사용자 규칙과 일치하지 않는 아이템을 처리합니다. 사용자 규칙에는 자체 조건과 효과만 적용됩니다. 처음에는 NeverSink를 권장합니다.',
      ),
    },
    review: {
      title: t('Get this plan into the game', '把这个方案用起来', '讓這個方案開始運作', '이 계획을 게임에 적용하세요'),
      description: t(
        'Your price tiers are ready. Review them if needed, save the plan, then install it.',
        '价格档已经预置好。按需检查后保存方案，再安装到游戏。',
        '價格檔已經預設好。按需檢查後儲存方案，再安裝到遊戲。',
        '가격 구간이 준비되었습니다. 필요하면 검토한 뒤 계획을 저장하고 설치하세요.',
      ),
    },
    expand: t('Expand getting started guide', '展开使用引导', '展開使用引導', '시작 안내 펼치기'),
    collapse: t('Collapse getting started guide', '收起使用引导', '收起使用引導', '시작 안내 접기'),
    base: {
      title: t('Base filter', '基础过滤器', '基礎篩選器', '기본 필터'),
      ready: t('Ready', '已就绪', '已就緒', '준비됨'),
      chosen: t('The plan will build on top of this filter.', '方案会在这个过滤器的基础上生成。',
        '方案會在這個篩選器的基礎上產生。', '이 필터를 기반으로 계획을 생성합니다.'),
      required: t('Required. NeverSink is the recommended choice for a new plan.', '必选。新方案推荐使用 NeverSink。',
        '必選。新方案推薦使用 NeverSink。', '필수입니다. 새 계획에는 NeverSink를 권장합니다.'),
      scan: t('In-game filter', '游戏内过滤器', '遊戲內篩選器', '게임 필터'),
    },
    rules: {
      title: t('Rules and effects', '规则与特效', '規則與特效', '규칙과 효과'),
      preset: t('Preset', '已预置', '已預設', '프리셋'),
      presetDescription: t(
        'The default rules already cover every currency. In most cases, you only need to adjust the price ranges.',
        '默认规则已包含所有通货，通常只需要调整价格区间。',
        '預設規則已包含所有通貨，通常只需要調整價格區間。',
        '기본 규칙에는 모든 화폐가 포함되어 있습니다. 대부분 가격 범위만 조정하면 됩니다.',
      ),
      emptyDescription: t(
        'A rule means “when these conditions match, show/hide and apply these effects.” Add at least one so the filter knows what to process.',
        '规则就是“条件命中 → 显示/隐藏 + 特效”。至少新增一条，让过滤器知道要处理什么。',
        '規則就是「條件命中 → 顯示/隱藏 + 特效」。至少新增一條，讓篩選器知道要處理什麼。',
        '규칙은 “조건에 맞으면 표시하거나 숨기고 효과를 적용한다”는 뜻입니다. 필터가 처리할 규칙을 하나 이상 추가하세요.',
      ),
      review: t('Review rules', '查看规则', '查看規則', '규칙 검토'),
    },
    save: {
      title: t('Save the plan', '保存方案', '儲存方案', '계획 저장'),
      description: t('A plan must be saved before it can be written to the game folder.', '方案必须先保存，才能写入游戏过滤器目录。',
        '方案必須先儲存，才能寫入遊戲篩選器目錄。', '게임 필터 폴더에 쓰려면 먼저 계획을 저장해야 합니다.'),
    },
    saved: {
      needsSave: {
        title: t('Save your changes before installing', '先保存修改，再安装到游戏', '先儲存修改，再安裝到遊戲', '설치하기 전에 변경 사항을 저장하세요'),
        description: t('Installing uses the saved version. Save first so your latest edits are not missed.',
          '安装使用的是已保存版本。先保存，避免最新修改没有写进过滤器。', '安裝使用的是已儲存版本。先儲存，避免最新修改沒有寫進篩選器。',
          '저장한 버전이 설치됩니다. 최근 변경 사항을 반영하려면 먼저 저장하세요.'),
      },
      nextInstall: {
        title: t('One step left: install the plan', '还差一步：安装到游戏', '還差一步：安裝到遊戲', '마지막 단계: 계획 설치'),
        description: t('Install writes the filter into the game folder. Then choose it once in the in-game filter settings.',
          '安装会把过滤器写入游戏目录，之后在游戏内过滤器设置中选中它。', '安裝會把篩選器寫入遊戲資料夾，之後在遊戲內篩選器設定中選取它。',
          '설치하면 게임 폴더에 필터가 기록됩니다. 그다음 게임의 필터 설정에서 한 번 선택하세요.'),
      },
      badge: t('Saved', '已保存', '已儲存', '저장됨'),
      savedDescription: t('The latest version is ready to install.', '最新版本已经可以安装。', '最新版本已經可以安裝。', '최신 버전을 설치할 수 있습니다.'),
      saveChanges: t('Save changes', '保存修改', '儲存修改', '변경 사항 저장'),
    },
    install: t('Install to the game', '安装到游戏', '安裝到遊戲', '게임에 설치'),
  }
}
