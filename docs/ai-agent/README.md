# SuperPoE2 AI Agent

从[开发与验收清单](TASKS.md)查看当前进度、已完成事项和下一步。

| 资料 | 适用场景 |
| --- | --- |
| [对话卡片协议](generative-ui.md) | 模型编排、证据引用、实时预览与回归检查 |
| [构筑专家指南与案例](expert-guides.md) | 12 篇机制、34 套分析方法与案例、3 篇验证规范和模型读取方式 |
| [构筑分析实测](analysis-results.md) · [完整回答与盲评](analysis-live.html) | 固定五题两轮、迁移问题和独立复算 |
| [构筑分析能力补充方案](analysis-supplement.md) | 本地能力落点、Skills 案例、验收条件 |
| [专业分析能力评估](analysis-capabilities.md) · [工具入口索引](analysis-inventory.md) | 11 个领域、五题推演、工具与判断边界 |
| [工具与 Skills 源码复核](tools-skills-source-review.md) | 双状态抗性、摘戒方向、技能排行耗时和修正方案 |
| [现有执行器与 Pi 对照报告](runtime-pair/index.html) · [复现实验](runtime-pair/README.md) | 48 次正式运行、4 次追加复核、逐条回答与盲评 |
| [五题验收基准](five-acceptance.md) · [PoB 复算数据](five-baseline.json) | 比较现有执行器与 Pi 前，固定条件、核对证据、按五个维度逐题打分 |
| [Tools 与 Skills 重构设计](tools-skills-redesign.md) | 目标接口、工具拆分、首次调用指导、跨领域加载和五题验收 |
| [工具与 Skills 可用性评估](tool-skill-audit.md) | 首轮可见工具、隐含条件、任务粒度、12 个技能章节与失败恢复 |
| [Pi 内核与 Skills 调研](pi-runtime-study.md) · [复现实验](pi-lab.md) | 工具接入、技能发现、限流与预算干预、迁移决策 |
| [复杂任务架构](task-orchestration.md) · [打开架构图](task-architecture.svg) | 规划、执行、验证、有限搜索、恢复与实现边界 |
| [复合场景与联合评分](compound-acceptance.md) | 10 个场景、30 轮追问、逐轮评分及百题联合验收规则 |
| [产品需求与验收](ai-workspace-product.md) | 查看产品定位、使用场景、交互流程和验收标准 |
| [交互原型](ai-workspace-prototype.html) · [原型地图](ai-workspace-prototype.html#map) | 在本地浏览器打开，使用示例数据走查界面。图片依赖仓库的 `public/` 目录 |
| [技术架构](superpoe2-built-in-agent-design.md) | 查看模块边界、本地知识、工具、构筑沙盒和权限 |
| [Agent 工具详细设计](agent-tools.md) | 查阅已定义工具的参数、依赖、返回值、权限、预算和验收 |
| [知识库生成、验证与管理](knowledge-lifecycle.md) | 查看用户端生成、在线补充、版本校验、失败恢复和验收规则 |
| [BD 内容创作能力与输出形态](build-presentation.md) | 查看素材获取、对象定位、标注、讲解编排与跨作品复用，以 PPT 为例 |
| [装备分析规范](equipment-analysis-agent-spec.md) | 核对装备事实、差异计算和构筑收益口径 |

智能天赋规划见[产品流程](ai-workspace-product.md#45-智能天赋规划)和[求解器设计](superpoe2-built-in-agent-design.md#94-智能天赋规划求解器)。支持局部、成长和全树演示。

智能主技能识别见[选择与确认流程](ai-workspace-product.md#46-智能主技能识别)和[伤害基准设计](superpoe2-built-in-agent-design.md#95-智能主技能识别与伤害基准)。

## 离线交付

推荐使用[独立 HTML](exports/SuperPoE2-AI.html#equip)，可离线走查全部 67 个入口及样例 PPTX 导出。报价与计算均为模拟。修改原型后从仓库根目录执行 `node scripts/export_agent_prototype.mjs`。源 HTML 直接从文件系统打开时，浏览器可能限制跨文件图片导出。[UED PDF](exports/SuperPoE2-AI-UED.pdf) 保留旧版静态快照。
