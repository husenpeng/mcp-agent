# Agent Note: 记忆检索默认开启、空闲整合与按价值淘汰

Status: implemented

[English](2026-11-22-memory-default-on-idle-dreaming-and-value-eviction.md) | 中文

## 问题

Muse 记忆层交付时能力齐备，但大部分处于关闭状态。语义检索需要另外启用 embedding 提供方；dreaming 保持禁用，除 `/memory dream run` 之外没有任何触发方式；结束的回合产生的候选也没人被告知。两周后一台 Host 上的数据印证了这个结果：61 条记录里 51 条是从不进入上下文的候选，12 天内积累 10,921 条情节、单个项目三千条，而 dream 一次都没跑过。

淘汰只按时间。候选按年龄剪除，项目满额时丢弃最旧的观察卡，于是一条有价值但安静的陈述可能给最近的噪声让位。整合工作表把重复的失败信息排在第一顺位，而记忆服务本身拒绝提升这些内容；dreaming 还运行在 `report` 模式，其操作却被报告为已应用。

## 决定

- **检索默认开启。** Muse 配置包以启用状态挂载 HTTP embedding 提供方，指向回环地址的 Ollama。端点不可达时，连续失败达到提供方阈值后暂停，检索回退到词法排序，因此状态不会比之前更差。
- **dreaming 默认开启，且只在 Host 空闲时运行。** 配置包以 `applyMode: candidates` 启用该行。`@tomato/memory-dream` 监听 `session/event`：`turn/start` 清除空闲计时器并中断正在进行的整合，最后一次 `turn/end` 装上 `idleDelayMs`（20 秒）的计时器。计时器触发时若没有进行中的回合且 `isDue(view)` 成立，就用刚结束的那个 Session 跑一轮。中断不会推进游标，同一分块留到之后的空闲窗口重试。回合进行中仍可手动执行 `/memory dream run`。
- **淘汰按价值排序，而不是按年龄。** [`recordValue`](../../../../packages/experimental/memory/src/value.ts) 按 0–100 打分，依据是生效状态、置顶、范围、种类、证据计数、原话校验、结构邻居、新鲜度、持久化检索命中数、派生身份扣分与待决提案。`episodeValue` 把总结排在观察之上，并计入事实数、叙述、提升、类型、新鲜度与命中数。达到容量上限时服务先淘汰价值最低的候选，生效记录只有低于 `MIN_ACTIVE_EVICTION_VALUE`（40）才会被淘汰，置顶记录永不淘汰；情节先淘汰价值最低的观察，之后才轮到总结。保留天数仍是绝对上限，而不再是唯一规则。低于 `candidateMinValue`（20）的候选在 `candidateGraceHours`（72 小时）后被剪除。命中持久化、按状态的上限以及取代进程内计数器的候选生命周期由[目录笔记](2026-12-03-memory-progressive-disclosure.zh.md)决定。
- **结束的回合会询问它最好的候选。** `@tomato/experimental-tool-memory` 写入 `plugin:tool-memory/candidates`，携带回合号、最多三条自上次询问以来发生变化并按价值排序的候选，以及每条的价值分，受 `announceCandidates` 与 `announceMinValue`（25）约束。只有自上次询问以来发生变化的陈述才会再次被询问，待决的替换提案则总是被询问。`@tomato/experimental-muse-insights` 的浏览器侧注册 `conversation.chat.turnTail` 卡片，逐条询问这条陈述是否要记住，并经会话的命令端点以 `/memory confirm` 或 `/memory dismiss` 结算，因此确认不消耗模型请求，也不会重开该回合。
- **整合策略与服务自身的规则一致。** dreaming 不再从失败情节或 `failed:`/`error:` 开头的事实构建重复事实目标；`report` 模式返回独立的 `reported` 状态，而不是声称 `applied`；分块回复里没有有效 JSON 时把它给出的原因写进结果说明，合法但零操作的计划则记为 `no operations planned` 并保留其自带的 notes（[dream 提升的幂等与新证据覆盖](../bug-fix/2026-11-24-dream-promotion-idempotency.zh.md)）；工作表阈值与每分块 token 预算成为 `Config` 字段。

## 备选方案

- **继续按年龄淘汰。** 否决：实测存储里既有有价值的安静陈述，也有低价值的新鲜噪声，年龄无法区分两者。
- **用一次模型轮次询问候选。** 由模型在回合结束追问，每轮多一次请求，还要重开对话。卡片走同样的命令路径把问题递到人面前，却不产生请求。
- **每轮询问所有候选。** 否决：积压会在每轮重复自己，并让人习惯性忽略卡片。只有自上次询问以来发生变化的陈述才会再次被询问。
- **以 `full` 模式启用 dreaming。** 否决：合并会删除记录，提升会写入约束。`candidates` 让每个提案都等人确认，与记录层的原话规则一致。
- **不看回合、按定时器运行 dreaming。** 否决：整合请求会与正在进行的回合争用同一条模型路由，并可能拖延回答。

## 影响

- 没有可达 embedding 端点的部署只会多出一个暂停的提供方，检索保持词法；该状态持续到冷却结束。
- 空闲 Host 每处理一个分块发一次 dream 请求，受 `maxTokensPerChunk`、`maxChunksPerRun` 与 `maxTargetsPerChunk` 限制。中途开始的回合会中断这次调用，游标保持不动。
- 工作区满额时，价值低于 40 的生效记录可能被淘汰；置顶记录与高于该下限的记录仍会让写入以 `workspace-full` 失败。
- 命中计数持久化在记录上；取代进程内计数器的按状态上限由[目录笔记](2026-12-03-memory-progressive-disclosure.zh.md)决定。
- 在 Host 空闲期间变化的候选可能在下一个回合被询问；从不变化的陈述仍可通过 `/memory due` 与 `memory_search` 取到。

## 验证

- `pnpm exec vitest run packages/experimental/memory/tests packages/experimental/memory-dream packages/experimental/tool-memory packages/experimental/muse-bundle packages/experimental/muse-insights` 覆盖价值打分、候选淘汰与宽限剪除、情节淘汰顺序、空闲状态机（装上计时器、取消、中断、保留游标、处置）、失败事实排除、`reported` 状态、询问阈值与变化门、轮次尾部卡片的操作与失败文案，以及组装后的配置包行。
- `pnpm run gen-config-catalog` 记录新字段，`pnpm run verify-config-catalog` 在生成页面与字段不一致时失败。
- 配置包组合测试启动真实 profile Loader，并断言启用的 embedding、dream 与 memory 行。

一份提议中的[记忆学习闭环](../../proposed/feature/2026-11-26-memory-learning-loop.zh.md)将以一份 dream 运行报告取代逐轮候选卡片，并以分级策略取代 `applyMode: candidates`；在它落地之前，本笔记描述的是已发布的默认值。
