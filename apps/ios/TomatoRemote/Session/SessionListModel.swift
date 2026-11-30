//
//  SessionListModel.swift
//  Tomato Remote
//
//  The Session list, grouped once for the screen that draws it.
//
//  The page holds the list as one big array, and every forwarded change used to
//  re-run the filters, the sort, and the project bucketing from inside the
//  screen's body. The projection here folds each change into only the rows it
//  names, publishes the groups only when their content actually changes, and
//  regroups the whole list off the main thread when the order has to move.
//

import Foundation

/// One project folder of finished conversations.
struct SessionFolder: Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let path: String?
    let items: [SessionSummary]
    let latest: Double

    /// Whether two folders draw the same header and rows, compared without the
    /// deep projection equality the list's hot path cannot afford.
    /// - Parameter other: the folder to compare against.
    /// - Returns: true when the folder would draw unchanged.
    func sameContent(as other: SessionFolder) -> Bool {
        id == other.id
            && title == other.title
            && latest == other.latest
            && SessionSummary.sameListRows(items, other.items)
    }
}

/// What the session list draws: the running group, the project folders, and the
/// finished conversations listed below them.
struct SessionListGroups: Equatable, Sendable {
    /// Conversations executing a turn right now, newest first.
    let running: [SessionSummary]
    /// Finished conversations under their working directory, folders ordered
    /// by their most recent activity.
    let folders: [SessionFolder]
    /// The newest finished conversations, top `recentExpandedLimit`. The page
    /// draws the first `recentCollapsedLimit` until the reader expands it.
    let recent: [SessionSummary]

    static let empty = SessionListGroups(running: [], folders: [], recent: [])

    /// Finished conversations the section draws while folded.
    static let recentCollapsedLimit = 3

    /// Finished conversations it draws once the reader expands it.
    static let recentExpandedLimit = 10

    /// Every row the page draws, in the order it draws them: the running group,
    /// the finished list, then each folder's rows.
    var visible: [SessionSummary] {
        running + recent + folders.flatMap(\.items)
    }

    /// Whether two groupings draw the same page, compared with the list's cheap
    /// row equality instead of the deep synthesized one.
    /// - Parameter other: the grouping to compare against.
    /// - Returns: true when the page would draw unchanged.
    func sameContent(as other: SessionListGroups) -> Bool {
        guard SessionSummary.sameListRows(running, other.running),
              SessionSummary.sameListRows(recent, other.recent),
              folders.count == other.folders.count
        else { return false }
        for (a, b) in zip(folders, other.folders) where !a.sameContent(as: b) {
            return false
        }
        return true
    }

    /// Rows a conversation can be opened from.
    ///
    /// Subagent children are served through their parent's durable address, so
    /// opening one fails; robot-run Sessions belong to 智能体, where their run
    /// control lives. Neither belongs on this page.
    /// - Parameter sessions: every row the Host listed.
    /// - Returns: the page's candidates, newest first.
    static func candidates(_ sessions: [SessionSummary]) -> [SessionSummary] {
        sessions
            .filter { !$0.isSubagent && !$0.isRobotRun }
            .sorted {
                $0.updatedAt == $1.updatedAt
                    ? $0.sessionId > $1.sessionId
                    : $0.updatedAt > $1.updatedAt
            }
    }

    /// Fold candidates into the running group, the folders, and the shelf.
    /// - Parameters:
    ///   - rows: the page's candidates, in the order the groups order them.
    ///   - query: the search text, already trimmed; empty lists everything.
    /// - Returns: the groups the screen draws.
    static func grouped(_ rows: [SessionSummary], query: String) -> SessionListGroups {
        let needle = query.lowercased()
        let filtered = needle.isEmpty
            ? rows
            : rows.filter {
                $0.displayTitle.lowercased().contains(needle)
                    || ($0.cwd ?? "").lowercased().contains(needle)
            }
        let running = filtered.filter(\.running)
        var buckets: [String: [SessionSummary]] = [:]
        for summary in filtered where !summary.running {
            buckets[summary.cwd ?? "", default: []].append(summary)
        }
        let folders = buckets.map { path, items in
            SessionFolder(
                id: path.isEmpty ? "unfiled" : path,
                title: path.isEmpty ? "未归入文件夹" : URL(fileURLWithPath: path).lastPathComponent,
                path: path.isEmpty ? nil : path,
                items: items,
                latest: items.first?.updatedAt ?? 0
            )
        }
        .sorted { $0.latest > $1.latest }
        // The finished section is not narrowed by the search query, the same way
        // the demo keeps it fixed. It holds enough rows for the expanded fold,
        // so opening it is a draw, not a read.
        let recent = Array(rows.filter { !$0.running && !$0.blank }.prefix(recentExpandedLimit))
        return SessionListGroups(running: running, folders: folders, recent: recent)
    }

    /// Fold one change into the groups already on screen.
    ///
    /// Only the rows the change names are looked at again. A turn that starts
    /// or ends, a rename, or a new message moves rows whose order stays put, so
    /// the result usually keeps the folder order and republishes only the rows
    /// whose content differs. A row that carries a newer activity stamp takes
    /// its place ahead of the rows it outranks, so the order stays real without
    /// re-sorting the list. The shelf is the newest finished rows of the whole
    /// list, so it restarts from the changed rows and the rows it showed.
    /// - Parameters:
    ///   - before: the list the groups were folded from.
    ///   - after: the list after the change.
    ///   - groups: groups the list drew before the change.
    ///   - query: the search text the groups were built for.
    ///   - changed: identities the change named.
    /// - Returns: groups holding the changed rows, or nil when the change
    ///   adds or drops a row and the whole grouping has to be redone.
    static func folded(
        _ before: [SessionSummary],
        to after: [SessionSummary],
        from groups: SessionListGroups,
        query: String,
        changed: Set<String>
    ) -> SessionListGroups? {
        guard before.count == after.count else { return nil }
        let needle = query.lowercased()
        func takes(_ summary: SessionSummary, _ other: SessionSummary) -> Bool {
            summary.updatedAt == other.updatedAt
                ? summary.sessionId > other.sessionId
                : summary.updatedAt > other.updatedAt
        }
        func joining(_ summary: SessionSummary, into rows: [SessionSummary]) -> [SessionSummary] {
            var out = rows
            out.insert(summary, at: out.firstIndex { takes(summary, $0) } ?? out.endIndex)
            return out
        }
        func newest(_ rows: [SessionSummary]) -> [SessionSummary] {
            Array(rows.sorted(by: takes).prefix(recentExpandedLimit))
        }
        func visible(_ summary: SessionSummary) -> Bool {
            needle.isEmpty
                || summary.displayTitle.lowercased().contains(needle)
                || (summary.cwd ?? "").lowercased().contains(needle)
        }

        // The rows on screen with the named ones taken out. A folder the
        // change leaves empty is dropped from this pass and rebuilt below.
        var running = groups.running.filter { !changed.contains($0.sessionId) }
        var fromFolders = groups.folders.reduce(into: [String: [SessionSummary]]()) { out, folder in
            out[folder.path ?? ""] = folder.items.filter { !changed.contains($0.sessionId) }
        }
        var emptied = Set(fromFolders.filter(\.value.isEmpty).map(\.key))
        fromFolders = fromFolders.filter { !$0.value.isEmpty }
        let shelf = groups.recent.filter { !changed.contains($0.sessionId) }

        var named: [SessionSummary] = []
        for summary in after where changed.contains(summary.sessionId) {
            named.append(summary)
            guard visible(summary) else { continue }
            if summary.running {
                running = joining(summary, into: running)
            } else {
                let key = summary.cwd ?? ""
                fromFolders[key] = joining(summary, into: emptied.contains(key) ? [] : (fromFolders[key] ?? []))
                emptied.remove(key)
            }
        }
        guard emptied.isEmpty else { return nil }

        let folders = groups.folders.compactMap { folder -> SessionFolder? in
            guard let items = fromFolders[folder.path ?? ""], let first = items.first else { return nil }
            return SessionFolder(
                id: folder.id,
                title: folder.title,
                path: folder.path,
                items: items,
                latest: first.updatedAt
            )
        }
        // A folder the groups never held means the rows and the screen had
        // already drifted apart; only a regroup can say where it belongs.
        guard folders.count == fromFolders.count else { return nil }
        // A row the search hides keeps its shelf place, as it would after a
        // regroup, which does not narrow the shelf.
        let shelfRows = named.filter { !$0.running && !$0.blank && visible($0) }
        return SessionListGroups(running: running, folders: folders, recent: newest(shelf + shelfRows))
    }
}

/// Whether published groups hand each section a frozen slice instead of the
/// group's own array.
///
/// With `-TOMATO_LIST_ROWS` the sections receive plain copies, so one load can be
/// measured with and without the slice reuse. A launch argument, because it
/// decides how the list is drawn for the whole run.
enum RowSlicePolicy {
    /// Sections receive a slice reused while its rows are equal.
    static let reuse = !ProcessInfo.processInfo.arguments.contains("-TOMATO_LIST_ROWS")
}

/// A slice of rows a published group draws.
///
/// The listing hands each section the slice it drew last when the rows are the
/// same, so an unchanged group is the same value rather than an equal copy and
/// the section around it is not evaluated again.
struct RowSlice: Equatable, Sendable {
    /// The rows one section lists; `recent` calls them `items`.
    let items: [SessionSummary]
}

/// One project folder with its own slice of rows.
struct FolderSection: Identifiable, Equatable, Sendable {
    let folder: SessionFolder
    let rows: [SessionSummary]

    var id: String {
        folder.id
    }
}

/// The session list the page draws, and the only thing it republishes.
///
/// The page used to read `AppModel.sessions` from its body, so every forwarded
/// notification and every read rebuilt the filters, the sort, and the folders
/// before SwiftUI even started comparing rows. Here the grouping is computed
/// when the input changes, published only when it differs, and computed off the
/// main thread when it has to be redone from scratch.
@MainActor
final class SessionListModel: ObservableObject {
    @Published private(set) var groups = SessionListGroups.empty
    /// Row count the header reports, which does not depend on the grouping.
    @Published private(set) var total = 0
    /// Token total over every row, summed off the main thread.
    @Published private(set) var totalTokens = 0

    /// The list the current groups were folded from, in the Host's order.
    private var sessions: [SessionSummary] = []
    private var query = ""
    /// Latest raw input, applied by the throttle below.
    private var pendingInput: (sessions: [SessionSummary], query: String)?
    private var computeTask: Task<Void, Never>?
    private var computePending = false
    private var cancelToken = 0

    /// The slices last handed to each section, reused while the rows are equal.
    private var frozenRunning: RowSlice?
    private var frozenRecent: RowSlice?
    private var frozenFolders: [FolderSection]?
    private var prefetchClosure: ((SessionSummary) async -> Void)?

    /// How late a burst of updates is applied once.
    static let throttle: TimeInterval = 0.15
    /// Search input waits this long after the last keystroke.
    static let searchDebounce: TimeInterval = 0.2

    /// Apply a new list from any source.
    ///
    /// A change that names the rows it touched is folded into the groups on
    /// screen. A new list, a search, and a change that adds or drops a row wait
    /// for the throttle and are regrouped whole off the main thread.
    /// - Parameters:
    ///   - sessions: the newest list.
    ///   - query: the search text.
    ///   - changed: identities the newest change named, when it named any.
    /// - Returns: whether the input differed from what the groups held.
    @discardableResult
    func apply(_ sessions: [SessionSummary], query: String, changed: Set<String> = []) -> Bool {
        let unchanged = RenderProbe.measure("SessionListModel.compare", detail: "\(sessions.count) 行") {
            SessionSummary.sameListRows(sessions, self.sessions) && query == self.query
        }
        guard !unchanged else { return false }
        if !changed.isEmpty, query == self.query, pendingInput == nil, !self.sessions.isEmpty,
           let folded = RenderProbe.measure(
               "SessionListModel.fold",
               detail: "\(sessions.count) 行 · 变更 \(changed.count)",
               work: {
                   SessionListGroups.folded(
                       self.sessions,
                       to: sessions,
                       from: groups,
                       query: query,
                       changed: changed
                   )
               }
           )
        {
            self.sessions = sessions
            AppLog.debug(.ui, "会话列表折叠", detail: "\(changed.sorted().joined(separator: ",")) · 运行中 \(folded.running.count)")
            if !groups.sameContent(as: folded) {
                groups = folded
            }
        } else {
            AppLog.debug(.ui, "会话列表重分组（排队）", detail: "\(changed.sorted().joined(separator: ","))")
            schedule(sessions, query: query)
        }
        if total != sessions.count {
            total = sessions.count
        }
        return true
    }

    /// Apply a search change, waiting for the reader to stop typing.
    /// - Parameter query: the newest text in the field.
    func search(_ query: String) {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text != pendingInput?.query, text != self.query else { return }
        schedule(sessions, query: text)
    }

    /// Fold every pending input through one regroup, after a short wait.
    private func schedule(_ sessions: [SessionSummary], query: String) {
        pendingInput = (sessions, query)
        guard !computePending else { return }
        computePending = true
        let delay = query == self.query ? Self.throttle : Self.searchDebounce
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            guard let self else { return }
            computePending = false
            guard let input = pendingInput else { return }
            pendingInput = nil
            startCompute(input.sessions, query: input.query)
        }
    }

    /// Group off the main thread; the newest request wins.
    ///
    /// The rows are sorted and filtered there too, so the main thread only
    /// receives the finished groups and compares them once.
    /// - Parameters:
    ///   - sessions: list to group.
    ///   - query: search text to group it with.
    private func startCompute(_ sessions: [SessionSummary], query: String) {
        computeTask?.cancel()
        cancelToken += 1
        let token = cancelToken
        let started = CFAbsoluteTimeGetCurrent()
        self.sessions = sessions
        self.query = query
        computeTask = Task { @MainActor [weak self] in
            let result = await Task.detached(priority: .userInitiated) {
                RenderProbe.measure("SessionListModel.regroup", detail: "\(sessions.count) 行") {
                    let rows = SessionListGroups.candidates(sessions)
                    return (SessionListGroups.grouped(rows, query: query), SessionListModel.tokens(of: sessions))
                }
            }.value
            guard let self, token == cancelToken else { return }
            let groupsUnchanged = RenderProbe.measure("SessionListModel.compareGroups") {
                groups.sameContent(as: result.0)
            }
            if !groupsUnchanged {
                RenderProbe.measure("SessionListModel.publishGroups") {
                    groups = result.0
                }
            }
            if totalTokens != result.1 {
                totalTokens = result.1
            }
            AppLog.debug(
                .ui,
                "会话列表重分组",
                detail: "\(sessions.count) 行 · \(Int(((CFAbsoluteTimeGetCurrent() - started) * 1000).rounded())) ms"
            )
        }
    }

    /// Sum the list's tokens off the main thread, without regrouping.
    /// - Parameter sessions: list to sum.
    private func startSum(_ sessions: [SessionSummary]) {
        Task { @MainActor [weak self] in
            let sum = await Task.detached(priority: .utility) { SessionListModel.tokens(of: sessions) }.value
            guard let self, self.sessions.map(\.sessionId) == sessions.map(\.sessionId) else { return }
            if totalTokens != sum {
                totalTokens = sum
            }
        }
    }

    /// The rows the running group lists, unchanged when none of them moved.
    var runningRows: RowSlice? {
        guard !groups.running.isEmpty else { return nil }
        guard RowSlicePolicy.reuse else { return RowSlice(items: groups.running) }
        if let frozen = frozenRunning, SessionSummary.sameListRows(frozen.items, groups.running) {
            return frozen
        }
        let slice = RowSlice(items: groups.running)
        frozenRunning = slice
        return slice
    }

    /// The newest finished rows, unchanged when none of them moved.
    var recentRows: RowSlice? {
        guard !groups.recent.isEmpty else { return nil }
        guard RowSlicePolicy.reuse else { return RowSlice(items: groups.recent) }
        if let frozen = frozenRecent, SessionSummary.sameListRows(frozen.items, groups.recent) {
            return frozen
        }
        let slice = RowSlice(items: groups.recent)
        frozenRecent = slice
        return slice
    }

    /// Every folder, each row list unchanged when that folder's rows are.
    var folderSections: [FolderSection] {
        let folders = groups.folders
        guard RowSlicePolicy.reuse else {
            return folders.map { FolderSection(folder: $0, rows: $0.items) }
        }
        if let frozen = frozenFolders, frozen.count == folders.count,
           zip(frozen, folders).allSatisfy({ $0.folder.sameContent(as: $1) })
        {
            return frozen
        }
        // A folder that kept its rows keeps the slice it drew, so its section is
        // the same value even though the groups around it were replaced.
        var kept: [String: [SessionSummary]] = [:]
        for section in frozenFolders ?? [] {
            kept[section.id] = section.rows
        }
        let sections = folders.map { folder in
            FolderSection(folder: folder, rows: kept[folder.id] ?? folder.items)
        }
        frozenFolders = sections
        return sections
    }

    /// Warm one row's page.
    ///
    /// A row asks the listing rather than reading the app model, so its body has
    /// no environment dependency of its own; the page it warms is the app model's
    /// cache, and a page already warm or already travelling is skipped there.
    /// - Parameter summary: the row that scrolled into view.
    func prefetch(_ summary: SessionSummary) async {
        await prefetchPage(summary)
    }

    /// What a row's warm-up runs: the app model's own prefetch.
    var prefetchPage: (SessionSummary) async -> Void {
        get { prefetchClosure ?? { _ in } }
        set { prefetchClosure = newValue }
    }

    /// Tokens summed over every listed Session, for the page-head 累计 chip.
    /// - Parameter sessions: the list as last read or changed.
    /// - Returns: the sum of each row's projection, which is what the list
    ///   endpoint carries; a warm page only refines the rows it draws.
    nonisolated static func tokens(of sessions: [SessionSummary]) -> Int {
        sessions.reduce(0) { total, summary in total + SessionRowUsage.tokens(of: summary) }
    }
}
