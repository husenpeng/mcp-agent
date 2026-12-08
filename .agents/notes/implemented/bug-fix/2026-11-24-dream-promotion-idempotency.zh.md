# Agent Note: Dream 提升的幂等与新证据覆盖

Status: implemented

[English](2026-11-24-dream-promotion-idempotency.md) | 中文

## Problem

对应用 2026-11-23 会话的真实 API dreaming 测试显示，同一条事实每次运行都被重复提升。[`apply.ts`](../../../../packages/experimental/memory-dream/README.zh.md#understand-the-implementation) 通过 `remember()` 写入提升，却从不把源情节标记 `promotedTo`，重复事实工作表目标因此每次运行都重新出现；其去重守卫用的 `duplicates()` 又按设计排除同 `(entity, key)` 写入将要替换的记录，已有的提升永远拦不住下一次。于是每次运行都花掉一次模型调用，并为同一条候选追加一个取代版本。

## Decision

情节标记归记忆服务所有：[`markEpisodesPromoted(view, episodeIds, recordId)`](../../../../packages/experimental/memory/src/index.ts) 标记视图自己的情节，跳过未知或外来的 id，返回本次新标记的数量。dream 的提升先按同一 `(scope, entity, key)` 写入身份解析当前记录，再分支：归一化后值相同，只把源情节链接到该记录（不写入）；值冲突且最新情节的 `createdAt` 新于记录的 `updatedAt`，通过 `remember()` 取代该记录，保留其类别与候选状态；更旧的冲突证据被拒绝并归档到仍然生效的记录上。覆盖语义由用户指定：后出现的"我不喜欢吃西瓜"替换已存的"我喜欢吃西瓜"，而替换结果仍是等人确认的候选。同一次改动还让零操作计划的 notes 保留在运行报告里（用 `no operations planned` 而非 `no valid plan`），并按已处理分块实际携带的目标数统计 `targetsCovered`，`targetsPending` 则为运行留下的游标位置仍面对的工作量。

## Alternatives considered

**dream 复用 `memory.promote()`。** 已拒绝：它的词法分组与派生 `project/<concept>-<digest>` / `pitfall` 键，和"应用模型计划自带的 entity/key"是两套策略。

**更旧的冲突情节不做标记。** 已拒绝：目标会每次运行重现且没有收敛路径。把它们归档到更新的生效记录上，沿用 `promote()` 把成员链接到复用记录的先例，既止住版本翻腾，又让更新的陈述保持权威。

**值比较忽略大小写。** 已拒绝：`normalizeStatement` 是服务的规范相等规则，`remember()` 的证据累加已在用；另立一套相等规则会与之漂移。

## Consequences

已提升的事实不再反复出现，full 运行后工作表收缩而不是版本翻腾。被取代的生效记录成为等待确认的候选，旧版本仍留在历史里（`validTo`/`supersededBy`），信任模型与审计链不变。运行报告保留模型对空计划的解释，并按连通分量准确计数。覆盖：`memory-dream` 的 consolidation 与 service 测试、memory 服务测试，以及在应用今日会话隔离副本上的真实 API 回归。
