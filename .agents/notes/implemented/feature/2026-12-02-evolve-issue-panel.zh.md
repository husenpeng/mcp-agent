# Agent Note: 轨迹标签页中的 issue 面板

状态：已实现

[English](2026-12-02-evolve-issue-panel.md) | 中文

## 问题

`@tomato/evolve-detector` 已把每次工具失败和轮次中断异常折叠成持久 issue 行，但查看途径只有 `/evolve issues` 的命令文本和一段 system prompt 注入，而且该命令只列出调用会话所在工作区的行。在别的工作区打开会话的人会读到"没有待修复 issue"，实际上行是存在的；人没有入口把某条 issue 放下，也无法在不手工复制的情况下把一条行积累的证据变成修复。命令、prompt 段和模型写出的正文还都是英文，与产品其余部分的语言不一致。

## 决定

轨迹标签页在工具栏正下方渲染 `conversation.trajectory.issues` list slot。`@tomato/client-ui-evolve-issues` 占据该 slot，每条可见 issue 一个 item：模型写的标题或中文摘要行、出现次数、会话数、工作区目录名、疑似原因和建议修复，并带「忽略」「修复」两个按钮。列表覆盖全部工作区，以目录名标注，因为 issue 行是 Host 范围的一份工作清单，之前正是工作区过滤把它们藏了起来。

该包的 Host 半包是一个 `TypertRemoteService`（`evolveIssues`），提供 `list`、`ignore`、`fix`，沿用 ui-trajectory 的先例：Client 包拥有一个小型 Host 服务。它经 `storageDomain` 读取 `tomato_evolve` 域，检测器未挂载时返回 `available: false`，因此在没有 Muse bundle 的 profile 上面板不出现，而不是显示为空。由于该包是 experimental 包，release 包 `@tomato/api-remotes` 的装配不能导入它生成的 Remote 贡献；浏览器半包用 `ctx.remote.$mount` 自行挂载，并在 `remote.evolveIssues` 服务存在之后才注册面板，与 `client-ui-stats` 和 Muse 洞察面板的做法一致。该包由 `@tomato/experimental-muse-bundle` 与检测器、策展器一起组合，而不是由 web-app bundle 组合。

issue 生命周期新增 `ignored`。「忽略」把行置为该状态；之后再次出现仍保持忽略，而 `fixed` 行再次出现照旧变为 `regression`。若复用 `fixed` 表示忽略，每条被忽略的 issue 都会在下一次出现时以复发身份回来，这与忽略的含义相反。

「修复」把行置为 `fixed`，然后在 issue 所属工作区打开一个会话，把 `renderFixPrompt(row)` 作为首条提示发送。行随即离开列表；修复失败导致的再次出现会以 `regression` 身份带回该行，人不必记得重新打开它。工作区未在 Client 注册时，提示改在当前会话发送，并在开头注明目标目录。

检测器与策展器的全部输出改为中文：摘要行、`/evolve` 回复、prompt 段标题，以及模型写出的 issue 正文。字段名、JSON 键、命令动词和存储值保持不变。

## 考虑过的替代方案

**面板像 `/evolve issues` 一样按工作区过滤。** 这会重现促成此次改动的困惑；目录标注能给出同样信息而不隐藏行。

**把 Remote 方法放在 `@tomato/evolve-curator` 上。** 策展器是函数插件；Remote 服务是有独立生命周期的类，而消费它的 Client 包本来就拥有 Host 半包。把服务放在唯一消费者旁边，策展器就不必承载面向 Client 的传输。

**由 Host 发起修复。** Client 已经把工作区解析为会话目标并导航到它打开的会话；在 Host 里重复这套逻辑会绕过导航和工作区注册检查。

**修复会话成功前保持行 open。** 没有任何东西观察修复是否成功，行会一直留在列表里直到人手动处理，而再次出现也不会带来新的含义。

## 后果

- `/evolve issues` 仍按工作区过滤；会话工作区与 issue 工作区不同时，面板与 `/evolve issues` 的结果会不一致。
- 被忽略的行在所有界面上隐藏，只能通过存储找回；`issueWindowHours` 窗口会把 ignored 行像 fixed 行一样重置为 `tracking`。
- 「修复」点击后若会话创建失败，行已是 `fixed`；人会在 Client 日志里看到发起失败，issue 下次出现时回到列表。
- 新包是 experimental 包，依赖 `@tomato/evolve-detector`；由 Muse bundle 组合，并登记在 experimental 命名例外中。
- prompt 段文本的变化会让每个模型请求前缀改变一次，升级后提供方前缀缓存每个会话未命中一次。
