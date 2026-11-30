---
kind: upgrade-guide
description: "Muse 配置包现在把每日洞察行随包设成四小时节奏，因此新 profile 每四小时把新证据合并进回顾并重复一次提示，而不是两小时。"
---

# Muse 配置包随包发布四小时回顾节奏

[English](guide.md) | 中文

## 变更

Muse 配置包的 `cordis.patch.yml` 现在为 `optional-muse-insights` 行设置 `recapNoticeMinutes: 240` 与 `summaryIntervalMinutes: 240`。因此新 profile 每四小时把新证据合并进当天回顾、刷新未完成任务并重复一次回顾弹窗；此前的组合使用包默认的两小时总结运行。

包默认值仍是 `240`（`recapNoticeMinutes`）与 `120`（`summaryIntervalMinutes`），只在 profile 的该行省略这两个字段时生效。已存自己节奏的 profile 会保留自己的值，因为配置包补丁先于 profile 补丁应用。

## 迁移

1. 已经在自己的 `cordis.patch.yml` 里存了节奏的 profile 无需改动：该行仍以 profile 的值为准。
2. 想保留此前组合的两小时总结运行，把该行的 `summaryIntervalMinutes` 设为 `120`，从**配置**页或 profile 补丁保存。
3. 仍写着 `recapIntervalMinutes` 或 `taskIntervalMinutes` 的 profile 会在加载时失败，因为本版本拒绝未声明的字段；请先按[配置键指南](../muse-insights-config-keys/guide.zh.md)处理，再依赖这里的默认值。
4. 新 profile 预期在启动后不久跑第一次总结，随后在 Host 运行期间每四小时一次。

验证新 profile 中该行显示 `recapNoticeMinutes: 240` 与 `summaryIntervalMinutes: 240`，且存了 `summaryIntervalMinutes: 120` 的 profile 仍每两小时刷新回顾。