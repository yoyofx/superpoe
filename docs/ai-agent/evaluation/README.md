# 产品百题评估

[题库与预设门槛](questions.md) · [原始回答](answers.json) · [评分与明细](report.html) · [桌面交互对照](../exports/工作台真实对话.html)

## 范围

题库按[产品设计](../ai-workspace-product.md)组织。使用本机开发版的 AgentService、当前配置的 OpenAI 兼容模型、PoB 计算与官方交易服务。每道题创建独立服务实例，不加载玩家的聊天或仓库。只有 66–70 题授权查询官方集市。未测试购买、真实角色存档写入或外部消息发送。

分三条普通队列并发执行，交易题单独串行。每题 60 秒限时，耗时包含排队和本机计算。所有超时记零，不重试取优。记录回答、数值、图表、路线、素材描述和试穿结果，省略原始装备文本与连接信息。模型错误只记录状态和原因，可能已产生部分工具结果。原始回答可能包含格式错误，仅作为不受信任的文本阅读。

题库对应问答质量，不能证明实际拖放、热键、界面、连续追问和写入成功。原型对照和桌面操作记录各自保留，不计入问答得分。

## 复跑

运行会调用当前模型并产生费用。仅当本机 Vite 开发地址和环境变量同时存在时启用。需要独立输出目录，已有同号文件会跳过。进程退出后要恢复不带测试变量的普通开发模式。

```powershell
npm.cmd run build:electron:main
$env:SUPERPOE_AGENT_EVALUATION = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP ([guid]::NewGuid().ToString()))).FullName
npm.cmd run dev:restart
# 等待日志 [evaluation] finished 后收集，重跑会覆盖工作区的报告，请先保留旧结果
node scripts/report_agent_evaluation.mjs $env:SUPERPOE_AGENT_EVALUATION --collect
# 独立评分代理依据本轮 answers.json 重新生成五份 grades-数字.json 后执行
node scripts/report_agent_evaluation.mjs $env:SUPERPOE_AGENT_EVALUATION
Remove-Item Env:SUPERPOE_AGENT_EVALUATION
npm.cmd run dev:restart
```

## 版本界限

测试启动后不替换在运行的服务模块。初测发现的防御试算、文本内工具标记、缺失数值引用、升级目标低于当前等级及模型等待问题，分别记录修正或降级方式，不对首测追溯补分。修正后本地回归与完整重新评估是两类证据。
