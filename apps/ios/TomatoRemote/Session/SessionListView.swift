//
//  SessionListView.swift
//  Tomato Remote
//
//  Session management: one folder per project, its conversations underneath,
//  each row carrying the conversation's liveness. Layout follows the concept
//  demo `viewSessions()`: page-head with chips and the Phone entry, search
//  field, a running group, per-project groups, an empty state, and a short
//  recent-completed plain list.
//

import SwiftUI
import UIKit

/// The Session page and the projection it draws, in one observer.
///
/// Reading `model.sessions` subscribes the reader. This root reads it, folds
/// each change into the groups, and draws `SessionListContent`, which reads only
/// the groups and hands each group to its own body: a change then rebuilds the
/// group that moved instead of every row on the page.
struct SessionListView: View {
    @EnvironmentObject private var model: AppModel
    /// The grouped rows this page draws, published only when they change.
    @StateObject private var listing = SessionListModel()
    /// Folders the new-Session chooser offers. Published only when one appears.
    @State private var knownFolders: [String] = []
    /// The search text. It lives here because the root owns the grouping, and
    /// reaches the field through the page.
    @State private var query = ""

    var body: some View {
        let _ = RenderProbe.count("SessionListView.body")
        #if DEBUG
            // Debug-only: `-TOMATO_CHAT_FIXTURE` pins a conversation at the root
            // so a launch can measure the transcript on a device or simulator
            // without walking through the list. Stripped from Release builds.
            if let fixture = Self.chatFixture ?? Self.liveChatFixture, model.tab == .sessions {
                NavigationStack {
                    ChatView(sessionId: fixture, title: "测量会话", model: model)
                }
            } else {
                listPage
            }
        #else
            listPage
        #endif
    }

    /// The page as the reader sees it.
    private var listPage: some View {
        SessionListContent(
            listing: listing,
            open: open,
            folders: knownFolders,
            query: $query,
            debugOpen: { push in await debugAutoOpenChat(push: push) }
        )
        // Grouping follows the list, not the body: a forwarded change or a read
        // hands the rows over here, and the page redraws only when the groups
        // they form differ from the ones on screen. The revision fires on every
        // push and read, including a flag change that leaves the row order put.
        .onChange(of: model.sessionsRevision) { _, _ in
            knownFolders = folders(in: model.sessions)
            listing.apply(model.sessions, query: query, changed: model.lastChangedSessionIds)
        }
        // The list may already hold rows a read or a forwarded change landed
        // before this page appeared; the first grouping is drawn from them.
        .task {
            knownFolders = folders(in: model.sessions)
            listing.apply(model.sessions, query: query)
        }
        .task {
            await model.refreshSessions()
            await model.prefetchLikely(listing.groups.visible)
        }
        // The Host forwards each turn start and end over the event stream, so a
        // row does not wait for a read. This slow re-read only repairs what a
        // dropped stream never delivered, and picks up rows the phone did not
        // know about.
        .task {
            while !Task.isCancelled {
                // The wait follows the last outcome: a minute while the Host
                // answers, backing off to ten while it does not. Probing a dead
                // pairing every minute for hours wrote two error lines a minute
                // and learned nothing.
                let wait = model.sessionPollInterval
                try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
                if Task.isCancelled {
                    return
                }
                // It must actually read, and does not wait for the repeat read a
                // stale answer asks for.
                await model.refreshSessions(force: true, completion: false)
            }
        }
        .refreshable {
            await model.refreshSessions(force: true)
            await model.prefetchLikely(listing.groups.visible)
        }
        .task(id: model.pendingSessionId) {
            await pendingOpen(opened: open, listing: listing)
        }
        // Rows warm their page through the listing, which keeps the row's own
        // body free of an environment dependency.
        .onAppear {
            listing.prefetchPage = { [weak model] summary in
                await model?.prefetch(summary)
            }
        }
    }

    #if DEBUG
        /// Session id a `-TOMATO_CHAT_FIXTURE <id>` launch measures directly.
        private static var chatFixture: String? {
            argumentValue("-TOMATO_CHAT_FIXTURE")
        }

        /// The load run's live conversation, for `-TOMATO_LIVE_CHAT`: the
        /// fixture Host pushes into a Session called `live`.
        private static var liveChatFixture: String? {
            guard ProcessInfo.processInfo.arguments.contains("-TOMATO_LIVE_CHAT") else { return nil }
            return "live"
        }

        /// The value after one launch argument.
        /// - Parameter name: the flag to read.
        /// - Returns: its value, or nil when the flag or its value is absent.
        private static func argumentValue(_ name: String) -> String? {
            let arguments = ProcessInfo.processInfo.arguments
            guard let index = arguments.firstIndex(of: name),
                  arguments.indices.contains(index + 1)
            else { return nil }
            return arguments[index + 1]
        }

        /// `-TOMATO_OPEN_CHAT`, `-TOMATO_OPEN_CHAT_IDLE`, or
        /// `-TOMATO_OPEN_SESSION <id>`: wait for the list to load, then open
        /// one conversation once, so a launch can land straight on a ChatView
        /// for screenshots. Stripped from Release builds.
        /// - Parameter push: opens one conversation on the page's stack.
        fileprivate func debugAutoOpenChat(push: @escaping (SessionSummary) -> Void) async {
            let arguments = ProcessInfo.processInfo.arguments
            let runningFirst = arguments.contains("-TOMATO_OPEN_CHAT")
            let idleFirst = arguments.contains("-TOMATO_OPEN_CHAT_IDLE")
            let named = Self.argumentValue("-TOMATO_OPEN_SESSION")
            guard runningFirst || idleFirst || named != nil else { return }
            // A named Session may sit behind a list page still on its way; an
            // unnamed one waits only for the first rows.
            var candidates = SessionListGroups.candidates(model.sessions)
            for _ in 0 ..< 40 {
                let ready = named.map { id in candidates.contains { $0.sessionId == id } }
                    ?? !listing.groups.visible.isEmpty
                if ready {
                    break
                }
                guard !Task.isCancelled else { return }
                try? await Task.sleep(nanoseconds: 500_000_000)
                candidates = SessionListGroups.candidates(model.sessions)
            }
            guard !Task.isCancelled else { return }
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            let target = named.map { id in candidates.first { $0.sessionId == id } }
                ?? (runningFirst ? (candidates.first(where: \.running) ?? candidates.first) : candidates.first(where: { !$0.running }))
            guard let target else { return }
            AppLog.info(.ui, "调试：打开会话 \(target.sessionId.prefix(8))", detail: target.displayTitle)
            push(target)
        }
    #endif
}

// MARK: - Content

extension SessionListView {
    /// Full folder paths the Host already knows, for the new-Session chooser.
    /// - Parameter sessions: the list as last read or changed.
    /// - Returns: each folder once, in the order the Host listed it.
    private func folders(in sessions: [SessionSummary]) -> [String] {
        var seen = Set<String>()
        return sessions
            .compactMap(\.cwd)
            .filter { seen.insert($0).inserted }
    }
}

/// The Session page with its own navigation stack.
///
/// Everything that changes while the reader watches — the search text, an open
/// folder, a pushed conversation — lives here, so a group that moves does not
/// reset the page's navigation.
struct SessionListContent: View {
    @EnvironmentObject private var model: AppModel
    @ObservedObject var listing: SessionListModel
    let open: (SessionSummary) -> Void
    let folders: [String]
    @Binding var query: String
    /// Debug-only one-shot, passed in rather than held, so the root keeps the
    /// list it looks at.
    /// Opens one conversation on this page's stack; a debug launch names which.
    let debugOpen: (@escaping (SessionSummary) -> Void) async -> Void
    @State private var debugStarted = false

    @State private var path = NavigationPath()
    /// The row a tap last pushed, so a second tap inside the push animation
    /// cannot append the same destination twice.
    @State private var lastOpen: (id: String, at: Date)?
    @FocusState private var searchFocused: Bool
    @State private var renaming: SessionSummary?
    @State private var draftTitle = ""
    @State private var openedSessionId: String?
    @State private var showingNewSession = false
    /// Folders the reader closed.
    ///
    /// View state, persisted separately: a header's tap flips these rows in the
    /// same update, and the stored value only decides the next launch. The list
    /// opens with the folders the reader left closed.
    @State private var collapsedFolders = Self.storedCollapsedFolders()

    /// Whether the finished list shows its expanded window. The fold starts
    /// closed on every launch: three rows are the readable default, and the
    /// header's control opens the ten it holds.
    @State private var finishedExpanded = false

    var body: some View {
        let _ = RenderProbe.count("SessionListContent.body")
        NavigationStack(path: $path) {
            content
                .background(TomatoSurface.page)
                // No page title: the search field and the rows are the page.
                .navigationTitle("")
                .navigationBarTitleDisplayMode(.inline)
                // The iOS 26 glass toolbar reads this mode when the list scrolls;
                // without it the title could outgrow the bar and draw over the
                // first rows, the way a stale "进行中" did.
                .toolbarTitleDisplayMode(.inline)
                // The list's own page head carries the actions, so the empty
                // system bar stays hidden; pushed ChatView keeps its own bar.
                .toolbar(.hidden, for: .navigationBar)
                .tomatoFloatingTabs()
                .navigationDestination(for: SessionSummary.self) { summary in
                    ChatView(summary: summary, preloaded: model.previews.page(for: summary.sessionId) ?? [], model: model)
                }
                .navigationDestination(for: RunningSessionsRoute.self) { _ in
                    RunningSessionsView(onOpen: openSession)
                }
                .onChange(of: query) { _, text in
                    listing.search(text)
                }
                // Debug-only: the launch argument opens one conversation once.
                .task {
                    guard !debugStarted else { return }
                    debugStarted = true
                    await debugOpen { summary in
                        open(summary)
                        path.append(summary)
                    }
                }
                .sheet(isPresented: Binding(
                    get: { renaming != nil },
                    set: {
                        if !$0 {
                            renaming = nil
                        }
                    }
                )) {
                    RenameSessionSheet(title: $draftTitle) {
                        if let target = renaming {
                            let title = draftTitle
                            renaming = nil
                            Task { await model.rename(target, to: title) }
                        }
                    }
                    .tomatoSheet([.height(260)])
                }
                .navigationDestination(isPresented: Binding(
                    get: { openedSessionId != nil },
                    set: {
                        if !$0 {
                            openedSessionId = nil
                        }
                    }
                )) {
                    if let openedSessionId {
                        ChatView(sessionId: openedSessionId, title: "新会话", model: model)
                    }
                }
                .sheet(isPresented: $showingNewSession) {
                    NewSessionSheet(folders: folders, isBusy: model.isCreatingSession) { cwd in
                        Task {
                            if let created = await model.createSession(cwd: cwd) {
                                showingNewSession = false
                                openedSessionId = created
                            }
                        }
                    }
                    .tomatoSheet()
                }
        }
    }
}

// MARK: - Content

extension SessionListContent {
    @ViewBuilder
    private var content: some View {
        if let error = model.sessionsError, model.sessions.isEmpty {
            ScrollView {
                ErrorBanner(message: error) {
                    Task { await model.refreshSessions(force: true) }
                }
                .padding(20)
            }
        } else if listing.groups == .empty, listing.total == 0, !model.isLoadingSessions {
            ScrollView {
                DemoEmpty(
                    icon: "sparkles",
                    title: "还没有会话",
                    desc: "Mac 上的 agent 会在这个会话里执行任务。"
                )
                .padding(.top, 40)
            }
            .tomatoScrollEdge()
        } else if listing.groups.visible.isEmpty, !model.isLoadingSessions {
            ScrollView {
                DemoEmpty(
                    icon: "magnifyingglass",
                    title: "没有匹配的会话",
                    desc: "换个关键词，或清空搜索。"
                )
                .padding(.top, 40)
            }
            .tomatoScrollEdge()
        } else {
            VStack(spacing: 0) {
                // A read that failed leaves the rows it replaced on screen, and a
                // row that stopped updating reads as a finished turn. Name the
                // failure instead of letting the states look current.
                if let warning = model.staleSessionsWarning {
                    ErrorBanner(message: warning) {
                        Task { await model.refreshSessions(force: true) }
                    }
                    .padding(.horizontal, 18)
                    .padding(.bottom, 8)
                }
                ScrollViewReader { proxy in
                    List {
                        header
                        searchField
                        // Each group observes the groups itself, so a change in
                        // one of them does not rebuild the others' rows.
                        SessionRunningSection(
                            listing: listing,
                            open: openSession,
                            renaming: $renaming,
                            draftTitle: $draftTitle,
                            previews: model.previews
                        )
                        // The finished list sits directly below the running group,
                        // so a conversation that just ended stays in reach; the
                        // project folders keep the rest of the history.
                        SessionRecentSection(
                            listing: listing,
                            open: openSession,
                            expanded: finishedExpanded,
                            onToggle: {
                                withAnimation(.smooth(duration: 0.2)) {
                                    finishedExpanded.toggle()
                                }
                            },
                            renaming: $renaming,
                            draftTitle: $draftTitle
                        )
                        SessionFolderSections(
                            listing: listing,
                            query: query,
                            collapsed: $collapsedFolders,
                            open: openSession,
                            renaming: $renaming,
                            draftTitle: $draftTitle,
                            previews: model.previews
                        )
                    }
                    .listStyle(.plain)
                    .accessibilityIdentifier("session.list")
                    .scrollContentBackground(.hidden)
                    .scrollDismissesKeyboard(.immediately)
                    .simultaneousGesture(
                        DragGesture(minimumDistance: 12).onChanged { value in
                            if value.translation.height > 12 {
                                searchFocused = false
                            }
                        }
                    )
                    .onTapGesture {
                        searchFocused = false
                    }
                    // The floating control sits over the list's last rows; this
                    // margin lets them scroll clear of it.
                    .contentMargins(.bottom, 76, for: .scrollContent)
                    .tomatoScrollEdge()
                    // Debug-only: the helper compiles out of a release build.
                    #if DEBUG
                        .task { await autoscrollIfAsked(proxy) }
                    #endif
                }
            }
        }
    }

    /// demo .page-head: the header row, which owns the two counts that move
    /// with the groups.
    private var header: some View {
        SessionHead(
            listing: listing,
            opened: { model.tab = .phoneAgent },
            newSession: { showingNewSession = true }
        )
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 14, leading: 18, bottom: 0, trailing: 18))
        .accessibilityIdentifier("session.header")
    }

    /// demo .search, margin-top 12.
    private var searchField: some View {
        DemoSearch(text: $query, placeholder: "搜索会话或项目", focused: $searchFocused)
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: 12, leading: 18, bottom: 4, trailing: 18))
    }

    /// Open one conversation on this page's own navigation stack.
    private func openSession(_ summary: SessionSummary) {
        let now = Date()
        if let lastOpen, lastOpen.id == summary.sessionId, now.timeIntervalSince(lastOpen.at) < 0.6 {
            return
        }
        lastOpen = (summary.sessionId, now)
        searchFocused = false
        AppLog.mark("打开 \(summary.sessionId.prefix(8))")
        AppLog.info(
            .ui,
            "打开会话 \(summary.sessionId.prefix(8))",
            detail: "\(summary.displayTitle) · 运行中 \(summary.running)"
        )
        open(summary)
        path.append(summary)
    }

    /// Expansion state for one folder. A search always lists its matches, so a
    /// folder closed earlier cannot hide the result the reader is looking for.
    /// - Parameters:
    ///   - folder: the folder row being drawn.
    ///   - query: the search text on screen.
    /// - Returns: whether its conversations are drawn.
    fileprivate static func isExpanded(
        _ folder: SessionFolder,
        query: String,
        collapsed: Set<String>,
        newestFolderId: String?,
        hasPreference: Bool
    ) -> Bool {
        #if DEBUG
            // A load run can force every folder closed, so the list measures the
            // realistic collapsed state rather than six thousand expanded rows.
            if query.isEmpty, ProcessInfo.processInfo.arguments.contains("-TOMATO_COLLAPSE_ALL") {
                return false
            }
        #endif
        guard query.isEmpty else { return true }
        // Before the reader expresses a preference, only the newest folder is
        // open: rendering every folder's rows at once is what made a six
        // thousand row list re-lay on every refresh.
        guard hasPreference else { return folder.id == newestFolderId }
        return !collapsed.contains(folder.id)
    }

    /// Whether the reader has ever opened or closed a folder by hand.
    fileprivate static var hasCollapsePreference: Bool {
        UserDefaults.standard.string(forKey: collapsedFoldersKey) != nil
    }

    /// Where the reader's closed folders are remembered between launches.
    fileprivate static let collapsedFoldersKey = "sessions.collapsedFolders"

    fileprivate static func storedCollapsedFolders() -> Set<String> {
        guard let text = UserDefaults.standard.string(forKey: collapsedFoldersKey),
              let data = text.data(using: .utf8),
              let list = try? JSONDecoder().decode([String].self, from: data)
        else { return [] }
        return Set(list)
    }

    fileprivate static func storeCollapsedFolders(_ folders: Set<String>) {
        guard let data = try? JSONEncoder().encode(Array(folders).sorted()),
              let text = String(data: data, encoding: .utf8)
        else { return }
        UserDefaults.standard.set(text, forKey: collapsedFoldersKey)
    }

    #if DEBUG
        /// Drive the list without XCUITest, so the frame log measures the app's
        /// own scrolling instead of the test runner's accessibility snapshots.
        /// Present only with `-TOMATO_AUTOSCROLL`.
        /// - Parameter proxy: the list's scroll proxy.
        private func autoscrollIfAsked(_ proxy: ScrollViewProxy) async {
            guard ProcessInfo.processInfo.arguments.contains("-TOMATO_AUTOSCROLL") else { return }

            // The list mounts before the first read lands, so wait for rows
            // instead of returning against an empty folder list.
            var ids: [String] = []
            for _ in 0 ..< 25 {
                ids = listing.groups.folders.flatMap(\.items).map(\.sessionId)
                if ids.count > 1 {
                    break
                }
                try? await Task.sleep(nanoseconds: 200_000_000)
            }
            guard ids.count > 1 else { return }

            AppLog.mark("自动滚动")
            // Let the first frame land before the animation starts.
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            for _ in 0 ..< 3 {
                for id in ids {
                    withAnimation(.linear(duration: 0.35)) {
                        proxy.scrollTo(id, anchor: .top)
                    }
                    try? await Task.sleep(nanoseconds: 450_000_000)
                }
                for id in ids.reversed() {
                    withAnimation(.linear(duration: 0.35)) {
                        proxy.scrollTo(id, anchor: .top)
                    }
                    try? await Task.sleep(nanoseconds: 450_000_000)
                }
            }
            AppLog.info(.ui, "自动滚动结束", detail: "\(ids.count) 行 × 6 趟")
        }
    #endif
}

// MARK: - Groups

/// demo .page-head: medal + title + sub + chips, with the Phone icon-btn on the
/// right.
///
/// The running and folder chips move with the groups, so this header observes
/// them; the subtrees around it in the list never are. The token chip is read
/// from the listing's own projection.
private struct SessionHead: View {
    @ObservedObject var listing: SessionListModel
    let opened: () -> Void
    let newSession: () -> Void

    @EnvironmentObject private var model: AppModel

    var body: some View {
        let _ = RenderProbe.count("SessionHead.body")
        DemoPageHead(
            icon: "bubble.left",
            title: "会话",
            sub: "Mac 上正在跑和跑过的对话。",
            chips: [
                (TomatoBrand.solid, "进行中", "\(listing.groups.running.count)"),
                (nil, "项目", "\(listing.groups.folders.count)"),
                (nil, "累计", "\(SessionRowUsage.format(listing.totalTokens)) tok"),
            ]
        ) {
            HStack(spacing: 8) {
                Button(action: opened) {
                    Image(systemName: "sparkles")
                        .font(.system(size: 16, weight: .medium))
                        .foregroundStyle(TomatoInk.secondary)
                        .frame(width: 36, height: 36)
                        .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous)
                            .strokeBorder(TomatoLine.hairline, lineWidth: 1))
                }
                .buttonStyle(TomatoPressableStyle())
                .accessibilityLabel("Tomato Phone")

                Button(action: newSession) {
                    Group {
                        if model.isCreatingSession {
                            ProgressView()
                        } else {
                            Image(systemName: "square.and.pencil")
                        }
                    }
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(TomatoInk.secondary)
                    .frame(width: 36, height: 36)
                    .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous)
                        .strokeBorder(TomatoLine.hairline, lineWidth: 1))
                }
                .disabled(model.isCreatingSession || model.hub == nil)
                .buttonStyle(TomatoPressableStyle())
                .accessibilityLabel("新建会话")
            }
        }
    }
}

/// The running group.
///
/// The group and its rows come from the listing's own projection, and a slice
/// the listing did not change is passed on unchanged — the same value, not a
/// copy — so a row whose work did not move is not evaluated again.
private struct SessionRunningSection: View {
    @ObservedObject var listing: SessionListModel
    let open: (SessionSummary) -> Void
    @Binding var renaming: SessionSummary?
    @Binding var draftTitle: String
    let previews: SessionPreviewCache

    var body: some View {
        let _ = RenderProbe.count("SessionRunningSection.body")
        let running = listing.runningRows
        if let running {
            ForEach(running.items) { summary in
                SessionRow(
                    summary: summary,
                    wash: true,
                    open: open,
                    renaming: $renaming,
                    draftTitle: $draftTitle,
                    prefetch: listing.prefetchPage,
                    previews: previews
                )
                .equatable()
                .id(summary.sessionId)
            }
        }
    }
}

/// One project folder and the conversations the reader left open.
private struct SessionFolderRow: View, Equatable {
    let folder: SessionFolder
    let expanded: Bool
    let open: (SessionSummary) -> Void
    let onToggle: () -> Void
    let prefetch: (SessionSummary) async -> Void
    @Binding var renaming: SessionSummary?
    @Binding var draftTitle: String
    let previews: SessionPreviewCache

    /// A folder whose rows and fold did not change keeps its drawn subtree; the
    /// closures and bindings are stable handles, not content.
    static func == (lhs: SessionFolderRow, rhs: SessionFolderRow) -> Bool {
        lhs.expanded == rhs.expanded && lhs.folder.sameContent(as: rhs.folder)
    }

    var body: some View {
        let _ = RenderProbe.count("SessionFolderRow.body")
        // The folder is the first level and its conversations the second, which
        // is how the Host files them: a Session owns one working directory.
        Button(action: onToggle) {
            DemoGroup(icon: "folder", title: folder.title, count: folder.items.count)
        }
        .buttonStyle(.plain)
        .groupRow
        .accessibilityIdentifier("session.folder.\(folder.id)")
        if expanded {
            ForEach(folder.items) { summary in
                SessionRow(
                    summary: summary,
                    open: open,
                    renaming: $renaming,
                    draftTitle: $draftTitle,
                    prefetch: prefetch,
                    previews: previews
                )
                .equatable()
                .id(summary.sessionId)
                // A fold fades the rows in place; the List's default move
                // transition slid them across the header mid-fold.
                .transition(.opacity)
            }
        }
    }
}

/// Every project folder, each with its own slice of rows.
private struct SessionFolderSections: View {
    @ObservedObject var listing: SessionListModel
    let query: String
    @Binding var collapsed: Set<String>
    let open: (SessionSummary) -> Void
    @Binding var renaming: SessionSummary?
    @Binding var draftTitle: String
    let previews: SessionPreviewCache

    var body: some View {
        let _ = RenderProbe.count("SessionFolderSections.body")
        ForEach(listing.folderSections) { section in
            SessionFolderRow(
                folder: section.folder,
                expanded: SessionListContent.isExpanded(
                    section.folder,
                    query: query,
                    collapsed: collapsed,
                    newestFolderId: listing.groups.folders.first?.id,
                    hasPreference: SessionListContent.hasCollapsePreference
                ),
                open: open,
                onToggle: { toggle(section.folder) },
                prefetch: listing.prefetchPage,
                renaming: $renaming,
                draftTitle: $draftTitle,
                previews: previews
            )
            .equatable()
        }
    }

    /// Open or close one folder with a short, critically damped fold: the rows
    /// fade in place (their own transition) while the list settles, so nothing
    /// overshoots or slides across the header.
    /// - Parameter folder: folder whose header was tapped.
    private func toggle(_ folder: SessionFolder) {
        // The first manual toggle adopts the default-collapsed layout as the
        // stored preference, so it does not suddenly open every other folder.
        var next = SessionListContent.hasCollapsePreference
            ? collapsed
            : Set(listing.groups.folders.map(\.id).filter { $0 != listing.groups.folders.first?.id })
        if next.contains(folder.id) {
            next.remove(folder.id)
        } else {
            next.insert(folder.id)
        }
        withAnimation(.smooth(duration: 0.2)) {
            collapsed = next
        }
        SessionListContent.storeCollapsedFolders(next)
    }
}

/// The short shelf of finished conversations.
private struct SessionRecentSection: View {
    @ObservedObject var listing: SessionListModel
    let open: (SessionSummary) -> Void
    /// Whether the finished list shows its expanded window.
    let expanded: Bool
    /// The header's fold control.
    let onToggle: () -> Void
    @Binding var renaming: SessionSummary?
    @Binding var draftTitle: String

    /// The rows this section draws: the folded window, or the expanded one.
    private var shown: [SessionSummary] {
        let limit = expanded
            ? SessionListGroups.recentExpandedLimit
            : SessionListGroups.recentCollapsedLimit
        return Array((listing.recentRows?.items ?? []).prefix(limit))
    }

    var body: some View {
        let _ = RenderProbe.count("SessionRecentSection.body")
        if let recent = listing.recentRows {
            finishedHeader(total: recent.items.count)
                .groupRow
            ForEach(shown) { summary in
                SessionPlainRow(
                    summary: summary,
                    open: open,
                    renaming: $renaming,
                    draftTitle: $draftTitle,
                    prefetch: listing.prefetchPage
                )
                .equatable()
                .id("recent-\(summary.sessionId)")
                .transition(.opacity)
            }
        }
    }

    /// The finished list's head: the demo group line, plus the fold control that
    /// says how many rows the window currently holds.
    /// - Parameter total: how many finished conversations the section holds.
    /// - Returns: the tappable header row.
    private func finishedHeader(total: Int) -> some View {
        Button(action: onToggle) {
            HStack(spacing: 8) {
                Text("已完成")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(TomatoInk.secondary)
                Spacer(minLength: 8)
                Text("\(shown.count)/\(total)")
                    .font(.caption.weight(.semibold).monospacedDigit())
                    .foregroundStyle(TomatoInk.tertiary)
                if total > SessionListGroups.recentCollapsedLimit {
                    Text(expanded ? "收起" : "查看更多")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(TomatoBrand.solid)
                    Image(systemName: expanded ? "chevron.up" : "chevron.down")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(TomatoBrand.solid)
                }
            }
            .padding(.horizontal, 18)
            .padding(.top, 18)
            .padding(.bottom, 8)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("session.finished.toggle")
        .accessibilityLabel(expanded ? "已完成，收起" : "已完成，查看更多")
        .accessibilityValue("\(shown.count) 条，共 \(total) 条")
    }
}

/// One conversation card row.
///
/// A row is its own view so a change to another row does not evaluate this one:
/// its inputs are the summary it draws and the two bindings it writes, and the
/// model is read inside the few callbacks that need it.
///
/// A plain button pushes the row itself, so the journal entry and the navigation
/// are one action; a gesture layered on a `NavigationLink` competes with the
/// link's own tap and swallows it.
private struct SessionRow: View, Equatable {
    let summary: SessionSummary
    var wash = false
    let open: (SessionSummary) -> Void
    @Binding var renaming: SessionSummary?
    @Binding var draftTitle: String
    /// Warms this row's page, so a history conversation opens on its messages.
    let prefetch: (SessionSummary) async -> Void
    /// The page cache the micro reads. A plain reference, not an environment
    /// object: subscribing to `AppModel` here would re-evaluate every row on
    /// every app publish and defeat the equatable skip.
    let previews: SessionPreviewCache

    /// A row whose drawn content did not change keeps its subtree; the closures
    /// and bindings are stable handles, not content.
    static func == (lhs: SessionRow, rhs: SessionRow) -> Bool {
        lhs.wash == rhs.wash && lhs.summary.sameListContent(as: rhs.summary)
    }

    var body: some View {
        let _ = RenderProbe.count("SessionRow.body")
        DemoRow(
            icon: "bubble.left",
            neutral: !wash,
            wash: wash,
            title: summary.displayTitle,
            desc: summary.rowPreview,
            micro: microText,
            trailing: {
                if wash {
                    DemoPill(text: "进行中", state: .run, icon: DemoPillState.run.demoIcon)
                } else {
                    Text(relativeTime(summary.updatedAt))
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(TomatoInk.tertiary)
                }
            },
            action: { open(summary) }
        )
        .accessibilityIdentifier("session.row.\(summary.sessionId)")
        // A row that scrolls into view warms its own page; the cache bounds how
        // many pages stay warm, so this cannot grow without limit.
        .task { await prefetch(summary) }
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 4, leading: 18, bottom: 4, trailing: 18))
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button {
                draftTitle = summary.displayTitle
                renaming = summary
            } label: {
                Label("重命名", systemImage: "pencil")
            }
            .tint(TomatoToken.brandPrimary)
        }
        .contextMenu {
            if let preview = summary.rowPreview, !preview.isEmpty {
                Button {
                    UIPasteboard.general.string = preview
                } label: {
                    Label("复制消息", systemImage: "doc.on.doc")
                }
            }
            Button {
                draftTitle = summary.displayTitle
                renaming = summary
            } label: {
                Label("重命名", systemImage: "pencil")
            }
        }
    }

    /// demo row micro: `<tok> tok`; omitted when the Session reported no usage.
    private var microText: String? {
        let tok = SessionRowUsage.tokens(of: summary, page: previews.page(for: summary.sessionId))
        guard tok > 0 else { return nil }
        return "\(SessionRowUsage.format(tok)) tok"
    }
}

/// demo .plain: borderless completed history line with a checkmark glyph.
private struct SessionPlainRow: View, Equatable {
    let summary: SessionSummary
    let open: (SessionSummary) -> Void
    @Binding var renaming: SessionSummary?
    @Binding var draftTitle: String
    let prefetch: (SessionSummary) async -> Void

    static func == (lhs: SessionPlainRow, rhs: SessionPlainRow) -> Bool {
        lhs.summary.sameListContent(as: rhs.summary)
    }

    var body: some View {
        let _ = RenderProbe.count("SessionPlainRow.body")
        DemoPlain(
            icon: "checkmark",
            title: summary.displayTitle,
            desc: summary.rowPreview,
            when: relativeTime(summary.updatedAt),
            action: { open(summary) }
        )
        .accessibilityIdentifier("session.recent.\(summary.sessionId)")
        .task { await prefetch(summary) }
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
        .listRowInsets(EdgeInsets(top: 0, leading: 14, bottom: 0, trailing: 14))
        .contextMenu {
            if let preview = summary.rowPreview, !preview.isEmpty {
                Button {
                    UIPasteboard.general.string = preview
                } label: {
                    Label("复制消息", systemImage: "doc.on.doc")
                }
            }
            Button {
                draftTitle = summary.displayTitle
                renaming = summary
            } label: {
                Label("重命名", systemImage: "pencil")
            }
        }
    }
}

// MARK: - Navigation

extension SessionListView {
    /// Open one conversation: remember it in the journal. The push belongs to
    /// the page's own stack, which `SessionListContent` owns.
    /// - Parameter summary: the row the reader tapped.
    private func open(_ summary: SessionSummary) {
        model.noteOpened(summary)
    }
}

// MARK: - Deep links

extension SessionListView {
    /// Open the Session a deep link named on the page's stack, refreshing once
    /// when the row is cold.
    /// - Parameters:
    ///   - opened: the page's push, so the row lands on its stack.
    ///   - listing: the groups of the list the reader will see.
    private func pendingOpen(opened: @escaping (SessionSummary) -> Void, listing: SessionListModel) async {
        guard let id = model.pendingSessionId else { return }
        if !model.sessions.contains(where: { $0.sessionId == id }) {
            await model.refreshSessions(force: true)
        }
        model.clearPendingSession()
        if id == "latest", let newest = listing.groups.visible.first(where: { $0.origin != "subagent" }) {
            opened(newest)
            return
        }
        // `new` always creates a cold Session, so no writer handle can be held.
        if id == "new" {
            _ = await model.createSession()
            return
        }
        // `recent` needs a Session the Host is not already writing: its Agent
        // holds the write handle for the one executing right now
        // (`session/writer-held`). A fresh Session is the fallback.
        if id == "recent" {
            if let idle = listing.groups.visible.first(where: { $0.origin != "subagent" && !$0.running && !$0.blank }) {
                opened(idle)
            } else {
                _ = await model.createSession()
            }
            return
        }
        guard let summary = model.sessions.first(where: { $0.sessionId == id }) else {
            // A list that never arrived already explains itself; blaming the
            // link would send the reader looking for the wrong problem.
            if model.sessionsError == nil {
                model.sessionsError = "链接指向的会话不在列表里：\(id)"
            }
            AppLog.warning(.session, "深链指向的会话不存在", detail: "\(id.prefix(8))")
            return
        }
        guard !summary.isRobotRun else {
            model.sessionsError = "「\(summary.displayTitle)」是智能体的运行记录，请在「智能体」页按机器人查看。"
            return
        }
        opened(summary)
    }
}

// MARK: - Row layout helpers

private extension View {
    /// A group header row: DemoGroup supplies its own horizontal padding and
    /// the top/bottom rhythm, so the List inset adds nothing.
    var groupRow: some View {
        listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
            .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
    }
}

/// New-Session chooser: pick a folder the Host already knows, or type a path.
private struct NewSessionSheet: View {
    let folders: [String]
    let isBusy: Bool
    let onCreate: (String?) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var selected: String?
    @State private var manual = ""
    @FocusState private var pathFocused: Bool

    private var effective: String? {
        let typed = manual.trimmingCharacters(in: .whitespacesAndNewlines)
        return typed.isEmpty ? selected : typed
    }

    var body: some View {
        VStack(spacing: 0) {
            SheetHeader(title: "新建会话", caption: "会话在一个文件夹里运行；同一个文件夹的会话会归到一起。", onClose: { dismiss() })
            List {
                Section {
                    ForEach(folders, id: \.self) { folder in
                        Button {
                            selected = selected == folder ? nil : folder
                            manual = ""
                        } label: {
                            HStack(spacing: 10) {
                                Image(systemName: "folder")
                                    .foregroundStyle(TomatoToken.brandPrimary)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(URL(fileURLWithPath: folder).lastPathComponent)
                                        .font(.callout)
                                        .foregroundStyle(TomatoToken.labelPrimary)
                                    Text(shortened(folder))
                                        .font(.caption2)
                                        .foregroundStyle(TomatoToken.labelCaption)
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                }
                                Spacer(minLength: 8)
                                if selected == folder {
                                    Image(systemName: "checkmark.circle.fill")
                                        .foregroundStyle(TomatoToken.brandPrimary)
                                }
                            }
                        }
                        .buttonStyle(TomatoPressableStyle())
                    }
                } header: {
                    Text("选择文件夹")
                }

                Section {
                    TextField("绝对路径，例如 /Users/you/work", text: $manual)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.footnote.monospaced())
                        .focused($pathFocused)
                        .onChange(of: manual) { _, value in
                            if !value.isEmpty {
                                selected = nil
                            }
                        }
                } header: {
                    Text("或手动输入")
                } footer: {
                    Text("目录必须在这台 Mac 上存在；Host 会拒绝不存在的路径。")
                }
            }
            .listStyle(.plain)
            // The 创建 button sits below the list where the keyboard lands, and
            // dragging the sheet down would destroy the typed path, so the list
            // itself and a keyboard accessory are the two ways to dismiss.
            .scrollDismissesKeyboard(.interactively)
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("完成") { pathFocused = false }
                }
            }
            .tomatoSheetContent()
            SheetPrimaryButton(title: "创建", isBusy: isBusy) {
                onCreate(effective)
            }
            .padding(.top, 8)
            .padding(.bottom, 16)
        }
    }

    /// Show the tail of a long path; the folder name is already the title.
    private func shortened(_ path: String) -> String {
        path.count <= 44 ? path : "…" + path.suffix(42)
    }
}

/// One field and a save action, styled like every other sheet.
private struct RenameSessionSheet: View {
    @Binding var title: String
    let onSave: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SheetHeader(title: "重命名会话", caption: "只改显示名；Host 的会话 id 不变。", onClose: { dismiss() })
            TextField("标题", text: $title)
                .font(.body)
                .padding(.horizontal, 14)
                .frame(height: 46)
                .background(TomatoSurface.variant, in: RoundedRectangle(cornerRadius: TomatoRadius.md, style: .continuous))
                .padding(.horizontal, 20)
            Spacer(minLength: 0)
            SheetPrimaryButton(
                title: "保存",
                isEnabled: !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ) {
                dismiss()
                onSave()
            }
            .padding(.bottom, 22)
        }
        .background(TomatoSurface.page)
    }
}
