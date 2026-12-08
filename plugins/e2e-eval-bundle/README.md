# E2E evaluation bundle

English | [中文](README.zh.md)

Four-dimension experience evaluation for the Tomato assistant on any page you point it at. The browser side collects the evidence — network-panel request bodies, SSE replay, DOM assertions, screenshots — and the agent hands it in as one JSON payload; the plugin does only the deterministic half. One tool per job, so each step can be re-run alone:

| Tool | Job | Output |
| --- | --- | --- |
| `e2e_judge` | Judges one observation payload (`interaction`, `api`, `perf`, `logic`) against the fixed gates | A verdict carrying hard-gate failures and trend warnings |
| `e2e_report` | Writes the eight-chapter run report and its raw evidence, and copies the screenshots | `<root>/docs/eval/runs/<runId>/{report.md, raw/*.json, shots/}` |
| `e2e_baseline` | Rolls the baseline forward and diffs the run against the previous one | `<root>/docs/eval/baseline.json` with deltas and regressions |

The plugin bakes in no page and no workspace. Pass the root on each call, or configure `reportRoot` once.

## Gates

- Interaction, API, and product logic are hard gates: any failure fails the run.
- Product performance is recorded and never gates: a silent window over 30 s, a stream duration over its turn shape's threshold, one turn's prompt over 150K tokens, and a `POST /sessions` response over 50 KB raise trend warnings only.
- A 5xx whose path matches a configured `known5xx` pattern is reported as `known-5xx` and does not fail the API gate; with no pattern configured every 5xx fails it.
- An aborted turn is excluded from slow-stream judging, because the person's Stop decides its duration.

`DEFAULTS` in [`lib/index.js`](lib/index.js) holds every threshold; the evaluation rules the agent follows state the same numbers, so a change to one must change the other.

## Configuration

The bundle accepts Cordis config, so one installation serves several pages and workspaces:

| Field | Purpose |
| --- | --- |
| `target` | The page or environment under evaluation, such as `https://test.example.com`. The report header shows it when the caller records no `env` in `meta`. |
| `reportRoot` | The workspace root that receives `docs/eval` when a call omits `root`. Without either, the write tools refuse rather than pick a directory. |
| `known5xx` | Regular-expression sources for 5xx responses already documented as backend defects. |

```yaml
- id: tool-e2e-eval
  config:
    target: 'https://test.example.com'
    reportRoot: /path/to/workspace
    known5xx:
      - '/api/v1/campaigns\?.*keyword='
```

## Implementation

- Plain ESM: [`lib/index.js`](lib/index.js) is the shipped entry and needs no build step, so enabling the bundle never depends on this repository's TypeScript project graph.
- Deterministic: no network, no model call, no clock. The same payload always produces the same verdict.
- Shipped as an optional bundle: the installation carries it switched off, and **Settings → Plugins** switches it on. The row mounts it by package name, so a robot specification can declare the plugin as `@tomato/e2e-eval-bundle`; a relative path would surface as a `file://` URL there instead.