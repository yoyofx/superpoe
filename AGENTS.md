# SuperPoE2 开发注意事项

## 启动 / 重启 dev 环境（Windows）
- 默认规则：要求“启动”“重启”或“运行”程序而未指定模式时，启动 Electron 开发环境；首次启动用 `npm.cmd run dev`，重启或已有 dev 实例时用 `npm.cmd run dev:restart`。只有明确要求生产版或打包版时才使用对应流程。
- 标准重启：`npm.cmd run dev:restart`（执行 `scripts/restart-dev.ps1`：停掉旧 dev 进程树 → 起 vite(3000) → 重建 electron 主进程 → 起 Electron）。改完主进程代码后优先用它。
- 冷启动：`npm.cmd run dev`（concurrently：vite + build:electron:main + electron）。
- 改 `electron/**`（主进程）后必须 `npm.cmd run build:electron:main` 并重启 Electron；只改 `src/**`（renderer）靠 vite HMR，不用重启。
- 不要手动在短命终端会话里直接启动 `electron.exe` 或 `node electron/cli.js`：会话退出后 stdout 变断管，主进程一写日志就抛 `EPIPE` 崩溃弹窗（`electron/main.ts` 已加 console 写保护，但仍应走标准脚本）。

## 命令注意（PowerShell）
- `npx` 会被脚本执行策略拦截，必须用 `npx.cmd`；npm 脚本用 `npm.cmd run ...`。
- 仓库里存在与当前任务无关的 uncommitted/untracked 文件，不要清理。

## 构建与验证
- renderer 类型检查：`npx.cmd tsc -b`
- 主进程类型检查：`npx.cmd tsc -p tsconfig.electron.json`
- 主进程构建：`npm.cmd run build:electron:main`

## AI 工作台真实对话验收（Windows）
- 用户要求在程序中实测 Agent 时，优先通过 Electron 自身的 webContents 在可见的开发主窗口自动操作，保留正常会话和历史。无需控制系统鼠标、键盘或另开实例。模型会实际计费，确认测试范围已获授权。
- 复测中文知识库场景用 `npm.cmd run test:agent:knowledge`。命令调用标准 `dev:restart`，会重启当前开发环境并重建主进程。保持终端运行或用隐藏的 Start-Process 并重定向日志。使用正常的本机模型配置，勿设置 SUPERPOE_DESKTOP_TEST。普通启动不会触发测试。
- 脚本在空白会话发送电球与烈炎风暴对比题，核对真实工具记录、表格、技能引用、右栏详情、图标及折叠，保留窗口供查看。测试中切换会话会中断验收。
- 查看日志 `[knowledge-test] report` 给出的临时目录。以 result.json 的 passed、checks、trace 和实际截图为准。启动成功不代表验收通过。逐项核对部分结果及回答准确性，其他场景应另写用例。报告、截图和本机配置不提交。
- 入口为 [启动脚本](scripts/check_agent_knowledge.mjs) 和 [知识库问答验收](electron/agent/knowledgeJourney.ts)。单元测试或模拟回复单独报告。

## 文档目录
修改模块前，先读对应的设计或维护文档。

| 文档 | 说明 |
| --- | --- |
| [README.md](README.md) | 项目定位、桌面/渲染层架构、启动与打包命令 |
| [docs/ROADMAP.md](docs/ROADMAP.md) / [docs/TASKS.md](docs/TASKS.md) | 产品里程碑、当前任务看板与模块状态 |
| [docs/design/live-filter-ui-parity.md](docs/design/live-filter-ui-parity.md) | 实时过滤器 UI 逐项对照设计（available/partial/missing） |
| [docs/currency-market-design.md](docs/currency-market-design.md) | 通货行情页设计（数据源、计价、区服） |
| [docs/marketplace-browser-design.md](docs/marketplace-browser-design.md) | 官方集市浏览/市场页设计 |
| [docs/market-subscription-design.md](docs/market-subscription-design.md) | 市场订阅与实时监控 |
| [docs/price-check-design.md](docs/price-check-design.md) | 查价完整设计（81KB，含窗口与 OCR 链路） |
| [docs/price-check-affix-pipeline.md](docs/price-check-affix-pipeline.md) | 查价词缀→交易请求链路（含 Xiletrade 对照） |
| [docs/persistent-storage-design.md](docs/persistent-storage-design.md) | 持久化存储设计 |
| [docs/pob-build-object-design.md](docs/pob-build-object-design.md) | PoB Build 对象模型 |
| [docs/pob-lua-runtime.md](docs/pob-lua-runtime.md) | Lua 运行时契约（LuaJIT sidecar / wasm fallback） |
| [docs/resource-pipeline-standard.md](docs/resource-pipeline-standard.md) | 资源管线标准 |
| [docs/game-update-1.0-upstream-reference.md](docs/game-update-1.0-upstream-reference.md) | PoE2 1.0 上游依赖、外部服务、素材许可证和更新顺序 |
| [docs/equipment-library-organization-and-selection-design.md](docs/equipment-library-organization-and-selection-design.md)、[docs/equipment-library-workbench-design.md](docs/equipment-library-workbench-design.md) | 装备库组织/选择/工作台 |
| [docs/ai-agent/README.md](docs/ai-agent/README.md) | AI Agent 产品需求、交互原型、技术架构与装备分析规格 |
| [docs/timer-modes-and-campaign-design.md](docs/timer-modes-and-campaign-design.md) | 计时器模式与剧情设计 |
| [docs/story-guide-content-maintenance-and-editor.md](docs/story-guide-content-maintenance-and-editor.md) | 剧情向导维护与编辑器 |
| [docs/story-guide-map-radar-maintenance.md](docs/story-guide-map-radar-maintenance.md) | 剧情地图雷达来源、地标规则和版本更新 |
| [docs/game-radar-client-analysis.md](docs/game-radar-client-analysis.md) | PoE2 客户端独立分析记录和雷达版本适配步骤 |
| [docs/auth-provider-design.md](docs/auth-provider-design.md) | 账号后端与会话设计 |
| [docs/analytics-privacy.md](docs/analytics-privacy.md) | 匿名统计与隐私边界 |
