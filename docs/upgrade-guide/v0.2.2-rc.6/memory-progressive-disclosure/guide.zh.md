---
kind: upgrade-guide
description: "记忆快照改为目录加命中记录，记忆默认值与记忆存储域版本（6）变化，重复陈述的候选自行生效，长期无使用的生效记忆降级。"
---

# 记忆目录、持久化活跃度与新的记忆上限

[English](guide.md) | 中文

## 变更

每轮记忆快照不再注入全部生效画像记忆与全部置顶工作区记忆的全文。它注入一份目录——每条生效记忆一行 `entity / key — 摘要`，置顶在前，按价值排序，受 `maxDirectoryChars`（5000）约束——随后是至多 `maxRelevantRecords`（5）条与本轮首条消息相关的完整记录，受 `maxRelevantBytes`（3000）约束。`maxSnapshotBytes` 现默认 9024，并统一约束这三块；`projectIndex` 默认 `false`。目录的只读镜像写在 `<harness home>/memory/directories/` 下。快照标题文本已改变，因此提供方前缀缓存每个会话未命中一次。

`@tomato/experimental-memory` 在每条记忆上记录 `hits`、`lastUsedAt` 与 `demotedAt`，使 `tomato_memory` 域升到版本 6。默认值变化：`maxRecordsPerWorkspace` 1000 → 300，`maxEpisodesPerWorkspace` 500 → 1000。新增字段：`maxActivePerWorkspace`（200）、`maxCandidatesPerWorkspace`（100）、`candidateRetentionDays`（30）、`idleDemoteDays`（90）。`@tomato/experimental-tool-memory` 新增 `maxDirectoryChars`、`maxRelevantBytes` 与 `directoryMirror`（true）。

被陈述两次且没有替换提案的候选无需确认即生效，除非人忽略了它。30 天未确认的候选被删除。90 天无使用的生效记忆重新成为候选，且仍可检索。在上限处被淘汰的记录与情节直接删除；不写冷归档。存量数据在其工作区的下一次写入时收敛，而不是一次性清理。

## 迁移

1. 升级并重启 Host；记忆域在激活时迁移，旧记录读取时 `hits: 0`。
2. 把 desktop profile 中的 `maxEpisodesPerWorkspace` 从 3000 改为 1000，或删除该覆盖以使用默认值。
3. 把必须留在目录中的工作区记忆置顶；未置顶记忆只会在更高价值的记忆填满目录时离开目录，且仍可通过 `memory_search` 获取。
4. 运行几个会话后执行 `/memory`：陈述两次的候选现在已生效，超过 30 天的候选从列表中消失。
5. 预期每个会话的第一轮在提供方前缀缓存上未命中一次；快照文本已改变。
6. 降级到读取域版本 5 的发行版之前，先从 `~/.tomato/storages/tomato_memory/records/` 中删除带 `hits`、`lastUsedAt` 或 `demotedAt` 的记录，或删除该目录以从头重建记忆。
