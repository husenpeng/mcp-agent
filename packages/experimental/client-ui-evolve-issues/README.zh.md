---
description: "轨迹视图顶部的待修复 issue 列表：evolve-detector 记录的可见 issue 行及其复发情况、模型写的原因与建议，以及使用者的忽略与修复决定。"
kind: "package-reference"
---

# @tomato/client-ui-evolve-issues

[English](README.md) | 中文

## 概述

打开某个会话的**轨迹**标签页，即可看到 `@tomato/evolve-detector` 从此前运行中记录的 issue：每条可见 issue 一行，最近出现的排在最前，显示模型写的标题、疑似原因与建议修复，每行右侧带**忽略**与**修复**操作。只有当检测器的存储域已打开且至少有一条可见 issue 时列表才出现；否则视图保持不变。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

本包随 Muse bundle 与检测器、策展器一同交付。Host 半侧需要 `typert` 注册表，并在 `storageDomain` 存在时读取它，因此该服务在从未加载检测器的 profile 里同样会激活；此时面板保持隐藏。浏览器半侧需要 Remote 载体、slot 注册表、locale 服务，以及修复操作用来发起会话的工作区与会话服务。

每行先显示策展器写下的标题，没有标题时显示检测器的单行摘要，然后是 issue 的出现次数、涉及的会话数以及所在的工作区目录。`regression` 状态的行带**复发**标签。**忽略**把该行移出列表，不改动其他内容。**修复**把该行标记为已修复，并把检测器生成的修复提示词作为新会话的第一条用户消息排入队列（提示词里的工作区取部署配置的 `fixWorkspace`，未配置时取该行最近观测到的工作区——桌面端自身的缺陷应归属它的源码仓库，而不是碰巧观测到失败的工作区）：issue 所属工作区已注册时在该工作区开会话，否则排入当前会话并在提示词前加一行说明该目录。两个操作都会重新加载列表；被拒绝或失败的操作会留下就地提示，首次读取失败则显示**重试**操作。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

Host 半侧是一个 `TypertRemoteService`（`evolveIssues`），用三个方法读写检测器的 `issues` 表：`list` 在存储域未打开时返回 `available: false`，否则返回 `open` 与 `regression` 行，最近出现者在前，最多 50 条，每条映射为携带检测器渲染摘要行的视图项；`ignore` 与 `fix` 对不存在或不可见的行分别以 `not-found` 或 `not-visible` 拒绝，否则把该行状态改写为 `ignored` 或 `fixed`，`fix` 还返回 `renderFixPrompt(row)` 与最近的工作区路径。浏览器半侧自行挂载生成的 Remote 贡献，因为中心的 `@tomato/api-remotes` 装配不能依赖实验包；随后通过 `ctx.slots.inject` 把面板注册进轨迹视图的 `conversation.trajectory.issues` 列表 slot。inject 面闭包记录调用方会话的 id，返回三个回调：`loadIssues` 与 `ignoreIssue` 解包 Remote 结果，`fixIssue` 先请求 Host，再通过 `uiWorkspace.connectWorkspace` 与 `openSession` 发起修复会话，或在所属工作区未注册时把加了本地化说明的提示词排入当前会话；所有发起失败都会写日志并以 `launch-failed` 回答。面板把已加载的行、正在执行操作的行与提示保存为局部状态，首次读取结束前不渲染任何内容。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [ui-trajectory](../../client/ui-trajectory/README.zh.md)——声明本面板所注册的 `conversation.trajectory.issues` slot 的视图。
- [evolve-detector](../evolve-detector/README.zh.md)——本包读取的 issue 行、其生命周期、摘要行与修复提示词。
- [evolve-curator](../evolve-curator/README.zh.md)——每行显示的模型写标题、疑似原因与建议修复。
- [ui-workspace](../../client/ui-workspace/README.zh.md)——修复操作用来发起会话的工作区导航。
- [muse-bundle](../muse-bundle/README.zh.md)——把本包与检测器、策展器组合在一起的可选 bundle。

-----

<a id="model-experience"></a>
## 模型体验

间接影响，经由修复操作：它把检测器渲染的修复提示词作为某会话的一条用户消息排入队列；列表、行内文案与忽略决定都留在客户端，不进入任何模型请求。

#### KV 缓存影响

无直接影响；本包既不组装也不发送提供方请求。点击修复会向它打开的会话或当前会话追加一条用户消息，会话日志像记录其他提示词一样记录它。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **修复只会发起到已注册的工作区或当前会话**——issue 所属工作区未注册时，提示词带着说明目录的一行文字发往当前会话；面板从不替使用者注册工作区。
- **列表是每次读取的快照**——行在挂载时以及每次操作后刷新；面板打开期间新记录的失败要到下一次读取才会出现。
- **不能编辑模型写的内容**——标题、原因与建议按策展器写下的原样显示；改写它们属于策展器的 `/evolve` 命令。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

测试位于 `tests/`：`host.spec.ts` 挂载生产存储栈（`StorageJson` + `StorageDomain`），打开检测器的域，并通过真实的 Cordis Context 驱动三个 Remote 方法；`panel.client.spec.tsx` 用桩回调渲染面板，断言文案、操作以及每次操作后的重新加载；`apply.client.spec.ts` 把浏览器半侧挂到 slot 注册表上，断言注册、inject 面与卸载。

</details>
