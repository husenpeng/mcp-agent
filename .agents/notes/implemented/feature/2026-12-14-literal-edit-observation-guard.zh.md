# Agent Note: 字面量编辑无需先前观测

状态：implemented

[English](2026-12-14-literal-edit-observation-guard.md) | 中文

## 问题

`@tomato/fs-observation-policy` 会以 `FS_NOT_OBSERVED` 拒绝会话未观察过的目标的每一次 `edit`。因此，会话从未通过 `read` 工具读过的内容完全无法编辑——技能脚本生成的文件、格式化工具重写的文件、子 agent 写入的文件，或任何由 `bash` 命令产生的文件。唯一的恢复方式是先 `read`，而被委派或恢复的会话必须重复这一读取，且拒绝发生在流程中途：生成器写好了文件，紧接着的编辑失败。

## 决策

`fs/edit-intent` 对未见目标不返回防护，提供方因此执行其无条件的字面量编辑。确认存在的观测以自身版本作为比较并交换基础，确认缺失的目标仍以 `FS_NOT_FOUND` 拒绝。`fs/write-intent` 与 `fs/delete-intent` 保留先前观测要求。

一个经过校验的配置字段 `editRequiresObservation`（默认 `false`）可恢复 `FS_NOT_OBSERVED` 拒绝。录制场景 `fs-policy-reject` 与 `apply-patch-rejected` 设置该字段，因为拒绝本身就是该场景的内容。`fs-observation-policy` 行随发行版交付的取值仍由[随发行版交付的文件系统修改默认值](2026-10-29-shipped-fs-mutation-defaults.zh.md)决定。

一次严格拒绝不会终止编辑。工具会通过提供方重读目标一次、记录这次观察，再重试同一次字面量替换，因此严格部署返回的是结果而不是恢复指令；只有第二次仍被拒才上报。`tool-fs` 的 `recoverUnobservedEdit`（默认 `true`）控制该重试，`fs-policy-reject` 场景关闭它，因为拒绝才是该场景的内容。

区别在于操作本身。字面量编辑点名它要替换的文本，提供方在自身锁内把该文本与当前内容匹配，因此未读目标要么精确匹配、要么保持不变。全文件写入不说明任何关于既有内容的信息，删除则不读取就移除内容；两者都保留防护。

## 考虑过的替代方案

**为 shell 命令触碰的文件登记观测。** shell 报告的是数据流，而不是文件效果，因此生成器脚本创建了哪些路径无法从命令或其输出中恢复；对整个工作区做前后扫描又会把每次 `bash` 调用变成一次仓库 diff。

**把 `write` 的防护也去掉。** 全文件写入替换的是会话从未看过的内容；促使本次改动的场景以字面量编辑收尾，而覆盖文件的动作在 `read` 之后仍然可用。

**把该策略从随发行版交付的组合中移除。** 禁用该行同时会丢掉会话确实读过的文件的版本新鲜度防护，而录制的策略场景与 `write` 防护仍依赖它。

## 后果

- 会话可以编辑它从未读过的文本。由于不存在观测，未读编辑无法以 `FS_STALE_VERSION` 失败：会话之外发生的重写要到工具读取该文件时才被发现。
- 对未观察目标而言，`old_string` 的唯一性是唯一锚点，因此过时或被收窄的 `old_string` 可能替换掉会话从未读过周边内容的文件中的文本。
- 写入前读取的拒绝与防护创建恢复流程不变。只有在 `recoverUnobservedEdit` 关闭或重试再次被拒时，严格模式的编辑拒绝才会到达模型。
- 自动重读满足了严格策略，却没有把读到的内容展示给模型；字面量锚点仍是替换文本的唯一证据。
- 系统提示中的 `edit` 指导仍建议先读取；策略不再强制它。

## 测试

- `packages/fs/fs-observation-policy/tests/policy.spec.ts` 固定未见、存在与缺失三种决策，以及 `editRequiresObservation` 的两个取值。
- `packages/fs/tool-fs/tests/integration.spec.ts` 通过工具注册表对本机后端驱动两种部署：随发行版交付的默认值编辑未读文件而 `write` 仍拒绝；严格部署重读一次并完成编辑；关闭 `recoverUnobservedEdit` 恢复拒绝；持续拒绝的策略只被读一次并如实上报。
- `fs-policy-reject` 以 `editRequiresObservation: true` 与 `recoverUnobservedEdit: false` 重放；`apply-patch-rejected` 使用严格策略，`apply_patch` 不走该恢复。
