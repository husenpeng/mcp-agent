# Agent Note: 机器人 preset 挂载压缩组

Status: implemented

[English](2026-12-03-robot-presets-mount-compaction.md) | 中文

## Problem

机器人 preset 只注册一个子行 `@tomato/robot-agent`，而该行只挂载能力行：文件读写编辑、本平台 shell、网络策略允许的 web 工具、技能目录与提问工具。Web 组合（[`packages/bundle/web-app/cordis.patch.yml`](../../../../packages/bundle/web-app/cordis.patch.yml)）关闭了 host 平面的 `compaction-basic`、`command-compact`、`tool-result-pruner`，把它们交给 agent preset；随包发布的 `standard`、`ptc`、`cordis`、`minimal` 各自挂载它们。机器人 preset 因此完全没有压缩，而机器人会话每轮都会重放整段历史：一个 TOMATO AI DESIGN 会话的提示达到 1,022,208 个缓存读 token 加 850 个未缓存输入 token，超过路由模型 1,000,000 的窗口，之后第 21、22、25、26 轮都以 `CONTEXT_WINDOW_EXCEEDED` 结束。该会话没有任何 `compaction/*` 事件，而同一主机上的普通会话会记录它们，所以问题在组合而不在压缩后端。重试也无法挽回：该 Session 的 surface 已经超出窗口，每次请求重放的仍是同一个超长前缀。

## Decision

[host 平面归属记录](../architecture/2026-08-10-host-plane-ownership-after-presets.zh.md)已经拆分了这个接缝：token meter 留在 host 平面，压缩后端由每个 preset 自选。机器人 preset 一个都没选，它的 Agent 因此从不压缩。

`RobotComposition` 为每台机器人注册能力行与一个压缩组行（[`ROBOT_COMPACTION_GROUP`](../../../../packages/experimental/robot-runtime/src/composition.ts)）：一个 `cordis:group`，隔离 `compaction` 与 `toolResultPruner`，并容纳 `@tomato/compaction-basic`、`@tomato/command-compact` 与 `@tomato/compaction-tool-result-pruner`（各自使用包的默认配置）。会话与 run 挂载同一个隐藏 preset，因此每台机器人无需任何规格字段就组合了压缩；缺少这三个包中任一个的部署会把该 preset 报告为不可用，而不是在没有压缩的情况下运行。自动压力压缩从路由窗口的 80% 开始，并原文保留最新的 16%；provider 确认溢出时会强制在阈值之下做一次压缩。

## Alternatives considered

**在 `@tomato/robot-agent` 内挂载这些行。** 基线行挂载的是能力插件，而不是 preset 的隔离组，压缩服务会发布到 root realm，registry 会报告该挂载泄漏服务；随包组合也正是把这一组放在 preset 里。

**在 Web bundle 中重新启用 host 平面的行。** host 平面压缩会作用到已经自带后端的 preset 会话上，同一个 Session 出现两个引擎，Web bundle 正是因为这一点关闭了这些行。

**要求机器人规格自行选择压缩。** 规格会多出一项每个会话都需要的属性，而没有声明它的机器人在窗口耗尽后静默失败，与此缺陷完全相同的方式。

**用固定的辅助模型做摘要。** 通过 `compaction-basic` 复用路由请求信封，摘要会按会话自身路由计价并命中缓存；另选一个模型需要本包无法拥有的部署级默认值。

## Consequences

长机器人会话现在会压缩而不是无界增长；每次压缩增加一次隐藏的摘要请求，计价按路由模型；替换点之后的 KV 缓存复用失效。已经超出窗口的会话无法被这次改动救回——它的 surface 早于这次挂载——操作者需要新开一个会话。组合机器人 preset 的部署必须安装这三个包；preset 诊断会指出缺失的行，而不是降级运行。

## Verification

`packages/experimental/robot-runtime/tests/compaction-composition.spec.ts` 通过真实 registry 与 Loader 挂载注册的行，断言 `compaction` 与 `toolResultPruner` 在 preset 的隔离 realm 内可解析，且不出现在 root store；`packages/experimental/robot-runtime/tests/runtime.spec.ts` 断言每个注册的机器人 preset 都在能力行旁携带压缩组。