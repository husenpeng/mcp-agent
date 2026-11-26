/**
 * Work Descriptor — 声明式 work 描述（数据，非代码分支）。
 * 新增一个 work = 加一条 descriptor；引擎读 descriptor 通用执行。
 *
 * 字段：
 *   id/name/icon/color/kind(desktop|web|cli)
 *   transport: 'cli' | 'http' | 'gui'
 *   detect: { bin?, bundle?, url?, probe? }  — mac 识别入口
 *   install: { command, verify, docs } — CLI 安装指南与版本验证
 *   login: { command?, args?, field?, env?, docs?, keyUrl?, followUp? } — CLI 官方登录终端或 HTTP 凭据连接
 *   auth: { type:'env'|'bearer'|'none', envKey?, discover:[{file,jsonPath|regex}] }
 *   protocol: { format, events:{init,delta,tool,usage,result,error} }  — 事件归一映射
 *   models: { source:'relay'|'static'|'alias'|'none', endpoint?, list?, aliases? }
 *   permissions: [{ id, label, map }]  — 统一权限档 → transport 特定参数
 *   invoke: cli{cmd,args,env} | http{method,url,headers,body} | gui{steps}
 *   fallback: descriptor 引用 | null
 *   capabilities: { streaming, attachments, fileWrite, modelSelect, usage }
 */

/* ─── 协议事件映射：把各 work 原始事件归一到 {init,delta,tool,usage,result,error} ─── */
// 映射用「匹配条件 + 取值路径」表达，引擎通用解释，无 per-work 代码。
const PROTOCOLS = {
  // Claude Code: --output-format stream-json
  'claude-stream': {
    format: 'stream-json',
    events: {
      init: { match: { type: 'system', subtype: 'init' }, model: 'model' },
      delta: { match: { type: 'assistant' }, each: 'message.content[]', filter: { type: 'text' }, text: 'text' },
      tool: { match: { type: 'assistant' }, each: 'message.content[]', filter: { type: 'tool_use' }, name: 'name' },
      usage: { match: { type: 'result' }, input: 'usage.input_tokens', output: 'usage.output_tokens', cached: 'usage.cache_read_input_tokens', thinking: 'usage.output_tokens_details.thinking_tokens', cost: 'total_cost_usd', modelUsage: 'modelUsage' },
      result: { match: { type: 'result', subtype: 'success', is_error: false }, text: 'result' },
      error: { match: { type: 'result' }, when: 'is_error||subtype!="success"', text: 'result' },
    },
  },
  // Codex: exec --json (JSONL)
  'codex-jsonl': {
    format: 'jsonl',
    events: {
      init: { match: { type: 'thread.started' }, id: 'thread_id' },
      delta: { match: { type: 'item.completed', 'item.type': 'agent_message' }, text: 'item.text' },
      tool: { match: { type: 'item.completed', 'item.type': 'command_execution' }, name: 'item.command' },
      usage: { match: { type: 'turn.completed' }, input: 'usage.input_tokens', output: 'usage.output_tokens', cached: 'usage.cached_input_tokens', thinking: 'usage.reasoning_output_tokens' },
      result: { match: { type: 'item.completed', 'item.type': 'agent_message' }, text: 'item.text' },
      error: { match: { type: 'error' }, text: 'message', alt: { match: { type: 'turn.failed' }, text: 'error.message' } },
    },
  },
  // ACP (qwen/gemini 等 Agent Client Protocol)
  'acp': {
    format: 'jsonl',
    events: {
      init: { match: { type: 'session.started' }, id: 'session_id' },
      delta: { match: { type: 'session.update', 'update.type': 'agent_message_chunk' }, text: 'update.content.text' },
      tool: { match: { type: 'session.update', 'update.type': 'tool_call' }, name: 'update.title' },
      usage: { match: { type: 'session.update', 'update.type': 'usage' }, input: 'update.input_tokens', output: 'update.output_tokens' },
      result: { match: { type: 'session.completed' }, text: 'result' },
      error: { match: { type: 'session.error' }, text: 'message' },
    },
  },
  // OpenAI 兼容 HTTP（relay /chat/completions）
  'openai-http': {
    format: 'http-json',
    events: {
      result: { path: 'choices[0].message.content' },
      usage: { input: 'usage.prompt_tokens', output: 'usage.completion_tokens', model: 'model' },
      error: { path: 'error.message' },
    },
  },
  // Anthropic HTTP /v1/messages
  'anthropic-http': {
    format: 'http-json',
    events: {
      result: { path: 'content[0].text' },
      usage: { input: 'usage.input_tokens', output: 'usage.output_tokens', model: 'model' },
      error: { path: 'error.message' },
    },
  },
  // GUI（豆包/通义/web work）：无结构化协议，CUA 观察
  'gui-observe': {
    format: 'gui',
    events: {
      delta: { source: 'screen-text' },
      result: { source: 'final-screen-text', unverified: true },
      error: { source: 'dialog-detect' },
    },
  },
}

/* ─── 统一权限档 ─── */
const PERM_LEVELS = [
  { id: 'read-only', label: '只读' },
  { id: 'workspace-write', label: '工作区可写' },
  { id: 'auto', label: '自动' },
  { id: 'full-access', label: '完全访问' },
]

/* ─── Work Descriptors ─── */
export const DESCRIPTORS = [
  {
    id: 'claude-code', name: 'Claude Code', icon: 'claude-code', color: '#D97757', kind: 'cli',
    transport: 'cli',
    install: { command: 'npm install -g @anthropic-ai/claude-code', verify: 'claude --version', docs: 'https://docs.anthropic.com/en/docs/claude-code/setup' },
    login: { command: 'claude auth login', args: ['auth', 'login'], docs: 'https://code.claude.com/docs/en/authentication', keyUrl: 'https://console.anthropic.com/settings/keys' },
    detect: { bin: 'claude', probe: ['--version'] },
    auth: { type: 'env', envKey: 'ANTHROPIC_AUTH_TOKEN', altKey: 'ANTHROPIC_API_KEY', baseKey: 'ANTHROPIC_BASE_URL',
      discover: [{ file: '~/.claude/settings.json', jsonPath: 'env' }, { file: '~/.claude/.credentials.json', jsonPath: 'claudeAiOauth', as: 'oauth' }] },
    protocol: PROTOCOLS['claude-stream'],
    models: { source: 'alias', aliases: { sonnet: 'ANTHROPIC_DEFAULT_SONNET_MODEL', opus: 'ANTHROPIC_DEFAULT_OPUS_MODEL', haiku: 'ANTHROPIC_DEFAULT_HAIKU_MODEL' }, relay: true },
    permissions: [
      { id: 'read-only', label: '只读 plan', map: { flag: '--permission-mode', value: 'plan' } },
      { id: 'workspace-write', label: '接受编辑', map: { flag: '--permission-mode', value: 'acceptEdits' } },
      { id: 'auto', label: '自动分类', map: { flag: '--permission-mode', value: 'auto' } },
      { id: 'full-access', label: '绕过 危险', map: { flag: '--permission-mode', value: 'bypassPermissions' } },
    ],
    invoke: { cmd: '{bin}', args: ['-p', '{prompt}', '--output-format', 'stream-json', '--verbose', '--model', '{model}', '{permFlag}', '{permValue}'], env: { ANTHROPIC_BASE_URL: '{baseUrl}', ANTHROPIC_AUTH_TOKEN: '{apiKey}', ANTHROPIC_API_KEY: '{apiKey}' } },
    fallback: null,
    capabilities: { streaming: true, attachments: true, fileWrite: true, modelSelect: true, usage: true },
    defaults: { model: 'sonnet' },
  },
  {
    id: 'codex', name: 'Codex', icon: 'codex', color: '#6E7681', kind: 'cli',
    transport: 'cli',
    install: { command: 'npm install -g @openai/codex', verify: 'codex --version', docs: 'https://developers.openai.com/codex/cli' },
    login: { command: 'codex login', args: ['login'], docs: 'https://developers.openai.com/codex/auth', keyUrl: 'https://platform.openai.com/api-keys' },
    detect: { bin: 'codex', probe: ['--version'] },
    auth: { type: 'env', envKey: 'OPENAI_API_KEY',
      discover: [{ file: '~/.codex/auth.json', jsonPath: 'OPENAI_API_KEY' }, { file: '~/.codex/auth.json', jsonPath: 'tokens', as: 'oauth' }, { file: '~/.codex/config.toml', regex: 'env_key\\s*=\\s*"([^"]+)"', as: 'envKey' }, { file: '~/.codex/config.toml', regex: 'base_url\\s*=\\s*"([^"]+)"', as: 'baseUrl' }, { file: '~/.codex/config.toml', regex: '^model\\s*=\\s*"([^"]+)"', as: 'defaultModel' }] },
    protocol: PROTOCOLS['codex-jsonl'],
    models: { source: 'relay', relay: true },
    permissions: [
      { id: 'read-only', label: '只读沙箱', map: { flag: '-s', value: 'read-only' } },
      { id: 'workspace-write', label: '工作区可写', map: { flag: '-s', value: 'workspace-write' } },
      { id: 'full-access', label: '完全访问 危险', map: { flag: '-s', value: 'danger-full-access' } },
    ],
    invoke: { cmd: '{bin}', args: ['exec', '--json', '--skip-git-repo-check', '{permFlag}', '{permValue}', '-m', '{model}', '{prompt}'], env: { '{envKey}': '{apiKey}' }, stdin: 'ignore' },
    fallback: 'openai-relay',
    capabilities: { streaming: true, attachments: true, fileWrite: true, modelSelect: true, usage: true },
  },
  {
    id: 'qwen-code', name: 'Qwen Code', icon: 'qwen-code', color: '#615CED', kind: 'cli',
    transport: 'cli',
    install: { command: 'npm install -g @qwen-code/qwen-code', verify: 'qwen --version', docs: 'https://github.com/QwenLM/qwen-code' },
    login: { command: 'qwen --auth-type qwen-oauth', args: ['--auth-type', 'qwen-oauth'], docs: 'https://qwenlm.github.io/qwen-code-docs/en/users/configuration/auth/', keyUrl: 'https://bailian.console.aliyun.com/#/api-key' },
    detect: { bin: 'qwen', probe: ['--version'] },
    auth: { type: 'env', envKey: 'DASHSCOPE_API_KEY', discover: [{ file: '~/.qwen/settings.json', jsonPath: 'env.DASHSCOPE_API_KEY' }, { file: '~/.qwen/oauth_creds.json', jsonPath: 'access_token', as: 'oauth' }] },
    protocol: PROTOCOLS['acp'],
    models: { source: 'relay', relay: true },
    permissions: [
      { id: 'read-only', label: '只读', map: { flag: '--approval-mode', value: 'plan' } },
      { id: 'workspace-write', label: '工作区可写', map: { flag: '--approval-mode', value: 'auto-edit' } },
      { id: 'full-access', label: '完全访问', map: { flag: '--approval-mode', value: 'yolo' } },
    ],
    invoke: { cmd: '{bin}', args: ['--experimental-acp', '{permFlag}', '{permValue}', '-m', '{model}'], env: { DASHSCOPE_API_KEY: '{apiKey}' }, acpPrompt: true },
    fallback: 'openai-relay',
    capabilities: { streaming: true, attachments: true, fileWrite: true, modelSelect: true, usage: true },
  },
  {
    id: 'gemini-cli', name: 'Gemini CLI', icon: 'gemini-cli', color: '#4285F4', kind: 'cli',
    transport: 'cli',
    install: { command: 'npm install -g @google/gemini-cli', verify: 'gemini --version', docs: 'https://github.com/google-gemini/gemini-cli' },
    login: { command: 'gemini', args: [], followUp: '/auth', docs: 'https://geminicli.com/docs/get-started/authentication/', keyUrl: 'https://aistudio.google.com/apikey' },
    detect: { bin: 'gemini', probe: ['--version'] },
    auth: { type: 'env', envKey: 'GEMINI_API_KEY', discover: [{ file: '~/.gemini/settings.json', jsonPath: 'env.GEMINI_API_KEY' }, { file: '~/.gemini/oauth_creds.json', jsonPath: 'access_token', as: 'oauth' }] },
    protocol: PROTOCOLS['acp'],
    models: { source: 'static', list: ['gemini-2.5-pro', 'gemini-2.5-flash'] },
    permissions: [
      { id: 'read-only', label: '只读', map: { flag: '--approval-mode', value: 'plan' } },
      { id: 'workspace-write', label: '工作区可写', map: { flag: '--approval-mode', value: 'auto-edit' } },
      { id: 'full-access', label: '完全访问', map: { flag: '--approval-mode', value: 'yolo' } },
    ],
    invoke: { cmd: '{bin}', args: ['--experimental-acp', '{permFlag}', '{permValue}', '-m', '{model}'], env: { GEMINI_API_KEY: '{apiKey}' }, acpPrompt: true },
    fallback: null,
    capabilities: { streaming: true, attachments: true, fileWrite: true, modelSelect: true, usage: true },
  },
  {
    id: 'openai-relay', name: 'OpenAI 兼容 API', icon: 'openai-relay', color: '#10A37F', kind: 'web',
    transport: 'http',
    login: { field: 'apiKey', env: 'OPENAI_API_KEY', docs: 'https://platform.openai.com/docs/api-reference/authentication', keyUrl: 'https://platform.openai.com/api-keys' },
    detect: { url: '{baseUrl}/models' },
    auth: { type: 'bearer' },
    protocol: PROTOCOLS['openai-http'],
    models: { source: 'relay', relay: true },
    permissions: [{ id: 'read-only', label: 'API 调用', map: {} }],
    invoke: { method: 'POST', url: '{baseUrl}/chat/completions', headers: { authorization: 'Bearer {apiKey}', 'content-type': 'application/json' }, body: { model: '{model}', messages: [{ role: 'user', content: '{prompt}' }], max_tokens: 1024 } },
    fallback: null,
    capabilities: { streaming: false, attachments: false, fileWrite: false, modelSelect: true, usage: true },
  },
  {
    id: 'doubao-work', name: '豆包工作台', icon: 'doubao-work', color: '#2B6DE8', kind: 'desktop',
    transport: 'gui',
    detect: { bundle: 'com.work.pc.doubao' },
    auth: { type: 'none' },
    protocol: PROTOCOLS['gui-observe'],
    models: { source: 'none' },
    permissions: [{ id: 'full-access', label: 'GUI 控制', map: {} }],
    invoke: { steps: ['locate-window', 'input-prompt', 'wait-complete', 'extract-text'] },
    fallback: null,
    capabilities: { streaming: false, attachments: false, fileWrite: false, modelSelect: false, usage: false, unverified: true },
  },
  {
    id: 'tongyi', name: '通义', icon: 'tongyi', color: '#7C3AED', kind: 'desktop',
    transport: 'gui',
    detect: { bundle: 'com.alibaba.tongyi' },
    auth: { type: 'none' },
    protocol: PROTOCOLS['gui-observe'],
    models: { source: 'none' },
    permissions: [{ id: 'full-access', label: 'GUI 控制', map: {} }],
    invoke: { steps: ['locate-window', 'input-prompt', 'wait-complete', 'extract-text'] },
    fallback: null,
    capabilities: { streaming: false, attachments: false, fileWrite: false, modelSelect: false, usage: false, unverified: true },
  },
  {
    id: 'custom-web', name: '自定义 Web Work', icon: 'custom-web', color: '#8B949E', kind: 'web',
    transport: 'http',
    login: { field: 'apiKey', env: 'API_KEY' },
    detect: { url: '{baseUrl}' },
    auth: { type: 'bearer' },
    protocol: PROTOCOLS['openai-http'],
    models: { source: 'relay', relay: true },
    permissions: [{ id: 'read-only', label: 'API 调用', map: {} }],
    invoke: { method: 'POST', url: '{baseUrl}/chat/completions', headers: { authorization: 'Bearer {apiKey}', 'content-type': 'application/json' }, body: { model: '{model}', messages: [{ role: 'user', content: '{prompt}' }], max_tokens: 1024 } },
    fallback: null,
    capabilities: { streaming: false, attachments: false, fileWrite: false, modelSelect: true, usage: true },
  },
]

/**
 * Return the public metadata needed by the roster before a work is selected.
 * Detection, invocation, and authentication settings stay on the Host.
 * @param {object} descriptor - Complete Host descriptor.
 * @returns {object} Client-safe roster metadata, including official login actions.
 */
export function descriptorSummary(descriptor) {
  const { id, name, icon, color, transport, kind, permissions, models, capabilities, login } = descriptor
  return { id, name, icon, color, transport, kind, permissions, models, capabilities, login }
}

export function getDescriptor(id) { return DESCRIPTORS.find(d => d.id === id) || null }
export { PROTOCOLS, PERM_LEVELS }