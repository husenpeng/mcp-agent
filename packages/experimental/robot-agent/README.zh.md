---
description: "Agent preset 子插件：为挂载该机器人隐藏 preset 的每个 Agent 组装 mission、能力基线、技能目录、工具过滤与网络策略。"
kind: "package-reference"
---

# @tomato/robot-agent

[English](README.md) | 中文

## 概述

把一台机器人组装进每个挂载其隐藏 `robot:<id>` preset 的 Agent。该子行加入 `robot:mission`、`robot:clarify-requirements` 与 `robot:capability-ladder` 三个 section，挂载能力基线——文件 `read`/`write`/`edit` 与 `glob`/`grep` 发现工具、本平台 shell、网络策略允许时的 web 工具、带 `skill` 加载器的 app、项目与用户技能目录，部署挂载 question 服务时的 `ask_user_question`，以及部署的往期会话检索工具——并收窄周边工具目录。同一份组合同时到达运行 Agent 与客户端恢复机器人会话时创建的 Agent。插件本身不新增存储或传输。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

`@tomato/experimental-robot-runtime` 行会在一个隐藏 preset 中注册本插件；不要单独挂载它，因为 preset scope 提供它要参与组装的 Agent 组合：

```yaml
- id: robot-runtime
  name: '@tomato/experimental-robot-runtime'
```

runtime 使用机器人绑定的 spec 与当前部署构造该行配置：mission section 文本、解析后的工具 allow 清单（仅当需要按 MCP 工具或显式 allow 清单收窄目录时非空）、deny 清单（spec 禁止的工具，加上未启用记忆时被移除的记忆工具）、出网策略。runtime 会把基线能力名从这两份清单中剔除，因为该行总是挂载它们；只列出基线能力的 allow 清单因此不再收窄周边目录，基线本身保持不变。插件需要 `systemPrompt` 与 `tools`。

| 字段 | 含义 |
|---|---|
| `robotId` | 该 preset 所属机器人，仅用于诊断 |
| `promptText` | 由绑定的 spec revision 渲染出的 `robot:mission` section 文本 |
| `allow` | Agent 在基线之外保留的工具名；省略或为空表示不收窄目录 |
| `deny` | Agent 不得使用的工具名；基线名称无效 |
| `network` | `none` 不挂载 web 工具；`allowlist` 与 `any` 挂载。默认 `any` |

该行通过 `@tomato/tool-fs`、`@tomato/tool-fs-search`（该包要求显式的分页选择，因此这里固定为发行 bundle 使用的 `sampleOverCapGlobResults: false`）、`@tomato/tool-bash`（Windows 上为 `@tomato/tool-pwsh`）、`@tomato/tool-web`、`@tomato/tool-skill`、`@tomato/tool-ask-user`、`@tomato/tool-session-query`（部署提供 `sessionQuery` 时挂载）、`@tomato/tool-goal` 与 `@tomato/command-goal`（部署提供 `goals` 时挂载）、`@tomato/tool-todo`（部署提供 `sessionProjections` 时以 `allowParallelInProgress: true` 挂载），以及 `@tomato/tool-subagent`（`spawn` 与 `fork`）和 `@tomato/tool-subagent-control`（部署提供 `subagents` 时挂载）挂载基线能力，各包保留自己的默认配置；因此在把 agent 工具按 preset 组合的部署里，每台机器人依然拥有相同的文件、shell、web 与技能能力。没有挂载 `fs`、`shell`、`web` 或 `skills` provider 的部署无法激活这些行，preset registry 会把该机器人组合报告为不可用，而不是悄悄丢失基线能力后继续运行。spec 的 `capability.skills` 是优先级而不是过滤：runtime 在 mission 文本中列出这些技能，技能目录列出 app 提供、项目内与用户目录中的全部技能，能力阶梯才能找到替代方案。宿主目录负责这部分本地发现：机器人 bundle 会重新启用宿主的 `skill-filesystem` 行，因此机器人会话、安装校验与编辑器技能选项共用同一份目录。

`robot:clarify-requirements` section 把需求访谈写进组合本身：每个任务在动手之前，先与用户逐个问题地确认对象、交付物、边界与验收；这段文本点名随包的 `grilling` 技能，因此技能目录列出它的机器人会加载完整方法。访谈文本是代码而不是配置，所以在任何部署里都会到达每台机器人，包括技能目录不提供随包技能的部署。`ask_user_question` 会把每个问题变成 Chat 界面渲染的表单卡片；没有应答方的 Session 会以 `NO_PROVIDER` 拒绝该调用，此时 section 要求改用纯文本提问。

每个注册都是 preset scope 的 Cordis effect，移除该 preset generation 时三个 section、基线行与工具限制一并解除。preset scope 是挂载该 generation 的 Agent 的父作用域，因此每项贡献都会被每个 Agent 继承，也会被它们派生的 Agent 继承。

<a id="model-experience"></a>
## 模型体验

### 机器人组合

#### 模型看到什么

每个已挂载的 preset generation 对应 `robot:mission`、`robot:clarify-requirements` 与 `robot:capability-ladder` 三个 section、基线工具 schema 及其 prompt 指引（挂载 question 服务时包含 `ask_user_question`）、会话技能目录，以及过滤后存活的周边工具 schema。

#### Token 影响

section 大小由 spec 的 mission、配置技能、成功标准、停止条件与输出验收决定，另加固定的访谈与能力阶梯文本。基线会为每台机器人加上文件、shell、web 与技能的 schema，技能目录列出 app、项目与用户技能。工具过滤只会减少周边 schema 与描述。

#### KV Cache 影响

同一份注册 generation 的组合保持稳定。重新绑定或编辑机器人会注册新 generation，下一次冷启动的 Agent 从新的 prompt 前缀开始；已 live 的 Agent 保持其挂载时的 generation。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- 插件按机器人而非按 revision 组装 generation：rebind 会替换已注册的组合，已 live 的 Agent 在重建前保持旧 generation。
- memory 授权只会移除记忆工具；现有的 tool-memory 快照注入不会被该授权关闭。
- 基线行保留各包默认配置；部署在自己组合里对 `tool-fs` 或 `tool-web` 的调优不会传递给机器人副本，spec 也无法更改它们。
- `network: allowlist` 会挂载 web 工具但不执行任何主机名单，因为目前没有按机器人配置的主机白名单；要移除网页访问请用 `none`。
- `network: none` 只移除 `web_search` 与 `web_fetch`，不会限制 shell 命令自行发起的网络请求，后者由已挂载的沙箱与权限策略决定。
- `capability.skills` 不再收窄目录：机器人可以加载目录中的任何技能，能力阶梯正是依赖这一点找到替代方案。
- 本地发现依赖宿主的 `skill-filesystem` 行：组合了机器人 bundle 却禁用该行的 profile 只能看到 app 提供的技能。
- 需求访谈固定在包内：没有 spec 字段或部署设置可以调整或关闭它，连自身输入已经把需求写清的机器人也会读到同一段文本。
- 访谈只能通过 Agent 所在会话触达用户。没有人在看的触发式运行无人应答，因此该 section 要求模型把未决问题与假设写进运行的答案里。
- `ask_user_question` 只在部署提供 `userQuestions` 时挂载；没有该服务的 profile 保留纯文本访谈，而没有任何 Client 正在显示的会话会以 `NO_PROVIDER` 拒绝该调用。

<a id="dev-note"></a>
### 开发备注

`tools.restrict` 需要 scoped context，并且只能命名本 preset 挂载行之外已存在的工具。runtime 在首次使用时注册 preset——客户端或触发器第一次访问该机器人之后——因此部署的全局目录在限制清单校验前已经生效。同一 scope 的限制无法命名本 preset 自己挂载的行，因此 runtime 直接从过滤清单中移除基线名称，而不是原样传入。