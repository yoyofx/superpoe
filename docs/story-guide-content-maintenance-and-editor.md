# 剧情指引内容维护与编辑器

> 状态：剧情竞速页面、路线地图、资源库、区域参考快照、维护脚本和内置编辑器已于 2026-12-19 下线，仓库内置资源与本机用户资源库均已移除，不再随应用提供。故事开荒计时、章节分段与独立「竞速统计」页面继续保留，见 [计时与竞速统计](timer-modes-and-campaign-design.md)。地图雷达仍在「游戏浮层」中提供，维护见 [地图雷达维护](story-guide-map-radar-maintenance.md)。以下内容仅作为历史实现记录，文中列出的已删除文件不再存在。

## 当前实现

主窗口「剧情指引」位于「交易中心」下方，直接显示第一章，使用章节与路线、地图、详情三栏布局。内置章节、地图、媒体随应用打包，用户编辑内容则统一保存到 Electron 用户数据目录。现有五份章节共 92 个节点，均已绑定真实游戏区域 ID。

SuperPoE 使用原生 React 页面。原始节点 ID、地图引用、坐标、常规说明、步骤和奖励已保留；随包数据已移除赛季任务、赛季奖励及攻略中的赛季玩法说明。可选赛季字段仍兼容资源包。没有通关打勾或持久化剧情进度，编辑器集成在同一页面。

目前 `act5` 是「间章」，不能当作游戏未来的第五章覆盖。未来真实第五、六章应使用独立唯一 ID。

## 剧情内容上游

`LiazR/Poe2Storyguide` 是剧情内容、地图和媒体的上游。维护时可查阅上游提交记录，核对章节路线、节点说明、奖励和地图素材的变更。 [上游仓库](https://github.com/LiazR/Poe2Storyguide) · [上游提交记录](https://github.com/LiazR/Poe2Storyguide/commits/)

本地只读参考 `D:/sources/Poe2Storyguide` 的 `origin` 指向 `yoyofx/Poe2Storyguide`，这是上游的 fork。内置剧情库最初导入时使用的提交尚未确认。 [参考 fork](https://github.com/yoyofx/Poe2Storyguide)

## 文件位置

| 文件或目录 | 用途 |
| --- | --- |
| `src/data/storyGuide/library.json` | 内置完整资源库：章节、节点、路线和内嵌图片 |
| `src/data/storyGuide/area-snapshot.json` | 核验过的 PoE2DB 区域 ID、两服名称和来源；详细区域描述目前仍以来源页为准 |
| `src/data/storyGuide/bindings.json` | 开发维护用的 `node_N` 与区域 ID 对照表；运行时、用户库和导出文件不依赖它 |
| `scripts/story-guide-snapshot.mjs` | 更新快照、填补绑定与名称 |
| `src/engine/storyGuide.ts` | 导入解析、语义校验、路线、区域匹配、导出 |
| `src/engine/storyGuideAssets.ts` | 本地资源路径规范化 |
| `src/engine/storyGuidePackage.ts` | 统一资源库格式和校验，兼容旧资源包 |
| `electron/storyGuideStore.ts` | Electron 数据目录中的资源库读写与大小限制 |
| `src/components/story/StoryGuidePage.tsx` | 阅读页面与编辑器 |

## 用户资源库与资源包

编辑器修改会在短暂防抖后自动保存，也可以点击「保存资源」立即保存。内置库与用户库格式相同，分别存放：

```text
项目内置：<项目根目录>/src/data/storyGuide/library.json
用户保存：<Electron userData>/story-guide/library.json
Windows 默认用户保存：%APPDATA%\SuperPoE2\story-guide\library.json
```

项目内置、用户保存和导出使用同一个 `superpoe-story-guide-library` JSON 格式。打开剧情竞速时优先加载用户库；没有用户库才加载内置库。初次浏览不创建用户库，第一次编辑保存才会创建。地图、节点封面、步骤、攻略图和兼容的赛季图片直接内嵌为 data URL，不需要旁挂图片目录。程序更新和用户编辑不互相覆盖。

「导出资源包」默认生成 `library.json`，和内置库及用户库可以直接互换。导出文件可以直接作为新的内置库，无需转换。旧 `.spoe-story` 仍可导入，其外层格式会归一为 `library.json`。不接受依赖磁盘路径或网络地址的图片引用。导入确认后，只有新库写入成功才替换当前页面内容。

「重新加载数据」优先重新读取用户资源库；没有用户资源库时才重新读取内置库。导入始终要求确认，重新加载仅在存在未保存修改时要求确认。文件限制为 96 MB，单张图片限制为 16 MB。支持 PNG、JPG、WebP、GIF 和 AVIF。

### `library.json` 格式（版本 1）

| 层级 | 字段 | 含义 |
| --- | --- | --- |
| 根对象 | `format`, `schemaVersion` | 固定为 `"superpoe-story-guide-library"` 和数字 `1` |
| 根对象 | `contentVersion`, `updatedAt` | 内容版本字符串、更新时间字符串（程序写入 ISO 8601） |
| 根对象 | `chapters` | 非空章节数组；数组顺序即页面章节顺序 |
| 章节 | `id`, `title`, `flowOrder`, `maps`, `nodes` | 唯一章节 ID、标题、主线节点 ID 顺序、地图列表、节点列表 |
| 地图 | `id`, `title`, `image` | 章内唯一地图 ID、标题、必填的内嵌图片 |
| 节点 | `id`, `mapId`, `title`, `description`, `x`, `y`, `next` | 章内唯一节点 ID、同章地图 ID、标题、攻略正文、0–100 的百分比坐标、后继节点 ID 或 `null` |
| 节点（可选） | `areaId`, `names`, `coverImage`, `steps`, `images` | 用于日志匹配的区域 ID、两服名称、封面图、攻略步骤、攻略图列表 |

`flowOrder` 至少包含一个节点，主线节点的 `next` 必须指向列表中的下一项，最后一项为 `null`。未绑定的节点仍可手动浏览，但不能通过游戏日志自动定位。`names` 如填写，包含 `international` 和 `chinese` 两个字符串；步骤使用 `title`，可选 `body`、`image`；攻略图使用 `url`，可选 `caption`。旧库中的可选赛季任务 `seasonQuests` 仍兼容。

图片直接写在 `maps[].image`、`nodes[].coverImage`、`nodes[].steps[].image`、`nodes[].images[].url` 或 `seasonQuests[].steps[].image` 中，格式如 `data:image/png;base64,<完整图片内容>`。影像大小限制按解码后的单张图片计算，资源库大小限制按整个 JSON 文件计算。库文件不引用磁盘绝对路径、相对路径或网络 URL，不需要另外传 `assets` 目录。

## PoE2DB 区域详细内容

PoE2DB 区域页面除了名称和区域 ID，还会提供区域等级、传送点、首领、任务、兴趣点和路线说明。剧情向导维护可以使用这些字段补充节点的 `description`、`hint`、`rewards` 和步骤内容。以 [葛瑞爾林](https://poe2db.tw/cn/The_Grelwood) 为例，页面说明了摄魂之树、赤谷方向、可选首领及任务关联。

`area-snapshot.json` 当前只记录 `areaId`、`names` 和 `source`，用于稳定匹配和双服名称核对。详细文字仍需打开 `source` 页面核验，不能把页面标题或攻略顺序直接当作游戏区域 ID。新增或修改节点时，应保留 `cn`、`tw` 页面来源，并在内容变更记录中注明核对时间。

地图雷达使用的地形文件、子块坐标和地标位置属于另一套数据，维护规则见 [地图雷达维护](story-guide-map-radar-maintenance.md#poe2db-区域详细说明)。

## ID 与名称

`node.id` 是稳定内容标识，原有 `node_1` 等 ID 不随改名或顺序调整而改变。`mapId` 引用同章 `maps[].id`，不是游戏区域 ID。`areaId` 必须使用日志和 PoE2DB 的真实区域 ID，区分大小写，不能从标题或顺序猜测。

第四章 `node_3` 对应 `G4_2_2`（Journey’s End），`node_4` 对应 `G4_1_1`（Isle of Kin）。第二章 `node_3` 与 `node_7` 都对应 `G2_3`，保留这两次访问。自动定位先按 `flowOrder` 匹配，再按节点数组查找支线，因此重复区域优先主线首次出现的节点。

`bindings.json` 是维护脚本的输入，不是运行时索引。每个章节 ID 对应一组区域 ID，按稳定节点 ID `node_N` 的数字部分取第 `N` 项。例如 `act4` 的第 4 项 `G4_1_1` 对应 `node_4`（亲眷岛），与节点在 `nodes` 数组中的位置和主线路线顺序无关。脚本 `--apply` 用核验结果补齐内置库节点缺失的 `areaId` 和名称；发现已有区域 ID 冲突时会报错。游戏日志进入 `G4_1_1` 时，页面匹配的是当前加载的 `library.json` 中的 `node.areaId`。只修改 `bindings.json` 不会改变页面定位，也不需要将它随导出包分发。

`names.international` 为国际服中文名称（目前来自 PoE2DB 繁中），`names.chinese` 为国服简中名称，不是英文与中文的区分。缺失时回退到原始 `title`。补名称不会覆盖原攻略标题。

## 页面内编辑

1. 选择章节后点击「编辑内容」。编辑期间暂停自动跟随，便于拖动与定位。
2. 编辑模式下点击左侧章节标题可进入当前章节设置；选择地图栏中的地图也会进入同一编辑器并定位当前地图。阅读模式下这些控件仍只负责切换内容。
3. 「添加章节」会创建一个带初始地图和起始节点的新章节，加入当前草稿后可继续修改标题、ID、地图和节点。需要随程序发布时，导出完整资源库作为内置库。
4. 「删除当前章节」会要求确认，删除当前用户资源库中的章节并自动切换到相邻章节；至少保留一个章节。内置章节源码不会被删除。
5. 地图编辑支持修改标题、选择本地图片、即时预览、添加地图及移除未被节点使用的地图。选择的本地栅格图片直接内嵌，无需填写路径；节点图片使用相同流程。
6. 点击节点编辑，可直接拖动或输入 0–100 百分比坐标。地图显示十等分网格；方向键微调 0.1，Shift 加方向键调整 1。
7. 维护标题、两服名称、区域 ID、地图、说明、提示、奖励、标签、赛季奖励、封面、步骤与图片。区域 ID 提供快照候选，可填充已知名称。
8. 主线加入和排序同步更新 `flowOrder` 与主线 `next`。支线单独指定后继。新增为支线；复制保留内容，但清空区域 ID 与后继，避免误用日志绑定。
9. 资源库和资源包替代旧的单章节 JSON 交互。编辑器不再显示「导入章节」或「导出完整章节」入口；旧的 `parseStoryChapter` 仍作为底层章节校验能力保留。
10. 发布默认内容时只提交确认用于发布的资源库，不提交整个用户目录。

草稿默认在修改后自动写入用户数据目录，切换页面或重启应用后仍可恢复；只有保存失败时才会留在当前进程内存中并显示错误。页面不会直接写源码目录。

删除节点会移除主线引用、修复主线后继，将指向该节点的支线衔接到其后继，并避免修复产生自身循环。校验通过仍需人工确认攻略路线符合游戏。

## 游戏截图与 AI 草稿

在编辑器中直接选择游戏截图。保存和导出时图片随 `library.json` 一起保留，原截图文件移动或删除不影响资源库。

让 AI 根据 PoE2DB 生成草稿时，要求保留现有 `node.id`、`mapId` 和未知元数据；新增 ID 不得重复。每张地图需要 `id/title/image`，每个节点需要 `id/mapId/title/description/x/y/next`，结尾 `next` 为 `null`。`flowOrder` 是节点 ID 数组，主线 `next` 必须与其后继一致。真实 `areaId` 无法确认时留空，不编造。坐标先粗略定位，再导入编辑器拖动校正；常规奖励、步骤与支线保留，不添加赛季任务、赛季奖励或赛季玩法说明。

资源包导入会替换当前全部剧情资源，限制 96 MB，不能包含重复章节 ID。图片会作为内嵌资源放入资源包，不要求接收方重新复制图片文件。

地址参数 `debug=1`（也支持 hash 查询参数）开启坐标调试：点击地图显示红标，并在控制台输出一位小数坐标，不修改节点。`edit=1` 可直接进入编辑状态。

## 快照与绑定维护

日常运行完全使用本地快照。维护时在项目根目录执行：

```powershell
node scripts/story-guide-snapshot.mjs
node scripts/story-guide-snapshot.mjs --apply
```

默认仅获取绑定表中尚未收录的区域；`--apply` 在全部绑定都有核验记录后补齐章节缺失的 `areaId` 与名称，保留人工内容。已有区域 ID 与绑定表冲突会报错，应核对后人工处理。绑定数组按稳定 `node_N` 的数字部分对应，而非 `nodes` 数组的位置。

```powershell
node scripts/story-guide-snapshot.mjs --refresh
```

`--refresh` 重新核验全部区域。脚本利用 PoB `WorldAreas.lua` 基础名称生成 PoE2DB cn/tw 地址，并要求页面包含精确区域 ID 的标题证据。它当前写入区域 ID、两服名称和来源 URL，不抓取区域正文。网络失败保留旧记录，因此命令结束不代表每条均刷新成功，需看输出及差异。新区域还需确认 PoB 数据已有对应项。需要同步详细描述时，应在独立内容管线中按来源页面、语言和抓取时间保存，避免改变区域匹配逻辑。

## 地图雷达

剧情竞速的地图雷达维护文档记录了 GameHelper2 的 `GameStates` 特征码和地址计算、地标及记录点的数据来源，以及游戏更新后的排查与回归步骤。 [内存读取与特征码](story-guide-map-radar-maintenance.md#内存读取与-gamestates-特征码) · [地标规则](story-guide-map-radar-maintenance.md#地标规则) · [记录点](story-guide-map-radar-maintenance.md#记录点) · [更新后的维护流程](story-guide-map-radar-maintenance.md#游戏更新后的维护流程)

## 日志跟随与计时器

Electron 复用现有日志解析器，通过 `story-guide:area-changed` 独立广播；页面订阅 `pob2StoryGuide.onAreaChanged`，通过 `getCurrentArea` 获取最近区域。无需启动剧情计时器，不写计时或通关状态。

已知区域切换对应章节、地图和节点并高亮；未知 ID 忽略，保留上一次有效位置。剧情竞速页顶部的「自动跟随」开关显示启用状态、跟随状态及最近识别区域。关闭后可手动浏览，编辑期间会暂停跟随。暂停或关闭时仍会识别区域。较旧时间戳事件忽略。计时器模式、暂停、章节计时、重置与 SQLite 统计继续由原计时器管理。

剧情页的开荒统计由独立的 `story-guide:campaign-statistics` 接口提供。助手可以根据当前加载的资源库和已识别区域解释下一目标，也可以读取章节用时和历史成绩。区域匹配以日志事件和 `areaId` 为依据，统计以故事开荒的分段记录为依据。见 [计时统计口径](timer-modes-and-campaign-design.md#统计边界)。

## 新增未来章节

1. 在编辑器添加章节，使用不与间章冲突的唯一 ID。
2. 选择本地地图及媒体，完成路线和攻略。
3. 导出完整 `library.json` 作为新内置库；章节顺序以 `chapters` 数组为准。
4. 核实区域 ID、两服名称、路线和奖励；使用维护脚本时增加稳定节点绑定。
5. 更新回归测试中的章节和节点数量断言，运行验证并实际打开新章节。

常规新增章节只涉及资源库内容，无需修改页面路由或新增章节专属组件。

## 验证

页面顶部的“重新加载数据”会优先重新读取用户数据目录中的资源库，成功后替换所有章节；没有用户资源库时才绕过缓存读取内置 `library.json`。它会尽量保留仍存在的当前章节、节点及地图。有未保存的修改时先确认；读取或解析失败则保留全部现有内容和草稿。该按钮不下载新版本，也不导入外部资源包。

地图操作：按住鼠标左键拖动背景可平移地图，滚轮以鼠标所在位置为中心缩放（100%–250%）；顶部加减按钮以视口中心缩放，百分比按钮恢复 100%。地图未超出视口的方向不产生多余位移。缩放不会触发选中节点的自动定位；手动选择其他区域或日志跟随切换区域时，仍会把节点移入视野。拖动后的松手不会误选节点。

编辑模式中，拖动节点只修改该节点的百分比坐标，拖动背景仍用于平移；节点也支持方向键微调，Shift 加大步长。鼠标取消或窗口失焦时停止拖动，不提交未完成的坐标修改。测量模式单击取坐标，拖动不产生测量标记。

```powershell
npx vitest run --config vitest.client.config.ts src/engine/storyGuide.test.ts src/engine/storyGuidePackage.test.ts
npm run build
npm run build:electron:main
powershell -ExecutionPolicy Bypass -File scripts/restart-dev.ps1
```

测试覆盖嵌套导入、元数据往返、无效导出拦截、路线排序和删除修复、精确区域匹配、本地路径限制，以及所有随包章节、绑定和图片引用。桌面检查另行确认地图比例、拖动、图片查看、导入导出及真实日志事件。
