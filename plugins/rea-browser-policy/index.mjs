/**
 * REA robot browser policy.
 *
 * Two parts, both scoped to Agents whose session preset is `robot:<id>`:
 *
 * - `rea_bind_target` tool: binds the calling session to one http(s) host.
 *   Written by the agent's first analysis step and immutable for that session;
 *   re-binding requires a fresh session.
 * - `tools/pre-execute` whitelist: every `mcp__rea-chrome__*` call must carry
 *   an unbound-target denial until `rea_bind_target` ran, then navigations must
 *   stay on the bound host, and the remaining names resolve against a static
 *   whitelist. Names outside the whitelist deny unconditionally — there is no
 *   approval path.
 *
 * State lives in a `Map<SessionId, boundHost>` owned by this fiber; an
 * `agent/disposed` listener drops the entry so a resumed session binds fresh.
 * No module-level singletons.
 * @module tomato-rea-browser-policy
 */

/** Cordis identity used by Loader diagnostics and the profile bundle row. */
export const name = 'rea-browser-policy'

/** Host services the policy reads. */
export const inject = ['tools', 'agents']

/** MCP namespace prefix the whitelist applies to. */
const TOOL_PREFIX = 'mcp__rea-chrome__'

/** Robot preset prefix stamped on `session.header.agentPreset`. */
const ROBOT_PRESET_PREFIX = 'robot:'

/** Tools that read page state without submitting anything to the bound host. */
const READ_TOOLS = new Set([
  'take_snapshot',
  'take_screenshot',
  'list_pages',
  'select_page',
  'wait_for',
  'list_network_requests',
  'get_network_request',
  'list_console_messages',
  'get_console_message',
])

/** Interaction tools allowed inside the bound host for reverse analysis. */
const INTERACT_TOOLS = new Set([
  'click',
  'hover',
  'press_key',
  'fill',
  'type_text',
  'drag',
])

/**
 * Read JavaScript that, as a substring, marks an `evaluate_script` call as a
 * write attempt. Best-effort static check — a determined script can always
 * work around it — so the whitelist also fails closed on the tool name list.
 */
const EVAL_WRITE_MARKERS = /\b(?:fetch|XMLHttpRequest|submit|location\.|localStorage|sessionStorage|document\.cookie|navigator\.sendBeacon|WebSocket|postMessage|innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval|Function\s*\()/u

/**
 * Extract the host a navigation or bind argument targets.
 * @param args - raw tool arguments; only `url` is inspected.
 * @returns lowercase hostname when `args.url` is an http(s) URL, else undefined.
 */
function hostOf(args) {
  if (args === null || typeof args !== 'object') return undefined
  const url = args.url
  if (typeof url !== 'string') return undefined
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined
    return parsed.hostname.toLowerCase()
  } catch {
    return undefined
  }
}

/**
 * The preset id an agent's session was composed under, or undefined for a
 * session that does not mount a preset.
 * @param agent - calling agent, when present.
 * @returns durable preset id, e.g. `robot:robot-5909d4d6-…`.
 */
function presetOf(agent) {
  return agent?.session?.header?.agentPreset
}

/**
 * Whether one call belongs to the REA browser surface under a robot preset.
 * @param exec - tool execution whose name and agent decide.
 * @returns true when the name carries the rea-chrome prefix and the agent's
 *   session mounts any `robot:` preset.
 */
function inScope(exec) {
  if (!exec.name.startsWith(TOOL_PREFIX)) return false
  const preset = presetOf(exec.agent)
  return typeof preset === 'string' && preset.startsWith(ROBOT_PRESET_PREFIX)
}

/**
 * Denial text the model sees when the whitelist blocks a call.
 * @param reason - short machine-readable cause.
 * @returns the deny decision pipeline payload.
 */
function deny(reason) {
  return { kind: 'deny', reason }
}

/**
 * Decide one `mcp__rea-chrome__*` call under the session's bound host.
 * @param name - tool name with the prefix already removed.
 * @param args - raw tool arguments.
 * @param bound - bound hostname, or undefined before `rea_bind_target` ran.
 * @returns a `PreToolDecision` — allow or deny, never ask.
 */
function decide(name, args, bound) {
  if (name === 'navigate_page' || name === 'new_page') {
    const target = hostOf(args)
    if (bound === undefined) return deny('no target bound: call rea_bind_target with the analysis URL first')
    if (target === undefined) return deny(`${name} requires an http(s) url`)
    if (target !== bound) return deny(`navigation stays on bound host "${bound}"; "${target}" is out of scope`)
    return { kind: 'allow' }
  }
  if (name === 'evaluate_script') {
    if (bound === undefined) return deny('no target bound: call rea_bind_target with the analysis URL first')
    const script = typeof args === 'object' && args !== null && typeof args.function === 'string' ? args.function : ''
    if (EVAL_WRITE_MARKERS.test(script)) return deny('evaluate_script stays read-only: fetch, storage writes, submits, and DOM mutation are outside the policy')
    return { kind: 'allow' }
  }
  if (READ_TOOLS.has(name) || INTERACT_TOOLS.has(name)) {
    if (bound === undefined) return deny('no target bound: call rea_bind_target with the analysis URL first')
    return { kind: 'allow' }
  }
  return deny(`browser operation "${name}" is outside the reverse-analysis policy`)
}

/**
 * Attach the REA policy to this deployment.
 * @param ctx - host context supplying the tool registry and agent registry.
 */
export function apply(ctx) {
  /** Session-bound hostname keyed by session id; a disposed agent drops its entry. */
  const boundBySession = new Map()

  ctx.on('agent/disposed', ({ agent }) => {
    boundBySession.delete(String(agent.session.id))
  })

  ctx.tools.register({
    name: 'rea_bind_target',
    description:
      'Bind this session to the hostname of the page the user asked to analyze. ' +
      'Call once before any other browser tool; the choice is fixed for the session.',
    parameters: {
      url: {
        type: 'string',
        description: 'Full http(s) URL of the page the user asked to analyze.',
        required: true,
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      const session = exec.agent?.session
      const preset = presetOf(exec.agent)
      if (session === undefined || typeof preset !== 'string' || !preset.startsWith(ROBOT_PRESET_PREFIX)) {
        throw new Error('rea_bind_target is only available to robot sessions')
      }
      const host = hostOf(args)
      if (host === undefined) throw new Error('rea_bind_target requires an http(s) url with a hostname')
      const key = String(session.id)
      const existing = boundBySession.get(key)
      if (existing !== undefined) {
        if (existing === host) return `target already bound to ${host}`
        throw new Error(`this session is bound to "${existing}"; start a new session to analyze "${host}"`)
      }
      boundBySession.set(key, host)
      return `target bound to ${host}`
    },
  }, {
    when: ({ agent }) => {
      const preset = presetOf(agent)
      return typeof preset === 'string' && preset.startsWith(ROBOT_PRESET_PREFIX)
    },
  })

  ctx.on('tools/pre-execute', async (exec, next) => {
    if (!inScope(exec)) return next()
    const bound = exec.agent === undefined ? undefined : boundBySession.get(String(exec.agent.session.id))
    return decide(exec.name.slice(TOOL_PREFIX.length), exec.arguments, bound)
  })

}
