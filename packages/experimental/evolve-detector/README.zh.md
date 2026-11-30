---
description: "确定性自演化信号——未解决的工具重复失败、skill 加载追踪、每轮 skill 效果——供接入第二阶段记忆驱动策展的维护者使用。"
kind: "package-reference"
---

# @tomato/evolve-detector

[English](README.md) | 中文

## 概述

不调用模型，记录一轮对话证明了什么：哪些失败签名在 Session 内重复出现且其目标从未遇到成功、这一轮加载了哪些 skill、每次加载之后的调用结果如何。`/evolve scan` 列出当前工作区的第一类；按 skill 聚合的行是后续策展与退役阶段依赖的证据。本包不写 skill、不写规则、不写记忆记录。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与暂缓工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

挂在 `@tomato/experimental-tool-memory`（复用其失败签名身份）和 `@tomato/storage-domain` 之后。Muse bundle 不包含本包；需显式添加该行。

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

### 命令

| 命令 | 输出 |
|---|---|
| `/evolve scan` | 调用方 Session 所在工作区记录的每个未解决签名，最新消息在前，附 Session 数与失败次数 |
| `/evolve skills` | 所有已记录轮次按 skill 聚合的效果：加载次数、工具调用、失败、被中断的轮次 |

两者都读取检测器自己的存储域，所以回答的是此前 Host 运行记录的内容，而不只是当前 Session。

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

无，因为检测器只追加仅入日志的插件记录与存储行；它不注入 prompt 段、不注册工具，`/evolve` 的文本写入输入框。

#### KV 缓存效果

无；重放的 Session 没有这两条可忽略记录也有效，检测器存储的任何内容都不进入模型请求。

## 已知限制与暂缓工作

<a id="known-limitations-and-deferred-work"></a>

- **目标身份取主参数** —— 调用的目标从 `file_path`、`path`、`command`、`pattern`、`url` 或 `id` 读取，都没有时退回整个参数 JSON。对象在其他字段里的工具（`fill` 的 `uid`、`evaluate_script` 的 `function`）每组参数一个目标，所以换参数的成功不会解决先前的失败。签名分组本身仍正确；只是"被后续成功解决"这一判定变窄。
- **仅同一 Session** —— 跨 Session 重复但单个 Session 内从未重复两次的签名不在本包报告范围；`@tomato/experimental-tool-memory` 的 pitfall 负责该跨 Session 情形。
- **不做策展** —— 这些行是证据。把它们变成 skill 或规则及其所需的审查，属于第二阶段。

<a id="dev-note"></a>
### 开发备注

测试在 `tests/`：`detect.spec.ts` 穷举纯分组与聚合规则；`composition.spec.ts` 挂载生产存储栈（`StorageJson` + `StorageDomain`），通过真实注册表断言记录、持久化行和命令。
