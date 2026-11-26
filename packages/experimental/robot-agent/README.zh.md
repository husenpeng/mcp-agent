---
description: "Agent preset 子插件：为挂载该机器人隐藏 preset 的每个 Agent 组装 mission prompt 以及工具与技能限制。"
kind: "package-reference"
---

# @tomato/robot-agent

[English](README.md) | 中文

## 概述

把一台机器人组装进每个挂载其隐藏 `robot:<id>` preset 的 Agent。该子行注册 `robot:mission` prompt section，并按机器人解析出的能力清单收窄全局工具与技能目录。机器人 runtime 为每台机器人注册一个隐藏 preset；同一份组合随后同时到达运行 Agent 与客户端恢复机器人会话时创建的 Agent。插件本身不新增工具、存储或传输。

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

runtime 使用机器人绑定的 spec 与当前部署构造该行配置：mission section 文本、解析后的全局工具 allow 清单（仅当需要按 MCP 工具或显式 allow 清单收窄目录时非空）、deny 清单（spec 禁止的工具，加上未启用记忆时被移除的记忆工具）、技能 allow 清单。插件需要 `systemPrompt` 与 `tools`；技能 registry 可选，只在 `skills` 非空时读取。

| 字段 | 含义 |
|---|---|
| `robotId` | 该 preset 所属机器人，仅用于诊断 |
| `promptText` | 由绑定的 spec revision 渲染出的 `robot:mission` section 文本 |
| `allow` | Agent 保留的全局工具名；省略或为空表示不收窄目录 |
| `deny` | Agent 不得使用的全局工具名 |
| `skills` | Agent 可加载的技能名；空表示不收窄目录 |

每个注册都是 preset scope 的 Cordis effect，移除该 preset generation 时 section 与两项限制一并解除。preset scope 是挂载该 generation 的 Agent 的父作用域，因此三项贡献会被每个 Agent 继承，也会被它们派生的 Agent 继承。

<a id="model-experience"></a>
## 模型体验

### 机器人组合

#### 模型看到什么

每个已挂载的 preset generation 对应一个 `robot:mission` system-prompt section，以及过滤后存活的工具 schema 与技能目录。

#### Token 影响

section 大小由 spec 的 mission、成功标准、停止条件与输出验收决定。工具与技能过滤只会减少 schema 与描述，不会新增。

#### KV Cache 影响

同一份注册 generation 的组合保持稳定。重新绑定或编辑机器人会注册新 generation，下一次冷启动的 Agent 从新的 prompt 前缀开始；已 live 的 Agent 保持其挂载时的 generation。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- 插件按机器人而非按 revision 组装 generation：rebind 会替换已注册的组合，已 live 的 Agent 在重建前保持旧 generation。
- memory 授权只会移除记忆工具；现有的 tool-memory 快照注入不会被该授权关闭。

<a id="dev-note"></a>
### 开发备注

`tools.restrict` 与 `skills.restrict` 需要 scoped context，并且只能命名注册时已存在的工具或技能。runtime 在首次使用时注册 preset——客户端或触发器第一次访问该机器人之后——因此部署的全局目录在限制清单校验前已经生效。