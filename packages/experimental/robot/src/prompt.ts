/**
 * Model-facing prompt text one robot specification contributes to every Agent
 * that runs it. The section is stable for one specification revision, so callers
 * use it both for run Agents and for the preset every robot conversation mounts.
 * @module @tomato/experimental-robot/prompt
 */

import type { RobotSpec } from './types.ts'

/**
 * Render the mission, configured skills, success criteria, stop conditions, and
 * output acceptance of one specification as the `robot:mission` prompt section
 * text.
 * @param spec - specification the Agent executes.
 * @returns the prompt section text.
 */
export function robotMissionText(spec: RobotSpec): string {
  const lines = ['## Robot mission', spec.goal.mission]
  if (spec.capability.skills.length > 0) {
    lines.push(
      '',
      '## Configured skills',
      'Load these first with the `skill` tool; the capability ladder covers anything they do not handle.',
      ...spec.capability.skills.map(name => `- ${name}`),
    )
  }
  if (spec.goal.successCriteria.length > 0) {
    lines.push('', '## Success criteria', ...spec.goal.successCriteria.map(item => `- ${item}`))
  }
  if (spec.goal.stopConditions.length > 0) {
    lines.push('', '## Stop conditions', ...spec.goal.stopConditions.map(item => `- ${item}`))
  }
  if (spec.io.acceptance.length > 0) {
    lines.push('', '## Output acceptance', ...spec.io.acceptance.map(item => `- ${item}`))
  }
  return lines.join('\n')
}
