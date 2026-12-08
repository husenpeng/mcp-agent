# E2E 评测 bundle

[English](README.md) | 中文

任意页面上番茄助手的四维度体验评测。采集在浏览器侧完成——网络面板的请求体、SSE 回放、DOM 断言、截图——由 agent 整理成一份 JSON payload 交进来，插件只做确定性的那一半。每个工具只做一件事，因此每一步都能单独复测：

| 工具 | 作用 | 产物 |
| --- | --- | --- |
| `e2e_judge` | 按固定门槛判定一份观测 payload（`interaction`、`api`、`perf`、`logic`） | verdict：硬门槛失败项与趋势告警 |
| `e2e_report` | 写固定八章报告与 raw 证据，并复制截图 | `<root>/docs/eval/runs/<runId>/{report.md, raw/*.json, shots/}` |
| `e2e_baseline` | 滚动基线并与上一轮对比 | `<root>/docs/eval/baseline.json`，含 delta 与 regressions |

插件不写死任何页面和 workspace：每次调用传 root，或一次性配置 `reportRoot`。

## 判定口径

- 交互、接口与产品逻辑是硬门槛：任一项失败即该轮不通过。
- 产品性能只记录、不拦门槛：超过 30 s 的静默窗口、超过对应回合形态阈值的流时长、单轮 prompt 超过 150K token、`POST /sessions` 响应超过 50 KB，都只产生趋势告警。
- 5xx 的路径命中配置的 `known5xx` 正则时报为 `known-5xx`，不拦接口门槛；没有配置任何正则时，任何 5xx 都会拦下。
- 中止轮不参与 slow-stream 判定，因为它的时长由用户点 Stop 决定。

阈值都在 [`lib/index.js`](lib/index.js) 的 `DEFAULTS` 里；agent 遵循的评测规则写着同一组数字，改一处必须改另一处。

## 配置

这个 bundle 接受 Cordis 配置，因此一份安装可以服务多个页面与 workspace：

| 字段 | 作用 |
| --- | --- |
| `target` | 被评测的页面或环境，例如 `https://test.example.com`；调用方没有在 `meta` 里记录 `env` 时，报告表头显示它。 |
| `reportRoot` | 调用没有传 `root` 时，`docs/eval` 落在哪个 workspace 根。两者都没有时，写文件的工具会拒绝执行，而不是自己挑目录。 |
| `known5xx` | 已记录在案的后端缺陷 5xx 的正则源。 |

```yaml
- id: tool-e2e-eval
  config:
    target: 'https://test.example.com'
    reportRoot: /path/to/workspace
    known5xx:
      - '/api/v1/campaigns\?.*keyword='
```

## 实现说明

- 纯 ESM：[`lib/index.js`](lib/index.js) 就是发布入口，没有构建步骤，启用这个 bundle 不依赖本仓库的 TypeScript 工程图。
- 确定性：无网络、无模型调用、无时钟依赖，同一份 payload 永远得到同一个 verdict。
- 作为可选 bundle 随安装包分发：安装包里带着它但默认关闭，在**设置 → 插件**里打开。挂载行用包名，因此机器人规格可以把插件写成 `@tomato/e2e-eval-bundle`；写成相对路径则会在那里显示成 `file://` URL。