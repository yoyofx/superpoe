# SuperPoE2 上游资源与生成管线标准

## 1. 目的

本规范定义 SuperPoE2 的数据、图片、翻译、Lua 运行时文件和 UI 素材如何取得、转换、校验和发布。

核心原则：**上游是唯一事实来源，`public/` 是可重复生成并随应用发布的运行时产物。**

PoB2 和 PoeCharm2 由子模块 gitlink 固定版本，Xiletrade 保持独立只读 checkout。显式更新上游后重新运行管线；正常的上游内容更新不应要求手工修改 `public/`，也不应要求修改前端业务代码。

跨模块的上游项目、运行时服务、随包素材、许可证缺口和 1.0 更新顺序统一登记在 [PoE2 1.0 上游依赖与外部资源维护基线](game-update-1.0-upstream-reference.md)。

## 2. 适用范围

本规范适用于：

- 天赋树数据、节点、连线、背景、图标和版本信息。
- 职业、升华、装备底材、传奇装备、珠宝、药剂、护符和镶嵌物。
- 主动技能、辅助宝石、装备授予技能、名称、标签、描述和图标。
- 简体中文、繁体中文、韩文等显示翻译。
- PoB Lua 计算代码及其 Data 文件。
- 从上游复制或转换的运行时 UI 素材。

应用源码、npm 依赖和用户保存的构筑不属于资源生成产物，仍按各自的开发和存储规则维护。

## 3. 上游与职责

### 3.1 Path of Building PoE2

目录：`upstreams/PathOfBuilding-PoE2/`

来源：[PathOfBuildingCommunity/PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2)

它是游戏语义和计算语义的首要上游，负责稳定 ID、数据关系、天赋树、职业、升华、装备、宝石、技能描述、Lua 计算数据及其自带美术资源。其他上游不得覆盖这些稳定 ID、关系和计算语义。

### 3.2 PoeCharm2

目录：`upstreams/PoeCharm2/`

来源：[Chuanhsing/PoeCharm2](https://github.com/Chuanhsing/PoeCharm2)

它是本地化文本的首要上游。翻译只影响显示和搜索，不得成为业务主键，也不得改变 PoB 原始英文、稳定 ID、导入导出或计算输入。

### 3.3 PoE2DB

来源：[PoE2DB](https://poe2db.tw/)

PoE2DB 是缺失图片和缺失用户可见说明的补充上游。管线可以下载其公开资源并保存为本地生成产物，但应用运行时不得依赖 PoE2DB 热链。

暗金补录目录对照随包 PoB 的暗金预设，按英文装备名和底材组合查找缺项，并匹配同一张装备卡的简体中文资料。无法唯一匹配时保留英文卡片，`zhCN` 设为 `null`，在资源清单中记录警告。目录保留等级需求、各组词缀和数值范围。只有通过当前 PoB 运行时往返校验的条目才生成可加入仓库的装备文本。

PoE2DB 数据与 PoB 冲突时：

1. ID、分类、关系和计算字段以 PoB 为准。
2. PoB 缺少图片时才使用 PoE2DB 图片。
3. PoB 缺少用户可见描述时才使用 PoE2DB 描述，并在 manifest 中记录来源。

### 3.4 Xiletrade

目录：`upstreams/Xiletrade/`

来源：[maxensas/xiletrade](https://github.com/maxensas/xiletrade)

Xiletrade 是装备剪贴板结构解析、词缀消歧和多语言 PoE2 查询目录的行为与数据上游。只允许通过项目管线读取其版本化 Git checkout；应用运行时只读取提交到 `public/data/xiletrade/` 的校验产物，不直接遍历上游仓库。

使用边界：

1. 只同步 PoE2 的 `*Two.json` 与 `ParsingRules.json`，不带 `Two` 的 PoE1 数据不进入产物。
2. 输入来自 `src/Xiletrade.Library/Data/Lang/`；旧的 `Xiletrade/Data/` 目录不是 Library 运行数据，禁止作为管线来源。
3. SuperPoE 用 TypeScript 独立实现所需行为，不加载 Xiletrade 程序集、不引入 sidecar，也不修改上游文件。
4. `FiltersTwo.json` 是四种游戏语言解析、statId 和查询投影的版本化事实来源；官方 Trade API 负责联赛、Search 与 Fetch。
5. 任何运行时产物必须记录 Xiletrade commit 和全部输入文件 SHA-256。

当前运行时目录由 `npm run pipeline:xiletrade` 生成：

- 输入：`upstreams/Xiletrade/src/Xiletrade.Library/Data/Lang/{en-US,zh-CN,zh-TW,ko-KR}/` 下的 `FiltersTwo/ItemsTwo/CurrencyTwo/BasesTwo/ModsTwo/WordsTwo/ParsingRules`。
- 输出：`public/data/xiletrade/<locale>/` 和 `public/data/xiletrade/manifest.json`。
- `FiltersTwo` 与 `ParsingRules` 直接参与运行时解析；其他文件保留给物品识别和后续消歧，不能手工编辑产物。
- `manifest.json` 记录生成时的 Xiletrade commit 和各语言各文件 SHA-256；升级上游后必须重新生成并运行四语言 fixture。
- 升级上游后需再运行 `npm run pipeline:poe2-currency-localization`，重新生成渲染层翻译表 `src/engine/poe2CurrencyLocalization.ts`。
- `/data/leagues`、Search 与 Fetch 仍由目标区服官方接口实时提供。

项目共享的客户端底材名册为 `public/data/client-base-item-types.json`，按游戏版本保存完整的 `BaseItemTypes` 名称。
PoB2 生成的 `public/data/item-bases.json` 只提供装备底材的属性与需求；完整名册还覆盖通货、符文、碎片和远征物等。
当前它同时用于校验装备底材和过滤 Xiletrade 目录里当前客户端已移除的交易物品名，不替换 Xiletrade 的解析或翻译数据。
更新方式：准备客户端 `BaseItemTypes.jsonl`（`us/BaseItemTypes.jsonl`）或其 `BaseItemTypes.datc64`，运行：

```powershell
npm run pipeline:client-base-item-types -- <BaseItemTypes.jsonl 或客户端目录> --version 1.0
```

### 3.5 WeGame

WeGame 是构筑导入来源，不是全局资源事实来源。导入结果携带的精确图片 URL 仅可用于该构筑的即时显示或进入离线缓存，不得反向覆盖全局装备、技能或翻译目录。

`docs/design/references/wegame-poe2/` 只用于设计研究，除非明确纳入生成管线，否则不是运行时资源。

### 3.5 来源、脚本与产物对应关系

下面的映射是资源管线的唯一维护入口。新增或替换上游时，必须同时更新本表和对应脚本的来源常量；不能在 `public/` 中直接修改生成结果。

| 来源 | 读取入口 | 负责内容 | 生成产物 | 运行时用途 |
| --- | --- | --- | --- | --- |
| PoB2 `Data/Bases`、`Data/Uniques`、`Data/ModRunes.lua`、`Data/Gems.lua` | `scripts/sync_poe2db_item_icons.py`、`scripts/build_item_base_data.py` | 作为装备底材、传奇、镶嵌物和技能的规范 ID、分类及覆盖校验来源 | `public/data/item-bases.json`、`public/data/item-icons.json` 等 | 装备识别、名称/底材匹配和图标索引的规范基础 |
| PoB2 `Data/Gems.lua`、`Data/Skills/*.lua` | `scripts/build_skill_catalog.py`、`scripts/build_rune_details.py` | 技能、辅助宝石、装备授予技能的 ID、标签、描述和计算相关定义 | `public/data/skill-catalog.json`、`public/data/rune-details.json` | 技能面板、宝石 tooltip 和装备授予技能显示；不使用 PoE2DB 覆盖计算语义 |
| PoeCharm2 `Data/Translate/{zh-rCN,zh-rTW,ko-KR}` | `scripts/sync_poecharm_translations.py` / `npm run pipeline:translations` | 通用界面和游戏词条翻译 | `public/data/Translate/`、`public/data/translation-files.json` | 当前语言的显示与搜索回退 |
| Xiletrade Library `FiltersTwo/ItemsTwo/CurrencyTwo/BasesTwo/ModsTwo/WordsTwo/ParsingRules` | `scripts/build_xiletrade_parser_catalog.mjs` | 四语言装备剪贴板解析、词缀模板、statId 和查询投影 | `public/data/xiletrade/` | 装备仓库查价、快捷键查价和游戏文本自定义装备共享 |
| 客户端 `BaseItemTypes`（`BaseItemTypes.jsonl` 或 `BaseItemTypes.datc64`） | `scripts/build_client_base_item_types.py` / `npm run pipeline:client-base-item-types` | 按游戏版本保存项目共享的完整底材名称，校验装备底材和过滤器可写入的 `BaseType` | `public/data/client-base-item-types.json` | 过滤 Xiletrade 目录中当前客户端已移除的交易物品名，避免 `.filter` 无法载入；同时校验 PoB2 装备底材 |
| `public/data/xiletrade/` 四语言 `CurrencyTwo.json` | `scripts/build-poe2-currency-localization.mjs` | 通货与交易物品名的简中/繁中/韩文对照表（合并步骤） | `src/engine/poe2CurrencyLocalization.ts` | 国际服行情列表与详情按全局语言显示名称与分类 |
| PoE2DB 物品/技能公开目录页 | `scripts/sync_poe2db_item_icons.py` | 装备、珠宝、药剂、咒符、技能和辅助宝石的图片 URL；部分用户可见名称/描述 | `public/assets/items/poe2db/`、`public/assets/skills/poe2db/`、`public/data/item-icons.json`、`public/data/skill-icons.json` | 本地图片和缺失用户描述的补充；运行时不请求网站 |
| PoE2DB 英文和简体中文 `Unique_item` 目录、随包 PoB 暗金预设 | `scripts/build_poe2db_unique_catalog.py` | PoB 缺失的暗金名称、底材、需求和中英文词缀 | `public/data/poe2db-unique-catalog.json` | 装备仓库离线查阅。通过 PoB 校验的装备可加入仓库 |
| PoE2DB `us/cn/tw/kr` 的 `Affinity_Modifier`、`Mages_Legacy` 页面 | `scripts/build_poe2db_named_modifiers.py` | 官方交易词缀目录只有名称、没有效果说明的名称型词缀（亲和、法师遗产） | `public/data/poe2db-named-modifiers.json` | 集市增强属性选择器展示描述并支持按效果搜索；查询仍使用官方 stat ID |
| PoB2 `TreeData/{version}/tree.lua`、`public/data/tree-web-{version}.json`、PoECharm2 被动翻译 | `scripts/build_pob_passive_modifiers.ts` / `npm run pipeline:passive-modifiers` | 为 `Allocates`（涂油/附魔）与「无根之源」范围关键天赋生成简繁韩被动名称、别名和效果索引 | `public/data/poe2-passive-modifiers.json` | 集市增强物品列表、属性筛选和已选词缀行直接展示被动效果；不改变官方查询 ID |
| PoE2DB `cn/tw/kr` 实体页 | `scripts/sync_poe2db_item_icons.py`、`scripts/build_skill_catalog.py` | 装备授予技能及技能/宝石的本地化名称和描述 | `public/data/skill-icons.json`、`public/data/skill-catalog.json`、`public/data/rune-details.json` | 当前语言的结构化 tooltip；按 PoB `skillId` 关联 |
| 国服与国际服 `/api/trade2/data/items`、PoE2DB 英文及简繁物品页、PoB 宝石目录、Xiletrade `BasesTwo` 和 `ItemClassTwo` | `python scripts/build_market_item_localizations.py` | 按物品页面路径补充简繁名称，结合目录和稳定物品类补齐两服可用的集市类别 ID | `public/data/market-item-localizations.json` | 显示优先采用 PoeCharm2，搜索也识别其他已核对的译名。候选由目标区服的官方界面提供 |
| PoE2DB Rune/Soul Core/Idol/Congealed Mist 页面 | `scripts/build_rune_details.py` | 镶嵌物名称的简体、繁体本地化 | `public/data/rune-details.json` | 镶嵌物槽位和装备详情显示 |
| PoE2DB 被动树规划器接口 `data/passive-skill-tree/{version}/data_us.json` | `scripts/sync_build_planner_passives.py` | PoB 数字节点 ID 到官方规划器字符串 ID 的映射 | `public/data/build-planner-passives-{version}.json` | 天赋树规划器交互和节点跳转；不提供天赋计算数值 |
| PoE2DB 图片 CDN `cdn.poe2db.tw/image/` | `scripts/sync_poe2db_item_icons.py` | 已由目录页解析出的图片二进制 | `public/assets/items/poe2db/`、`public/assets/skills/poe2db/` | 离线显示图片；CDN 不是独立的语义或 ID 来源 |

其中，`scripts/build_skill_catalog.py`、`scripts/build_rune_details.py` 和 `scripts/build-poe2-currency-localization.mjs` 是合并步骤：前两者以 PoB2 定义为主，再附加 PoE2DB 的图标或本地化字段；后者把 Xiletrade 目录压成渲染层使用的紧凑翻译表。`public/data/resource-manifest.json` 记录生成时间、上游提交、统计、警告以及每个本地文件的 hash；PoE2DB 没有可固定的 Git commit，因此以访问地址、生成时间和生成产物 hash 作为版本审计依据。

管线访问 PoE2DB 的网络范围仅限资源刷新阶段：普通 `npm run build`、Electron 启动和所有用户运行时页面只读取本地 `public/` 文件。Lua bundle 由本地已固定上游生成，其余运行资源按原规则提交。`.cache/poe2db/` 只用于生成阶段缓存，不能作为运行时资源目录，也不得提交到仓库。

## 4. 不可变边界

- `upstreams/` 下的源码视为只读，不在 SuperPoE2 中直接修改；PoB2 和 PoeCharm2 以 gitlink 记录版本，Xiletrade 为忽略的独立 checkout。
- 切换主仓库分支后运行 `npm run upstream:init` 同步子模块；仅使用显式升级命令更改 gitlink，不在日常构建时拉取最新上游。
- `public/` 下由管线生成的 JSON、图片和 Lua bundle 禁止人工修补。
- 修复缺图、缺字段或错误映射时，应修改解析器、转换器或校验器，然后重新生成。
- `public/pob-lua/`、`public/superpoe-lua/` 是不再跟踪的生成目录，开发和打包准备阶段从固定源码生成；其他运行时数据和图片仍按原规则提交。发行包仍包含生成结果，终端用户无需上游仓库、Python 或联网即可使用这些本地资源。

## 5. 统一数据模型

所有领域数据必须遵守以下规则：

1. 使用 PoB 稳定 ID 作为规范主键。
2. 英文名称、中文名称、`gemId`、`skillId`、`variantId`、底材名称等只作为字段或别名。
3. 查询顺序固定为稳定 ID、领域 ID、变体 ID、英文名称、规范化别名。
4. 不使用中文文本作为导入导出、计算或持久化主键。
5. 同一实体只保留一条规范记录，图片、描述、翻译和来源通过该记录关联。
6. 兼容期可以继续输出旧 JSON，但旧文件必须由统一 catalog 派生，不能形成第二份事实来源。

目标 catalog 至少包括：

- `tree`：树版本、节点、连接线、职业和升华。
- `items`：底材、传奇、装备类型、镶嵌物和图片。
- `skills`：主动技能、辅助宝石、授予技能、描述、标签和图片。
- `translations`：语言 manifest 和英文到本地化文本的映射。
- `runtime`：Lua bundle 与所需 Data 文件。

## 6. 资源解析优先级

### 6.1 图片

1. PoB 上游内与稳定 ID 或原始资源路径明确关联的图片。
2. PoE2DB 中与同一 PoB 实体明确关联的图片。
3. 已验证兼容的上一资源版本图片。
4. 按资源类型生成的统一占位图。

禁止按模糊名称静默覆盖已命中的稳定 ID 图片。使用回退或占位图时，必须记录到 manifest 和覆盖率报告。

### 6.2 描述和属性

1. PoB 数据定义和 `Data/Skills/*.lua`。
2. PoE2DB 对应实体页面，仅补 PoB 缺失的用户可见描述。
3. 无可靠来源时保存为 `null`，UI 明确显示暂无描述。

装备授予技能的本地化描述由 PoE2DB `cn/tw/kr` 页面补充，但仍以 PoB `skillId`、英文名称和别名关联。译文作为 `localizedDescriptions` 字段进入统一技能 catalog，不写入 PoeCharm2 上游，也不覆盖 PoB 英文原文。

内部、隐藏、怪物或子技能可以没有用户描述，但必须与用户可选择的主动技能和辅助宝石分开统计。

### 6.3 翻译

1. PoeCharm2 对应语言和领域文件。
2. 项目的词缀补充译表 `src/data/translations/pob-stat-supplements.csv`。同步脚本检查原文和译文的占位符，再生成三种语言的 CSV 并加入翻译清单。
3. 项目自身的 UI 文案。
4. 未命中时显示 PoB 英文原文。

不得为了提高表面翻译率而在生成产物中人工写入译文。

## 7. 管线契约

全量入口统一为：

```powershell
npm run pipeline:all -- 1_0
```

最终的 `pipeline:all` 必须按确定顺序完成：

1. 检查依赖和两个上游目录。
2. 记录上游 commit、工作区状态和目标游戏数据版本。
3. 生成天赋树、职业、升华、装备、技能、翻译和 Lua bundle。
4. 转换 PoB 本地图集和 UI 素材。
5. 从 PoE2DB 补齐缺失图片或描述。生成 PoB Lua bundle 后，再刷新暗金补录目录。
6. 执行引用、覆盖率、版本和文件完整性校验。
7. 生成全局资源 manifest 和覆盖率报告。
8. 所有阶段成功后，原子替换正式生成目录。

单领域命令用于开发和诊断，例如 `pipeline:tree`、`pipeline:items`、`pipeline:skills`、`pipeline:translations` 和 `pipeline:lua`。发布资源时必须以 `pipeline:all` 的结果为准。

`--dry-run` 不得写入正式目录。任一必需阶段失败时，管线必须返回非零状态，并保留上一套可用产物。

### PoB 与暗金补录目录的版本校验

NSH 的 Cargo 构建、`npm run build`、`verify:lua`、`verify:lua:upstream` 和 `pipeline:manifest` 都会核对 `pob-runtime.lock.json`、`public/pob-lua/manifest.json` 和 `public/data/poe2db-unique-catalog.json` 的 `pob.commit`、`pob.sourceTreeHash`、`pob.version`。缺失、格式错误或与锁文件不一致时停止构建。只检查这三份本地元数据可运行 `python scripts/verify_pob_runtime.py --provenance-only`。

升级 PoB 后按以下顺序刷新。`pipeline:lua` 本身不要求旧目录通过校验；日常构建不会联网刷新暗金目录。

```powershell
npm.cmd run pipeline:lua
python scripts/build_poe2db_unique_catalog.py --page-cache .cache/poe2db-sync
npm.cmd run verify:lua:upstream
```

离线缓存需包含 `us_Unique_item` 和 `cn_Unique_item`。若没有缓存或需要刷新网页，去掉 `--page-cache .cache/poe2db-sync`。审查生成的补录目录后随锁文件和 gitlink 一起提交，不要只改版本字段。

## 8. Manifest 标准

全局 manifest 应至少记录：

- manifest schema 版本和目标 PoE2 数据版本。
- PoB、PoeCharm2 的上游 URL、commit 和 dirty 状态。
- PoE2DB 同步时间及使用的目录页。
- 每类实体、图片、描述和翻译数量。
- 缺失、旧版本回退和占位资源清单。
- 每个生成文件的相对路径、大小和内容 hash。

构建不得把本机绝对路径写入运行时 manifest。

## 9. 完整性门禁

管线完成前必须验证：

- JSON 可解析且符合 schema。
- manifest 中每个本地文件真实存在且非空。
- 每个用户可见主动技能和辅助宝石都有稳定 ID、名称和可显示图片。
- 上游存在的用户可见描述已进入 catalog。
- 每件可装备底材、传奇、药剂、护符、珠宝和镶嵌物有图片或明确 fallback。
- 天赋节点、connector、orbit、背景和 sprite 引用可以解析。
- 翻译未命中时能稳定回退英文。
- Lua manifest 引用完整，并通过固定构筑的计算对齐测试。
- 至少使用一个真实 PoB Code 验证职业、升华、天赋、装备、技能和辅助宝石的引用覆盖。

覆盖率必须区分用户可见实体与内部实体。内部技能缺少描述不能掩盖用户可见宝石缺图，也不能让完整性检查产生无意义失败。

## 10. 版本与回退

- 天赋树运行资源只保留产品约定的最近两个版本。
- 数据关系和坐标不得跨版本回退。
- 图片仅在规范资源路径或稳定 ID 一致时允许跨版本回退。
- 每次回退必须保留来源版本，不得伪装成当前版本原生资源。
- 新版本正式发布前，必须完成实际 PoB Code 的导入和显示验证。

## 11. Git 与发布

- 提交管线代码、schema、测试、PoB2/PoeCharm2 gitlink、锁文件及应跟踪的运行时产物；不要提交两个生成的 Lua bundle。
- 不提交上游源码文件、独立 Xiletrade checkout、`.cache/`、临时下载文件和用户构筑。
- 资源更新提交应说明上游 commit、目标版本、覆盖率和 fallback 变化。
- CI/发行工作流检出固定子模块并生成 Lua bundle，其余运行资源使用仓库中已提交的产物；普通构建不联网抓取 PoE2DB 或追踪最新上游版本。

## 12. 运行时降级边界

运行时资源分为两类：

- 核心数据：`tree-web-{version}.json`。文件缺失、JSON 损坏或缺少 `version/constants/classes/nodes/groups` 时必须显示明确错误，不能静默显示空天赋树。
- 增强资源：物品和技能图片索引、装备底材、镶嵌物详情、翻译 CSV、sprite、connector、orbit、UI 装饰以及 Lua 计算 bundle。

增强资源缺失时必须限制影响范围：

- 图片路径不存在时隐藏破损图片，并显示首字、符号、基础框线或无贴图节点。
- 可选 JSON 缺失、损坏或 schema 较旧时归一化为空索引，装备、技能和天赋基础交互继续可用。
- 翻译 manifest 或单个 CSV 缺失时显示英文原文。
- 当前版本 connector、orbit 或 sprite 缺失时可回退兼容版本；两边均缺失时跳过该视觉层。
- Lua bundle 缺失时只禁用本次计算并返回明确错误，不影响构筑导入、浏览和编辑。

兼容降级只用于已发布应用抵御资源缺失，不能替代发布前完整性门禁。资源管线发现应有资源缺失时仍必须失败。

## 13. 当前实现审计

当前实现中，以下部分已经符合：

- PoB2 和 PoeCharm2 以子模块 gitlink 固定版本，Xiletrade 是被忽略的本地只读 checkout。
- Lua bundle 在开发和打包准备时生成，其余 `public/` 运行资源随仓库提交；发行包运行不要求资源管线依赖。
- PoE2DB 图片下载到本地，技能和物品显示不使用运行时热链。
- 天赋树、翻译、装备底材、技能图标和 Lua bundle 均已有独立生成步骤。
- `pipeline:all` 已编排翻译、镶嵌物、装备底材、UI、天赋树、物品、技能、Lua bundle 和最终校验阶段。
- 技能信息已归并到 `public/data/skill-catalog.json`，以 PoB 技能 ID 为主键，统一关联图片、描述、标签和来源。
- `public/data/resource-manifest.json` 已记录上游版本、覆盖率、警告以及运行时文件的大小和 SHA-256。
- 发布前完整性校验已集中到 manifest 生成阶段；缺失本地引用或必需资源时，管线会返回非零状态。

当前仍有一项产物写入方面的架构缺口。部分生成脚本会直接写正式目录，尚未统一为“临时目录完整生成并校验成功后，再原子替换正式产物”。在此项完成前，生成失败时应检查工作区差异，不得通过手改生成文件绕过校验。

### 13.1 天赋树生成与导入缺口

- **版本入口**。`pipeline:tree` 和 `pipeline:all` 默认读取 `pob-runtime.lock.json` 的 `pob.treeVersion`，也可显式传入版本。当前新建构筑按 `public/data/tree-versions.json` 提供 `1_0`、`0_5`，保留磁盘上的历史测试数据。NSH 另从 `native/nsh-preview/tree/legacy-versions.json` 收集旧构筑所需的版本（当前为 `0_4`），只扩展可读资源，不扩展新建选项。1.0 使用上游图集，不从 0.5 回填；全量流程在树和贴图生成后用 Rust `atlas_portraits` 生成职业与升华头像。
- **上游字段映射**。`gen_tree_data.py` 优先使用 PoB2 的 `tree.json`，缺失时尝试从 `tree.lua` 转换。生成器从选定字段推导坐标、节点类型、拓扑和绘制连线，可能对缺失的轨道、节点组或连线素材数据采用默认值。升级时需核查字段映射、默认值和输出是否符合第 9 节。
- **加载校验**。`parseTreeDataResource` 主要检查必需的顶层字段和对象形状，现有测试允许空区段。仍需校验资源版本与请求版本的一致性、坐标是否有限、职业起点与节点邻接等交叉引用，以及绘制连线结构。
- **Build Code 往返**。导入按 active `<Spec>` 和节点 ID 恢复分配，优先用内部标识解析职业。树 Store 会过滤当前资源中未知的节点 ID 和隐式职业起点，并把投影同步回 XML。现有针对性测试主要使用合成样本，真实 Build Code 的节点保留和跨版本往返仍待验证。详见[构筑对象设计](./pob-build-object-design.md)。
- **上游基线与 manifest**。1.0 天赋树与 Lua bundle 对齐至 PoB2 `v0.25.0`（`9a094f80853e72e5ca4a71530363dd5ea478dcb0`）。更新后用 `python scripts/verify_pob_runtime.py --verify-upstream` 校验锁文件、上游源码与随包运行时，重新生成资源清单。其余发布要求见 [1.0 发布门禁](./game-update-1.0-upstream-reference.md#15-发布门禁)。

### 13.2 2026-12-11 天赋树 0_5 验证记录

使用本地 PoB2 `0_5/tree.json` 显式生成临时产物。生成器报告 4,914 个节点、5,622 条绘制连线记录和 1,623 个源数据组槽位。一条弧线可能拆成多条绘制记录。`fc /b` 确认临时产物与仓库跟踪的 `public/data/tree-web-0_5.json` 逐字节一致。

```powershell
python scripts/gen_tree_data.py 0_5 upstreams/PathOfBuilding-PoE2/src/TreeData/0_5/tree.json "$env:TEMP/superpoe-tree-web-0_5.json"
```

| `data/tree-web-0_5.json` | 字节数 | SHA-256 |
| --- | ---: | --- |
| 仓库文件及临时重生成产物 | 6,551,284 | `85f2126c10c9c8d57ade5115a1634d238981f00df0782228215022d974605870` |
| 资源 manifest 记录 | 6,547,889 | `256e47a9741dd974eab38dd5b18e9d3850a0befa005ace711ffa3eba5de4d865` |

本次验证使用的 PoB2 目录缺少独立 Git checkout，输入对应的上游提交仍待确认。生成器根据输出位置查找连线 PNG 尺寸，找不到时使用内置尺寸。连线贴图及完整渲染仍待单独验证。

```powershell
npx.cmd vitest run src/engine/treeDataResource.test.ts src/engine/buildCode.test.ts src/store/treeStoreImport.test.ts
```

3 个测试文件共 20 项通过。真实 Build Code 的导入、编辑、保存、Lua 重算和导出仍待验证。
