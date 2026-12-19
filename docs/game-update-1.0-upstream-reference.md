# PoE2 1.0 上游依赖与外部资源维护基线

| 字段 | 值 |
| --- | --- |
| 状态 | 维护基线 |
| 审阅日期 | 2026-12-10（全量），2026-12-11（PoB2 专项），2026-12-16（Xiletrade 专项） |
| 应用基线 | SuperPoE2 `0.6.1`，提交 `5312998` |
| 目标游戏版本 | Path of Exile 2 `1.0` |
| 适用范围 | 本仓库当前引用的数据、代码、服务、图片、音频、内容、发布设施和工具链 |

本文档是 PoE2 1.0 适配时的来源清单和执行基线。它回答三个问题：

1. 程序从哪里取得游戏语义、地图内存结构、交易数据、行情、攻略内容和素材。
2. 每个来源当前锁定在哪个提交、接口或生成时间。
3. 游戏更新后按什么顺序重新获取、重建、实测和发布。

本文档是技术维护台账。许可证栏记录仓库中能够找到的证据，不替代法律意见。标注“未发现许可证”的项目在对外分发相关产物前需要单独复核。

## 1. 使用规则

### 1.1 来源身份

每个外部来源必须使用稳定 ID，例如 `SRC-POB2`。新增或替换来源时，同时更新本文档、生成脚本中的来源常量、manifest 字段和验证用例。

### 1.2 版本固定

- Git 来源必须记录仓库 URL、提交 SHA、分支或 tag，以及工作区是否 dirty。PoB2、PoeCharm2 使用子模块 gitlink 作为固定版本，PoB Lua 锁文件记录对应的派生校验信息。
- 网页和 API 来源没有 Git 提交时，必须记录完整 URL、访问时间、响应或生成文件 SHA-256。
- 运行时服务必须记录 endpoint、区服、协议、当前 schema 版本、缓存策略和失败回退。
- 随包素材必须记录来源 URL、获取时间、原始文件名、本地文件和授权状态。

### 1.3 生成物边界

`public/`、原生 LuaJIT 二进制和打包资源属于可发布产物。`public/pob-lua/` 和 `public/superpoe-lua/` 已停止 Git 跟踪，由固定上游与自有源码在开发和打包准备阶段生成；其余运行时资源仍按原规则提交。正常更新应显式更新上游 gitlink、生成脚本或版本锁文件，然后重新生成。直接手改生成物会造成 manifest、许可证和来源记录不一致。

### 1.4 更新冻结

开始 1.0 适配时，先冻结一个专门的适配分支，并保存以下证据：

- 应用提交与 `package.json` 的 `version`、`superpoe.gameVersion` 和 `superpoe.revision`。
- 国际服与国服的游戏版本、区服、客户端可执行文件 SHA-256。
- 三个构建期 Git 上游的 `git rev-parse HEAD` 与 `git status --porcelain`。
- `public/data/resource-manifest.json`、`public/pob-lua/manifest.json` 和 `public/data/xiletrade/manifest.json`。
- 每个运行时接口一次成功响应的时间、状态码和脱敏后的 schema 摘要。

## 2. 来源分类

| 分类 | 含义 | 1.0 更新要求 |
| --- | --- | --- |
| A. 构建期开源上游 | 提供游戏数据、计算语义、翻译、解析目录或地图规则的 Git 项目 | 更新 checkout，重建产物，更新 manifest |
| B. 官方游戏与交易服务 | GGG、腾讯、WeGame 的专有客户端或在线接口 | 依赖游戏更新实测，重新核对协议和字段 |
| C. 第三方运行时服务 | poe.ninja、poe2scout、poecurrency.top 等实时数据源 | 核对 endpoint、schema、赛季选择和缓存 |
| D. 随包内容和素材 | 图片、音频、攻略、翻译、地图规则和设计参考 | 逐项保留来源、hash 和授权证据 |
| E. 自有基础设施 | SuperPoE 账号、GitHub 更新、COS 迁移、统计、社区和邮件 | 确认版本切换期间可用，验证更新链 |
| F. 研究参考 | 曾用于方案研究或 UI 对照，当前未形成运行时依赖 | 保留出处，改动代码前重新评估授权 |
| G. 构建和运行时工具链 | Electron、Node、LuaJIT、npm 库和构建工具 | 记录版本，生成第三方 notices |

## 3. 当前版本快照

“远端 HEAD”记录各来源最近一次复检探测到的公开分支头部。PoB2 复检日期为 2026-12-11，Xiletrade 为 2026-12-16，其余来源为 2026-12-10。“当前锁定”是仓库文件或构建配置实际使用的版本。核对随包数据是否来自同一 PoB 基线时，以版本锁和两份 manifest 的具体提交为准。

| 来源 ID | 项目 | 远端 HEAD 或访问状态 | 当前锁定 | 备注 |
| --- | --- | --- | --- | --- |
| `SRC-POB2` | [PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) | `dev` · `be5bcfba7b14af90c173611fb17697f449adebf3` | 资源 manifest `08f8cf97...`，Lua manifest `99bc6e10...` | `dev` 已加入 `src/TreeData/1_0`。现有 manifest 基线仍有差异，详见[专项复检](#32-2026-12-11-pob2-10-专项复检) |
| `SRC-POECHARM` | [PoeCharm2](https://github.com/Chuanhsing/PoeCharm2) | `2e6bdc4879e89518ae92c40c95e7896cac141d55` | 资源 manifest `adc6e539...` | 当前工作区没有 `upstreams/PoeCharm2` checkout |
| `SRC-XILETRADE` | [Xiletrade](https://github.com/maxensas/xiletrade) | `567db52d78b9c193b39b35c3ad485b59de30e79f` | data manifest `567db52d...` | 当前无本地 checkout；四语言目录按该提交归档同步并记录逐文件 SHA-256 |
| `SRC-GAMEHELPER2` | [GameHelper2](https://github.com/gordin/gamehelper2) | `main` `63e0d7a3e5cce5c11e04c06f581a6a037f8d8637`，v3.0.9 `3619874fdaf1011dee0d3fa8e577a89a242d303b` | 结构读取参考 `0e20ddc...` 和本机 1.0 实测，规则表固定在 v3.0.9 `3619874...` | v3.0.9 的雷达差异为 `G2_8` 新增巧匠石立柱兴趣点 |
| `SRC-POE2RADAR` | [POE2Radar](https://github.com/Sikaka/POE2Radar) | `a23cdb6bf8dfb59dee53008a86439f05b24e3a57` | 旧版地形补充表与 MIT 声明 | 现版地标规则已统一使用 GameHelper2 |
| `SRC-STORYGUIDE` | [Poe2Storyguide](https://github.com/LiazR/Poe2Storyguide) | `e9e00821fc5c75f0c6faaf950c39aaa636995043` | 初次导入提交未知 | 内置剧情库来自本地 fork，导入 provenance 不完整 |
| `SRC-NEVERSINK` | [NeverSink-Filter-for-PoE2](https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2) | `1fc5b3ab99644388263fc991f832d9fac24a1f5d` | 运行时按 `main` 获取，没有固定提交 | 下载时另有 jsDelivr 和 GitHub 代理 |
| `SRC-LUAJIT` | [LuaJIT](https://github.com/LuaJIT/LuaJIT) | `b82d612fe6d4d9901e63cb9fb9d7ddd201b03180` | `a471ab78c7b670b4f92dae111fc3c96fb824c768` | 运行时由 [`pob-runtime.lock.json`](../pob-runtime.lock.json) 固定，升级前必须重跑原生 sidecar 和 PoB 计算回归 |
| `SRC-POE2DB` | [PoE2DB](https://poe2db.tw/) | 无 Git 提交 | 以生成时间和文件 hash 审计 | 数据会随网页变化，不把网页当作稳定 API |

专项复检时，SuperPoE2 `0.6.3` 的 `package.json` 仍将 `superpoe.gameVersion` 标为 `0.5.5`，`previewTarget` 为 `1.0`。桌面端默认树仍为 `0_5`。

### 3.1 2026-12-10 上游复检结果

本轮按业务维护优先级检查公开分支 HEAD、PoB2 差异和 PoE2DB 当前规划器数据。Git 来源使用 `git ls-remote`，网页来源使用实际 HTTP 响应和产物 SHA-256。

| 优先级 | 来源 | 上次基线 | 本次远端 | 复检结论 | 当前动作 |
| --- | --- | --- | --- | --- | --- |
| 1 | GameHelper2、POE2Radar | `3f1b541c...`、`a23cdb6b...` | GameHelper2 `0e20ddc...`，POE2Radar `a23cdb6b...` | GameHelper2 将 `Animated` 模型文件指针移到 `+0x438`。本机 1.0 客户端实测还发现地图界面与 `AreaInstance` 的读取偏移变化 | 已在配偶的墓室（`G1_7`）验证 Tab 地图轮廓、兴趣点和绕障路线 |
| 2 | PathOfBuilding-PoE2 | `0ed218c5...` | `f78fcaa3...` | 新增两笔提交，包含吸血计算、词缀解析、计算明细和宝石颜色回退 | 更新审计 checkout。远端仍无 `src/TreeData/1_0`，只能先做计算回归，不能生成 1.0 天赋树 |
| 3 | PoeCharm2 | `2e6bdc48...` | 与基线相同 | 翻译来源没有新提交 | 等待 PoB2 1.0 英文名称稳定后再同步 |
| 4 | PoE2DB | 本地规划器映射 `4.5` | 规划器数据 `4.5` 返回 HTTP 200，SHA-256 `4e311fbb...` | 网页没有 Git commit，当前只确认 `4.5` 接口可用，尚未发现 `1.0` 规划器数据 | 保留接口和 hash 证据，1.0 规划器地址出现后重跑映射与资源抓取 |
| 5 | Xiletrade | 当前锁定 `7daa877c...` | `59fe40c3...` | 远端领先。英文 `ParsingRules` 和多种语言的装备、词缀、通货及联赛目录发生变化 | 排在前四项之后更新 checkout，重建四语言目录并跑装备文本 fixture |
| 6 | Poe2Storyguide | `e9e00821...` | 与基线相同 | 剧情来源没有新提交 | 不改剧情库，保留初始导入 provenance 缺口 |
| 其它 | NeverSink-Filter-for-PoE2 | `1fc5b3ab...` | 与基线相同 | 过滤器模板来源没有新提交 | 不更新 |
| 其它 | LuaJIT | 运行时锁定 `a471ab78...` | `b82d612f...` | 远端已前进，但当前二进制是固定版本 | 不自动跟随，升级时单独跑 native sidecar 和 PoB 计算回归 |

### 3.2 2026-12-11 PoB2 1.0 专项复检

此次更新固定在 PoB2 `0.26.0` 的 `3d6df1a6600976d50131baa5698e606f31e51db5`。SuperPoE2 的运行时锁、Lua bundle 和 1.0 天赋树以同一提交为基线。资源 manifest 会在全量生成完成后重新记录。[上游提交](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/3d6df1a6600976d50131baa5698e606f31e51db5) · [运行时锁](../pob-runtime.lock.json)

| 范围 | 复检发现 |
| --- | --- |
| 天赋树与美术 | `1_0` 有 5,422 个节点、2,046 个有效组、10 个职业和 27 个升华，`0_5` 对应为 4,914、1,609、8、23。新增 Duelist（Master at Arms、Knight）和 Shadow（Assassin、Infiltrator）。随树加入职业和升华背景、节点图框、orbit 和 connector 图。 |
| 连线与分配 | 上游导出器改为从节点自身读取弧线，Lua 出口仍生成 `{id, orbit}`。`1_0` 有 213 个 `unlockConstraint`，其中 16 个位于 Oracle 规则之外。上游在点击分配、寻路和移除节点时使用这些约束。`isFreeAllocate` 和 `isSwitchable` 节点也分别从 3 增至 10、从 78 增至 169。 |
| 计算与运行时 | #2699 随树补了两个新职业的徒手基础值。从随包基线到 `dev` 的累计差异还涉及进攻、防御、触发和武器组计算，包含盾牌格挡、暴击精度、魔力消耗效率取整、Runic Ward 等改动。`HeadlessWrapper.lua`、`Launch.lua` 和运行时 XML 模块也有变化。 |
| 装备与宝珠 | 底材 Lua 表以 `Metadata/Items/...` 为键，行内 `name` 为显示名，同名可对应多条记录。`Bases`、`Uniques`、装备与宝珠词缀、物品解析和永恒珠宝数据均有改动。 |
| 技能、区域与导出 | `Gems.lua`、技能属性映射、主动与辅助技能、召唤物数据、技能素材及 `WorldAreas.lua` 有变化。上游新增游戏内规划器 `.build` 导出，节点导出使用 `stringId`，而 1.0 树的 `stringId` 取自可重名的节点显示名。 |

本地已同步 PoB2 `0.26.0` 的 Lua bundle，并生成 `1_0` Web 天赋树和 PoE2DB 规划器映射，各包含 5,422 个节点。发布前使用真实构筑回归装备解析、技能显示和计算。

### 3.3 2026-12-12 GameHelper2 地图雷达复检

GameHelper2 主分支最新提交为 `0e20ddc148d92e8b270fa1d0d3054f79ce22f5e6`，其父提交 `b28fdb7d65fae93813a64a2a0962c0919aa6e13b` 提供了 1.0 偏移更新基线。对照 `GameOffsets` 与 `Plugins/Radar` 后，地图雷达相关变化集中在 `Animated` 组件。旧版通过 `Animated + 0x358` 取得 `ModelInfo`，再从 `ModelInfo + 0x18` 取得模型文件记录。新版 `Animated + 0x438` 直接指向 `ModelFileRecord`。SuperPoE2 已更新房间模型扫描逻辑以使用新版指针。

本机 1.0 客户端仍能用 `Game States` 特征码定位游戏状态。雷达已按实测调整地图界面根节点、区域 ID、玩家、实体表和地形偏移，并按父节点和子节点判断地图可见性。配偶的墓室（`G1_7`）已确认 Tab 地图能显示轮廓、兴趣点和绕障路线。`important_tgt_files.txt` 本机导入文件与上游规则表的 SHA-256 一致。 [1.0 实机复测](game-radar-client-analysis.md#2026-12-12-poe2-10-实机复测) · [GameHelper2 提交](https://github.com/gordin/gamehelper2/commit/0e20ddc148d92e8b270fa1d0d3054f79ce22f5e6) · [1.0 偏移基线](https://github.com/gordin/gamehelper2/commit/b28fdb7d65fae93813a64a2a0962c0919aa6e13b)

#### 2026-12-19 复检

上游 `main` 仍为 `63e0d7a3e5cce5c11e04c06f581a6a037f8d8637`，v3.0.9 位于 `release/gamehelper-3.0.9` 分支和标签 `3619874fdaf1011dee0d3fa8e577a89a242d303b`。v3.0.6 到 v3.0.9 的 `Plugins/Radar` 只新增 `important_tgt_files.txt` 的 `G2_8` 巧匠石立柱条目，其余雷达实现和另外两份规则表一致。SuperPoE2 已同步该版本；本机 `2026-12-18` 客户端特征码静态命中，并在运行中的 `HideoutDivine` 区域完成只读地图控件与地形回放复检。 [客户端复检](game-radar-client-analysis.md#2026-12-19-poe2-100c-客户端复检)

### 3.4 2026-12-16 Xiletrade 数据复检

Xiletrade `master` 最新提交为 `567db52d78b9c193b39b35c3ad485b59de30e79f`（2026-12-11，合并 PoE2 1.0 过滤器更新），已同步 `FiltersTwo`、`ItemsTwo`、`CurrencyTwo`、`BasesTwo`、`ModsTwo`、`WordsTwo`、`ParsingRules` 和 `ItemClassTwo` 四语言数据。`public/data/xiletrade/manifest.json` 记录该提交与逐文件 SHA-256，通货本地化表已按新的 `CurrencyTwo` 重建。

本轮数据变化包括英文 `ParsingRules`、装备/词缀/通货目录更新，以及 128 条底材显示名调整（例如 `Armoured Cap` 改为 `Plumed Cap`）。繁中 `BasesTwo` 已包含此前查价报错的 `聖域之劍` 与 `殘毀手套`，对应英文底材分别为 `Sanctuary Sword` 和 `Destroyer Mitts`。上游 `ItemsTwo` 的部分符炼传奇条目仍保留旧底材名；随包目录保留上游原文，分类和底材解析以 `BasesTwo` 与 PoB 基线为准。

## 4. A 类：构建期开源上游

### 4.1 主来源登记

| 来源 ID | 用途 | 许可证状态 | 本地入口 | 生成或运行时产物 | 网络 |
| --- | --- | --- | --- | --- | --- |
| `SRC-POB2` | 天赋树、职业、升华、装备、宝石、技能、词缀、区域数据、Lua 计算和天赋盘美术 | [LICENSE.md](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/0ed218c5477844352ee8b1465ae895a64245a6e1/LICENSE.md)，MIT 风格 | `upstreams/PathOfBuilding-PoE2/`、`scripts/build_pob_lua_bundle.py`、`scripts/gen_tree_data.py` | `public/pob-lua/`、`public/data/tree-web-*.json`、装备和技能 catalog、DDS、orbit、connector | 构建时只读 Git checkout，应用运行不联网 |
| `SRC-POECHARM` | 简中、繁中、韩文通用翻译 | 未在根目录发现 LICENSE，发布前复核 | `upstreams/PoeCharm2/Data/Translate/`、`scripts/sync_poecharm_translations.py` | `public/data/Translate/`、`public/data/translation-files.json` | 构建时只读 Git checkout |
| `SRC-XILETRADE` | 装备剪贴板解析、词缀消歧、交易 statId 和四语言查询目录 | [许可证目录](https://github.com/maxensas/xiletrade/tree/567db52d78b9c193b39b35c3ad485b59de30e79f/licenses)。仓库内含 GPLv3、LGPLv3 和 JSON MIT 文件，具体复制边界发布前复核 | `upstreams/Xiletrade/src/Xiletrade.Library/Data/Lang/`、`scripts/build_xiletrade_parser_catalog.mjs` | `public/data/xiletrade/`、`src/engine/poe2CurrencyLocalization.ts` | 构建时只读 Git checkout |
| `SRC-POE2DB` | 缺失图片、用户可见描述、区域名称、规划器节点映射、WeGame 构筑转换、Agent 机制知识 | 未发现可对应源码仓库的开源许可证声明，网页内容和图片分发前复核 | 多个 `scripts/*poe2db*`、`scripts/story-guide-snapshot.mjs`、`electron/poe2dbClient.ts`、`electron/agent/poe2dbKnowledge.ts` | 本地图片、技能和镶嵌物详情、区域快照、规划器映射 | 资源管线运行时抓取，资源展示读取本地。构筑转换和 Agent 知识会实时请求 |
| `SRC-GAMEHELPER2` | GameStates 特征码、对象结构、实体表、可行走网格和地形兴趣点 | 未在根目录发现 LICENSE，应用从上游下载固定版本规则 | `docs/story-guide-map-radar-maintenance.md`、`electron/gameRadarMemory.ts`、`electron/gameRadarRuleSource.ts` | 运行时读取结构和原始地标规则 | 有有效缓存时可离线开启雷达 |
| `SRC-STORYGUIDE` | 章节、地图、节点、奖励、攻略图片和媒体 | 未在根目录发现 LICENSE，发布前复核 | `src/data/storyGuide/library.json`、参考 fork `yoyofx/Poe2Storyguide` | 剧情竞速内置资源库 | 应用运行读取本地 |
| `SRC-NEVERSINK` | 实时过滤器模板下载 | [MIT](https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2/blob/1fc5b3ab99644388263fc991f832d9fac24a1f5d/LICENSE) | `src/engine/neverSinkCatalog.ts`、`electron/currencyMarket/liveFilterService.ts` | 用户下载的 `.filter` 文件 | 运行时联网 |

### 4.2 PathOfBuilding-PoE2

PoB2 是装备、技能、天赋和计算语义的第一事实来源。PoeCharm2 只覆盖显示翻译，PoE2DB 只补缺失图片和用户可见说明，三者不能覆盖 PoB 的稳定 ID、关系和计算字段。

主要输入和产物：

| 输入 | 管线 | 产物 |
| --- | --- | --- |
| `src/TreeData/{version}/tree.lua` 或 `tree.json` | `scripts/gen_tree_data.py` | `public/data/tree-web-{version}.json` |
| `src/Data/Bases/`、`Data/Uniques/`、`Data/ModRunes.lua`、`Data/Gems.lua` | `scripts/build_item_base_data.py`、`scripts/build_skill_catalog.py` | 底材、技能、镶嵌物和图标索引 |
| `src/Data/Skills/*.lua` | `scripts/build_skill_catalog.py`、`scripts/build_rune_details.py` | 技能描述、标签和授予技能详情 |
| `src/`、`runtime/lua/` | `scripts/build_pob_lua_bundle.py` | `public/pob-lua/` |
| 内置 DDS、orbit、connector 和 UI 资源 | `scripts/copy_ui_assets.py`、`scripts/copy_orbit_png.py`、`scripts/dds_to_webp.py` | `public/assets/` |

#### 4.2.1 SuperPoE2 适配清单

| 范围 | 当前差异 | 适配工作 |
| --- | --- | --- |
| Web 天赋树 | 生成器导出 `{id, orbit}` 连线，以及 `unlockConstraint`、`isFreeAllocate`、`isSwitchable`、`isMultipleChoiceVariant` 和 `isGrantedPassive` 等字段。 | 核对分配、寻路和取消分配是否符合 1.0 的节点约束。 [生成脚本](../scripts/gen_tree_data.py) · [分配逻辑](../src/engine/passiveAllocation.ts) |
| 版本切换与导入 | 默认使用 `1_0`，同时保留 `0_5`。 | 按构筑记录的树版本加载，验证职业、升华、节点映射和武器组。 [树状态](../src/store/treeStore.ts) · [职业解析](../src/engine/treeClassResolution.ts) |
| Lua 运行时 | 运行时锁固定到 PoB2 `0.26.0` 的 `3d6df1a6600976d50131baa5698e606f31e51db5`。 | 用 LuaJIT fixture 校验计算结果，并验证装备解析和 Web Worker 回退。 [打包脚本](../scripts/build_pob_lua_bundle.py) · [Lua bridge](../src/engine/pobLuaRuntime.ts) |
| 装备、珠宝和词缀 | 底材生成器取 Lua 表的键，客户端目录按显示名查找。装备检查和比较、珠宝绑定与范围预览均使用 PoB 数据。 | 从行内 `name` 建立显示名索引，保留底材 Metadata 身份并处理同名记录。随 Lua bundle 同步底材、传奇、词缀及永恒珠宝数据，回归 Item Raw/XML、装备比较、珠宝绑定和范围计算。[底材脚本](../scripts/build_item_base_data.py) · [底材查找](../src/engine/itemBaseData.ts) · [珠宝面板](../src/components/JewelSocketPanel.tsx) |
| 技能目录、图标与区域 | 技能目录和图标索引单独从 PoB2 数据生成。剧情区域快照读取随包 `WorldAreas.lua`。 | 重新生成技能目录和图标索引，核对技能与辅助宝石 ID、插槽和计算。区域数据变更后按剧情管线刷新快照，核对区域 ID、章节和名称。[技能目录](../scripts/build_skill_catalog.py) · [图标同步](../scripts/sync_poe2db_item_icons.py) · [区域快照](../scripts/story-guide-snapshot.mjs) |
| 游戏规划器映射 | PoE2DB 当前 1.0 数据地址为 `data/passive-skill-tree/1.0/data_us.json`。映射脚本已为 `1_0` 固定到该来源，并保留 `--poe2db-version` 覆盖能力。 | 继续核对可分配节点覆盖与真实规划器导出，逐项验证节点 ID 对应关系。[映射脚本](../scripts/sync_build_planner_passives.py) |
| 资源来源 | Lua manifest 与资源 manifest 均记录 PoB2 `0.26.0` 的同一提交。 | 重新生成资源后，核对上游 checkout、运行时锁和两份 manifest 记录的提交。 |

#### 4.2.2 构筑回归

- 用真实 1.0 Build Code 验证导入、编辑、保存、重算、导出和重新导入。核对 active `<Spec>` 的职业、升华、节点和武器组分配，并覆盖有解锁约束的节点、装备和范围珠宝。
- 用已有 `0_5` 构筑验证按原树版本加载，检查节点分配、装备、技能和重算结果。对存在上游修正的结果，记录同一构筑在 PoB2 中的预期变化。
- 在桌面端核对新职业及升华的背景、普通与升华连线、节点图框和珠宝范围。完成第 15 节的资源与发布校验。

1. 用 `npm run upstream:upgrade -- pob v0.26.0` 或明确选定的其他 ref 升级 PoB2 子模块，确认 `src/TreeData/1_0` 已出现，并审查 gitlink 与锁文件。
2. 检查职业、升华、装备、技能和词缀 schema 是否新增字段。
3. 重新生成 JSON、Lua bundle、美术资源和 manifest。
4. 用一个真实 1.0 Build Code 验证导入、天赋、装备、技能和计算。
5. 更新 `public/data/resource-manifest.json` 并重新生成 `public/pob-lua/manifest.json`，两者必须指向同一 PoB 基线；只提交前者和源码、锁文件及 gitlink。

### 4.3 PoeCharm2

当前生成物来源于 `Data/Translate/{zh-rCN,zh-rTW,ko-KR}`。翻译只影响显示和搜索，不能成为持久化主键。

1.0 新增的 29 条可见词缀已在项目译表补齐简中、繁中、韩文。PoB 的内部 `DNT Obliterated #233763` 条目保留原文。165 份上游 CSV 的 Git blob 均与 PoeCharm2 翻译提交 `adc6e5391dea73fb3b7780bfe9570348525f6b67` 一致。使用该提交的源压缩包时，可运行 `npm.cmd run pipeline:translations -- --source-commit adc6e5391dea73fb3b7780bfe9570348525f6b67` 记录来源。 [词缀补充译表](../src/data/translations/pob-stat-supplements.csv) · [上游翻译提交](https://github.com/Chuanhsing/PoeCharm2/commit/adc6e5391dea73fb3b7780bfe9570348525f6b67)

1.0 动作：

1. 如需升级，运行 `npm.cmd run upstream:upgrade -- poecharm main` 或明确指定的其他 ref，再通过 `npm.cmd run pipeline:translations` 同步。
2. 运行 `npm.cmd run verify:translations -- --limit 10`。
3. 对照新增职业、升华、技能、装备和区域检查翻译覆盖率。
4. 保留上游 commit 和 `translation-files.json` 中的逐文件 hash。
5. 补齐许可证证据后再发布新增翻译产物。

### 4.4 Xiletrade

当前只读取 `src/Xiletrade.Library/Data/Lang/` 下的 `FiltersTwo`、`ItemsTwo`、`CurrencyTwo`、`BasesTwo`、`ModsTwo`、`WordsTwo`、`ParsingRules` 和 `ItemClassTwo`。

当前随包目录基线为 Xiletrade `567db52d78b9c193b39b35c3ad485b59de30e79f`；上游更新后按以下顺序重建。

1.0 动作：

1. 检出目标提交并通过 `npm.cmd run pipeline:xiletrade` 重建四语言目录。
2. 运行装备解析 fixture，覆盖简中、繁中、英文和韩文剪贴板。
3. 重新运行 `npm.cmd run pipeline:poe2-currency-localization`。
4. 对比官方 Trade2 Stats 和 Xiletrade `statId`，保留无法解析的词缀并显示诊断。
5. 更新 `public/data/xiletrade/manifest.json` 的 commit 和全部输入文件 hash。
6. 复核发布 JSON 所适用的许可证边界。

### 4.5 PoE2DB 流亡编年史

离线资源刷新读取 `https://poe2db.tw` 的目录和详情页，图片从 `https://cdn.poe2db.tw/image/` 下载。PoB2 提供稳定 ID 和计算语义，编年史补充展示字段和规划器映射。网页来源按 URL、语言、抓取时间和产物 hash 追踪。

#### 4.5.1 离线抓取页面与用途

| 内容 | 抓取页面 | 提取字段与项目用途 | 抓取入口和本地产物 |
| --- | --- | --- | --- |
| 装备、珠宝、药剂和护符图标 | `/us/Unique_item`、`/us/Jewels`、`/us/Flasks`、`/us/Charms` 等 33 个英文分类页。缺图条目补查 `/us/{物品slug}` | 从分类页取名称、页面 slug 和图片地址，详情页补 `og:image`。图标用于工作台装备、珠宝槽、药剂和护符展示 | [图标抓取脚本](../scripts/sync_poe2db_item_icons.py) · [物品图标索引与完整分类清单](../public/data/item-icons.json)。图片写入 `public/assets/items/poe2db/` |
| 技能、辅助宝石和装备授予技能 | `/us/Skill_Gems`、`/us/Support_Gems`，以及 `/cn/{技能slug}`、`/tw/{技能slug}`、`/kr/{技能slug}`。编年史补充条目也查 `/us/{技能slug}` | 从目录和条目取得图标，从详情页取 `og:title` 和 `og:description`。与 PoB 技能数据合并，用于技能面板和提示框 | [图标与本地化抓取](../scripts/sync_poe2db_item_icons.py) · [技能目录生成](../scripts/build_skill_catalog.py) · [技能图标与来源索引](../public/data/skill-icons.json) · [技能目录](../public/data/skill-catalog.json)。图片写入 `public/assets/skills/poe2db/` |
| 符文、灵魂核心、神像和凝结迷雾 | `/cn/`、`/tw/` 下的 `Rune`、`Soul_Core`、`Idol`、`Congealed_Mist`，共 8 个固定页面 | 取简繁中文名称和条目 slug，用于镶嵌槽与装备详情。效果和数值取自 PoB 数据 | [镶嵌物详情脚本](../scripts/build_rune_details.py) · [镶嵌物详情索引](../public/data/rune-details.json) |
| 天赋规划器节点映射 | `/data/passive-skill-tree/{version}/data_us.json`。现有 `0_4` 取 `4.4`，`0_5` 取 `4.5` | 读取 `nodes` 中的 `skill` 和 `id`，建立 PoB 数字节点 ID 到规划器字符串 ID 的映射，供游戏规划器构筑转换 | [映射脚本](../scripts/sync_build_planner_passives.py) · [0.4 映射](../public/data/build-planner-passives-0_4.json) · [0.5 映射](../public/data/build-planner-passives-0_5.json) |
| 剧情区域名称 | `/cn/{区域slug}`、`/tw/{区域slug}`，例如 `The_Riverbank`、`The_Grelwood`、`Ogham_Manor`。快照来源也记录了简繁中文的 `Act_1` 至 `Act_4` 章节索引页 | 以 PoB `WorldAreas.lua` 的区域 ID 为底表，按 ID 匹配区域页标题，保存简繁名称和来源 URL，供剧情向导显示 | [区域快照脚本](../scripts/story-guide-snapshot.mjs) · [当前快照与完整来源清单](../src/data/storyGuide/area-snapshot.json) |

#### 4.5.2 应用运行时请求

| 用途 | 请求页面与读取内容 | 本地入口 |
| --- | --- | --- |
| WeGame 构筑导入 | 请求 `/api/requestShareCode` 获取 `/cn/qq_build?name=...` 页面链接，从页面的 `#pobCode` 读取 PoB Code | [构筑转换](../electron/poe2dbClient.ts) |
| Agent 知识检索 | 查询 `/{locale}/{topic}` 机制页，例如 `Armour`、`Evasion`、`Block`、`Energy_Shield`。实体搜索从 `/{locale}/` 找到 CDN 的 `poedb_header.<hash>.js` 和 `autocomplete_<locale>.<hash>.json`，再按需读取匹配条目摘要 | [编年史知识检索](../electron/agent/poe2dbKnowledge.ts) |

#### 4.5.3 1.0 刷新与验证

**2026-12-12 资源复检。** 以 PoB2 `0.25.0` 为底表，刷新编年史的 33 个物品分类页与技能、辅助宝石目录。物品图标 1,608 个，覆盖 1,773 种 PoB 底材。技能图标索引 993 个，历史构筑可通过旧别名访问已下载图片。可见技能 1,151 条均有图标，1,146 条有英文说明，简中、繁中、韩文各有 1,148 条本地化说明。技能本轮补充新条目与缺失译文，来源地址相同的已有译文继续使用。49 次技能详情请求缺少可用元数据；其中可见技能仍有 5 条缺少英文说明。 [物品图标](../public/data/item-icons.json) · [技能图标](../public/data/skill-icons.json) · [资源 manifest](../public/data/resource-manifest.json)

刷新符文、灵魂核心、神像与凝结迷雾的八个简繁目录。详情索引共 486 条，均有简繁名称。PoB 的 305 种镶嵌物均有本地图标。`Legacy of Mjolner` 对应编年史的 [Legacy of Mjölner](https://poe2db.tw/us/Legacy_of_Mj%C3%B6lner)，简繁名称与图标取自该条目。第五、六章目录与详情页分别核实了 18 和 8 条简繁区域记录，加入剧情区域快照。前四章继续按原有绑定核验，取不到匹配标题的条目保留上次记录。 [镶嵌物详情](../public/data/rune-details.json) · [区域快照](../src/data/storyGuide/area-snapshot.json) · [第五章](https://poe2db.tw/cn/Act_5) · [第六章](https://poe2db.tw/cn/Act_6)

1. `npm.cmd run pipeline:planner` 使用 `data/passive-skill-tree/1.0/data_us.json` 生成 5,422 条映射，覆盖 4,955 / 4,955 个可分配节点。本次来源 JSON 的 SHA-256 为 `8334ac622cbcf7e7fdb3e3f029fadc71a9e555d47e6971bdda9fe796ca5d35fb`。 [1.0 映射](../public/data/build-planner-passives-1_0.json)
2. 对新增实体确认 PoE2DB 只补充预期的展示和映射字段，稳定 ID 和计算字段仍取自 PoB。
3. 按页面清单抽查新增区域、技能、装备和镶嵌物，覆盖对应来源使用的简中、繁中、韩文和英文。按第 8 节更新剧情区域快照。
4. 记录抓取时间、来源 URL、语言、失败页面和产物 hash。对回退到旧记录的条目标注刷新失败。运行时接口回归记录请求时间、状态和脱敏样本。
5. 对图片和说明的分发授权单独复核。

## 5. B 类：官方游戏与交易服务

### 5.1 PoE2 游戏客户端

本机 `Content.ggpk` 是专有游戏资源，不属于开源上游。当前雷达文档使用以下内部数据核对区域和实体：

| 数据 | 用途 | 更新后的风险 |
| --- | --- | --- |
| `WorldAreas.datc64` | 区域 ID、名称、首领和区域关系 | 区域 ID、章节、地形关联可能变化 |
| `MonsterVarieties.datc64` | 首领和怪物实体元数据 | `entityPath` 可能重命名或合并 |
| `.tdt`、`.tdtx` | 地形块、旋转和地图投影 | 地形键、网格尺寸和地图布局可能变化 |
| 可执行文件 `.text` | `GameStates` 特征码匹配 | 特征码可能不唯一或指针槽位移变化 |

来源证据使用本机游戏客户端、[GameHelper2 GameOffsets](https://github.com/gordin/gamehelper2/tree/0e20ddc148d92e8b270fa1d0d3054f79ce22f5e6/GameOffsets) 和 [地图雷达维护文档](story-guide-map-radar-maintenance.md)。不要把游戏客户端内部文件重新分发。

### 5.2 官方 Trade2

| 区服 | 主站 | 代码入口 | 能力 |
| --- | --- | --- | --- |
| 国际服 | [pathofexile.com/trade2](https://www.pathofexile.com/trade2) | `electron/marketView.ts`、`electron/tradeService.ts`、`electron/marketMonitoring.ts` | Search、Fetch、Stats、Leagues、Live、Whisper |
| 腾讯国服 | [poe.game.qq.com/trade2](https://poe.game.qq.com/trade2) | 同一组 Trade2 服务 | 与区服对应的 Search、Fetch、Stats、Leagues、Live、Whisper |

使用的路径包括 `/api/trade2/search/poe2/{league}`、`/api/trade2/fetch/{id}`、`/api/trade2/data/stats`、`/api/trade2/data/leagues`、`/api/trade2/whisper` 和 WSS `/api/trade2/live/poe2/{league}/{searchCode}`。

1.0 动作：

1. 分别在国际服和国服完成登录、Search、Fetch、Stats、Leagues 和 Live 实测。
2. 保存脱敏响应 fixture，确认 `realm=poe2`、league、listing、stat 和 whisper 字段。
3. 检查会话分区、限流、Cookie 和授权错误。
4. 更新查询字段映射后重新运行价格检查和实时监控测试。
5. 不把官方交易数据缓存当作长期游戏数据源。

### 5.3 WeGame 构筑分享

构筑链接来源是 [WeGame PoE2 Helper](https://www.wegame.com.cn/helper/poe2/)。客户端只接受该站 `/helper/poe2/#/share/<64位ID>` 格式，再通过 PoE2DB 转换接口取得 PoB Code。

1.0 动作：

1. 验证分享 hash 长度、路由和请求参数。
2. 使用真实新分享链接验证 `requestShareCode` 返回值。
3. 检查 PoE2DB 返回页面仍包含 `#pobCode`。
4. 保留用户构筑来源 URL，更新时不覆盖本地未确认修改。

## 6. C 类：第三方运行时服务

| 来源 ID | 服务 | Endpoint | 当前用途 | 缓存和失败行为 | 1.0 动作 |
| --- | --- | --- | --- | --- | --- |
| `SRC-POENINJA` | [poe.ninja](https://poe.ninja) | `https://poe.ninja/poe2/api/profile/characters/{account}/{league}/{character}/model/0` | 构筑导入 | 失败时回退读取角色页，页面可取到 PoB Code 时继续 | 验证 `poe.ninja` 和 `www.poe.ninja` 的 profile、builds、角色页和 model API |
| `SRC-POENINJA-MIRROR` | [Ninja build mirror](https://ninja.710421059.xyz/poe2/builds) | 同构页面入口 | 内置参考站和镜像角色链接解析 | 页面失败不影响市场页 | 核对镜像仍与主站 URL 解析规则兼容 |
| `SRC-POENINJA-GEMS` | [poe.ninja economy](https://poe.ninja/poe2/economy) | `https://poe.ninja/poe2/api/economy/exchange/current/overview?league={league}&type=UncutGems` | 国际服逐级未切割宝石报价 | 失败时保留其余行情并禁用对应宝石报价 | 核对物品 ID、等级、质量和单位字段 |
| `SRC-POECURRENCY` | [poecurrency.top](https://poecurrency.top/) | `https://poecurrency.top/api/season_list?version=poe2`、`/api/summary?version=2` | 国服批量行情 | 主进程校验，过期缓存降级 | 核对赛季列表、分类、价格、涨跌和异常字段 |
| `SRC-POE2SCOUT` | [poe2scout](https://poe2scout.com/) | `https://api.poe2scout.com/poe2/Leagues`、`/Leagues/{shortName}/ReferenceCurrencies`、`/SnapshotPairs` | 国际服批量行情 | 三次请求任一失败不写半份缓存 | 选择当前普通赛季，核对 pair、成交和库存字段 |
| `SRC-POE2DB-CONVERT` | [PoE2DB requestShareCode](https://poe2db.tw/api/requestShareCode) | 查询参数 `share_code` | WeGame 链接转 PoB Code | 失败时保留用户输入并显示错误 | 使用 1.0 新构筑验证 |
| `SRC-JSDELIVR` | [jsDelivr](https://www.jsdelivr.com/) | `https://data.jsdelivr.com/v1/package/gh/NeverSinkDev/NeverSink-Filter-for-PoE2@main/flat`、`https://cdn.jsdelivr.net/gh/NeverSinkDev/NeverSink-Filter-for-PoE2@main/` | NeverSink 列表和文件备用下载 | 直连 GitHub 失败时使用，内容仍需通过 `.filter` 格式校验 | 核对清单和文件都来自同一个 revision |

这些服务都不是 PoE2 官方价格事实来源。界面必须保留来源、赛季、更新时间和缓存状态。

## 7. 地图雷达和内存结构

### 7.1 上游职责

| 来源 | 当前用途 | 固定链接 | 更新风险 |
| --- | --- | --- | --- |
| GameHelper2 `GameStates` | 定位进程内全局入口 | [StaticOffsetsPatterns.cs](https://github.com/gordin/gamehelper2/blob/0e20ddc148d92e8b270fa1d0d3054f79ce22f5e6/GameOffsets/StaticOffsetsPatterns.cs) | 特征码、相对指令位移、模块布局变化 |
| GameHelper2 `AreaInstanceOffsets` | 当前区域、玩家、活跃和休眠实体表 | [AreaInstanceOffsets.cs](https://github.com/gordin/gamehelper2/blob/0e20ddc148d92e8b270fa1d0d3054f79ce22f5e6/GameOffsets/Objects/States/InGameState/AreaInstanceOffsets.cs) | 指针链、数组头和对象成员偏移变化 |
| GameHelper2 `LineWalker` | 可行走网格读法参考 | [LineWalker.cs](https://github.com/gordin/gamehelper2/blob/0e20ddc148d92e8b270fa1d0d3054f79ce22f5e6/Plugins/Radar/LineWalker.cs) | `Terrain + 0xD0`、`Terrain + 0x130`、每行编码和尺寸变化 |
| GameHelper2 地形兴趣点 | 地图出口和兴趣点 | [important_tgt_files.txt](https://github.com/gordin/gamehelper2/blob/3619874fdaf1011dee0d3fa8e577a89a242d303b/Plugins/Radar/important_tgt_files.txt) | 区域 ID、地形子块、实体路径和小地图图标 |
| 本地游戏数据 | 区域首领、实体路径、`.tdt/.tdtx` | `Content.ggpk`、`WorldAreas.datc64`、`MonsterVarieties.datc64` | 1.0 新区域、新首领和新地形 |

### 7.2 当前读取链

| 层级 | 当前读取内容 | 本地入口 | 典型失败 |
| --- | --- | --- | --- |
| 进程 | PoE2 窗口、PID、模块基址、`.text` | `electron/gameRadarMemory.ts` | 窗口识别错误、模块不可读 |
| 入口 | `GameStates` 特征码匹配和 RVA | `gameStatesRva` | 特征码不唯一、版本不识别 |
| 游戏状态 | 当前状态、副本、玩家、地图界面 | 指针链和成员偏移 | 入口可读但区域为空 |
| 副本 | 区域 ID、地形表、活跃和休眠实体 | `Terrain` 表、实体数组 | 切图卡住、记录点缺失 |
| 地图投影 | 玩家坐标、地图平移、缩放、旋转 | `Render` 和地图状态 | 标记整体偏移或缩放错误 |
| 可行走网格 | `Terrain + 0xD0`、`Terrain + 0x130` | 绕障路线和轮廓 | 网格为空、行宽错误、路线穿墙 |
| 地标 | GameHelper2 `important_tgt_files.txt` | `gameRadarLandmarks.ts` | 区域或地形未匹配、实体未加载 |

### 7.3 1.0 实测门禁

客户端更新后先用当前 SuperPoE2 雷达复测，复用通过的签名、偏移、结构和解析。按首轮表现定位失效分支，再探测并更新对应读取点。 [客户端分析与版本适配](game-radar-client-analysis.md)

按以下顺序验证，任何一步失败都停止后续地图适配：

1. 确认游戏窗口、PID、模块基址和 `.text` 匹配。
2. 确认适配后的 `GameStates` 特征码唯一，并在重启游戏后仍能重新定位。
3. 进入第一章已知区域，核对区域 ID、地形文件和子块。
4. 打开大地图，核对普通出口实体、竞技场门和首领实体路径。
5. 走到记录点，核对实体坐标和地图投影。
6. 开启轮廓和绕障，验证适配后的可行走网格、行宽和地形格换算。当前基线为 `0xD0`、`0x130` 和 23 单位。
7. 切换章节、远距离传送和重复进入副本，确认缓存清理。
8. 在 100%、125%、150% 系统缩放和跨屏窗口测试对齐。

地图雷达实测证据至少包含游戏版本、客户端 SHA-256、区服、区域 ID、地形键、截图时间、预期和实际结果。使用上游资料时记录相关提交。

## 8. 剧情向导和区域内容

| 内容 | 来源 | 本地入口 | 1.0 动作 |
| --- | --- | --- | --- |
| 章节、路线、节点、奖励、攻略图 | [LiazR/Poe2Storyguide](https://github.com/LiazR/Poe2Storyguide) | `src/data/storyGuide/library.json` | 核对 1.0 章节和节点，补齐初始导入 commit |
| 参考 fork | [yoyofx/Poe2Storyguide](https://github.com/yoyofx/Poe2Storyguide) | 本地参考 checkout | 只作为 fork 溯源，保留原始上游链接 |
| 区域 ID 与双服名称 | [PoE2DB](https://poe2db.tw/) | `src/data/storyGuide/area-snapshot.json` | 运行快照脚本并检查失败项 |
| 区域详细说明 | PoE2DB 区域页面 | 页面 `source` 字段 | 内容如进入程序，应复制来源 URL 和抓取时间到独立数据文件 |

剧情内容更新流程：

```powershell
node scripts/story-guide-snapshot.mjs
node scripts/story-guide-snapshot.mjs --refresh
node scripts/story-guide-snapshot.mjs --apply
```

`--refresh` 输出失败不等于刷新成功。维护者必须查看退出后的差异和失败页面，再决定是否发布旧快照。1.0 新增章节不能复用 `act5` 的“间章”语义。

## 9. D 类：随包内容和素材

### 9.1 素材登记

| 来源 ID | 素材 | 来源 | 本地入口或产物 | 授权状态 | 1.0 动作 |
| --- | --- | --- | --- | --- | --- |
| `SRC-POB2-ART` | 天赋盘背景、节点、orbit、connector、UI | [PoB2 仓库](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) | `public/assets/dds/`、`orbit/`、`connectors/`、`ui/` | 随 PoB2 LICENSE 和实际资源来源复核 | 随 1.0 树版本重建 |
| `SRC-STORYGUIDE-MEDIA` | 章节地图、封面和攻略图 | Poe2Storyguide 及其原始图片来源 | `src/data/storyGuide/library.json` 内嵌 data URL | 当前无逐图来源清单 | 建立每图 provenance，确认发布授权 |
| `SRC-WEGAME-DESIGN` | WeGame 页面背景、框架和装饰参考 | [WeGame PoE2 Helper](https://www.wegame.com.cn/helper/poe2/)、[图片 CDN](https://wegame.gtimg.com/g.2002052-r.4de9d/helper/poe2/assets/) | [参考包](design/references/wegame-poe2/README.md)、[source-manifest.json](design/references/wegame-poe2/source-manifest.json) | 未发现明确素材授权 | 对外发布前复核，不能只依赖原站可访问 |
| `SRC-WEGAME-UI-RUNTIME` | 从参考包复制到工作台 UI 的 24 个图片 | 同上 | `scripts/sync_wegame_ui_assets.py` → `public/assets/ui/workbench/` | 未发现明确素材授权 | 确认授权或替换为自绘资源 |
| `SRC-SOUNDS` | 16 个内置提醒音效 | 仓库文档称为游戏内置试听音效，未见独立下载地址 | `public/sounds/alert-sound-*.ogg` | 未发现独立来源、hash 清单或许可证 | 补齐来源或替换为自制音效 |

`docs/design/references/wegame-poe2/README.md` 当前写着参考包没有接入 `public/`，但 `pipeline:workbench-ui` 会把 24 个文件复制到 `public/assets/ui/workbench/`。这是现状矛盾，1.0 发布前必须统一文档、脚本和授权记录。

### 9.2 素材来源规则

新增图片、音频或翻译时，在提交中记录：

- 原始页面 URL。
- 原始文件名和获取时间。
- 上游项目、作者和许可证。
- 本地目标路径和 SHA-256。
- 是否经过裁切、转码、重命名或嵌入。
- 运行时是否直接显示该素材。

素材来源说明写在 `source-manifest.json`、资源 manifest 或本文档中。只写“来自网络”不能满足来源审计。

## 10. E 类：自有基础设施和外部托管服务

| 来源 ID | 服务 | 当前地址 | 代码或配置 | 1.0 发布检查 |
| --- | --- | --- | --- | --- |
| `SRC-SUPERPOE-AUTH` | SuperPoE 账号 API | `http://api.superpoe2.vip` 为当前代码默认值，可由 `VITE_SUPERPOE_AUTH_URL` 覆盖 | `src/engine/authClient.ts`、`backend/superpoe-server/` | 使用生产 HTTPS 地址构建，完成注册、登录、刷新和退出实测 |
| `SRC-SUPERPOE-WEB` | 官网 | `http://superpoe2.vip/` 出现在桌面外链处理代码 | `electron/main.ts` | 确认 HTTPS、允许列表和页面版本 |
| `SRC-COS-UPDATER` | 旧客户端迁移 | `https://superpoe2-1252820941.cos.ap-guangzhou.myqcloud.com` | `scripts/publish_cos_release.py` | 同步一次迁移版，验证旧客户端升级后改走 GitHub |
| `SRC-GITHUB-UPDATER` | 正式版与开发版更新 | GitHub 最新正式 Release、固定 `dev` Release | `.github/workflows/release.yml`、`.github/workflows/build-dev.yml`、`electron/updater.ts` | 核对两条通道的平台清单、安装包和 SHA-512 |
| `SRC-GITHUB-PROXY` | GitHub 和过滤器的镜像 | `https://gh-proxy.com`、`https://github.boki.moe` | `electron/updater.ts`、`src/engine/neverSinkCatalog.ts` | 校验镜像内容和 hash，镜像失败不影响正式源 |
| `SRC-BAIDU` | 百度统计 | `https://hm.baidu.com/hm.js`、`hm.gif` | `src/engine/analytics.ts`、`electron/main.ts` | 检查关闭开关、域名过滤和隐私说明 |
| `SRC-KOOK` | 社区 | [kook.vip/CU9Bfx](https://kook.vip/CU9Bfx) | `electron/communityView.ts` | 检查外链允许列表和可用性 |
| `SRC-BACKEND-DB` | 账号数据库 | 由 `SUPERPOE_MYSQL_DSN` 配置，当前没有仓库内固定公网地址 | `backend/superpoe-server/.env.example` | 备份并验证迁移 |
| `SRC-EMAIL` | 密码重置邮件 | 由 `SUPERPOE_SMTP_*` 配置，当前没有固定供应商 | `backend/superpoe-server/internal/mailer/` | 发送一次性验证码并验证失败回退 |

这些服务属于产品基础设施，不进入游戏数据 manifest。1.0 更新仍需验证版本号、更新通道、账号接口和统计边界。

## 11. F 类：研究参考

| 来源 ID | 参考项目 | 当前关系 | 来源 | 1.0 处理 |
| --- | --- | --- | --- | --- |
| `SRC-EXILECORE2-RESEARCH` | ExileCore2 | 历史了解插件框架和内存工具，当前仓库未发现代码引用 | [exCore2/ExileCore2](https://github.com/exCore2/ExileCore2) | 保留研究出处。任何代码复用前单独做许可证和实现审查 |
| `SRC-PRICE-GUI-RESEARCH` | Poe2PriceGui | [查价词缀链路文档](price-check-affix-pipeline.md)引用本地 `D:\sources\Poe2PriceGui\Xiletrade` | 本地 checkout，当前文档没有权威远端 URL | 补齐上游 URL 和提交。继续以 Xiletrade Pipeline 数据为规范来源 |
| `SRC-REALTIME-FILTER-RESEARCH` | poe2-realtime-filter | [实时过滤器 UI 对照](design/live-filter-ui-parity.md)引用本地参考项目 | 本地 checkout，当前文档没有权威远端 URL | 补齐上游 URL 和提交。UI parity 文档继续作为验收矩阵 |
| `SRC-POB-BUILDSITES` | PoB2 支持的构筑站点 | [PoB2 BuildSiteTools.lua](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/0ed218c5477844352ee8b1465ae895a64245a6e1/src/Modules/BuildSiteTools.lua)列出 [Maxroll](https://maxroll.gg/poe2)、[pobb.in](https://pobb.in/)、poe.ninja、PoE2DB、[Pastebin](https://pastebin.com/)、[PastebinP](https://pastebinp.com/)、[Rentry](https://rentry.co/) | PoB2 checkout | 1.0 跟随 PoB2 列表变化，不维护两套站点规则 |

研究参考不自动成为可复制代码、随包素材或运行时依赖。需要转为正式来源时，必须升级到 A、C 或 D 类并补齐版本、许可和验证记录。

## 12. G 类：构建和运行时工具链

### 12.1 关键运行时

| 来源 | 当前版本或锁定 | 来源链接 | 用途 |
| --- | --- | --- | --- |
| Electron | `^43.1.1` | [electron/electron](https://github.com/electron/electron) | 桌面窗口、主进程、会话和安装包 |
| Chromium | 随 Electron 版本 | [Chromium](https://www.chromium.org/Home) | renderer 运行时 |
| Node.js | CI 使用 `22` | [nodejs/node](https://github.com/nodejs/node) | 构建、测试和脚本 |
| LuaJIT | `a471ab78c7b670b4f92dae111fc3c96fb824c768` | [LuaJIT/LuaJIT](https://github.com/LuaJIT/LuaJIT) | PoB 计算 sidecar |
| Wasmoon | `^1.16.0` | [ceifa/wasmoon](https://github.com/ceifa/wasmoon) | LuaJIT 失败时的 Web Worker 回退 |

### 12.2 直接 npm 依赖

| 类别 | 包 |
| --- | --- |
| UI 和渲染 | [React](https://github.com/facebook/react)、[React DOM](https://github.com/facebook/react)、[PixiJS](https://github.com/pixijs/pixijs)、[Zustand](https://github.com/pmndrs/zustand)、[Lucide](https://github.com/lucide-icons/lucide) |
| 数据和网络 | [fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser)、[Fastify](https://github.com/fastify/fastify)、[Pako](https://github.com/nodeca/pako)、[html2canvas](https://github.com/niklasvh/html2canvas) |
| 原生桥接 | [Koffi](https://github.com/Koromix/koffi) |
| 构建和验证 | [TypeScript](https://github.com/microsoft/TypeScript)、[Vite](https://github.com/vitejs/vite)、[Vitest](https://github.com/vitest-dev/vitest)、[electron-builder](https://github.com/electron-userland/electron-builder)、[tsx](https://github.com/privatenumber/tsx)、[concurrently](https://github.com/open-cli-tools/concurrently)、[wait-on](https://github.com/jeffbski/wait-on) |

### 12.3 资源管线和 CI 依赖

| 来源 | 当前锁定 | 用途 |
| --- | --- | --- |
| [Pillow](https://github.com/python-pillow/Pillow) | `>=10.0.0` | DDS、WebP 和图片资源转换 |
| [python-zstandard](https://github.com/indygreg/python-zstandard) | `>=0.22.0` | 游戏封装和压缩数据读取 |
| [actions/checkout](https://github.com/actions/checkout) | `v4` | CI 检出仓库 |
| [actions/setup-node](https://github.com/actions/setup-node) | `v4` | CI 安装 Node.js 22 |
| [actions/upload-artifact](https://github.com/actions/upload-artifact)、[actions/download-artifact](https://github.com/actions/download-artifact) | `v4` | 传递安装包和发布资产 |
| [actions/configure-pages](https://github.com/actions/configure-pages) | `v5` | 配置 GitHub Pages |
| [actions/upload-pages-artifact](https://github.com/actions/upload-pages-artifact) | `v3` | 上传官网静态产物 |
| [actions/deploy-pages](https://github.com/actions/deploy-pages) | `v4` | 部署官网 |
| [softprops/action-gh-release](https://github.com/softprops/action-gh-release) | `v2` | 上传 GitHub Release 资产 |

CI Actions 当前使用可变 major tag。发布记录应记录工作流运行时的实际提交或由 GitHub 提供的 action digest，避免把 `v4`、`v5` 误认为不可变版本。

1.0 构建前执行 `npm ci`，并按 lockfile 记录实际版本。发布门禁应生成第三方 notices 和许可证清单，覆盖 npm 直接及传递依赖、Electron 自带 Chromium、LuaJIT 和 Python 构建依赖。

Python 资源管线依赖记录在 [`requirements.txt`](../requirements.txt)。Windows 还需要锁定 LuaJIT 构建工具或使用 `pob-runtime.lock.json` 已验证的二进制。

## 13. 生成命令与验证入口

| 功能域 | 命令 | 成功证据 |
| --- | --- | --- |
| 依赖检查 | `npm.cmd run pipeline:check` | Python、LuaJIT、上游目录和工具均可执行 |
| 全量资源 | `npm.cmd run pipeline:all -- 1_0` | manifest 更新、覆盖率通过、文件 hash 完整 |
| 天赋树 | `python scripts/gen_tree_data.py 1_0` | `public/data/tree-web-1_0.json` 可解析 |
| 规划器映射 | `python scripts/sync_build_planner_passives.py 1_0 --poe2db-version <已核实的版本>` | 已确认来源版本，全部可分配节点有映射 |
| 翻译 | `python scripts/sync_poecharm_translations.py` | 三语言 manifest 和 hash 更新 |
| Xiletrade | `node scripts/build_xiletrade_parser_catalog.mjs` | 四语言目录和 commit 更新 |
| Lua bundle | `python scripts/build_pob_lua_bundle.py` | `public/pob-lua/manifest.json` 指向目标 PoB |
| PoB runtime | `npm.cmd run upstream:status`、`npm.cmd run verify:lua:upstream` | 子模块 gitlink、锁文件、bundle、源文件和 hash 一致 |
| 原生 sidecar | `node scripts/ensure_luajit_sidecar.mjs`、`npm.cmd run test:native:lua` | 二进制 hash 和固定构筑计算通过 |
| 资源 manifest | `python scripts/build_resource_manifest.py 1_0` | 无缺失本地引用和必需资源 |
| Renderer 类型 | `npx.cmd tsc -b` | 无类型错误 |
| Electron 类型 | `npx.cmd tsc -p tsconfig.electron.json` | 无类型错误 |
| 测试 | `npm.cmd run test:ci` | 当前平台测试结果保存到发布记录 |
| 发布前差异 | `git diff --check` | 无尾随空白和补丁错误 |

`pipeline:all -- 1_0` 用于正式重建。PoB2 已提供对应树，执行前还需完成第 4.2 节的生成器与运行时适配，并让全量管线使用已核实的 1.0 规划器数据版本。

## 14. 统一维护顺序

以下顺序是 SuperPoE2 对 PoE2 游戏更新的默认业务优先级。研究和分支开发可以提前进行，来源冻结、生成物替换、合并和发布按此顺序执行。每次开始维护时先检查各上游是否发布新版本，没有变化的上游记录“无需重建”后进入下一项。

地图雷达可在新客户端到手后优先适配内存读取链，地标规则随 GameHelper2 同步，译名随上游标签更新。PoB2 决定装备、技能、词缀、天赋和计算的稳定语义，PoeCharm2、PoE2DB 和 Xiletrade 在它之后配套更新。

核心依赖关系：

```text
上游更新扫描
  -> 地图雷达
  -> PoB2 语义与计算
  -> PoeCharm2 翻译
  -> PoE2DB 补充数据
  -> Xiletrade 查询解析
  -> 剧情内容与随包素材
  -> 其它在线服务和基础设施
  -> 全量资源与 manifest
  -> 全量验收
  -> 发布
```

### 14.1 执行顺序

| 顺序 | 阶段 | 进入条件 | 本阶段工作 | 完成门槛 |
| --- | --- | --- | --- | --- |
| 0 | 扫描上游更新 | 开始一轮游戏或应用维护 | 建立适配分支，记录区服、游戏版本、客户端 hash 和应用版本。逐项检查 GameHelper2、PoB2、PoeCharm2、PoE2DB、Xiletrade、Poe2Storyguide 和其它运行时服务的当前值与远端值 | 形成变更矩阵，记录每个来源是否变化、目标提交或访问时间，以及当前 manifest、dirty 状态和回归样本 |
| 1 | 更新地图雷达 | 阶段 0 显示 GameHelper2 或游戏客户端发生变化 | 先用当前 SuperPoE2 雷达做功能复测，复用通过的读取和解析。失效部分按第 7.3 节链接的快速接入流程定位和局部探测。同步 GameHelper2 规则及新增标签的中文译名 | 第 7.3 节全部实测通过，特征码、偏移、地形、实体、路线、轮廓和 DPI 均有记录 |
| 2 | 更新 PoB2 计算引擎和天赋树 | 阶段 0 确认目标版本数据和 PoB2 提交 | 按第 4.2 节适配树版本与分配、装备和珠宝、技能目录、区域数据、Lua bridge 和生成脚本 | 真实 1.0 构筑往返与 `0_5` 回归通过，资源 manifest 与 Lua manifest 对齐同一 PoB 提交 |
| 3 | 更新 PoeCharm2 翻译 | 阶段 0 显示 PoeCharm2 发生变化，阶段 2 的英文名称和稳定 ID 已确认 | 同步 `zh-rCN`、`zh-rTW`、`ko-KR`，检查新增词条覆盖和英文回退 | 翻译不改变 PoB 主键、关系或计算输入，翻译覆盖率报告已保存 |
| 4 | 更新 PoE2DB 补充数据 | 阶段 0 显示 PoE2DB 内容变化，或阶段 2、3 发现缺失项 | 刷新物品和技能图标、技能本地化、镶嵌物详情、规划器映射、区域资料和其它补充资源 | PoE2DB 只补 PoB 缺失字段，来源 URL、语言、生成时间和产物 hash 完整 |
| 5 | 更新 Xiletrade 查询解析 | 阶段 0 显示 Xiletrade 发生变化，游戏内物品文本和 Trade2 Stats 可取得 | 更新 `*Two`、`ParsingRules` 和 `ItemClassTwo`，重建四语言目录与通货本地化表 | 四语言装备文本 fixture、statId 解析和官方 Trade2 查询全部通过 |
| 6 | 更新剧情内容和随包素材 | 新区域 ID、地图和玩法内容已稳定 | 更新 Poe2Storyguide、区域说明、攻略媒体、PoB 美术、WeGame 素材、音效、翻译资产和许可证清单 | 所有新增内容有来源、时间和 hash，素材授权可追溯，过期或错误内容已移除 |
| 7 | 更新其它在线服务和基础设施 | 目标赛季在线，阶段 2 到 6 的数据格式已经可用 | 实测官方 Trade2、WeGame 转码、poe.ninja、poecurrency.top、poe2scout、NeverSink、账号 API、统计和更新通道 | 在线、缓存、断网、限流、登录失效和当前赛季发现均有结果，schema、fixture 和基础设施配置已更新 |
| 8 | 生成并校验全量资源 | 阶段 1 到 7 的来源都已冻结 | 运行依赖检查、`--dry-run`、`pipeline:all -- 1_0`、Lua 验证和 manifest 校验 | 所有生成物可重建，无缺失引用，manifest 无 dirty 来源，覆盖率通过 |
| 9 | 全量验收 | 阶段 1 到 8 均已完成 | 运行类型检查、单测、Lua fixture、桌面冒烟、安装版冒烟、双区服和游戏内雷达实测 | 第 15 节发布门禁全部通过，已知缺口都有负责人或明确降级 |
| 10 | 发布与观察 | 阶段 9 完成 | 生成 notices 和校验文件，打包，验证 GitHub 两条通道、旧 COS 版迁移和 hash，发布后观察崩溃、更新和接口错误 | 正式版可安装、可升级、可回退，发布记录包含来源矩阵、截图、fixture 和已知问题 |

### 14.2 日常单项维护入口

完整版本更新从阶段 0 开始。只改一个功能域时，从最早受影响的阶段进入，并重新执行所有下游阶段。

| 变更类型 | 起始阶段 | 必须重跑 |
| --- | --- | --- |
| 地图内存结构或雷达规则 | 1 | 8 到 10 |
| PoB2、装备、技能、词缀或计算 | 2 | 3 到 10 |
| PoeCharm2 翻译 | 3 | 8 到 10 |
| PoE2DB 图标、说明、区域或规划器资料 | 4 | 8 到 10 |
| Xiletrade 物品解析或 Trade2 查询映射 | 5 | 7 到 10 |
| 剧情、攻略或随包素材 | 6 | 8 到 10 |
| 官方交易、第三方行情、账号或更新通道 | 7 | 9 到 10 |

`pipeline:all` 仍然是正式资源的唯一全量入口。开发期间可以运行单域命令定位问题，正式发布必须由完整管线和 manifest 校验结果生成。

## 15. 发布门禁

以下条件全部满足才可以把程序标记为支持 PoE2 1.0：

- PoB2 `src/TreeData/1_0` 存在，生成的天赋树、装备、技能和 Lua manifest 基线一致。
- 三个资源 manifest 无 dirty 上游、无缺失必需文件、无未解释占位资源。
- 一个真实 1.0 Build Code 可导入、编辑、保存、重算、导出并重新导入，active `<Spec>` 的节点和武器组分配完整。已保存的 `0_5` 构筑通过第 4.2.2 节回归。
- `1_0` 树资源通过版本、坐标、交叉引用和绘制连线校验，产物大小及 SHA-256 与资源 manifest 一致。详见[现有 0_5 验证记录](./resource-pipeline-standard.md#132-2026-12-11-天赋树-0_5-验证记录)。
- SuperPoE2 使用的入口特征码和结构偏移在 1.0 客户端通过实测。
- 雷达在至少一个第一章区域、一个首领区域和一个有记录点的区域通过。
- 两个区服官方 Trade2 和两个第三方行情源完成在线与缓存失败测试。
- NeverSink 列表和下载在直连、CDN、代理和本地文件四条路径可用。
- 所有新增第三方素材都有来源、获取时间、hash 和可发布授权记录。
- 第三方 notices 覆盖 Electron、Chromium、npm、LuaJIT 和随包游戏素材。
- 正式通道能从上一发布版本通过 GitHub 升级到 1.0 适配版。旧 COS 用户按迁移流程验证覆盖升级。

## 16. 已知缺口

| 优先级 | 缺口 | 影响 | 关闭条件 |
| --- | --- | --- | --- |
| P0 | PoB2 `dev` 已有 `1_0`，SuperPoE2 的树与目录生成、Lua 版本切换、规划器来源及构筑回归待完成 | 尚未具备切换应用默认树和发布 1.0 支持的条件 | 完成第 4.2 节适配及第 15 节相关验收 |
| P0 | GameHelper2 根目录未发现许可证 | 直接复制代码存在授权风险 | 取得明确授权或保持 clean-room 实现 |
| P0 | WeGame 素材被复制到 `public/`，但来源 README 称未接入运行时 | 发布素材授权边界不清楚 | 逐文件确认授权或替换 |
| P0 | 16 个提醒音效缺少独立来源和许可证 | 无法完成素材 provenance | 补来源或替换为自制音效 |
| P1 | PoeCharm2 根目录未发现许可证 | 新增翻译产物发布边界不清楚 | 补齐许可证据 |
| P1 | Poe2Storyguide 初始导入提交未知且未发现 LICENSE | 内容与图片无法逐项回溯 | 锁定导入 commit 并建立媒体来源表 |
| P1 | Xiletrade 多许可证与生成 JSON 的边界未记录 | 发布声明可能不完整 | 完成许可证映射并保留声明 |
| P1 | PoB 资源 manifest 与 Lua manifest 已不同步，`0_5` 树文件大小及 SHA-256 与资源 manifest 记录不同 | 天赋树、装备资源和计算的上游基线无法统一核验 | 从同一已确认的上游提交重新生成并校验资源与 Lua manifest |
| P1 | 树资源校验较浅，导入同步可能移除当前树资源中的未知节点 ID | 格式变动或跨版本 Build Code 可能导致载入异常或丢失分配 | 补齐树资源结构与引用校验，并以真实 Build Code 验证节点分配往返 |
| P1 | `poe2-realtime-filter`、`Poe2PriceGui` 只有本地路径 | 研究来源不可公开复核 | 补齐仓库 URL、作者和提交 |
| P1 | 第三方 notices 与 SBOM 尚未形成发布产物 | npm、Chromium 和 LuaJIT 声明不完整 | 在打包流程生成 notices |
| P1 | 编年史技能详情存在缺失 | 资源 manifest 记录了 5 条可见技能缺少英文说明 | 上游补充详情后重新同步，核对第 4.5.3 节 |
| P2 | PoE2DB 内容和图片缺少逐文件授权记录 | 离线资源分发边界不清楚 | 建立来源页和授权状态清单 |

## 17. 更新记录模板

每次 1.0 相关更新提交使用以下记录：

```text
gameVersion:
realm:
appVersion:
sourceId:
sourceUrl:
sourceCommit:
sourceDirty:
retrievedAt:
inputHashes:
generatedFiles:
commands:
automatedChecks:
manualChecks:
result:
knownGaps:
```

提交说明应写出受影响来源、目标游戏版本、命令结果和仍然失败的项。无法确认来源或授权的数据不得通过“临时手工修复”进入正式产物。
