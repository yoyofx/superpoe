# 工作台任务验收

[查看报告](report.html) · [三轮输入与核验项](batch.template.json) · [机器结果](results.json) · [方案](../decision-contract.md)

历史问答分只用于回归。验收分母固定为 [S01–S10](../compound-acceptance.md)、[D01–D10](../decision-contract.md) 和 D07 的无注入对照，共 21 场。每场连续三轮，不跨批补录。未执行、受阻、关键错误、需要测试员代替 Agent 做决定或证据不完整均不通过。[实机记录](live.html)单列真实回答、试穿数据、工具失败和独立评审，完整签核另计。

桌面实测使用独立空目录作为 SUPERPOE_DESKTOP_TEST，同时设置 SUPERPOE_SCENARIO=joint 和 SUPERPOE_TASK_AUDIT=1，按标准脚本重启开发环境。实测会调用用户配置的模型和市场。结束后清除这些环境变量，正常重启。使用 `node scripts/report_agent_live.mjs <实测目录> [评审文件]` 导出同一批记录。原始日志与截图仅留本地，网页只保留截图摘要。D06、D08 补充题目指代的公开样例对象，随原题显示。

## 运行

需要已构建的 Electron 主进程和本地 PoB 运行时。在仓库根目录执行以下命令，使用新的独立目录。未通过时退出码为 1，仍生成报告。

~~~powershell
node --test scripts/audit_agent_tasks.test.mjs
node scripts/audit_agent_tasks.mjs D:/agent-audit/run-001
~~~

首次生成空表 batch.template.json，复制为同目录 batch.json 后由测试员和独立复核人据实填写。再次用同一命令生成该批报告。每批独立留存，勿上传原始个人数据、凭据或未脱敏截图。脚本不自动调用在线模型或操作游戏。

## 自动检查与人工边界

固定法杖回放调用 check_agent_journeys.mjs 的模拟模型和报价，使用真实本地 PoB。另一路直接替换 XML 中的主手物品，对全部三件分别调用 calculate。对照价格、预算、FullDPS 基线和换后差值，绝对误差小于 0.01。独立比较最高正收益与每神圣正收益。两条路径共用同一引擎，不能验证引擎自身是否正确。模拟报价不会真正执行交易过滤，不能证明真实搜索排序。

实机要求不同会话、指定的连续输入、可定位的构筑、实际回答、独立复核人与测试员分离。每轮五项证据分别为 calls 工具参数与响应、verification 独立复算或原始资料、history 目标继承与策略、outcome 实际完成结果、screenshot 桌面截图。每项填写 pass、note 和本批目录内的相对文件路径 path。评审需打开证据核对，不得根据模型自述打勾。脚本检查文件存在、非空、归属目录及审核字段，不能自动证明材料真实或解释截图。业务关键错误必须标记 critical，环境缺失标记 blocked。仅向受测 Agent 发送 question，不能提供 expected。

交易场景保留 liveMarket 脱敏记录。D01 使用实际发出的请求及响应提取的 JSON 数组，逐次记录 turn、category、currency、maxPrice、inheritedAffixes、status、searchId、sort 和 weightCount。第 2、3 轮分别检查 500、200 神圣上限、法杖类别、未继承项链限制，且各至少一次有效的 statgroup.0:desc 加权响应。其余交易场景须独立查看真实请求和复算，暂未实现自动语义核验。D07 与 S08 记录预设故障，D07-live 不注入。禁止把回放输入复制进实机记录。
