---
description: "已观察文件（observed-file）文件系统策略插件：面向选择或排查受防护写入、删除与编辑行为的部署方与维护者。"
kind: "package-reference"
---

# @tomato/fs-observation-policy

[English](README.md) | 中文

## 概述

`@tomato/fs-observation-policy` 要求 agent（智能体）先读取文件，文件系统工具才可覆盖或删除它，并在文件自读取后发生变化时拒绝变更、清楚提示重新读取后重试。字面量 `edit` 不需要先读：它以被替换的文本为锚点，因此未读文件不会像全文件写入那样丢失内容，而会话确实读过的文件仍会用其版本为编辑提供防护。需要写入前读取安全性的部署请选择它；由于观察记录不持久化，恢复的会话必须重新读取目标。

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

`fs/delete-intent` 要求存在观察：未见源以 `FS_NOT_OBSERVED` 失败，确认缺失的源以 `FS_NOT_FOUND` 失败，存在源提供观察到的版本。补丁的更新操作与移动源复用 `fs/edit-intent`；移动目标复用 `fs/write-intent`。

当部署希望模型在覆盖或删除文件之前先读取该文件时，把本插件与 `ctx.fs` 后端及 `@tomato/tool-fs` 工具一起加载。插件不注入任何服务；它只监听工具分派的 `fs/*` 事件。[`@tomato/base`](../../bundle/base/cordis.patch.yml) 挂载了 `fs-observation-policy` 行，因此叠加 base 的 profile 带有该防护；希望直接使用裸提供方的部署在该行写 `disabled: true`。

### 最小组合

先加载后端，再加载本插件，最后加载工具。策略监听器应当是 `fs/*` 意图 slot 上第一个注册的决策器。

```yaml
- name: '@tomato/fs-local'
- name: '@tomato/fs-observation-policy'
- name: '@tomato/tool-fs'
```

### 对模型而言的变化

挂载策略后，`write` 可以创建新文件，但拒绝覆盖会话未读取过的现有文件；`delete` 拒绝未读目标；自读取以来发生变化的文件以 `FS_STALE_VERSION` 失败。`edit` 可以替换会话从未读过的文件中的唯一字面匹配，并在会话读过该文件后把观察到的版本作为比较并交换基础。缺失也会被记录：读取缺失文件会把它标记为确认缺失，因此随后的 `write` 可以通过防护创建流程重新创建它。会话恢复后不携带任何已观察状态，因此必须重新读取文件，防护变更才能再次成功。

### 配置

| 字段 | 默认值 | 效果 |
|---|---|---|
| `editRequiresObservation` | `false` | 为 `true` 时，对会话从未观察过的目标执行字面量编辑会以 `FS_NOT_OBSERVED` 拒绝，恢复编辑前读取。 |

字面量编辑是以它命名的文本为锚点的替换：提供方在自身锁内把 `old_string` 与当前内容匹配，因此未读文件要么精确匹配、要么保持不变地失败。因此默认只由防护覆盖全文件替换与删除，而字面量编辑仅会在会话观察过该文件后获得版本检查。

### 失败与恢复

未读的 write、delete 或严格模式下的 edit 以代码 `FS_NOT_OBSERVED` 和策略原因 `<verb> requires reading "<path>" first` 失败；对被观测为缺失的目标执行变更以 `FS_NOT_FOUND` 失败。`edit` 工具会把第一次严格拒绝处理成一次重读加同一次字面量编辑的重试，因此只有在 `tool-fs` 行关闭 `recoverUnobservedEdit` 或重试再次被拒时，拒绝才会到达模型。工具把策略和提供方的未读失败统一为 `cannot modify "<path>": file has not been read — read the file, then retry`，同时保留错误码和原始原因。在外部删除的文件上遵循该恢复指令会记录缺失，因此下一次防护写入可以重新创建它，而不会覆盖并发创建者。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

本节解释策略插件背后的设计决策，并指出实现它们的代码位置；可观察行为已在[使用本包](#use-this-package)中完整说明。

### 设计理念

插件建立在两个想法之上：

- **事件门禁，而非方法服务。** 插件只通过 `fs/*` 事件影响外部世界，因此不注册 `ctx.fsPolicy` 服务，也没有公开方法。移除它不会在服务注入边界破坏 `@tomato/tool-fs`——工具会直接落到裸提供方。
- **已观察状态是先前观察记录。** 一张以所有者为弱键、记录各目标的映射表持有三种逻辑状态——未见、确认缺失、存在于某个版本。插件本身不执行任何文件系统 I/O；它把记录的状态转换为提供方的可选防护，由提供方执行原子新鲜度检查。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 四个 `fs/*` 监听器与已观察状态门禁 |
| [`src/types.ts`](src/types.ts) | 不透明事件参与者形态，从中派生所有者会话 |

### 决策流程

`fs/write-intent` 把未见或缺失状态映射为防护创建，把存在状态映射为防护替换。`fs/edit-intent` 把存在状态映射为其版本防护，把缺失状态映射为 `FS_NOT_FOUND`，把未见状态映射为提供方的无条件编辑——在 `editRequiresObservation` 下则映射为 `FS_NOT_OBSERVED`。`fs/delete-intent` 以 `FS_NOT_OBSERVED` 拒绝未见状态。`fs/observed` 为不透明所有者和目标同步记录存在/版本或缺失。四个监听器及记录状态都会在卸载时释放。

### 单 slot、先到者胜

每个意图 slot 只容纳一个决策器：本插件会完整决策，绝不调用 `next()`。slot 按注册顺序先到者胜——由本插件拥有 slot 只是默认部署约定，不是事件强制的不变式。分层权限、审计或沙箱拦截属于 `tools/execute` waterfall（瀑布式事件）。

### 生命周期

已观察状态在插件 dispose（资源释放）时丢弃，以确保 HMR（热模块替换）安全，且绝不跨会话持久化——恢复的会话从无观察状态开始。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当包级约定不够用时阅读以下页面。它们从策略逐步进入它所组合的约定、工具与后端。

- [文件系统子系统](../../../docs/subsystems/filesystem.zh.md)——穷尽式提供方约定、策略事件与错误分类体系。
- [@tomato/fs](../fs/README.zh.md)——`ctx.fs` 约定与 `fs/*` 事件词汇。
- [tool-fs](../tool-fs/README.zh.md)——分派 `fs/*` 事件的面向模型工具。
- [fs-local](../fs-local/README.zh.md)——本策略所防护的宿主文件系统后端。
- [fs-sandbox](../fs-sandbox/README.zh.md)——与本策略组合的沙箱强制后端。
- [Fsspec 风格 seam 拆分 参考说明](../fs/README.zh.md)——策略为何是事件插件而非提供方方法。

-----

<a id="model-experience"></a>
## 模型体验

### 文件系统工具结果

#### 模型看到的内容

该插件不添加提示词或 schema。未读的 write、delete 或严格模式下的 edit 以代码 `FS_NOT_OBSERVED` 和策略原因 `<verb> requires reading "<path>" first` 拒绝；对被观测为缺失的目标执行变更返回 `FS_NOT_FOUND`。对未观察目标的字面量编辑不带防护地执行，因此它要么替换其唯一匹配，要么在字面匹配本身处失败。正向观测陈旧时，带防护的变更会传播由提供方拥有的 `FS_STALE_VERSION` 错误。[`@tomato/tool-fs`](../tool-fs/README.zh.md) 拥有模型侧错误包装：它把所有 `FS_NOT_OBSERVED` 来源规范化为 `cannot modify "<path>": file has not been read — read the file, then retry`，而 `FS_STALE_VERSION` 保留提供方原因并追加 `— re-read the file, then retry`；两者都保留错误码和原始原因。外部删除目标后，遵循陈旧恢复指令会记录缺失：下一次带防护的写入可以通过 `createIfAbsent` 重新创建该目标，而提供方会以原子方式保留任何并发创建者写入的文件。

#### Token 影响

允许的操作除了普通工具结果外不增加 token。拒绝会添加少量保留的错误结果，并避免产生成功 payload。

#### KV Cache 影响

仅追加；新增可见内容位于可复用请求前缀之后，不会使现有 KV Cache 条目失效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


这些限制说明本策略何时不合适，或何时需要特别的运维注意。它们是当前包约束，不是通用文件系统对比或任务积压。

- **已观察状态无法在会话恢复后保留**：该记录的持久化工作延期处理，因此恢复的会话必须重新读取文件，才能执行防护写入与编辑。
- **没有 agent 会话的参与者绝无法满足策略**：它们的删除会抛出 `FS_NOT_OBSERVED`，写入总会解析为 `createIfAbsent`，因此非 agent 调用方无法通过门禁覆盖或删除现有文件。
- **直接 `ctx.fs` 读取不会发出 `fs/observed`**：在 `read` 工具之外读取的文件仍未观察，因此其编辑没有比较并交换基础，其防护写入与删除在工具读取该文件之前仍会拒绝。
- **字面量编辑不能证明调用方看过文件其余部分**：唯一的 `old_string` 是唯一锚点，因此一次编辑可能替换掉会话从未读过周边内容的文件中的文本。
- **授权依据是版本新鲜度，而非视图完整性**：任何窗口读取都会授权对未变文件执行全文件覆盖，这有意弱于完整视图规则（见[seam 拆分 参考说明](../fs/README.zh.md)）。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
