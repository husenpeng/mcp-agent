---
kind: upgrade-guide
description: "每台 Tomato Rbot 现在在自己的 preset 中组合文件 read/write/edit、本平台 shell、部署技能目录，以及网络策略允许时的 web 搜索与抓取，这些能力不再取决于部署的 agent 平面。"
---

# 机器人能力基线

[English](guide.md) | 中文

## 变更

每台机器人现在在自己的 preset 中组合同一份能力基线：`read`、`write`、`edit`；本平台 shell（`bash`，Windows 上为 `pwsh`）；带 `skill` 加载器的部署技能目录；以及网络策略不为 `none` 时的 `web_search` 与 `web_fetch`。preset 通过 `@tomato/tool-fs`、`@tomato/tool-bash` 或 `@tomato/tool-pwsh`、`@tomato/tool-skill` 与 `@tomato/tool-web` 挂载它们，各包使用自己的默认配置。在此版本之前，preset 只组合 `@tomato/robot-agent`：宿主平面部署（如 TUI profile）会隐式把工具交给机器人，而 Web 与 Desktop profile 的机器人完全没有文件、shell、web 或技能工具。

新增的 `robot:capability-ladder` prompt section 告诉模型如何补上能力缺口：先加载配置的技能，再从技能目录、已挂载的工具与工作区中寻找其他本地能力，然后在网络策略允许时搜索 web 并说明用户需要安装或授权什么，最后如实报告找不到的能力，而不是声称完成了未完成的工作。

`capability.network` 现在决定是否挂载 web 工具：`none` 不挂载，`allowlist` 与 `any` 挂载，而目前还没有按机器人配置的主机白名单。新规格默认 `any`。`capability.tools.allow` 与 `deny` 仍然只过滤周边目录；`capability.skills` 现在是优先级而不是过滤：mission 文本先列出这些技能，技能目录仍列出部署提供的全部技能，能力阶梯才能找到替代方案。没有挂载 `fs`、`shell`、`web` 或 `skills` provider 的部署会把机器人组合报告为不可用；随附的 Web 与 Desktop profile 都挂载了这四者。

## 迁移

1. 随版本升级机器人 bundle。既有 revision 保持不变，机器人下一次运行时会组上新的基线。
2. 已存规格若声明 `capability.network: none`，会保留该值且不获得 web 工具。要让既有机器人获得 web 基线，请把网络字段改为 `any` 或 `allowlist` 并发布 revision。
3. 曾经禁用 `fs`、`shell`、`web` 或 `skills` provider 的 profile 现在会报告机器人组合不可用。重新启用它们，或在该 profile 中停止使用机器人。
4. 依赖 `capability.skills` 隐藏其余目录的机器人不再受该限制。目录是部署级的；机器人 preset 不会扫描项目内的技能目录。
5. 基线行保留 `tool-fs`、`tool-web` 与 `tool-skill` 的包默认配置；任何规格字段都不能选择它们。
6. 被禁用的基线能力不再被移除；只列出基线能力的 allow 清单不再收窄周边目录。请在下次运行前复核这类机器人。