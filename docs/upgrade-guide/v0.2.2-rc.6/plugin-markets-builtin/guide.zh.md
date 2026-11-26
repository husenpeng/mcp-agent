---
kind: upgrade-guide
description: "插件市场成为 Web 组合的内置部分；可选的插件市场组合包退役，插件页不再列出它。"
---

# 插件市场内置于 Web 组合

[English](guide.md) | 中文

## 变更

Web 组合直接挂载插件市场的 Host 半（`@tomato/plugin-tomato-market`）与市场标签页（`@tomato/client-ui-tomato-market`）。同样挂载 Host 半的可选组合包层退役：选中它会两次注册 `/api/tomato-market` Fetch 路由，导致组合包自己的条目激活失败。插件页不再把市场列为可开关的插件；通用市场与营销市场标签页在每个 Web 与 Desktop profile 上保留。

## 迁移

1. 无需手动操作：下次启动时 app-boot 会从已存 profile 的组合包列表移除 `@tomato/plugin-tomato-market` 与旧名 `tomato-market`。市场标签页因 Web 组合的挂载而继续可用。
2. 曾插入市场组合包行的 profile patch 或脚本应删除该行；组合已提供相同的行。
3. 本包不再声明 `tomato.bundle`。把它当作可安装组合包的工具应改按 Web 组合的内置插件对待。