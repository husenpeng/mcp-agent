---
description: "Tomato Rbot 组合包：robot 注册表、run 执行器、触发器、Remote 控制器、侧栏名册、三步创建向导、规格编辑器，以及独立于工作区对话的对话界面。"
kind: "package-bundle"
---
# Robot App

[English](README.md) | 中文

## 概述

`@tomato/experimental-robot-app` 把 Tomato Rbot 作为一个可选 bundle 挂载：`@tomato/experimental-robot-local` 存储规格、robot 与 run；`@tomato/experimental-robot-runtime` 注册每台机器人隐藏的 `@tomato/robot-agent` preset，并用每个 run 一个 Agent 执行排队中的 run；`@tomato/experimental-robot-triggers` 按 cron 与事件日程启动 run；模板包提供可聘用的起点；`@tomato/api-robot-controller` 通过 `robot` Remote 命名空间暴露注册表；`@tomato/client-ui-robot` 渲染模板网格、名册、规格编辑器与 Chat 界面；`@tomato/experimental-tool-robot` 提供创建工具；bundle 提供 `robot-creation` 与 `grilling` 技能，并重新启用 Web bundle 交给 preset 的宿主 `skill-filesystem` 行，因此 run 可读取 app、项目与用户技能。未添加该 bundle 的 profile 不变。

## 目录

- [使用本包](#use-this-package)
- [创建机器人](#create-a-robot)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

把 `@tomato/experimental-robot-app` 加入 profile 的 bundle 列表（或从官方可选 bundle 目录安装）。Host 行需要经由 `@tomato/storage-domain` 提供的存储后端、Agent 工厂、Session 投影注册表；cron 触发器还需要 `@tomato/schedule`。bundle 还会重新启用基础 `skill-filesystem` 行：机器人会话、安装校验与编辑器技能选项都需要宿主目录中的项目与用户技能；在 Web bundle 之后组合本 bundle 的 profile 会保留该行。浏览器行只在 `ctx.robotRuns` 已挂载处渲染。

<a id="create-a-robot"></a>
## 创建机器人

机器人页面通过三步向导创建：每次运行要做什么、名称与描述、可选的成功标准与预览。只有名称与任务目标必填，向导会预填页面正在查看的工作区目录，并允许在预览里改用其他文件夹。向导就地发布规格并实例化，且拒绝 `emptyRobotSpec()` 里的占位名称或占位任务，因此未完成的草稿不会变成一个执行占位任务的机器人。其余区块——定位与权限、触发器、预算、工具与限制、输入输出、记忆、Agent 间通信——保持通用默认值，创建后可在编辑器的「高级配置」里修改。

会话创建会在当前工作区新开一个会话，并发送一句简短的创建请求。`robot-creation` 技能把它变成一次只问一个问题的访谈（部署提供 `ask_user_question` 时，每个问题会渲染成表单卡），并按内置的 `grilling` 方法推进；一句话描述由技能自己起草，随后展示四项草稿并等待确认，确认后才调用 `robot_create`。用户点名技能、插件或 MCP 服务器时由技能写入工具参数，之后修改这些列表用 `robot_update`，且机器人在首次运行前需在页面上安装。工具发布规格并实例化，因此调用返回时机器人已出现在名册中；成功调用还会在对话里渲染一行，显示机器人名称并提供「打开机器人」。该技能随本 bundle 打包并注册为 bundled 技能，因此在任意工作区都可用，而不只限于本仓库。`robot_create` 要求存活的顶层 Agent，且当前回合包含人类消息，并拒绝占位名称或占位任务，而不是发布一个空壳。

在卡片网格中聘用模板时，会按页面语言从模板复制出一份归用户所有的规格并实例化；之后该机器人与其他机器人一样编辑和运行。

<a id="model-experience"></a>
## 模型体验

### 运行使命

#### 模型看到什么

每次运行的 Agent 会收到由规格中的配置技能、使命、成功标准、停止条件与输出验收文本组成的 `robot:mission` 区段、在动手前与用户聊清每个任务需求的 `robot:clarify-requirements` 区段、`robot:capability-ladder` 区段、能力基线工具 schema、会话技能目录，并叠加允许/禁止工具限制与配置的权限预设。页面与 Remote 命名空间不添加其他模型可见输入。

#### Token 影响

区段大小由规格文本决定；基线与技能目录在整份组合内固定。

#### KV 缓存影响

同一修订内该区段稳定；新修订会改变前缀，下一次 run 从新的缓存开始。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- run 租约、预算、A2A 传输、审批、任务与记忆视图尚未实现。
- runtime 消费使命、配置技能、工具限制、选中的 MCP 服务器、第一个工作区根、网络策略（决定是否挂载 web 工具）与权限预设；记忆、沙箱、数据等级、凭据与 agent-to-agent 字段会被存储但不被执行。
- MCP 服务器由部署以 `@tomato/mcp-client` 条目挂载；robot 只能选择部署已配置的服务器，runtime 不会自行启动。
- cron 与事件触发器可能启动计费的模型运行；因此该 bundle 为可选安装。
- 机器人会话需要 agent preset registry；缺少时控制器报告组合失败，而不是打开 Session。
- 机器人记忆需要 `@tomato/experimental-muse-bundle`；缺少时规格的记忆字段不生效。
- `robot_create` 与 `robot_update` 收集四项基础字段与技能、插件、MCP 列表；触发器、工具、权限、预算、记忆与 Agent 间通信设置仍需在编辑器里调整。
- 安装只校验声明的依赖并记录结果，不会安装插件包。缺失插件会连同名称一起报告，由「设置 → 插件」安装。
- 会话创建会打开工作区会话而不是留在机器人页面；创建成功那行的「打开机器人」是回去的入口。

<a id="dev-note"></a>
### 开发备注

本包只负责组合：`cordis.patch.yml` 插入各功能行，且没有随产品提供的 profile 模板选择它，因此安装该 bundle 就是唯一的开启动作。页面行在缺少 Web Host 时不生效，且仅在 `ctx.robotRuns` 挂载时渲染；runtime 写入的 `robotRun` 投影让 run 的 Session 不出现在工作区会话列表中。
