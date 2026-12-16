---
description: "确定性自演化信号——未解决的工具重复失败、skill 加载追踪、每轮 skill 效果——供接入第二阶段记忆驱动策展的维护者使用。"
kind: "package-reference"
---

# @tomato/evolve-detector

[English](README.md) | 中文

## 概述

不调用模型，记录一轮对话证明了什么：哪些失败签名在 Session 内重复出现且目标从未遇到成功、这一轮加载了哪些 skill、每次加载之后的调用结果如何。同一个监听器把每次工具失败与中断异常折叠成跨 Session 的 issue 列表，在另一个 Session 复发的失败因此也落成一条持久记录。`@tomato/evolve-curator` 通过 `/evolve scan` 读取第一类；按 skill 聚合的行是它的证据。本包不写 skill、不写规则、不写记忆记录，也没有任何东西进入模型。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与暂缓工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

挂在 `@tomato/experimental-tool-memory`（复用其失败签名身份）和 `@tomato/storage-domain` 之后。Muse bundle 把它和 `@tomato/evolve-curator` 一起挂载，后者拥有读取这些行的 `/evolve` 命令。

```yaml
- id: optional-evolve-detector
  name: '@tomato/evolve-detector'
  config:
    unresolvedThreshold: 2
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `unresolvedThreshold` | `2` | 一个签名在一个 Session 内失败多少次才算未解决 |
| `maxUnresolvedPerSession` | `20` | 一轮最多记录多少个未解决签名；多出的按最旧先丢 |
| `maxCallsPerTurn` | `2000` | 一轮最多缓冲多少次工具调用；超出的调用不再记录 |
| `issueWindowHours` | `336` | issue 行保留出现次数的时长（小时）；超时后重新计数 |
| `maxIssuesPerTurn` | `30` | 一轮最多贡献多少条 issue 事件；多出的按最旧先丢 |

### 读取 issue

一条 issue 是一个失败身份加上它的复发情况：工具失败、中断异常（`error`、`max-tokens`、`orphaned`，以及 `hook` 取消），或插件自身一次失败的运行（`runtime`）。身份保留来源、工具、结构化错误码与归一化细节——数字、引号内名字、路径、字体族名、Figma 样式 setter 都变成占位符——因此一个覆盖多种原因的码（`INTERNAL`、`CAPABILITY_MISSING`）仍会分出不同的行。工具失败在同一 Session 第二次出现、或在窗口内跨两个 Session 出现时开行；中断异常首次出现即开行。之后状态沿 `tracking → open` 变化。另外两个状态是人通过 `/evolve` 给出的判定：标记 `fixed` 之后再次出现转为 `regression`；标记 `ignored` 之后仍累计出现次数与引用，但不再重新打开。无论此前是什么状态，超过 `issueWindowHours` 的行都会作为 `tracking` 重新开始。`renderIssues` 打印某个 workspace 的 open 与 regression 行；`renderFixPrompt` 把一条行渲染成修复会话的首条用户消息，client 无需自行拼装 issue 即可发起该会话；调用方传入归属仓库时，它会写出该仓库，用于修复归属不在观测到失败的那个工作区的失败。两者围绕数据的文案是中文；工具名、错误码与归一化细节保持原样。

### 读取行

检测器不注册命令也不注册工具。`@tomato/evolve-curator` 通过 `/evolve scan` 与 `/evolve skills` 渲染这些行，本包导出这两个子命令调用的纯渲染函数：`renderScan(rows, workspace)` 按签名为一个工作区聚合未解决行，`renderSkillTotals(rows)` 按 skill 汇总效果行。两者都读取 `tomato_evolve` 域，所以回答的是此前 Host 运行记录的内容，而不只是当前 Session。它们的标题与标签是中文；列出的值则是行自身的数据。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

检测器从 `tools/post-execute` 缓冲一轮的工具调用（只含根调用；脚本内的嵌套调用只经其外层调用计入）。结果为错误且错误码既非 `ABORTED` 也非 `ABORTED_BEFORE_DISPATCH` 的调用算失败；取消不说明签名有问题。每个失败携带 `@tomato/experimental-tool-memory` 由工具名和错误码推出的身份，无错误码时用归一化消息，所以该包提升的 pitfall 与本包报告的未解决签名在"什么失败了"上不会分歧。

`turn/end` 时，`scanUnresolved` 按签名分组，保留达到 `unresolvedThreshold` 且此后没有任何工具在其任一目标上成功的组。"目标上的成功"指任意工具在该目标上成功，与 `tool-memory` 的换工具恢复一致：一旦有东西成功，Session 就找到了路。同一轮的 `skill` 调用变成效果行；每行计入该次加载之后的工具调用，加载调用本身不计。两类结果都先作为插件记录写入 Session 日志，再按调用方的 `header.cwd` 写入 `tomato_evolve` 域，让这些行在该阶段到来之前就已存在。

该域使用 `per-record` 布局和路径安全的键；每个键段都经编码，携带消息的签名不会破坏文件名。

</details>

-----

<a id="model-experience"></a>
## 模型体验

无，因为检测器只追加仅入日志的插件记录与存储行；它不注入 prompt 段，也不注册工具或命令。

#### KV 缓存效果

无；重放的 Session 没有这两条可忽略记录也有效，检测器存储的任何内容都不进入模型请求。

## 已知限制与暂缓工作

<a id="known-limitations-and-deferred-work"></a>

- **目标身份取主参数** —— 调用的目标从 `file_path`、`path`、`command`、`pattern`、`url` 或 `id` 读取，都没有时退回整个参数 JSON。对象在其他字段里的工具（`fill` 的 `uid`、`evaluate_script` 的 `function`）每组参数一个目标，所以换参数的成功不会解决先前的失败。签名分组本身仍正确；只是"被后续成功解决"这一判定变窄。
- **仅同一 Session** —— 跨 Session 重复但单个 Session 内从未重复两次的签名不在本包报告范围；`@tomato/experimental-tool-memory` 的 pitfall 负责该跨 Session 情形。
- **不做策展** —— 这些行是证据。把它们变成 skill 或规则及其所需的审查，属于第二阶段。

<a id="dev-note"></a>
### 开发备注

测试在 `tests/`：`detect.spec.ts` 穷举纯分组与聚合规则；`issues.spec.ts` 穷举 issue 身份、生命周期、渲染函数与修复提示；`composition.spec.ts` 挂载生产存储栈（`StorageJson` + `StorageDomain`），通过真实注册表断言记录，并经挂载的策展器断言 `/evolve` 读回的持久化行。
