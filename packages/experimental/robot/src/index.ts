/**
 * Service Definition for the `ctx.robots` capability seam: specification publication,
 * robot instantiation, and run control. Execution, persistence, and transport belong
 * to the installed provider.
 * @module @tomato/experimental-robot
 */

import { Context, Service } from '@tomato/cordis'
import type { SessionId } from '@tomato/session/types'
import type {
  ActiveRunState, Robot, RobotId, RobotSpec, RobotSpecRef, RobotSpecRevision, Run, RunId, RunInput, RunOutcome,
} from './types.ts'

export type * from './types.ts'
export { RobotSpecValidationError } from './types.ts'
export { emptyRobotSpec } from './spec.ts'
export { MEMORY_READ_TOOLS, MEMORY_WRITE_TOOLS, withoutBaselineTools } from './baseline.ts'
export type { RobotRunRecord, RobotConversationRecord } from './session.ts'
export { isTerminalRunState } from './state.ts'
export { templateSpec, templateText } from './template-spec.ts'
export { robotMissionText } from './prompt.ts'

declare module '@tomato/cordis' {
  interface Context {
    robots: Robots
    robotConversations: RobotConversations
  }

  interface Events {
    /**
     * A robot registry mutation observers re-read.
     * @param kind - record family that changed: specifications, robots, runs, or registered templates.
     * @mode emit
     */
    'robot/changed'(kind: 'specs' | 'robots' | 'runs' | 'templates'): void
  }
}

/**
 * Abstract robot domain service. Subclass it, implement every operation, and load the
 * subclass as the provider; it registers as `ctx.robots`.
 *
 * Implementations must honor these semantics:
 * - {@link publish} validates the specification and returns an immutable revision;
 *   a failed validation rejects without allocating an identity.
 * - Revisions are append-only: revision `n + 1` supersedes `n`, and a published
 *   revision never changes.
 * - {@link instantiate} binds one robot to one exact revision; later revisions do not
 *   move an existing robot unless {@link rebind} names the new revision explicitly.
 * - {@link rebind} changes the revision later runs use; a run keeps the revision
 *   it was accepted with.
 * - {@link install} records that the bound revision's declared dependencies were
 *   verified; {@link rebind} clears an installation that named another revision.
 * - {@link remove} deletes the robot instance only; published revisions and runs
 *   stay readable, and a robot with a non-terminal run refuses removal.
 * - {@link attachSession} records the Session an executor drives for one run;
 *   the link is write-once and a later different Session is refused.
 * - {@link start} accepts a run only from `idle` and rejects while the robot is
 *   `provisioning`, `paused`, `failed`, or `stopped`.
 * - {@link cancel} is cooperative and settles the run as `cancelled` unless it already
 *   reached a terminal state.
 * - {@link advance} records executor progress in non-terminal states; a terminal run
 *   keeps its existing state.
 * - {@link finish} records the executor's terminal state; a terminal run keeps its
 *   existing state.
 */
export abstract class Robots extends Service {
  constructor(ctx: Context) {
    super(ctx, 'robots')
  }

  /**
   * Validate and publish one specification revision.
   * @param spec - complete specification to publish.
   * @param previous - revision this publication supersedes; omitted for a new specification.
   * @returns the immutable published revision.
   * @throws when validation fails or `previous` does not exist.
   */
  abstract publish(spec: RobotSpec, previous?: RobotSpecRef): Promise<RobotSpecRevision>

  /**
   * Read one published revision.
   * @param ref - exact specification revision.
   * @returns the revision, or `undefined` when it was never published.
   */
  abstract revision(ref: RobotSpecRef): Promise<RobotSpecRevision | undefined>

  /**
   * List the latest published revision of every specification.
   * @returns latest revisions in publication order.
   */
  abstract specs(): Promise<readonly RobotSpecRevision[]>

  /**
   * Instantiate a robot bound to one published revision.
   * @param ref - exact specification revision.
   * @returns the new provisioned robot in `idle` state.
   * @throws when the revision does not exist or a dependency is unavailable.
   */
  abstract instantiate(ref: RobotSpecRef): Promise<Robot>

  /**
   * Bind one robot to a newer published revision. Runs already accepted keep
   * the revision they started with; later runs use `ref`.
   * @param robot - robot identity.
   * @param ref - revision to bind.
   * @returns the rebound robot.
   * @throws when the robot or the revision does not exist.
   */
  abstract rebind(robot: RobotId, ref: RobotSpecRef): Promise<Robot>

  /**
   * Record that the robot's bound revision was verified in this deployment.
   * The caller resolves the revision's declared skills, plugins, MCP servers,
   * and permission preset and calls this only after every one is available;
   * the provider owns the durable installation record, not the verification.
   * Installing twice keeps the latest successful time.
   * @param robot - robot identity.
   * @returns the robot with an installation naming its bound revision.
   * @throws when the robot does not exist.
   */
  abstract install(robot: RobotId): Promise<Robot>

  /**
   * Delete one robot instance. Published revisions and recorded runs stay, so
   * run history remains readable after the robot leaves the roster.
   * @param robot - robot identity.
   * @returns nothing after the robot is deleted.
   * @throws when the robot does not exist or a run it owns is not terminal.
   */
  abstract remove(robot: RobotId): Promise<void>

  /**
   * Read one robot.
   * @param id - robot identity.
   * @returns the robot, or `undefined` when it does not exist.
   */
  abstract robot(id: RobotId): Promise<Robot | undefined>

  /**
   * List every robot.
   * @returns robots in creation order.
   */
  abstract robots(): Promise<readonly Robot[]>

  /**
   * Accept one run for a robot.
   * @param robot - robot identity.
   * @param input - run input.
   * @returns the accepted run.
   * @throws when the robot does not exist or cannot accept a run in its current state.
   */
  abstract start(robot: RobotId, input: RunInput): Promise<Run>

  /**
   * Cancel a run cooperatively.
   * @param run - run identity.
   * @returns nothing after the cancellation is recorded.
   * @throws when the run does not exist.
   */
  abstract cancel(run: RunId): Promise<void>

  /**
   * Record executor progress for one run in a non-terminal state. `waiting`
   * means the run is paused for human input and the executor keeps its Agent
   * alive; `running` reports it drives work again; `finalizing` reports it is
   * settling. A run that already reached a terminal state keeps that state.
   * @param run - run identity.
   * @param state - executor-owned state to record.
   * @returns nothing after the state is recorded.
   * @throws when the run does not exist.
   */
  abstract advance(run: RunId, state: ActiveRunState): Promise<void>

  /**
   * Settle one run with its executor's outcome.
   * @param run - run identity.
   * @param outcome - terminal state and any output or failure detail.
   * @returns nothing after the outcome is recorded.
   * @throws when the run does not exist.
   */
  abstract finish(run: RunId, outcome: RunOutcome): Promise<void>

  /**
   * Record the Session one run's execution logs to.
   * @param run - run identity.
   * @param session - Session the executor drives for this run.
   * @returns nothing after the link is recorded.
   * @throws when the run does not exist or already names a different Session.
   */
  abstract attachSession(run: RunId, session: SessionId): Promise<void>

  /**
   * Read one run.
   * @param id - run identity.
   * @returns the run, or `undefined` when it does not exist.
   */
  abstract run(id: RunId): Promise<Run | undefined>

  /**
   * List runs owned by one robot.
   * @param robot - robot identity.
   * @returns runs in acceptance order.
   */
  abstract runs(robot: RobotId): Promise<readonly Run[]>
}

/** One prepared robot preset the conversation opener found usable. */
export interface RobotConversationPreparation {
  /** Hidden agent preset every conversation of the robot runs. */
  readonly presetId: string
}

/** One opened robot conversation. */
export interface RobotConversationOpened {
  /** Session that holds the conversation. */
  readonly sessionId: SessionId
}

/**
 * Abstract conversation seam: prepare the robot's Agent composition and open a
 * new conversation Session. An executor provider implements it; the Remote
 * controller delegates, so no API layer composes Agents or writes robot records.
 *
 * Implementations must honor these semantics:
 * - prepare validates every declared dependency and the selected model route
 *   before it reports success; a rejection leaves no Session behind.
 * - open creates one ordinary Session bound to the robot's hidden preset,
 *   records the conversation link, and applies the specification's permission
 *   preset before it returns.
 * - a provider without the composition services reports the missing capability
 *   instead of silently opening a Session that cannot run as the robot.
 */
export abstract class RobotConversations extends Service {
  /**
   * @param ctx - Cordis context the service registers on.
   */
  constructor(ctx: Context) {
    super(ctx, 'robotConversations')
  }

  /**
   * Resolve and validate the composition a robot's conversations run.
   * @param robot - robot identity.
   * @returns the preset every conversation of this robot mounts.
   * @throws when the deployment lacks a preset registry, a declared dependency,
   *   or the selected model or permission preset.
   */
  abstract prepare(robot: RobotId): Promise<RobotConversationPreparation>

  /**
   * Open one new conversation Session for a robot.
   * @param robot - robot identity.
   * @returns the created Session.
   * @throws when preparation fails or the Session cannot be created.
   */
  abstract open(robot: RobotId): Promise<RobotConversationOpened>
}

export default Robots
