# Work Autoswap (tomato-work-bridge)

[English](README.md) | 中文

把任务派给任意本地 work app（Claude Code / Codex / Qwen / Gemini / OpenAI 兼容 API / 豆包 / 通义），以**团队工单**形式呈现。一套通用引擎 + 声明式 descriptor，新增 work = 加一条数据。设置页另提供**微信 iLink** 快捷回复通道。

## 安装

```sh
tomato plugin --profile <name> add <tarball-path-or-npm-spec>
```

或手动：把包放入 profile `node_modules`，在 `cordis.patch.yml` 加 `- id: work-bridge / name: tomato-work-bridge`，并在 profile `package.json` 的 `tomato.profile.bundles` 追加 `tomato-work-bridge`。

启用后左侧导航出现「Work Autoswap」入口，点击进入工单台。

## 界面

两个独立表面，共用一个宿主插件：

- **主面板 · Work Autoswap**（侧栏入口，暖红渐变 + 白底）：
  - 工单工具栏合并工作区、会话标题、SSE 状态和关闭操作，不再使用独立 Hero 头。
  - 左 · Work 名册：扁平导航行显示本地品牌 SVG 图标、名称、transport 和状态；选中态使用各 work 的品牌色，支持收缩为纯图标栏。
  - 中 · 工单流：一张工单 = 一次派发。运行中展开看进度，结算自动折叠。底部 composer（附件拖拽 + 权限/模型 select + 渐变发送钮）。
  - 加载与空会话：切换 Work 时显示居中的白色卡片，包含当前品牌图标、名称和真实加载指示；失败状态保留在同一卡片中并支持重试。空会话及其 `.eg` 图形统一使用白色背景。
  - 未安装 CLI：进入独立安装视图，不显示对话和 composer。「让 Agent Work 安装」会选择一个已可用的 CLI Agent，以仅限本次任务的完全访问权限真实执行 descriptor 中的全局 npm 安装命令，通过 SSE 推送实际引擎活动，支持取消；随后重新检测目标二进制，检测通过才报告成功。页面刷新或 SSE 重连后可恢复当前任务，失败会显示真实错误并允许重试，同时保留手动命令复制和官方文档入口。
  - 未登录 CLI / HTTP Work：选中名册行后先进入账号连接视图，不再显示独立的名册登录按钮；窄窗口改用顶部 Work 选择器。CLI 可在系统终端中打开官方登录命令或填写 API Key；HTTP Bearer 先填写接口地址和凭据，再通过真实 models 接口检测。只有 `detectWork` 报告可用后才进入对话。OAuth 授权始终由用户和对应 CLI 完成，安装 Agent 不接触账号密码或 token。
  - 桌面 GUI：未安装或尚未确认登录时，使用独立连接视图替代任务输入区。页面支持重新检测、打开已检测到的官方应用，以及记录或撤销用户明确的登录确认。确认后进入工单台，能力栏提供「GUI 接入管理」重新打开连接视图。检测只证明应用可用，打开应用不会改变账号状态，`gui-confirmed` 不会提升为 `ready`。确认后派发会创建一个 harness Agent 会话，通过 computer-use（cua）驱动官方应用输入任务并提取回答；结果未验证，首次使用需 macOS 辅助功能/录屏授权。
  - 右 · 详情：能力 / 修改的文件（点击编辑）/ API 配置 / 模型同步 / 消耗，可折叠 sections；CLI 安装和账号连接视图暂时隐藏详情栏。
- **设置页 · WeChat iLink**（`settings.section`）：透明底 riding 设置面板填充色，全部颜色走 `--dsw-*` 语义 token（亮/暗主题都可读）。标题 + 描述头（与其他设置分区同款 15px 标题 / 13px 描述 / 20px 间距），下接：
  - **连接卡片**：状态点 + bot / 用户标识 + 已回答条数 + 解绑/扫码按钮同一行；扫码绑定二维码由宿主 `/api/workbridge/ilink/qr` 渲染，过期自动换新。
  - **对话详情**（已连接后显示）：可展开的问答记录卡片，每条含发送者、时间、结果标签（已回复/发送失败/未回复）、入站气泡与回复气泡；宿主保留最近 200 条于 `ilink/history.json`（0600），客户端每 8s 刷新。
  - **回答模型**：地址 / 模型 / API Key / 人设字段，label 在上、layer-1 输入框，与「模型」分区同款。人设文本域随内容增高；固定高度输入框规则声明在同优先级的文本域覆盖规则之前，靠源码顺序保住更高的容器。设置页内不渲染工单台。

## 通用引擎

- 8 个内置 descriptor，cli / http / gui 三种 transport。
- 协议事件归一：各 work 原始事件 → {init,delta,tool,usage,result,error}。
- 统一权限档 → 各 work 特定参数；capabilities 驱动控件显隐。
- 自动选路 + 一跳回退（auth/quota/credential 不回退）+ 首输出看门狗。
- 会话/任务持久化于 profile storages/work-bridge。安装和登录任务状态保存在 Host 进程内，安装 Agent 任务沿用普通派发的持久化任务和会话日志。work 凭据保存在私有 `config.json`，文件权限为 0600。
- 每次认证检测都会重新读取 descriptor 声明的 API Key 和 OAuth 凭据文件；HTTP Bearer 凭据必须成功通过 models 接口检测。CLI 子进程不会注入空的 API Key 占位变量，避免遮蔽 CLI 自己管理的 OAuth 凭据。
- 安装任务的进程超时为 10 分钟，不使用 `sudo`，不修改 npm 全局 prefix 或其他 work 配置，不会仅凭 Agent 文本判断成功；子进程会先移除变量名包含 `KEY`、`SECRET`、`TOKEN` 或 `PASSWORD` 的环境变量，再由 descriptor 注入所需凭据。Agent 完成后必须再经独立的 `detectWork` 版本检测。

## 技术

- Host：function plugin，`ctx.connection.fetch.register` 注册 `/api/workbridge/*` owner-only 路由 + SSE。`/icon` 仅提供 descriptor 指向的本地打包 SVG 资产。`/install` 启动或加入真实安装任务，`/installations` 恢复任务状态，现有 `/cancel` 路由终止底层 Agent 进程。`/auth/start` 打开官方登录终端并开始凭据轮询，`/auth` 恢复登录任务状态，`/auth/cancel` 停止等待但不关闭用户终端。同一 exact path 的 GET/POST 合并为一次注册（connection 注册表拒绝同路径二次注册）。`/work` 只检测当前选中的 Work，`/apps` 并行检测名册；每个 SSE 客户端及其保活计时器在请求中止或插件销毁时关闭。`/gui/open` 只打开已检测到的官方应用包，`/gui/confirm` 在持久化或撤销用户确认前重新验证应用是否可用。
- Client：`__ModuleLoader__` factory，`slots.inject('main')` 注册 keyed 工单面板 + `sidebar.panellist` 导航图标（工单盒图形）；`settings.section` 注册 iLink 通道分区 + 聊天气泡导航图标。
- 样式：Tomato light token（bg-base #fff、hero-gradient 135deg #FF0000→#FF9253、cta #FF2828→#FD795C、bubble #FFE9E9、名册使用 layer-2 中性底）。

## 设置页集成

插件装进某个 profile 并加入 `tomato.profile.bundles` 后，设置页出现一个 section（`settings.section` id=work-bridge, order=6，label「WeChat iLink」）和它自己的导航图标（`settings.section.icon`，仅注册 `work-bridge` 一个 id）。

- **设置图标**：聊天气泡 + 两条文本线，按 shell 自带图标的量规绘制（16 viewBox、1.3 描边），与「账户 / 权限 / 通用设置」同族；其他行保持 shell 各自的默认图标，插件不覆盖任何别的行。
- **内容区间距**：分区自带标题/描述头，卡片与头部之间 20px，与「开发者 / 手机」等原生分区一致；外层 options 列的 24px 边距由设置外壳提供。
- main keyed 面板 + 侧栏入口保留；面板右上角的「×」通过 `ctx.layout.selectPanel(null)` 回到对话。

### 微信 iLink 通道

绑定的是**你自己的微信个人号**（iLink bot，扫码确认）。网关是 send-last：bot 只能回复别人先发来的消息，因此微信侧收到的是「回答模型」的即时短回复，而不是工单派发。

- 绑定后的长轮询与回复由宿主进程持有（`ilink-channel.mjs`），凭据写在 profile storage 的 `ilink/state.json`（0600）。
- 每条入站文字（以及其他类型消息 → 回一条「目前只支持文字」）交给回答模型（OpenAI 兼容 `/chat/completions`，可用 profile 网关凭据或单独填 API Key），回复按 1500 字切分写回同一会话。
- 登录失效（`errcode -14`）时清空 token 并在卡片上提示重新扫码；连续 5 次轮询失败后消费循环停止，重启宿主后继续。
- 协议细节见 `ilink.mjs`（get_bot_qrcode / get_qrcode_status / getupdates / sendmessage），二维码编码器来自 MIT 许可的 `dsh-wx-msg-tool`（`LICENSE-qr.txt`）。
- 实时协议确认的事实：`getupdates` 将入站数组命名为 **`msgs`**（同时兼容旧的 `msg_list`），绑定用户自己发送的消息也会带有存储的 `userId` 作为 `from_user_id`；这些消息需要正常处理而非作为回声过滤，只有 bot 自己的 id 会被过滤。
- 回答模型端点必须包含版本路径（例如 `https://host/v1`）；裸 relay 源站可能返回 HTTP 200 的 SPA HTML，`chatReply` 会将其报告为配置错误，而不是抛出 JSON 解析崩溃。

### 微信命令与 Tomato AI 任务桥

绑定用户可以直接在微信里配置通道和派发 work（`ilink-commands.mjs`）：`/帮助`、`/人设`、`/模型`、`/地址`、`/密钥`、`/配置`、`/历史`、`/task`、`/任务`。命令仅对所有者生效，其他发送者的文本始终交给回答模型。

`/task <prompt>` 通过 `ctx.agents.create` 创建普通 harness Session，使用部署默认模型和完整工具/Skill 集合（`ilink-tomato.mjs`），通过 `session/event` 捕获最终助手回答并发回微信。每个任务在 `storages/work-bridge/workspaces/wechat/` 下使用独立工作区，以 `workspace-write` 权限档运行；任务记录写入 `ilink/jobs.json`，Session 会持久化供桌面端查看。

**多轮上下文（阶段 B）：**`ilink-answer.mjs` 从持久化历史中为每位发送者构建最多 6 个此前已回答的文本轮次，并以 OpenAI 风格的历史消息传给模型，使后续追问能记住前文。失败记录、非文本通知和其他发送者的交流不会进入该发送者的上下文。每条历史消息最多保留 600 个字符，以限制 token 数量。

**重载限制：**任务桥要求插件入口注入 `agents`、`agentDefaultModel`、`workspaceRegistry`、`permissionPresets` 和 `sessionTitle`。修改 `inject` 后必须重启应用；HMR 只替换依赖模块，不会重新执行入口的服务声明。命令、配置和人设修改支持热重载，任务桥激活和发送者感知的回答接线不支持。

## 验证

- `node --test tests/*.test.mjs`：验证 iLink 成功/失败问答记录、客户端文案只存在于 zh/en 词典、两词典键一致、每个 `t()` 键都有定义、每个 CLI descriptor 都声明安装、版本验证和官方登录命令，并使用隔离任务替身验证安装编排：成功必须通过目标检测、并发启动共享任务、Agent 原始错误和取消如实呈现、支持重试，且 Agent 的成功文本不能绕过版本复核，安装子进程不会继承无关环境凭据或空 API Key 占位变量。认证测试覆盖终端启动、重复启动、取消、超时、重试，以及重新发现 API Key/OAuth 凭据。GUI 测试覆盖无 shell 启动请求、应用不可用、打开应用不改变账号状态、明确确认、持久化和撤销。
