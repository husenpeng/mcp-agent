# Agent Note: 揭出自身 Session 的 Chat 把文件交给等它绘出的右侧栏

Status: implemented

[English](2026-12-04-reveal-hand-off-for-panel-conversation-file-opens.md) | 中文

## 问题

在机器人对话的工具行里点击文件地址会失败，Chat 的文件打开对话框显示 `sidebarRight: no session surface is mounted`。机器人页把对话通过共享的嵌入式 Conversation 画在全局面板里，因此这段对话在屏幕上，而右侧栏没有为它的 Session 绘制任何面：右侧栏的「在屏 Session」由 Session 选择 *与* 主面板共同决定，一旦全局面板占了主栏就变成 `undefined`。`openResource` 按设计拒绝向没有人绘制的面写入，于是这次手势无处落定，Chat 把这条拒绝当成产品文案展示出来。

## 决策

产出引用的 Chat 先揭出自己的 Session，右侧栏随后把文件落在那次提交绘出的面上。

- `@tomato/client-ui-chat` 仍按原样构造文件地址。右侧栏绘制了某个 Session 时——这段 Chat 自己的，或它旁边的那个（例如子代理对话 tab 所属的父 Session）——文件照旧在那里打开。右侧栏完全不绘制 Session 时，Chat 先通过 `ctx.uiWorkspace.openSession` 把自己的 Session 选为主对话，再把地址交给新的导航入口 `ctx.sidebarRight.openResourceWhenMounted(sessionId, address, options)`，文件因此落到那条 Session 的右侧栏，而不是一个没人绘制的列。
- `openResourceWhenMounted` 在手势当下就认领地址，因此没有类型会打开的地址仍然当场抛错，与 `openResource` 一致。Session 已在屏幕上且 store 已铸出时立即打开；否则认领结果留在控制器内等待。
- 席位通过注入的 `settleQueuedOpens` 报告自己的提交，控制器在那里结算队列——这正是该 Session 的面存在的第一刻。排队中的打开在另一个 Session 接管屏幕、该 Session 的 store 采用被释放或插件卸载时被丢弃，因此用户已经离开的手势不会在以后突然生效。
- 这条规则放在 `openChatFile`（`packages/client/ui-chat/src/client/file-open.ts`）里，而不是塞进 View 的注入面，因此无需渲染 Chat 即可测试。

## 考虑过的替代方案

**用操作系统默认应用打开文件。** Host 已提供 `session/openWorkspacePath`，这是改动最小的做法。但它会让机器人提到的每个文件都离开产品，在 Host 没有桌面的远程与 Web 端会被拒绝，也违背「文件在产出它的对话旁边打开」这条既有规则。

**给机器人页自建文件预览面。** 这样可以留在原页，但会为一个使用方新造一套查看器，重复 Document Preview 的加载、渲染器选择与刷新规则。

**让右侧栏跟随面板托管的 Session。** 更深的做法是新增一个接缝，让全局面板声明它显示的 Session，从而让这一列绘制该 Session 的面。但那会改变 `uiSession.adapter.current` 对所有使用方的含义，并把「每 Session 一个面」变成「每个显示的对话一个面」；揭出交接在不重新定义「在屏 Session」的前提下解决了同一个手势。

## 影响

- 面板托管对话里的文件点击会导航到该 Session 的完整对话。机器人页的对话列表后退一次即可回到，文件 tab 等它落定。
- `ISidebarRight` 增加一个方法，面板席位增加一个注入回调；`openResource` 对没有在屏 Session 的调用方仍然抛错，接线错误因此依然会响。
- Tab 域对排队中的打开与直接打开记录一致：一条历史记录，`params`（例如行号引用）原样送达。

## 验证

`sidebarRight` 的控制器用例覆盖立即打开、排队与结算、被拒绝的地址、手势顺序，以及每条丢弃路径（另一个 Session 接管屏幕、没有在屏 Session、store 被释放）；插件的 apply 用例端到端覆盖揭出流程，席位用例覆盖由绘制出的面驱动的结算。`ui-chat` 的 `openChatFile` 用例覆盖仅在右侧栏绘制别的 Session 时才揭出、工作目录回退以及行号参数。`pnpm run typecheck` 与 GUI 测试套件均通过。