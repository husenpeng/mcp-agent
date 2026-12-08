# plugins/

[English](README.md) | 中文

独立插件源码：其中一个目录是出厂组合包挂载的工作区包，其余目录是可安装到 profile 的外部插件。

| 目录 | 内容 |
|---|---|
| [`ds-bot/`](ds-bot/FORK.md) | DS Bot 0.2.3 的 Tomato 适配分支（Apache-2.0，社区插件） |
| [`tomato-campaign/`](tomato-campaign/README.md) | Tomato Campaign 适配副本 |
| [`tomato-market/`](tomato-market/README.zh.md) | 插件市场的 Host 半：读取开源 Tomato Harness 插件目录与营销目录，并把安装交给插件页自己的安装对话框（MIT）。它的标签页是 `@tomato/client-ui-tomato-market` |
| [`figma-bridge/`](figma-bridge/README.zh.md) | Figma 的本地写入通道：MCP relay 加一个驱动 `figma.*` API 的 Figma 开发插件。它不能新建文件 |
| [`e2e-eval-bundle/`](e2e-eval-bundle/README.zh.md) | 私有 E2E 评测 bundle，作为可选插件随安装包分发：三个确定性工具，按固定门槛判定一轮执行、写报告与 raw 证据、滚动基线 |

安装方式见各目录的说明。`tomato-market` 是工作区包，随仓库测试、类型检查与中英对照配对一起校验；`tomato-work-bridge` 与 `e2e-eval-bundle` 是位于工作区但不进入 TypeScript 包层的工作区成员；其余副本只在需要时安装。
