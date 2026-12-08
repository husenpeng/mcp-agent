---
kind: upgrade-guide
description: "每台 Tomato Rbot 现在在自己的 preset 中组合文件 read/write/edit、本平台 shell、app/项目/用户技能目录，以及网络策略允许时的 web 搜索与抓取，这些能力不再取决于部署的 agent 平面。"
---

# 机器人能力基线

[English](guide.md) | 中文

## 变更

每台机器人现在在自己的 preset 中组合同一份能力基线：`read`、`write`、`edit`；本平台 shell（`bash`，Windows 上为 `pwsh`）；带 `skill` 加载器的 app、项目与用户技能目录；以及网络策略不为 `none` 时的 `web_search` 与 `web_fetch`。基线不受继承的 preset 过滤器（包括 MCP 服务器允许清单）影响，因为挂载发生在 preset 自身。preset 通过 `@tomato/tool-fs`、`@tomato/tool-bash` 或 `@tomato/tool-pwsh`、`@tomato/tool-skill` 与 `@tomato/tool-web` 挂载这些能力。在此版本之前，preset 只组合 `@tomato/robot-agent`：TUI profile 会隐式把工具交给机器人，而 Web 与 Desktop profile 的机器人完全没有文件、shell、web 或技能工具。

机器人 bundle 会重新启用 Web bundle 交给 preset 的宿主 `skill-filesystem` 行，因此 app 提供的技能、项目目录与用户目录组成同一份目录，供机器人会话、安装校验与编辑器技能选项使用。新增的 `robot:capability-ladder` prompt section 告诉模型如何补上能力缺口：先加载配置的技能，再从这份目录、已挂载的工具与工作区中寻找其他本地能力，在网络策略允许时搜索 web 并说明用户需要安装或授权什么，最后如实报告找不到的能力，而不是声称完成了工作。

`capability.network` 现在决定是否挂载 web 工具：`none` 不挂载，`allowlist` 与 `any` 挂载，而目前还没有按机器人配置的主机白名单。新规格默认 `any`。`capability.tools.allow` 与 `deny` 仍然只过滤周边目录；`capability.skills` 是优先级而不是过滤：mission 文本先列出这些技能，而目录仍列出 app 提供、项目内与用户目录中的全部技能，能力阶梯才能找到替代方案。没有 `fs`、`shell`、`web` 或 `skills` provider 的部署会把机器人组合报告为不可用。

## 迁移

1. 随版本升级机器人 bundle。既有 revision 保持不变，机器人下一次运行时会组上新的基线。
2. 已存规格若声明 `capability.network: none`，会保留该值且不获得 web 工具；把该字段改为 `any` 或 `allowlist` 并发布 revision 即可补上。
3. 曾经禁用 `fs`、`shell`、`web` 或 `skills` provider 的 profile 会报告机器人组合不可用。重新启用它们，或在该 profile 中停止使用机器人。
4. 依赖 `capability.skills` 隐藏其余目录的机器人不再受该限制。该目录现在包含项目与用户技能，因此工作区或用户主目录提供的技能无需修改规格就能加载。
5. 基线行保留 `tool-fs`、`tool-web` 与 `tool-skill` 的包默认配置；任何规格字段都不能选择它们。
6. 被禁用的基线能力不再被移除；只列出基线能力的 allow 清单不再收窄周边目录。请在下次运行前复核这类机器人。