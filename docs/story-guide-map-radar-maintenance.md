# 剧情竞速地图雷达维护

地图雷达在游戏内大地图上标记剧情出口和奖励等地标。客户端用当前副本的区域 ID 和地形块匹配本地规则，再按游戏地图状态投影地标。副本布局变化时，地标坐标随当前地形重新计算。同一区域的新地形组合沿用现有规则，新增或改名的地形块需要核对规则。 [地标规则](../src/data/storyGuide/map-radar/landmark-overrides.json) · [副本读取与地图投影](../electron/gameRadarMemory.ts)

## 数据与上游来源

| 来源 | 用途与版本 |
| --- | --- |
| GameHelper2 | 地图雷达日常同步的主上游。进程入口特征码和副本结构参考提交 `0e20ddc148d92e8b270fa1d0d3054f79ce22f5e6`。游戏更新后可对照这里的地形规则和读取结构变更。 [GameOffsets](https://github.com/gordin/gamehelper2/tree/0e20ddc148d92e8b270fa1d0d3054f79ce22f5e6/GameOffsets) · [StaticOffsetsPatterns.cs](https://github.com/gordin/gamehelper2/blob/0e20ddc148d92e8b270fa1d0d3054f79ce22f5e6/GameOffsets/StaticOffsetsPatterns.cs) · [地形兴趣点规则表](https://github.com/gordin/gamehelper2/blob/cec81cfd87177ec1b20b7735836f69f17929d565/Plugins/Radar/important_tgt_files.txt) · [提交记录](https://github.com/gordin/gamehelper2/commits/) |
| POE2Radar | 内置地形补充表来自提交 `a23cdb6bf8dfb59dee53008a86439f05b24e3a57`。内置文件保留上游原始内容与 MIT 声明。 [CustomLandmarks.json](https://github.com/Sikaka/POE2Radar/blob/a23cdb6bf8dfb59dee53008a86439f05b24e3a57/src/POE2Radar.Core/Game/CustomLandmarks.json) · [随数据分发的 MIT 声明](../src/data/storyGuide/map-radar/LICENSE.txt) · [上游 MIT 许可](https://github.com/Sikaka/POE2Radar/blob/a23cdb6bf8dfb59dee53008a86439f05b24e3a57/LICENSE) · [提交记录](https://github.com/Sikaka/POE2Radar/commits/) |
| PoE2DB 区域资料 | 区域页面提供区域 ID、国服和国际服名称，以及等级、传送点、首领、任务、兴趣点和路线说明等详细内容。当前快照保存已核验的 ID、名称和来源 URL，详细描述作为剧情内容维护的参考来源。 [PoE2DB](https://poe2db.tw/) · [葛瑞爾林示例](https://poe2db.tw/cn/The_Grelwood) · [本地区域快照](../src/data/storyGuide/area-snapshot.json) · [刷新方法](story-guide-content-maintenance-and-editor.md#快照与绑定维护) |

## 内存读取与 GameStates 特征码

游戏更新时先用当前 SuperPoE2 雷达复测签名、偏移和解析，直接复用通过的部分。发现失效时，从最后一个已验证对象开始局部探测。 [客户端分析与版本适配](game-radar-client-analysis.md)

Windows 版 Electron 主进程通过 `ReadProcessMemory` 只读访问游戏进程。雷达先定位一个全局入口 `GameStates` 指针槽，再沿指针链读取当前游戏状态、副本、玩家和地图界面。沿途各对象的成员都通过各自的结构偏移定位。表头指向的地形块数组连续存放，可以批量读取，地形文件名和实体组件等数据则需要继续沿指针读取。 [连接与读取](../electron/gameRadarMemory.ts#L124) · [地形表读取](../electron/gameRadarMemory.ts#L220)

目前使用的 `GameStates` 特征码来自 GameHelper2 提交 `0e20ddc148d92e8b270fa1d0d3054f79ce22f5e6` 的 `Game States` 条目。每个 `??` 匹配一个可变字节。上游写在 `48 39 2D` 之后的 `^` 用于标记位移字段的起点。

2026-12-12 对照 GameHelper2 提交 `0e20ddc148d92e8b270fa1d0d3054f79ce22f5e6` 和 1.0 基线 `b28fdb7d65fae93813a64a2a0962c0919aa6e13b` 后，房间模型读取已改用 `Animated + 0x438` 直接取得 `ModelFileRecord`。在本机 1.0 客户端中，`Game States` 特征码通过实测，地图界面根节点和多项 `AreaInstance` 字段需要使用实测偏移。雷达已适配这些偏移，并检查地图父节点和子节点的可见状态。本机导入的兴趣点规则表与上游的 SHA-256 一致。 [1.0 实机复测](game-radar-client-analysis.md#2026-12-12-poe2-10-实机复测)

```text
48 39 2D ?? ?? ?? ?? 0F 85 ?? ?? ?? ??
B9 ?? ?? ?? ?? E8 ?? ?? ?? ??
48 8B F8 48 89 44 24 50
```

本地实现从磁盘读取当前游戏可执行文件，在 PE 的 `.text` 段搜索末尾 8 个固定字节，再向前核对其余固定字节。匹配唯一时，将 `48 39 2D` 后的 4 字节读成小端有符号位移。指令的模块内相对地址加上指令长度 `7` 和这段位移，得到指针槽的模块内相对地址（RVA）。运行中的游戏模块基址加上该 RVA，就是本次连接读取 `GameStates` 指针的位置。 [匹配与位移计算](../electron/gameRadarMemory.ts#L49) · [运行时基址](../electron/gameRadarMemory.ts#L147)

游戏重启时，地址空间布局随机化（ASLR）可能改变模块基址。补丁也可能改变指针槽的 RVA，连接时会重新计算实际地址。特征码在新版仍唯一匹配时，雷达可以重新找到入口。游戏更新也可能改变副本、玩家或地图界面的内部字段布局。入口可读但多个已知区域的地标失效时，分别检查这些结构偏移。 [结构偏移](../electron/gameRadarMemory.ts#L7)

游戏在前台时，雷达按 50 毫秒间隔检查。大地图已打开、副本与玩家 `Render` 组件已缓存、有地标可绘制且本次无需刷新记录点时，常规绘制会执行 24 次 `ReadProcessMemory`，其中 20 次定位并核对游戏状态、副本和地图界面，另 4 次读取玩家指针、坐标、地图平移与缩放。切图时读取适用的地形表，记录点每秒刷新一次，额外读取次数随副本数据变化。 [刷新计时器](../electron/gameOverlayProbe.ts#L97) · [刷新逻辑](../electron/gameRadarMemory.ts#L378)

## PoE2DB 区域详细说明

PoE2DB 的区域页面是剧情内容和地标标签的补充来源。以 [葛瑞爾林](https://poe2db.tw/cn/The_Grelwood) 为例，页面包含区域 ID 与名称、区域等级、传送点、可选首领、任务、兴趣点，以及前往赤谷等路线说明。不同语言页面分别提供对应区服的名称和说明，维护时应同时核对 `cn` 与 `tw` 页面。

这些字段用于解释地标含义和补充剧情向导内容。`areaId` 仍以游戏日志和 PoE2DB 页面中的精确 ID 为准，地形文件名、子块坐标和旋转规则以 GameHelper2 和实机验证为主要依据。PoE2DB 的文字说明不能直接推导出内存地标坐标。

当前 `area-snapshot.json` 只保存 `areaId`、`names` 和 `source`。区域等级、传送点、首领、任务、兴趣点和路线说明尚未进入快照或地图雷达运行时数据。后续补充时，应为每个字段保留来源页面、语言和抓取时间，并将整理后的内容写入独立数据文件，避免把网页内容直接写入内存读取代码。 [区域快照](../src/data/storyGuide/area-snapshot.json) · [剧情向导维护文档](story-guide-content-maintenance-and-editor.md)

## 地标规则

开发版从源码目录读取 JSON。发布版把数据和许可证一起放到应用资源目录 `resources/story-guide/map-radar/`（macOS 为 `Contents/Resources/story-guide/map-radar/`）。主进程首次查询时加载规则，修改数据后重启应用即可读取新文件。 [数据加载](../electron/gameRadarLandmarks.ts) · [打包配置](../package.json)

地图雷达直接读取上游 JSON 格式。最外层是区分大小写的区域 ID，区域下每条记录用 `完整地形路径.tdtx:X-y:Y` 作为键，并使用字符串值描述地标。客户端统一路径斜杠、大小写和 `.tdt` 扩展名，地形旋转值为奇数时交换两个子块坐标。 [内置上游规则表](../src/data/storyGuide/map-radar/CustomLandmarks.json) · [匹配逻辑](../electron/gameRadarMemory.ts)

`landmark-overrides.json` 保存中文标签、地标类型、首领实体、区域别名及本地记录点。`overridesByArea` 的常规键使用完整地形路径，因此上游移动子块时会继续套用同一中文标签和实体配置。同一路径需要区分多个兴趣点时，使用上游的完整子块键。`localRulesByArea` 保存本地独有的地标与记录点，地形键沿用上游格式。 [本地覆盖配置](../src/data/storyGuide/map-radar/landmark-overrides.json)

雷达的大地图标签和路线目标都使用规则中的 `label`。区域名称按 `area-snapshot.json` 的国服名称核对，首领、任务、道具和兴趣点优先采用 PoE2DB 国服页面上的用语。上游的方位描述和未确认地标按含义翻译，例如猎场的「欧甘农地或死路」。上游新增地形或改名时，按需补充中文标签。 [区域快照](../src/data/storyGuide/area-snapshot.json) · [猎场目标](https://poe2db.tw/cn/Hunting_Grounds) · [欧甘庄园目标](https://poe2db.tw/cn/Ogham_Manor) · [低等工匠石](https://poe2db.tw/cn/Lesser_Jewellers_Orb)

| 区域 | 地形规则键 | 地标 |
| --- | --- | --- |
| 葛瑞爾林（韧木森林）`G1_4` | `Metadata/Terrain/Woods/AreaTransitions/redvale_transition_02_oldforest.tdtx:2-y:4` | 赤谷入口 |
| 赤谷（红谷）`G1_5` | `Metadata/Terrain/Woods/AreaTransitions/redvale_transition_02_redvale.tdtx:1-y:1` | 韧木森林入口 |
| 瓦卡帕努岛 `G4_3_1` | `Metadata/Terrain/Islands/Tiles/TropicalIsland/Features/Shark_Arena_02.tdtx:0-y:0` | 巨白鲨竞技场门 |

出口与竞技场地标在副本加载后以匹配的子块提供预估位置。雷达从该子块追踪同地形文件、同朝向的相邻子块，确定这次生成的地形范围。普通出口使用带 `AreaTransition` 组件的实体，竞技场门按游戏的竞技场门对象类型识别。候选对象须位于匹配的地形范围内且高度相符，唯一匹配时使用实体的坐标和高度，同时更新显示与寻路终点。确认过的实体位置在当前副本缓存，多个候选时保留预估。瓦卡帕努岛的巨白鲨竞技场门和冥曲洞窟入口共用这套逻辑。已有记录点的模板坐标仍用于实体加载前的预估。`reward` 规则可用 `entityPath` 指定首领实体的元数据路径。每次刷新时，若同一地形范围内有唯一匹配且高度相符的首领实体，标记与路线目标使用它当前的坐标。首领实体不可读或匹配不唯一时，回退到同一地形范围内唯一的竞技场门，其次才用地形预估点。 [地形范围与实体匹配](../electron/gameRadarLandmarks.ts) · [实体读取](../electron/gameRadarMemory.ts)

迁移时逐条核对了原有 258 个已配置地标。内置上游原表同时提供了异界塔楼等扩展区域的地标。 [本地区域快照](../src/data/storyGuide/area-snapshot.json) · [规则表](../src/data/storyGuide/map-radar/landmark-overrides.json)

2026-12-09 对照两份上游表和本机 `Content.ggpk` 核对了全部内置地形文件名。以游戏 `WorldAreas.datc64` 的区域首领记录和 `MonsterVarieties.datc64` 的实体元数据作为 `entityPath` 的来源。同一首领可对应多个地形变体。当前 50 条规则配置了 43 个不同的首领实体路径。上下楼、组合首领和竞技场门等指引按规则本身的目标定位。现版无畏战车 `G2_12` 补上了原有法里顿王座地形的首领指引，旧区域的出口方向待进图核对。 [POB 区域资料](../public/pob-lua/Data/WorldAreas.lua) · [规则表](../src/data/storyGuide/map-radar/landmark-overrides.json)

### 同步主上游 GameHelper2

2026-12-12 本机规则已同步 GameHelper2 提交 `cec81cfd87177ec1b20b7735836f69f17929d565`，新增第 5 章 17 个区域的 68 个地标，以及第 6 章 7 个区域的 25 个地标。导入文件的 SHA-256 为 `F226B8D860BE5BAFA9D05845FE1619C92FE664F5A27565F2801C6C3D86E0CA4B`。 [上游地标提交](https://github.com/gordin/gamehelper2/commit/cec81cfd87177ec1b20b7735836f69f17929d565)

把上游 `Plugins/Radar/important_tgt_files.txt` 放到 `%APPDATA%\SuperPoE2\game-overlays\important_tgt_files.txt`，然后重启应用。使用 `SUPERPOE_USER_DATA` 启动开发版时，文件放在该目录的 `game-overlays` 下。GameHelper2 规则表由本机导入，安装包内置 POE2Radar 的 `CustomLandmarks.json` 及本地覆盖配置。 [上游规则表](https://github.com/gordin/gamehelper2/blob/cec81cfd87177ec1b20b7735836f69f17929d565/Plugins/Radar/important_tgt_files.txt) · [加载与合并](../electron/gameRadarLandmarks.ts)

雷达按 `*`、`common`、别名对应区域、当前区域的顺序读取规则。每个范围内，GameHelper2 的条目优先决定对应完整路径的子块，POE2Radar 补充其余路径。两表对同一地形各有一个子块，且 POE2Radar 的子块是 `0/0` 时，保留这个原点作为当前副本未命中新子块时的预估。雷达随后应用本地覆盖。上游新增地标初次显示时使用原文，其出口类型按地形路径里的 `AreaTransition` 命名推断。实体条目由解析器跳过。

更新 GameHelper2 时，下载新版 `important_tgt_files.txt` 覆盖本机文件并重启。更新内置规则时，直接替换仓库里的 `CustomLandmarks.json` 并记录新提交。现有路径的子块调整会自动生效。路径改名时同步更新本地覆盖键，多子块地形改坐标时核对相关的完整子块键。仅从 GameHelper2 表移除的路径，仍可由 POE2Radar 表提供。 [本地覆盖配置](../src/data/storyGuide/map-radar/landmark-overrides.json)

## 记录点

地图雷达每秒从当前副本的活跃和休眠实体表读取客户端已加载的记录点，并用实体的实际坐标绘制青色「记录点」标记。客户端会随角色移动加载和卸载远处实体，因此覆盖范围随当前副本状态变化。切换副本时会重新读取。这套实体读取逻辑适用于其他区域，覆盖范围取决于游戏客户端当前已加载的实体。 [记录点读取](../electron/gameRadarMemory.ts#L263) · [实体表结构](https://github.com/gordin/gamehelper2/blob/0e20ddc148d92e8b270fa1d0d3054f79ce22f5e6/GameOffsets/Objects/States/InGameState/AreaInstanceOffsets.cs)

`checkpointRoomsByArea` 保存可提前定位的房间规则。目前猎场 `G1_11` 配置了乌鸦铃、石阵和茂棘深林入口三处预估点。规则来自猎场的 `.arm` 房间模板（`Metadata/Terrain/Gallows/Act1/1_11/Rooms/`），其中的摆件和记录点使用房间局部坐标。运行时，雷达从当前副本读取摆件坐标，匹配房间的旋转、镜像和平移后推算记录点位置。对应实体加载后，使用实体坐标绘制「记录点」。 [房间规则](../src/data/storyGuide/map-radar/landmark-overrides.json) · [房间定位](../electron/gameRadarLandmarks.ts#L90)

葛瑞爾林 `G1_4`、感染荒地 `G3_2_1` 和污垢頂峰 `G3_11` 也各有一条 `kind: checkpoint` 的地形规则，匹配到地形时即可标记对应位置。其余记录点的可见范围取决于实体加载情况。 [地形规则](../src/data/storyGuide/map-radar/landmark-overrides.json)

欧甘农地 `G1_13_1` 的四个常规记录点通过地形提前定位。`checkpointPlacement` 使用上游格式的 `完整地形路径.tdtx:0-y:0` 锚定地形块的左上角，`tileSize` 是地形块的宽高（单位为地形格），`gridOffset` 是未旋转时记录点相对左上角的坐标（每个地形格对应 23 个坐标单位）。运行时按地形的旋转和镜像调整偏移。数据依据 `Metadata/Terrain/Gallows/Act1/1_13_1/Rooms/` 下的猎场入口、乌娜任务、作物圈和村庄入口模板。记录点实体加载后，优先使用实体坐标。远征房间里的可选记录点随实体加载显示。 [欧甘农地规则](../src/data/storyGuide/map-radar/landmark-overrides.json) · [位置变换](../electron/gameRadarLandmarks.ts)

## 地形兴趣点与路线指引

按 `Ctrl+Shift+F9` 打开或收起置顶的地图雷达设置窗。从左侧导航进入「游戏浮层」。页面总开关默认关闭，开启后可在「地图雷达」卡片启用雷达或进入设置。关闭总开关会停止雷达读取和绘制。同一次应用运行期间，再开启总开关会恢复此前启用的雷达。路线指引、目标和多路线在设置窗中调整。可以用 `Esc` 或右上角按钮关闭设置窗。开启浮层总开关后，游戏在前台时会在画面顶部显示「游戏浮层工具栏」。每项浮层在工具栏显示独立的状态图标，鼠标悬停可查看名称和状态，每张卡片的「工具栏点击」选项决定图标操作。地图雷达默认打开设置，也可改为开启或关闭雷达。地图计时器默认显示或隐藏计时窗，也可改为打开设置。操作偏好在应用重启后保留。点击齿轮打开 SuperPoE2 的「游戏浮层」页面。开启地图雷达后，在游戏内按 Tab 打开大地图即可查看标记和路线。工具栏区域接收鼠标，标记与路线所在的透明覆盖层把鼠标操作传给游戏。雷达会显示当前副本已匹配的出口、奖励与记录点。这些兴趣点同时进入「目标」列表。路线指引默认使用绕障路线，可在设置窗关闭。可以指定兴趣点，也可使用自动目标。自动模式优先选择直线距离最近的出口，当前副本没有出口标记时选择最近的其他兴趣点。切换副本会更新目标列表。 [雷达控件](../src/components/overlays/GameRadarControl.tsx) · [地标规则](../src/data/storyGuide/map-radar/landmark-overrides.json)

- **绕障路线**用半透明绿色虚线显示副本可行走网格上规划出的路径。寻路使用加权 A*，斜走时核对两侧通行格。出口和奖励标记使用已确认的实体位置或地形预估点。目标受阻时，寻路最多在周围 184 个网格单位内寻找角色可达的最近位置。路线以空心圆标记接近点。记录点保留原有的 35 格避障范围。角色跟随路线时裁掉已走路段。偏离后重新规划，等待期间保留同一目标的旧路线，只有确认可通行时才绘制角色到路线的连线。动态门和任务阻挡取决于静态地形数据。 [寻路实现](../electron/gameRadarPath.ts) · [绘制实现](../electron/gameOverlayProbe.ts)
- **多路线**默认开启，可在雷达设置窗中关闭。开启后优先绘制当前目标，再为附近其他兴趣点寻路，最多同时绘制八条。所有路线使用半透明虚线，以不同颜色区分，对应兴趣点绘制同色外圈。寻路任务逐一执行。 [雷达设置](../src/components/overlays/GameRadarControl.tsx) · [路线缓存](../electron/gameRadarMemory.ts)

- **点位缩放**可在雷达设置窗用滑动条从 75% 调到 150%，每档相差 5%，默认 100%。标记、外圈和文字同步缩放。比例会保留到下次启动，「测试显示」也会使用该比例。

- **地图轮廓**默认开启，可在雷达设置窗中关闭。雷达从当前副本的静态可行走网格提取房间、通道和障碍物边界，经等值线提取和圆角处理后叠加在原生大地图上。它跟随原生大地图平移和缩放，可以独立于路线指引开启。大地图会使用较粗的采样，狭窄通道和小障碍物可能有所简化。 [轮廓提取](../electron/gameRadarOutline.ts) · [地图投影](../electron/gameRadarMemory.ts)

绕障或地图轮廓首次使用时读取并缓存副本数据。`Terrain + 0xD0` 存放可行走网格向量，`Terrain + 0x130` 存放每行字节数。每字节的低、高 4 位分别对应偶数、奇数 X，值 `0` 表示阻挡。实际行数是地形块高度 × 23。寻路点用地形块高度投影，切图或断开时清除缓存。更新游戏后，如果地标可绘制而绕障模式提示无法读取地形，优先核对这两个字段及数组尺寸。 [网格读取与投影](../electron/gameRadarMemory.ts) · [GameHelper2 网格判定](https://github.com/gordin/gamehelper2/blob/0e20ddc148d92e8b270fa1d0d3054f79ce22f5e6/Plugins/Radar/LineWalker.cs#L18-L44)

「游戏浮层」页面的「测试显示」用示例地图预览工具栏、地图轮廓、雷达标记、绕障路线和计时器。可在游戏关闭时打开，计时器从示例时间开始。点击预览工具栏上的状态图标可切换对应示例的显示，或按卡片所选操作结束预览并打开设置。

## 雷达诊断日志

在「游戏浮层 → 地图雷达」卡片或浮动设置窗点击「日志」，可以查看并复制本次连接最近 200 条记录。开启雷达后切回游戏复现问题，关注游戏进程名、PID、客户端文件信息、区域 ID、Tab 大地图可见状态、目标数和绘制结果。游戏进程已连接时，地图控件读不到、地图画布被识别为隐藏、投影参数异常都会单独记录。

日志仅存在内存中。关闭雷达后仍可复制上一份记录，重新开启雷达或连接到另一游戏进程时开始记录新一份。退出 SuperPoE2 后记录清空。

## 游戏更新后的维护流程

1. **回归已知区域。** 启动 Windows 开发版或安装版，在「游戏浮层」打开总开关，再从「地图雷达」卡片或浮动设置窗开启雷达。进入葛瑞爾林，让游戏保持前台并打开游戏内大地图，先检查赤谷和皆伐营地等已知地标。 [覆盖层实现](../electron/gameOverlayProbe.ts)
2. **确定影响范围。** 单个地标失效时，核对当前区域 ID、地形文件名和子块坐标。界面报「无法识别当前游戏版本」时，先核对游戏可执行文件和 `GameStates` 特征码在 `.text` 段的匹配情况，再对照 GameHelper2 的变更。入口可读但多个已知区域同时失效时，检查副本读取和地图界面的结构偏移。地标可以显示但整体偏移时，检查地图投影和覆盖层的窗口坐标。 [副本读取与地图投影](../electron/gameRadarMemory.ts) · [覆盖层实现](../electron/gameOverlayProbe.ts)
3. **同步 GameHelper2。** 先核对新版 `important_tgt_files.txt`，再按上面的流程整表替换并记录来源提交。需要刷新内置补充表时，可更新 POE2Radar 的 `CustomLandmarks.json` 和来源提交，保留随文件分发的 MIT 声明。新增区域或区域 ID 变动时，核对 PoE2DB 名称和游戏内实际区域 ID，再更新本地覆盖。 [内置规则](../src/data/storyGuide/map-radar/CustomLandmarks.json) · [快照维护](story-guide-content-maintenance-and-editor.md#快照与绑定维护)
4. **进图验证并留档。** 改动 JSON 后重启开发版。在已安装的应用中，可替换资源目录里的 `CustomLandmarks.json` 后重启。修改 `electron/` 后按仓库流程重建主进程并重启开发版。回归葛瑞爾林，再验证所有受影响的地图，尽量使用新开的副本。核对出口方向、标签与实际地形，并检查地图平移、缩放及跨屏 DPI 时的对齐。记录游戏版本和区服、采用的上游提交、实测区域 ID、命中的地形键及结果。当前原生地图图标精确对齐、平移缩放和跨屏 DPI 仍待实测。 [开发环境说明](../AGENTS.md)
