---
description: "离线记忆整合（dreaming）：切分已存的记忆记录与会话历史，每个分块发一次有界模型请求得到合并/提案/提升计划并在没有轮次进行时应用，供运行或配置 dreaming 的维护者阅读。"
kind: "package-reference"
---

# @tomato/memory-dream

[English](README.md) | 中文

## 概述

整合记忆服务已存的内容：收集上次运行以来的情节窗口、拼装 Session 总结链、构建合并、提案与提升目标的工作表，然后每个分块发一次模型调用，取得经校验的计划并按配置的模式应用。自动运行只在最后一个轮次结束后的静默时间到期时开始，并在新轮次开始的瞬间中止，因此整合从不与对话争用。它依赖 `@tomato/experimental-memory` 与一条模型路由，游标保存在 `tomato_memory_dreams` 存储域中。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)
-----

<a id="use-this-package"></a>
## 使用本包

在 `@tomato/experimental-memory` 之后启用可选的 `@tomato/memory-dream` 插件。Muse bundle 会挂载它，其他组合需显式添加。`/memory dream status` 报告是否有一次运行到期，`/memory dream run` 可随时启动一次——包括在轮次进行中；这两条命令来自 `@tomato/experimental-tool-memory`，它可选地查询该服务。

### 何时运行

服务监听 `session/event`。`turn/start` 把在途轮次计数加一、清除待触发的静默计时器，并中止正在进行的整合；`turn/end` 把计数减一，最后一个结束的轮次会按 `idleDelayMs` 装上计时器。计时器触发时若没有轮次在途且工作表到期，就为刚刚结束的那个 Session 跑一轮，因此运行记录落在真实的 Session 日志里。运行途中开始的轮次会中止在途的模型调用：该轮报告 `skipped`，原因 `interrupted by a new turn`，游标保持原位，同一个分块在之后的静默窗口重试。卸载会清除计时器与控制器。

### 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `true` | 是否允许自动静默调度 |
| `idleDelayMs` | `20000` | 最后一个轮次结束后，自动运行开始前的静默时间 |
| `applyMode` | `report` | `report` 只记录将要做什么，`candidates` 把提案写成候选，`full` 直接合并与提升 |
| `provider` / `model` | 无 | 显式路由；必须成对提供。缺省时读取触发 Session 的最后一次请求头 |
| `maxTokens` | `1500` | 每次调用的输出上限 |
| `maxTokensPerChunk` | `4000` | 一个分块可携带的估算输入 token 上限 |
| `timeoutMs` | `30000` | 每次调用的截止时间 |
| `maxTargetsPerChunk` | `12` | 一个分块包含的工作表目标数 |
| `maxPlanOps` | `12` | 一次回复中接受的计划操作数 |
| `maxChunksPerRun` | `1` | 一次运行处理的分块数 |
| `minIntervalHours` | `24` | 两次运行之间的间隔小时数 |
| `minNewEpisodes` | `8` | 判定到期所需的新情节数 |
| `staleCandidateDays` | `30` | 仅有单条证据的候选达到多少天后进入工作表 |
| `minRepeatedFactEvidence` | `2` | 一条事实在情节中重复多少次后成为提升目标 |
| `pinnedBudget` | `20` | 置顶的工作区记录超过多少条后进入工作表 |
| `maxChainChars` | `10000` | 总结链超过该长度即视为需要回填的空洞 |

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 —— 点击展开</summary>

一次运行从 dream 域的 global 槽读取游标，收集 `watermark` 之后窗口内的 Session，并拼装其总结链。回填空洞与整合目标工作表由记忆服务的记录与情节派生；重复事实目标会排除失败观察以及以 `failed:`、`error:` 开头的事实，与记忆服务“失败观察永不提升”的规则一致。目标被切分成块——共享记录的目标留在同一个连通块里——每个分块成为一次请求，其回复被解析为计划；引用了该分块未携带的 id 的操作会被丢弃，计划按 `applyMode` 应用。`report` 模式下每个操作报告 `reported` 而不是 `applied`，试运行不会被读成已落库的变更。回复里没有有效 JSON 时追加一条 `chunk <i>: <reason>` 备注；计划合法但没有操作时追加 `chunk <i>: no operations planned` 并保留计划自带的 notes。提升是幂等的：同一 `(scope, entity, key)` 身份下已有当前记录且陈述相同值时，只把源情节标记到该记录；更新的冲突证据会取代该记录（保留其类别，仍为候选），更旧的冲突证据则归档到该记录而不写入；每次应用的提升都会把源情节标记 `promotedTo`，工作表因此不再反复出现同一事实。`targetsCovered` 统计本次运行处理的分块实际携带的目标数，`targetsPending` 统计运行留下的游标位置仍面对的目标数。游标、目标摘要与运行时间只在运行结束后推进；中断的运行不改动它们，因此从同一分块继续。

</details>

-----

<a id="model-experience"></a>
## 模型体验

### Dream 请求

#### What the model sees

每个处理的分块一次请求，携带固定的整合指令、渲染后的目标及其记录或情节，以及 Session 总结链。回复是 JSON 计划，其操作引用该分块携带的 id。确切的请求、回复、路由与结果都以 `plugin:memory-dream/run` 记录，因此一次运行看到的输入可从 Session 日志重建。操作状态属于运行报告而不属于回复：`report` 模式把每个计划操作标为 `reported`，试运行不会被读成已落库的变更。

#### Token effect

独立于回合：每个分块一次请求，受 `maxTokensPerChunk`、`maxTargetsPerChunk`、`maxTokens` 与 `maxChunksPerRun` 限制；不进入对话。被新轮次中止的静默运行会停止该请求，并且不会再发一次。

#### KV Cache effect

无；每个分块是独立请求，共享的 system 文本是一次运行内唯一稳定的前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 运行需要一条模型路由；既没有请求头又没有配置 `provider`/`model` 的 Session 会跳过运行，而不是猜测路由。
- 回填检测从不撰写缺失的总结：空洞只被报告，总结内容仍来自 capture 路径。
- `maxChunksPerRun` 默认为 `1`，较大的工作表需要多次运行才能覆盖完。
- 自动运行只由轮次边界驱动：Session 之外没有定时器或调度，从未收到 `session/event` 的 Host 不会自行整合。`/memory dream run` 仍是手动入口，并可在轮次进行中运行。
- 中断的运行保留同一分块并在之后的静默窗口重试；反复中断会让没有人手动运行的工单表长期停留。

### 开发备注

<a id="dev-note"></a>

<details>
<summary>维护者工作上下文 —— 点击展开</summary>

无。

</details>