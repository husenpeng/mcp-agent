---
kind: upgrade-guide
description: "每个机器人 Agent 现在都会收到 `robot:clarify-requirements` prompt section，在动手前与用户逐个问题地确认任务的对象、交付物、边界与验收，问题通过 `ask_user_question` 提出并沿用随包的 grilling 技能。"
---

# 机器人需求访谈

[English](guide.md) | 中文

## 变更

机器人 preset 组装的每个 Agent 现在都会收到排序为 `-490` 的 `robot:clarify-requirements` 系统 prompt section，位置在规格的 `robot:mission` section 与 `robot:capability-ladder` section 之间。该 section 把需求访谈写进组合本身：机器人一次只问一个问题并等待回答，按依赖顺序推进各项决定，为每个问题给出自己会选的答案，在 workspace、规格与网页里查事实而不是向用户索要事实，并且在用户确认需求之后才动手。

这段文本和能力阶梯一样放在 `@tomato/robot-agent` 里，而不是放在技能文件里，因此技能目录不提供随包技能的部署同样生效。当目录列出随包的 `grilling` 技能时，该 section 要求机器人加载该技能并沿用其方法。

每个问题通过 `ask_user_question` 工具提出：部署提供 question 服务时机器人 preset 会挂载该工具，Chat 界面把它渲染成表单卡片，当前回合等待用户作答。没有任何 Client 正在显示的会话会以 `NO_PROVIDER` 拒绝该调用，此时该 section 要求改用纯文本提出同一个问题。

自身已经写清对象、交付物与验收的任务照常执行：机器人用一句话复述理解后直接开始。无人应答的运行会列出每个未决问题以及自己原本会采用的假设，然后只做这些假设不会毁掉的工作。

没有规格字段选择这一行为，也没有部署设置可以调整或关闭它。机器人保留已存储的 revision、工具与 mission。

## 迁移

1. 升级机器人 bundle。既有规格保留其 revision，在下一次运行或会话时获得该 section；无需重新发布或重新安装。
2. 机器人的第一个任务会带着澄清问题而来；会话在屏幕上时问题渲染为表单卡片。在同一会话里回答；机器人在动手前会复述达成一致的需求。
3. 触发式运行无人作答时，会在答案中给出未决问题与假设。系统不会自动重试；开启一条会话把问题谈清，或细化 mission，使运行不再需要访谈。
4. 没有 question 服务的 profile 保留纯文本访谈：该工具行只在挂载 `userQuestions` 时激活，其余行为不变。
5. 以旧机器人 prompt 为键的前缀缓存会为每台机器人变化一次，因为该 section 在模型的首个请求之前加上了固定前缀。
6. 在 fixture 或快照里固定了机器人 prompt 原文的部署随本版本更新那段文本。