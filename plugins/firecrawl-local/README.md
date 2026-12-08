# Firecrawl Local corpus tools

English | [中文](README.zh.md)

Private plugin: `firecrawl-local` runs on this machine, the plugin owns one `serve` process for the whole Host, and three tools turn it into a URL-keyed page corpus that a wiki robot can update incrementally.

Not shipped with TOMATO: it is linked into one profile and declares the external binary, so a deployment without `firecrawl-local` fails at activation instead of offering tools that cannot run.

## Tools

| Tool | Job |
| --- | --- |
| `firecrawl_map` | List a site's URLs from its sitemaps and start page. Inlines the first 200 and writes the complete list beside the corpus. |
| `firecrawl_crawl` | Start a site crawl (`url`) or a URL batch (`urls`). Returns a job id immediately; pages stay in the provider's memory until saved. |
| `firecrawl_job` | `status` reports progress and remaining seconds; `save` writes pages into the corpus and reports new/changed/unchanged; `cancel` stops the job and keeps pages fetched so far. |

Page bodies never enter a tool result: `save` answers counts, a page index, and file paths the model reads on demand.

## Corpus

```
<root>/<host>/pages/<slug>.md      # one file per URL; the slug comes from the URL path
<root>/<host>/manifest.json        # url → { slug, title, statusCode, contentHash, fetchedAt, missingSince? }
<root>/<host>/map-<timestamp>.json # every URL one map call returned
```

- `contentHash` is what makes a wiki incremental: an unchanged page keeps its file and its entry, a changed page is rewritten and reported as `changed`.
- A page is marked `missingSince` only when a crawl ended under its own cap, which means the crawler really looked at the whole site. A crawl that stopped at `limit`, or a batch of chosen URLs, never marks anything.
- `root` is a corpus root; the wiki itself is written by the skill, not by this plugin.

## Configuration

| Field | Default | Meaning |
| --- | --- | --- |
| `binaryPath` | `''` | Absolute path of `firecrawl-local`; empty resolves it from `PATH`. |
| `serveUrl` | `''` | Use an already-running `serve` instead of starting one (debugging, or a server you keep open yourself). |
| `token` | `''` | Bearer token for `serveUrl`. |
| `outputRoot` | `''` | Corpus root; empty uses `~/.tomato/firecrawl`. |
| `allowPrivate` | `false` | Let the crawler reach localhost and private addresses. Enable only when a page's own instructions must not be able to steer the agent inward. |
| `cloud` | `off` | Firecrawl Cloud hand-off. `off` keeps every request on this machine; `search` sends only search; `auto` also lets the cloud fetch pages that refuse this machine. |
| `browser` | `auto` | When the installed Chrome renders pages; `never` and `always` force the choice. |
| `chromePath` | `''` | Explicit Chrome/Chromium executable. |
| `defaultLimit` | `100` | Pages per crawl when the call omits `limit`; a call may ask for up to 5000. |
| `requestTimeoutMs` | `120000` | Budget for one local API request. |

## Install

```bash
cargo install firecrawl-local          # or build apps/local from a firecrawl checkout
pnpm --dir ~/.tomato/profiles/desktop add link:/path/to/tomatoHarness/plugins/firecrawl-local
# add "@tomato/firecrawl-local" to tomato.profile.bundles in that profile's package.json
```

A crawl job lives one hour from its start and stays in memory until `firecrawl_job save` writes it. `status` reports the remaining seconds and the plugin warns when fewer than ten minutes are left.

## Verification

```bash
node --test plugins/firecrawl-local/tests/corpus.test.mjs   # fake serve covers slug, hash, manifest, polling
firecrawl-local serve --port 3002 &
# then point the plugin at it with serveUrl and crawl a real documentation site
```