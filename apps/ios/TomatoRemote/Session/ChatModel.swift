//
//  ChatModel.swift
//  Tomato Remote
//
//  One conversation: the history already read, the live follow stream, and the
//  rows both of them fold into.
//
//  Messages arrive three ways — a first page, an opening snapshot, and live
//  frames — and all of them describe the same ordered log. Folding appends only
//  what is new, so a long conversation does not cost a full rebuild per token.
//

import Foundation

/// Token facts folded for one turn, carried to the usage sheet's per-turn
/// table. The Host projects aggregate totals; this breakdown accumulates from
/// the same durable events the transcript folds.
struct TurnUsage: Equatable, Identifiable {
    let turnNumber: Int
    var input = 0
    var output = 0
    var cacheRead = 0
    var cacheWrite = 0
    var toolCalls = 0
    var startedAt: Double?
    var endedAt: Double?

    var id: String {
        "turn-\(turnNumber)"
    }

    /// Wall-clock span of the turn in seconds, once both ends landed.
    var seconds: Double? {
        guard let startedAt, let endedAt, endedAt >= startedAt else { return nil }
        return (endedAt - startedAt) / 1000
    }
}

// MARK: - Model

/// Reads one Session's history and live frames.
@MainActor
final class ChatModel: ObservableObject {
    /// Where a history page came from.
    enum HistorySource {
        /// The Host answered a read or a snapshot.
        case network
        /// This phone restored the page it had stored or warmed.
        case cache
    }

    /// Where the rendered window sits after a publish.
    enum WindowAnchor {
        /// The log grew at the bottom; follow it.
        case tail
        /// `added` rows landed above the window; pull the window up over them.
        case prepending(Int)
        /// The content changed in place; keep the window where it is.
        case keep
    }

    /// How the live stream currently stands. A dropped socket is a recovery
    /// state, not an error: the reader keeps the page and the composer.
    enum Link: Equatable {
        case connecting
        case live
        case retrying(attempt: Int)
        /// Attempts are spent, or the Host refused the stream for good.
        case offline(String?)

        var isLive: Bool {
            self == .live
        }
    }

    /// Reconnects before the reader is told the conversation stopped updating.
    private static let attemptsBeforeOffline = 10

    let sessionId: String

    /// Rows the transcript draws: the folded history plus any prompt this phone
    /// sent that the Host has not echoed back yet.
    @Published private(set) var rows: [ChatItem] = []
    /// The rows grouped for display: one turn's tool work folds under a single
    /// disclosure. Regrouped only over the drawn window on each publish, and
    /// each position the publish did not rewrite keeps the record it drew, so
    /// the transcript re-evaluates the rows a new event touched and nothing
    /// else. Recomputed here rather than in the view body, which used to
    /// regroup the whole transcript on every evaluation.
    @Published var transcript = TranscriptRecords.empty {
        didSet { shownEntries = transcript.entries.map(\.entry) }
    }

    /// The grouping drawn before the newest one, whose fold the new grouping
    /// carries over.
    private var shownEntries: [TranscriptEntry] = []
    #if DEBUG
        /// Rows the last grouping rebuilt from scratch; a publish that reused
        /// the whole closed prefix reports a small tail. Tests read this to
        /// tell prefix reuse from a full regroup.
        private(set) var debugRegroupedRows = 0
        /// Prompts appended to the transcript without regrouping its window.
        private(set) var debugAppendedPrompts = 0
    #endif
    /// Whether a publish reuses the records and the closed prefix it drew.
    /// `-TOMATO_TRANSCRIPT_COPY` turns both off, so one load can be measured
    /// with and without the reuse on the same device.
    private static let reuseRecords = !ProcessInfo.processInfo.arguments.contains("-TOMATO_TRANSCRIPT_COPY")
    /// Rows folded away above the rendered window. A long conversation keeps
    /// its newest `renderRows` rows on screen; older rows stay held, so asking
    /// for them is instant, but they cost nothing until asked for.
    @Published private(set) var hiddenRowCount = 0
    /// Rows the transcript renders at once. Three rows per message means this
    /// covers roughly two hundred messages above and below the viewport, which
    /// is further than one thumb scroll; everything older is one tap away.
    /// Rows laid out at once. Each row resolves gradients and lays out text, so
    /// the window is the render cost of a publish or a page; 240 rows (~80
    /// messages) is several screens beyond the viewport, and older rows stay
    /// one page away. A 600-row window made paging resolve enough gradients to
    /// block the main thread for seconds.
    private static let renderRows = 240
    /// First row index the transcript draws.
    private var windowStart = 0
    /// Folds the reader opened or closed by hand, by entry id.
    ///
    /// The grouping runs again on every publish, so a choice kept only in the
    /// published array was overwritten by the next frame — the capsule opened
    /// and snapped shut. The choice is recorded here and applied to every
    /// grouping of that entry.
    private var foldChoices: [String: Bool] = [:]
    /// The tool call still running, if any. The status pill reads this instead
    /// of scanning the rows on every body evaluation.
    @Published private(set) var runningTool: ToolDetail?
    @Published private(set) var streamingText = ""
    @Published private(set) var isRunning: Bool
    @Published private(set) var link: Link = .connecting
    @Published private(set) var state: SessionState
    /// Host milliseconds when the running turn opened, so the header can count
    /// without guessing from a local clock. Nil while no turn runs.
    @Published private(set) var turnStartedAt: Double?
    /// Whether a prompt has left this phone and the Host has not opened its turn
    /// yet. Distinguishes "sent, waiting for the Host" from "thinking".
    @Published private(set) var awaitingTurn = false
    /// How long the last settled turn took, in milliseconds.
    @Published private(set) var lastTurnDuration: Double?
    /// Why the last turn failed, in one line, for as long as no newer turn has
    /// started. A turn that ends in an error leaves no row of its own, so the
    /// status line is where the reader learns the turn did not finish.
    @Published private(set) var lastTurnFailure: String?
    @Published private(set) var usage = TokenTotals()
    /// Per-turn breakdown folded from the durable log, newest-independent
    /// order: first turn first. Read by the usage sheet's table.
    @Published private(set) var turnUsages: [TurnUsage] = []
    @Published private(set) var agentPreset: String?
    /// Model the next message uses, as the Host recorded it. Nil until the Host
    /// reports a choice; the deployment default stands in until then.
    @Published private(set) var modelSelection: ModelRoute?
    /// Whether a model switch is already on its way to the Host.
    @Published private(set) var isSwitchingModel = false
    /// Why the last switch failed. The model sheet shows it in place instead of
    /// the transcript's error banner, which belongs to the conversation itself.
    @Published var modelError: String?
    /// Directory this Session works in on the Mac, as the Host projects it.
    @Published private(set) var workingDirectory: String?
    /// Selectable permission presets the Host advertises for this Session.
    @Published private(set) var permissionOptions: [PermissionCatalogWire.Option] = []
    /// Preset the Host projects as the Session's current permission.
    @Published private(set) var currentPermission: String?
    /// Whether a permission switch is already on its way to the Host.
    @Published private(set) var isChangingPermission = false
    /// Why the last permission switch failed; the chip's menu shows it in place.
    @Published var permissionError: String?
    /// Photos this transcript draws, keyed by what the Host recorded. The rows
    /// carry references rather than pixels, so the fold stays cheap to replay.
    let photos = ChatImages()
    /// Files the Agent presented in this conversation, newest turn first.
    @Published private(set) var deliverables: [DeliveredFile] = []
    @Published private(set) var hasEarlier = false
    @Published private(set) var isLoadingEarlier = false
    /// Why the previous page refused to load, shown next to its control.
    @Published private(set) var earlierError: String?
    @Published private(set) var isLoadingInitial: Bool
    /// Whether the newest messages are still on their way.
    ///
    /// The transcript may already be showing a cached page, but a prompt sent
    /// before the newest history lands would be answered against a log this
    /// screen has not seen; the composer stays disabled until it has.
    @Published private(set) var isOpening = true
    @Published var errorMessage: String?

    private var hub: HubClient?
    private var streamTask: Task<Void, Never>?
    /// The per-second liveness check; present only while the screen is open.
    private var silenceTask: Task<Void, Never>?
    /// The opening deadline: ends an opening state whose frames never arrive.
    private var openingWatch: Task<Void, Never>?
    /// Distinguishes the current stream loop from one that is still tearing down.
    private var generation = 0

    private var events: [JSONValue] = []
    private var seenSeqs: Set<Double> = []
    private var folded = Fold()
    /// Set while a publish is pending; bursts of events share one UI update.
    private var flushScheduled = false
    /// Stream chunks held until the next publish; publishing every delta would
    /// re-diff the whole transcript once per token.
    private var pendingStreamText = ""
    private var streamFlushScheduled = false
    /// Prompts sent from this phone, shown until their Host event arrives.
    private var echo: [ChatItem] = []
    /// Row identity each prompt was drawn under, by the request identity the
    /// Host records on its own copy.
    ///
    /// The echo is drawn before the prompt reaches the log. Handing that
    /// identity to the recorded message lets the bubble update in place — the
    /// list keeps one position for it instead of removing the echo and
    /// inserting the recorded row.
    private var sentRowIds: [String: String] = [:]
    /// Running flag the list reported, used until a turn event is seen.
    private let seededRunning: Bool
    /// Whether the Host reported the Session as never used before.
    private let seededBlank: Bool
    /// Guards the backfill that closes a hole a socket drop left behind.
    private var isFillingGap = false
    /// Debounced persistence task for live events so bursts coalesce into one
    /// cache write while `turn/end` and `stop()` flush immediately.
    private var cacheWriteTask: Task<Void, Never>?
    /// Whether `events` has changed since the last `onTranscriptRead` publish.
    private var cacheDirty = false
    /// The view the follow request named, so the opening snapshot can say
    /// whether the Host applied it.
    private var followRequestedView: String?
    /// Newest sequence held when a prompt left, so the wait it started ends on
    /// the `turn/end` that follows it and not on one before it.
    private var awaitingAfterSeq: Double?
    /// Whether the Host trims this conversation's history to what a reader
    /// draws. A trimmed log skips a sequence wherever an event was dropped, and
    /// those gaps are not missing history.
    private var trimmedHistory = false
    /// Photos of prompts still in flight, by request identity, so the durable
    /// message can adopt the bytes this phone already holds.
    private var echoImages: [String: [String]] = [:]
    /// Whether a prompt from this phone is still on its way to the Host. The
    /// button already turns into Stop once `isRunning` flips, but two taps in
    /// one run-loop turn would otherwise send two prompts with two identities,
    /// and the Host would admit both as separate user messages.
    private var isSendingPrompt = false
    /// Whether the Host held an Agent when this screen opened.
    /// Set when the Host reports another client writing this Session.
    @Published private(set) var externallyOwned = false
    /// When the Host last said a turn of this Session started or ended, in
    /// milliseconds. The reading below falls back to a list read after this.
    private var lastTurnChangeAt: Double?
    /// The list's liveness, attached by the screen so a turn whose end the
    /// stream lost can be settled from the Host's current reading.
    weak var model: AppModel?
    /// What the conversation's own `turn/start` and `turn/end` frames said;
    /// nil until one arrives.
    private var streamedRunning: Bool?
    /// When the last event of this conversation arrived.
    private var lastEventAt = Date.distantPast
    /// Silence after which a turn the stream never closed is re-checked.
    private static let silenceSettleSeconds: TimeInterval = 20
    /// How long nothing from this conversation has arrived.
    private var silentFor: TimeInterval {
        Date().timeIntervalSince(lastEventAt)
    }

    private var agentAttached: Bool

    /// Watermark the list projected, used for the first page before the stream opens.
    private let cursorHint: Double?
    /// Newest sequence the Host reported in an opening snapshot. A page cut above
    /// it is rejected as `past cursor`, so paging clamps to this value.
    private var snapshotCursor: Double?
    /// Sequence of the newest model fact already applied. A history page from
    /// before a switch must not put the old choice back on screen.
    private var modelWatermark: Double = -1
    /// Route this screen switched to and the Host has not answered in the log
    /// yet. A projection that predates that answer must not repaint the chip
    /// with the route the switch replaced.
    private var pendingSelection: ModelRoute?
    /// Sequence of the newest directory fact already applied.
    private var workingDirectoryWatermark: Double = -1
    /// Sequence of the newest permission fact already applied.
    private var permissionWatermark: Double = -1
    private var loadedEarlier = false

    private let blockedReason: String?
    /// Parent of a child Session; the Host serves a child only through this address.
    private let parentSessionId: String?
    /// Descriptor mode the child was created with, `unknown` when the list did not say.
    private let subagentMode: String?
    private let preloaded: [JSONValue]
    /// Receives the transcript after each page or snapshot lands, so the open
    /// can persist what it read for the next cold start.
    var onTranscriptRead: (([JSONValue]) -> Void)?

    /// Accumulated rows plus the facts a rebuild has to reconstruct.
    private struct Fold {
        var rows: [ChatItem] = []
        var totals = TokenTotals()
        var running = false
        var sawTurn = false
        /// Condensed failure of the last turn, when the Host ended it with an
        /// error; a turn that started since clears it.
        var lastTurnFailure: String?
        /// Host milliseconds when the current turn opened, cleared on its end.
        var turnStartedAt: Double?
        /// Duration of the last settled turn, in milliseconds.
        var lastTurnDuration: Double?
        /// Turn the log is currently recording; a prompt and every step it
        /// causes inherit it so the transcript can fold one turn's work as a
        /// unit instead of one group per run of tool calls.
        var turn = 0
        /// Whether any conversation row exists; a rebuilt fold starts empty.
        var sawMessage = false
        /// Row index of every tool card by call id. A tool result used to find
        /// its card with a backward scan of all rows, which made folding a long
        /// page quadratic: at sixty thousand rows a thousand results cost
        /// seconds. The index keeps that lookup constant.
        var toolRows: [String: Int] = [:]
        /// The tool currently calling, name and status only. The mobile
        /// transcript shows the conclusion, not the process, so tool arguments
        /// and results never become rows or enter the render path.
        var runningTool: ToolDetail?
        /// Prompt identities the durable log already holds; an optimistic echo
        /// carrying one of them was acknowledged and stops being drawn.
        var echoedRequests: Set<String> = []
        /// Per-turn token buckets, keyed by turn number; `bucketOrder` keeps
        /// their first-appearance order for the usage sheet table.
        var buckets: [Int: TurnUsage] = [:]
        var bucketOrder: [Int] = []
        /// What each Turn did that no row carries, keyed by Turn number.
        var turnFacts: [Int: TurnFacts] = [:]
        /// Sequence of the last `turn/end` folded, or -1 when none was.
        var lastTurnEndSeq: Double = -1

        mutating func ensureBucket(_ turn: Int) {
            guard buckets[turn] == nil else { return }
            buckets[turn] = TurnUsage(turnNumber: turn)
            bucketOrder.append(turn)
        }

        /// Change the facts of one Turn, which exist from its first mention.
        /// - Parameters:
        ///   - turn: the Turn's number; zero means no Turn is open.
        ///   - change: the edit to apply.
        mutating func withFacts(of turn: Int, _ change: (inout TurnFacts) -> Void) {
            guard turn > 0 else { return }
            var facts = turnFacts[turn] ?? TurnFacts()
            change(&facts)
            turnFacts[turn] = facts
        }
    }

    /// - Parameters:
    ///   - sessionId: the Session this screen follows.
    ///   - running: whether the list last saw a turn executing.
    ///   - agentAttached: whether the Host still holds an Agent for it.
    ///   - blank: whether the Host reported no turn ever run.
    ///   - cursor: projection watermark from the list, when the Host reported one.
    ///   - blockedReason: why the Host refuses a direct follow, when it does.
    ///   - preloaded: events already fetched by the list, served instantly.
    ///   - selection: model choice a list hint already carried, or nil.
    init(
        sessionId: String,
        running: Bool = false,
        agentAttached: Bool = true,
        blank: Bool = false,
        cursor: Double? = nil,
        blockedReason: String? = nil,
        preloaded: [JSONValue] = [],
        parentSessionId: String? = nil,
        subagentMode: String? = nil,
        selection: ModelRoute? = nil,
        workingDirectory: String? = nil,
        permission: String? = nil
    ) {
        self.sessionId = sessionId
        self.parentSessionId = parentSessionId
        self.subagentMode = subagentMode
        modelSelection = selection
        self.workingDirectory = workingDirectory
        currentPermission = permission
        seededRunning = running
        seededBlank = blank
        isRunning = running
        self.agentAttached = agentAttached
        cursorHint = cursor
        self.blockedReason = blockedReason
        self.preloaded = preloaded
        isLoadingInitial = true
        state = SessionState.resolve(running: running, agentAttached: agentAttached, hasContent: !blank)
        folded.running = running
    }

    // MARK: Lifecycle

    /// Opens the follow stream. Idempotent, so `.task`, a retry, and a return to
    /// the foreground can all call it.
    /// - Parameter hub: the client bound to the paired Host.
    func start(hub: HubClient?) {
        if let blockedReason {
            AppLog.warning(.chat, "会话 \(sessionId.prefix(8)) 无法跟随", detail: blockedReason)
            errorMessage = blockedReason
            link = .offline(nil)
            isLoadingInitial = false
            return
        }
        guard streamTask == nil, let hub else { return }
        self.hub = hub
        errorMessage = nil
        AppLog.info(.chat, "会话 \(sessionId.prefix(8)) 打开", detail: "预载 \(preloaded.count) 条")
        if !preloaded.isEmpty, events.isEmpty {
            mergeHistory(preloaded, hasMore: nil, from: .cache)
        }
        generation += 1
        let id = generation
        link = .connecting
        startSilenceWatch()
        startOpeningWatch(generation: id)
        streamTask = Task { [weak self] in
            await self?.run(hub: hub, generation: id)
        }
    }

    /// Stop showing an opening state whose frames never arrive.
    ///
    /// The stream keeps retrying in the background; this only ends the silence
    /// the screen was dressed up as: the reader gets a sentence and the banner's
    /// retry instead of a skeleton that never resolves. A snapshot that lands
    /// later clears the sentence through `ingest`.
    /// - Parameter generation: the follow generation this watch belongs to.
    private func startOpeningWatch(generation id: Int) {
        openingWatch?.cancel()
        openingWatch = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(OpeningDeadline.seconds * 1_000_000_000))
            guard let self, !Task.isCancelled, generation == id,
                  OpeningDeadline.stalled(
                      waited: OpeningDeadline.seconds,
                      isLoadingInitial: isLoadingInitial,
                      rowsEmpty: rows.isEmpty
                  )
            else { return }
            isLoadingInitial = false
            errorMessage = OpeningDeadline.message
            AppLog.warning(.chat, "会话 \(sessionId.prefix(8)) 打开超时", detail: "link=\(link)")
        }
    }

    /// Ask the liveness rule once per second while the screen shows a turn.
    ///
    /// A turn whose end the stream lost used to stay "running" until the reader
    /// left the conversation. With no frame arriving from this conversation for
    /// long enough, the list's own reading decides instead.
    private func startSilenceWatch() {
        guard silenceTask == nil else { return }
        silenceTask = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard let self, !Task.isCancelled else { return }
                if isRunning, !link.isLive || silentFor > Self.silenceSettleSeconds {
                    refreshState()
                }
            }
        }
    }

    /// Stop following; the screen is leaving.
    func stop() {
        flushCacheIfDirty()
        generation += 1
        streamTask?.cancel()
        streamTask = nil
        silenceTask?.cancel()
        silenceTask = nil
        openingWatch?.cancel()
        openingWatch = nil
        // A sentence that outlives its screen would be read as this
        // conversation's state the next time it opens.
        if errorMessage == OpeningDeadline.message {
            errorMessage = nil
        }
        streamFlushScheduled = false
        pendingStreamText = ""
        streamingText = ""
        link = .connecting
        AppLog.debug(.chat, "会话 \(sessionId.prefix(8)) 停止跟随")
    }

    /// Restart a stream that a suspension, a backoff wait, or a long outage
    /// left inactive.
    ///
    /// A follow already connecting or live is kept — through a tunnel the
    /// handshake takes seconds, and replacing an in-flight handshake on each
    /// foreground return prevented connection. A stream sitting in `.retrying`
    /// backoff is reopened immediately so foreground or network recovery does
    /// not wait out the pause.
    /// - Parameter hub: the client bound to the paired Host.
    func resume(hub: HubClient?) {
        guard let hub else { return }
        if streamTask != nil {
            guard case .retrying = link else { return }
        }
        AppLog.info(.chat, "会话 \(sessionId.prefix(8)) 恢复跟随", detail: "link=\(link)")
        stop()
        start(hub: hub)
    }

    /// Reopen the stream because the reader asked for it: a retry still
    /// waiting out its backoff is replaced now rather than left to its own
    /// schedule.
    /// - Parameter hub: the client bound to the paired Host.
    func retry(hub: HubClient?) {
        guard let hub else { return }
        AppLog.info(.chat, "会话 \(sessionId.prefix(8)) 重新打开", detail: "link=\(link)")
        stop()
        start(hub: hub)
    }

    #if DEBUG
        /// Raw events that carry a usage block, for the `-TOMATO_DUMP_USAGE`
        /// acceptance dump. Release builds expose nothing beyond this read-only
        /// snapshot.
        func debugUsageEvents(limit: Int = 5) -> [JSONValue] {
            events.filter { event in
                let data = event["data"]
                return data?["usage"] != nil
                    || data?["message"]?["usage"] != nil
                    || event["usage"] != nil
            }
            .prefix(limit)
            .map { $0 }
        }
    #endif

    /// Replace this screen's liveness with the Host's current report; a
    /// message-aligned opening page can begin mid-turn and hold no `turn/start`.
    /// - Parameters:
    ///   - running: whether the Host holds a turn executing for this Session.
    ///   - agentAttached: whether the Host holds an Agent for it.
    /// Whether the Host refused the prompt because another client owns the write.
    /// @param error - value the prompt call rejected with.
    static func isWriterHeld(_ error: Error) -> Bool {
        if let hubError = error as? HubError, case let .remote(code, _) = hubError {
            return code.contains("writer-held")
        }
        return error.localizedDescription.contains("writer-held")
            || error.localizedDescription.contains("active write handle")
    }

    /// Take a warm-up page that arrived after this screen opened.
    ///
    /// A tap that outruns the list's prefetch opened on a skeleton while the
    /// page was still travelling. The page is the same newest history the
    /// follow snapshot carries, so adopting it paints the conversation early
    /// instead of waiting for the socket. History already folded wins: a page
    /// that arrives after the snapshot adds nothing.
    /// - Parameter page: events the list cached for this Session.
    func adoptPreview(_ page: [JSONValue]) {
        guard !page.isEmpty, events.isEmpty else { return }
        mergeHistory(page, hasMore: nil, from: .cache)
        AppLog.info(.chat, "会话 \(sessionId.prefix(8)) 采用预取页", detail: "\(page.count) 条")
    }

    func adopt(running: Bool, agentAttached: Bool) {
        self.agentAttached = agentAttached
        // The stream's own word outranks the list: a reading may not put back a
        // turn the stream saw end unless the list vouches that its rows are
        // younger than that end. A reading the list did not stamp current, or
        // one older than the end, describes the turn before.
        if running, streamedRunning == false, model !== nil, !listReadingReopens {
            refreshState()
            return
        }
        isRunning = running
        folded.running = running
        folded.sawTurn = true
        // A turn the Host started before this screen opened has no start time in
        // the log; count from now rather than showing a stalled header.
        if running {
            if turnStartedAt == nil {
                turnStartedAt = Date().timeIntervalSince1970 * 1000
            }
        } else {
            turnStartedAt = nil
            awaitingTurn = false
        }
        refreshState()
    }

    /// Whether the list's current reading is young enough to describe a turn
    /// that started after the one the stream saw end.
    ///
    /// A reading the list did not stamp current has no age to compare, and
    /// without the stream's stamp of the end there is nothing to be younger
    /// than; neither can reopen the turn.
    private var listReadingReopens: Bool {
        guard let readAt = model?.reading(of: sessionId)?.at, let endedAt = lastTurnChangeAt else { return false }
        return SessionLiveness.readingReopens(endedAt: endedAt, readAt: readAt)
    }

    // MARK: Commands

    /// Send one prompt, optionally with a photo the composer already downscaled.
    /// @param text - prompt text; may be empty when `image` is present.
    /// @param image - JPEG bytes to attach, or nil.
    /// @param context - a context block the phone appends itself; the Host's
    ///   own memory replaces it, so callers normally pass nil.
    /// @param receiptId - staged document to attach, when the owner uploaded one.
    func send(_ text: String, images: [Data] = [], context: String? = nil, receiptId: String? = nil) async {
        guard let hub, !isSendingPrompt else { return }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty || !images.isEmpty || receiptId != nil else { return }
        isSendingPrompt = true
        defer { isSendingPrompt = false }
        errorMessage = nil
        let wasAttached = agentAttached
        let localId = "local-\(UUID().uuidString)"
        // The Host records this identity on the durable message, so the echo
        // below can recognize the log's own copy of the prompt and stand down.
        let requestId = UUID().uuidString
        // The photos are already on the phone, so the echo draws them at once;
        // the durable message adopts these bytes when it arrives.
        let imageKeys = images.indices.map { index in "pending:\(requestId):\(index)" }
        for (key, data) in zip(imageKeys, images) {
            photos.seed(data, for: key)
        }
        if !imageKeys.isEmpty {
            echoImages[requestId] = imageKeys
        }
        appendSentPrompt(
            id: localId,
            requestId: requestId,
            body: Self.promptBody(text: trimmed, hasDocument: receiptId != nil),
            images: imageKeys.map { ChatImageRef(id: $0) }
        )
        isRunning = true
        agentAttached = true
        beginAwaitingTurn()
        refreshState()
        do {
            try await hub.sendPrompt(
                sessionId: sessionId,
                requestId: requestId,
                text: trimmed,
                images: images,
                context: context,
                receiptId: receiptId
            )
            externallyOwned = false
            AppLog.info(
                .chat,
                "会话 \(sessionId.prefix(8)) 已发送",
                detail: "\(trimmed.count) 字 · \(images.count) 张图 · 回执 \(receiptId == nil ? "无" : "有")"
            )
        } catch {
            // Nothing was queued, so the conversation returns to the state the
            // reader last saw instead of claiming an Agent that never woke.
            isRunning = false
            agentAttached = wasAttached
            turnStartedAt = nil
            awaitingTurn = false
            echo.removeAll { $0.id == localId }
            sentRowIds.removeValue(forKey: requestId)
            awaitingAfterSeq = nil
            if let keys = echoImages.removeValue(forKey: requestId) {
                photos.forget(keys)
            }
            withdrawSentPrompt(localId)
            // A Session another client holds open is not over: its history is
            // current and the next prompt works once that writer lets go. The
            // Host says so with `session/writer-held`, and the header must not
            // read it as "ended".
            externallyOwned = Self.isWriterHeld(error)
            refreshState()
            errorMessage = externallyOwned
                ? "这段会话正在 Mac 上被写入（同一个会话同时只能有一个输入方）。在 Mac 上关掉它，或稍后重试。"
                : describe(error)
            AppLog.error(.chat, "会话 \(sessionId.prefix(8)) 发送失败", detail: describe(error))
        }
    }

    /// Start the wait for the Turn a prompt just sent will open.
    ///
    /// The prompt counts as a running turn from the tap, so the header counts
    /// the wait instead of freezing until the Host's first frame lands. The
    /// wait ends on the first `turn/end` the log holds after this point, or on
    /// the Turn's own start.
    func beginAwaitingTurn() {
        turnStartedAt = Date().timeIntervalSince1970 * 1000
        awaitingTurn = true
        awaitingAfterSeq = newestSeq
    }

    func cancel() async {
        guard let hub else { return }
        AppLog.notice(.chat, "会话 \(sessionId.prefix(8)) 请求停止")
        do {
            try await hub.cancelSession(sessionId: sessionId)
        } catch {
            errorMessage = describe(error)
            AppLog.error(.chat, "停止失败", detail: describe(error))
        }
    }

    /// Fetch the page before the oldest event already held, then fold again.
    /// History arrives one page at a time, when the reader reaches the top.
    func loadEarlier() async {
        // The oldest sequence is the cut for the page before it; a first record
        // without one must not stop paging for good.
        guard let hub, !isLoadingEarlier,
              let oldest = events.compactMap({ $0["seq"]?.doubleValue }).min()
        else { return }
        isLoadingEarlier = true
        defer {
            isLoadingEarlier = false
            // Paging draws nothing on the page: the flag is what keeps one
            // approach to the top from opening a second page, and clearing it
            // lets the next reach-the-top ask again.
        }
        AppLog.mark("对话 · 加载更早消息")
        let started = CFAbsoluteTimeGetCurrent()
        // A cut above the Host's cursor is refused as `past cursor`; the opening
        // snapshot names the newest sequence, so paging never runs past it.
        var cut = min(oldest - 1, snapshotCursor ?? oldest - 1)
        var fetched = 0
        var revealed = 0
        do {
            // Tool calls draw no row on the conclusion-only transcript, so a
            // page made of them would leave the reader staring at nothing after
            // a pull. Keep paging until at least one message body appears.
            for _ in 0 ..< 8 {
                let page = try await readPage(
                    hub: hub,
                    through: cut,
                    window: .earlier(conversation: HostCapability.conversationView(of: hub.base) == true)
                )
                trimmedHistory = trimmedHistory || page.trimmed
                let known = seenSeqs
                let older = page.events.filter { event in
                    guard let seq = event["seq"]?.doubleValue else { return true }
                    return !known.contains(seq)
                }
                hasEarlier = page.hasMore
                earlierError = nil
                let before = folded.rows.count
                adoptOlderPage(older)
                fetched += older.count
                revealed += folded.rows.count - before
                if revealed > 0 || !page.hasMore {
                    break
                }
                guard let newOldest = events.compactMap({ $0["seq"]?.doubleValue }).min() else { break }
                cut = newOldest - 1
            }
            AppLog.info(
                .chat,
                "会话 \(sessionId.prefix(8)) 加载更早消息",
                detail: "\(fetched) 条 · 正文 \(revealed) 行 · 共 \(events.count) 条 · \(Int((CFAbsoluteTimeGetCurrent() - started) * 1000)) ms"
            )
        } catch {
            // A page that failed to load is not a broken conversation: the
            // reader still sees what arrived, and the control stays available.
            earlierError = describe(error)
            AppLog.warning(.chat, "加载更早消息失败", detail: describe(error))
        }
    }
}

// MARK: - Stream

extension ChatModel {
    // MARK: Frames

    private func run(hub: HubClient, generation id: Int) async {
        // Fetch the opening HTTP page concurrently with the WebSocket follow
        // handshake so a slow tunnel does not pay both round trips serially.
        let firstPage = Task { @MainActor [weak self] in
            await self?.loadFirstPage(hub)
        }
        defer { firstPage.cancel() }
        var attempt = 0
        streamLoop: while !Task.isCancelled {
            do {
                if attempt > 0 {
                    link = .retrying(attempt: attempt)
                }
                attempt = try await followOnce(hub: hub, attempt: attempt)
            } catch {
                if Task.isCancelled {
                    return
                }
                switch await decision(for: error, hub: hub, attempt: attempt) {
                case let .retry(next):
                    attempt = next
                    link = .retrying(attempt: next)
                    AppLog.warning(
                        .chat,
                        "会话 \(sessionId.prefix(8)) 事件流中断，准备重连",
                        detail: "第 \(next) 次 · \(describe(error))"
                    )
                case let .stop(message):
                    // The status line already carries this sentence; a banner
                    // would repeat it and hide the conversation behind it.
                    link = .offline(message)
                    AppLog.error(.chat, "会话 \(sessionId.prefix(8)) 停止跟随", detail: message)
                    break streamLoop
                }
            }
            if attempt >= Self.attemptsBeforeOffline {
                link = .offline(nil)
                isLoadingInitial = false
                AppLog.error(.chat, "会话 \(sessionId.prefix(8)) 进入离线", detail: "重连次数用尽")
                break
            }
            let pause = min(8.0, 0.8 * Double(attempt))
            try? await Task.sleep(nanoseconds: UInt64(pause * 1_000_000_000))
        }
        if generation == id {
            streamTask = nil
        }
    }

    /// Hold one connection until the Host ends it or it fails.
    /// - Parameters:
    ///   - hub: the client bound to the paired Host.
    ///   - attempt: reconnects already spent.
    /// - Returns: the counter the next connection starts from.
    private func followOnce(hub: HubClient, attempt: Int) async throws -> Int {
        let window = HistoryWindow.opening(conversation: HostCapability.conversationView(of: hub.base))
        followRequestedView = window.view
        let stream: AsyncThrowingStream<JSONValue, Error> = if let parentSessionId {
            hub.followSubagent(
                parentSessionId: parentSessionId,
                childSessionId: sessionId,
                mode: subagentMode ?? "unknown",
                window: window
            )
        } else {
            hub.followStream(sessionId: sessionId, window: window)
        }
        var current = attempt
        for try await frame in stream {
            if Task.isCancelled {
                throw CancellationError()
            }
            if current > 0 {
                current = 0
            }
            if !link.isLive {
                link = .live
                AppLog.info(
                    .chat,
                    "会话 \(sessionId.prefix(8)) 事件流已连上",
                    detail: attempt > 0 ? "第 \(attempt) 次重连后" : nil
                )
            }
            ingest(frame)
        }
        guard !Task.isCancelled else { throw CancellationError() }
        // The Host closed the stream. A cold Session is still followable, so
        // reopen unless the credential itself was refused.
        return current + 1
    }

    /// What one stream failure means for this screen.
    private enum FailureDecision {
        case retry(Int)
        case stop(String)
    }

    /// Decide whether a failure is worth reconnecting from.
    /// - Parameters:
    ///   - error: what the stream threw.
    ///   - hub: the client bound to the paired Host.
    ///   - attempt: reconnects already spent.
    /// - Returns: the next attempt, or the message that ends the loop.
    private func decision(for error: Error, hub: HubClient, attempt: Int) async -> FailureDecision {
        // A refused upgrade is ambiguous: the mux answers `401` for a dead
        // cookie, and a tunnel in front of it answers the same way when the
        // Host is down. The HTTP carrier settles which one this is.
        if let failure = error as? HubError, case .handshakeRefused = failure,
           await cookieRejected(hub)
        {
            return .stop(describe(HubError.unauthorized))
        }
        guard let failure = error as? HubError, failure.isFinal else {
            return .retry(attempt + 1)
        }
        return .stop(describe(failure))
    }

    /// Ask the HTTP carrier whether the paired cookie is still accepted.
    /// - Parameter hub: the client bound to the paired Host.
    /// - Returns: true only when the Host answered `401` to a lightweight probe;
    ///   a probe that could not complete proves nothing either way.
    private func cookieRejected(_ hub: HubClient) async -> Bool {
        do {
            try await hub.probeAuth()
            return false
        } catch HubError.unauthorized {
            return true
        } catch {
            return false
        }
    }

    /// One page of history, with what the Host said about the view recorded.
    /// - Parameters:
    ///   - hub: the client bound to the paired Host.
    ///   - through: newest sequence the page ends at.
    ///   - window: how much the page covers and which events it keeps.
    /// - Returns: the page's events, whether older records exist, and whether
    ///   the Host trimmed them to the conversation.
    private func readPage(
        hub: HubClient, through: Double, window: HistoryWindow
    ) async throws -> (events: [JSONValue], hasMore: Bool, trimmed: Bool) {
        let page = if let parentSessionId {
            try await hub.pageSubagent(
                parentSessionId: parentSessionId,
                childSessionId: sessionId,
                mode: subagentMode ?? "unknown",
                throughSeq: through,
                window: window
            )
        } else {
            try await hub.pageEvents(sessionId: sessionId, throughSeq: through, window: window)
        }
        HostCapability.noteConversationView(of: hub.base, echoed: page.view, requested: window.view)
        return (page.events, page.hasMore, page.view == HistoryWindow.conversation)
    }

    /// Paint history before the socket finishes its handshake: the list's
    /// watermark addresses the newest page, so one short round trip is enough.
    private func loadFirstPage(_ hub: HubClient) async {
        guard events.isEmpty else {
            isLoadingInitial = false
            return
        }
        guard preloaded.isEmpty else {
            mergeHistory(preloaded, hasMore: nil, from: .cache)
            return
        }
        guard let cursorHint else { return }
        let window = HistoryWindow.opening(conversation: HostCapability.conversationView(of: hub.base))
        do {
            let page = try await readPage(hub: hub, through: cursorHint, window: window)
            mergeHistory(page.events, hasMore: page.hasMore, trimmed: page.trimmed)
        } catch let failure as HubError where failure.isFinal {
            // A refusal the follow stream will repeat; showing it twice would
            // bury the conversation behind two identical reports.
            errorMessage = describe(failure)
        } catch {
            // Any other failure is the link's: the opening snapshot carries the
            // same page, so the skeleton stays a moment longer instead.
            return
        }
    }
}

// MARK: - Frames

extension ChatModel {
    private func ingest(_ frame: JSONValue) {
        lastEventAt = Date()
        switch frame["type"]?.stringValue {
        case "snapshot":
            isOpening = false
            snapshotCursor = frame["cursor"]?.doubleValue
            let view = frame["view"]?.stringValue
            if let hub {
                HostCapability.noteConversationView(of: hub.base, echoed: view, requested: followRequestedView)
            }
            let page = (frame["records"]?.arrayValue ?? []).compactMap { $0["event"] }
            mergeHistory(page, hasMore: frame["hasMore"]?.boolValue ?? false, trimmed: view == HistoryWindow.conversation)
            pendingStreamText = ""
            streamingText = ""
            agentPreset = frame["header"]?["agentPreset"]?.stringValue
            adoptProjection(frame["projections"])
            isLoadingInitial = false
            // The opening this screen gave up on has now arrived; the sentence
            // that reported its silence would otherwise stand over real content.
            if errorMessage == OpeningDeadline.message {
                errorMessage = nil
            }
            openingWatch?.cancel()
            openingWatch = nil
        case "event":
            if let event = frame["event"] {
                merge(event)
            }
        case "assistant-stream":
            ingestAssistantStream(frame["frame"])
        default:
            // Frame types are merge-extensible: a newer Host may send one this
            // build does not know, and the stream stays usable without it.
            break
        }
    }

    private func ingestAssistantStream(_ frame: JSONValue?) {
        guard let frame else { return }
        switch frame["type"]?.stringValue {
        case "start":
            pendingStreamText = ""
            streamingText = ""
        case "chunk":
            guard let chunk = frame["chunk"] else { return }
            if chunk["type"]?.stringValue == "text-delta", let text = chunk["text"]?.stringValue {
                pendingStreamText += text
                scheduleStreamFlush()
            }
        case "end":
            pendingStreamText = ""
            streamingText = ""
        default:
            // Presentation frames grow additively; an unknown one is not an answer.
            break
        }
    }

    /// Newest sequence this screen holds; an empty log has none.
    private var newestSeq: Double {
        events.last?["seq"]?.doubleValue ?? snapshotCursor ?? -1
    }

    /// Adopt the model choice a snapshot's projection block carries.
    ///
    /// The projection is the only complete statement of the choice: a history
    /// page may start after the last switch, so folding events alone would show
    /// the route the Session used before it.
    /// - Parameter projections: the snapshot's projection baseline, or nil.
    private func adoptProjection(_ projections: JSONValue?) {
        guard let projections, let cut = projections["asOfSeq"]?.doubleValue else { return }
        if cut >= modelWatermark,
           let value = projections["values"]?["modelSelection"]?.decoded(ModelSelectionProjection.self)
        {
            modelWatermark = cut
            // `next` is the pending choice until a request retires it, after
            // which the projection reports only the route that request used.
            // A screen that switched a moment ago holds that newer route
            // locally; adopting the projection's older one would repaint the
            // chip with the model the reader just left.
            if let pending = value.next {
                pendingSelection = nil
                updateSelection(pending)
            } else if let switched = pendingSelection {
                if value.lastUsed == switched {
                    pendingSelection = nil
                }
            } else {
                updateSelection(value.lastUsed)
            }
        }
        if cut >= workingDirectoryWatermark,
           let directory = projections["values"]?["workingDirectory"]?.stringValue
        {
            workingDirectoryWatermark = cut
            updateWorkingDirectory(directory)
        }
        if cut >= permissionWatermark,
           let preset = projections["values"]?["permissions"]?["currentValue"]?.stringValue
        {
            permissionWatermark = cut
            currentPermission = preset
        }
    }

    /// Adopt one durable permission change younger than the applied facts.
    /// - Parameter event: one `permission/preset` wire event.
    private func adoptPermissionEvent(_ event: JSONValue) {
        guard event["type"]?.stringValue == "permission/preset",
              let seq = event["seq"]?.doubleValue, seq > permissionWatermark,
              let preset = event["data"]?["preset"]?.stringValue
        else { return }
        permissionWatermark = seq
        currentPermission = preset
    }

    /// Adopt one durable directory change younger than the applied facts.
    /// - Parameter event: one `working-directory/change` wire event.
    private func adoptWorkingDirectoryEvent(_ event: JSONValue) {
        guard event["type"]?.stringValue == "working-directory/change",
              let seq = event["seq"]?.doubleValue, seq > workingDirectoryWatermark,
              let directory = event["data"]?["cwd"]?.stringValue
        else { return }
        workingDirectoryWatermark = seq
        updateWorkingDirectory(directory)
    }

    /// Publish a directory without redrawing for the one already on screen.
    /// - Parameter directory: absolute directory, or nil when the Host reported none.
    private func updateWorkingDirectory(_ directory: String?) {
        if workingDirectory != directory {
            workingDirectory = directory
        }
    }

    /// Adopt one durable `model/selection` event younger than the applied facts.
    /// - Parameter event: one wire event, live or from a history page.
    private func adoptModelEvent(_ event: JSONValue) {
        guard event["type"]?.stringValue == "model/selection",
              let seq = event["seq"]?.doubleValue, seq > modelWatermark,
              let route = event["data"]?.decoded(ModelRoute.self)
        else { return }
        modelWatermark = seq
        if pendingSelection == route {
            pendingSelection = nil
        }
        updateSelection(route)
    }

    /// Publish a choice without redrawing for one already on screen.
    /// - Parameter route: the recorded choice, or nil when the Session has none.
    private func updateSelection(_ route: ModelRoute?) {
        if modelSelection != route {
            modelSelection = route
        }
    }

    /// Add one live event unless its sequence is already part of the log.
    private func merge(_ event: JSONValue) {
        adoptModelEvent(event)
        adoptWorkingDirectoryEvent(event)
        adoptPermissionEvent(event)
        guard let seq = event["seq"]?.doubleValue else {
            events.append(trimmedForStorage(event))
            apply(event, to: &folded)
            scheduleFlush()
            return
        }
        guard seenSeqs.insert(seq).inserted else { return }
        let type = event["type"]?.stringValue ?? ""
        if type == "tool/call" || type == "tool/result" {
            // Tool payloads are the megabyte dumps; keeping them out of `events`
            // and out of the rows is what bounds memory and the render graph.
            apply(event, to: &folded)
            scheduleFlush()
            return
        }
        if let newest = events.last?["seq"]?.doubleValue, seq < newest {
            // A frame that slipped behind one already held: keep the log ordered
            // and fold once over it rather than emitting rows out of order.
            let index = events.firstIndex { ($0["seq"]?.doubleValue ?? .infinity) > seq } ?? events.endIndex
            events.insert(trimmedForStorage(event), at: index)
            rebuild()
        } else {
            events.append(trimmedForStorage(event))
            apply(event, to: &folded)
            scheduleFlush()
        }
        if type == "assistant/message" {
            pendingStreamText = ""
            streamingText = ""
        }
        if type == "turn/end" || type == "assistant/message" || type == "user/message" {
            flushCacheNow()
        } else {
            scheduleCacheWrite()
        }
    }

    /// Persist the current events after a short debounce so bursts of live
    /// frames share one cache write.
    private func scheduleCacheWrite() {
        guard !events.isEmpty else { return }
        cacheDirty = true
        cacheWriteTask?.cancel()
        cacheWriteTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            guard let self, !Task.isCancelled else { return }
            flushCacheIfDirty()
        }
    }

    /// Persist immediately when a meaningful turn boundary or page arrives.
    private func flushCacheNow() {
        guard !events.isEmpty else { return }
        cacheWriteTask?.cancel()
        cacheWriteTask = nil
        cacheDirty = false
        onTranscriptRead?(events)
    }

    /// Flush any pending debounced cache write (e.g. when leaving the screen).
    private func flushCacheIfDirty() {
        cacheWriteTask?.cancel()
        cacheWriteTask = nil
        guard cacheDirty, !events.isEmpty else { return }
        cacheDirty = false
        onTranscriptRead?(events)
    }

    /// Merge one page that may overlap events already held.
    /// - Parameters:
    ///   - page: events oldest first.
    ///   - hasMore: whether the Host holds older records, or nil when unknown.
    ///   - source: whether the Host or this phone's cache answered.
    ///   - trimmed: whether the Host trimmed the page to the conversation.
    private func mergeHistory(
        _ page: [JSONValue], hasMore: Bool?, from source: HistorySource = .network, trimmed: Bool = false
    ) {
        trimmedHistory = trimmedHistory || trimmed
        defer {
            // A page from the Host closes the opening; a page restored from the
            // cache only paints — the newest messages are still on their way,
            // and the composer has to stay closed until they land.
            if !page.isEmpty, source == .network {
                isOpening = false
                flushCacheNow()
            }
        }
        guard !page.isEmpty else {
            isLoadingInitial = false
            if let hasMore, !loadedEarlier {
                hasEarlier = hasMore
            }
            return
        }
        let previousNewest = events.last?["seq"]?.doubleValue
        // A page that starts after everything held cannot overlap it: the log
        // stays ordered, so folding the page on its own is enough. Replaying the
        // whole transcript here made every reconnect into O(total events) of
        // main-actor work, which a streaming turn felt as a frozen answer.
        let firstSeq = page.first?["seq"]?.doubleValue
        if let previousNewest, let firstSeq, firstSeq > previousNewest {
            for event in page {
                guard let seq = event["seq"]?.doubleValue else {
                    events.append(trimmedForStorage(event))
                    apply(event, to: &folded)
                    continue
                }
                guard seenSeqs.insert(seq).inserted else { continue }
                events.append(trimmedForStorage(event))
                apply(event, to: &folded)
            }
            adoptHistoryFacts(page, hasMore: hasMore)
            flush()
            AppLog.debug(
                .chat,
                "合并历史 \(sessionId.prefix(8))",
                detail: "\(page.count) 条追加 → 共 \(events.count) 条，未重放"
            )
            return
        }
        let incoming = Set(page.compactMap { $0["seq"]?.doubleValue })
        events.removeAll { event in
            guard let seq = event["seq"]?.doubleValue else { return false }
            return incoming.contains(seq)
        }
        events.append(contentsOf: page.map(trimmedForStorage))
        events.sort { ($0["seq"]?.doubleValue ?? -1) < ($1["seq"]?.doubleValue ?? -1) }
        seenSeqs = Set(events.compactMap { $0["seq"]?.doubleValue })
        adoptHistoryFacts(page, hasMore: hasMore)
        rebuild()
        AppLog.debug(
            .chat,
            "合并历史 \(sessionId.prefix(8))",
            detail: "\(page.count) 条 → 共 \(events.count) 条"
        )
        // A reconnect snapshots only its newest page; anything past it while the
        // socket was down stays missing unless the hole is paged back in. A
        // trimmed log skips a sequence wherever the Host dropped an event, so
        // its gaps are not missing history and paging them finds nothing.
        if !trimmedHistory, let previousNewest,
           let snapshotOldest = page.compactMap({ $0["seq"]?.doubleValue }).min(),
           snapshotOldest > previousNewest + 1
        {
            let range = previousNewest + 1 ... snapshotOldest - 1
            Task { [weak self] in await self?.fillGap(range) }
        }
    }

    /// Fetch the events a reconnect skipped, newest page first, until the hole
    /// closes against what this screen already holds.
    /// - Parameter range: missing sequence span, inclusive.
    private func fillGap(_ range: ClosedRange<Double>) async {
        guard let hub, !isFillingGap, !isLoadingEarlier else { return }
        isFillingGap = true
        defer { isFillingGap = false }
        var upper = range.upperBound
        for _ in 0 ..< 8 {
            guard upper >= range.lowerBound else { return }
            let read: (events: [JSONValue], hasMore: Bool, trimmed: Bool)
            do {
                read = try await readPage(
                    hub: hub,
                    through: upper,
                    window: .earlier(conversation: HostCapability.conversationView(of: hub.base) == true)
                )
            } catch {
                return
            }
            let page = (events: read.events, hasMore: read.hasMore)
            let incoming = page.events.filter { event in
                guard let seq = event["seq"]?.doubleValue else { return true }
                return !seenSeqs.contains(seq)
            }
            guard let oldest = incoming.compactMap({ $0["seq"]?.doubleValue }).min() else { return }
            mergeFetched(incoming)
            guard oldest > range.lowerBound else { return }
            upper = oldest - 1
        }
    }

    /// Insert events fetched out of band, leaving the older-history flag alone.
    /// - Parameter page: events in any order.
    private func mergeFetched(_ page: [JSONValue]) {
        events.append(contentsOf: page.map(trimmedForStorage))
        events.sort { ($0["seq"]?.doubleValue ?? -1) < ($1["seq"]?.doubleValue ?? -1) }
        seenSeqs.formUnion(page.compactMap { $0["seq"]?.doubleValue })
        rebuild()
        flushCacheNow()
    }

    /// Rebuild rows from the whole log; used when a page arrives out of order.
    private func rebuild() {
        let started = CFAbsoluteTimeGetCurrent()
        AppLog.mark("重建转录 \(events.count) 条")
        // A rebuild replays the whole log, so the files it collects start empty.
        deliverables = []
        var fold = Fold(running: seededRunning)
        RenderProbe.measure("ChatModel.rebuild.fold", detail: "\(events.count) 条事件") {
            for event in events {
                apply(event, to: &fold)
            }
        }
        folded = fold
        RenderProbe.measure("ChatModel.rebuild.flush", detail: "\(fold.rows.count) 行") {
            flush()
        }
        let elapsed = Int(((CFAbsoluteTimeGetCurrent() - started) * 1000).rounded())
        if elapsed >= 150 {
            // A rebuild this slow runs on the main actor; a long Session that
            // rebuilt on every out-of-order frame is a hang candidate, so the
            // cost stays visible in the log.
            AppLog.warning(
                .chat,
                "会话 \(sessionId.prefix(8)) 重建转录",
                detail: "\(elapsed) ms · \(events.count) 条事件 · \(fold.rows.count) 行"
            )
        }
    }

    /// Hold one fetched older page and fold it in front of the rows on screen.
    /// - Parameter older: events before the oldest one held, oldest first.
    private func adoptOlderPage(_ older: [JSONValue]) {
        events = older + events
        seenSeqs.formUnion(older.compactMap { $0["seq"]?.doubleValue })
        loadedEarlier = true
        foldOlderPage(older)
        if !older.isEmpty {
            flushCacheNow()
        }
    }

    /// Prepend one older page without replaying the log this screen already
    /// holds.
    ///
    /// Paging used to re-fold every event on the main actor. While a turn was
    /// streaming, that replay competed with the publish of the newest text: the
    /// scroll stalled, and the page the reader asked for arrived into a frozen
    /// transcript. Only the fetched page is folded here; its rows, files, and
    /// totals merge in front of what is already on screen, and the newest
    /// turn's running state stays untouched because an older page cannot
    /// describe it.
    /// - Parameter older: events before the oldest one held, oldest first.
    private func foldOlderPage(_ older: [JSONValue]) {
        guard !older.isEmpty else { return }
        #if DEBUG
            // A/B switch for the performance measurement that motivated this
            // path: the old behaviour replays the whole log.
            if ProcessInfo.processInfo.arguments.contains("-TOMATO_FULL_REPLAY_PAGING") {
                rebuild()
                return
            }
        #endif
        var page = Fold(running: false)
        let currentRows = folded.rows
        let currentTotals = folded.totals
        let currentDeliverables = deliverables
        // `apply` appends presented files to this screen's list, so fold the
        // page against an empty list and merge the result afterwards.
        deliverables = []
        for event in older {
            apply(event, to: &page, olderPage: true)
        }
        let olderDeliverables = deliverables
        deliverables = currentDeliverables
        for file in olderDeliverables where !currentDeliverables.contains(where: { $0.path == file.path }) {
            deliverables.append(file)
        }
        // A prepended page must not re-introduce a row the log already draws;
        // duplicate LazyVStack identities are undefined and force a re-lay.
        let currentIds = Set(currentRows.map(\.id))
        let fresh = page.rows.filter { !currentIds.contains($0.id) }
        let offset = fresh.count
        if offset > 0 {
            for key in folded.toolRows.keys {
                folded.toolRows[key]? += offset
            }
        }
        for (callId, index) in page.toolRows where folded.toolRows[callId] == nil {
            folded.toolRows[callId] = index
        }
        folded.rows = fresh + currentRows
        folded.totals = page.totals.adding(currentTotals)
        flush(anchor: .prepending(fresh.count))
        AppLog.debug(
            .chat,
            "折叠更早消息 \(sessionId.prefix(8))",
            detail: "\(older.count) 条 → \(page.rows.count) 行，未重放 \(events.count - older.count) 条"
        )
    }

    // Fold one event into the rows already built.
}

// MARK: - Folding

extension ChatModel {
    /// Fold one event into the rows already built.
    ///
    /// - Parameters:
    ///   - event: one wire event, live or from a history page.
    ///   - fold: the fold this event extends.
    ///   - olderPage: whether `fold` is an older page being prepended. An
    ///     older page cannot describe the newest turn, so its turn frames
    ///     build rows and usage only and never speak for the stream.
    private func apply(_ event: JSONValue, to fold: inout Fold, olderPage: Bool = false) {
        let type = event["type"]?.stringValue ?? ""
        let data = event["data"]
        let time = event["time"]?.doubleValue
        switch type {
        case "turn/start", "turn/end":
            let running = type == "turn/start"
            if !olderPage {
                // The stream's own word on this turn, stamped so a list reading
                // taken before it cannot close it.
                streamedRunning = running
                lastTurnChangeAt = time ?? Date().timeIntervalSince1970 * 1000
                model?.noteLiveTurn(sessionId: sessionId, running: running, at: lastTurnChangeAt)
            }
            fold.sawTurn = true
            fold.running = running
            if running {
                fold.lastTurnFailure = nil
                if let turn = data?["turn"]?.doubleValue {
                    fold.turn = finiteInt(turn)
                }
                // The Host's own clock is the only start both screens agree on; a
                // frame without one still leaves the phase countable.
                let start = time ?? Date().timeIntervalSince1970 * 1000
                fold.turnStartedAt = start
                fold.ensureBucket(fold.turn)
                fold.buckets[fold.turn]?.startedAt = start
                fold.withFacts(of: fold.turn) { facts in
                    facts.startedAt = start
                    facts.outcome = .running
                }
            } else {
                fold.lastTurnEndSeq = event["seq"]?.doubleValue ?? fold.lastTurnEndSeq
                if let start = fold.turnStartedAt, let time, time >= start {
                    fold.lastTurnDuration = time - start
                    fold.buckets[fold.turn]?.endedAt = time
                }
                fold.turnStartedAt = nil
                fold.runningTool = nil
                let failure = Self.turnFailure(data)
                fold.lastTurnFailure = failure
                let outcome: TurnFacts.Outcome = switch data?["reason"]?["kind"]?.stringValue {
                case "error": .failed(failure)
                case "completed", "max-tokens": .completed
                default: .stopped
                }
                fold.withFacts(of: fold.turn) { facts in
                    facts.endedAt = time
                    facts.outcome = outcome
                }
            }
        case "user/message":
            appendUserMessage(event, data, time: time, to: &fold)
        case "assistant/message":
            // A step that only reasoned leaves no row, but it is still a step
            // the Turn took.
            fold.withFacts(of: Self.turn(of: data) ?? fold.turn) { facts in
                if let step = data?["step"]?.doubleValue {
                    facts.steps.insert(finiteInt(step))
                }
            }
            appendAssistantMessage(event, data, time: time, to: &fold)
        case "tool/call":
            fold.withFacts(of: Self.turn(of: data) ?? fold.turn) { facts in
                if let step = data?["step"]?.doubleValue {
                    facts.steps.insert(finiteInt(step))
                }
                if let name = data?["name"]?.stringValue {
                    facts.tools.append(name)
                }
            }
            appendToolCall(data, time: time, to: &fold)
        case "tool/result":
            settleToolResult(data, time: time, to: &fold)
        case "deliverables/presented":
            collectDeliverables(event, data)
        default:
            return
        }
    }

    /// The failure of a `turn/end` the Host ended with an error, condensed for
    /// the status line.
    /// - Parameter data: the event's `data`, carrying `reason`.
    /// - Returns: the line the status shows, or nil for a turn that did not
    ///   fail.
    private static func turnFailure(_ data: JSONValue?) -> String? {
        guard data?["reason"]?["kind"]?.stringValue == "error" else { return nil }
        return TurnFailure.line(
            code: data?["reason"]?["error"]?["code"]?.stringValue,
            message: data?["reason"]?["error"]?["message"]?.stringValue ?? ""
        )
    }

    /// Append the owner's own words, without the memory block the phone added.
    ///
    /// The log also carries user-role messages the harness wrote itself: turn
    /// timing notices, action-card statuses, skill load results, approvals, and
    /// the context each step injects. Only `source.kind == "user"` is something
    /// the person typed; the rest is machinery for the next model step, not
    /// conversation, so none of it becomes a row.
    private func appendUserMessage(
        _ event: JSONValue,
        _ data: JSONValue?,
        time: Double?,
        to fold: inout Fold
    ) {
        let content = Self.content(of: data)
        guard !content.isEmpty else { return }
        guard Self.isPersonMessage(data) else {
            // Context injections, compaction checkpoints, and tool-produced
            // notices describe what the Agent was handed, not what was said.
            // Reading a phone conversation should not mean scrolling through
            // them, and their size made them most of the transcript.
            return
        }
        // The message is in the log now, so this screen's echo of it — the row
        // shown while the prompt travelled — has nothing left to stand in for.
        let requestId = Self.requestId(of: data)
        if let requestId {
            fold.echoedRequests.insert(requestId)
            // The same prompt's photos were seeded under the echo's own keys;
            // hand them to the identities the Host recorded so the picture does
            // not blink when the row becomes durable.
            if let keys = echoImages.removeValue(forKey: requestId) {
                photos.adopt(keys, as: content.images.map(\.id))
            }
        }
        let text = PersonalMemory.strippingContextBlock(content.text)
        guard !text.isEmpty || !content.images.isEmpty else { return }
        fold.sawMessage = true
        // The row keeps the identity it was drawn under while the prompt
        // travelled: the recorded message then updates that bubble instead of
        // replacing it with a second one.
        let rowId = requestId.flatMap { sentRowIds[$0] }
            ?? "user-\(event["seq"]?.doubleValue ?? Double(fold.rows.count))"
        fold.rows.append(ChatItem(
            id: rowId,
            kind: .user,
            text: text,
            images: content.images,
            time: time,
            turn: fold.turn
        ))
    }

    /// Append one answer when it first appears.
    private func appendAssistantMessage(
        _ event: JSONValue,
        _ data: JSONValue?,
        time: Double?,
        to fold: inout Fold
    ) {
        // A durable assistant event keeps its message under `message`; only the
        // usage counters sit beside it. Older sources wrote the content inline.
        let payload = data?["message"] ?? data
        // Usage folds even when the step only reasoned (whitespace-only text):
        // dropping the event would also drop its token totals.
        accumulate(data?["usage"] ?? payload?["usage"], time: time, to: &fold)
        // A step that only reasoned writes a whitespace-only text block; it is
        // not an answer and must not become an empty bubble.
        guard let raw = Self.text(of: payload),
              case let text = raw.trimmingCharacters(in: .whitespacesAndNewlines),
              !text.isEmpty
        else { return }
        fold.sawMessage = true
        let (resident, didCut) = Self.boundedText(text)
        let cut = didCut || data?["storedTruncated"]?.boolValue == true
        fold.rows.append(ChatItem(
            id: "assistant-\(event["seq"]?.doubleValue ?? Double(fold.rows.count))",
            kind: .assistant,
            text: resident,
            time: time,
            turn: Self.turn(of: data) ?? fold.turn,
            storedTruncated: cut
        ))
    }

    /// Bytes of one answer kept resident. A multi-megabyte dump held in full
    /// for every such message is what pushed the transcript past a hundred
    /// megabytes; the head stays readable and the rest is not kept in memory.
    private static let storageBoundBytes = 256_000

    /// Bound one answer's stored text, reporting whether it was cut.
    /// - Parameter text: the wire answer.
    /// - Returns: the resident text and whether it was truncated.
    private static func boundedText(_ text: String) -> (String, Bool) {
        guard text.utf8.count > storageBoundBytes else { return (text, false) }
        return (String(text.prefix(60000)) + "\n…（超长回答，仅保留前段）", true)
    }

    /// The event as held in memory: assistant answers bounded, everything else
    /// unchanged, so replay and the rows agree on the resident text.
    /// - Parameter event: one wire event.
    /// - Returns: the event with oversized answer text bounded.
    private func trimmedForStorage(_ event: JSONValue) -> JSONValue {
        guard event["type"]?.stringValue == "assistant/message" else { return event }
        func boundContent(_ value: JSONValue?) -> JSONValue? {
            guard case let .array(blocks)? = value else { return value }
            return .array(blocks.map { block in
                guard case var .object(fields) = block, case let .string(text)? = fields["text"] else { return block }
                let (bounded, cut) = Self.boundedText(text)
                if cut {
                    fields["text"] = .string(bounded)
                }
                return .object(fields)
            })
        }
        guard case var .object(root) = event, case var .object(data)? = root["data"] else { return event }
        var cut = false
        func boundAndTrack(_ value: JSONValue?) -> JSONValue? {
            guard case let .array(blocks)? = value else { return value }
            return .array(blocks.map { block in
                guard case var .object(fields) = block, case let .string(text)? = fields["text"] else { return block }
                let (bounded, didCut) = Self.boundedText(text)
                if didCut {
                    cut = true; fields["text"] = .string(bounded)
                }
                return .object(fields)
            })
        }
        if case var .object(message)? = data["message"] {
            message["content"] = boundAndTrack(message["content"]) ?? message["content"]
            data["message"] = .object(message)
        }
        data["content"] = boundAndTrack(data["content"]) ?? data["content"]
        // The flag survives replay of the trimmed log, so the row keeps marking
        // itself bounded even though the stored text is already cut.
        if cut {
            data["storedTruncated"] = .bool(true)
        }
        root["data"] = .object(data)
        return .object(root)
    }

    /// Fold one usage block into the aggregate totals and the current turn's
    /// bucket, accepting the wire aliases the list already falls back on.
    private func accumulate(_ usage: JSONValue?, time: Double?, to fold: inout Fold) {
        let input = Self.usageNumber(usage, ["inputTokens", "input", "prompt_tokens"])
        let output = Self.usageNumber(usage, ["outputTokens", "output", "completion_tokens"])
        let cacheRead = Self.usageNumber(usage, ["cacheReadTokens", "cacheRead", "cached_input_tokens", "cache_read_input_tokens"])
        let cacheWrite = Self.usageNumber(usage, ["cacheWriteTokens", "cacheWrite"])
        guard input + output + cacheRead + cacheWrite > 0 else { return }

        fold.totals.input += input
        fold.totals.output += output
        fold.totals.cacheRead += cacheRead
        fold.totals.cacheWrite += cacheWrite

        fold.ensureBucket(fold.turn)
        if var bucket = fold.buckets[fold.turn] {
            bucket.input += input
            bucket.output += output
            bucket.cacheRead += cacheRead
            bucket.cacheWrite += cacheWrite
            fold.buckets[fold.turn] = bucket
        }
    }

    private static func usageNumber(_ usage: JSONValue?, _ keys: [String]) -> Int {
        guard let usage else { return 0 }
        for key in keys {
            if let value = usage[key]?.doubleValue {
                return finiteInt(value)
            }
        }
        return 0
    }

    /// Append one tool card when its call first appears.
    private func appendToolCall(_ data: JSONValue?, time: Double?, to fold: inout Fold) {
        let callId = data?["callId"]?.stringValue ?? UUID().uuidString
        guard fold.toolRows[callId] == nil else { return }
        let effectiveTurn = Self.turn(of: data) ?? fold.turn
        fold.totals.toolCalls += 1
        fold.ensureBucket(effectiveTurn)
        fold.buckets[effectiveTurn]?.toolCalls += 1
        // Conclusion-only transcript: count the call and surface its name in
        // the status strip, but keep neither a row nor the arguments payload.
        fold.runningTool = ToolDetail(
            callId: callId,
            name: data?["name"]?.stringValue ?? "tool",
            arguments: "",
            status: .running,
            startedAt: time
        )
    }

    /// Attach one result to the card its call created.
    private func settleToolResult(_ data: JSONValue?, time: Double?, to fold: inout Fold) {
        let message = data?["message"]
        accumulate(data?["usage"] ?? message?["usage"], time: time, to: &fold)
        // The result body is process, not conclusion: drop it. Only the fact
        // that the call finished matters, and the status strip reads that from
        // the next call or the turn's end.
        fold.runningTool = nil
    }

    /// Collect the files a turn presented, replacing the list once per replay.
    private func collectDeliverables(_ event: JSONValue, _ data: JSONValue?) {
        for entry in data?["files"]?.arrayValue ?? [] {
            guard let path = entry["path"]?.stringValue, !path.isEmpty,
                  !deliverables.contains(where: { $0.path == path })
            else { continue }
            deliverables.append(DeliveredFile(
                path: path,
                description: entry["description"]?.stringValue,
                seq: event["seq"]?.doubleValue
            ))
        }
    }

    /// Apply the facts a history page carries besides its events.
    /// - Parameters:
    ///   - page: the page's events, oldest first.
    ///   - hasMore: whether the Host holds older records, or nil when unknown.
    private func adoptHistoryFacts(_ page: [JSONValue], hasMore: Bool?) {
        // A page can carry the newest recorded choice when the opening snapshot
        // did not; the projection adopted afterwards still wins when it is newer.
        for event in page {
            adoptModelEvent(event)
        }
        if let hasMore, !loadedEarlier {
            hasEarlier = hasMore
        }
        isLoadingInitial = false
    }

    /// Coalesce a burst of events into one UI update; a turn arrives as many
    /// frames and publishing each one re-diffs the whole transcript.
    private func scheduleFlush() {
        guard !flushScheduled else { return }
        flushScheduled = true
        Task { @MainActor [weak self] in
            // 60 ms keeps a streaming turn fluid while halving the number of
            // full transcript re-diffs a fast Host would otherwise cause.
            try? await Task.sleep(nanoseconds: 60_000_000)
            guard let self else { return }
            flushScheduled = false
            RenderProbe.measure("ChatModel.scheduledFlush", detail: "\(folded.rows.count) 行") {
                flush()
            }
        }
    }

    /// Coalesce stream chunks the way `scheduleFlush` coalesces events: a fast
    /// Host sends tens of deltas a second and each published delta re-diffs the
    /// whole transcript, so the pending row repaints at a fixed cadence instead
    /// of once per token.
    private func scheduleStreamFlush() {
        guard !streamFlushScheduled else { return }
        streamFlushScheduled = true
        Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 80_000_000)
            guard let self else { return }
            // Always reset the flag, even when the text has not changed:
            // a cancelled or early-returned task must not block later chunks.
            streamFlushScheduled = false
            if streamingText != pendingStreamText {
                streamingText = pendingStreamText
            }
        }
    }

    /// Publish the accumulated rows, totals, and running flag once.
    private func flush(anchor: WindowAnchor = .tail) {
        publishRows(folded.rows + liveEcho, anchor: anchor)
        usage = folded.totals
        turnUsages = folded.bucketOrder.compactMap { folded.buckets[$0] }
        // A prompt this phone sent keeps the turn running until the Host opens it,
        // even when history already holds a settled turn: `sawTurn` alone would
        // flip the composer back to Send during the HTTP round trip.
        //
        // A Turn that opened and closed between two publishes leaves no start
        // for the header to read below, and `awaitingTurn` kept the turn
        // "running" on its own account, so the wait never ended: the composer
        // offered Stop and the header counted for good. The Turn's end, past
        // the sequence the prompt left at, ends the wait.
        if let since = awaitingAfterSeq, folded.lastTurnEndSeq > since {
            awaitingTurn = false
            awaitingAfterSeq = nil
        }
        let running = folded.running || awaitingTurn || (!folded.sawTurn && (isRunning || seededRunning))
        // The log's own turn frames outrank the list's flag: a turn this screen
        // has seen end must not keep the composer in Stop because the list row
        // this conversation opened with is still stale.
        if !folded.running, !awaitingTurn, streamedRunning == false {
            isRunning = false
        }
        isRunning = running
        // The Host's turn start replaces the optimistic clock; a settled turn
        // clears both, so the header never counts a turn that already ended.
        if let started = folded.turnStartedAt {
            if turnStartedAt != started {
                turnStartedAt = started
            }
            awaitingTurn = false
        } else if !running {
            turnStartedAt = nil
            awaitingTurn = false
        }
        if lastTurnDuration != folded.lastTurnDuration {
            lastTurnDuration = folded.lastTurnDuration
        }
        if lastTurnFailure != folded.lastTurnFailure {
            lastTurnFailure = folded.lastTurnFailure
        }
        refreshState()
    }

    /// Draw the prompt this phone just sent and record the identity its
    /// recorded copy will update.
    /// - Parameters:
    ///   - id: row identity chosen for the bubble.
    ///   - requestId: identity the Host records on its own copy of the prompt.
    ///   - body: the row's text.
    ///   - images: photos this phone already holds, by their store keys.
    /// - Returns: the row that was drawn.
    @discardableResult
    private func appendSentPrompt(
        id: String,
        requestId: String,
        body: String,
        images: [ChatImageRef]
    ) -> ChatItem {
        let item = ChatItem(
            id: id,
            kind: .user,
            text: body,
            images: images,
            pending: true,
            requestId: requestId
        )
        echo.append(item)
        sentRowIds[requestId] = id
        publishSentPrompt(item)
        return item
    }

    /// Draw the prompt this phone just sent at the end of the transcript.
    ///
    /// Sending changes one position: the new bubble. The rows above it are
    /// already drawn, so its record is appended and no window is regrouped. Once
    /// the rows outgrow the window, the window slides, and that publish goes
    /// through `publishRows`, whose grouping reuses the closed prefix.
    /// - Parameter item: the echo row for the prompt that just left the composer.
    private func publishSentPrompt(_ item: ChatItem) {
        rows.append(item)
        guard max(0, rows.count - Self.renderRows) == windowStart else {
            publishRows(rows)
            return
        }
        transcript = TranscriptRecords(entries: transcript.entries + [TranscriptRecord(entry: .single(item))])
        #if DEBUG
            debugAppendedPrompts += 1
        #endif
    }

    /// Take back the echo of a prompt the Host never received.
    ///
    /// Drawing it changed one position, so removing that position is the whole
    /// change; every other record the publish carried stays as it is.
    /// - Parameter itemId: identity the withdrawn echo was drawn under.
    private func withdrawSentPrompt(_ itemId: String) {
        guard let index = rows.lastIndex(where: { $0.id == itemId }) else { return }
        let entryId = TranscriptEntry.single(rows[index]).id
        rows.remove(at: index)
        transcript = TranscriptRecords(entries: transcript.entries.filter { $0.id != entryId })
    }

    /// Publish one transcript snapshot: the rows, their display grouping, and the
    /// still-running tool.
    ///
    /// Grouping and the running-tool scan used to live in the view body, which
    /// regrouped and rescanned the whole transcript on every evaluation — once
    /// per streamed chunk while a turn writes.
    /// - Parameter value: the rows the transcript draws.
    private func publishRows(_ value: [ChatItem], anchor: WindowAnchor = .tail) {
        let previousStart = windowStart
        let previousCount = rows.count
        RenderProbe.measure("Transcript.publishRows", detail: "\(value.count) 行") {
            rows = value
        }
        switch anchor {
        case .tail:
            // New work arrived at the bottom: follow it, and let the window
            // slide forward so the newest answer stays on screen. The window
            // moved, so the grouping is rebuilt for it — but only for it.
            windowStart = max(0, value.count - Self.renderRows)
        case let .prepending(added):
            // A page landed above what is on screen. The same content moved
            // down by `added` rows, so pulling the window up by that much
            // shows the page that was just loaded.
            let kept = min(previousStart, max(0, previousCount - Self.renderRows))
            windowStart = max(0, kept - added)
        case .keep:
            windowStart = min(previousStart, max(0, value.count - Self.renderRows))
        }
        let groupStart = CFAbsoluteTimeGetCurrent()
        let grouped = RenderProbe.measure("Transcript.group", detail: "\(value.count) 行") {
            entryGrouping(for: value)
        }
        let groupMs = Int(((CFAbsoluteTimeGetCurrent() - groupStart) * 1000).rounded())
        let carryStart = CFAbsoluteTimeGetCurrent()
        let carried = RenderProbe.measure("Transcript.carry", detail: "\(grouped.count) 项") {
            carry(grouped)
        }
        let unique = RenderProbe.measure("Transcript.dedup", detail: "\(carried.entries.count) 项") {
            carried.deduped()
        }
        if unique.entries.count != carried.entries.count {
            let ids = carried.entries.map(\.id)
            let dup = Dictionary(grouping: ids, by: { $0 }).filter { $0.value.count > 1 }.keys.sorted()
            AppLog.warning(.chat, "转录条目重复", detail: dup.joined(separator: ","))
        }
        RenderProbe.measure("Transcript.publishRecords", detail: "\(unique.entries.count) 项") {
            transcript = unique
        }
        let carryMs = Int(((CFAbsoluteTimeGetCurrent() - carryStart) * 1000).rounded())
        if groupMs + carryMs >= 16 {
            AppLog.warning(.chat, "转录分组偏慢", detail: "\(value.count) 行 · 窗口起点 \(windowStart) · 分组 \(groupMs) ms · carry \(carryMs) ms")
        }
        hiddenRowCount = windowStart
        runningTool = folded.runningTool
    }

    /// The records a publish draws: the grouping's positions, with every
    /// unchanged one kept from the records already on screen.
    /// - Parameter entries: the entries the new grouping produced.
    /// - Returns: the records to draw.
    private func carry(_ entries: [TranscriptEntry]) -> TranscriptRecords {
        guard Self.reuseRecords else { return .grouped(entries) }
        return transcript.carried(over: entries)
    }

    /// Group the window, with the reader's own fold choices applied.
    ///
    /// Only the window is grouped: the cost of a publish is the size of what is
    /// on screen, not the length of the conversation. Reusing settled entries
    /// across a publish was tried and withdrawn — a process group straddles the
    /// boundary between "settled" and "this turn", so reuse both duplicated and
    /// dropped groups. At window size the regrouping measured 4–5 ms anyway.
    /// - Parameter all: the row list after the change.
    /// - Returns: the entries to draw.
    private func entryGrouping(for all: [ChatItem]) -> [TranscriptEntry] {
        groupedWindow()
    }

    /// Apply the reader's own fold choices to a freshly built grouping.
    /// - Parameter value: entries built from rows.
    /// - Returns: the entries with recorded choices folded in.
    private func applyFoldChoices(_ value: [TranscriptEntry]) -> [TranscriptEntry] {
        // "Live" means the hole's newest row is the conversation's newest row.
        // Comparing identities is O(1); the old `rows.firstIndex(of:)` scanned
        // the whole log with deep row equality for every hole on every publish,
        // which blocked the main thread for seconds on a long conversation.
        let newestId = rows.last?.id
        return value.map { entry in
            guard case let .process(hole) = entry else { return entry }
            let lastId = hole.steps.last?.id ?? hole.notes.last?.id
            return .process(ProcessFolding.hole(
                notes: hole.notes,
                steps: hole.steps,
                live: isRunning && lastId == newestId,
                running: hole.running,
                remembered: foldChoices[entry.id]
            ))
        }
    }

    /// The window's grouping, with the reader's choices applied.
    /// - Parameter regroupFromTail: whether an append may reuse settled entries.
    /// - Returns: the entries to draw.
    private func groupedWindow() -> [TranscriptEntry] {
        applyFoldChoices(group(windowRows()))
    }

    /// The rows the transcript currently draws.
    /// - Returns: the window slice, oldest first.
    private func windowRows() -> [ChatItem] {
        guard !rows.isEmpty else { return [] }
        let end = min(rows.count, windowStart + Self.renderRows)
        return Array(rows[windowStart ..< end])
    }

    /// Open or close one turn's tool calls at the reader's request.
    ///
    /// Stored as a choice, not as a republished array: the next snapshot regroups
    /// the window and applies the choice again, and outlives the row.
    /// - Parameters:
    ///   - entryId: the entry the tap belongs to.
    ///   - open: the fold the reader chose.
    func setFold(_ entryId: String, open: Bool) {
        foldChoices[entryId] = open
        transcript = carry(groupedWindow())
    }

    /// Reveal one more window of already-held older rows.
    ///
    /// Paging over the network and moving the window are separate: the Host
    /// page can be already here while the reader still sees only its newest
    /// part. This is the local half — no request, no fold, just more rows on
    /// screen.
    func showOlderWindow() {
        let next = max(0, windowStart - Self.renderRows)
        guard next != windowStart else { return }
        windowStart = next
        transcript = carry(groupedWindow())
        hiddenRowCount = windowStart
        AppLog.debug(.chat, "展开更早窗口 \(sessionId.prefix(8))", detail: "第 \(windowStart) 行起 · 隐藏 \(hiddenRowCount)")
    }

    /// Group rows for display.
    ///
    /// A turn that calls tools draws its narration as text in the transcript:
    /// what the Agent said on its way to a call is part of the conversation,
    /// not a detail behind a disclosure. Only the calls themselves fold, under
    /// one line per turn, so the work the person would otherwise skip stays one
    /// tap away and never pushes the reply down the page.
    ///
    /// The closed prefix of the previous grouping is reused only while its rows
    /// are still the window's head, row for row. An append leaves them in place;
    /// a prepended history page, an out-of-order insert, or a slid window moves
    /// them, and the match stops at the first row that differs. The window start
    /// alone cannot guard this: a prepend at row zero leaves the start unchanged
    /// while every row moves, and a reused prefix would draw its rows twice.
    /// - Parameter rows: the rows to group.
    /// - Returns: the transcript entries, in display order.
    private func group(_ rows: [ChatItem]) -> [TranscriptEntry] {
        var closedEntries = 0
        var closedRows = 0
        if Self.reuseRecords {
            var matched = 0
            var matchedEntries = 0
            for entry in shownEntries {
                // Entries are not rows: a hole covers its notes and steps.
                let owned: [ChatItem] = switch entry {
                case let .single(item): [item]
                case let .process(hole): hole.notes + hole.steps
                case let .turn(turn): turn.rows
                }
                guard matched + owned.count <= rows.count,
                      zip(owned, rows[matched ..< matched + owned.count])
                          .allSatisfy({ $0.sameContent(as: $1) })
                else { break }
                matched += owned.count
                matchedEntries += 1
                // A hole at the reuse boundary may still grow into the tail's
                // rows, so the kept prefix ends at its last single row.
                if case .single = entry {
                    closedEntries = matchedEntries
                    closedRows = matched
                }
            }
        }
        var entries = Array(shownEntries.prefix(closedEntries))
        let tail = groupTail(Array(rows[closedRows...]))
        entries.append(contentsOf: tail)
        #if DEBUG
            debugRegroupedRows = rows.count - closedRows
        #endif
        AppLog.mark("重建转录 \(rows.count - closedRows) 条")
        return carriedFold(entries)
    }

    /// Group the rows that are not already drawn as closed entries.
    ///
    /// Rows recorded inside a Turn fold into one Turn entry: the prompt, what
    /// the Agent said on the way, and its last words as the conclusion. A row
    /// outside any Turn, or one the transcript keeps for another purpose, stays
    /// a plain row.
    /// - Parameter tail: the rows after the closed entries.
    /// - Returns: the entries for those rows.
    private func groupTail(_ tail: [ChatItem]) -> [TranscriptEntry] {
        var entries: [TranscriptEntry] = []
        var turnRows: [ChatItem] = []
        var turnNumber = 0
        func flushTurn() {
            guard !turnRows.isEmpty else { return }
            entries.append(turnEntry(turnRows, number: turnNumber))
            turnRows.removeAll()
        }
        for item in tail {
            guard let turn = item.turn, turn > 0, item.kind == .user || item.kind == .assistant else {
                flushTurn()
                entries.append(.single(item))
                continue
            }
            if turn != turnNumber {
                flushTurn()
                turnNumber = turn
            }
            turnRows.append(item)
        }
        flushTurn()
        return entries
    }

    /// One Turn's rows as the entry that draws them.
    /// - Parameters:
    ///   - rows: the Turn's prompt and visible answers, in log order.
    ///   - number: the Turn's number in the log.
    /// - Returns: the Turn entry, closed unless the reader opened it.
    private func turnEntry(_ rows: [ChatItem], number: Int) -> TranscriptEntry {
        let answers = rows.filter { $0.kind == .assistant }
        let facts = folded.turnFacts[number] ?? TurnFacts()
        // A Turn that failed or was stopped reached no conclusion: everything
        // it said is process, and its line says how it ended.
        let concluded = facts.outcome == .completed || facts.outcome == .running
        return .turn(TurnEntry(
            number: number,
            prompt: rows.first { $0.kind == .user },
            process: concluded ? Array(answers.dropLast()) : answers,
            conclusion: concluded ? answers.last : nil,
            facts: facts,
            open: foldChoices["turn-\(number)"] ?? false
        ))
    }

    /// Rows one hole owns, notes first then steps, in the order they were drawn.
    /// - Parameter hole: the entry's work.
    /// - Returns: its rows.
    private func rowsOf(_ hole: ProcessHole) -> [ChatItem] {
        hole.notes + hole.steps
    }

    /// Give a regrouped entry the identity and fold the previous grouping drew.
    /// - Parameter entries: entries built from the newest snapshot.
    /// - Returns: the entries with the previous fold carried into groups that
    ///   hold the same calls and running state.
    private func carriedFold(_ entries: [TranscriptEntry]) -> [TranscriptEntry] {
        guard !entries.isEmpty, !shownEntries.isEmpty else { return entries }
        var drawn: [String: TranscriptEntry] = [:]
        for entry in shownEntries {
            if case .process = entry {
                drawn[entry.id] = entry
            }
        }
        guard !drawn.isEmpty else { return entries }
        return entries.map { entry in
            guard case let .process(hole) = entry,
                  case .process = drawn[entry.id]
            else { return entry }
            // The fold the new grouping resolved stands: OR-ing the previous
            // open state kept every once-live group expanded forever, so a
            // settled turn's work never folded and each regroup fought the
            // fold logic over the page height. The reader's own taps survive
            // regroupings through `foldChoices`, applied right after this.
            return .process(hole)
        }
    }

    /// Whether one assistant row is the turn's answer rather than a note the
    /// Agent wrote on its way to a tool call.
    ///
    /// A step that only narrates its next call ends with a tool call right
    /// after it, so the final text of a turn — the one no call follows — is the
    /// answer. Everything before it belongs to the folded work.
    /// - Parameters:
    ///   - index: position in `rows`.
    ///   - rows: the rows being grouped.
    /// - Returns: whether the row is the turn's answer.
    private func isAnswer(at index: Int, in rows: [ChatItem]) -> Bool {
        let item = rows[index]
        var cursor = index + 1
        while cursor < rows.count {
            let next = rows[cursor]
            if next.kind == .user || next.kind == .notice || next.turn != item.turn {
                return true
            }
            if next.kind == .tool || next.kind == .assistant {
                return false
            }
            cursor += 1
        }
        return true
    }

    /// Prompts this phone sent that the durable log does not hold yet.
    ///
    /// A prompt travels over HTTP while its message reaches this screen over the
    /// stream, so the row appears immediately and leaves once the Host's own copy
    /// of it, carrying the same `rpcId`, has been folded in.
    private var liveEcho: [ChatItem] {
        echo.filter { item in
            guard let requestId = item.requestId else { return true }
            return !folded.echoedRequests.contains(requestId)
        }
    }

    /// Re-derive the header state from the flags this screen holds.
    private func refreshState() {
        // A turn the stream lost the end of must not outlive it: with nothing
        // arriving from this conversation, the list's own reading settles it.
        if isRunning, streamedRunning == true, silentFor > Self.silenceSettleSeconds,
           let listed = model?.reading(of: sessionId),
           SessionLiveness(
               streamed: true,
               streamChangedAt: model?.liveTurnChange(sessionId) ?? lastTurnChangeAt,
               reading: listed.running,
               readAt: listed.at
           ).running(now: Date()) == false
        {
            isRunning = false
            folded.running = false
            turnStartedAt = nil
            awaitingTurn = false
            AppLog.info(.chat, "按列表读数结束会话 \(sessionId.prefix(8))", detail: "事件流静默 \(Int(silentFor)) 秒")
        }
        // Any row the reader can see is content; a Session the Host called blank
        // has none until the first message arrives.
        // A Session another client holds is live, whatever this screen's own
        // flags say: the Host refused a write, not the conversation.
        let next = SessionState.resolve(
            running: isRunning || externallyOwned,
            agentAttached: agentAttached || externallyOwned,
            hasContent: folded.sawMessage || !seededBlank
        )
        if state != next {
            state = next
        }
    }
}

// MARK: - Model

extension ChatModel {
    /// Read one photo a realized row is about to draw.
    ///
    /// The row asks when it appears rather than the transcript scanning every
    /// row it holds: a long conversation keeps only the photos it has shown, and
    /// the store dedupes so a redraw never repeats a request.
    /// - Parameter image: the photo, with the complete reference the Host
    ///   recorded once the message settled.
    func loadImage(_ image: ChatImageRef) {
        guard let hub else { return }
        photos.load([image], sessionId: sessionId, hub: hub)
    }

    /// Whether this screen may change the model at all.
    ///
    /// A child Session is served only through its parent's durable address, so
    /// an Agent-bound switch would wake it outside that path; the Host refuses
    /// that and the screen does not offer it.
    var allowsModelSwitch: Bool {
        parentSessionId == nil && blockedReason == nil
    }

    /// Read the Host's permission catalog once for this conversation.
    func loadPermissions(hub: HubClient?) async {
        guard let hub, permissionOptions.isEmpty else { return }
        do {
            permissionOptions = try await hub.permissionCatalog().options
        } catch {
            permissionError = describe(error)
            AppLog.warning(.session, "权限目录读取失败", detail: describe(error))
        }
    }

    /// Switch this Session's permission preset through the Host command.
    /// - Parameter preset: catalog value to apply.
    func setPermission(_ preset: String) async {
        guard let hub, !isChangingPermission else { return }
        isChangingPermission = true
        permissionError = nil
        defer { isChangingPermission = false }
        do {
            guard let execution = try await hub.executeCommand(
                sessionId: sessionId,
                line: "/permission \(preset)"
            ) else {
                permissionError = "Host 没有 /permission 命令"
                return
            }
            guard execution.result.kind == "success" else {
                permissionError = execution.result.text ?? "切换权限失败"
                return
            }
            currentPermission = preset
            permissionWatermark = max(permissionWatermark, newestSeq)
            AppLog.info(.session, "会话 \(sessionId.prefix(8)) 权限已切换", detail: preset)
        } catch {
            permissionError = describe(error)
            AppLog.error(.session, "切换权限失败", detail: describe(error))
        }
    }

    /// Record one model choice for this Session.
    ///
    /// The switch applies to the next model step, so it is safe while a turn is
    /// running; the Host answers with the selection it normalized.
    /// - Parameter route: provider, provider-owned model id, and optional effort.
    func selectModel(_ route: ModelRoute) async {
        guard allowsModelSwitch, let hub, !isSwitchingModel else { return }
        isSwitchingModel = true
        modelError = nil
        defer { isSwitchingModel = false }
        do {
            let selected = try await hub.selectModel(sessionId: sessionId, route: route)
            // Show the accepted choice now. The durable `model/selection`
            // event follows on the stream with the same route and raises the
            // watermark itself; advancing it here would pin the watermark to
            // a sequence the switch never occupied, leaving the fold unable to
            // tell this choice from an older one and a later snapshot free to
            // re-apply the route used before it.
            modelSelection = selected
            pendingSelection = selected
            AppLog.info(
                .model,
                "会话 \(sessionId.prefix(8)) 已切换模型",
                detail: "\(selected.provider)/\(selected.model) · 推理等级 \(selected.reasoningEffort ?? "默认")"
            )
        } catch {
            // A Session another client is writing refuses the same way a
            // prompt does; say that, instead of relaying the Host's sentence.
            if Self.isWriterHeld(error) {
                externallyOwned = true
                refreshState()
                modelError = "这段会话正在 Mac 上被写入（同一个会话同时只能有一个输入方）。在 Mac 上关掉它，或稍后重试。"
            } else {
                modelError = describe(error)
            }
            AppLog.error(.model, "切换模型失败", detail: describe(error))
        }
    }
}

// MARK: - Test seams

#if DEBUG
    extension ChatModel {
        /// Fold one live event the way the stream does, then publish at once so
        /// a test reads the settled transcript without waiting for the flush.
        /// - Parameter event: one wire event.
        /// - Parameters:
        ///   - event: one live frame's event.
        ///   - publish: whether to publish at once; false folds it into the
        ///     next publish, as a burst of frames is folded between two.
        func debugMerge(_ event: JSONValue, publish: Bool = true) {
            merge(event)
            if publish {
                flush()
            }
        }

        /// Publish what `debugMerge(_:publish: false)` folded.
        func debugFlush() {
            flush()
        }

        /// Draw a prompt the way sending does, without a Host behind it.
        /// - Parameters:
        ///   - text: the prompt's words.
        ///   - requestId: identity the Host records on its own copy.
        /// - Returns: the row identity the bubble was drawn under.
        @discardableResult
        func debugSendPrompt(text: String, requestId: String) -> String {
            appendSentPrompt(id: "local-\(requestId)", requestId: requestId, body: text, images: []).id
        }

        /// Take one sent bubble back out, the way a refused prompt does.
        /// - Parameter id: identity the bubble was drawn under.
        func debugWithdrawPrompt(_ id: String) {
            echo.removeAll { $0.id == id }
            withdrawSentPrompt(id)
        }

        /// Record a switch the way `selectModel` does before the Host answers.
        /// - Parameter route: the route the Host accepted.
        func debugNoteSwitch(_ route: ModelRoute) {
            modelSelection = route
            pendingSelection = route
        }

        /// Adopt one snapshot's projection block the way a reconnect does.
        /// - Parameter projections: the snapshot's `projections` value.
        func debugAdoptProjection(_ projections: JSONValue?) {
            adoptProjection(projections)
        }

        /// Adopt one older history page the way `loadEarlier` does per page.
        /// - Parameter page: events before the oldest one held, oldest first.
        func debugPrependOlderPage(_ page: [JSONValue]) {
            adoptOlderPage(page)
        }

        /// Which follow generation is current; `stop` and `start` each open one.
        var debugFollowGeneration: Int {
            generation
        }
    }
#endif

// MARK: - Scale benchmark

#if DEBUG
    extension ChatModel {
        /// Elapsed milliseconds since a start instant, rounded.
        /// - Parameter start: the `CFAbsoluteTimeGetCurrent()` the work began at.
        /// - Returns: whole milliseconds.
        static func benchMilliseconds(since start: CFAbsoluteTime) -> Int {
            Int(((CFAbsoluteTimeGetCurrent() - start) * 1000).rounded())
        }

        /// Message count per page in the scale run: ten pages of a thousand.
        static let benchPage = 1000
        /// How many pages each direction loads.
        static let benchPages = 10
        /// One synthetic "message" is a prompt, a tool call, its result, and the
        /// answer: the shape a real turn has.
        static let benchEventsPerMessage = 4

        /// Measure the transcript at ten thousand messages: ten pages of a
        /// thousand loaded backwards, the same forward, and one answer arriving
        /// every hundred milliseconds.
        ///
        /// Runs only with `-TOMATO_SCALE_BENCH`. `-TOMATO_FULL_REPLAY_APPEND`
        /// and `-TOMATO_FULL_REPLAY_PAGING` select the old whole-log replay so the
        /// two strategies can be compared on the same build.
        /// - Returns: nothing; every figure is written to the run log.
        func runScaleBenchmark() async {
            let arguments = ProcessInfo.processInfo.arguments
            let replayAppend = arguments.contains("-TOMATO_FULL_REPLAY_APPEND")
            let replayPaging = arguments.contains("-TOMATO_FULL_REPLAY_PAGING")
            // `-TOMATO_SCALE_BENCH_PAGES <n>` shortens the run, so the slow
            // whole-log replay can be compared without waiting for ten pages.
            var pages = Self.benchPages
            if let index = arguments.firstIndex(of: "-TOMATO_SCALE_BENCH_PAGES"),
               arguments.indices.contains(index + 1),
               let value = Int(arguments[index + 1]), value > 0
            {
                pages = value
            }
            AppLog.mark("规模基准开始")
            AppLog.info(
                .chat,
                "规模基准开始",
                detail: "每页 \(Self.benchPage) 条 · \(pages) 页 · 追加重放 \(replayAppend) · 翻页重放 \(replayPaging)"
            )

            // A page of `messages` turns, oldest first, ending at `endSeq`.
            func page(messages: Int, endSeq: Double) -> [JSONValue] {
                var built: [JSONValue] = []
                built.reserveCapacity(messages * Self.benchEventsPerMessage)
                var seq = endSeq - Double(messages * Self.benchEventsPerMessage) + 1
                for index in 0 ..< messages {
                    let base = Double(index) * 1000
                    built.append(.object([
                        "type": .string("user/message"), "seq": .number(seq),
                        "time": .number(base),
                        "data": .object([
                            "role": .string("user"),
                            "source": .object(["kind": .string("user")]),
                            "content": .array([.object([
                                "type": .string("text"),
                                "text": .string("第 \(Int(seq)) 条：看一下这个模块的发布状态，顺便把失败的用例列出来。"),
                            ])]),
                        ]),
                    ]))
                    built.append(.object([
                        "type": .string("tool/call"), "seq": .number(seq + 1), "time": .number(base + 200),
                        "data": .object([
                            "callId": .string("c\(Int(seq))"),
                            "name": .string("bash"),
                            "arguments": .string(#"{"command":"swiftlint lint --quiet"}"#),
                        ]),
                    ]))
                    built.append(.object([
                        "type": .string("tool/result"), "seq": .number(seq + 2), "time": .number(base + 400),
                        "data": .object([
                            "message": .object([
                                "source": .object(["callId": .string("c\(Int(seq))")]),
                                "content": .array([.object([
                                    "type": .string("text"), "text": .string("0 violations"),
                                ])]),
                            ]),
                        ]),
                    ]))
                    built.append(.object([
                        "type": .string("assistant/message"), "seq": .number(seq + 3), "time": .number(base + 600),
                        "data": .object([
                            "message": .object([
                                "role": .string("assistant"),
                                "content": .array([.object([
                                    "type": .string("text"),
                                    "text": .string("第 \(Int(seq)) 条的检查结果：通过。"),
                                ])]),
                            ]),
                        ]),
                    ]))
                    seq += Double(Self.benchEventsPerMessage)
                }
                return built
            }

            let pageEvents = Self.benchPage * Self.benchEventsPerMessage
            let started = CFAbsoluteTimeGetCurrent()

            // 1. Load backwards: ten pages of history above the opening page.
            var newest = Double(pages + 1) * Double(pageEvents)
            for index in 0 ..< pages {
                let chunk = page(messages: Self.benchPage, endSeq: newest)
                newest -= Double(pageEvents)
                let before = CFAbsoluteTimeGetCurrent()
                let eventBefore = events.count
                events = chunk + events
                seenSeqs.formUnion(chunk.compactMap { $0["seq"]?.doubleValue })
                if replayPaging {
                    rebuild()
                } else {
                    foldOlderPage(chunk)
                }
                AppLog.info(
                    .chat,
                    "规模基准 上滑 \(index + 1)/\(pages)",
                    detail: "本页 \(chunk.count) 事件 · 累计 \(events.count) · \(eventBefore) → \(rows.count) 行 · \(Self.benchMilliseconds(since: before)) ms"
                )
                await Task.yield()
            }

            // 2. Load forwards: ten pages appended below, as a reader catching up.
            // The log's newest sequence is where the next page begins.
            var nextSeq = (events.compactMap { $0["seq"]?.doubleValue }.max() ?? 0) + 1
            for index in 0 ..< pages {
                let chunk = page(messages: Self.benchPage, endSeq: nextSeq + Double(pageEvents) - 1)
                nextSeq += Double(pageEvents)
                let before = CFAbsoluteTimeGetCurrent()
                // Only events this log does not already hold may be folded;
                // folding a duplicate would draw the row twice.
                var fresh: [JSONValue] = []
                fresh.reserveCapacity(chunk.count)
                for event in chunk {
                    guard let seq = event["seq"]?.doubleValue else {
                        events.append(trimmedForStorage(event))
                        fresh.append(event)
                        continue
                    }
                    guard seenSeqs.insert(seq).inserted else { continue }
                    events.append(trimmedForStorage(event))
                    fresh.append(event)
                }
                let foldStart = CFAbsoluteTimeGetCurrent()
                if replayAppend {
                    rebuild()
                } else {
                    for event in fresh {
                        apply(event, to: &folded)
                    }
                }
                let foldMs = Self.benchMilliseconds(since: foldStart)
                let publishStart = CFAbsoluteTimeGetCurrent()
                if !replayAppend {
                    flush()
                }
                AppLog.debug(
                    .chat,
                    "规模基准 上拉拆分",
                    detail: "折叠 \(foldMs) ms · 发布 \(Self.benchMilliseconds(since: publishStart)) ms · \(fresh.count) 事件"
                )
                AppLog.info(
                    .chat,
                    "规模基准 上拉 \(index + 1)/\(pages)",
                    detail: "本页 \(chunk.count) 事件 · 累计 \(events.count) · \(rows.count) 行 · \(Self.benchMilliseconds(since: before)) ms"
                )
                await Task.yield()
            }

            // 3. One answer every hundred milliseconds, on top of the full log.
            var latencies: [Int] = []
            for step in 0 ..< 50 {
                let chunk = page(messages: 1, endSeq: newest)
                newest += Double(pageEvents)
                let before = CFAbsoluteTimeGetCurrent()
                events.append(contentsOf: chunk)
                for event in chunk {
                    apply(event, to: &folded)
                }
                flush()
                latencies.append(Self.benchMilliseconds(since: before))
                try? await Task.sleep(nanoseconds: 100_000_000)
                if step % 10 == 9 {
                    AppLog.info(.chat, "规模基准 追加 \(step + 1)/50", detail: "\(rows.count) 行")
                }
            }
            let sorted = latencies.sorted()
            let median = sorted.isEmpty ? 0 : sorted[sorted.count / 2]
            let p95 = sorted.isEmpty ? 0 : sorted[min(sorted.count - 1, Int(Double(sorted.count) * 0.95))]
            AppLog.info(
                .chat,
                "规模基准 追加延迟",
                detail: "中位 \(median) ms · p95 \(p95) ms · 最大 \(sorted.last ?? 0) ms · \(latencies.count) 次"
            )
            // How much of a publish is the regrouping itself: the transcript
            // re-groups every row on each publish, which is the cost that does
            // not shrink with an incremental fold.
            let groupStart = CFAbsoluteTimeGetCurrent()
            let regrouped = group(rows)
            AppLog.info(
                .chat,
                "规模基准 分组成本",
                detail: "\(rows.count) 行 → \(regrouped.count) 组 · \(Self.benchMilliseconds(since: groupStart)) ms"
            )
            AppLog.info(
                .chat,
                "规模基准结束",
                detail: "\(events.count) 事件 · \(rows.count) 行 · \(transcript.entries.count) 组 · 总 \(Self.benchMilliseconds(since: started)) ms"
            )
            AppLog.mark("规模基准结束")
        }
    }
#endif
