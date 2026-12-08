# Firecrawl Local 语料工具

[English](README.md) | 中文

私有插件：`firecrawl-local` 运行在本机，整个 Host 共用一个 `serve` 进程；三个工具把它变成按 URL 归档的页面语料，wiki 机器人可以据此增量更新。

不随 TOMATO 分发：它被链接进某一个 profile 并声明了外部二进制，因此缺少 `firecrawl-local` 的部署会在激活时报错，而不是提供跑不起来的工具。

## Tools

| 工具 | 作用 |
| --- | --- |
| `firecrawl_map` | 从站点的 sitemap 与起始页列出全部 URL。内联返回前 200 条，并把完整清单写到语料目录旁边。 |
| `firecrawl_crawl` | 启动整站爬取（`url`）或 URL 批量爬取（`urls`）。立即返回 job id；页面在保存前留在 provider 内存里。 |
| `firecrawl_job` | `status` 报告进度与剩余秒数；`save` 把页面写进语料并报告新增/变更/未变；`cancel` 停止任务并保留已抓取的页面。 |

页面正文从不进入工具结果：`save` 只回答数量、页面索引与文件路径，模型需要时再读。

## Corpus

```
<root>/<host>/pages/<slug>.md      # one file per URL; the slug comes from the URL path
<root>/<host>/manifest.json        # url → { slug, title, statusCode, contentHash, fetchedAt, missingSince? }
<root>/<host>/map-<timestamp>.json # every URL one map call returned
```

- `contentHash` 是 wiki 能增量的原因：未变的页面保留原文件与条目，变更的页面被重写并报告为 `changed`。
- 只有当一次爬取在自己的上限之内正常结束时，页面才会被标记 `missingSince`，因为那表示爬虫确实看过整站。被 `limit` 截断的爬取，或只抓选定 URL 的批量爬取，从不标记任何页面。
- `root` 是语料根目录；wiki 本身由 skill 写入，不由本插件负责。

## Configuration

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `binaryPath` | `''` | `firecrawl-local` 的绝对路径；留空则从 `PATH` 解析。 |
| `serveUrl` | `''` | 使用已在运行的 `serve`，而不是新起一个（用于调试，或你自己常驻的服务）。 |
| `token` | `''` | 访问 `serveUrl` 的 Bearer token。 |
| `outputRoot` | `''` | 语料根目录；留空使用 `~/.tomato/firecrawl`。 |
| `allowPrivate` | `false` | 允许爬虫访问 localhost 与私有地址。只有当页面自身的指令不得把智能体引向内部时才开启。 |
| `cloud` | `off` | Firecrawl Cloud 转交。`off` 让所有请求留在本机；`search` 只转交搜索；`auto` 还允许云端抓取拒绝本机的页面。 |
| `browser` | `auto` | 已安装的 Chrome 渲染页面时的取值；`never` 与 `always` 强制选择。 |
| `chromePath` | `''` | 显式指定 Chrome/Chromium 可执行文件。 |
| `defaultLimit` | `100` | 调用未给 `limit` 时每次爬取的页数；调用最多可要求 5000。 |
| `requestTimeoutMs` | `120000` | 单次本地 API 请求的预算。 |

## Install

```bash
cargo install firecrawl-local          # or build apps/local from a firecrawl checkout
pnpm --dir ~/.tomato/profiles/desktop add link:/path/to/tomatoHarness/plugins/firecrawl-local
# add "@tomato/firecrawl-local" to tomato.profile.bundles in that profile's package.json
```

一次爬取任务从启动起存活一小时，在 `firecrawl_job save` 写入之前一直留在内存里。`status` 报告剩余秒数，剩余不足十分钟时插件会提醒。

## Verification

```bash
node --test plugins/firecrawl-local/tests/corpus.test.mjs   # fake serve covers slug, hash, manifest, polling
firecrawl-local serve --port 3002 &
# then point the plugin at it with serveUrl and crawl a real documentation site
```