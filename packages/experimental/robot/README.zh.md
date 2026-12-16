---
description: "有版本机器人规格、机器人实例、run 与 agent-to-agent 契约字段的服务定义。"
kind: "package-reference"
---

# @tomato/experimental-robot

[English](README.md) | 中文

## 概述

`@tomato/experimental-robot` 定义机器人平台的持久词汇与 `ctx.robots` 服务契约：有版本的规格、绑定到某一个精确 revision 的机器人实例、带明确生命周期状态的 run，以及 agent-to-agent 准入字段。它不添加提供者、持久化、执行、传输、工具或提示文本；这些全部由已安装的提供者拥有。它还提供机器人模板注册表：一个独立的内存型 `ctx.robotTemplates` 行，列出可聘用的起点。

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

本包是服务定义，不是提供者。加载一个由插件继承 `Robots` 的包；该子类注册为 `ctx.robots` 并实现每个抽象操作。

- 消费者注入 `robots`，调用 `publish`、`revision`、`specs`、`instantiate`、`rebind`、`install`、`remove`、`robot`、`robots`、`start`、`cancel`、`advance`、`finish`、`attachSession`、`run` 和 `runs`。
- 规格在 `capability` 中声明可解析依赖：技能、插件（按部署加载的模块名）和 MCP 服务器。`install` 记录某次部署已在精确 revision 上校验通过；`remove` 只删除机器人实例。
- 无论部署如何安排，每台机器人都组合同一份能力基线：`read`、`write`、`edit`、本平台 shell（`bash`，Windows 上为 `pwsh`）、带 `skill` 加载器的 app、项目与用户技能目录、部署挂载对应宿主服务时的 `ask_user_question`、`todo_write`、`get_goal`/`create_goal`/`update_goal` 与 `subagent`/`subagent_fork`/`send_message`/`list_agents`/`wait_agent`/`list_subagent_models`，以及 `capability.network` 不为 `none` 时的 `web_search` 与 `web_fetch`。runtime 在机器人 preset 自身中挂载这些工具，`capability.tools.allow`/`deny` 只过滤周边目录；`withoutBaselineTools` 是所有组合都执行的过滤。
- `capability.skills` 是优先级：mission 文本先列出这些技能，技能目录仍列出 app 提供、项目内与用户目录中的全部技能，机器人才能回退到其他能力。
- 规格可在 `goal.model` 中以 provider 与模型 id 指定每个 run 使用的模型；省略时沿用执行该规格的部署默认模型。解析并校验该路由由执行 provider 负责，因为只有它知道当前部署提供哪些 provider 与模型。
- `goal.maxOutputTokens` 限制一次 run 中每次模型请求的输出 token 数。一条助手回复就是一次请求，因此一轮里发起多次请求时，这个上限分别作用于每一次而不是它们的总和；省略时沿用适配器配置的上限或提供方自带的默认值。填超过提供方实际接受的值会让请求失败，因此部署真实容量就是上限。
- 服务没有配置字段。
- `isTerminalRunState` 是纯谓词，任何进程无需该服务即可调用。
- `ctx.robotConversations.prepare(robot)` 解析并注册机器人的隐藏组合，`open(robot)` 创建一条绑定它的会话 Session。执行提供者实现该 seam；Remote 控制器委托给它，而不是自己组合 Agent。
- `robotMissionText(spec)` 渲染 preset 子插件与执行者共享的 `robot:mission` section，因此同一机器人的会话与 run 看到相同的 mission 文本。
- 会话 Session 写入带 robot id 的 `plugin:robot/conversation`；`robotConversation` projection 把该链接暴露给客户端而无需重放日志。`robotRun` record 仍保留在 run Session 上，也覆盖旧 Session。
- 将 `@tomato/experimental-robot/templates` 作为单独一行挂载，即可提供 `ctx.robotTemplates`。模板包在 `ctx.effect` 中调用 `register(template)`；id 重复时抛错，每次变更都会发出携带 `templates` 的 `robot/changed`。
- `templateSpec(template, locale, name?)` 生成一次聘用要发布的完整规格；`templateText(template, locale)` 依次按精确语言（如 `zh-CN`）、其语种（`zh`）、`en` 选择文案。结果与模板不共享任何数组，因此修改已聘用的机器人不会改动模板。

提供者负责规格校验、持久化、执行和传输。本包只声明调用方可以依赖的行为。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部 — 点击展开</summary>

抽象类构造函数绑定 Cordis 服务 key，因此同一 context 中的第二个提供者会按标准重复服务规则报错。实现本身是四条契约：

- 已发布的 revision 只追加。revision `n + 1` 取代 `n`，已有 revision 永不改变。
- `instantiate` 把一个机器人绑定到一个精确 revision。发布更新的 revision 不会移动已有机器人。
- `start` 只从 `idle` 接受 run；机器人在 `provisioning`、`paused`、`failed` 或 `stopped` 时拒绝。
- `install` 记录调用方已校验当前绑定 revision 的声明依赖可用；`rebind` 在 revision 变化时清除安装记录，`remove` 只删除实例，保留规格与运行记录。
- `cancel` 是协作式的。已经到达终态的 run 保持该状态。
- `prepare` 在报告成功前校验每个声明依赖、模型路由与权限 preset；`open` 在返回前写入会话链接并应用权限 preset。

身份是编译期品牌，因此 `RobotId` 不能用在期望 `RunId` 的位置。本包没有运行时身份、存储或 I/O。[源码](src/index.ts)与[类型](src/types.ts)就是完整契约。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [机器人平台产品架构](../../../.agents/notes/proposed/architecture/2026-10-29-robot-platform-product-architecture.zh.md)——产品形态、运行时、A2A、记忆与交付决策。
- [Agent Teams](../../team/agent-team/README.zh.md)——本契约在生产机器人中取代的实验性会话内 roster、邮箱与任务看板。

-----

<a id="model-experience"></a>
## 模型体验

无，因为本服务定义不添加自己的提示、工具或上下文。

#### KV Cache 影响

安装本定义不会改变任何模型请求；提供者拥有自己的提示段落与工具 schema。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **本包没有提供者** —— 单独加载它不会创建 `ctx.robots` 服务。必须由提供者继承 `Robots`；在安装之前不存在任何机器人操作。
- **没有持久化或控制面日志** —— revision、机器人和 run 只作为契约类型存在。持久存储、回放与投影属于提供者。
- **没有校验实现** —— 契约要求 `publish` 做校验，但 schema 与诊断属于提供者。
- **没有 agent-to-agent 传输** —— 信封、邮箱、投递与重试字段随 A2A 包提供。
- **这里没有会话执行者** —— seam 只声明契约；注册隐藏 preset 并创建 Session 的 runtime 拥有实现。
- **基线是组合出来的，不落库** —— 没有任何规格字段选择这些工具或它们的配置，因此部署对 `tool-fs` 或 `tool-web` 的调优不会传递到机器人；只有 `capability.network` 会改变基线组合。
- **没有客户端界面** —— 机队视图、机器人详情、任务看板、run 追踪与收件箱在客户端包落地前不存在。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>