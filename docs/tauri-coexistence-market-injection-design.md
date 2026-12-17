# SuperPoE2 Tauri 并存与交易中心注入设计

> 状态：设计阶段，未启动 Tauri 实现
>
> 更新日期：2026-08-27
>
> 关联设计：[集市浏览、页面增强与统一装备仓库](./marketplace-browser-design.md)、[查价器设计](./price-check-design.md)、[本地持久化](./persistent-storage-design.md)、[PoB Lua 运行时](./pob-lua-runtime.md)

## 1. 结论

SuperPoE2 可以让 Electron 与 Tauri 并存，但不能将其理解为“两个壳运行同一套完整功能”。正确路线是：

1. **Electron 继续作为完整游戏伴侣版**，保持内嵌集市、游戏内查价、找更好、装备试穿、市场监控、机会浮层、全局快捷键和现有 LuaJIT sidecar 的完整能力。
2. **Tauri 先作为轻量工作台和技术验证版**，复用 React、领域模型、构筑/装备编辑、文件操作和部分 PoB 能力；交易中心只在通过真实站点 PoC 后才进入范围。
3. 两端共同遵循同一份领域类型、`.spoe` 文件格式、装备仓库 schema 和桌面能力接口；桌面后端实现、会话存储、窗口实现和打包更新分别维护。
4. Tauri 中的官方集市页面可以执行受控页面注入，但它不是 Electron `WebContentsView + preload` 的逐行移植。它必须作为**不可信远程页面**运行，远程脚本不得直接调用文件、系统、凭据、Lua 或任意 Rust command。

本路线的价值是用有限范围验证 Tauri 的体积、启动速度、WebView2 兼容性和 Rust 桌面层，而不是在 Electron 仍承担完整产品能力时冒险做一次全量替换。

## 2. 当前实现基线

### 2.1 现有桌面能力

当前 Electron 主进程约有 89 个 request/response IPC handler 和 11 个事件型 IPC；preload 对 renderer 暴露约 78 个调用。它们不是同等规模的独立功能，但说明应用的桌面层已是主要产品层，而不只是窗口外壳。

| 领域 | 当前 Electron 责任 | 当前位置 |
| --- | --- | --- |
| 主窗口和应用生命周期 | 窗口、DPI、协议、菜单、单实例、退出 | `electron/main.ts` |
| 原生文件 | `.spoe` 打开/保存、备份、游戏 BuildPlanner 文件 | `electron/main.ts` |
| 交易中心 | 双区服 `WebContentsView`、导航、登录、页面增强、官方请求 | `electron/marketView.ts` |
| 交易数据 | 装备仓库、搜索收藏、监控、凭据、引用数据缓存 | `electron/*Repository.ts`、`electron/trade*` |
| 游戏内工具 | 全局热键、剪贴板、游戏窗口检测、查价窗口、置顶详情 | `electron/gameWindowService.ts`、`electron/priceCheck/` |
| 独立工作窗口 | 查价、找更好、装备试穿 | `electron/priceCheck/`、`electron/findBetterWindow.ts`、`electron/equipmentTryOnWindow.ts` |
| PoB 运行时 | LuaJIT sidecar 生命周期、请求编排 | `electron/pobLuaService.ts` |
| 系统能力 | 剪贴板、外部链接、默认文件关联、管理员重启、更新 | `electron/main.ts`、`electron/updater.ts` |

### 2.2 交易中心的真实实现

Electron 交易中心不是一个普通 iframe：

```text
React MarketPanel
       │ bounds / navigation / state IPC
       v
MarketViewManager
       │
       ├─ CN WebContentsView + persistent session
       └─ Global WebContentsView + persistent session
                │
                ├─ marketPreload：DOM Adapter、收藏按钮、页面事件
                ├─ 官方页面登录 Cookie
                └─ session.fetch：官方 Search / Fetch / Stats / League API
```

当前 `MarketViewManager` 的职责包括：

- 使用 `WebContentsView` 挂载和隐藏远程页面，避免被 React modal 遮挡。
- 国服和国际服各自使用 persistent partition，并复用同一 realm 的登录会话。
- 通过隔离 preload 在官方 listing 页面插入轻量操作，并把最小 listing reference 发回主进程。
- 主进程使用该 realm 的会话向官方接口请求可信 listing DTO、Stats、League 和 Search 结果。
- 观察官方搜索 POST 请求，保存有限时效的查询快照，供搜索收藏和监控使用。
- 对导航、弹窗、权限和外部链接执行 allowlist 策略。

因此 Tauri 迁移重点不在 React `MarketPanel`，而在远程 WebView、会话、注入、可信消息、官方请求和窗口叠放的完整闭环。

## 3. 产品定位与版本边界

### 3.1 发布物

| 发布物 | 名称建议 | 定位 | 必须能力 | 不承诺能力 |
| --- | --- | --- | --- | --- |
| Electron | SuperPoE2 完整版 | 游戏伴侣 | 现有全部能力 | 无 |
| Tauri | SuperPoE2 轻量版 | 构筑与装备工作台 | 构筑编辑、装备仓库、`.spoe`、基础计算、外部集市跳转 | 初期不承诺内嵌集市、游戏内热键、监控浮层 |
| Tauri PoC | 内部验证包 | 技术可行性 | 交易中心单 realm、登录、注入、收藏最小闭环 | 任何正式用户承诺 |

Tauri 只有在逐项通过验收后才增加功能标签；不能因为 Electron 已有某能力，就假设 Tauri 版也具备它。

### 3.2 不做

- 不让两个程序同时写同一个用户数据目录。
- 不让官方网页取得通用 Tauri invoke 权限。
- 不在远程网页中执行用户提供的任意 JavaScript。
- 不通过页面注入绕过官方接口限流、验证码、登录或服务规则。
- 不在 PoC 阶段重写 PoB 计算语义、装备对象或交易查询领域模型。
- 不做自动购买、自动私聊或模拟批量用户操作。

## 4. 总体架构

### 4.1 分层目标

```text
                         ┌──────────────────────────────────────┐
                         │  共享 TypeScript 领域层               │
                         │  构筑对象 / 装备对象 / 查询模型 / UI   │
                         └──────────────────┬───────────────────┘
                                            │
                         ┌──────────────────v───────────────────┐
                         │  DesktopBridge（平台无关接口）        │
                         └───────────────┬───────────────┬──────┘
                                         │               │
                  ┌──────────────────────v──┐    ┌───────v────────────────────┐
                  │ ElectronBridge           │    │ TauriBridge                 │
                  │ TypeScript 主进程        │    │ Rust command / plugin       │
                  │ 完整能力                 │    │ 已验收能力的子集            │
                  └──────────────┬──────────┘    └─────────────┬───────────────┘
                                 │                              │
                  ┌──────────────v──────────┐     ┌─────────────v──────────────┐
                  │ Chromium / Node / LuaJIT │     │ WebView2 / Rust / sidecar  │
                  └─────────────────────────┘     └────────────────────────────┘
```

共享层不得引用：

- `electron` 包、`ipcRenderer`、`contextBridge`。
- `window.pob2Market`、`window.superpoePriceCheck` 等 Electron 全局对象。
- Rust command 名称、Tauri plugin API 或 WebView2 专有类型。

这些依赖必须下沉到 bridge adapter。

### 4.2 推荐目录演进

```text
src/
  desktop/
    DesktopBridge.ts          # 共享接口与 capability 类型
    bridge.ts                 # 当前平台 bridge 选择
    capabilities.ts           # UI 功能门控
  domain/
    build/
    equipment/
    market/
  components/
    ...                       # 只依赖 DesktopBridge

electron/
  bridge/
    electronDesktopBridge.ts
  marketView.ts               # 保持现有完整实现
  ...

src-tauri/
  src/
    lib.rs
    commands/
    storage/
    sidecar/
    market/
      webview.rs
      navigation.rs
      bridge.rs
      session.rs
      api.rs
      injection.rs
```

`src-tauri/` 为 Tauri 默认 Rust 根目录；具体路径在正式初始化项目时确认。Tauri 的 Rust 后端不得直接复制 Electron 文件，而应实现同一份领域契约。

## 5. DesktopBridge 契约

### 5.1 能力优先，而不是平台判断

界面不得写：

```ts
if (window.pob2Market) { /* Electron 特例 */ }
```

改为根据能力显示入口：

```ts
interface DesktopCapabilities {
  nativeFiles: boolean
  pobCalculation: boolean
  embeddedMarket: boolean
  marketInjection: boolean
  gameClipboard: boolean
  globalHotkey: boolean
  gameWindowDetection: boolean
  alwaysOnTopWindows: boolean
  marketMonitoring: boolean
  nativeUpdater: boolean
}
```

示例：Tauri 轻量版可令 `embeddedMarket=false`，市场入口改为“在浏览器打开”；当 Tauri PoC 通过后，才将 `embeddedMarket` 和 `marketInjection` 打开。功能门控不能用 User-Agent 或打包名称猜测。

### 5.2 最小接口分组

```ts
interface DesktopBridge {
  capabilities(): Promise<DesktopCapabilities>
  files: BuildFileBridge
  storage: AppStorageBridge
  pob: PobRuntimeBridge
  shell: ShellBridge
  windows?: AuxiliaryWindowBridge
  market?: MarketBridge
  gameTools?: GameToolsBridge
  updater?: UpdaterBridge
}

interface MarketBridge {
  activate(bounds: MarketBounds): Promise<void>
  deactivate(): Promise<void>
  navigate(command: MarketNavigationCommand): Promise<void>
  login(): Promise<void>
  getState(): Promise<MarketViewState>
  collectListing(reference: MarketDomListingRef): Promise<EquipmentLibraryEntry>
  saveSearch(input: SavedMarketSearchInput): Promise<SavedMarketSearch>
}
```

接口只返回领域 DTO，不泄漏 WebView、Cookie、session id、command token、文件绝对路径或框架对象。

### 5.3 迁移顺序

1. 在 Electron 内先实现 `DesktopBridge` adapter，保持行为不变。
2. React 页面改用该接口；每迁一组接口都用 mock bridge 跑组件测试。
3. 先实现 Tauri 的文件、外部链接、设置和 PoB sidecar bridge。
4. 交易中心另起 PoC，不将未验证能力加入通用 `MarketBridge`。

## 6. Tauri 交易中心设计

### 6.1 可行性结论

若官方集市加载于**本应用创建的 Tauri WebView**，可以使用 WebView 初始化脚本与受控事件通道执行页面增强。它可用于：

- 检测当前 URL、搜索页和 listing 卡片。
- 为 listing 添加收藏、查价、试穿等轻量按钮。
- 提取最小的 listing reference，例如 realm、listingId、queryId、官方 URL。
- 观察有限白名单下的官方搜索提交，形成搜索收藏候选。
- 将页面事件发给 Tauri 后端，再由后端请求官方数据并更新本地仓库。

若页面运行在用户自己的 Chrome/Edge 中，Tauri 不会获得注入权限；这种情况需单独开发浏览器扩展，不属于本设计。

### 6.2 目标形态

```text
React 交易中心工具栏
      │ Tauri invoke: activate / bounds / navigation
      v
Tauri WebView 容器
      │ 加载官方国服或国际服网页
      v
页面初始化脚本（只含 adapter）
      │ 自定义、最小、验证过的消息
      v
Tauri market bridge
      │ URL/realm/ref 验证；无通用 invoke 暴露
      ├─ realm session + 官方 API client
      ├─ EquipmentLibraryRepository adapter
      └─ 主应用事件广播
```

### 6.3 WebView 实例策略

建议第一版采用“一次只激活一个 realm WebView，按 realm 持久化 profile”的逻辑模型；具体实现可由两个长驻 WebView 或切换重建实现，但接口行为必须一致。

| 项目 | 规则 |
| --- | --- |
| realm | `cn` 与 `global` 固定枚举，不能由网页消息指定任意 host |
| 起始 URL | 后端依据 realm profile 提供 |
| 会话 | 每 realm 独立持久化 WebView profile；不与主应用 origin 混用 |
| 可见性 | 切出交易中心、显示 modal、窗口最小化或关闭时必须隐藏或卸载远程 WebView |
| bounds | 仅 renderer 提供像素 bounds；Rust 后端做窗口与尺寸范围校验 |
| popup | 官方认证 allowlist 内按受控策略打开；其他链接交给系统浏览器 |
| 下载/权限 | 默认拒绝；后续必须按具体能力单独放行 |

Tauri/WebView2 是否支持与 Electron `WebContentsView` 一样的原生子视图叠放、透明度、焦点和 resize 行为，是 PoC 的第一类验收项。若不能稳定满足，Tauri 交易中心应改为独立窗口或停留在外部浏览器打开，不能在主界面上以脆弱的 DOM overlay 伪装。

## 7. 远程页面注入与安全边界

### 7.1 信任分级

| 上下文 | 信任等级 | 可获得能力 |
| --- | --- | --- |
| SuperPoE2 主 UI | 受信任 | 完整 `DesktopBridge` 的已授权子集 |
| Tauri 查价/试穿自有窗口 | 受信任 | 窗口专用 bridge |
| 官方交易网页 | 不可信 | 仅 market adapter 私有消息通道 |
| 外部认证/跳转页面 | 不可信 | 无注入或仅导航观察 |

官方网页虽然是预期站点，仍被视为不可信：页面内容、广告脚本、依赖、被劫持资源和未来页面改版都不能获得本地能力。

### 7.2 禁止的实现

以下实现一律禁止：

```ts
// 禁止：把通用 invoke 直接暴露给远程网页
window.__TAURI__.core.invoke('read_any_file', { path })

// 禁止：远程页面自行指定 Rust command、路径或 URL
window.postMessage({ command: userProvidedCommand, payload })

// 禁止：把 Cookie、认证 Header 或 session token 回传给页面或 React
```

也不得仅依赖 `event.origin`。WebView 内 SPA、认证重定向、about:blank 和 frame 环境会使单一 origin 判断不够可靠；后端应同时校验消息来源的 WebView 实例、当前允许 URL、realm、消息 schema 和单次大小。

### 7.3 受限消息协议

注入脚本与 Rust 后端使用专用、版本化、方向受限的协议：

```ts
type MarketPageToHost =
  | {
      version: 1
      type: 'listing-action'
      action: 'favorite' | 'price-check' | 'try-on'
      realm: 'cn' | 'global'
      listingId: string
      queryId?: string
      sourceUrl: string
    }
  | {
      version: 1
      type: 'search-observed'
      realm: 'cn' | 'global'
      leagueId: string
      searchCode: string
      canonicalUrl: string
      body: unknown
      capturedAt: string
    }
  | {
      version: 1
      type: 'adapter-health'
      realm: 'cn' | 'global'
      status: 'ready' | 'unsupported-page' | 'failed'
      adapterVersion: string
    }

type MarketHostToPage =
  | { version: 1; type: 'favorite-state'; listingId: string; state: 'idle' | 'pending' | 'active' | 'error'; message?: string }
  | { version: 1; type: 'set-language'; language: 'en' | 'zh-rCN' | 'zh-rTW' | 'ko-KR' }
  | { version: 1; type: 'monitor-sync'; targets: ReadonlyArray<MarketMonitorPageTarget> }
```

规则：

- `version` 不匹配立即丢弃。
- `type` 使用静态白名单；不存在“通用 command”或“任意事件”。
- `realm` 必须与发件 WebView 的 realm 实例一致。
- `listingId`、`queryId`、`leagueId`、URL、body 大小均在 Rust 端验证。
- `sourceUrl` 必须通过对应 realm 的官方域名、路径和最大长度校验。
- 每个消息限制最大长度；搜索 body 只保留可验证字段，并作哈希与脱敏日志。
- 页面只收到与自身 listing 或页面状态有关的展示数据，不收到仓库全量、账号、Cookie 或系统信息。

### 7.4 注入脚本职责

注入脚本只做页面适配，不包含业务秘密，不发起后台自动化：

1. 在 document 生命周期中识别官方交易页面与支持的 listing DOM。
2. 使用 `MutationObserver` 对动态列表做幂等增强。
3. 在每张可识别卡片上添加最小操作按钮，避免重排官网内容。
4. 用户点击后提取最小 reference，通过专用通道发送。
5. 接收 host 返回的 pending/active/error 视觉状态。
6. 页面不匹配时上报 `unsupported-page` 并停止增强。

不做：

- 拦截或篡改网页 Fetch/XHR。
- 读取密码字段、完整 Cookie、私聊输入或任意表单内容。
- 自动点击、自动搜索、自动请求私聊。
- 注入第三方 CDN 脚本。

### 7.5 Adapter 版本与降级

每个 realm adapter 必须声明：

```ts
interface MarketAdapterDescriptor {
  id: 'global-v1' | 'cn-v1'
  version: string
  supportedOrigins: string[]
  supportsListingActions: boolean
  supportsSearchCapture: boolean
}
```

发生 DOM 改版时：

1. adapter 停止注入，不继续猜测 listing。
2. 交易网页仍可浏览、登录和外部打开。
3. UI 显示“页面增强暂不可用”，不影响已保存装备、查价器或外部交易。
4. 记录脱敏的 adapter version、URL path 和失败原因，供修复，但不记录 Cookie、认证参数或完整页面 HTML。

## 8. 会话、认证和官方请求

### 8.1 会话原则

Electron 当前依赖按 realm 隔离的 persistent Chromium partition，并由对应 session 执行官方请求。Tauri 不能假设 WebView2 Cookie 存储格式、导出 API 或跨窗口行为相同。

Tauri 交易中心必须选择并验证一种明确策略：

| 策略 | 描述 | 推荐度 |
| --- | --- | --- |
| A：WebView 会话直接请求 | 由同一 WebView 环境执行可信官方请求 | PoC 首选，需确认能力边界 |
| B：Rust HTTP client + 受控凭据 | 后端保存加密会话快照并显式构造请求 | 仅在 A 无法满足且合规/安全审查通过时考虑 |
| C：网页页面脚本请求 | 注入脚本直接请求官方 API | 不采用，易受页面限制且扩大暴露面 |

PoC 不得先实现 Cookie 导出、跨进程复制或自定义 Header 拼装。先验证用户在 Tauri WebView 登录后，官方 listing fetch / search 是否能使用相同会话完成；若不能，明确记录为 blocker，而不是静默回退至不可信网页 DOM 数据。

### 8.2 凭据规则

- Cookie、`POESESSID`、认证 Header、登录跳转参数永不发往 React、注入脚本、日志、崩溃报告或普通备份。
- 若后续确实需要持久化敏感凭据，使用平台安全存储并按 realm 隔离；Windows 可评估 Credential Manager/DPAPI，macOS 评估 Keychain。
- Tauri 与 Electron 使用不同的会话容器；初期不迁移登录 Cookie。用户切换客户端后允许重新登录。
- 只有在独立安全设计和用户明确授权后，才讨论受控的会话迁移；默认不做。

### 8.3 官方 API 数据边界

网页 DOM 只用于获得最小 reference；装备、价格、可用性、Stat 等事实数据仍由后端通过官方接口获取并校验：

```text
用户点击网页收藏
  -> 注入脚本发送 listingId/queryId/sourceUrl
  -> Rust 验证 realm 和官方 URL
  -> 同 realm 可信 API client 获取 listing DTO
  -> Market Item Adapter 生成英文 canonical PoB Raw
  -> PoB Item 校验
  -> 写入统一装备仓库
  -> 仅回传收藏状态
```

这与当前 Electron 设计保持一致，避免将页面显示文字直接当成 PoB 或交易数据事实来源。

## 9. 数据与双客户端并存

### 9.1 数据所有权

Electron 和 Tauri 可以读相同的用户可交换格式，但默认不能共同拥有同一个工作数据根目录。

| 数据 | 初期策略 |
| --- | --- |
| `.spoe` 用户文件 | 两端均可显式打开与保存；依靠用户选择文件路径 |
| 构筑中心 localStorage | 各 WebView 独立；不做自动共享 |
| 装备仓库 JSON | 各端使用独立根目录，不共享实时仓库文件 |
| 市场凭据与 Cookie | 永不共享、永不导入 |
| 交易引用缓存 | 可分别重建 |
| 设置 | 可提供显式导出/导入，不自动双写 |

原因是 Electron Chromium localStorage、Electron session、Tauri WebView2 storage 与 Rust 文件写入器的并发控制完全不同。两个程序直接同时修改 `%APPDATA%\SuperPoE2` 会带来损坏、备份覆盖和 schema 竞争风险。

### 9.2 同目录模式的后续门槛

只有在以下全部完成后，才允许选择“共享工作数据目录”：

1. 所有共享 JSON 文件有统一 schema、revision、原子写入和可验证备份。
2. 两端采用同一把跨进程文件锁；无法获取锁时只读打开并明确提示。
3. 两端实现相同迁移策略，并能拒绝未来 schema。
4. 构筑中心不再将关键业务状态仅存在各自 WebView localStorage，或提供明确的跨端同步规则。
5. 测试覆盖 Electron 先写 / Tauri 后写、反向写、异常退出、备份恢复和降级版本。

在此之前，“并存”指格式兼容与显式导入导出，不指共享实时工作目录。

## 10. PoB LuaJIT 与 Rust 的关系

Tauri 不要求立即把 PoB LuaJIT 改写为 Rust。

第一阶段建议保留同一个原生 LuaJIT sidecar 协议：

```text
Tauri Rust command
  -> 启动/连接 PoB LuaJIT sidecar
  -> JSON-lines 或当前等价请求协议
  -> 返回纯计算 DTO
  -> Tauri bridge
  -> React
```

约束：

- Lua sidecar 不接收来自官方网页的任何直接消息。
- Rust 负责输入大小、schema、超时、子进程退出和日志脱敏。
- Electron 与 Tauri 的 calculation request fixture 必须复用，保证同一个完整 PoB XML 得到等价结果。
- 侧车二进制按平台分别打包，不能假设 Windows Electron 二进制可直接用于 macOS Tauri 包。

## 11. 分阶段实施

### Phase A：接口收敛（Electron 内完成）

目标：不改变 Electron 行为，只移除 React 对 Electron 全局对象的直接依赖。

- 定义 `DesktopBridge` 和 `DesktopCapabilities`。
- 用 Electron adapter 包装现有 preload API。
- 将构筑文件、装备仓库、外部链接、PoB 计算、查价窗口和交易中心调用逐步迁入 bridge。
- 添加 mock bridge，使组件测试不需要 Electron。

完成标准：Electron 回归行为不变；React 业务页面不再直接引用 `window.pob2Market`、`window.superpoePriceCheck` 等对象。

### Phase B：Tauri 轻量版骨架

目标：产生一个不含内嵌集市的可运行 Tauri 开发包。

- 初始化 Tauri v2、React/Vite 入口与 Rust command 层。
- 实现能力发现、文件打开/保存、外部链接、UI 设置和错误展示。
- 接入 `.spoe` 文件关联与显式打开/保存。
- 集成 LuaJIT sidecar 的最小计算请求。
- 交易中心入口先显示外部打开，不伪造内嵌能力。

完成标准：可打开、编辑、保存构筑；可管理装备仓库副本；计算得到 Electron fixture 等价结果；未实现功能有明确能力门控。

### Phase C：Tauri 交易中心 PoC

目标：只验证一个 realm 的远程 WebView 与注入安全闭环，不进入正式发布。

- 创建受控远程 WebView，加载官方首页。
- 实现严格导航 allowlist、popup、权限、外部打开和 bounds 管理。
- 用户手工登录；验证重启后的登录会话行为。
- 注入 adapter health 消息和一张 listing 卡片的收藏按钮。
- 后端取回可信 listing DTO，转换为 canonical PoB Raw，写入测试仓库。
- 出错时网页保持可浏览，adapter 独立降级。

完成标准：用户在真实登录会话中完成一次“浏览 -> 点击收藏 -> 官方 Fetch -> PoB 校验 -> 本地仓库显示”；远程网页不能调用任意 Rust command。

### Phase D：双 realm 与查价复用

- 国服、国际服独立 profile。
- 登录、注销、切换、重启恢复。
- Stats、Leagues、Search、Fetch 的相同会话验证。
- 查询快照捕获、搜索收藏最小闭环。
- 交易中心与查价器共享 realm 和可信数据源。

完成标准：两个 realm 分别完成真实登录、搜索、Fetch、收藏和重启恢复 smoke test；任一 realm adapter 不可用时不影响另一个 realm 和基础查价。

### Phase E：评审是否产品化

只有通过以下决策门后，Tauri 交易中心才进入发布计划：

1. WebView2 UI 叠放、焦点、resize、modal 和高 DPI 在目标 Windows 版本稳定。
2. 双 realm 登录与 API 会话可持续工作，且不需要暴露 Cookie。
3. 页面注入安全审查通过，消息协议无通用 invoke 逃逸。
4. 官方页面改版时能安全降级。
5. Tauri 包体积、启动速度、内存和崩溃率相对 Electron 有明确收益。
6. 维护两套平台 adapter 的年度成本可接受。

未通过时，保留 Tauri 轻量版，交易中心继续使用 Electron 完整版或外部浏览器，不强行替代。

## 12. PoC 验收矩阵

| 场景 | 预期 | 阻断级别 |
| --- | --- | --- |
| 官方首页加载 | 只加载 realm allowlist 域名 | P0 |
| 非白名单导航 | 阻止或外部打开，不在内嵌 WebView 加载 | P0 |
| 官方登录 | 用户可手工完成；不向 UI 输出敏感信息 | P0 |
| 重启会话 | 行为可预期：恢复或明确要求重新登录 | P0 |
| listing 增强 | 每卡只出现一次按钮；虚拟列表滚动后仍正确 | P1 |
| 收藏 | 按钮仅发送最小 reference；后端官方 Fetch 后才入库 | P0 |
| 非法消息 | 错 realm、错 URL、超长字段、未知 type 全部拒绝 | P0 |
| adapter 失效 | 官方网页继续可浏览；显示降级状态 | P0 |
| 查询捕获 | 只捕获允许的官方搜索 POST，保留时效与来源 | P1 |
| UI 叠放 | modal、目录弹窗、查价窗口不被远程 WebView 遮挡 | P0 |
| 账号隔离 | CN/Global session 不混用 | P0 |
| 高 DPI | 100%、125%、150%、200% 下 bounds 与点击目标正确 | P1 |

## 13. 测试策略

### 13.1 共享层

- `DesktopBridge` capability fixture：完整、轻量、无市场、只读等组合。
- UI 在缺少 `market`、`gameTools`、`windows` 时不崩溃，并给出正确入口。
- PoB calculation request 与 Electron fixture 等价。
- `.spoe`、装备仓库、查价 DTO 的 schema 和未来版本拒绝策略。

### 13.2 Rust 单元与集成测试

- message schema：未知 type、超长 payload、跨 realm、非官方 URL、过期 queryId。
- navigation allowlist、popup、redirect、权限和下载策略。
- repository 原子写、锁冲突、备份恢复和只读模式。
- sidecar 超时、崩溃、重复启动和输出大小限制。
- session 状态机测试不使用真实 Cookie 值。

### 13.3 WebView 手工 smoke test

- Windows 10/11，WebView2 Evergreen 的实际版本记录。
- CN/Global 首页、登录、搜索、分页、详情和返回。
- SPA 导航与无限滚动下的 adapter 幂等性。
- modal、Popover、拖动分栏、窗口最小化/恢复和 DPI。
- 断网、登录过期、页面 DOM 改版模拟和 API 限流。

### 13.4 安全测试

- 尝试从开发者工具、URL 参数、DOM 属性、`postMessage` 和注入脚本伪造所有消息类型。
- 验证远程页面无法调用文件、shell、sidecar、更新器、剪贴板或通用 Rust command。
- 检查日志、错误提示、telemetry 和导出文件中不含 Cookie、认证 Header、密码字段或完整授权 URL。
- 执行依赖审计；注入 bundle 不从第三方 CDN 加载代码。

## 14. 风险、决策和停止条件

| 风险 | 影响 | 应对 | 停止条件 |
| --- | --- | --- | --- |
| WebView2 无法满足主界面嵌入/叠放 | 交易中心体验不可用 | 改为独立交易窗口 | 独立窗口仍无法稳定聚焦、resize 或登录 |
| 无法安全复用登录会话进行官方 Fetch | 收藏/查价链路不可信 | 仅研究受控同 WebView 请求 | 需要导出 Cookie 给网页或 UI 才能实现 |
| 国服登录依赖无法处理的弹窗/重定向 | CN 不可用 | 记录真实域名和官方流程后再扩展 allowlist | 只能放宽到任意导航才能登录 |
| 官方 DOM 经常变化 | 注入维护成本高 | adapter health、版本化、降级 | 失效会误识别或错误收藏 listing |
| 双平台数据竞争 | 用户数据损坏 | 独立目录、显式导入导出、后续统一锁 | 必须双写同一目录才可用 |
| Tauri 无明显资源收益 | 维护成本无法证明 | 只保留技术验证 | 启动/内存/包体积没有明确改善 |

## 15. 工作量估算

| 阶段 | 估算 | 不确定性 |
| --- | ---: | --- |
| Phase A，Electron bridge 收敛 | 1-2 周 | 中，主要是现有 UI 直接依赖整理 |
| Phase B，Tauri 轻量版 | 2-4 周 | 中，sidecar、文件和存储需实测 |
| Phase C，单 realm 安全 PoC | 1-2 周 | 高，取决于 WebView2 与官方登录/页面行为 |
| Phase D，双 realm + 查价复用 | 2-5 周 | 很高，受会话、国服认证和 API 行为影响 |
| 完整功能对齐 | 不估固定工期 | 高风险长期工程，不能先承诺 |

估算不包括官方页面变动后的长期维护，也不包括浏览器扩展路线。

## 16. 实施前需确认的决策

1. Tauri 产品名是否明确为“轻量版”，还是仅作为内部技术验证包。
2. Tauri 初期是否允许使用独立用户数据根目录；本设计默认允许且推荐。
3. Tauri 查价器第一版是否只支持手工粘贴 PoB Raw，而不支持游戏热键。
4. 交易中心 PoC 优先验证国际服还是国服；建议先选择登录流程更稳定、可重复验证的 realm，但发布前必须双区服通过。
5. 若 Tauri 无法在同一安全会话执行官方 Fetch，是否接受“仅外部浏览器 + 手工导入”的轻量版定位；本设计建议接受，而不是降低安全标准。
