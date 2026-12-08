//
//  RoomsView.swift
//  Tomato Remote
//
//  The 群聊 tab: published rooms, their live feed, and the operator
//  controls of the `room` Remote namespace. Messages have no delta stream, so
//  the feed follows the same short poll the browser page uses, resuming from
//  its own sequence cursor.
//

import SwiftUI

// MARK: - Models

/// Follows the room snapshot stream.
@MainActor
final class RoomListModel: ObservableObject {
    @Published private(set) var rooms: [Room] = []
    @Published private(set) var isConnecting = true
    @Published private(set) var isFollowing = false
    @Published var errorMessage: String?

    private var streamTask: Task<Void, Never>?
    /// Distinguishes the current stream loop from one still tearing down.
    private var generation = 0
    /// Client bound to the paired Host, exposed so the composer can publish.
    private(set) var hub: HubClient?

    /// Active rooms first, then the most recently changed.
    var ordered: [Room] {
        rooms.sorted { left, right in
            let leftRank = left.state == "active" ? 0 : 1
            let rightRank = right.state == "active" ? 0 : 1
            if leftRank != rightRank {
                return leftRank < rightRank
            }
            return left.updatedAt > right.updatedAt
        }
    }

    /// One room by identity.
    /// @param id - room to read.
    /// @returns the room, or nil when the latest frame does not carry it.
    func room(id: String) -> Room? {
        rooms.first { $0.id == id }
    }

    /// Open the snapshot stream.
    /// @param hub - client bound to the paired Host.
    func start(hub: HubClient?) {
        guard streamTask == nil, let hub else { return }
        self.hub = hub
        AppLog.mark("群聊")
        isConnecting = true
        isFollowing = false
        generation += 1
        let generation = generation
        streamTask = Task { [weak self] in
            var attempt = 0
            while !Task.isCancelled {
                do {
                    for try await frame in hub.roomSnapshot(
                        logAttempt: attempt <= StreamRetry.quickAttempts
                    ) {
                        guard let self, self.generation == generation else { return }
                        if errorMessage != nil {
                            // Self-healed: the banner that said the stream was
                            // down must not outlive the outage.
                            errorMessage = nil
                            AppLog.info(.stream, "群聊流已恢复")
                        }
                        attempt = 0
                        apply(frame)
                    }
                } catch {
                    guard let self, !Task.isCancelled else { break }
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
                    AppLog.warning(.stream, "群聊流中断", detail: "第 \(attempt) 次")
                } else if attempt == StreamRetry.quickAttempts + 1 {
                    AppLog.warning(.stream, "群聊流改为每分钟重试", detail: "第 \(attempt) 次")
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

    /// Reopen the stream against the stored Host.
    func retry() {
        let current = hub
        stop()
        errorMessage = nil
        start(hub: current)
    }

    private func apply(_ frame: JSONValue) {
        let snapshot: RoomSnapshot
        do {
            snapshot = try decodeRemote(RoomSnapshot.self, from: frame)
        } catch {
            errorMessage = "群聊列表无法解析这台 Mac 返回的数据。"
            return
        }
        rooms = snapshot.rooms
        isConnecting = false
        isFollowing = true
        errorMessage = nil
    }

    static func message(for error: Error) -> String {
        if let failure = error as? HubError, failure == .notFound {
            return "这台 Mac 没有启用群聊。在桌面端的「插件」里打开 Tomato Rbot 后重试。"
        }
        return describe(error)
    }
}

/// Reads one room's feed and posts into it.
@MainActor
final class RoomThreadModel: ObservableObject {
    let roomId: String

    @Published private(set) var messages: [RoomMessage] = []
    @Published private(set) var isLoading = true
    @Published private(set) var isSending = false
    @Published private(set) var isDeciding = false
    @Published private(set) var work: [RoomWorkRecord] = []
    @Published private(set) var isLoadingWork = false
    @Published var workErrorMessage: String?
    @Published var errorMessage: String?

    private var pollTask: Task<Void, Never>?
    /// Distinguishes the current poll loop from one still tearing down.
    private var generation = 0
    private var hub: HubClient?

    init(roomId: String) {
        self.roomId = roomId
    }

    /// Open the feed and keep it current while the screen is visible.
    /// @param hub - client bound to the paired Host.
    func start(hub: HubClient?) {
        guard pollTask == nil, let hub else { return }
        self.hub = hub
        generation += 1
        let generation = generation
        pollTask = Task { [weak self] in
            var failures = 0
            while !Task.isCancelled {
                guard let self else { return }
                do {
                    try await poll()
                    failures = 0
                } catch {
                    if Task.isCancelled {
                        break
                    }
                    if let failure = error as? HubError, failure.isFinal {
                        errorMessage = RoomListModel.message(for: failure)
                        break
                    }
                    failures += 1
                    if failures > 5 {
                        errorMessage = describe(error)
                        break
                    }
                    errorMessage = "读取消息失败，正在重试（\(failures)/5）…"
                    try? await Task.sleep(nanoseconds: 2_000_000_000)
                    continue
                }
                try? await Task.sleep(nanoseconds: 1_200_000_000)
            }
            guard let self, self.generation == generation else { return }
            pollTask = nil
        }
    }

    func stop() {
        generation += 1
        pollTask?.cancel()
        pollTask = nil
    }

    /// Restart the feed against the stored Host.
    func retry() {
        let current = hub
        stop()
        errorMessage = nil
        start(hub: current)
    }

    /// Refresh the room's supervisor and member-triggered Tickets once. The
    /// visible Ticket sheet owns when this read happens, so an idle feed does
    /// not pay for a second polling loop.
    func loadWork() async {
        guard let hub, !isLoadingWork else { return }
        isLoadingWork = true
        defer { isLoadingWork = false }
        do {
            work = try await hub.roomWork(roomId: roomId)
            workErrorMessage = nil
        } catch {
            workErrorMessage = RoomListModel.message(for: error)
        }
    }

    /// Keep Tickets current only while the sheet is on screen. SwiftUI cancels
    /// this task on dismissal; the message feed's own poll remains independent.
    func followWork() async {
        while !Task.isCancelled {
            await loadWork()
            try? await Task.sleep(nanoseconds: 2_000_000_000)
        }
    }

    /// Post one human message.
    /// @param text - message body.
    /// @param mentions - members the message addresses.
    /// @returns true when the Host recorded the message.
    func send(_ text: String, mentions: [String]) async -> Bool {
        guard let hub else { return false }
        isSending = true
        defer { isSending = false }
        do {
            let message = try await hub.postRoomMessage(roomId: roomId, text: text, mentions: mentions)
            merge([message])
            errorMessage = nil
            return true
        } catch {
            errorMessage = RoomListModel.message(for: error)
            return false
        }
    }

    /// Decide one pending approval.
    /// @param approvalId - approval to settle.
    /// @param decision - `approved` or `rejected`.
    func decide(approvalId: String, decision: String) async {
        guard let hub else { return }
        guard !approvalId.isEmpty else {
            errorMessage = "这条审批没有可用的编号，无法提交。"
            return
        }
        isDeciding = true
        defer { isDeciding = false }
        do {
            try await hub.approveRoom(roomId: roomId, approvalId: approvalId, decision: decision)
            try? await poll()
            errorMessage = nil
        } catch {
            errorMessage = RoomListModel.message(for: error)
        }
    }

    // MARK: Internals

    /// Bring the feed current.
    ///
    /// The Host reads messages forward from a sequence and offers no
    /// `beforeSeq`, so opening a room means paging from the first message to
    /// the end. The cap keeps a very long room from pinning the phone on open;
    /// later polls continue from whatever page was reached.
    private func poll() async throws {
        guard let hub else { return }
        if messages.isEmpty {
            var cursor: Int?
            for _ in 0 ..< Self.initialPages {
                let page = try await hub.roomMessages(roomId: roomId, afterSeq: cursor, limit: Self.pageSize)
                merge(page)
                guard page.count >= Self.pageSize, let last = page.last?.seq else { break }
                cursor = last
            }
        } else {
            let cursor = messages.map(\.seq).max()
            let page = try await hub.roomMessages(roomId: roomId, afterSeq: cursor, limit: 100)
            merge(page)
        }
        isLoading = false
        errorMessage = nil
    }

    /// Page size the Host accepts for one message read.
    private static let pageSize = 500
    /// Pages read on first open before the feed starts from what it has.
    private static let initialPages = 20

    private func merge(_ page: [RoomMessage]) {
        let known = Set(messages.map(\.id))
        let fresh = page.filter { !known.contains($0.id) }
        guard !fresh.isEmpty else { return }
        messages.append(contentsOf: fresh)
        messages.sort { $0.seq < $1.seq }
    }
}

// MARK: - List

struct RoomsView: View {
    @EnvironmentObject private var app: AppModel
    @ObservedObject var roomModel: RoomListModel
    /// Published robots a new room can seat; the composer needs at least two.
    let availableRobots: [Robot]
    /// One line of context under the page title (demo pageHead `sub`).
    private static let caption = "一个群聊一条日志：成员、委派、回复和熔断都在这里。"
    @State private var path = NavigationPath()
    @State private var showsCompose = false

    /// demo head chip: active rooms.
    private var activeCount: Int {
        roomModel.rooms.filter { $0.state == "active" }.count
    }

    /// demo head chip: tripped rooms.
    private var trippedCount: Int {
        roomModel.rooms.filter { $0.state == "tripped" }.count
    }

    var body: some View {
        NavigationStack(path: $path) {
            content
                // A stable root anchor: the screen has no navigation title, and
                // its content varies with the Host's registry.
                .accessibilityIdentifier("rooms.root")
                .background(TomatoSurface.page)
                // No page title: the head card and the rows are the page.
                .navigationTitle("")
                .navigationBarTitleDisplayMode(.inline)
                .tomatoFloatingTabs()
                .toolbar(.hidden, for: .navigationBar)
                .sheet(isPresented: $showsCompose) {
                    if let hub = roomModel.hub {
                        RoomComposerSheet(hub: hub, robots: availableRobots) {
                            roomModel.retry()
                        }
                        .tomatoSheet([.large])
                    }
                }
                .navigationDestination(for: String.self) { roomId in
                    RoomDetailView(roomId: roomId, rooms: roomModel)
                }
                .navigationDestination(for: RoomMessage.SessionRef.self) { reference in
                    ChatView(sessionId: reference.sessionId, title: "成员执行会话", model: app)
                }
                .task(id: app.pendingRoomId) { await openPendingRoom() }
        }
    }

    /// Push the room a deep link named, waiting for the snapshot to carry it.
    private func openPendingRoom() async {
        guard let id = app.pendingRoomId else { return }
        for _ in 0 ..< 10 {
            if roomModel.room(id: id) != nil {
                path.append(id)
                break
            }
            try? await Task.sleep(nanoseconds: 500_000_000)
        }
        app.pendingRoomId = nil
    }

    // MARK: - Demo page head (viewRooms · pageHead)

    private var pageHead: some View {
        DemoPageHead(
            icon: "person.3",
            title: "群聊",
            sub: Self.caption,
            chips: [
                (color: TomatoContainer.success.label, label: "活跃", value: "\(activeCount)"),
                (color: TomatoBrand.solid, label: "熔断", value: "\(trippedCount)"),
            ]
        ) {
            // demo .icon-btn: 36x36, hairline border, card fill, mute glyph.
            Button {
                showsCompose = true
            } label: {
                Image(systemName: "plus")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(TomatoInk.secondary)
                    .frame(width: 36, height: 36)
                    .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(TomatoLine.hairline, lineWidth: 1))
            }
            .disabled(roomModel.hub == nil)
            .accessibilityLabel("新建群聊")
        }
        .padding(.horizontal, 18)
        .padding(.top, 12)
    }

    @ViewBuilder
    private var content: some View {
        if let error = roomModel.errorMessage, roomModel.rooms.isEmpty {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    pageHead
                    ErrorBanner(message: error) {
                        roomModel.retry()
                    }
                    .padding(.horizontal, 18)
                }
                .padding(.bottom, 24)
            }
            .tomatoScrollEdge()
            .refreshable { roomModel.retry() }
        } else if roomModel.isConnecting, roomModel.rooms.isEmpty {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    pageHead
                    ProgressView("正在读取群聊…")
                        .frame(maxWidth: .infinity)
                        .padding(.top, 40)
                }
                .padding(.bottom, 24)
            }
            .tomatoScrollEdge()
        } else if roomModel.rooms.isEmpty {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    pageHead
                    DemoEmpty(
                        icon: "person.3",
                        title: "还没有群聊",
                        desc: "在桌面端的群聊页面新建一个群聊，选两个已发布的 Rbot 开始。"
                    )
                }
                .padding(.bottom, 24)
            }
            .tomatoScrollEdge()
        } else {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    pageHead
                    VStack(alignment: .leading, spacing: 8) {
                        ForEach(roomModel.ordered) { room in
                            RoomRowCard(room: room, identifier: "room.row.\(room.id)") {
                                path.append(room.id)
                            }
                        }
                    }
                    .padding(.horizontal, 18)
                    .padding(.top, 12)
                }
                .padding(.bottom, 24)
            }
            .tomatoScrollEdge()
            .refreshable { roomModel.retry() }
        }
    }
}

// MARK: - Room row (demo .row, rooms)

/// demo `.row` for a published room: tomato logo chip, name + charter, state
/// pill; a tripped room rides the brand wash with a soft-red border.
private struct RoomRowCard: View {
    let room: Room
    /// Stable identity of this row's button.
    let identifier: String
    let action: () -> Void

    private var isTripped: Bool {
        room.state == "tripped"
    }

    /// The snapshot carries no last-message preview, so the charter (room
    /// mission) stands in for the demo's `g.last` line; a charter-less room
    /// falls back to its member count.
    private var desc: String? {
        room.charter.isEmpty ? "\(room.members.count) 个成员" : room.charter
    }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                TomatoLogoMark(width: 26)
                    .frame(width: 36, height: 36)
                    .background(TomatoBrand.soft, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                VStack(alignment: .leading, spacing: 1) {
                    Text(room.name)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(TomatoInk.primary)
                        .lineLimit(1)
                    if let desc {
                        Text(desc)
                            .font(.caption)
                            .foregroundStyle(TomatoInk.secondary)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 6)
                RoomStatePill(state: room.state)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(minHeight: 56)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(isTripped ? AnyShapeStyle(TomatoGradient.softWash) : AnyShapeStyle(TomatoSurface.card))
            .clipShape(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous)
                .strokeBorder(isTripped ? TomatoLine.brandSoft : TomatoLine.hairline, lineWidth: 1))
        }
        .buttonStyle(TomatoPressableStyle())
        // Stable identity on the row's own button: an identifier on the wrapper
        // renamed the container and left the button unreachable by its id.
        .accessibilityIdentifier(identifier)
        .accessibilityElement(children: .combine)
    }
}

/// demo `pill(state)` mapping for room lifecycle states.
private struct RoomStatePill: View {
    let state: String

    private var pill: (text: String, state: DemoPillState) {
        switch state {
        case "active", "running": ("进行中", .run)
        case "tripped", "failed": ("熔断", .bad)
        case "paused": ("暂停", .warn)
        case "done", "idle": ("完成", .ok)
        default: (state, .idle)
        }
    }

    var body: some View {
        DemoPill(text: pill.text, state: pill.state, icon: pill.state.demoIcon)
    }
}
