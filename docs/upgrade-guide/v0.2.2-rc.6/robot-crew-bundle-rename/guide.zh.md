---
kind: upgrade-guide
description: "可选的 crew bundle 更名为 `@tomato/robot-crew-bundle`；`@tomato/experimental-` 旧名退役，仍列着旧名的 profile 会在打开时移除该条目。"
---

# Crew bundle 更名

[English](guide.md) | 中文

## 变更

贡献 crew 工作流的可选 bundle——存储支撑的 crew provider、它的 Remote 传输、crew 控制器、agent crew 工具，以及带画布与群聊页签的 crew 页面——现在以 `@tomato/robot-crew-bundle` 发布，原名为 `@tomato/experimental-robot-crew-bundle`。包目录、插件行、配置与行为都不变，公开发行族改用新的 npm 名。

实验包层把 `@tomato/experimental-` 前缀保留给命名策略之前就存在的包；较新的包使用不带前缀的名字，以免将来转入产品层时再改名。安装现在把 `@tomato/experimental-robot-crew-bundle` 视为已退役的名字，仍列着它的 profile 会在下次打开时移除该条目，而不是去解析一个已不存在的 bundle 而失败。

## 迁移

1. 在每个列着它的 profile 里把 `@tomato/experimental-robot-crew-bundle` 换成 `@tomato/robot-crew-bundle`。安装只会在打开时移除退役条目，不会代你改名。
2. 安装或升级该包：改名后的包是公开发行成员，旧 npm 名不再有新版本。
3. 通过插件页启用过 crew 工作流的 profile 重新选择 **Robot Crew**，它会写入新名字。工作流本身不变：已有的 crew 记录、run 与协作房间都留在原处。