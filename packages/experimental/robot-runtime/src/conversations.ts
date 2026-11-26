/**
 * Conversation seam provider: prepares a robot's composition and opens one
 * ordinary Session bound to the robot's hidden preset. The record written here
 * is an experimental plugin record, so a browser lists a robot's conversations
 * without replaying their logs; the permission preset is applied here because
 * the preset plugin must not touch subagent Sessions.
 * @module @tomato/experimental-robot-runtime/conversations
 */

import type { Context } from '@tomato/cordis'
import type {} from '@tomato/api-session-controller'
import { appendPluginRecord } from '@tomato/session'
import type { SessionId } from '@tomato/session'
import { RobotConversations } from '@tomato/experimental-robot'
import type { RobotId } from '@tomato/experimental-robot'
import type { PreparedRobot } from './composition.ts'
import { applyPermissionPreset } from './composition.ts'

/** Provider of the Host conversation seam. */
export class RobotConversationProvider extends RobotConversations {
  /**
   * @param ctx - Host context carrying the preset registry, Session controller, and Session store.
   * @param prepareRobot - resolves and registers the robot's preset.
   */
  constructor(
    ctx: Context,
    private readonly prepareRobot: (robot: RobotId) => Promise<PreparedRobot>,
  ) {
    super(ctx)
  }

  /**
   * Validate the composition a robot's conversations run.
   * @param robot - robot identity.
   * @returns the hidden preset id.
   */
  async prepare(robot: RobotId): Promise<{ presetId: string }> {
    const prepared = await this.prepareRobot(robot)
    return { presetId: prepared.presetId }
  }

  /**
   * Open one conversation Session and bind it to the robot.
   * @param robot - robot identity.
   * @returns the created Session.
   * @throws when the composition is invalid, the Session controller is absent,
   *   or the created Agent cannot be read back.
   */
  async open(robot: RobotId): Promise<{ sessionId: SessionId }> {
    const prepared = await this.prepareRobot(robot)
    const sessions = this.ctx.get('sessionController')
    if (sessions === undefined) {
      throw new Error('this deployment mounts no Session controller, so robot conversations cannot open a Session')
    }
    const created = await sessions.create({ cwd: prepared.cwd, agentPreset: prepared.presetId })
    const agent = this.ctx.get('agents')?.get(created.sessionId)
    if (agent === undefined) {
      throw new Error(`robot conversation Session "${created.sessionId}" was created without a live Agent`)
    }
    appendPluginRecord(agent.session, 'plugin:robot/conversation', { robotId: robot })
    await this.ctx.sessions.flush(agent.session)
    const model = prepared.spec.goal.model
    if (model !== undefined) {
      await sessions.selectModel({
        sessionId: created.sessionId,
        provider: model.provider,
        model: model.model,
      })
    }
    applyPermissionPreset(this.ctx, agent.session, prepared.spec)
    return { sessionId: created.sessionId }
  }
}
