---
description: "为每台机器人注册隐藏 agent preset、打开会话 Session，并通过每次 run 一个组合 Agent 执行排队的机器人 run。"
kind: "package-reference"
---

# @tomato/experimental-robot-runtime

[English](README.md) | 中文

## 概述

`@tomato/experimental-robot-runtime` 把每台机器人只组合一次，并在会话与自动化之间复用它。它注册隐藏的 `robot:<id>` agent preset，其子行 `@tomato/robot-agent` 贡献 mission prompt section 与解析后的工具、技能过滤；之后任何标准 Session prompt 都会通过 agent preset registry 恢复同一份组合。它通过 `ctx.robotConversations` 打开会话 Session，通过每次 run 一个 Agent 驱动来自 [`@tomato/experimental-robot-local`](../robot-local/README.zh.md) 的排队 run，并为机器人 Session 提供按机器人隔离的记忆命名空间。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在同一组合中先挂载 `@tomato/experimental-robot-local`、`@tomato/agent-loop` 工厂与 `@tomato/agent-preset-registry`，再挂载本插件。它需要 `agentDefaultModel`、`agents`、`robots`、`sessionProjections` 与 `sessions`；会话还会读取可选的 `agentPresets` 与 `sessionController`，记忆命名空间 resolver 只在 `memory` 挂载时注册。

- `pauseTimeoutMs` 限制暂停 run 等待人工输入的时间，超时后结算为 `cancelled`；默认 30 分钟。
- `ctx.robotConversations.prepare(robot)` 解析并注册隐藏 preset；`ctx.robotConversations.open(robot)` 创建一条绑定该 preset 的普通 Session，写入 `plugin:robot/conversation` 链接，应用规格的模型与权限 preset。
- 排队 run 在 `queued` 时被认领；runtime 创建绑定同一 preset 的独立 Session，报告 `running`，驱动回合，并结算为 `succeeded`、`failed` 或 `cancelled`。
- `waiting` 表示 run 为纠正而暂停：Agent、Session 与 run 都保持存活，下一次纠正继续同一 Session。
- 取消 run 会在 provider 中结算它并中止该 run 拥有的 Agent；标准 Session 的停止按钮从会话输入器执行同样的操作。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部——点击展开</summary>

**组合。** 每次 `prepare` 都按当前部署解析机器人绑定的规格：第一个工作区根、技能目录、插件清单、已配置的 MCP 服务器、已注册工具、所选模型路由或部署默认模型、规格的 `goal.maxOutputTokens` 输出上限与权限目录。它把规格的工具 deny 清单与 `memory.enabled` 关闭时移除的记忆工具合并，剔除由 preset 自己挂载的基线能力（`read`、`write`、`edit`、本平台 shell、`web_search`、`web_fetch`），渲染包含 spec 配置技能的 mission 文本，并把 spec 的网络策略交给 preset，然后注册一个隐藏 preset：组合指纹与上次注册一致时复用它，指纹或绑定 revision 变化时替换 generation。注册失败会通过 preset registry 的诊断保持可读，页面因此能报告机器人为何无法组合，而不是静默回退默认组合。

同一次注册还在基线行之外挂载压缩组：`compaction-basic`、`command-compact` 与 `tool-result-pruner`，并按随包 preset 的做法隔离它们发布的压缩服务。Web 组合把这几行交给 agent preset，因此缺少它们的 preset 会一直重放同一段不断增长的历史，直到路由模型以 `CONTEXT_WINDOW_EXCEEDED` 拒绝请求。

**会话。** `open` 用解析出的工作目录与隐藏 preset id 调用 Session controller 的 `create`，向新 Session 追加 `plugin:robot/conversation` 并 flush，规格指定模型时选择该模型，并应用权限 preset。隐藏 preset 在首次使用时注册，因此冷会话的下一条消息会通过 agent preset registry 解析它；页面在渲染会话前调用 `prepare`。没有 agent preset 的旧 run Session 保持可读并拒绝输入。

**Run。** provider 未持有 Session 时，每次 run 以 `robot-run-<uuid>` 创建自己的 Session；否则恢复 run 已记录的 Session。Agent 挂载同一隐藏 preset，因此同一机器人的 run 与会话共享 mission、挂载的基线能力、工具与技能过滤以及权限 preset。规格的 allow/deny 清单合并为一条限制；被选中的 MCP 服务器只贡献它的 `mcp__<server>__*` 工具，空清单不贡献任何 MCP 工具。部署无法解析的技能、插件或 MCP 服务器、未公布的模型路由、权限目录未注册的 preset，都会在 Agent 创建前失败。

**回合。** runtime 只监听该 Agent 的已提交 `session/event`。最后一条 assistant 文本成为 run 输出；最后一个 `turn/end` 的 reason 决定结果：`completed` 成功，`error` 以 provider 错误码与消息失败，`aborted` 结算为 `cancelled`，其他 reason 以它的 kind 失败。每个空闲回合后 runtime 读取 run 记录：`waiting` 的 run 保留 Agent 等待下一次写入，终态 run 释放 Agent 且不重复结算，其他非终态用回合结果结算 run。超过 `pauseTimeoutMs` 的暂停结算为 `cancelled`。失败不会逃逸为未处理 rejection。

**记忆命名空间。** 挂载 `memory` 时，runtime 注册 namespace resolver。机器人会话使用 `robot:<id>`，可见 profile records，并把 workspace 记录限定在该 run 的工作目录；其他 Session 回退到 header 或 projection 记录的 preset id，因此机器人的 subagent 共享同一命名空间。memory 服务随后按该 identity 存储、召回与注入记录，无需改动 tool-memory。

**认领。** 排队 run 由加载扫描与之后 `tomato_robot` `runs` 表的 `domain/changed` 写入发现。进程内簿记防止同一 run 被认领两次。卸载插件会 dispose 它仍拥有的每个 Agent，并注销它注册的 preset。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [`@tomato/experimental-robot`](../robot/README.zh.md) — 服务定义、类型与 `ctx.robotConversations` seam。
- [`@tomato/robot-agent`](../robot-agent/README.zh.md) — 贡献 mission 与过滤的 preset 子插件。
- [`@tomato/experimental-robot-local`](../robot-local/README.zh.md) — 本 runtime 消费的持久规格与 run 注册表。
- [机器人平台](../../../docs/subsystems/robot.zh.md) — 规格、revision、会话、生命周期与 agent-to-agent 字段。
- [机器人平台产品架构](../../../.agents/notes/proposed/architecture/2026-10-29-robot-platform-product-architecture.zh.md) — 运行时、A2A、记忆与交付决策。

-----

<a id="model-experience"></a>
## 模型体验

### 机器人 mission prompt section

#### 模型看到什么

每个已挂载的 preset generation 对应一个 order `-500` 的 `robot:mission` section，内容来自绑定的规格；后三个标题只在对应列表非空时出现。

##### 机器人 mission section

```markdown
## Robot mission
<mission>

## Success criteria
- <criterion>

## Stop conditions
- <condition>

## Output acceptance
- <acceptance>
```

#### Token 影响

为该机器人的每个模型请求加入 mission 文本，以及每条成功标准、停止条件与验收项一行。

#### KV Cache 影响

section 在同一 preset generation 内稳定。发布 revision、rebind 或改变解析出的能力清单会注册新 generation，下一次冷启动的 Agent 从新的请求前缀开始；已 live 的 Agent 保持其挂载时的 generation。

### 工具准入与记忆授权

#### 模型看到什么

只有被 `capability.tools` 与选中的 MCP 服务器准入的工具可见：非空 `allow` 清单只保留这些名字，`deny` 移除名字，`mcp__<server>__*` 工具只出现在 `capability.mcpServers` 命名的服务器下。非空 `capability.skills` 清单会收窄技能目录。`memory.enabled: false` 会禁用五个 `memory_*` 工具；其余记忆字段仅为兼容旧规格而保留，不参与准入。

#### Token 影响

通过省略被拒绝的工具减少 schema token；启用记忆会增加记忆工具 schema 与 `@tomato/experimental-tool-memory` 注入的快照。

#### KV Cache 影响

改变任一清单都会改变可见工具 schema，并从第一个变化的 schema token 起使复用失效。

### 上下文压缩

#### 模型看到什么

当最近一次请求按路由模型的上下文窗口计价超过 80%，`compaction-basic` 会把机器人自身历史的较早部分替换成一条以压缩记录为框架的摘要，最新几轮原文保留；`tool-result-pruner` 把任何超过 8 KiB 的单条工具结果压缩为前 4 KiB 与后 1 KiB。provider 确认溢出时会强制做一次压缩，即使尚未到阈值。

#### Token 影响

该 Session 之后每次请求发送摘要而不是被替换的那段历史，长会话因此留在路由窗口之内，而不是一直增长到 provider 拒绝请求；每次压缩额外产生一次隐藏的摘要请求，按同一模型计价。

#### KV Cache 影响

替换会改变从压缩区间开始的请求前缀，因此下一次请求在该点之后无法命中 KV 缓存。从未到达阈值的会话保持原有前缀。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **Preset 只存在于进程内** — runtime 在首次使用时注册机器人隐藏 preset；Host 重启后必须在冷会话恢复前重新 prepare，未 prepare 就 prompt 的入口会以 `agent-preset/not-found` 失败。
- **Live Agent 保持其 generation** — rebind 或编辑机器人会注册下一个 generation，但已运行的 Agent 保持挂载时的组合。
- **没有规划循环** — 不解释 `GoalSpec.strategy`；runtime 驱动回合直到 run 结算，但不会自行重新规划以继续。
- **模型可用性只在准备时校验** — 在 Agent 创建前验证所选路由；部署之后移除该路由会让下一次模型请求失败。
- **不执行预算** — token、时间、成本与工具调用预算只记录在规格中，不执行；`goal.maxOutputTokens` 是唯一作用到模型请求上的输出限制，它约束每次请求而非整个 run。会话历史的边界由挂载的压缩组决定，而不是规格里的预算。
- **压缩行随部署而定** — preset 按名字挂载 `@tomato/compaction-basic`、`@tomato/command-compact` 与 `@tomato/compaction-tool-result-pruner`；未安装它们的部署会把该组合报告为不可用，而不是在缺少压缩的情况下运行。
- **单进程认领** — 两个共享同一存储的 Host 可能执行同一个排队 run；没有跨进程租约。
- **记忆依赖 Muse bundle** — 记忆服务与工具由 `@tomato/experimental-muse-bundle` 挂载；没有它们时机器人的记忆开关不生效。
- **只有 `memory.enabled` 改变机器人记忆** — `memory.read`、`memory.write`、`memory.recall` 与 `memory.retentionDays` 仅为兼容旧规格而保留，不参与运行时解释；机器人始终使用专属的 `robot:<id>` 命名空间与部署的记忆策略。显式 `memory.enabled: false` 会关闭记忆面——不再获得记忆快照、turn 捕获与 dreaming——但已记录的失败教训仍会注入，既有记录也不会被删除。
- **没有 agent-to-agent 传输** — A2A 规格字段只保存。
- **基线能力来自 preset** — 机器人 preset 通过各自的包挂载 `read`、`write`、`edit`、本平台 shell、`web_search`、`web_fetch` 与 app、项目及用户技能目录；没有挂载 `fs`、`shell`、`web` 或 `skills` provider 的部署会把该组合报告为不可用，而不是在没有这些能力的情况下运行。
- **配置技能是优先级而非过滤** — runtime 校验它们并写进 mission 文本，但会话技能目录仍列出 app 提供、项目内与用户目录中的全部技能，机器人才能回退到其他技能。
- **只有 web 工具遵循网络策略** — `capability.network` 决定是否挂载 `web_search` 与 `web_fetch`，但不会限制 shell 命令自行发起的网络请求。`capability.sandbox` 仍然只保存，真正生效的隔离来自权限 preset。
- **挂载属于部署工作** — runtime 从不启动 MCP 服务器或安装技能；它只收窄部署已提供的工具。
- **没有触发器或调度器** — run 只通过 provider 的 `start` 到达；cron、事件、webhook 与依赖触发器属于 `@tomato/experimental-robot-triggers`。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

None.

</details>