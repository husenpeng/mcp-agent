---
kind: upgrade-guide
description: "Muse 回顾行现在拒绝它未声明的配置字段，所以仍写着已改名节奏键的 profile 会在加载时失败，而不是按默认值运行。"
---

# Muse 回顾拒绝未声明的配置键

[English](guide.md) | 中文

## 变更

当该行的 `config` 写明本包未声明的字段时，`@tomato/experimental-muse-insights` 现在会加载失败。Loader 会把未声明的键合并进解析后的配置而不拒绝它们，因此此前这种过期的行一直在按默认值运行，而它的 `cordis.patch.yml` 显示的是服务从未读取的值；这样设置的节奏不可能生效。

失败信息会点名出问题的字段。未知字段报为 `muse-insights: unknown config key "<字段>"`。被 [rc.4 节奏指南](../../v0.2.1-rc.4/muse-insights-cadence/guide.zh.md)替换的两个节奏键分别报为 `muse-insights: config key "recapIntervalMinutes" was renamed to "recapNoticeMinutes"`，`taskIntervalMinutes` 与 `summaryIntervalMinutes` 同理。

该行的**配置**页只会暂存已声明的字段，所以从该页保存不会触发这种失败。

## 迁移

1. 在所有仍设置它们的 `cordis.patch.yml` 或 overlay 中改名：`recapIntervalMinutes` → `recapNoticeMinutes`，`taskIntervalMinutes` → `summaryIntervalMinutes`；两者的节奏含义由 [rc.4 节奏指南](../../v0.2.1-rc.4/muse-insights-cadence/guide.zh.md)定义。
2. 删除该行未声明的其他字段。[配置目录](../../../config-catalog.zh.md#tomatoexperimental-muse-insights)列出了全部可接受字段。
3. 重新加载 profile 并确认该行已激活。仍写着已移除字段的行会保持未激活，并带着上面的信息出现在启动警告中，同时给出替代它的字段。

验证 Muse 回顾行能以新键激活，并确认故意写错的键会让它保持未激活并给出该信息，而不是留下一个按默认值运行的行。