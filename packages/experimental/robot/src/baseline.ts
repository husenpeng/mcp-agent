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
 * Capabilities the robot preset mounts itself: the file tools and their
 * conditional companions, one shell name per platform (`bash` on POSIX, `pwsh`
 * on Windows), the web tools, the skill loader, and the question tool. The list
 * is a superset of what the mounted rows register, so a filter can never name a
 * tool the preset scope owns.
 */
const BASELINE_TOOLS = new Set([
  'read', 'read_image', 'write', 'edit', 'apply_patch',
  'bash', 'pwsh',
  'web_search', 'web_fetch',
  'skill',
  'ask_user_question',
])

/**
 * Drop the baseline capabilities from a specification's tool filter.
 * @param names - tool names from an allow or deny list.
 * @returns the names that remain filterable, in order.
 */
export function withoutBaselineTools(names: readonly string[]): string[] {
  return names.filter(name => !BASELINE_TOOLS.has(name))
}
