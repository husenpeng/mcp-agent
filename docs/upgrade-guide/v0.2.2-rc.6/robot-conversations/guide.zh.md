---
kind: upgrade-guide
description: "Tomato Rbot 会话现在是带隐藏 agent preset 的普通 Session；后续消息留在同一 Session，机器人页使用标准 Chat 界面，记忆授权使用每机器人独立命名空间。"
---

# 机器人会话

[English](guide.md) | 中文

## 变更

机器人会话现在是一条普通 Session。Rbot 页面列出机器人的会话 Session，通过 `robot.openConversation` 新建，并用标准 Chat 正文与输入器渲染选中的会话；同一窗口的后续消息继续该 Session，而不是开启新的 run。因此模型切换、附件、队列、steer、命令与停止的行为与工作区对话一致。

每条机器人 Session 绑定隐藏 agent preset `robot:<robotId>`。`robot.prepareConversation` 注册并校验组合，`robot.openConversation` 创建 Session、写入 `plugin:robot/conversation`、应用规格的模型与权限 preset。runtime 为触发器 run 注册同一 preset，因此同一机器人的 run 与会话共享 mission prompt section、工具过滤与技能限制。机器人会话需要 Web bundle 挂载的 agent preset registry；未挂载的部署报告 `robot/conflict`，而不是打开一条未组合的 Session。

Rbot 页面不再显示独立 run 列表或自定义 run 输入器。只带 `robotRun` projection 的既有 run Session 仍作为「历史运行」列出并可读取，但它们没有 agent preset，因此输入器被禁用，不能继续。新建的交互会话不记录为 run；触发器 run 保留 run 记录。

部署挂载 `@tomato/experimental-muse-bundle` 时，规格的记忆字段开始生效。机器人 Session 使用 `robot:<robotId>` 记忆命名空间，profile records 对它隐藏，其 `memory_write` 拒绝 `profile` scope。`memory.read`、`memory.write` 与可召回的 `memory.recall` 必须同时存在才会保留记忆工具；`robot.capabilities` 增加 `memoryAvailable`，编辑器据此说明部署缺少记忆服务。`memory.retentionDays` 暂不执行。

## 迁移

1. 同时升级 robot bundle 与 Web 客户端。挂载 `@tomato/experimental-robot-app` 的 profile 需要 Web bundle 的 `agent-preset-registry` 行；两者都在随附的 Web 组合中，因此无需手工操作。
2. 既有 run Session 作为「历史运行」保持可读且只读。要继续与机器人协作，请新建会话；不会改写或删除任何已存数据。
3. 为交互用途创建 run 的 API 调用方应先调用 `robot.prepareConversation`，再用 `robot.openConversation` 新建会话。`robot.start` 仍是自动化入口，并继续创建绑定 run 的 Session。
4. 要启用机器人记忆，请挂载 Muse bundle 并在规格中填写 `memory.read`、`memory.write` 与可召回的 `memory.recall`。没有 Muse bundle 的部署只保存这些字段，不使用它们。
5. `robots.run` 客户端 slot 与 `RunDetailActions` 导出已删除。自定义客户端应改为通过 `conversation.embedded` factory 渲染标准 Conversation。