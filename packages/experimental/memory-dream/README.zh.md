---
description: "按工作区经时间、活跃量与文件 CAS 锁门控的后台四阶段记忆整合智能体（定向、收集、整合、修剪），供运行或配置 dreaming 的维护者阅读。"
kind: "package-reference"
---

# @tomato/memory-dream

[English](README.md) | 中文

## 概述

使用对标 Claude Code AutoDream 的沙盒后台四阶段工具调用智能体整合长期记忆：先通览现有记忆与候选，再从情节、窄范围会话检索和只读代码库核验收集近期信号，随后直接合并重复与修正矛盾，最后在置顶预算内修剪过时条目。调度在轮次结束时按 `(owner, workspace)` 逐层执行成本递增的门控，通过文件 CAS 锁协调多进程并发，并在 `tomato_memory_dreams` 存储域中按工作区保存状态。它依赖 `@tomato/experimental-memory`、`@tomato/session-query`、`@tomato/storage-domain` 与一条模型路由。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)
-----

<a id="use-this-package"></a>
## 使用本包

在 `@tomato/experimental-memory` 之后启用可选的 `@tomato/memory-dream` 插件。Muse bundle 以 `full` 模式挂载它，其他组合需显式添加。`/memory dream status` 报告当前工作区的门控状态，`/memory dream run` 立即触发一次整合，`/memory dream dry-run` 以 `report` 模式预览变更；三条命令均来自可选查询本服务的 `@tomato/experimental-tool-memory`。

### 何时运行

服务监听 `session/event` 的 `turn/end`，按该会话的 `(owner, workspace)` 依次通过五层成本递增的门控：`enabled` 开关（内存）、当前进程未在运行（内存）、距该工作区上次成功整合已满 `minIntervalHours`、时间门通过后距上次活跃度扫描已满 `scanThrottleMs`、以及自水位以来满足 `minNewSessions` 个新会话或 `minNewEpisodes` 条新情节之一，最后获取该工作区的文件 CAS 锁。后台整合一旦启动即独立完成，不再因新轮次开始而中止，只受 `maxSteps`、`maxTotalTokens`、`timeoutMs` 与插件卸载约束。智能体命名空间只按自己的情节判定——一条已记录情节即视为确有工作，机器人因此自动整合而不必手动触发——并使用 `robotMaxTotalTokens` 预算，system prompt 中写明该命名空间的职责。若一次运行在应用任何记忆改动之前就耗尽步数或 token 预算，则保留原水位并回滚冷却，让同一单元之后重试而不是被跳过。后台整合实际改动记忆时会向触发会话追加一条轻量提示；零变更时保持静默。

### 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `true` | 是否启用自动后台整合 |
| `applyMode` | `full` | `full` 直接写入整合结果；`report` 只记录试运行意图而不修改已存记忆 |
| `provider` / `model` | 无 | 显式路由；必须成对提供。缺省时读取触发 Session 的最后一次请求头 |
| `reasoningEffort` | 无 | 可选的适配器推理档，透传给 dream 模型调用 |
| `minIntervalHours` | `24` | 同一工作区两次成功整合之间的最短小时数 |
| `minNewSessions` | `5` | 满足活跃量门控所需的水位后新会话数 |
| `minNewEpisodes` | `8` | 满足活跃量门控所需的水位后新情节数 |
| `scanThrottleMs` | `600000` | 时间门通过后两次活跃度扫描之间的最短毫秒数 |
| `lockStaleMs` | `3600000` | 崩溃进程遗留锁文件被自动接管前的毫秒数 |
| `lockDir` | `<tomatoHome>/memory/locks` | 存放按工作区文件 CAS 锁的目录 |
| `maxSteps` | `12` | 单次整合运行的最大模型步数 |
| `maxTokensPerStep` | `4096` | 单步模型输出 token 上限 |
| `maxTotalTokens` | `100000` | 单次运行所有步骤合计的未缓存输入与输出 token 上限；缓存前缀重读不计入 |
| `robotMaxTotalTokens` | `60000` | 单个智能体命名空间运行的同类未缓存输入与输出预算上限，并受 `maxTotalTokens` 封顶 |
| `timeoutMs` | `180000` | 单次整合运行的总截止时间（毫秒） |
| `pinnedBudget` | `20` | 启动记忆快照中置顶工作区记录的目标上限 |

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 —— 点击展开</summary>

按工作区的状态（`lastRunAt`、`watermark`、`lastStatus`、`lastSummary`、`lastMutations`）存放在 `tomato_memory_dreams` 版本 2 的 `workspaces` 表中（`compatibleVersions: [1]` 可平滑打开旧版全局游标文件）。多进程并发安全使用按 `(owner, workspace)` 隔离的锁文件，其 `mtime` 记录上次整合时间、正文记录持有者 PID：获取时写入 PID 后重读确认 CAS 胜出，成功的 `full` 运行清空 PID 并刷新 `mtime`，失败、中止或 `report` 干跑则清空 PID 并用 `utimes` 回滚 `mtime` 以免吞掉时间窗口。整合智能体直接通过 `ctx.llm.prepareCall` 执行而不向 `ctx.sessions` 注册新会话，从而避免递归触发 `session/event` 或污染会话列表。工具集提供记忆读写（`dream_memory_overview`、`dream_list_episodes`、支持可选 `occurredAt` 的 `dream_memory_save`、`dream_memory_confirm`、`dream_memory_delete`、`dream_memory_pin`、`dream_memory_link`）、限定当前工作区的窄范围会话检索（`dream_search_sessions`、`dream_read_session_snippet`）以及经 `realpath` 边界约束的只读代码核验（`dream_workspace_glob`、`dream_workspace_grep`、`dream_workspace_read`）；缺少可读本地目录时自动省略工作区文件工具。若模型第 1 步仅输出文本未调工具，循环会注入一次纠偏提示要求调用 `dream_memory_overview`，仍未调用则记 `skipped` 并回滚锁以免吞掉冷却窗口；预算用至 75% 或剩余最后 3 步时注入收尾提示以保证完成 Phase 3/4 写操作。每次运行都在触发会话写入 `plugin:memory-dream/run`（version 2），包含路由、提示词、有界工具轨迹与结构化结果。`dream_memory_overview` 在独立的 16,000 字符分段预算内渲染：优先列出当前工作区的有效记录与未确认候选，完整值放不下时 Profile 记录退化为 `id` 与 `entity/key` 紧凑索引，最近摘要使用剩余空间；被省略的行会明确计数，而不是按原始字符硬截断。

</details>

-----

<a id="model-experience"></a>
## 模型体验

### Dream 智能体循环

#### What the model sees

从固定四阶段系统提示（定向、收集、整合、修剪与索引）与简短工作区头开始的有界多步工具调用对话。模型只调用沙盒内的 dream 工具（记忆、工作区会话窄搜与只读工作区文件核验），最终输出一段简洁的纯文本摘要。完整提示、工具轨迹、路由与结果记入 `plugin:memory-dream/run`；仅当后台 `full` 整合产生至少一次改动时，才向触发会话追加一条简短的 `notice` 形态上下文消息。

#### Token effect

独立于对话轮次：每次运行最多执行 `maxSteps` 步模型调用，受 `maxTokensPerStep`、`maxTotalTokens` 与 `timeoutMs` 硬顶限制。`maxTotalTokens` 只计入未缓存的输入 token 与输出 token，因此把只追加的前缀作为缓存重读不会消耗预算；若某一步的估算 prompt 加上输出放不进该路由声明的上下文窗口，则在发送前拒绝。常规工具输出截断在 `MAX_TOOL_OUTPUT_CHARS`（8000 字符），记忆总览使用独立的 16,000 字符分段预算，避免大型工作区撑爆上下文。

#### KV Cache effect

单次整合运行内部，系统提示、工具声明与前序工具调用历史均为只追加前缀，支持提示词缓存的提供方可在同一次运行的后续步骤中复用前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 运行需要支持工具调用的模型路由；既没有请求头又没有配置 `provider`/`model` 的 Session 会跳过运行，而不是猜测路由。
- 自动运行由 `turn/end` 驱动：从未处理过会话轮次的 Host 不会自行整合，`/memory dream run` 仍是手动入口。
- 只读代码核验读取位于 `view.workspace.path` 的本地文件系统；没有本地目录的远程或虚拟工作区会跳过文件工具，仅整合记忆与会话记录。

### 开发备注

<a id="dev-note"></a>

<details>
<summary>维护者工作上下文 —— 点击展开</summary>

无。

</details>
