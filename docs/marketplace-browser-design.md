# SuperPoE2 集市浏览、页面增强与统一装备仓库设计

> 状态：M0 应用侧、搜索收藏 O0 和实时购买目标监控 O0-O4 已实现；整体待真实站点 smoke test
> 更新日期：2026-08-07
> 适用项目：`D:\sources\superpoe`
> 关联设计：[price-check-design.md](./price-check-design.md)
> 订阅设计：[market-subscription-design.md](./market-subscription-design.md)

> 实现说明：双区服 `WebContentsView`、隔离 market preload、官方 Fetch 校验、统一多来源仓库、侧栏/独立仓库界面、仓库官方搜索、搜索收藏和购买目标监控已接入。公开会话无法越过腾讯登录与 Cloudflare，因此新版 listing DOM Adapter、官方搜索请求快照、Live 重连和收藏恢复仍需在用户 Electron 登录分区中验收。

## 1. 结论

当前 Electron + React 架构可以实现内嵌官方集市、登录态持久化、页面事件捕获、扩展界面和本地装备收藏，不需要 Xiletrade，也不需要新增本地 Web 服务。

推荐方案：

1. 上方工作区增加 `market`（集市）Tab。
2. Electron 主进程使用 `WebContentsView` 加载当前全局区服对应的官方交易网站。
3. 集市网页和 PriceCheck 的 Trade2 API 请求共用同一个 realm persistent session。
4. Cookie 日常使用仍由 Electron Chromium CookieStore 管理；为兼容官方会话 Cookie，主进程额外使用 `safeStorage` 保存按区服隔离的加密凭据快照，renderer 与日志不得读取原文。
5. 页面增强使用隔离 preload + realm DOM Adapter，在 listing 卡片内注入轻量收藏按钮，但不向远程页面暴露 SuperPoE2 主窗口能力。
6. 收藏不是独立数据表，而是装备进入统一仓库的一种来源；市场收藏、PoB 导入、装备界面收藏和游戏内查价共享同一个 `EquipmentLibraryRepository`。
7. 仓库装备保存经过 PoB2 校验的规范化英文 Item Raw；市场来源保存 listing 引用、价格和导入证据。持久化 `LibraryItemSnapshot` 与逐词条 Stat resolution 的旧方案已经作废。

可行性评估：

| 能力 | 可行性 | 主要风险 |
| --- | --- | --- |
| 内嵌官方集市完整网页 | 高 | 原生视图边界和弹窗管理 |
| 登录状态跨重启保存 | 高 | 国服 QQ/WeGame 跳转域名需实测 allowlist |
| 登录态供 PriceCheck 复用 | 高 | 所有请求必须取得同一个 Electron session |
| 返回、前进、刷新、主页 | 高 | 无特殊风险 |
| 捕获装备卡片点击/右键 | 中高 | 官方页面 DOM 更新会使 Adapter 失效 |
| 页面卡片增加收藏按钮 | 中 | 依赖 DOM，需版本检测和自动降级 |
| SuperPoE2 仓库侧栏展示装备 | 高 | 必须取得可信 listing DTO 并进入统一仓库 |
| 拦截并改写网页 Fetch/XHR | 低，不建议 | 脆弱且扩大安全和合规风险 |
| 自动购买、自动私聊 | 不做 | 服务条款和产品边界风险 |

## 2. 产品范围

### 2.1 第一阶段

- 顶部导航增加“集市”。
- 区服统一读取 `AppSettings.defaultRealm`，集市内不维护第二套国服/国际服选择。
- 打开对应区服官方交易首页。
- 提供后退、前进、刷新、停止、主页和在系统浏览器打开。
- 用户在官方网页完成登录后，登录状态跨应用重启保留。
- PriceCheck Search/Fetch 自动复用该登录状态。
- 显示当前区服和登录状态，支持重新登录和按区服注销。
- 支持收藏交易结果装备，在 SuperPoE2 统一装备仓库中查看；“市场收藏”只是来源筛选视图。
- 支持严格识别并保存当前官方搜索，维护名称、备注、目录和排序；现有 URL 书签式实现不视为完成。
- 进入集市工作区并加载官方搜索页后，直接定位到搜索条件区域；通过集市快捷操作提交搜索后，等待结果完成渲染并定位到官方结果列表区域。
- 页面增强失效时，官方网页浏览与 PriceCheck API 仍能独立工作。

### 2.2 后续能力

- 从网页选中装备后打开结构化详情面板。
- 仓库装备加入候选比较列表。
- 将候选装备转换为 PoB Item。
- 代入当前构筑计算 DPS、防御和资源变化。
- 用户主动刷新收藏状态或重新搜索同类装备。
- 将已保存的官方搜索启用为购买目标，通过 Trade2 Live WebSocket 接收新 listing，经突发合并、有限 Fetch、有效性校验和排序后，在游戏机会面板展示少量重点候选；详细方案见 [market-subscription-design.md](./market-subscription-design.md)。

### 2.3 不做

- 不自动购买、自动出价或自动发送私聊。
- 不批量模拟用户操作市场页面。
- 不绕过验证码、限流、登录验证或网站策略。
- 不注入第三方脚本，不允许用户执行任意 JavaScript。
- 不把 Cookie、认证 Header 或完整登录跳转参数传给 renderer。
- 不把网页 DOM 当作 Stat、物品或价格数据的事实来源；DOM Adapter 只提取 listing 引用。
- 不承诺任意官方网页版本都能保持增强功能可用。

## 3. 当前项目审计

### 3.1 可复用能力

| 当前能力 | 位置 | 复用方式 |
| --- | --- | --- |
| `AppSettings.defaultRealm` | `src/engine/appSettings.ts` | 集市与 PriceCheck 的唯一 realm 来源 |
| `BuildRealm` | `src/types/tree.ts` | 复用或别名为 `TradeRealm` |
| 顶部工作区 Tab | `src/components/Toolbar.tsx` | `WorkspaceView` 增加 `market` |
| 主工作区切换 | `src/App.tsx` | active view 变化时显示/隐藏 market view |
| Electron 主窗口 | `electron/main.ts` | 保存窗口引用并挂载 `WebContentsView` |
| contextBridge + IPC | `electron/preload.ts` | 增加窄化 market bridge |
| `app.userData` | `electron/main.ts` | session、收藏文件和 UI 状态 |
| PriceCheck 会话设计 | `price-check-design.md` | 共用 `TradeSessionManager` |

### 3.2 当前缺口

- 当前工作树已经有集市工作区、构筑中心入口、`MarketPanel`、基础导航 IPC 和 `WebContentsView` 生命周期管理，但仍属于未提交的基础实现。
- `MarketViewManager` 已使用 realm persistent partition、allowlist 与基础登录检测，但尚未抽成可供 PriceCheck 共用的 `TradeSessionManager`。
- 远程 view 尚未加载专用 market preload，也没有 DOM Adapter、页面收藏按钮、listing 引用事件或按钮状态回传。
- `tsconfig.electron.json` 仍只 include `electron/*.ts`，无法编译建议的 `electron/trade/`、`electron/market/`、`electron/library/` 和专属 preload。
- 主窗口 `sandbox:false` 是现有技术债；远程网页已经使用更严格的 webPreferences，后续不能退回主窗口 preload 或扩大远程 IPC。
- 当前已有 `TradeApiClient`、官方 reference-data cache、listing validator 和 schema v1 `EquipmentLibraryRepository`；仍缺少 canonical `PobItemBridge` 与 schema v2 迁移。

### 3.3 入口层级

现有顶部 Tab 属于构筑编辑器，而集市是应用级功能。只把 `market` 加入 `WorkspaceView` 虽然改动最小，但用户必须先打开一个构筑。

建议：

1. 第一阶段把“集市”加入当前顶部 Tab，同时在构筑中心增加同名入口。
2. 后续再把工作区导航提到应用壳层，使构筑中心和编辑器都能直接切换集市。

不建议为第一阶段一次性重写整个 App shell；但构筑中心入口应是验收项。

## 4. 总体架构

```text
AppSettings.defaultRealm
          |
          v
Electron main process
  |- MarketViewManager
  |    `- WebContentsView (official trade website)
  |- TradeSessionManager
  |    |- persist:superpoe-trade-cn
  |    `- persist:superpoe-trade-global
  |- MarketNavigationPolicy
  |- MarketEnhancementCoordinator
  |- EquipmentLibraryRepository
  |- PobItemBridge
  |- TradeApiClient
  `- OfficialTradeProvider (PriceCheck)
          |
          | validated IPC / events
          v
SuperPoE2 renderer
  |- Market tab and browser toolbar
  |- login/session indicator
  |- equipment library/details side panel
  `- reports content bounds to main

Official remote page
  `- isolated market preload
       |- realm DOM Adapter
       |- debounced MutationObserver
       |- lightweight favorite button decoration
       |- capture-phase event listener
       `- narrow events to main
```

核心约束：`TradeSessionManager` 是会话唯一所有者，`EquipmentLibraryRepository` 是装备入库数据的唯一所有者，`PobItemBridge` 是 Item 规范化和词缀到官方查询 Stat 的唯一语义路径。Market、认证窗口和 PriceCheck 不得分别创建 session、仓库、装备模型或词缀 matcher。

## 5. 嵌入技术

### 5.1 使用 `WebContentsView`

Electron 43 应使用 `WebContentsView`，由主进程创建并挂到主窗口 `contentView`。它加载顶层网页，不受 `<iframe>` 的 `X-Frame-Options` 嵌入限制。

远程内容建议配置：

```ts
{
  partition: realmPartition,
  preload: marketPreloadPath,
  nodeIntegration: false,
  contextIsolation: true,
  sandbox: true,
  webSecurity: true,
}
```

### 5.2 不采用的方案

| 方案 | 原因 |
| --- | --- |
| `<iframe>` | 跨域嵌入和认证受限，无法安全增强页面 |
| `<webview>` | 需要启用 `webviewTag`，安全面和 IPC 复杂度更高 |
| `BrowserView` | 已被 `WebContentsView` 取代 |
| 仅系统浏览器 | 无法在应用内增强，也无法安全共享系统浏览器 Cookie |
| 抓取并重做官网 | 维护成本和合规风险高，偏离使用官方页面的目标 |

### 5.3 原生视图边界

`WebContentsView` 不在 React DOM 内，React CSS 无法控制它的裁剪和层级。必须实现边界协议：

1. `MarketPanel` 用 `ResizeObserver` 获取网页承载区域相对窗口的边界。
2. IPC 发送 `{ x, y, width, height }`。
3. 主进程校验有限整数、最大尺寸和 sender 后调用 `setBounds()`。
4. 切走 Tab、打开应用模态框、最小化或进入构筑中心时隐藏 view。
5. resize、DPI 与 UI scale 变化时重新同步。

远程 view 不能覆盖顶部导航、设置对话框或确认框。打开 modal 前必须隐藏 view，关闭后再恢复。

## 6. 区服、URL 和赛季

```ts
interface MarketRealmProfile {
  realm: 'cn' | 'global'
  partition: string
  homeUrl: string
  allowedNavigationOrigins: string[]
  allowedAuthOrigins: string[]
  listingAdapter: 'cn' | 'global'
}
```

- profile 是主进程静态配置；renderer 不得提交任意 Base URL 或 partition。
- realm 始终跟随全局 `defaultRealm`。
- 切换时隐藏旧 view，取消旧增强任务，选择新区服 session，并恢复该区服上次安全 URL 或主页。
- 两个 realm 的 Cookie、站点存储、页面历史和最后 URL相互隔离并保留。
- 切换不清除另一 realm 的登录状态和仓库来源。
- 市场来源必须记录 realm，仓库默认可按当前 realm 筛选但不能隐藏其他来源导致误删。

赛季不进入全局设置：

- 官方网页赛季由其 URL/页面状态管理。
- PriceCheck 继续通过对应 realm `/data/leagues` 自动选择当前挑战赛季。
- 收藏从可信 listing DTO 记录 `leagueId`。
- 网页赛季与 PriceCheck 当前赛季不一致时显示差异，不能静默混用。

## 7. 登录态共享

### 7.1 Persistent partition

| Realm | Partition |
| --- | --- |
| 腾讯国服 | `persist:superpoe-trade-cn` |
| 国际服 | `persist:superpoe-trade-global` |

`persist:` partition 由 Chromium 自动持久化长期 Cookie、站点 localStorage、IndexedDB 和缓存到 Electron `userData`。官方可能将 `POESESSID` 设置为进程退出即失效的会话 Cookie，因此主进程还要用 Electron `safeStorage` 加密保存凭据快照，并在加载交易页面前恢复到对应 partition。密文按国服和国际服隔离，Cookie 原文不得进入 renderer 或日志。

### 7.2 登录流程

1. 用户进入集市 Tab。
2. Market view 使用当前 realm partition 打开官方集市。
3. 用户在官方网页主动登录。
4. OAuth/QQ/WeGame 弹窗由主进程按 allowlist 创建受限认证子窗口，并使用同一 partition。
5. `TradeSessionManager` 只检查目标 Cookie 是否存在，并用轻量官方请求验证。
6. renderer 只收到 `anonymous/valid/expired/unknown`。
7. PriceCheck 使用同一 session 的 `session.fetch(..., { credentials: 'include' })`。

如果集市页面无法完成认证跳转，可提供受限独立登录窗口作为 fallback，但仍使用同一 partition，不能建立第三套会话。

```ts
interface TradeSessionState {
  realm: 'cn' | 'global'
  status: 'anonymous' | 'valid' | 'expired' | 'unknown'
  checkedAt?: string
  supportsAnonymousSearch: boolean
}
```

### 7.3 注销

- 只清理当前 realm partition 中官方交易/认证 allowlist 域名的 Cookie 与站点存储。
- 清理前确认，并说明会同时退出内嵌集市与 PriceCheck。
- 不清理另一 realm、收藏或 reference-data 缓存。
- 不提供 Cookie 查看、复制、导入或导出。

## 8. 浏览器界面

集市 Tab 顶部使用紧凑工具栏：

- 后退、前进、刷新/停止、主页图标。
- 只读官方域名与页面标题。
- 当前 realm 和登录状态。
- 登录/重新登录命令。
- 装备仓库侧栏开关，并提供“全部、市场收藏、PoB 导入、装备收藏、查价记录”等来源视图。
- 系统浏览器打开图标。

第一版不提供任意 URL 输入。非官方链接交给系统浏览器。网络、证书、HTTP、认证过期和增强不可用应分别显示，不能统一成“网页打不开”。

## 9. 页面增强

### 9.1 安全边界

远程页面使用专属 `marketPreload`：

- 在隔离世界运行。
- 不用 `contextBridge.exposeInMainWorld` 向官方页面暴露 API。
- 只向主进程发送固定类型事件。
- 主进程校验 sender webContents、当前 origin、realm 和 payload 大小。
- 页面脚本不能调用文件、构筑、更新器、PoB Lua 或任意网络 IPC。

### 9.2 Realm DOM Adapter

```ts
interface MarketPageAdapter {
  matches(url: URL, document: Document): boolean
  getVersionSignal(): string
  scanListingCards(root: ParentNode): MarketDomListingRef[]
  extractListingRef(target: EventTarget): MarketDomListingRef | null
  decorateListing(card: Element, state: DecorationState): () => void
  dispose(): void
}
```

国服和国际服分别实现 Adapter。要求：

- 使用稳定语义属性或 URL，不依赖深层 `nth-child`。
- 处理 SPA 路由变化。
- MutationObserver 合并和节流，禁止每次 mutation 全页扫描。
- 标记注入节点，避免重复注入。
- 无法识别页面时停止增强，只保留官方网页。
- 输出 adapter version 和脱敏失败原因，不记录页面全文。

### 9.3 收藏按钮注入与事件捕获

第一阶段必须在官方 listing 卡片内注入轻量收藏按钮。按钮只显示未收藏、处理中、已收藏和失败状态，不承载目录、备注、装备详情或构筑计算。完整管理界面始终位于 SuperPoE2 React 侧栏。

允许观察 listing 点击、收藏按钮、用户主动右键操作、页面内导航与 SPA route change。默认不阻止官方事件；只有点击 SuperPoE2 注入控件时才阻止传播。按钮点击只发送 `realm + queryId + listingId + sourceUrl`，不能发送从 DOM 抄取的装备属性、价格或卖家数据。

注入要求：

- Adapter 在新增子树上增量扫描，并用稳定标记防止重复注入。
- 样式使用独立前缀或 Shadow DOM，避免污染官网；不注入完整扩展 Sidebar 和全局主题 CSS。页面顶部的官方集市 Logo 由隔离样式替换为 SuperPoE2 图标并保持原比例，仅影响该装饰图片，不改变导航或查询行为。
- 主进程返回成功后才显示已收藏；网络、验证或写盘失败必须恢复为可重试状态。
- 打开或刷新结果页时，由主进程按当前页面 listing ID 返回仓库来源状态，不把完整仓库数据暴露给远程页面。
- Adapter 无法识别新版 DOM 时停止注入并上报版本信号，不能猜测卡片或阻断官网操作。

禁止覆盖页面 `fetch`、XHR 或 WebSocket，禁止截取密码、账号表单、认证参数和私聊文本，禁止自动触发搜索、翻页、私聊或购买。

### 9.4 增强层级

稳定性优先级：

1. SuperPoE2 收藏/装备详情侧栏。
2. 用户主动右键或工具栏命令。
3. 官方 listing 卡片上的小型收藏图标。
4. 深度重排卡片或替换官方控件，不进入第一版。

本地侧栏打开时应缩小远程 view 的 bounds，为侧栏预留真实空间，不能让 React 面板覆盖原生 view。

官方结果卡中的 explicit 词缀保留原始 `P#/S#` DOM 语义，但 webview 显示为本地化的“前缀/后缀 + T级”徽章，并按 T 级着色：T1 红、T2 橙、T3 黄、T4 绿、T5 蓝、T6+ 紫、T0 灰。词缀的 `.d` 取值范围紧随徽章常驻显示，不能依赖官方 hover 才出现。阶级标签必须锚定到各自 `.item-mod` 行，不能沿用官方相对弹层计算、可能偏移一行的绝对位置；左右两侧官方标签统一以当前词缀行为基准，标签、范围与词缀正文垂直居中。每行使用不参与布局的细分隔线收尾，避免增加行高。徽章必须幂等注入，官方 Vue 重渲染、翻译切换和翻页后都要自动补回，且 hover 前后徽章位置不能跳动；不改变查询和词缀解析。

### 9.5 集市筛选双模式

集市筛选使用 `官方搜索 | 集市增强` 两段式开关，两种模式共用同一套官方 Vue 查询状态：

- `官方搜索`：只显示官网原有筛选表单；增强容器保持隐藏。
- 页面内“集市增强”继续打开官网 webview 内的抽屉，复用官方 DOM 与 Vue 控件。
- 官方筛选适配同时兼容旧页面的 `window.app` Vue 根实例和新页面的 `#trade.__vue_app__` Vue 3 挂载实例；下拉当前值优先读取公开 `value`，新版只暴露 `internalValue` 时必须回退到该数组，不能把界面已选中的值误判为空或修改失败。
- 进入“集市增强”工作区时，右侧默认打开 React `MarketFilterPanel`，让用户先选择物品、条件与属性；装备列表是次级界面。
- 右侧快捷栏“筛选”不向 webview 注入侧栏，也不修改官方 `WebContentsView` 的 bounds；由 React `MarketFilterPanel` 在快捷栏原位置独立渲染，官方集市宽度和滚动位置保持不变。
- React 面板通过 `market:get-filter-view` 读取官方查询快照，通过 `market:apply-filter-mutation` 执行选择、取消、文本/开关/下拉、范围、属性启停与删除、属性组新增/切换/启停/删除/范围等修改。桥接只修改官方 Vue 模型与官方控件，不复制、重建或序列化整份查询。
- Electron 与 NSH 共享 `electron/marketFilterAdapter.ts`。官网可能把 `window.app` 暴露为挂载元素，此时从包含交易控件的 `[data-v-app]` 节点读取 Vue 渲染树。选择器优先读取 `modelValue`（包括表示清空的 `null`），旧版读取 `value`。新增属性组后需重新收集组件，按实际组数确认。
- Windows NSH 构建时复用 Electron `MarketStatPickerCatalog` 及 PoB 分级数据，运行时只筛选官网当前可选的 ID。属性分区按筛选结果计数，同一条词缀可同时出现在前缀和后缀；传奇物品区分自身属性与基底固定属性。中文检索保留官网原文和英文别名。作用域未知时显示全部；范围外条件仅在用户主动移除时清理。只为分级明确的显式词缀提供 T 级范围，点击后按 `searchMin`、`searchMax` 回填并同步官网表单。
- Windows NSH 在进入集市或切换区服时先静默读取表单。存在可用控件且没有查价、装备来源或其他面板占用时才默认展开。手动关闭后，刷新网页或定时同步不会重新打开面板。Esc 优先从 T 级返回数值编辑、从候选返回筛选；在筛选列表按 Esc 收起面板。分区快捷按钮从第一页定位，切换分区或执行检索会展开候选。
- NSH 输入关键词停顿 240 毫秒后读取官网候选，回包需匹配区服、当前请求和关键词。选择词缀时保留当前属性组与检索条件，移除操作只针对同组中唯一匹配的行。编辑范围和权重后点击「应用并搜索」，每一步都要收到同一请求的官网快照和完成状态才能继续。
- Windows NSH 的隔离页面脚本合并 150 毫秒内的卡片变更，按当前结果路由同步「本页物品」。手动读取和自动更新共用预览字段白名单及前 100 个可见位置的限制。Rust 再核验上下文、区服、路径、查询码和挂单引用。自动更新不调用 Fetch，不持久化网页预览。
- 面板内部保留 `物品搜索 / 条件筛选 / 属性筛选` 三个页签。物品页提供完整物品搜索、类别/稀有度/交易状态、等级/品质/价格作用域与分页；条件页按官方 `.filter-group` 分组并提供分组内原生控件；属性页支持多属性组、与/非/如果/数量/加权操作符、组范围、单项权重、词缀前后缀分类、T 级与作用域外词缀清理。
- 属性选择器的词缀分类标签必须自动换行并完整显示；前缀、后缀、其他词缀使用可折叠分区，并提供带数量的分区快速导航。输入搜索词或切换分类后，导航仍应定位到对应分区并在需要时自动展开。
- 官方 DOM 中不在固定字段目录里的条件多选项（例如上架时间、出售类型、按账号折叠挂单、Ultimatum Trial Hint）统一通过 picker bridge 暴露，不能用未知字段名静默过滤掉。物品候选必须保留 `item` 元数据（类型、名称、类别与暗金属性），否则按类别/稀有度切换后作用域匹配会变成空列表。
- 暗金属性作用域以 PoB 数据为基线，并合并随应用发布的 `poe2db-unique-catalog.json` 中缺失的新暗金；随机授予的可选项词缀（例如 `Grants a random Lesser Affinity`）需映射到官方同族全部选项 ID，避免选中新暗金后退回全量词缀。读取官方页面缓存的物品/词缀目录时必须校验 `-cacheexpiration`，过期缓存应重新请求而不能永久沿用旧列表。
- 官方 `stats` 目录只给出名称、没有效果文本的词缀（如 `Lesser Menace Affinity`、`Legacy of Quicksilver`）由 `scripts/build_poe2db_named_modifiers.py` 从 PoE2DB 的亲和与法师遗产页面生成离线说明目录 `public/data/poe2db-named-modifiers.json`。选择器按官方名称（含 `Grants` / `获得` 等动词前缀和简繁韩本地化）补全效果说明，说明同时参与关键词搜索，但查询始终保留官方 stat ID 与原始选项值；选项卡片和已选词缀行直接展示说明，不能只依赖 hover。
- 快捷栏“本页物品”列表同样读取 `poe2db-named-modifiers.json`，对官方挂单卡片上的名称型词缀（如苍白王谕的具体亲和、法师之血的 `Legacy of X`）在词缀正文下方直接显示当前界面语言的效果说明。目录包含全部语言的名称别名，因此官方页面语言与界面语言不同仍可匹配；此展示只读本地资源，不修改官方页面卡片或挂单数据。
- `Allocates <被动>` / `配置 <被动>`（涂油、附魔等）和「无根之源」的 `Passives in Radius of <关键天赋>` / `<关键天赋>范围内的天赋可以在…` 统一读取 `public/data/poe2-passive-modifiers.json`。该目录由 `scripts/build_pob_passive_modifiers.ts` 从当前 `tree-web-{version}.json`、PoB `tree.lua` 别名和现有 PoeCharm2 翻译生成，包含所有可引用核心/显著天赋的简繁韩名称与效果，不逐条硬编码被动。快捷栏“本页物品”、属性筛选候选卡片和已选词缀行共用同一解析器，支持英文与国服/繁中/韩文官方文本互换匹配；查询仍保留官方 stat ID 与选项值。
- 属性选择器、物品选择器和分页均使用官方候选项。首次打开时会确保官方交易状态包含“立即购买”；此后定时轮询使用 compact 快照只同步查询状态，选择器打开期间暂停轮询。
- 面板每 2.6 秒读取一次 compact 快照，同步官方表单或其他入口产生的修改；完整的物品/词缀候选只在首次读取、选择器打开或手动刷新时获取。
- compact 快照不得用空候选覆盖上一份已加载列表；官方 Vue 在类别/稀有度变化时会短暂替换物品控件，桥接保留上一份候选直到新控件返回。默认项（全部、任意时间、否等）在官方模型中以空值表示，修改成功的判定必须同时接受官方选中 key 或与选项一致的最新显示值。
- 官方表单在同一帧内同时写入最小值/最大值会丢失一侧，范围桥接必须逐项写入并等待官方刷新后校验；加权属性组的“权重”是单值输入，不能按最小值/最大值范围处理。
- 清除会调用官方清空动作并重新读取官方表单，物品、条件与词缀筛选一并归零；返回会恢复装备列表，搜索会关闭面板并提交当前官方查询。普通轮询、页面加载和弹窗挂起恢复都不能把用户主动返回的装备列表重新切回筛选；只有重新进入工作区或切换区服时才恢复默认增强筛选。
- 关闭集市视图或切换页面时调用 `market:close-filter-overlays` 清理 webview 内仍未关闭的选项层，避免覆盖层残留到下一次浏览。
- `Esc` 在面板内只退出筛选，不退出集市；选项选择器和 T 级下拉优先处理自己的 `Esc`。从游戏浮层临时进入的无边框模式例外：`Esc` 直接最小化主窗口、恢复原生窗口边框，并在保留任务栏按钮的同时把焦点切回游戏窗口。该入口打开集市时按鼠标所在显示器的 `bounds` 水平居中，宽度取显示器的 85%，高度铺满当前显示器并临时置顶覆盖任务栏，避免切换窗口时任务栏弹出；不同显示器与 DPI 缩放分别计算，失焦、恢复边框或退出集市时解除置顶。
- 快照读取或修改失败时显示可重试错误，官方搜索页仍保持可用；右侧面板不再依赖 webview 侧栏 CSS 或 node 搬运。

## 10. Listing 可信化

DOM Adapter 只提取最小引用：

```ts
interface MarketDomListingRef {
  realm: 'cn' | 'global'
  queryId?: string
  listingId?: string
  resultUrl?: string
  visibleFingerprint?: string
}
```

收藏或打开结构化详情时：

1. 主进程校验 URL、query ID 和 listing ID。
2. 使用相同 realm session 调用官方 Trade Fetch。
3. runtime validator 将响应转换为共享 `TradeListingView`，并保留 description、`extended.hashes`、option 和结构化 mod 数据。
4. Market Item Adapter 将 listing 转换为英文 PoB Item Raw，并执行 `new("Item", raw) -> Item:BuildRaw()` 往返校验。
5. 转换成功后写入统一装备仓库；失败时只保存明确标记的 unresolved source，不创建伪完整装备。

Windows NSH 普通收藏区分结果页路由码与 Fetch 所需的 Search ID。网页卡片和原生列表先按当前页面、区服与路由校验引用。只有近期捕获的同服、同赛季搜索精确命中 ID 或解压后的查询条件时，才将对应 Search ID 用于 Fetch；收藏的来源链接仍使用结果页路由。普通查价及「找到更好」使用各自已核验的查询 ID。

不能直接信任 DOM 中的价格、卖家和词缀。页面变化时，最坏结果应是无法解析，而不是收藏错误装备。

## 11. 统一装备仓库

### 11.1 主体与来源

仓库装备是主体，收藏只是来源。市场收藏、PoB 导入、装备界面收藏、手工录入和游戏内查价都进入同一条标准化与去重管线：

```ts
interface EquipmentLibraryEntry {
  schemaVersion: 2
  id: string
  fingerprint: string
  item: {
    format: 'pob2-item'
    raw: string
    pobVersion: string
    gameVersion: string
  }
  sources: EquipmentLibrarySource[]
  folderId?: string
  tags: string[]
  note?: string
  archived: boolean
  createdAt: string
  updatedAt: string
}

type EquipmentLibrarySource =
  | MarketFavoriteSource
  | PobImportSource
  | EquipmentFavoriteSource
  | PriceCheckSource
  | ManualSource
```

来源至少包含稳定幂等键和采集时间：

- `market-favorite`：`realm + listingId`，并保存 league、query、来源 URL、价格和可用状态快照。
- `pob-import`：`buildId + pobItemId`，保存 PoB 原始 item 文本。
- `equipment-favorite`：`buildId + equipmentSetId + itemId`，可附带槽位。
- `price-check`：查价 correlation ID、realm 和原始剪贴板文本引用。
- `manual`：用户显式创建记录。

同一装备可以有多个来源。取消网页收藏只移除对应的 `market-favorite` 来源；取消装备界面收藏只移除对应的 `equipment-favorite` 来源。只要仍有其他来源、目录、标签或备注，就不能删除仓库主体。listing 下架后保留装备和价格快照，仅把来源标记为 `unavailable`。

来源键用于幂等更新，装备 fingerprint 对 `Item:BuildRaw()` 的规范化内容计算。不得使用价格、卖家、构筑 ID、realm 或 Trade Stat ID 生成装备 fingerprint；跨语言来源必须先转换为同一英文 PoB Item，unresolved source 不参与内容去重。

### 11.2 PoB Item 与 Stat ID 边界

仓库不再逐词条保存 `LibraryModifier` 和 `TradeStatResolutionSnapshot`。展示、比较、找相似和查价统一从 canonical PoB2 Item 派生 mod lines；PoB2 `TradeHelpers.findTradeHash()`、`HashStats()`、`stat_descriptions.lua` 和 `TradeSiteStats.lua` 是共享语义实现。

Global 与 CN 的底层 Stat ID/Hash 体系相同，不建立两套装备或 matcher。realm 只决定 API 域名、会话、联赛、价格、本地化显示和目标市场 Stats 可用性校验。Global listing 的英文 description 可以在 hash 校验后直接构建 Raw；CN listing 使用官方 Stat ID 反向定位 PoB2 英文 descriptor。复合、多行、option、负值和区间词条必须通过 fixture 与 `Item.lua` 往返验证，不能靠中文模糊匹配猜测。

listing 的 `extended.hashes` 是导入证据，在 canonical 化完成前必须保留；完成后不进入 canonical item。realm 官方 Stats payload 和运行时 hash 结果是可删除、可重建的缓存，不是仓库业务数据。

### 11.3 存储与视图

存储策略：

- schema v2 迁移期间沿用仓库文件位置并保留最近有效备份；完成迁移后文件名与内部 schema 必须一致。
- 主进程读写，renderer 只调用类型化 CRUD/查询 IPC。
- 临时文件 + flush + 原子替换，保存前做 schema 校验，损坏文件隔离后从备份恢复。
- 来源、目录、备注、标签和单条原始文本均设置大小上限。
- 不保存 Cookie、密码、私聊、完整 HTML、DOM 节点或网页脚本状态。
- 第一版不引入 SQLite；数据量和价格历史需要索引时在 Repository 内部迁移，IPC 与 UI 模型保持不变。

第一版支持按来源、realm、赛季、装备槽、目录和标签过滤，支持备注、归档、打开来源页和用户主动刷新。第一版不做后台轮询或价格变化监控；后续的购买目标监控只消费官方 Live 新 listing 事件，并在用户尝试行动前重新校验 listing，不轮询价格。市场 DTO 不得直接进入构筑模型；所有来源先转换为 canonical PoB2 Item，构筑写入再由统一对象 command 分配 PoB Item ID 和更新槽位引用。

## 12. IPC 边界

```ts
interface MarketBridge {
  activate(bounds: MarketBounds): Promise<MarketViewState>
  deactivate(): Promise<void>
  setBounds(bounds: MarketBounds): Promise<void>
  navigate(command: 'back' | 'forward' | 'reload' | 'stop' | 'home'): Promise<void>
  getState(): Promise<MarketViewState>
  login(): Promise<void>
  logout(): Promise<void>
  upsertLibrarySource(input: LibrarySourceInput): Promise<EquipmentLibraryEntry>
  removeLibrarySource(input: LibrarySourceKey): Promise<void>
  listLibrary(filter?: EquipmentLibraryFilter): Promise<EquipmentLibraryEntry[]>
  updateLibraryMetadata(input: LibraryMetadataPatch): Promise<EquipmentLibraryEntry>
  archiveLibraryEntry(id: string): Promise<void>
  onStateChanged(callback: (state: MarketViewState) => void): () => void
  onListingSelected(callback: (listing: TradeListingView) => void): () => void
  onLibraryChanged(callback: (event: EquipmentLibraryChangedEvent) => void): () => void
}
```

校验要求：

- 只接受 main window sender。
- bounds 是有限整数且位于当前 content bounds 内。
- navigation 只接受枚举，不接受 renderer URL。
- ID、筛选、备注和标签限制长度。
- 远程 preload 使用内部 channel，不能调用主窗口 bridge。
- 错误返回稳定错误码，不返回 Cookie、Header、绝对路径或原始 Electron 错误。

## 13. 导航与安全策略

- `will-navigate` 和 `will-redirect` 每次校验 profile allowlist。
- `setWindowOpenHandler` 对 allowlist 内认证弹窗创建受限子窗口并复用 session。
- 非 allowlist URL 拒绝内嵌；用户明确点击后可交给系统浏览器。
- 禁止 `file:`, `javascript:`, `data:` 和未知 scheme。
- 下载默认拒绝；未来支持官方导出时单独设计确认流程。
- 权限请求默认拒绝摄像头、麦克风、定位、通知、MIDI、USB、串口和剪贴板读取。
- 远程内容必须 `sandbox:true`、`nodeIntegration:false`、`contextIsolation:true`。
- Cookie 不进入 renderer、收藏、日志或崩溃报告。
- URL 日志移除 query、fragment 和认证参数。
- API 请求遵循官方限流；不能用网页请求绕过 Trade API 限流。
- 发布前确认服务条款对嵌入浏览、DOM 增强和 Trade API 的边界。

## 14. 失败与降级

| 故障 | 行为 |
| --- | --- |
| 官方网页加载失败 | 分类显示网络/证书/HTTP 错误，可重试或外部打开 |
| DOM Adapter 不匹配 | 显示增强不可用，官方网页继续工作 |
| listing 无法可信解析 | 不创建错误快照，可保存 `unresolved` 页面书签 |
| Session 过期 | 标记 expired，要求重新登录，PriceCheck 暂停认证请求 |
| 国服认证域名未知 | 阻止导航并记录脱敏诊断，不放宽成任意域名 |
| view 遮挡 modal/其他 Tab | 视为实现缺陷，deactivate 必须先隐藏 view |
| PriceCheck 限流 | 显示倒计时，不通过网页绕过 |
| 收藏文件损坏 | 保留损坏副本并从最近有效备份恢复，不静默清空 |

## 15. 建议目录

```text
electron/
  trade/
    realmProfiles.ts
    sessionManager.ts
    apiClient.ts
  market/
    marketViewManager.ts
    navigationPolicy.ts
    enhancementCoordinator.ts
    ipc.ts
    marketPreload.ts
    adapters/
      globalAdapter.ts
      cnAdapter.ts
  library/
    equipmentLibraryRepository.ts
    equipmentLibraryValidator.ts
    equipmentFingerprint.ts
    sourceIngestion.ts
  priceCheck/
    officialTradeProvider.ts
    coordinator.ts

src/components/market/
  MarketPanel.tsx
  MarketToolbar.tsx
  EquipmentLibraryPanel.tsx
  MarketListingDetail.tsx

src/trade/
  itemTextParser.ts
  tradeStatResolver.ts
  queryBuilder.ts

src/types/
  equipmentLibrary.ts
  trade.ts
```

`sessionManager` 和 `apiClient` 放在共享 `electron/trade/`，不能归属 `market/` 或 `priceCheck/`。纯函数 parser、resolver、query builder 放在 renderer 与主进程都可测试的共享领域目录，但官方 catalog 加载、网络和仓库写入仍由主进程协调。

## 16. 实施阶段

### Phase 0：真实站点验证

- 双区服首页、交易页、登录页和完整重定向链。
- 国服 QQ/WeGame 弹窗与必要 origin。
- realm partition 跨重启恢复。
- 同一 session 的 Search/Fetch 闭环。
- listing 卡片可稳定取得的 listing ID、query ID 和 URL。
- 官方 Fetch listing 的词缀 hash、source、固定选项和多行 Stat 映射。
- SPA 路由、无限列表和 DOM 更新方式。
- 服务条款与 User-Agent 要求。

完成标准：两个区服各完成一次网页登录；重启后状态恢复；国服登录态能直接支持 PriceCheck Search。

### Phase 1：安全浏览器

- `WebContentsView` manager。
- 顶部集市 Tab 和构筑中心入口。
- realm 切换、导航栏、加载和错误状态。
- allowlist、弹窗、权限和下载策略。
- bounds、modal、DPI 和 UI scale 生命周期。

完成标准：无页面增强时，双区服官方集市稳定浏览且不遮挡应用 UI。

### Phase 2：共享登录态

- 共享 `TradeSessionManager`。
- session 状态、重新登录和注销。
- PriceCheck `TradeApiClient` 复用 session。
- Cookie 不出主进程的安全测试。

完成标准：集市登录一次后 PriceCheck 无需再次登录，realm 切换和注销正确。

### Phase 3：页面收藏与统一装备仓库 MVP

- 双区服 DOM Adapter 提取最小 listing 引用。
- listing 卡片注入轻量收藏按钮，并实现 pending/active/error 状态回传。
- 官方 Fetch 解析为 `TradeListingView`。
- `EquipmentLibraryRepository`、来源联合类型、原子保存和损坏恢复。
- 市场收藏、PoB 导入、装备界面收藏和 PriceCheck 共用入库管线。
- 仓库侧栏、来源筛选、取消来源、来源页、备注、目录和标签。

完成标准：同一装备可保留多个来源；取消单一收藏来源不误删仓库主体；Adapter 失效时不会收藏错误装备，官网和 PriceCheck 仍正常。

### Phase 4：搜索收藏可用化

- 严格解析当前双区服官方搜索页并生成 canonical URL。
- 保存 leagueId、searchCode、查询能力等级和可用的 validated query snapshot。
- 使用项目内 modal 保存名称、备注、目录和是否开始监控，不再使用 `window.prompt()`。
- 补齐重复检测、用当前搜索更新、目录/卡片排序、删除和失效恢复。
- 与购买目标的连接生命周期原子协调；完整实现与验收见订阅设计 Phase O0。

完成标准：搜索收藏不再只是 URL 书签，可以稳定去重、更新、跨重启打开，并能作为 Live 购买目标的可信输入；搜索码失效时可自动恢复或明确引导人工更新。

### Phase 5：构筑联动

- 页面卡片收藏标记与仓库详情侧栏。
- 仓库装备通过 Adapter 转为 PoB Item。
- 与当前装备对比并调用 PoB 计算。

完成标准：候选价格、装备快照和构筑收益均能追溯到 realm、league、官方来源和计算条件。

## 17. 测试

单元测试：

- realm profile、URL allowlist 和 bounds validator。
- 严格搜索 URL parser、canonical URL、重复检测、query hash 和 code-only 降级。
- 搜索收藏 schema 迁移、目录/卡片排序、条件更新、搜索码恢复和原子回滚。
- session 状态机，测试数据不包含 Cookie value。
- equipment-library schema、来源幂等、迁移、原子保存和损坏恢复。
- 同一装备来自市场收藏、PoB 导入和装备界面收藏时保留多来源且不重复创建。
- 移除一个来源不误删其他来源、目录、标签和备注。
- Global/CN listing 到同一 canonical Raw、固定 option、复合/多行/负值/区间词条和目标 realm catalog 校验。
- 双区服 adapter fixtures。
- listing reference 到 `TradeListingView` 的 validator。

Electron 集成测试：

- view 创建、显示、隐藏、resize 和销毁。
- Tab、modal、最小化和主窗口关闭时不残留 webContents。
- popup、redirect、permission 和 download policy。
- realm partition 隔离与跨重启恢复。
- Search POST body 观察的 URL/webContents/league/时间窗约束，不记录 Cookie、Header 或认证请求。
- 保存当前搜索、定位重复、用当前搜索更新和删除活动搜索的 IPC 闭环。
- 远程 preload 无法调用主窗口能力。

手工回归：

- 1024x720、1440x960、高 DPI 和所有 UI scale。
- 双区服登录、注销、切换和重启。
- 搜索、分页、详情、私聊按钮和返回导航。
- 双区服有效搜索收藏、非搜索页拒绝、重复定位、条件更新、目录拖拽和失效搜索恢复。
- 页面增强启用、失效和关闭。
- 收藏后刷新页面、按钮状态恢复、listing 下架和赛季切换。
- 集市登录后直接执行一次 PriceCheck Search + Fetch。

## 18. 需要确认的产品决策

建议默认值：

1. **入口**：集市同时出现在编辑器顶部 Tab 和构筑中心；以后再上移为应用级固定导航。
2. **仓库语义**：装备仓库是唯一主体；市场收藏、PoB 导入、装备界面收藏和查价记录只是来源。价格是市场来源的时间点快照，不做后台监控；由用户主动刷新。
3. **注入深度**：第一版在 listing 卡片增加收藏图标和右键操作，详细界面放 SuperPoE2 仓库侧栏，不重排官网。
4. **登录**：国服无 session 时要求登录；国际服允许匿名浏览和查价，同时提供可选登录。
5. **外部链接**：非官方交易/认证域名全部交给系统浏览器，不允许应用内任意上网。
6. **卖家数据**：不持久化账号名和私聊文本，只保存价格、在线状态快照和官方来源。
