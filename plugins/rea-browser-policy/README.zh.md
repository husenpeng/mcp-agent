# tomato-rea-browser-policy

[English](README.md) | 中文

TOMATO REA 机器人的网页逆向分析浏览器策略：把 `rea-chrome`（attach 模式的 chrome-devtools-mcp）限制在用户指定要分析的域名内，且只放行逆向所需的读取与交互操作。

## 做了什么

- 挂载 `rea-chrome`：以 `--browser-url http://127.0.0.1:9222` 连接用户以 `--remote-debugging-port=9222` 启动的已登录 Chrome。
- 注册 `rea_bind_target` 工具：会话内绑定一次目标页面 hostname，绑定持续到 agent 销毁，不可重绑。
- 通过 `tools/pre-execute` 过滤每个 `mcp__rea-chrome__*` 调用：navigate 只允许绑定域名，`evaluate_script` 拒绝含写向特征的脚本，白名单外工具一律 deny，无审批通路。

## 模型体验

新增一个工具（`rea_bind_target`）和一段 prompt 说明。绑定成功前所有浏览器工具都不可用；每次 deny 返回可执行的理由。
