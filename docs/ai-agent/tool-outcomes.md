# Agent 工具结果与失败反馈

## 参考实现

本次静态阅读本地源码快照，没有运行竞品。链接用于定位对应代码。

- [Foundry 的 MCP 调用](https://github.com/11wonder/poe2-foundry/blob/15b26f70a88870ec379c6acb9d44238dd5fa5ecb/mcp_server.py#L166)会为未知工具、参数类型错误和异常设置 isError。正常分发的文本也可能带有业务错误，例如[未找到目标时提示先查天赋](https://github.com/11wonder/poe2-foundry/blob/15b26f70a88870ec379c6acb9d44238dd5fa5ecb/agent_demo.py#L1493)。只看 isError 会遗漏这种情况。
- [pob4agents 的工具结果](https://github.com/Path-of-Agents/pob4agents/blob/c7b95cf925d621531340b8a51fd12bd971683acb/poe2/apps/mcp/src/tool_result.ts#L293)同时生成文本与结构化内容，异常用 ok、code、message 和 isError，超长结果提供截断提示。
- [Pi 的执行循环](https://github.com/earendil-works/pi/blob/main/packages/agent/src/agent-loop.ts)在执行和收尾阶段处理异常并保留 isError，取消单独处理。本地阅读版本为 @earendil-works/pi-agent-core 1.12.0，链接指向主分支。

## 本项目约定

[统一判断](../../electron/agent/toolOutcome.ts)在 Agent 的工具消息和 MCP tools/call 文本中添加 `_outcome`，内部卡片和计算继续使用原始结果。模型可见 status、code、next，有可信延迟值时才带 retryAfterSeconds。任务轨迹保留 outcome 和 code。取消仍向上抛出。每次调用只判断本次证据。

| status | 含义 | 示例 |
| --- | --- | --- |
| success | 当前操作有结果 | untried_listings 仍需试穿 |
| empty | 本次查询零命中 | 调整可选过滤，不放宽硬约束 |
| rejected | 已评估的样本不合格 | 检查失败项，更换候选 |
| partial | 有证据缺口 | 部分复算失败、版本混杂、未测量、部分路线缺失 |
| blocked | 前置条件、资源或服务阻断 | 限流、缺少可验证的伤害基准、超预算 |
| error | 输入或执行异常 | 修参数或采用其他可用工具 |

例如官方集市返回 total=0 时，反馈为 `{"status":"empty","code":"no_matching_listings","next":"change_query"}`。查询次数耗尽时 next 为 stop。返回 429 时为 blocked / rate_limited / wait，不推测冷却秒数，不在本轮连续重查。若商品存在但未能完成试穿，不得声称没有商品。仅已验证的候选可进入推荐。

## 验收边界

任务轨迹的 ok 表示操作是否取得可用结论，empty 和 rejected 都可以为 true。它不表示完成整项任务。必要步骤仍需独立检查。禁止仅按成功次数或一个空结果认定全局无解。现在没有自动授予 completed_no_solution 的规则，也没有通用后台重试调度器。新增领域返回结构时应给 toolOutcome 添加专用判断和测试，未识别的正常对象默认 success。

[状态测试](../../src/engine/agentToolOutcome.test.ts) · [模拟模型与集市回归](../../src/engine/agentDecisions.test.ts) · [开发清单](TASKS.md)
