# 剧情竞速地图雷达维护

地图雷达在游戏内大地图上标记剧情出口和奖励等地标。客户端用当前副本的区域 ID 和地形块匹配本地规则，再按游戏地图状态投影地标。副本布局变化时，地标坐标随当前地形重新计算。同一区域的新地形组合沿用现有规则，新增或改名的地形块需要核对规则。 [地标规则](../src/data/storyGuide/map-radar/landmarks.json) · [副本读取与地图投影](../electron/gameRadarMemory.ts)

## 数据与上游来源

| 来源 | 用途与版本 |
| --- | --- |
| POE2Radar | 地形地标规则来自提交 `a23cdb6bf8dfb59dee53008a86439f05b24e3a57`。本地表保留 MIT 声明，并调整了部分标签和对应关系。 [CustomLandmarks.json](https://github.com/Sikaka/POE2Radar/blob/a23cdb6bf8dfb59dee53008a86439f05b24e3a57/src/POE2Radar.Core/Game/CustomLandmarks.json) · [随数据分发的 MIT 声明](../src/data/storyGuide/map-radar/LICENSE.txt) · [上游 MIT 许可](https://github.com/Sikaka/POE2Radar/blob/a23cdb6bf8dfb59dee53008a86439f05b24e3a57/LICENSE) · [提交记录](https://github.com/Sikaka/POE2Radar/commits/) |
| GameHelper2 | 进程入口特征码和副本结构参考提交 `3f1b541cb7122ab4a710529c7780a85a75b1fde7`。本地实现还结合了客户端实测。 [GameOffsets](https://github.com/gordin/gamehelper2/tree/3f1b541cb7122ab4a710529c7780a85a75b1fde7/GameOffsets) · [StaticOffsetsPatterns.cs](https://github.com/gordin/gamehelper2/blob/3f1b541cb7122ab4a710529c7780a85a75b1fde7/GameOffsets/StaticOffsetsPatterns.cs) · [提交记录](https://github.com/gordin/gamehelper2/commits/) |
| PoE2DB 区域资料 | 区域页面提供区域 ID、国服和国际服名称，以及等级、传送点、首领、任务、兴趣点和路线说明等详细内容。当前快照保存已核验的 ID、名称和来源 URL，详细描述作为剧情内容维护的参考来源。 [PoE2DB](https://poe2db.tw/) · [葛瑞爾林示例](https://poe2db.tw/cn/The_Grelwood) · [本地区域快照](../src/data/storyGuide/area-snapshot.json) · [刷新方法](story-guide-content-maintenance-and-editor.md#快照与绑定维护) |

## 内存读取与 GameStates 特征码

Windows 版 Electron 主进程通过 `ReadProcessMemory` 只读访问游戏进程。雷达先定位一个全局入口 `GameStates` 指针槽，再沿指针链读取当前游戏状态、副本、玩家和地图界面。沿途各对象的成员都通过各自的结构偏移定位。表头指向的地形块数组连续存放，可以批量读取，地形文件名和实体组件等数据则需要继续沿指针读取。 [连接与读取](../electron/gameRadarMemory.ts#L124) · [地形表读取](../electron/gameRadarMemory.ts#L220)

目前使用的 `GameStates` 特征码来自 GameHelper2 提交 `3f1b541cb7122ab4a710529c7780a85a75b1fde7` 的 `Game States` 条目。每个 `??` 匹配一个可变字节。上游写在 `48 39 2D` 之后的 `^` 用于标记位移字段的起点。 [GameHelper2 特征码](https://github.com/gordin/gamehelper2/blob/3f1b541cb7122ab4a710529c7780a85a75b1fde7/GameOffsets/StaticOffsetsPatterns.cs#L27-L31)

```text
48 39 2D ?? ?? ?? ?? 0F 85 ?? ?? ?? ??
B9 ?? ?? ?? ?? E8 ?? ?? ?? ??
48 8B F8 48 89 44 24 50
```

本地实现从磁盘读取当前游戏可执行文件，在 PE 的 `.text` 段搜索末尾 8 个固定字节，再向前核对其余固定字节。匹配唯一时，将 `48 39 2D` 后的 4 字节读成小端有符号位移。指令的模块内相对地址加上指令长度 `7` 和这段位移，得到指针槽的模块内相对地址（RVA）。运行中的游戏模块基址加上该 RVA，就是本次连接读取 `GameStates` 指针的位置。 [匹配与位移计算](../electron/gameRadarMemory.ts#L49) · [运行时基址](../electron/gameRadarMemory.ts#L147)

游戏重启时，地址空间布局随机化（ASLR）可能改变模块基址。补丁也可能改变指针槽的 RVA，连接时会重新计算实际地址。特征码在新版仍唯一匹配时，雷达可以重新找到入口。游戏更新也可能改变副本、玩家或地图界面的内部字段布局。入口可读但多个已知区域的地标失效时，分别检查这些结构偏移。 [结构偏移](../electron/gameRadarMemory.ts#L7)

游戏在前台时，雷达按 50 毫秒间隔检查。大地图已打开、副本与玩家 `Render` 组件已缓存、有地标可绘制且本次无需刷新记录点时，常规绘制会执行 22 次 `ReadProcessMemory`，其中 18 次定位并核对游戏状态、副本和地图界面，另 4 次读取玩家指针、坐标、地图平移与缩放。切图时读取适用的地形表，记录点每秒刷新一次，额外读取次数随副本数据变化。 [刷新计时器](../electron/gameOverlayProbe.ts#L97) · [刷新逻辑](../electron/gameRadarMemory.ts#L378)

## PoE2DB 区域详细说明

PoE2DB 的区域页面是剧情内容和地标标签的补充来源。以 [葛瑞爾林](https://poe2db.tw/cn/The_Grelwood) 为例，页面包含区域 ID 与名称、区域等级、传送点、可选首领、任务、兴趣点，以及前往赤谷等路线说明。不同语言页面分别提供对应区服的名称和说明，维护时应同时核对 `cn` 与 `tw` 页面。

这些字段用于解释地标含义和补充剧情向导内容。`areaId` 仍以游戏日志和 PoE2DB 页面中的精确 ID 为准，地形文件名、子块坐标和旋转规则仍需通过游戏内存读取、POE2Radar 规则及实机验证确定。PoE2DB 的文字说明不能直接推导出内存地标坐标。

当前 `area-snapshot.json` 只保存 `areaId`、`names` 和 `source`。区域等级、传送点、首领、任务、兴趣点和路线说明尚未进入快照或地图雷达运行时数据。后续补充时，应为每个字段保留来源页面、语言和抓取时间，并将整理后的内容写入独立数据文件，避免把网页内容直接写入内存读取代码。 [区域快照](../src/data/storyGuide/area-snapshot.json) · [剧情向导维护文档](story-guide-content-maintenance-and-editor.md)

## 地标规则

开发版从源码目录读取 JSON。发布版把数据和许可证一起放到应用资源目录 `resources/story-guide/map-radar/`（macOS 为 `Contents/Resources/story-guide/map-radar/`）。主进程首次查询时加载规则，修改数据后重启应用即可读取新文件。 [数据加载](../electron/gameRadarLandmarks.ts) · [打包配置](../package.json)

`landmarks.json` 的 `rulesByArea` 按区分大小写的 `areaId` 索引，`alternateAreaIds` 把已核实的别名指向规则表中的区域 ID。每条地标的键为 `地形文件名/子块X/子块Y`。客户端取文件名的最后一段并转为小写，把 `.tdtx` 归一为 `.tdt`，地形旋转值为奇数时交换两个子块坐标。规则值包含显示标签 `label` 和类型 `kind`，类型可取 `exit`、`reward` 或 `checkpoint`。 [规则表](../src/data/storyGuide/map-radar/landmarks.json) · [匹配逻辑](../electron/gameRadarMemory.ts)

雷达的大地图标签和路线目标都使用规则中的 `label`。区域名称按 `area-snapshot.json` 的国服名称核对，首领、任务、道具和兴趣点优先采用 PoE2DB 国服页面上的用语。上游的方位描述和未确认地标按含义翻译，例如猎场的「欧甘农地或死路」。更新上游规则时应同步维护中文标签。 [区域快照](../src/data/storyGuide/area-snapshot.json) · [猎场目标](https://poe2db.tw/cn/Hunting_Grounds) · [欧甘庄园目标](https://poe2db.tw/cn/Ogham_Manor) · [低等工匠石](https://poe2db.tw/cn/Lesser_Jewellers_Orb)

| 区域 | 地形规则键 | 地标 |
| --- | --- | --- |
| 葛瑞爾林（韧木森林）`G1_4` | `redvale_transition_02_oldforest.tdt/2/4` | 赤谷入口 |
| 赤谷（红谷）`G1_5` | `redvale_transition_02_redvale.tdt/1/1` | 韧木森林入口 |

当前规则表有 257 条规则，分布在 84 个直接配置的区域 ID 下。快照收录的 94 个区域中，81 个 ID 能查到规则，包含 `G4_8a`、`G4_11_1a` 两个别名。实际显示取决于当前副本的地形匹配。已有实机记录覆盖葛瑞爾林，读到并投影了 5 个地标。

其余 13 个快照区域包括 7 个城镇、靈魂之井 `Abyss_Hub`、河岸 `G1_1`、無畏隊的軌跡 `G2_11`、無畏隊 `G2_12`、混沌神殿 `G3_10_Airlock` 和祖靈的試煉 `G4_4_3`。城镇和路线明确的短过渡区可按指引需求留空。无畏战车相关规则目前在 `G2_12_1` 和 `G2_12_2`，应进图核对实际区域 ID、地形键和出口方向后再决定是否添加别名。 [本地区域快照](../src/data/storyGuide/area-snapshot.json) · [规则表](../src/data/storyGuide/map-radar/landmarks.json)

## 记录点

地图雷达每秒从当前副本的活跃和休眠实体表读取客户端已加载的记录点，并用实体的实际坐标绘制青色「记录点」标记。客户端会随角色移动加载和卸载远处实体，因此覆盖范围随当前副本状态变化。切换副本时会重新读取。这套实体读取逻辑适用于其他区域，覆盖范围取决于游戏客户端当前已加载的实体。 [记录点读取](../electron/gameRadarMemory.ts#L263) · [实体表结构](https://github.com/gordin/gamehelper2/blob/3f1b541cb7122ab4a710529c7780a85a75b1fde7/GameOffsets/Objects/States/InGameState/AreaInstanceOffsets.cs)

`checkpointRoomsByArea` 保存可提前定位的房间规则。目前猎场 `G1_11` 配置了乌鸦铃、石阵和茂棘深林入口三处预估点。规则来自猎场的 `.arm` 房间模板（`Metadata/Terrain/Gallows/Act1/1_11/Rooms/`），其中的摆件和记录点使用房间局部坐标。运行时，雷达从当前副本读取摆件坐标，匹配房间的旋转、镜像和平移后推算记录点位置。对应实体加载后，使用实体坐标绘制「记录点」。 [房间规则](../src/data/storyGuide/map-radar/landmarks.json) · [房间定位](../electron/gameRadarLandmarks.ts#L90)

葛瑞爾林 `G1_4`、感染荒地 `G3_2_1` 和污垢頂峰 `G3_11` 也各有一条 `kind: checkpoint` 的地形规则，匹配到地形时即可标记对应位置。其余记录点的可见范围取决于实体加载情况。 [地形规则](../src/data/storyGuide/map-radar/landmarks.json)

欧甘农地 `G1_13_1` 的四个常规记录点通过地形提前定位。`checkpointPlacement` 使用 `地形文件名/0/0` 锚定地形块的左上角，`tileSize` 是地形块的宽高（单位为地形格），`gridOffset` 是未旋转时记录点相对左上角的坐标（每个地形格对应 23 个坐标单位）。运行时按地形的旋转和镜像调整偏移。数据依据 `Metadata/Terrain/Gallows/Act1/1_13_1/Rooms/` 下的猎场入口、乌娜任务、作物圈和村庄入口模板。记录点实体加载后，优先使用实体坐标。远征房间里的可选记录点随实体加载显示。 [欧甘农地规则](../src/data/storyGuide/map-radar/landmarks.json) · [位置变换](../electron/gameRadarLandmarks.ts)

## 地形兴趣点与路线指引

按 `Ctrl+Shift+F9` 打开或收起置顶的地图雷达设置窗。从左侧导航进入「游戏浮层」。页面总开关默认关闭，开启后可在「地图雷达」卡片启用雷达或进入设置。关闭总开关会停止雷达读取和绘制。同一次应用运行期间，再开启总开关会恢复此前启用的雷达。路线指引、目标和多路线在设置窗中调整。可以用 `Esc` 或右上角按钮关闭设置窗。开启浮层总开关后，游戏在前台时会在画面顶部显示「游戏浮层工具栏」。每项浮层在工具栏显示独立的状态图标，鼠标悬停可查看名称和状态。点击齿轮打开 SuperPoE2 的「游戏浮层」页面。开启地图雷达后，在游戏内按 Tab 打开大地图即可查看标记和路线。工具栏区域接收鼠标，标记与路线所在的透明覆盖层把鼠标操作传给游戏。雷达会显示当前副本已匹配的出口、奖励与记录点。这些兴趣点同时进入「目标」列表。路线指引默认使用绕障路线，可在设置窗关闭。可以指定兴趣点，也可使用自动目标。自动模式优先选择直线距离最近的出口，当前副本没有出口标记时选择最近的其他兴趣点。切换副本会更新目标列表。 [雷达控件](../src/components/overlays/GameRadarControl.tsx) · [地标规则](../src/data/storyGuide/map-radar/landmarks.json)

- **绕障路线**用半透明绿色虚线显示副本可行走网格上规划出的路径。寻路使用加权 A*，斜走时核对两侧通行格，地标锚点受阻时查找附近可达的接近点。角色跟随路线时裁掉已走路段，偏离后重新规划。动态门和任务阻挡取决于静态地形数据。 [寻路实现](../electron/gameRadarPath.ts) · [绘制实现](../electron/gameOverlayProbe.ts)
- **多路线**在雷达设置窗中开启，默认关闭。开启后优先绘制当前目标，再为附近其他兴趣点寻路，最多同时绘制八条。所有路线使用半透明虚线，以不同颜色区分，对应兴趣点绘制同色外圈。寻路任务逐一执行。 [雷达设置](../src/components/overlays/GameRadarControl.tsx) · [路线缓存](../electron/gameRadarMemory.ts)

绕障模式首次使用时读取并缓存副本数据。`Terrain + 0xD0` 存放可行走网格向量，`Terrain + 0x130` 存放每行字节数。每字节的低、高 4 位分别对应偶数、奇数 X，值 `0` 表示阻挡。实际行数是地形块高度 × 23。寻路点用地形块高度投影，切图或断开时清除缓存。更新游戏后，如果地标可绘制而绕障模式提示无法读取地形，优先核对这两个字段及数组尺寸。 [网格读取与投影](../electron/gameRadarMemory.ts) · [GameHelper2 网格判定](https://github.com/gordin/gamehelper2/blob/3f1b541cb7122ab4a710529c7780a85a75b1fde7/Plugins/Radar/LineWalker.cs#L18-L44)

「游戏浮层」页面的「测试显示」用示例地图预览工具栏、雷达标记、绕障路线和计时器。可在游戏关闭时打开，计时器从示例时间开始。

## 游戏更新后的维护流程

1. **回归已知区域。** 启动 Windows 开发版或安装版，在「游戏浮层」打开总开关，再从「地图雷达」卡片或浮动设置窗开启雷达。进入葛瑞爾林，让游戏保持前台并打开游戏内大地图，先检查赤谷和皆伐营地等已知地标。 [覆盖层实现](../electron/gameOverlayProbe.ts)
2. **确定影响范围。** 单个地标失效时，核对当前区域 ID、地形文件名和子块坐标。界面报「无法识别当前游戏版本」时，先核对游戏可执行文件和 `GameStates` 特征码在 `.text` 段的匹配情况，再对照 GameHelper2 的变更。入口可读但多个已知区域同时失效时，检查副本读取和地图界面的结构偏移。地标可以显示但整体偏移时，检查地图投影和覆盖层的窗口坐标。 [副本读取与地图投影](../electron/gameRadarMemory.ts) · [覆盖层实现](../electron/gameOverlayProbe.ts)
3. **更新受影响的规则。** 从上表固定的 POE2Radar 提交开始，对比上游新版 `CustomLandmarks.json` 的差异，按实际区域和地形合入增删改。遇到新增区域或区域 ID 变动，先核对 PoE2DB 的 `cn`、`tw` 区域页面，补充名称、区域详情和路线说明，再核对游戏内存中的实际区域 ID。合入时核对并保留仍适用的本地标签、调整和 MIT 声明，更新随数据分发的 `LICENSE.txt` 和本文记录的来源提交。 [规则表](../src/data/storyGuide/map-radar/landmarks.json) · [快照维护](story-guide-content-maintenance-and-editor.md#快照与绑定维护)
4. **进图验证并留档。** 改动 JSON 后重启开发版。在已安装的应用中，可替换资源目录里的 `landmarks.json` 后重启。修改 `electron/` 后按仓库流程重建主进程并重启开发版。回归葛瑞爾林，再验证所有受影响的地图，尽量使用新开的副本。核对出口方向、标签与实际地形，并检查地图平移、缩放及跨屏 DPI 时的对齐。记录游戏版本和区服、采用的上游提交、实测区域 ID、命中的地形键及结果。当前原生地图图标精确对齐、平移缩放和跨屏 DPI 仍待实测。 [开发环境说明](../AGENTS.md)
