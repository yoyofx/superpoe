# Pi 内核与 PoE2 Skills 调研

[五题真实模型回答与核对](pi-five-live.md) · [固定消息实验脚本](pi-lab.md) · [旧批次逐轮记录](task-audit/live.html) · [任务契约](decision-contract.md)

## 决策

建议先让现有工作台和 Pi 共用同一份专业知识、工具与结果验证。保留现有默认执行器，Pi Core 作为独立候选执行器。暂缓替换生产内核。此次证明了工具可以接入，尚未证明真实模型能更好地自主解决新问题。

固定版本为 [Pi 提交 6549fef](https://github.com/badlogic/pi-mono/tree/6549fef836a13f6e9e8a073761c809616e5dd19a/packages)、npm 1.12.0、Windows、Node 24.18.0。在项目外安装，未接触用户模型密钥、个人 BD、真实市场或游戏进程。

## 实验记录

| 项目 | 观察 | 结论边界 |
| --- | --- | --- |
| 上游测试 | Agent、循环、技能发现、SDK Skills、会话重试、压缩六组，146 通过，2 跳过 | 只覆盖选定测试，未验证联网摘要 |
| 技能发现 | 原有单文件加载 0 项。拆成独立目录并添加名称和描述后，12 项、0 警告 | 只证明可被发现 |
| 限定读取 | 仅开放 read_skill，允许 skill-passives，拒绝 ../other | 白名单限定键名，后端只返回内存中的已登记文本 |
| 429 故障注入 | 固定三次查询，直接把错误作为普通文本交给 Pi，三次都执行且 isError 为 false。适配层标错并在 finishTurn 结束后只执行一次 | 证明停止策略可以生效。没有验证真实重试或自动更换策略 |
| 500D 改 200D | 首次执行 500，轮次间注入改价并同步更新上限，下次旧请求被拒，随后执行 200 | 预算由实验代码更新。未验证自然语言理解或同批撤销 |
| 天赋试算 | 同一份公开 Stormweaver 样例替换为空白 1.0 树，未传技能组，5 点预算。Pi 与现有执行器分别调用同一个 plan_passives，三条路径及前后 DPS 深度相等 | 真实 LuaJIT，模型输出预设。没有使用玩家角色。测试的是点数预算，未模拟角色升级 |

基线单组 DPS 11704.79。三条路线分别得到 16389.245、15916.35625、14980.1。第一条为 4739 → 18845 → 55807 → 6686 → 51184。两边使用同一个求解器，结果相等是迁移兼容性证据。未验证模型自行挑选工具，也没有证明这些节点全局最优。

## 接入结构

```mermaid
flowchart TD
  U[工作台与玩家指令] --> S[会话目标和构筑版本]
  S --> R{隔离选择执行器}
  R --> A[现有执行器]
  R --> P[Pi Agent Core]
  A --> G[共用工具适配层]
  P --> G
  G --> K[受限技能目录]
  G --> V[执行前核验预算和版本]
  V --> T[PoB / 集市 / 本地知识库]
  T --> E[结果与证据]
  E --> C{目标满足程度}
  C -->|有可执行的缺项| R
  C -->|完成或明确阻塞| H[同一套回答卡片]
```

执行器在任务开始时固定。图中的回路沿用同一实例。所有代码运行权限由宿主决定。只把任务相关的结构化结果交给模型，XML、构筑码、登录信息和私人截图保留在本地。

## Pi Skills 如何接入

[本地知识章节](../../src/agent/core/skills/SKILL.md) 共 12 个。[现有注册器](../../src/agent/core/skills/skillRegistry.ts) 按依赖另行提供知识查询、构筑讲解、体检、装备比较四个可执行流程。转换 Markdown 不会把这些函数一起移植。

1. 保留一份知识源。生成器将每一章输出到独立的 skill-xxx/SKILL.md，使用小写连字符名称和非空 description，工具名继续使用原有下划线。启动时校验重复键、缺失依赖和过期版本。
2. 在工作台只注入可用章节目录。模型通过 read_skill(key) 读取正文，宿主按静态映射取值，禁止任意路径、脚本和用户目录自动发现。每个会话记录已读章节版本，避免重复注入。
3. 在独立 Pi 客户端中发布时还需要游戏工具桥，提供只读快照、工具列表和有时效的副本引用。单独安装 Skills 不会获得本地 PoB 或集市会话。此方向尚未实现。
4. 修改技能正文时先处理两个现有缺口。天赋章节需写明未指定主技能时可省略 groupId，使用工具返回的试算依据。辅助章节仍写着仅计算已插槽备选，应按实际支持的替换范围修订。业务约束必须在工具和宿主再次校验。

[技能加载器](https://github.com/badlogic/pi-mono/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/skills.ts#L306-L386) 会排除没有描述的文件。[Coding Agent 默认提示](https://github.com/badlogic/pi-mono/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/system-prompt.ts#L190-L203) 根据 read 或 bash 是否可达决定是否加入技能目录。采用 Core 时自行生成目录即可，避免为了技能发现引入通用文件和终端权限。实验用 coding-agent 校验格式，生产依赖可另行裁剪。

## 执行过程与恢复

```mermaid
sequenceDiagram
  participant U as 玩家
  participant H as 工作台
  participant P as Pi
  participant T as 游戏工具
  U->>H: 再升五级怎么加点
  H->>P: 快照版本、等级、技能目录
  P->>H: read_skill(skill-passives)
  H-->>P: 规划要求与可用工具
  P->>T: plan_passives(目标等级, 点数预算)
  T-->>H: 实算基准、路径、等级与前后值
  alt 缺少必要证据
    H-->>P: 缺项与允许的补救动作
  else 满足或已无可行操作
    H-->>U: 路线和对比，或已验证的阻塞原因
  end
```

上图是目标流程。[Pi 循环](https://github.com/badlogic/pi-mono/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/agent/src/agent-loop.ts#L184-L321) 处理工具批次、追加消息和后续任务。[钩子定义](https://github.com/badlogic/pi-mono/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/agent/src/types.ts#L257-L341) 提供下列接入点。

| 接入点 | 宿主职责 |
| --- | --- |
| prepareRequest | 传入当前构筑版本、锁定槽位、最新预算、剩余工作量。保留现有 OpenAI 兼容供应商，需另测非流式响应转 Pi 事件 |
| beforeToolCall | 使用最新约束验证每次实际调用。共享市场额度和可变副本默认串行。已发出的请求不能靠追加消息撤销 |
| afterToolCall | 将业务错误、待选择、空结果、失败和成功区分。记录工具实际产出，避免把 needs_choice 计作完成 |
| finishTurn | 检查本批执行证据，区分任务完成、继续、限流与部分交付。只关闭受限的查询，保留本地分析。实验中的整轮结束仅适用于单一任务 |
| Steering 与 Follow-up | 用户改需求时递增目标版本，拒绝迟到结果覆盖新目标。任务准备结束时允许有上限的补查，禁止重复同一失败请求 |

工具批次的 terminate 需要[整批都标记终止](https://github.com/badlogic/pi-mono/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/agent/src/agent-loop.ts#L690-L692)。同一批里第一个请求被限流时，后续请求必须在工具层立即阻断。模型请求失败的重试在 [AgentSession](https://github.com/badlogic/pi-mono/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/agent-session.ts#L2148-L2176) 处理，不能代替市场冷却策略。

压缩历史时另存目标和副本引用，见 [Pi 压缩边界](https://github.com/badlogic/pi-mono/blob/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/coding-agent/src/core/compaction/compaction.ts#L429-L490)。[Pi Durable](https://github.com/badlogic/pi-mono/tree/6549fef836a13f6e9e8a073761c809616e5dd19a/packages/durable) 标为实验性，先单独测试崩溃重放和重复写入，不纳入默认依赖。

## 旧批次问题与下一轮验证

按历史失分现象分组，未声称这是唯一根因。旧批次 23/63 不能直接作为本次对照分。

| 场次 | 需验证的故障 | 主要责任 |
| --- | --- | --- |
| D01、D03、S01、S03 | 追问、锁戒、超时仍保留总价与抗性条件 | 目标状态与执行前检查 |
| D02、D07-live | 取回商品后是否试穿并否决不合格候选 | 市场工具与结果核验 |
| D04、S06 | 会话错位、重启丢副本 | 数据持久化与桌面交互 |
| D05、D08、D09、S04 | 伤害口径漂移、精魂不足、超时 | PoB 计算与错误恢复 |
| D06、S02、S05 | 锁定核心、退点连通性、分级成长 | 规划器与版本管理 |
| D07 | 限流后继续空转 | 调度与市场冷却 |
| D10、S10 | 图片范围和讲解内容不符 | 素材工具与交付核验 |
| S07、S08、S09 | 数据版本、干净安装、隔离游戏环境缺失 | 测试前置条件 |

下一轮按现有 21 场各三轮进行配对，另留未参与调试的新题。对照组与 Pi 组共享模型、工具版本、技能文本、构筑、超时、费用上限和候选快照。真实市场另做在线组，记录查询时间与在售变化。独立评审隐藏执行器身份，统计完整交付、关键错误、人工干预、重复调用、耗时与成本。缺环境保留为受阻。跨预算、伪造打开页面、错误写回、错误伤害口径均单列。若新内核未减少人工干预或出现关键回归，保持现有默认。
