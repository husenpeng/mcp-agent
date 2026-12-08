---
description: "Tomato Rbot 页面：机器人与可聘用模板的卡片网格、三步创建向导、规格编辑器、机器人的会话栏，以及每个会话的标准 Chat 界面。"
kind: "package-reference"
---
# Robot UI

[English](README.md) | 中文

## 概述

`@tomato/client-ui-robot` 是 Tomato Rbot 的浏览器插件。它注册 `robots` 主面板，在该面板打开时侧边栏行下不嵌套机器人名册，默认展示机器人卡片网格与模板，并通过三步创建向导或带内置 `robot-creation` 技能的会话创建机器人。选中机器人后，页面显示会话栏，并通过共享的嵌入式 Conversation 渲染选中的会话：标准 Chat 正文与输入器，因此模型切换、附件、队列、steer、命令与停止的行为与工作区对话完全一致。每个会话都是一条绑定机器人隐藏 preset 的普通 Session。注册表与会话调用都经 `ctx.robotRuns`，插件本身不持有传输状态。

## 目录

- [使用本包](#use-this-package)
- [开发备注](#dev-note)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

在与 `@tomato/api-robot-controller`、`@tomato/client-ui-conversation` 及一个由 runtime 提供 `ctx.robotConversations` 的 `@tomato/experimental-robot` provider 一同装配的浏览器组合中挂载本插件。它需要 `slots`、`locale`、`layout`、`robotRuns`、`sessions`、`conversation`、`uiWorkspace`、`uiConversation`、`remote`、`remote.permissionPresets` 与 `remote.session`；`remote` 与其命名空间一并列出，因为编辑器要通过网关服务读取这些命名空间。

创建是三步向导：每次运行要做什么、名称与一句话描述、成功标准与草稿预览。第一步给出部署领域的示例任务，并要求真实回答；名称不能为空且不能与既有 robot 重名；成功标准可以留空。预览会说明 robot 的工作目录（可通过文件夹选择器更改），以及其余高级项都使用通用默认值；最后一步就地发布规格并实例化。向导不会发布 [`emptyRobotSpec()`](../../experimental/robot/src/spec.ts) 里的占位名称或占位任务；未完成的草稿会退回需要回答的那一步，provider 拒绝时也停留在向导内并显示原因。

编辑既有 robot 时打开配置页：顶部固定栏带安装预检、保存草稿与安装并启用；正文分身份与任务、能力、运行环境三张卡，其余区块收进独立的高级设置页并保持默认值。六项检查覆盖名称、任务描述、成功标准、已发布技能引用、工作目录与权限预设；全部通过前「安装并启用」保持禁用，「保存草稿」则可以发布未完成的修订而不安装。列表字段只使用 `robot.capabilities` 与注册表提供的选择器，不再接受手写名称；已下架的技能会标出替代项，避免安装时才失败。页面用与输入器相同的 `session/modelCatalog` 目录显示已选模型，并直接提供可选的 `goal.maxOutputTokens` 单次回复上限；高级设置页提供可视化每周 Cron、工具调用与超时预算、费用护栏、记忆命名空间与对等子代理；推理步数、每日预算、记忆配额与子代理深度等部署策略值保持只读。资源选择器只改待确认选择，点确认才写回表单，取消不会改动。未挂载 Muse bundle 的部署会在字段提示中说明记忆服务不可用。

只有访问快照允许 `session/create` 时才显示会话创建。它通过 `uiWorkspace.startSession` 发送一句简短的创建请求，让会话像用户自己提出需求一样开始；内置 `robot-creation` 技能随后一次只问一个问题，遵循内置 `grilling` 方法，确认草稿后调用 `robot_create`。创建成功后，该工具调用在对话里渲染成独立的一行，显示 robot 名称与「打开机器人」按钮；点击会选中该 robot 并打开本面板。页面可从侧栏图标进入。

未选中 robot 时，页面显示卡片网格：搜索框匹配名称、描述和模板分类；「全部 / 运行中 / 空闲」筛选；用户的 robot 卡片显示状态、描述与会话数；随后是已注册模板。模板卡片上的加号按钮以当前语言调用 `hire` 并打开新 robot；聘用失败时在网格下方显示错误。卡片头像按 robot 首个可识别技能绘制角色图形，其他 robot 回退到名称首字。

运行区分左右两栏。左侧会话栏显示 robot 的头像、名称、运行中/空闲状态；声明了技能、插件或 MCP 服务器的规格还会显示「已安装/未安装」标签，工具栏在「编辑配置」旁提供「安装」与「删除」，身份下方是「新建会话」按钮。安装会校验声明的依赖并记录结果；失败时在会话栏列出缺失项。删除需一次确认，随后删除机器人实例并返回卡片网格，规格与会话仍留在 Host。会话栏按时间倒序列出机器人的会话 Session，数据来自 `robotConversation` summary projection（projection 缓存较冷时用 `agentPreset` 前缀兜底）；每行显示标题（blank 时为「新会话」）、运行状态与时间。选中机器人时先调用 `prepareConversation`；失败时用报告与重试替换会话区，因此 Host 无法挂载的组合不会让输入器变得可达。「新建会话」会复用已有的 blank 会话而不是堆积空行，否则调用 `openConversation` 并选中返回的 Session。

右栏是标准对话：选中 Session 的 Chat 正文（Markdown 回答与工具卡片）以及标准输入器（模型、附件、队列、steer、命令与停止）。页面只在会话被选中期间以 `robotConversation` 引用源保留该 Session，并在卸载时释放；Client 无法解析的 Session 仍显示会话栏行并报告记录不可用，而不是让页面失败。只带 `robotRun` projection 的旧 run Session 没有 agent preset；它作为「历史运行」列出，以只读方式渲染，并设置输入器 block 说明需要新建会话才能继续。

<a id="dev-note"></a>
## 开发备注

页面选择 store 投影为 `useRobotPage`，其中包括卡片网格的搜索文本、筛选状态、`create` 视图与选中的会话 Session；store 实例同时提供 PropsStore 的 `actions`。创建向导把草稿与当前步骤保存在组件状态里，离开即丢弃草稿。注册表数据是 `robotRuns` 快照，由整份 `robot.watch` 帧替换；会话来自 Session 目录，卡片网格的计数也从同一批行计算。工作区浏览器会排除摘要携带 `robotConversation` 投影的 Session，以及携带 `robotRun` 的旧 Session。

<a id="model-experience"></a>
## 模型体验

### 会话使命

#### 模型看到什么

页面本身不添加任何内容。机器人会话的模型看到的是 `@tomato/robot-agent` 为机器人隐藏 agent preset 贡献的 `robot:mission`、`robot:clarify-requirements` 与 `robot:capability-ladder` 三个系统提示区段，以及该 preset 应用的工具与技能过滤。

#### Token 影响

每个会话 Agent 一个提示区段，大小由编辑器写入的规格文本决定；启用记忆会增加记忆工具 schema 与 `@tomato/experimental-tool-memory` 注入的快照。

#### KV 缓存影响

同一 preset generation 内该区段稳定。发布并重绑新修订会注册新 generation，下一次冷启动的 Agent 从新的缓存开始；已 live 的 Agent 保持其挂载时的 generation。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- 页面需要 agent preset registry 与 runtime 的 `ctx.robotConversations`；缺少任一的部署会报告组合失败，而不是打开一条普通 Session。Host 重启会清空仅存在于进程内的 preset，因此需要重新选中机器人再发送下一条消息。
- 旧 run Session 只读，因为它没有可用于标准 resume 的 agent preset。
- 机器人记忆需要 Muse bundle；没有它时规格的记忆字段不生效。
- 用户放弃的 blank 会话会像其他 blank Session 一样留在 Session 目录中；页面会复用它，但不会删除它。
- 会话栏暂不支持重命名或删除会话。
- 卡片网格的状态点仍跟随机器人的 trigger-run 状态；正在运行的交互会话只在会话栏显示，不在卡片上显示。