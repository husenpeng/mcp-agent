---
kind: upgrade-guide
description: "The read tool's out-of-range offset now fails with FS_OUT_OF_RANGE instead of sharing FS_NOT_FOUND with a missing file, so callers and memory that branch on the code can tell the two apart."
---

# read reports an out-of-range offset as FS_OUT_OF_RANGE

English | [中文](guide.zh.md)

## Change

`@tomato/tool-fs`'s `read` throws `FS_OUT_OF_RANGE` when `offset` is past the last line of an existing file. Before this release that failure carried `FS_NOT_FOUND`, the code a missing file also uses, so the two faults were indistinguishable by code.

`FS_ERROR_CODES` in `@tomato/fs` gains `FS_OUT_OF_RANGE`; the code is part of the `FsErrorCode` union. The failure text is unchanged.

## Migration

1. A caller that treats `FS_NOT_FOUND` from `read` as "the file does not exist" now behaves correctly for an offset past EOF: the failure is `FS_OUT_OF_RANGE` and no longer takes that branch.
2. A caller that matches the two faults together must match both codes.
3. `@tomato/experimental-tool-memory` and `@tomato/evolve-detector` group failures by code. A pitfall or unresolved signature recorded before this release under `FS_NOT_FOUND` may have merged an offset fault with a missing file; such rows stay as recorded and are not rewritten. New rows separate the two.
4. A recorded Session that stores the old code replays unchanged; only new failures carry the new code.

Call `read` with an `offset` larger than the file's line count and confirm the failure's `info.code` is `FS_OUT_OF_RANGE`; call it on a missing path and confirm `FS_NOT_FOUND`.
