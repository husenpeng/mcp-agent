# Agent Note: Real-time streaming Computer Use mode (CUA Live)

Status: proposed

[English](2026-12-16-cua-live-realtime-mode.md) | 中文

## 问题

Tomato Harness 现有的[原生 CUA 技术栈](../../implemented/architecture/2026-09-17-experimental-cua-object-api.zh.md)运行在回合制循环中：模型先请求辅助功能树或单窗口 PNG 截图，等待一轮完整 LLM 推理，派发少量动作后再重复。这种模式擅长精确的后台辅助功能操控，但无法满足“人一边说话或打字，一边看着智能体跨应用近实时操作桌面”的交互体验。

三条结构性限制把现有技术栈锁在回合制里：`@tomato/llm` 仅抽象单向请求-响应流，缺少全双工音视频实时会话通道；`cua-macos` 受单槽位单窗口按需抓图限制，且按应用逐个弹窗授权会频繁打断跨应用任务；此外系统缺少面向高速前台执行的原生屏幕浮层、物理光标抢占与动作级双模型风控。

## 提案

在现有回合制 `cua` / `cua_run_code` 工具之外并行新增可选的 **CUA Live** 全流式实时操控模式，通过 `@tomato/cua-bundle` 独立开关暴露，不修改也不影响现有回合制 CUA。架构拆分为三个实验包职责，并复用现有的单一签名 macOS Swift Helper。

### 包拓扑结构

1. **`@tomato/realtime-llm`**（Service Seam）+ 提供方 **`@tomato/realtime-llm-gemini`** 与 **`@tomato/realtime-llm-openai`**：独立于 `@tomato/llm` 的单向请求-响应契约，封装双向全双工 WebSocket 多模态会话（`connect`、`sendAudio`、`sendFrame`、`sendText`、`interrupt`、工具调用事件与断线无感续接）。
2. **`@tomato/cua-live`**（编排层）：负责实时会话生命周期、事件驱动推帧调度、主备模型双触发切换、两级实时风控管线、`plugin:cua-live/run` 会话留痕以及向主 Session 回注摘要。
3. **扩展 `@tomato/experimental-cua-macos` + `@tomato/cua` + `@tomato/cua-bundle` + `apps/desktop`**：复用已签名的 `TOMATO Computer Use.app` Helper（新增 `SCStream` 热帧缓存、`AVAudioEngine`+VoiceProcessingIO 硬件 AEC、穿透式 `NSWindow` 浮层、`CGEventTap` 物理抢占与可调速前台 HID），在 Computer Use 详情页补充模型配置与隐私控制，并在 Desktop 接入全局快捷键与菜单栏入口。

### 模型配置与双触发兜底

`@tomato/cua` 的 Computer Use 详情页新增 **CUA Live 模型**独立配置区，由可热更新的 profile 配置项与动态 `provider` + `model` 联动选择器驱动（沿用 `@tomato/experimental-muse-insights` 的路由选择模式）：

- **视觉操控主模型（`primary`）**：从 `ctx.realtimeLlm` 已注册且凭据就绪的实时多模态路由中选择（Gemini Multimodal Live API 或 OpenAI Realtime API）。
- **二次兜底模型（`fallback`）**：有序备选路由列表，既支持填入另一条 `ctx.realtimeLlm` 实时路由，也支持填入 `ctx.llm` 上注册的普通高速视觉 HTTP 模型（如 `gpt-6.1-terra`、`gemini-4-neon`、`DeepSeek-V4.1-Flash`）。
- **二级风控复核模型（`reviewer`）**：独立可选的 `ctx.llm` 高速轻量模型，用于敏感动作语义复核，避免与主实时通道争抢连接；留空时默认回落到首个可用备选或当前会话轻量模型。
- **悬浮控制条徽章**：实时展示当前生效路由及是否处于降级兜底态，支持会话中一键切换。

兜底切换采用**双触发机制**：

1. **可用性兜底（会话级切换）**：当 `primary` 建连失败、触发限流、断连重试超限或缺少凭据时，`@tomato/cua-live` 按序切换到 `fallback` 并对失败路由计入冷却期。若备选为实时通道则无缝续接；若为视觉 HTTP 模型，则透明降级为“事件抓帧 + 文字/转写语音”高速循环，并在悬浮条显式亮出降级徽章。
2. **能力兜底（单步精定位支援）**：当 `primary` 连续两次动作后画面无有效变化或目标点空时，`@tomato/cua-live` 将当前最新热帧送往 `fallback` 中最强的视觉模型执行单步精准坐标定位与纠偏，拿回坐标后交还 `primary` 继续高速执行。

### 采集、授权、音频与多屏范围

- **会话级全桌面授权 + 隐私黑名单**：启动 CUA Live 前显式请求一次会话级全屏观看与操控授权，保持现有回合制应用级授权体系不变。`SCStream` 通过 `SCContentFilter(display:excludingWindows:)` 自动排除隐私黑名单窗口（密码管理器、钥匙串及用户自选私密应用）。
- **热帧缓存 + 事件驱动推帧**：Swift Helper 常驻 `SCStream` 在内存中刷新最新帧，消除 `SCShareableContent` 冷启动延迟；`@tomato/cua-live` 仅在事件触发时向上游推帧（语音起止、动作结算、聚焦窗口或屏幕切换、模型显式请求刷新），避免静止画面空烧 Token。接近上游 WebSocket 时长或会话预算上限前自动生成状态摘要并无感续连。
- **原生音频与硬件 AEC**：Swift Helper 通过 `AVAudioEngine` 与 VoiceProcessingIO 硬件回声消除统一托管麦克风采集与语音播报，确保主窗口最小化时仍支持随时语音插话打断。Computer Use 权限页在辅助功能与录屏之外补充 `Microphone` 权限状态与申请行。
- **macOS 优先、协议跨平台**：首期原生实现落地 macOS（通过 `liveSession: true` 能力协商声明）；Windows 维持现有回合制 CUA 并平滑隐藏 Live 入口。多显示器场景默认锁定唤起时光标所在屏幕，悬浮条提供一键切屏按钮。

### 执行、抢占、浮层与两级风控

- **动作执行层**：以可调光标速度的前台视觉坐标 HID（`move`、`click`、`double_click`、`drag`、`scroll`、`press_key`、`type_text`）作为热路径，辅以低延迟原生工具（处理中文与长文本的 `paste`、`focus_app` 以及不遍历整树的单点 `inspect_element_at(x, y)`）。
- **原生抢占与浮层**：Swift Helper 通过 `CGEventTap` 并给合成事件写入 `eventSourceUserData` 区分物理输入与注入事件，物理鼠标一动即刻让权，连按两次 `Esc` 立即终止会话。无焦点穿透式 `NSWindow` 承载屏幕标注原语（`overlay_annotate`：画圈、框选、箭头、文字）与紧凑交互悬浮条（状态/波形、语音/文字快捷输入框、光标速度滑块、模型徽章、切屏、静音、停止）。
- **两级实时风控**：一级在本地零网络延迟执行确定性规则、高危快捷键识别（如邮件/聊天中的 `Cmd+Return`、`Cmd+Backspace`）、模型自标 `irreversible: true` 以及目标点单点 AX 检查（命中发送、删除、付款、确认、合并等控件）。安全动作直接放行，同时后台异步监控轨迹是否偏离目标。一旦一级命中风险，执行同步暂停并携带当前帧与用户原始意图送交 `reviewer` 语义复核；若仍判风险，浮层弹出确认条等待人工确认（语音“继续”或回车放行，动鼠标或按 `Esc` 取消）。

### 会话留痕与隐私边界

实时操控作为当前主 Session 内的运行块存在，不替代普通文本对话循环。原始视频帧与麦克风 PCM 音频流严格仅驻内存、永不落盘（仅二级风控触发拦截时可选留存单帧审计证据）。结构化记录——用户语音/文字转写、带目标摘要的动作轨迹、风控裁决与结束摘要——持久化为 `plugin:cua-live/run`（`ignorable: true`），并在结束时向主 Session 追加一条简明摘要，便于后续文本对话与长期记忆衔接。

### 分阶段落地路线

- **M1（macOS Swift Helper 底座）**：`SCStream` 热帧缓存与隐私黑名单、`AVAudioEngine`+AEC、穿透式 `NSWindow` 浮层与紧凑悬浮条、`CGEventTap` 物理抢占与双击 `Esc`、可调速前台 HID 与单点 `inspect_element_at`。
- **M2（实时多模态模型通道）**：`@tomato/realtime-llm` 服务定义、Gemini Live / OpenAI Realtime 提供方及断线重连与故障切换测试。
- **M3（编排、双触发兜底与两级风控）**：`@tomato/cua-live` 事件推帧调度器、`primary` -> `fallback` 双触发切换、一级+二级风控管线与 `plugin:cua-live/run` 持久化。
- **M4（配置 UI、桌面入口与验收）**：Computer Use 详情页模型/隐私/麦克风配置区、Desktop 全局快捷键与菜单栏入口、聊天栏 Live 按钮，并在 dev Desktop 完成联调验收。

## 备选方案

**完全留在回合制 `@tomato/cua` 循环里仅优化截图速度。** 复用单轮接口无需新建 WebSocket Seam，但无法实现原生语音插话打断、亚秒级连续反馈与边说边做。保留回合制 CUA 同时叠加可选的实时栈，能兼顾后台精确操控与前台高速交互。

**以固定帧率持续推送视频流。** 恒定帧率调度最简单，但静止桌面会持续消耗昂贵的多模态 Token 并迅速触及上游连接时长上限。用常驻 `SCStream` 热缓存配合事件驱动推帧，可在保证毫秒级画面新鲜度的同时大幅压缩成本。

**在 Electron 侧而非 Swift Helper 中渲染浮层。** Electron 透明窗口可复用 React 组件，但在 `tomato web` 中不可用，容易触发 macOS 全屏 Space 焦点与穿透异常，且把命中测试与 `CGEventTap` 抢占割裂在两个进程里。统一由 Swift Helper 托管可保证 Web 与 Desktop 体验一致。

**在实时模式下继续沿用逐应用授权弹窗。** 跨应用协作时频繁弹窗会彻底打断实时流体验。拆分为“会话级全桌面授权 + 隐私黑名单”既保护密码管理器与私密窗口，又保持回合制逐应用授权不受影响。

**每次点击都同步调用二级审查模型。** 每次指针动作增加 300–1500 ms 往返延迟会破坏高速操控体验。采用零延迟本地一级筛查，仅在命中高危边界时同步挂起交二级复核，并辅以异步轨迹监控，可兼顾速度与安全。

**单独发布第二套 Swift Helper 组合包。** 独立二进制虽能隔离代码，但 macOS 27.3 正在收紧第三方控制权限，让用户走两遍系统授权流程体验很差。复用单一签名 Helper 可保持权限体系统一。

## 验收标准

- 在 macOS 上通过 `@tomato/cua-bundle` 启用 CUA Live 后，全局快捷键、菜单栏与聊天输入栏入口均可用，且现有 `cua` / `cua_run_code` 测试与行为保持不变；非 macOS 宿主平滑隐藏 Live 入口。
- Computer Use 详情页支持持久化并热生效 `primary`、`fallback`、`reviewer` 路由及隐私黑名单，并在权限区并列展示 `Microphone`、`Accessibility` 与 `Screen Recording`。
- 实时运行期间，隐私黑名单窗口不出现在采集帧中；物理鼠标移动立即让权且合成事件零误触发；连按两次 `Esc` 可干净结束会话。
- 模拟 `primary` 建连失败或限流时自动按序降级到 `fallback`（覆盖实时与视觉 HTTP 两类目标）并在悬浮条展示降级徽章；连续两次无画面变化的动作能触发单步 `fallback` 精准坐标定位支援。
- 一级规则与单点 AX 能识别不可逆动作（发送/删除/付款等），同步调用 `reviewer` 复核，确认有风险时弹出浮层确认条暂停等待人工放行；普通安全点击不产生二级模型往返延迟。
- 结束后的实时会话持久化为 `plugin:cua-live/run`（`ignorable: true`）并向主 Session 回注摘要，原始视频帧与音频缓冲不写入磁盘。

## 风险

**上游实时 API 限流、时长上限与成本波动。** Gemini Live 与 OpenAI Realtime 均有连接时长限制且计费高于纯文本接口；事件驱动推帧、会话预算硬顶与无感重连可以缓解但无法根除上游限流或协议变更。

**macOS 27.3+ 系统权限收紧。** 更严格的辅助功能、录屏与麦克风二次确认仍可能增加首次上手摩擦；保持单一签名 Helper 与统一权限引导可将重复授权降到最低。

**一级本地筛查的漏报风险。** 在缺少辅助功能标签的自绘 Canvas 界面中，本地规则与单点 AX 难以识别所有破坏性按钮；异步轨迹漂移监控与动鼠标即抢占构成纵深防线。

**原生 Helper 复杂度上升。** 在 `TOMATO Computer Use.app` 中引入 `SCStream`、`AVAudioEngine`、`NSWindow` 浮层与 `CGEventTap` 扩大了原生代码面；必须严格做模块隔离与会话结束后的资源彻底回收，确保 Live 异常不波及回合制 CUA 连接。
