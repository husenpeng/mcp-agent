//
//  RobotsView.swift
//  Tomato Remote
//
//  The 智能体 tab: the robots the paired Mac has published, their
//  conversations, and the controls the `robot` Remote namespace exposes. Run
//  transcripts are opened here, which is why the Session list hides them.
//

import SwiftUI

// MARK: - Model

/// Follows the robot registry and issues run-control calls.
@MainActor
final class RobotListModel: ObservableObject {
    @Published private(set) var robots: [Robot] = []
    @Published private(set) var specs: [RobotSpecRevision] = []
    @Published private(set) var runs: [RobotRun] = []
    @Published private(set) var isConnecting = true
    @Published private(set) var isFollowing = false
    @Published var errorMessage: String?
    @Published private(set) var isStarting = false
    @Published private(set) var busyRunId: String?
    @Published private(set) var busyRobotId: String?

    private var streamTask: Task<Void, Never>?
    /// Distinguishes the current stream loop from one still tearing down.
    private var generation = 0
    /// Client bound to the paired Host, exposed so the hire sheet can write.
    private(set) var hub: HubClient?
    /// Starter templates the Host offers, from the newest snapshot.
    @Published private(set) var templates: [RobotTemplate] = []

    /// Robots in the order a person scans them: active first, then name.
    var ordered: [Robot] {
        robots.sorted { left, right in
            let leftWeight = Self.stateWeight(left.state)
            let rightWeight = Self.stateWeight(right.state)
            if leftWeight != rightWeight {
                return leftWeight < rightWeight
            }
            return left.name.localizedStandardCompare(right.name) == .orderedAscending
        }
    }

    /// The published specification a robot is bound to.
    /// @param robot - instance whose revision is read.
    /// @returns the specification, or nil when the frame omitted it.
    func spec(for robot: Robot) -> RobotSpec? {
        specs.first { $0.ref == robot.spec }?.spec
    }

    /// Whether this robot's bound revision still needs dependency verification
    /// before a run or a conversation can open.
    /// @param robot - robot whose installation is read.
    func needsInstallation(for robot: Robot) -> Bool {
        guard let capability = spec(for: robot)?.capability else { return false }
        return capability.requiresInstallation && !robot.isBoundRevisionInstalled
    }

    /// Runs of one robot, newest first.
    /// @param robotId - robot whose runs are listed.
    func runs(for robotId: String) -> [RobotRun] {
        runs.filter { $0.robot == robotId }.sorted { $0.startedAt > $1.startedAt }
    }

    /// The run currently executing or waiting for correction, if any.
    /// @param robotId - robot whose active run is read.
    func activeRun(for robotId: String) -> RobotRun? {
        runs(for: robotId).first { runIsActive($0.state) }
    }

    /// Open the snapshot stream, replacing an earlier attempt.
    /// @param hub - client bound to the paired Host.
    func start(hub: HubClient?) {
        guard streamTask == nil, let hub else { return }
        self.hub = hub
        AppLog.mark("智能体")
        isConnecting = true
        isFollowing = false
        generation += 1
        let generation = generation
        streamTask = Task { [weak self] in
            var attempt = 0
            while !Task.isCancelled {
                do {
                    for try await frame in hub.robotSnapshot(
                        logAttempt: attempt <= StreamRetry.quickAttempts
                    ) {
                        guard let self, self.generation == generation else { return }
                        if errorMessage != nil {
                            // Self-healed: the banner that said the stream was
                            // down must not outlive the outage.
                            errorMessage = nil
                            AppLog.info(.stream, "智能体流已恢复")
                        }
                        attempt = 0
                        apply(frame)
                    }
                } catch {
                    guard let self, !Task.isCancelled else { break }
                    // A refused namespace answers identically on every attempt.
                    if let failure = error as? HubError, failure.isFinal {
                        errorMessage = Self.message(for: failure)
                        break
                    }
                }
                guard let self, !Task.isCancelled else { break }
                // A closed snapshot stream is a disconnect too: the Host
                // restarted or moved port, and nothing reopens this socket while
                // the app stays on this tab.
                isFollowing = false
                attempt += 1
                errorMessage = StreamRetry.status(attempt: attempt)
                if attempt <= StreamRetry.quickAttempts {
                    AppLog.warning(.stream, "智能体流中断", detail: "第 \(attempt) 次")
                } else if attempt == StreamRetry.quickAttempts + 1 {
                    AppLog.warning(.stream, "智能体流改为每分钟重试", detail: "第 \(attempt) 次")
                }
                try? await Task.sleep(
                    nanoseconds: UInt64(StreamRetry.pause(afterAttempt: attempt) * 1_000_000_000)
                )
            }
            guard let self, self.generation == generation else { return }
            isConnecting = false
            isFollowing = false
            streamTask = nil
        }
    }

    func stop() {
        generation += 1
        streamTask?.cancel()
        streamTask = nil
        isConnecting = false
        isFollowing = false
    }

    /// Reopen the stream after the app returns from the background or network
    /// recovers. A stream sleeping in retry backoff is cancelled and reconnected
    /// immediately rather than waiting out the pause.
    /// @param hub - client bound to the paired Host.
    func resume(hub: HubClient?) {
        guard let hub else { return }
        if streamTask != nil, isFollowing {
            return
        }
        stop()
        start(hub: hub)
    }

    /// Drop the current stream and open a fresh one; also the retry action.
    func retry() {
        let current = hub
        stop()
        errorMessage = nil
        start(hub: current)
    }

    /// Open one explicit Host; a pull-to-refresh after re-pairing uses it.
    /// @param hub - client bound to the paired Host.
    func restart(hub: HubClient?) {
        stop()
        errorMessage = nil
        start(hub: hub)
    }

    /// Verify this robot's dependencies without starting a run.
    /// @param robotId - robot to install.
    /// @returns true when the bound revision was installed.
    func install(robotId: String) async -> Bool {
        await performRobot(robotId: robotId) { hub in
            _ = try await hub.installRobot(robotId: robotId)
        }
    }

    /// Delete an idle robot while retaining its specifications and run history.
    /// @param robotId - robot to remove.
    /// @returns true when the Host removed it.
    func remove(robotId: String) async -> Bool {
        await performRobot(robotId: robotId) { hub in
            try await hub.removeRobot(robotId: robotId)
        }
    }

    /// Prepare the robot's hidden preset, then reuse an existing Session or open
    /// a new ordinary conversation. No automated Run is created.
    /// @param robotId - robot whose conversation is opened.
    /// @param session - existing Session to reuse, or nil for a new conversation.
    /// @returns the Session to display, or nil after a preparation failure.
    func openConversation(robotId: String, reusing session: SessionSummary? = nil) async -> RobotConversationOpened? {
        guard let hub else { return nil }
        busyRobotId = robotId
        defer { busyRobotId = nil }
        do {
            _ = try await hub.prepareRobotConversation(robotId: robotId)
            errorMessage = nil
            if let session {
                return RobotConversationOpened(sessionId: session.sessionId, title: session.displayTitle)
            }
            let opened = try await hub.openRobotConversation(robotId: robotId)
            return RobotConversationOpened(sessionId: opened.sessionId, title: opened.title)
        } catch {
            errorMessage = Self.message(for: error)
            return nil
        }
    }

    /// Start one automated run with a human instruction.
    /// @param robotId - robot to run.
    /// @param message - instruction handed to the run.
    /// @returns true when the Host accepted the run.
    func startRun(robotId: String, message: String) async -> Bool {
        guard let hub else { return false }
        isStarting = true
        defer { isStarting = false }
        do {
            _ = try await hub.startRobot(robotId: robotId, message: message)
            errorMessage = nil
            return true
        } catch {
            errorMessage = Self.message(for: error)
            return false
        }
    }

    /// Pause an executing run for a correction.
    /// @param runId - run to interrupt.
    func interrupt(runId: String) async {
        await perform(runId: runId) { hub in try await hub.interruptRobotRun(runId: runId) }
    }

    /// Cancel a run.
    /// @param runId - run to cancel.
    func cancel(runId: String) async {
        await perform(runId: runId) { hub in try await hub.cancelRobotRun(runId: runId) }
    }

    /// Deliver a correction into an executing run.
    /// @param runId - run to correct.
    /// @param message - correction text.
    func correct(runId: String, message: String) async {
        await perform(runId: runId) { hub in try await hub.correctRobotRun(runId: runId, message: message) }
    }

    // MARK: Internals

    private func performRobot(robotId: String, action: (HubClient) async throws -> Void) async -> Bool {
        guard let hub else { return false }
        busyRobotId = robotId
        defer { busyRobotId = nil }
        do {
            try await action(hub)
            errorMessage = nil
            return true
        } catch {
            errorMessage = Self.message(for: error)
            return false
        }
    }

    private func perform(runId: String, action: (HubClient) async throws -> Void) async {
        guard let hub else { return }
        busyRunId = runId
        defer { busyRunId = nil }
        do {
            try await action(hub)
            errorMessage = nil
        } catch {
            errorMessage = Self.message(for: error)
        }
    }

    private func apply(_ frame: JSONValue) {
        let snapshot: RobotSnapshot
        do {
            snapshot = try decodeRemote(RobotSnapshot.self, from: frame)
        } catch {
            errorMessage = "智能体列表无法解析这台 Mac 返回的数据。"
            return
        }
        robots = snapshot.robots
        specs = snapshot.specs
        runs = snapshot.runs
        templates = snapshot.templates
        isConnecting = false
        isFollowing = true
        errorMessage = nil
    }

    private static func stateWeight(_ state: String) -> Int {
        switch state {
        case "running": 0
        case "provisioning": 1
        case "idle": 2
        case "paused": 3
        case "failed": 4
        default: 5
        }
    }

    private static func message(for error: Error) -> String {
        if let failure = error as? HubError, failure == .notFound {
            return "这台 Mac 没有启用智能体。在桌面端的「插件」里打开 Tomato Rbot 后重试。"
        }
        return describe(error)
    }
}

// MARK: - List

struct RobotsView: View {
    @ObservedObject var robotModel: RobotListModel
    @EnvironmentObject private var model: AppModel
    /// One line of context under the page title.
    private static let caption = "桌面端配置的机器人；这里启动、中断，并查看对话记录。"
    /// Pushed robot detail ids, driven by the rows' action closure.
    @State private var path = NavigationPath()
    @State private var showsHire = false

    var body: some View {
        NavigationStack(path: $path) {
            content
                // A stable root anchor: the screen has no navigation title, and
                // its content varies with the Host's registry.
                .accessibilityIdentifier("robots.root")
                .background(TomatoSurface.page)
                // No page title: the head and the rows are the page.
                .navigationTitle("")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar(.hidden, for: .navigationBar)
                .tomatoFloatingTabs()
                .sheet(isPresented: $showsHire) {
                    if let hub = robotModel.hub {
                        HireRobotSheet(hub: hub, templates: robotModel.templates) {
                            // The watch stream delivers the new robot; a retry
                            // covers a Host that has not pushed yet.
                            robotModel.retry()
                        }
                        .tomatoSheet()
                    }
                }
                .navigationDestination(for: String.self) { robotId in
                    RobotDetailView(robotModel: robotModel, robotId: robotId)
                }
                .navigationDestination(for: RobotRun.self) { run in
                    if let sessionId = run.sessionId {
                        ChatView(sessionId: sessionId, title: "对话记录", model: model)
                    }
                }
        }
    }

    @ViewBuilder
    private var content: some View {
        if let error = robotModel.errorMessage, robotModel.robots.isEmpty {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    head
                    ErrorBanner(message: error) {
                        robotModel.retry()
                    }
                }
                .padding(20)
            }
            .tomatoScrollEdge()
        } else if robotModel.isConnecting, robotModel.robots.isEmpty {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    head
                    ProgressView("正在读取智能体…")
                        .frame(maxWidth: .infinity)
                }
                .padding(20)
            }
            .tomatoScrollEdge()
        } else if robotModel.robots.isEmpty {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    head
                    DemoEmpty(
                        icon: "brain.head.profile",
                        title: "还没有智能体",
                        desc: "在桌面端的 Tomato Rbot 里创建或聘用一个机器人，它就会出现在这里。"
                    )
                }
                .padding(20)
            }
            .tomatoScrollEdge()
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    head
                    VStack(spacing: 8) {
                        ForEach(robotModel.ordered) { robot in
                            RobotRow(
                                robot: robot,
                                spec: robotModel.spec(for: robot),
                                activeRun: robotModel.activeRun(for: robot.id),
                                lastRun: robotModel.runs(for: robot.id).first,
                                identifier: "robot.row.\(robot.id)"
                            ) {
                                path.append(robot.id)
                            }
                        }
                    }
                    .padding(.horizontal, 18)
                }
                .padding(.top, 14)
                .padding(.bottom, 76)
            }
            .tomatoScrollEdge()
            .refreshable { robotModel.retry() }
        }
    }

    // MARK: - Head (demo pageHead)

    /// demo .page-head: medal + title + sub + status chips + head action.
    private var head: some View {
        DemoPageHead(
            icon: "cpu",
            title: "智能体",
            sub: Self.caption,
            chips: [
                (TomatoBrand.solid, "运行", "\(runningCount)"),
                (TomatoContainer.success.label, "空闲", "\(idleCount)"),
                (TomatoContainer.warning.label, "暂停", "\(pausedCount)"),
            ]
        ) {
            Button {
                showsHire = true
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 18, weight: .semibold))
            }
            .frame(width: 36, height: 36)
            .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(TomatoLine.hairline, lineWidth: 1)
            )
            .foregroundStyle(TomatoInk.secondary)
            .disabled(robotModel.hub == nil)
            .accessibilityLabel("新建智能体")
        }
        .padding(.horizontal, 18)
        .padding(.top, 14)
    }

    private var runningCount: Int {
        robotModel.robots.filter { $0.state == "running" }.count
    }

    private var idleCount: Int {
        robotModel.robots.filter { $0.state == "idle" }.count
    }

    private var pausedCount: Int {
        robotModel.robots.filter { $0.state == "paused" }.count
    }
}

// MARK: - Robot row (demo .row)

private struct RobotRow: View {
    let robot: Robot
    let spec: RobotSpec?
    let activeRun: RobotRun?
    let lastRun: RobotRun?
    /// Stable identity of this row's button.
    let identifier: String
    let onSelect: () -> Void

    var body: some View {
        DemoRow(
            icon: "cpu",
            neutral: robot.state != "running",
            wash: robot.state == "running",
            title: robot.name,
            desc: mission,
            micro: micro,
            identifier: identifier,
            trailing: {
                DemoPill(text: pillText, state: pillState, icon: pillState.demoIcon)
            },
            action: onSelect
        )
    }

    /// demo .row .d: the spec's mission line; omitted when the frame had none.
    private var mission: String? {
        let value = spec?.goal.mission ?? ""
        return value.isEmpty ? nil : value
    }

    /// demo .row .micro: this run, the last run, or "never run".
    private var micro: String {
        if let activeRun {
            return "这次运行：\(runStateLabel(activeRun.state)) · \(relativeTime(activeRun.startedAt))"
        }
        if let lastRun {
            return "上次：\(runStateLabel(lastRun.state)) · \(relativeTime(lastRun.startedAt))"
        }
        return "还没有运行过"
    }

    // MARK: Demo pill() mapping

    private var pillText: String {
        switch robot.state {
        case "running", "active": "进行中"
        case "done", "idle": "完成"
        case "tripped", "failed": "熔断"
        case "paused": "暂停"
        case "provisioning": "准备中"
        case "stopped": "已停止"
        default: robotStateLabel(robot.state)
        }
    }

    private var pillState: DemoPillState {
        switch robot.state {
        case "running", "active", "provisioning": .run
        case "done", "idle": .ok
        case "tripped", "failed": .bad
        case "paused": .warn
        default: .idle
        }
    }
}
