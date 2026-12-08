---
kind: upgrade-guide
description: "read 工具的 offset 越界现在以 FS_OUT_OF_RANGE 失败，不再与文件缺失共用 FS_NOT_FOUND，按错误码分支的调用方与记忆可以区分两者。"
---

# read 把 offset 越界报告为 FS_OUT_OF_RANGE

[English](guide.md) | 中文

## 变更

`@tomato/tool-fs` 的 `read` 在 `offset` 超过现有文件最后一行时抛出 `FS_OUT_OF_RANGE`。此前该失败携带的是 `FS_NOT_FOUND`——与文件缺失同一个码，两种故障无法按码区分。

`@tomato/fs` 的 `FS_ERROR_CODES` 新增 `FS_OUT_OF_RANGE`；该码是 `FsErrorCode` 联合的一部分。失败文本不变。

## 迁移

1. 把 `read` 的 `FS_NOT_FOUND` 当作「文件不存在」处理的调用方，对 offset 超过 EOF 的情形现在行为正确：失败码是 `FS_OUT_OF_RANGE`，不再进入该分支。
2. 把两种故障合并匹配的调用方必须同时匹配两个码。
3. `@tomato/experimental-tool-memory` 与 `@tomato/evolve-detector` 按码分组失败。本版本之前以 `FS_NOT_FOUND` 记录的 pitfall 或未解决签名，可能已把 offset 故障与文件缺失合并；这些行按原样保留，不会重写。新行将两者分开。
4. 存储了旧码的已记录 Session 原样重放；只有新的失败携带新码。

以大于文件行数的 `offset` 调用 `read`，确认失败的 `info.code` 是 `FS_OUT_OF_RANGE`；对不存在的路径调用，确认是 `FS_NOT_FOUND`。
