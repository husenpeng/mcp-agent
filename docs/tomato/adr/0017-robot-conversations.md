# 0017. Rbot 会话化：一会话一 Session、标准对话界面与每机器人记忆

- 状态：Accepted
- 日期：2026-11-25
- 影响范围：`packages/experimental/robot/`、`robot-runtime/`、`robot-agent/`（新增）、`robot-app/`、`packages/api/robot-controller/`、`packages/preset/agent-preset-registry/`、`packages/experimental/memory/`、`tool-memory/`、`packages/client/ui-robot/`、`ui-conversation/`、`ui-subagent/`、`ui-workspace/`、`apps/ios/TomatoRemote/Net/Wire.swift`、`docs/upgrade-guide/v0.2.2-rc.6/`

## 背景

Rbot 原来的交互单位是 run：每次发送都新建一个 Session 和一个 Agent，run 结算后 Agent 被 dispose；同一窗口再次发送只会开一个新 run，上下文全部丢失。机器人页面自绘了输入器、过程折叠和 run 列表，因此没有模型切换、附件上传、队列、steer、命令等标准会话能力。规格中的 memory 字段只会被保存，运行时从不读取；机器人之间也没有任何记忆边界。

[机器人平台提案](../../../.agents/notes/proposed/architecture/2026-10-29-robot-platform-product-architecture.md) 当时明确选择“每个 run 一个 Session，而不是每台机器人一个长会话”。本次产品要求推翻交互层的这一取舍，同时保留 run 作为自动化（cron/事件触发器）的执行记录。

## 决策

- **一会话 = 一 Session**。机器人会话由 `ctx.robotConversations.open` 创建一条普通 Session，绑定隐藏 agent preset `robot:<robotId>`，写入 `plugin:robot/conversation` 记录并应用规格的模型与权限 preset。之后同一窗口的消息走标准 `session/prompt`，不再新建 run；标准 resume 通过 agent preset registry 恢复同一份组合。
- **组合只注册一次、多处复用**。`robot-runtime` 在首次使用时 `prepare` 机器人：解析绑定 revision、技能/插件/MCP/工具、模型路由与权限 preset，把 mission 文本、工具 allow/deny（含按 memory 授权移除的 `memory_*`）与技能 allow 注册成隐藏 preset。preset 子插件是新包 `@tomato/robot-agent`，它在 preset scope（agent scope 的祖先）注册 prompt section 与两项 restrict，因此运行 Agent、会话 Agent 及其 subagent 都继承同一份组合。preset id 固定为 `robot:<robotId>`，不携带 revision；已 live 的 Agent 保持其 generation，rebind 只影响之后创建或冷恢复的 Agent。
- **动态 preset 的边界**。`agent-preset-registry` 增加 `hidden`，客户端 roster 与插件清单过滤它；按 id 的 `resolve`/`select` 保留。runtime 不预注册：`tools.restrict` 只接受注册时已存在的全局工具名，过早注册会把 preset 记为 broken。注册后必须读取 `resolve` 的 `broken` 诊断，把不可组合的原因报告给页面与 run。
- **标准对话界面**。`ui-robot` 页面改为会话栏加标准对话：rail 从 Session 目录按 `robotConversation` projection 列出会话（冷缓存窗口用 `agentPreset` 前缀兜底），复用 blank 会话，选中前 `prepareConversation`；右侧通过新的 `conversation.embedded` factory 渲染标准 Chat 正文与输入器，因此模型 seat、附件 seat、队列、steer、命令与停止与工作区对话一致。旧的 `robots.run` slot、`RunDetail` 与自定义输入器删除。只带 `robotRun` projection 的旧 run Session 只读，并设置输入器 block 说明需要新建会话。
- **每机器人独立记忆**。`@tomato/experimental-memory` 增加 namespace resolver：机器人 Session 的 view 用 `robot:<id>` 作为 workspace identity，并设置 `includeProfile:false`，因此 profile records 不进入机器人视图、快照、搜索与评分；消费端（`memory_write`、手机 `memories/propose`）拒绝 profile scope。`accessOfHeader` 让手机从持久化 header 解析冷会话。tool-memory 无需改动即可按命名空间读写；规格的 `memory.read`/`memory.write`/`recall` 只在三者的启用条件满足时保留记忆工具。
- **记忆是显式能力**。`tool-memory` 仍由 `@tomato/experimental-muse-bundle` 挂载；未挂载时 spec 的记忆字段不生效，`robot.capabilities.memoryAvailable` 让编辑器显示依赖提示。不修改 `emptyRobotSpec` 与模板默认值。
- **权限 preset 在创建路径应用**。它不再通过 preset 的 `agent/created` listener 应用：subagent 通过 `composeFrom` 继承同一 generation，listener 会给每个子 Session 追加 preset/knobs，覆盖 delegation policy。`open` 与 run 创建路径各自应用一次。

## 备选方案

- **每条消息一个 run、复用同一 Session**：run 记录可保留更完整的预算/审计，但 UI 仍会把每条消息展示成任务，并且需要 runtime 在 run 之间 resume 与重建组合；与“会话不是 task”的产品目标冲突。
- **一个 run 终身代表会话**：需要让终态 run 回到可运行状态，直接违反“terminal run keeps its state”的既有契约。
- **保留自定义机器人输入器**：模型切换与附件需要复刻标准 composer 的模型/附件/队列/命令能力，必然与对话分叉；本次要求交互与对话一致。
- **把 `conversation.embedded` 作为跨包组件值导入**：客户端 bundle purity gate 禁止跨插件值导入；改为 ui-conversation 注册的 factory，宿主只传 occurrence 输入，Session 绑定留在渲染位置。
- **在 preset 中挂载 tool-memory**：tool-memory 会在每个 preset 重复注册 Session projection、settings 与 `memories` Remote，多个机器人会冲突；改为全局挂载 + 命名空间 resolver。
- **为记忆新增 robot scope kind**：需要改 memory 存储 schema、可见性、容量与索引；合成 workspace identity 复用现有比较与索引，不新增 scope kind。
- **在 controller 中写 conversation record 与创建 Session**：`appendPluginRecord` 只允许 experimental 生产源；改为 runtime 实现 `ctx.robotConversations`，controller 只委托。

## 后果

- Rbot 页面不再展示 run；交互会话没有 run 记录，机器人预算/超时只约束触发器 run。需要在 upgrade guide 中明确。
- 机器人会话需要 `agent-presets`；未挂载 preset registry 的部署会报告 `robot/conflict`，不会静默用默认组合运行。Web bundle 已挂载该 registry。
- 隐藏 preset 在进程内注册，Host 重启后必须由页面 `prepareConversation`、`openConversation` 或 run dispatch 重新注册；绕过 prepare 直接 prompt 会以 `agent-preset/not-found` 失败。
- Agent 的 live generation 在 rebind 后保持旧组合；只有新 Agent 使用新组合。
- 子 agent 继承机器人 preset 的 mission/工具/技能限制；permission preset 不再对子 agent 应用。
- 旧 run Session 只读；删除机器人后 preset 回收，旧的 live Agent 继续运行但不再可冷恢复。
- 记忆命名空间按 `robot:<id>` 隔离；profile records 对机器人不可见，关闭授权不会清空已写入记录，`memory.retentionDays` 暂不执行。
- iOS 会话列表过滤新增 `robotConversation`，避免机器人会话泄漏到手机会话 tab。

## 验证

- `pnpm vitest run packages/experimental/memory/tests packages/experimental/tool-memory/tests packages/experimental/robot-agent/tests packages/experimental/robot-runtime/tests packages/api/robot-controller/tests packages/client/ui-robot/tests packages/client/ui-conversation/tests packages/client/ui-subagent/tests packages/client/ui-workspace/tests packages/preset/agent-preset-registry/tests`
- REAL-composition：Loader 启动 robot bundle + web bundle + Muse bundle，创建机器人、打开会话、发两条消息，断言同一 SessionId、第二条请求带历史、mission 只出现一次、模型/附件可用；写入记忆后新会话可召回且其它机器人不可见。
- keyless recorded-session 快照覆盖 mission、memory 工具与二次消息；若 harness 需要 robot bundle 支持，在同一 PR 补齐。
- `pnpm run build`（或 `build:artifacts` + `build:check`）、`typecheck`、`lint`、`doc-sync`、Web browser e2e。

## 未决

- 是否给每个会话固定起始 revision（当前固定 preset id，rebind 影响之后的 Agent）。
- 机器人记忆 UI（列表、遗忘、保留期执行）。
- 会话栏的重命名与删除。
- 触发器 run 在会话栏中的展示策略是否与交互会话进一步合并。