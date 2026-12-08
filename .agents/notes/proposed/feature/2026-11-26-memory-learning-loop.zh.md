# Agent Note: 记忆学习闭环——失败陷阱、学习型捕获与读取会话原文的 dreaming

Status: proposed

[English](2026-11-26-memory-learning-loop.md) | 中文

## Problem

Muse 记忆层存得多、学得少。使用中报告的三个症状都能追溯到具体机制，2026-11-26 一台 Host 上的存储逐项印证了它们。

**重复的工具失败永远不会变成可用记忆。** fs 守卫报错 `cannot modify "<path>": file has not been read — read the file, then retry`（[error.ts](../../../../packages/fs/tool-fs/src/error.ts)）被存成了跨 29 个 Session 的 119 条情节，而存储中的 `pitfall` 记录为零。它在五个环节丢失：

- [`normalizeFailure`](../../../../packages/experimental/tool-memory/src/observations.ts) 只在路径后跟 `:行号` 时替换路径，因此引号内的路径留在文本里，119 条情节带着 95 种不同的首条事实。
- [`retryLesson`](../../../../packages/experimental/tool-memory/src/lessons.ts) 只把失败与之后同一工具、同一目标的成功配对，用目标做指纹，并写下通用叙述"检查重试参数或环境"，而不是真正修复它的那一步（对同一路径的 `read`）。
- [`promote()`](../../../../packages/experimental/memory/src/index.ts) 按 80% 词包含度分组首条事实，不同路径使之失效；且只有三个 Session 一致、所有成员都是 `lesson` 时才生成陷阱。确实形成的组变成了按文件区分的 `project/edit-<digest>` 事实候选，值是带路径的原始报错；这些记录大多已在候选剪除与淘汰后不复存在，其余在等待一个没人会给的确认。
- dream 工作表（[worklist.ts](../../../../packages/experimental/memory-dream/README.zh.md#understand-the-implementation)）跳过 `failure` 情节，并按小写后的完整字符串计数重复事实，因此不同路径永远达不到 `minRepeatedFactEvidence`。
- 只有生效的 `pitfall` 记录进入快照；而开启模型情节捕获时，失败调用根本不被捕获。

**轮次末尾的捕获只会复述用户。** [`CAPTURE_SYSTEM`](../../../../packages/experimental/tool-memory/src/capture.ts) 要求每条候选引用一条用户消息，禁止以工具活动为证据，解析器会丢弃引文找不到的候选。按构造，候选只能重复用户刚说过的话，agent 从环境中学到的任何东西都无法捕获。提示里没有长期性检验，所以任务需求和缺陷报告（"最新消息加载完成前禁止发送"、"demo 的工作区选择器坏了"）被存成工作区约束与事实。存储中有 135 条候选、14 条生效记录，而轮次尾卡片在轮次刚结束就请用户确认每条高分候选，也就是确认他们自己刚说的话。

**Dreaming 只重排已经存下的内容。** [`collect.ts`](../../../../packages/experimental/memory-dream/README.zh.md#understand-the-implementation) 读取总结情节，[`render.ts`](../../../../packages/experimental/memory-dream/README.zh.md#understand-the-implementation) 渲染记录，因此一次运行从不看到 Session 的事件，无法发现纠正、反复出现的失败或有效的做法。在组合包的 `applyMode: candidates` 下，每个合并、提案与提升都变成又一条候选，于是每次运行都在拉长它本应缩短的积压；`maxChunksPerRun: 1` 加上按新情节而非新 Session 计的门槛，使运行频繁而狭窄。

**观察卡片大多是噪声。** 13,890 条情节中有 11,717 条是成功 shell 调用的 `command` 卡片，多数唯一的事实是 `exit 0`。它们占用每项目情节上限与历史排序，却没有陈述任何关于项目的事。

[claude-mem](https://github.com/thedotmack/claude-mem) 与 Claude Code 的 Auto Memory 加 Auto Dream（[概览](https://institute.sfeir.com/en/articles/claude-code-dream-auto-dream-memory-consolidation)）共有本层缺少的一套设计：agent 不经询问写下它学到的东西；空闲时的整合在近期会话原文中检索高信号模式（纠正、显式保存、反复的错误），再合并、消解矛盾、把日期改成绝对日期并精简索引；用户审阅结果，而不是每一条记录。Anthropic 把 dreaming 描述为从过去的会话中发现"反复出现的错误、agent 收敛出的工作流与偏好"（[ZDNET](https://www.zdnet.com/article/your-claude-agents-can-dream-now-how-anthropics-new-feature-works)）。

## Proposal

分四个阶段，各为一个独立 PR，顺序为 P1、P4、P2、P3。P1 与 P4 是确定性的，不改任何提示；P2 与 P3 改变模型可见文本，需要录制会话快照。P1 与 P4 已实现，P2 与 P3 尚未开始。

### P1 — 失败签名成为陷阱（已实现）

1. **失败签名。** 失败调用的签名是它的工具加上失败自带的 `error.info.code`（例如 `FS_NOT_OBSERVED`）；没有代码时，用扩展后的 `normalizeFailure` 归一化失败文本：引号字符串、路径、URL、十六进制 id 与数字都变成占位符，位置保留行号，因此 `cannot modify <path>: file has not been read — read the file, then retry` 在每个项目里都是同一个签名。代码路径之所以重要，是因为一个代码覆盖了三种不同措辞的信息——"edit requires reading … first"、"cannot modify …: file has not been read"、"cannot overwrite existing … without reading it first"——只靠文本归一化永远无法把它们归为一组。目标是证据，从不是身份。
2. **修复动作。** 每轮的调用缓冲记录每一次调用，而不只是同工具配对。目标 T 上的失败之后若有同一工具在 T 上的成功，修复动作就是两者之间在 T 上成功调用过的不同工具的有序集合（对这个报错是 `read`），没有时为 `changed-arguments`。教训直接写出它：`When edit fails with "code:FS_NOT_OBSERVED" (recovery: read), read the same target first, then retry.` 括号里的修复动作也是提示读回来的依据，记录因此不需要另设机器字段。
3. **不改 schema 的存储。** 教训情节的指纹是 `sha256(signature, recovery, sessionId)`，因此一个会话每个签名只存一条教训，其 concepts 带 `sig-<8 位十六进制>` 与 `recover-<修复动作>`。跨会话计数按这两个标签精确分组，而不是按词包含度。情节域保持版本 2。
4. **提升。** [@tomato/experimental-memory](../../../../packages/experimental/memory/README.zh.md) 的 `promote()` 不再提升 `lesson` 或 `failure` 情节，只保留记录层自身的规则。[@tomato/experimental-tool-memory](../../../../packages/experimental/tool-memory/README.zh.md) 拥有陷阱规则并写入记录：同一签名以同一修复动作出现在至少 `pitfallMinSessions`（默认 3）个不同会话时，写成一条 `constraint`，entity 为 `pitfall`、key 为 `pitfall-<8 位十六进制>`、值为教训陈述的那句话、**状态为 `active`**。它陈述的是 harness 自身工具的行为，不含关于人的断言，并可从已记录的工具结果复现，因此不等待确认；`/memory forget` 可删除它。已存的同一句话只补 `promotedTo` 标记，不写新版本，这正是值取那句话而不是带重复次数的陈述的原因。`pitfallMaxActive`（默认 10）按价值限制工作区：值最低且未置顶的陷阱让出位置，而全部被置顶时保留人留下的那些。
5. **即时提示。** 在 `tools/post-execute` 中，签名与某条生效陷阱匹配的失败，会以一条携带 `experimental-memory` 来源的 `additionalContexts` `notice` 消息返回该陷阱，每个会话每个签名一次，因此它是一条可从日志重建的用户消息。失败文本已经点名该记录写出的每一个修复工具时跳过提示，所以这个已经写着"read the file"的 fs 报错不会收到重复提示。配置：`pitfallHints`（默认 `true`）。

### P4 — 只存有所陈述的观察（已实现）

`buildObservationCard` 保留失败、非零退出码与文件修改，丢弃唯一事实只是退出码的成功命令。失败仍通过内存中的调用缓冲进入 P1，该缓冲从不依赖已存卡片。现有 command 卡片按 `episodeRetentionDays` 自然过期；P3 可以更早剪除。配置：`observationKeepRoutineCommands`（默认 `false`）。

### P2 — 捕获记录学到的东西

- **两种证据。** 用户候选保留引文规则。学习型候选改为引用同一轮中一次成功调用的 `toolCallId`，而非引文；解析器拒绝不存在、失败或不在本轮的 id。学习型候选只限工作区范围，kind 为 `fact` 或 `decision`。assistant 正文仍不可作为证据，因此模型仍无法引用自己；工具结果是对环境的观察，不是模型的断言。
- **长期性。** 每条候选带 `horizon`：`task`、`project` 或 `person`。提示给出检验标准（"两周后在一个无关任务里，这仍然成立且有用吗？"），解析器丢弃 `task`。纠正（"不是这样"、"don't"、"should instead"）被列为最高优先级信号。
- **不再逐轮确认。** 引文含显式保存标记（`记住`、`以后都`、`always`、`from now on`）的候选在两个范围都直接生效，把现有仅限画像的 `captureProfileActive` 推广到工作区。其余仍是候选，交给 P3 裁决。`announceCandidates` 默认改为 `false`；轮次尾卡片只询问 `proposalFor` 冲突。
- **空闲节奏。** 捕获每个空闲窗口运行一次，而不是每轮一次：最后一个 `turn/end` 之后再过 `captureIdleMs`（默认 20 s）触发，`turn/start` 中止，一次请求覆盖该 Session 捕获游标之后的每一轮，受 `captureMaxInputBytes` 约束。游标是现有 `plugin:tool-memory/turn-capture` 记录的字段（`fromSeq`/`toSeq` 已经标识范围），因此重启后的恢复读取最后一条记录，而不需要新存储。

### P3 — Dreaming 读取会话原文

运行保持四阶段结构，但补上缺失的那一阶段，并改为分级应用策略。

1. **定向**（不变）：记录、陷阱、候选积压、游标。
2. **收集信号**（新增，确定性）：对窗口内每个 Session，通过 `sessionQuery` 读取事件，抽取有界摘录：(a) 纠正上一轮 assistant 的用户消息，按配置的标记列表匹配；(b) 捕获漏掉的显式保存陈述；(c) 尚未达到 `pitfallMinSessions` 或缺少修复动作的失败签名；(d) 在早先 Session 失败、之后在多个 Session 成功的命令。每项成为一个带来源 `seq` 范围的目标。完整原文从不渲染。
3. **整合**：新增目标 `candidate-review`（每条早于 `candidateReviewDays`（默认 3）的候选，取代只看单条证据的过期规则）与 `stale-path`（值中点名的项目路径已不存在的记录，用 fs 服务检查）。新增计划操作 `accept`（激活一条候选，须引用证据）与 `retire`（删除一条生效工作区记录，须引用矛盾或缺失路径）。提示同时要求绝对日期。
4. **剪除与报告**：`applyMode: tiered` 成为组合包默认值。无需确认即应用：剪除、同一工作区内的完全重复合并、对带已验证引文或两条证据情节的工作区候选的 `accept`、针对缺失路径的 `retire`，以及陷阱激活。留待人确认：画像范围内的任何变更，以及替换生效值的任何 `proposal`。运行照旧写入 `plugin:memory-dream/run`，并附一份列出已应用与待确认操作的 `report`；轮次尾卡片在运行后的第一轮展示该报告一次，取代逐轮候选提问。

门槛：`minNewSessions`（默认 5）取代 `minNewEpisodes`；`minIntervalHours` 保持 24；`maxChunksPerRun` 默认改为 3。

### 现有数据

P1 保留现有按文件区分的 `project/edit-*` 候选；P3 第一次 `candidate-review` 会因其值是原始报错而剪除它们。不为它们写迁移代码。

### 取代关系

本笔记部分取代三份已实现笔记；它们都保持活跃，并在对应阶段落地时加上互链：[Muse 轮次后捕获](../../implemented/feature/2026-11-03-muse-turn-capture.zh.md)（P2 接受工具证据并直接激活显式工作区陈述）、[默认开启的记忆与空闲 dreaming](../../implemented/feature/2026-11-22-memory-default-on-idle-dreaming-and-value-eviction.zh.md)（P2 退役逐轮卡片，P3 以 `tiered` 取代 `candidates`），以及 [dream 提升幂等](../../implemented/bug-fix/2026-11-24-dream-promotion-idempotency.zh.md)（P3 在同一幂等规则下新增操作）。它扩展了提议中的[文件探索教训](2026-11-05-file-exploration-lessons-as-memory.zh.md)与[长期记忆](2026-11-05-long-term-memory-for-muse-and-robots.zh.md)笔记。

## Alternatives considered

**像 claude-mem 一样用模型压缩每次工具调用。** `episodeCapture` 已提供这一能力并默认关闭：在廉价模型上，每次调用一次请求的成本超过整个轮次，而这里重要的失败事实本就在工具结果里。签名与修复动作是确定性的，因此 P1 不需要请求。

### 为什么不让每条提升出来的规则都等人确认？

早先的笔记拒绝直接激活，是因为未经核实的用户转述不能进入后续 Session。陷阱不是任何人的转述：它是对已记录工具结果的计数，外加日志表明有效的修复动作。要求确认它，正是造成现状的原因——119 次出现之后存储中陷阱为零。画像范围与替换生效值的变更仍然等待确认。

**改为在 fs 工具里修这个报错。** 让 `edit` 隐式读取会移除观察守卫，而它是安全不变量：守卫的存在是为了让模型永不覆盖它没看过的内容。报错信息已经点名修复方法；记忆层的职责是让模型不再反复撞上它，而同一机制也覆盖那些信息里不含修复方法的报错。

**像 Claude Code 一样写 Markdown 记忆文件。** 记录存储已带有所有者、范围、版本历史、价值评分与索引；每项目一个文件会失去账号隔离与版本管理。从 Auto Dream 借鉴的是流程——原文信号检索、整合、有界索引——而不是文件格式。

**按 embedding 相似度给失败分组。** 向量相似度能把转述归为一组，但也会把共享词汇的无关报错归在一起，且依赖可选的提供方。错误代码与归一化文本精确、廉价、可测试。

**保留逐轮捕获。** 逐轮捕获只看到一轮，每次都要付一次请求；大多数轮次没有陈述任何长期内容。空闲批次能看到工作的全貌，这正是 `horizon` 检验所需要的。

**在 dreaming 中使用 `full` 应用模式。** `full` 会删除模型选中的记录，包括画像记录与生效值。分级策略只应用证据可检查的操作，其余保留待确认。

## Acceptance criteria

- **P1：** 经真实 `tools/post-execute` 瀑布，`edit` 在三个 Session 的三个不同路径上以 `FS_NOT_OBSERVED` 失败、各自随后 `read` 并成功 `edit`，恰好产生一条值中点名 `read` 的生效 `pitfall` 记录；两个 Session 不产生；第四个路径上的同一失败不新增记录。该陷阱出现在后续 Session 的快照中。没有已知陷阱的失败不添加上下文；匹配且文本不含修复动作的失败每个 Session 添加一条已记录的上下文消息。`promote()` 不再从教训或失败情节写入 `project/*` 记录。`normalizeFailure` 单元测试覆盖带引号的 Windows 与 POSIX 路径、URL 与 id。
- **P4：** 退出码 0 且无文件修改的成功 `bash` 不存卡片；非零退出、失败与 `edit` 各存一张。
- **P2：** 录制会话快照展示新的捕获系统文本与输入。引用失败或外来调用的工具证据候选被丢弃；`task` horizon 的候选被丢弃；含显式保存标记的引文激活一条工作区记录；不含这些的轮次不产生轮次尾提问。两个连续轮次后进入空闲，只产生一次覆盖两轮的捕获请求。
- **P3：** 录制会话快照展示收集信号的摘录与新操作。某 Session 原文中的一次纠正产生一条以其 seq 范围为证据的计划记录；`tiered` 应用工作区 `accept` 并保留画像变更待确认；报告在下一轮的轮次尾出现一次。门槛按 Session 计数。
- 引入新配置或新插件记录字段的 PR 同时更新两种语言的包 README、配置目录与持久化目录；覆盖率保持 100%。

## Risks

- **自动激活的陷阱可能是错的。** 签名可能碰巧"修复"，例如重试成功只是因为文件在底下变了。三个 Session 的门槛、写明的修复动作、`maxPitfalls` 上限与 `/memory forget` 限制了损害；提示标注为记住的历史，而非指令。
- **工具证据扩大了捕获可存的范围。** 学到的事实可能只对该 Session 的分支或环境成立。`horizon` 检验与 dreaming 的 `stale-path`、`retire` 操作是纠正路径；画像范围仍只接受用户本人的话。
- **确认减少意味着人工审阅减少。** 依赖逐轮卡片的人只会在 dream 报告中看到变化。设置 `announceCandidates: true` 可恢复卡片。
- **丢弃 command 卡片会让历史中少了"跑过什么"。** 轮次总结与失败卡片仍携带这些信息；需要卡片的部署可设置 `observationKeepRoutineCommands: true`。
- **读取原文在空闲 Host 上消耗 token 与时间。** 摘录按信号和分块有界，门槛要求 5 个新 Session 与 24 小时，新轮次照旧会中止运行。
- **纠正标记是词法的。** 没有列出标记的纠正会被漏掉，无关句子里的标记会产生一个模型可以拒绝的目标；标记列表是配置而非代码。
