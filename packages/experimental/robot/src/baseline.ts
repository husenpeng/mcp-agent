/**
 * The capability baseline every robot composes.
 *
 * A robot reads and writes files, runs shell commands, searches and fetches the
 * web, loads skills, and asks the user a question regardless of how the
 * deployment arranges its agent plane: the robot preset mounts those tools
 * itself, so a specification cannot filter them out. `capability.tools`
 * therefore filters everything else, and the baseline names are dropped from
 * both lists.
 * @module @tomato/experimental-robot/baseline
 */

/**
 * Memory tools the preset inherits from the deployment's memory service. They
 * are named here because `capability.tools` filters everything the preset does
 * not own, and a specification must not be able to switch memory off by naming
 * one of these: `memory.enabled` is the only switch.
 */
export const MEMORY_READ_TOOLS = ['memory_search', 'memory_get', 'memory_related'] as const

/** Memory tools that write stored memory; see {@link MEMORY_READ_TOOLS}. */
export const MEMORY_WRITE_TOOLS = ['memory_write', 'memory_forget'] as const

/**
 * Prior-session history tools the preset inherits from the deployment's session
 * index. They are named here for the same reason as the memory tools: a
 * specification filter must not be able to blind a robot to its own past.
 */
const SESSION_TOOLS = [
  'session_search',
  'session_event_search',
  'session_trace',
  'session_event_trace',
  'session_event_read',
] as const

/**
 * Capabilities the robot preset supplies or inherits: the file tools and their
 * conditional companions, one shell name per platform (`bash` on POSIX, `pwsh`
 * on Windows), the web tools, the skill loader, the question tool, the
 * deployment's memory tools, and its session history tools. The list is a
 * superset of what the mounted rows register, so a filter can never name a tool
 * the preset scope owns.
 */
/** Goal-loop tools the robot preset mounts when the host goal service exists. */
const GOAL_TOOLS = ['get_goal', 'create_goal', 'update_goal'] as const

/** Subagent delegation and control tools the robot preset mounts when the host subagent registry exists. */
const SUBAGENT_TOOLS = [
  'subagent',
  'subagent_fork',
  'send_message',
  'list_agents',
  'wait_agent',
  'list_subagent_models',
] as const

const BASELINE_TOOLS = new Set([
  'read', 'read_image', 'write', 'edit', 'apply_patch',
  'bash', 'pwsh',
  'web_search', 'web_fetch',
  'skill',
  'ask_user_question',
  'todo_write',
  ...GOAL_TOOLS,
  ...SUBAGENT_TOOLS,
  ...SESSION_TOOLS,
  ...MEMORY_READ_TOOLS,
  ...MEMORY_WRITE_TOOLS,
])

/**
 * Drop the baseline capabilities from a specification's tool filter.
 * @param names - tool names from an allow or deny list.
 * @returns the names that remain filterable, in order.
 */
export function withoutBaselineTools(names: readonly string[]): string[] {
  return names.filter(name => !BASELINE_TOOLS.has(name))
}
