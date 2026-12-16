//
//  ChatView.swift
//  Tomato Remote
//
//  Conversation screen: a status line, the messages that have been read, and
//  the composer. History arrives a page at a time; the model lives in
//  `ChatModel`.
//

import Combine
import SwiftUI
import UIKit

/// Which model picker the dock opens. The two are separate sheets: a model is
/// one choice, its reasoning level another.
private enum ModelPicker: String, Identifiable {
    case model
    case reasoning

    var id: String {
        rawValue
    }
}

struct ChatView: View {
    /// A plain reference, not an environment object: subscribing to `AppModel`
    /// here re-ran this entire body (transcript layout included) on every
    /// unrelated publish, such as a six-thousand-row session-list refresh,
    /// which blocked the main thread for tens of seconds. Liveness and host
    /// reachability arrive through their own narrow bridges below.
    let model: AppModel
    @EnvironmentObject private var journal: UsageJournal
    @EnvironmentObject private var interactions: InteractionCenter
    /// The paired Host's model directory, shared by every conversation.
    @EnvironmentObject private var models: ModelCatalogStore
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var chat: ChatModel
    @State private var detail: ChatItem?
    @State private var showsAgent = false
    @State private var pendingPermission: PermissionCatalogWire.Option?
    @State private var showsProgress = false
    /// TEMP(demo-verify): guard so the acceptance hook opens the sheet once.
    @State private var showsPendings = false
    /// Which model picker the dock is showing, if any. The two are separate
    /// sheets: a model is one choice, its reasoning level is another.
    @State private var picker: ModelPicker?
    /// Island state for this conversation, owned by the screen that follows it.
    @State private var live = LiveActivityController()
    @StateObject private var progress: ProgressModel
    @State private var previewFile: DeliveredFile?
    /// Photo of this conversation opened full screen.
    @State private var previewPhoto: ChatImageRef?
    /// Document staged on the Host for the next prompt, with the bytes its chip
    /// previews.
    @State private var staged: StagedFile?
    @State private var stagedLocal: StagedDocument?
    @State private var isUploading = false
    @FocusState private var composerFocused: Bool
    /// Padding the dock takes to stay above the software keyboard. The screen
    /// places its own bottom edge, so this comes from the keyboard's frame
    /// rather than from the system's avoidance of the pushed stack.
    @State private var keyboardInset: CGFloat = 0
    /// A starter prompt waiting to land in the dock, unsent.
    @State private var prefill: ComposerPrefill?
    /// Whether the viewport is being kept on the newest message. A drag that
    /// scrolls up releases it until the reader asks to come back.
    @State private var followsBottom = true
    @State private var scrollTask: Task<Void, Never>?
    @State private var reanchorTask: Task<Void, Never>?
    @State private var scrollWanted = false
    /// Whether the opening viewport was placed on the newest turn already.
    @State private var anchored = false
    /// Cleared when the reader takes over the scroll, so the opening anchor
    /// stops re-applying itself under their finger.
    @State private var anchorHolds = true
    /// Whether the end of the transcript is on screen; the jump control is only
    /// useful when it is not, and a bounce at the end must not be read as the
    /// reader leaving the newest message.
    @State private var bottomVisible = false
    /// Whether a finger is dragging the transcript right now. A followed page
    /// does not move while the reader's own gesture is still in flight: the two
    /// moves fight over the same offset and the page shakes.
    @State private var isDragging = false
    /// Laid-out heights, compared to tell a scrollable transcript from one that
    /// already fits the screen.
    /// Raw geometry is deliberately not published: every fractional layout
    /// measurement would otherwise invalidate this view and start another pass.
    @State private var scrollMetrics = TranscriptScrollMetrics()

    private var transcriptHeight: CGFloat {
        get { scrollMetrics.transcriptHeight }
        nonmutating set { scrollMetrics.transcriptHeight = newValue }
    }

    private var viewportHeight: CGFloat {
        get { scrollMetrics.viewportHeight }
        nonmutating set { scrollMetrics.viewportHeight = newValue }
    }

    /// Set once the opened conversation has been positioned, or once the
    /// reader takes the scroll. Until then an offset near the top is the
    /// opening layout, not a reader who reached the end of the history held.
    @State private var landed = false
    /// The transcript's scroll proxy, kept for taps that change the transcript
    /// outside its own update cycle.
    @State private var scrollProxy: ScrollViewProxy?

    let title: String
    /// Folder the Session runs in, for the journal's project fact.
    private let project: String?

    init(summary: SessionSummary, preloaded: [JSONValue] = [], model: AppModel) {
        self.model = model
        let blocked = summary.isSubagent
            ? "这是一个子代理会话，Host 只通过父会话提供它的内容。"
            : nil
        // A hint for the first paint only: the list's projection block is the
        // fold at its last read, and the stream's snapshot replaces it.
        let hinted = summary.projections?.values?["modelSelection"]?.decoded(ModelSelectionProjection.self)
        // The list's flags are a snapshot taken when the list was read; this
        // screen adopts the live facts the moment its control stream reports
        // them. Starting from `agentAvailable: false` therefore labelled a
        // running conversation as 已结束, so the opening state only claims a
        // running turn — never that the conversation has ended.
        _chat = StateObject(wrappedValue: ChatModel(
            sessionId: summary.sessionId,
            running: summary.running,
            agentAttached: summary.running || summary.agentAvailable,
            blank: summary.blank,
            cursor: summary.projections?.asOfSeq,
            blockedReason: blocked,
            preloaded: preloaded,
            selection: hinted.flatMap { $0.next ?? $0.lastUsed },
            workingDirectory: summary.projections?.values?["workingDirectory"]?.stringValue ?? summary.cwd,
            permission: summary.projections?.values?["permissions"]?["currentValue"]?.stringValue
        ))
        _progress = StateObject(wrappedValue: ProgressModel(sessionId: summary.sessionId))
        title = summary.displayTitle
        project = summary.folderName
    }

    /// Open a child Session through its parent's durable address.
    /// - Parameters:
    ///   - sessionId: child Session identity.
    ///   - title: page title.
    ///   - parentSessionId: Session that spawned the child.
    ///   - subagentMode: descriptor mode, or `unknown` to skip the Host's check.
    ///   - preloaded: events already fetched.
    init(
        sessionId: String,
        title: String,
        preloaded: [JSONValue] = [],
        parentSessionId: String? = nil,
        subagentMode: String? = nil,
        model: AppModel
    ) {
        self.model = model
        _chat = StateObject(wrappedValue: ChatModel(
            sessionId: sessionId,
            agentAttached: true,
            preloaded: preloaded,
            parentSessionId: parentSessionId,
            subagentMode: subagentMode
        ))
        _progress = StateObject(wrappedValue: ProgressModel(sessionId: sessionId))
        self.title = title
        project = nil
    }

    var body: some View {
        let _ = RenderProbe.count("ChatView.body")
        VStack(spacing: 0) {
            statusBar
            if let error = chat.errorMessage {
                ErrorBanner(message: error) {
                    chat.errorMessage = nil
                    chat.model = model
                    // The stream may still be retrying in the background, so the
                    // retry has to replace it rather than join it: `start` is a
                    // no-op while a follow task exists.
                    chat.retry(hub: model.hub)
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 6)
            }

            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 16) {
                        // Paging is driven by the measured 30 pt threshold
                        // below, not by a marker appearing during opening layout.
                        if let error = chat.earlierError {
                            Text(error)
                                .font(.caption2)
                                .foregroundStyle(TomatoToken.stateErrorPrimary)
                                .multilineTextAlignment(.center)
                                .frame(maxWidth: .infinity)
                        }
                        // The top of the transcript. The lazy stack realizes it
                        // only near the top, which is how an end-to-end run
                        // tells that the reader reached the oldest history held.
                        Color.clear
                            .frame(height: 1)
                            .accessibilityElement(children: .ignore)
                            .accessibilityIdentifier("chat.transcriptTop")
                            .accessibilityValue("\(chat.rows.count) 行")

                        if chat.isLoadingInitial, chat.rows.isEmpty {
                            // A skeleton of the conversation that is arriving,
                            // not a spinner: the page keeps its own geometry and
                            // shows what the first page will fill.
                            ChatSkeleton()
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .accessibilityIdentifier("chat.loadingInitial")
                        } else {
                            ForEach(chat.transcript.entries) { record in
                                Group {
                                    switch record.entry {
                                    case let .single(item):
                                        TranscriptItemRow(item: item) { AnyView(row($0)) }
                                            .equatable()
                                    case let .process(hole):
                                        ProcessGroup(hole: hole) { reveal($0, record: record) }
                                            .equatable()
                                    case let .turn(entry):
                                        TurnCard(
                                            entry: entry,
                                            streaming: entry.isRunning ? chat.streamingText : "",
                                            build: { AnyView(row($0)) },
                                            toggle: { toggle(entry, record: record) }
                                        )
                                        .equatable()
                                    }
                                }
                                .id(record.id)
                            }
                            // An answer being written shows inside its Turn's
                            // card; the persistent status strip names the phase.
                        }
                        if !chat.deliverables.isEmpty {
                            DeliverablesCard(files: chat.deliverables) { previewFile = $0 }
                        }
                        Color.clear
                            .frame(height: 1)
                            .id(transcriptBottomID)
                    }
                    .padding(.horizontal, 18)
                    .padding(.vertical, 16)
                    .background(
                        GeometryReader { geometry in
                            Color.clear
                                .preference(key: TranscriptHeightKey.self, value: geometry.size.height)
                                .preference(
                                    key: TranscriptOffsetKey.self,
                                    value: -geometry.frame(in: .named("sessionTranscriptScroll")).minY
                                )
                        }
                    )
                }
                .coordinateSpace(name: "sessionTranscriptScroll")
                // Keep `.top` invariant instead of flipping `.defaultScrollAnchor`
                // between `.top` and `.bottom` at runtime: runtime anchor flips
                // during keyboard/composer height changes displace LazyVStack's
                // realized window and leave the viewport blank until a pull-down.
                .defaultScrollAnchor(.top)
                .background(
                    GeometryReader { geometry in
                        Color.clear.preference(key: ViewportHeightKey.self, value: geometry.size.height)
                    }
                )
                .scrollDismissesKeyboard(.immediately)
                .scrollBounceBehavior(.basedOnSize, axes: .vertical)
                // Taps inside the transcript belong to the text, whose links open
                // files and pages; a tap gesture layered over it competed with
                // those links. A drag and the keyboard's own 收起 still dismiss
                // the keyboard.
                .simultaneousGesture(
                    DragGesture(minimumDistance: 12)
                        .onChanged { value in
                            isDragging = true
                            // Only a drag toward older messages takes the scroll
                            // over, and only when the end is not already on
                            // screen: a rubber band at the bottom is bounce, not
                            // the reader leaving the newest message. Releasing
                            // the follow there is what made the page jerk back
                            // up as a turn's files landed.
                            guard value.translation.height > 0, !bottomVisible else { return }
                            if followsBottom {
                                followsBottom = false
                            }
                            reanchorTask?.cancel()
                            reanchorTask = nil
                            anchorHolds = false
                            landed = true
                        }
                        // A short conversation cannot scroll, so the scroll
                        // dismissal alone would leave the keyboard up; any drag
                        // on a page that fits the screen puts it away.
                        .onEnded { _ in
                            isDragging = false
                            let fits = !transcriptOverflowsViewport(
                                contentHeight: transcriptHeight,
                                viewportHeight: viewportHeight
                            )
                            if composerFocused, fits {
                                composerFocused = false
                            }
                        }
                )
                .tomatoScrollEdge()
                // The bottom fade belongs to the transcript edge, never to the
                // composer: a top fade on the dock washed over the model /
                // permission chips and dimmed their top edge. On iOS 26 the
                // system hard edge already fades the bottom, so the custom
                // gradient stays only on older systems to avoid a double fade.
                .overlay(alignment: .bottom) {
                    if #unavailable(iOS 26.0) {
                        FadeOutToPage()
                            .frame(height: 24)
                            .allowsHitTesting(false)
                    }
                }
                .overlay(alignment: .bottomTrailing) {
                    if !followsBottom, !bottomVisible, !chat.rows.isEmpty {
                        jumpToLatest(proxy)
                    }
                }
                .overlay { welcomeOverlay }
                .onSessionTranscriptOffset { offset in
                    trackTranscriptOffset(offset, proxy: proxy)
                }
                // Cached rows can reach the top before the network snapshot
                // reveals whether older pages exist. Re-evaluate that same armed
                // reader position when either opening fact arrives.
                .onChange(of: chat.hasEarlier) { _, _ in
                    trackTranscriptOffset(scrollMetrics.offset, proxy: proxy)
                }
                .onChange(of: chat.isLoadingInitial) { _, _ in
                    trackTranscriptOffset(scrollMetrics.offset, proxy: proxy)
                }
                .onChange(of: chat.rows.count) { _, _ in scheduleScroll(proxy) }
                .onChange(of: chat.transcript.entries.count) { _, _ in scheduleScroll(proxy) }
                // A tool call appended to an open group grows the page without
                // changing either count above (the group keeps its identity);
                // the row count already fires for it, but a result settling in
                // place changes no count at all — follow the settled height too.
                .onChange(of: chat.runningTool?.callId) { _, _ in scheduleScroll(proxy) }
                // Stated as a whole value rather than a bare string so the
                // per-chunk stream reads the same here as everywhere else.
                .onChange(of: chat.streamingText == "") { _, _ in scheduleScroll(proxy) }
                .onChange(of: chat.deliverables.count) { _, _ in scheduleScroll(proxy) }
                // The turn's last update replaces the streaming text with the
                // durable Markdown row, whose height the lazy stack measures
                // after the change lands; follow it once more as it settles.
                .onChange(of: chat.isRunning) { was, running in
                    if was, !running {
                        scheduleScroll(proxy)
                    }
                }
                // The keyboard and the growing dock take height out of the
                // viewport. A transcript that was following the newest message
                // must keep it on screen instead of leaving blank space above
                // the dock.
                .onChange(of: composerFocused) { _, focused in
                    if focused,
                       transcriptOverflowsViewport(contentHeight: transcriptHeight, viewportHeight: viewportHeight)
                    {
                        reanchorToBottom(proxy)
                    }
                }
                // The keyboard's own frame decides the dock's clearance after
                // the focus change; the viewport is only short of the newest
                // message once that padding has landed.
                .onChange(of: keyboardInset) { _, inset in
                    if inset > 0,
                       transcriptOverflowsViewport(contentHeight: transcriptHeight, viewportHeight: viewportHeight)
                    {
                        reanchorToBottom(proxy)
                    }
                }
                .onPreferenceChange(TranscriptHeightKey.self) { height in
                    trackTranscriptHeight(height, proxy: proxy)
                }
                .onPreferenceChange(ViewportHeightKey.self) { height in
                    trackViewportHeight(height, proxy: proxy)
                }
                .task {
                    scrollProxy = proxy
                    await anchorNewestTurn(proxy)
                }
                .onAppear {
                    scrollProxy = proxy
                    openConversation()
                }
                // Debug-only hooks: their helpers compile out of a release
                // build, so the call sites must be guarded too.
                #if DEBUG
                // One entry point: six chained `.task` modifiers pushed this
                // view past the type-checker's budget.
                .task { await runDebugHooks(proxy) }
                #endif
            }
            // The composer sits on the screen's own bottom safe area. That
            // inset is the home indicator and nothing else once the tab bar is
            // hidden. Behind the dock the page continues to the physical edge
            // in its own fill: a material there tinted the band under the card
            // grey and drew a seam across the page, and the dock floats clear of
            // the transcript on its own soft shadow instead.
            //
            // With the keyboard up, the dock takes the band the keyboard covers
            // as padding, so the input line stays above it instead of behind it.
            composer
                .padding(.bottom, keyboardInset)
                .background {
                    TomatoSurface.page.ignoresSafeArea(edges: .bottom)
                }
        }
        .background(TomatoSurface.page)
        // Messages carry Markdown links. A path on the Mac, or a tomato://
        // address, is this app's business; everything else belongs to the system.
        .environment(\.openURL, OpenURLAction { openLink($0) })
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        // A conversation is a focused task: the composer owns the bottom edge,
        // and the destination control stays on the root list behind it.
        .toolbar(.hidden, for: .tabBar)
        // The dock places itself from the keyboard's frame, so the system must
        // not move this screen a second time.
        .ignoresSafeArea(.keyboard, edges: .bottom)
        // The dock's own key puts the keyboard away, and no keyboard accessory
        // is added: an accessory bar draws over the input line, the band this
        // screen owns.
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)) { note in
            adoptKeyboard(note)
        }
        .sheet(item: $detail) { item in
            if let tool = item.tool {
                ToolDetailSheet(tool: tool)
                    .tomatoSheet()
            }
        }
        .sheet(isPresented: $showsAgent) {
            AgentSheet(
                sessionId: chat.sessionId,
                preset: chat.agentPreset,
                usage: chat.usage,
                running: chat.isRunning,
                model: chat.modelSelection?.model
            )
            .tomatoSheet()
        }
        // A centered modal card rather than the system dialog or an anchored
        // popover: the system drew one filled destructive button where two
        // actions belong, and the popover hung below the navigation bar over
        // the transcript's first rows. The scrim makes the question the
        // screen's own focus; a tap outside the card cancels.
        .overlay {
            if let option = pendingPermission {
                ZStack {
                    Color.black.opacity(0.25)
                        .onTapGesture { pendingPermission = nil }
                    PermissionConfirmCard(
                        title: PermissionPresentation.confirmationTitle(option.value),
                        message: PermissionPresentation.confirmationMessage(option),
                        confirmTitle: "启用\(PermissionPresentation.label(option))"
                    ) {
                        pendingPermission = nil
                        Task { await chat.setPermission(option.value) }
                    } onCancel: {
                        pendingPermission = nil
                    }
                }
                .ignoresSafeArea()
                .transition(.opacity)
                .accessibilityAddTraits(.isModal)
            }
        }
        .animation(.easeOut(duration: 0.18), value: pendingPermission != nil)
        .sheet(isPresented: $showsProgress) {
            ProgressSheet(progress: progress)
                .tomatoSheet([.large])
        }
        .sheet(item: $previewFile) { file in
            FilePreviewSheet(file: file)
                .tomatoFullSheet()
        }
        .sheet(item: $previewPhoto) { photo in
            if let image = chat.photos.image(for: photo.id) {
                ImagePreviewSheet(image: image)
                    .tomatoFullSheet()
                    .presentationBackground(.black)
            }
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active:
                chat.resume(hub: model.hub)
            case .background:
                // A suspended app cannot read its socket; reconnecting is the
                // only way back, so the loop stops instead of tightening.
                chat.stop()
            default:
                break
            }
        }
        // The list's repair read is the only traffic left when the Host goes
        // away. A read that succeeds after failures means it answers again, so a
        // conversation left "离线" rejoins without the reader reopening it. The
        // observation lives in a zero-size bridge: this body no longer subscribes
        // to `AppModel`, so the tick cannot be observed here directly.
        .background(ChatHostBridge(chat: chat))
        // The list follows the Host's own notifications, so the conversation
        // takes its liveness from there: a turn that starts after this screen
        // opened, or before it in a page that begins mid-turn, is the same fact.
        // The read lives in a zero-size bridge so a status change in any Session
        // does not re-render this transcript.
        .background(LivenessBridge(sessionId: chat.sessionId, chat: chat))
        // The transcript is long enough that a finished turn can end off screen.
        // A short haptic plus a spoken notice is how the reader learns about it
        // without watching the header.
        .onChange(of: chat.isRunning) { was, running in
            guard was, !running else { return }
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            UIAccessibility.post(notification: .announcement, argument: "Tomato 已完成回答")
        }
        .onChange(of: pendingHere.count) { before, after in
            guard after > before else { return }
            UINotificationFeedbackGenerator().notificationOccurred(.warning)
        }
        .onDisappear {
            // The edge swipe leaves this screen before the keyboard reacts; let
            // go of it here so the list does not open with the dock's inset.
            composerFocused = false
            // A finger that left with the screen never reports its own end; a
            // stuck flag would hold the next follow for good.
            isDragging = false
            reanchorTask?.cancel()
            reanchorTask = nil
            scrollTask?.cancel()
            scrollTask = nil
            chat.stop()
            Task { await live.end() }
        }
        // The island mirrors the turn: it starts with the first running state,
        // follows the pending count, and ends once the Session settles.
        .task(id: islandState) { await syncIsland() }
        // One catalog read for the whole Host; the composer's chips read names
        // and levels from it, and a failure stays in the sheet.
        .task { await models.load(hub: model.hub) }
        .task { await adoptCachedPreview() }
        .task { await chat.loadPermissions(hub: model.hub) }
    }
}

/// The cached preview a cold open paints first, and the links a message carries.
extension ChatView {
    /// Paint the buffered page without decoding it on the main actor; the
    /// network opening page still replaces it once it lands.
    private func adoptCachedPreview() async {
        let warm = await model.cachedEventsAsync(chat.sessionId)
        chat.adoptPreview(warm)
    }

    /// Open one link a message carried.
    ///
    /// An absolute path names a file on the Mac, which the phone cannot open
    /// locally; the Host's download route serves it, so the tap opens the same
    /// preview the deliverables card uses. A relative path resolves against the
    /// Session's working directory when one is known; with none, the app does
    /// not guess one.
    /// - Parameter url: destination the Markdown renderer produced.
    /// - Returns: whether this app handled the link.
    private func openLink(_ url: URL) -> OpenURLAction.Result {
        switch ChatLink(url, base: chat.workingDirectory) {
        case let .hostFile(path):
            composerFocused = false
            previewFile = DeliveredFile(path: path, description: nil, seq: nil)
            return .handled
        case let .appRoute(route):
            composerFocused = false
            model.handle(route)
            return .handled
        case .external:
            return .systemAction
        case .unresolved:
            return .discarded
        }
    }
}

// MARK: - Status and content

extension ChatView {
    // MARK: - Status

    /// Rejoins the conversation when the Host answers again, without subscribing
    /// this transcript's body to every `AppModel` publish.
    private struct ChatHostBridge: View {
        @EnvironmentObject private var model: AppModel
        let chat: ChatModel

        var body: some View {
            Color.clear
                .frame(width: 0, height: 0)
                .allowsHitTesting(false)
                .onChange(of: model.hostReachableTick) { _, _ in
                    chat.resume(hub: model.hub)
                }
        }
    }

    /// Forwards the published liveness of this one conversation into its model.
    ///
    /// It reads the single value `AppModel.liveness(of:)` returns from the
    /// published list, not an array or a collection, so the owner is woken by a
    /// list change but SwiftUI compares one value: only a change to this
    /// conversation's own turn or Agent facts redraws this transcript.
    private struct LivenessBridge: View {
        @EnvironmentObject private var model: AppModel
        let sessionId: String
        let chat: ChatModel

        var body: some View {
            Color.clear
                .frame(width: 0, height: 0)
                .allowsHitTesting(false)
                .onChange(of: model.liveness(of: sessionId)) { _, next in
                    guard let next else { return }
                    chat.adopt(running: next.running, agentAttached: next.agentAttached)
                }
        }
    }

    /// One line that says what the conversation is doing: whether it is live,
    /// ended, or reconnecting. The composer never depends on it, because a
    /// prompt travels over HTTP and the stream only delivers the answer.
    private var statusBar: some View {
        ChatStatusStrip(
            activity: activity,
            startedAt: activityStartedAt,
            note: restingNote,
            onAnswer: { showsPendings = true },
            onRetry: { chat.retry(hub: model.hub) },
            onOpenProgress: { showsProgress = true },
            onOpenAgent: { showsAgent = true }
        )
    }

    /// The Session's permission preset: what the Agent may do on this Mac.
    /// The chip now sits in the composer's `.cchip` row; this handler keeps the
    /// same confirmation gate for full access and Auto review.
    private func pickPermission(_ option: PermissionCatalogWire.Option) {
        guard option.value != chat.currentPermission else { return }
        if PermissionPresentation.needsConfirmation(option.value) {
            pendingPermission = option
        } else {
            Task { await chat.setPermission(option.value) }
        }
    }

    /// The phase this conversation is in, in the order a reader would notice:
    /// a blocked request outranks a running turn, a dropped stream outranks
    /// both, and the turn's own work is read from the newest rows.
    private var activity: ChatActivity {
        switch chat.link {
        case let .retrying(attempt):
            return .reconnecting(attempt: attempt)
        case let .offline(reason):
            return .offline(reason)
        case .connecting, .live:
            break
        }
        if !pendingHere.isEmpty {
            return .waiting(count: pendingHere.count)
        }
        guard chat.isRunning else {
            return .idle(chat.state)
        }
        if !chat.streamingText.isEmpty {
            return .writing
        }
        if let running = chat.runningTool {
            return .tool(name: running.name)
        }
        return chat.awaitingTurn ? .sending : .thinking
    }

    /// When the phase began, in the Host's milliseconds.
    private var activityStartedAt: Double? {
        chat.runningTool?.startedAt ?? chat.turnStartedAt
    }

    /// Whether the conversation still shows its welcome.
    ///
    /// A running turn without words draws its own live row, so an empty
    /// transcript under one is not the welcome state; neither is a transcript
    /// still loading, one with an earlier page to load, one that only carries
    /// deliverables, or one whose owner is already typing. A conversation whose
    /// opening was reported as failed keeps its banner and shows none either:
    /// inviting a first message over a transcript that never arrived would
    /// describe the wrong page.
    private var showsWelcome: Bool {
        !chat.isLoadingInitial
            && !composerFocused
            && chat.errorMessage == nil
            && !chat.hasEarlier
            && chat.rows.isEmpty
            && chat.streamingText.isEmpty
            && chat.deliverables.isEmpty
            && !activity.showsInTranscript
    }

    /// The first screen of a conversation is its welcome, not empty canvas. It
    /// centers in the viewport and scrolls when a large type size makes it taller
    /// than the screen.
    @ViewBuilder
    private var welcomeOverlay: some View {
        if showsWelcome {
            GeometryReader { geometry in
                ScrollView {
                    ConversationWelcome(state: chat.state) { prompt in
                        prefill = ComposerPrefill(text: prompt)
                    }
                    .padding(.horizontal, 20)
                    .frame(minHeight: geometry.size.height, alignment: .center)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
        }
    }

    private var restingNote: String? {
        if chat.isOpening {
            return "正在读取最新消息，稍后可发送"
        }
        switch chat.link {
        case .connecting:
            return chat.isLoadingInitial ? "正在加载对话…" : "正在连接 Host…"
        case .live:
            // A failed Turn says so on its own line in the transcript, under its
            // prompt; the header does not repeat it.
            return chat.state == .ended ? "发送消息可重新开始" : nil
        case .retrying, .offline:
            // The activity pill already names the reconnect; a second note would
            // say the same thing twice.
            return nil
        }
    }

    // MARK: - Model

    // MARK: - Content

    @ViewBuilder
    private func row(_ item: ChatItem) -> some View {
        switch item.kind {
        case .user:
            UserRow(
                text: item.text,
                images: item.images,
                photos: chat.photos,
                open: { previewPhoto = $0 },
                needs: { chat.loadImage($0) }
            )
            .equatable()
            .opacity(item.pending ? 0.7 : 1)
        case .assistant:
            AssistantRow(text: item.text, pending: item.pending, truncated: item.storedTruncated, cacheKey: item.id)
                .equatable()
        case .tool:
            if let tool = item.tool {
                HStack(alignment: .top, spacing: 10) {
                    ChatTurnRail(icon: "cpu")
                    ToolCard(tool: tool) { detail = item }
                        .equatable()
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        case .context:
            // Injected context no longer reaches the transcript; the fold drops
            // it, so this branch stays only to keep the row kinds exhaustive.
            EmptyView()
        case .notice:
            Text(item.text)
                .font(.caption)
                .foregroundStyle(TomatoToken.labelDimmed)
                .frame(maxWidth: .infinity)
        }
    }

    /// What the island would show, as one comparable value.
    private var islandState: String {
        "\(chat.isRunning)-\(pendingHere.count)-\(chat.streamingText.isEmpty ? "idle" : "streaming")-\(activity.title)"
    }

    /// Push the current state into the Live Activity, starting it on the first
    /// running turn and ending it when everything settles.
    private func syncIsland() async {
        let pending = pendingHere.count
        // The island carries the same phase the header names, so the Lock Screen
        // and the conversation never describe the turn differently.
        let detail = activity.showsElapsed ? activity.title : ""
        if chat.isRunning || pending > 0 {
            if await live.isActive {
                await live.update(running: chat.isRunning, detail: detail, pending: pending)
            } else {
                await live.begin(sessionId: chat.sessionId, title: title, detail: detail)
            }
        } else {
            await live.end()
        }
    }

    /// Requests raised by this very conversation, so the card sits with the turn
    /// that is blocked instead of in a separate list.
    private var pendingHere: [PendingInteraction] {
        interactions.pending.filter { $0.sessionId == chat.sessionId }
    }

    /// The picker one chip opens.
    @ViewBuilder
    private func pickerSheet(_ which: ModelPicker) -> some View {
        switch which {
        case .model:
            ModelPickerSheet(chat: chat, models: models, hub: model.hub)
        case .reasoning:
            ReasoningSheet(chat: chat, models: models, hub: model.hub)
        }
    }

    /// The dock, plus the one thing it decides: what the agent is told about
    /// its owner before reading the prompt.
    private var composer: some View {
        // The composer draws the pending line itself, so this stack adds nothing
        // above it.
        VStack(spacing: 0) {
            ComposerView(
                isFocused: $composerFocused,
                isRunning: chat.isRunning,
                // A prompt sent before the newest history lands would be
                // answered against a log this screen has not seen yet.
                canSend: model.hub != nil && !chat.isOpening,
                hub: model.hub,
                onSend: { outgoing, images in
                    let receipt = staged?.receiptId
                    staged = nil
                    stagedLocal = nil
                    followsBottom = true
                    journal.recordPrompt(outgoing, project: project, carriedPhoto: !images.isEmpty)
                    // Personal context now lives on the Host: the phone proposes
                    // habits as candidates and stops appending them to every prompt.
                    Task { await chat.send(outgoing, images: images, receiptId: receipt) }
                },
                onCancel: { Task { await chat.cancel() } },
                onPickDocument: { url, accessed in
                    Task { await uploadDocument(url, accessed: accessed) }
                },
                stagedDocument: stagedLocal,
                onRemoveDocument: {
                    staged = nil
                    stagedLocal = nil
                },
                prefill: prefill,
                pending: pendingHere,
                onAnswer: { showsPendings = true },
                modelTitle: modelChipTitle,
                effortTitle: effortChipTitle,
                effortIsActive: effortIsActive,
                isSwitchingModel: chat.isSwitchingModel,
                onOpenModel: { picker = .model },
                onOpenReasoning: { picker = .reasoning },
                permissionCurrent: chat.currentPermission,
                permissionOptions: chat.permissionOptions,
                permissionBusy: chat.isChangingPermission,
                permissionError: chat.permissionError,
                onPickPermission: pickPermission,
                collapse: { collapseComposer() },
                lowerKeyboard: { composerFocused = false }
            )
            .sheet(item: $picker) { which in
                pickerSheet(which)
                    .tomatoSheet()
            }
        }
        .sheet(isPresented: $showsPendings) {
            InteractionSheet(center: interactions)
                .tomatoSheet()
        }
    }

    /// Stage the bundled sample document when the test run asks for it.
    ///
    /// Present only with `-TOMATO_STAGE_SAMPLE`; a release build never uploads
    /// without the owner choosing a file.
    private func stageDebugSampleIfAsked() {
        #if DEBUG
            guard ProcessInfo.processInfo.arguments.contains("-TOMATO_STAGE_SAMPLE"),
                  staged == nil,
                  let url = Bundle.main.url(forResource: "sample", withExtension: "pdf")
            else { return }
            Task { await uploadDocument(url, accessed: false) }
        #endif
    }

    /// Read a chosen document and stage it on the Host.
    /// - Parameter url: the file the document picker returned.
    private func uploadDocument(_ url: URL, accessed: Bool) async {
        guard let hub = model.hub else {
            if accessed {
                url.stopAccessingSecurityScopedResource()
            }
            return
        }
        isUploading = true
        defer {
            isUploading = false
            if accessed {
                url.stopAccessingSecurityScopedResource()
            }
        }
        do {
            let data = try Data(contentsOf: url)
            let staged = try await hub.uploadDocument(
                sessionId: chat.sessionId,
                name: url.lastPathComponent,
                data: data
            )
            self.staged = staged
            // The Host receipt names the upload but cannot serve the bytes back,
            // so the chip keeps the local copy it previews.
            stagedLocal = StagedDocument(name: staged.name, data: data)
        } catch {
            chat.errorMessage = describe(error)
            AppLog.error(.ui, "上传文档失败", detail: "\(url.lastPathComponent)：\(describe(error))")
        }
    }

    private func jumpToLatest(_ proxy: ScrollViewProxy) -> some View {
        Button {
            followsBottom = true
            withAnimation(.easeOut(duration: 0.2)) { proxy.scrollTo("bottom", anchor: .bottom) }
        } label: {
            Image(systemName: "arrow.down")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(TomatoToken.labelPrimary)
                .frame(width: 36, height: 36)
                .tomatoGlass(in: Circle())
                // The glass circle stays 36 pt; the touch target meets 44 pt.
                .contentShape(Circle().inset(by: -4))
        }
        .buttonStyle(TomatoPressableStyle())
        .padding(.trailing, 14)
        .padding(.bottom, 10)
        .accessibilityLabel("回到最新")
    }

    // MARK: - Scrolling

    /// Record one laid-out height and coalesce the follow needed after a shrink.
    ///
    /// Never scroll directly from this preference callback: scrolling changes
    /// the lazy stack's layout, which reports another height and can recursively
    /// re-enter this callback thousands of times. The normal scroll queue breaks
    /// that feedback loop and keeps the end anchored after the layout settles.
    /// - Parameters:
    ///   - height: the transcript's content height now.
    ///   - proxy: the transcript's scroll proxy.
    private func trackTranscriptHeight(_ height: CGFloat, proxy: ScrollViewProxy) {
        RenderProbe.count("ChatView.trackHeight")
        guard let update = transcriptHeightUpdate(
            previousHeight: transcriptHeight,
            nextHeight: height,
            followsBottom: followsBottom
        ) else { return }
        transcriptHeight = update.height
        if update.shouldFollowBottom {
            scheduleScroll(proxy)
        }
    }

    /// Start a page only after the reader has dragged toward older messages and
    /// the laid-out transcript reaches 30 pt from the scrollport's top.
    private func trackTranscriptOffset(_ offset: CGFloat, proxy: ScrollViewProxy) {
        scrollMetrics.offset = offset
        // Whether the newest line is on screen comes from the offset, not from a
        // sentinel appearing and disappearing: a bounce at the end removes the
        // marker for a moment, which used to flick the jump control and release
        // the follow mid-gesture. The slack absorbs a measured content height and
        // the scroll view's own content size disagreeing by padding.
        if transcriptHeight > 0, viewportHeight > 0 {
            let atEnd = offset >= transcriptHeight - viewportHeight - 24
            if atEnd != bottomVisible {
                bottomVisible = atEnd
            }
        }
        // Reaching the top is the whole gesture: no second arming drag. The
        // opening layout sits far from the top until `landed`, and a page that
        // fits the screen has nothing older held or on the Host.
        guard landed, shouldLoadEarlier(
            scrollOffset: offset,
            hasEarlier: chat.hasEarlier || chat.hiddenRowCount > 0,
            isLoading: chat.isLoadingInitial || chat.isLoadingEarlier
        ) else { return }
        Task { await autoLoadEarlier(proxy) }
    }

    /// Record viewport geometry without publishing every measurement.
    ///
    /// A dock that grows or shrinks moves this edge on every keystroke, so the
    /// page is only re-anchored when it already had somewhere to scroll to: a
    /// conversation that still fits the screen keeps its rows exactly where the
    /// reader is reading them.
    private func trackViewportHeight(_ height: CGFloat, proxy: ScrollViewProxy) {
        RenderProbe.count("ChatView.trackViewportHeight")
        guard height.isFinite, abs(viewportHeight - height) > 0.5 else { return }
        let wasScrollable = transcriptOverflowsViewport(
            contentHeight: transcriptHeight,
            viewportHeight: viewportHeight
        )
        viewportHeight = height
        guard wasScrollable else { return }
        reanchorToBottom(proxy)
    }

    #if DEBUG
        /// Run every debug-only hook this screen offers.
        /// - Parameter proxy: the transcript's scroll proxy.
        @MainActor
        private func runDebugHooks(_ proxy: ScrollViewProxy) async {
            await scaleBenchIfAsked()
            await autoscrollTranscriptIfAsked(proxy)
            await pageBackIfAsked()
            stageDebugSampleIfAsked()
            await simulateKeyboardIfAsked()
        }

        /// Announce a keyboard of a given height, for a simulator that has no
        /// software keyboard of its own to raise. Present only with
        /// `-TOMATO_FAKE_KEYBOARD <points>`.
        @MainActor
        private func simulateKeyboardIfAsked() async {
            let arguments = ProcessInfo.processInfo.arguments
            guard let index = arguments.firstIndex(of: "-TOMATO_FAKE_KEYBOARD"),
                  arguments.indices.contains(index + 1),
                  let height = Double(arguments[index + 1]), height > 0,
                  let window = WindowSafeArea.keyWindow
            else { return }
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            let frame = window.convert(
                CGRect(
                    x: 0,
                    y: window.bounds.maxY - height,
                    width: window.bounds.width,
                    height: height
                ),
                to: window.screen.coordinateSpace
            )
            NotificationCenter.default.post(
                name: UIResponder.keyboardWillChangeFrameNotification,
                object: nil,
                userInfo: [UIResponder.keyboardFrameEndUserInfoKey: frame]
            )
        }

        /// Run the ten-thousand-message scale run once, then leave the screen
        /// alone. Present only with `-TOMATO_SCALE_BENCH`.
        @MainActor
        private func scaleBenchIfAsked() async {
            guard ProcessInfo.processInfo.arguments.contains("-TOMATO_SCALE_BENCH") else { return }
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            await chat.runScaleBenchmark()
        }

        /// Page backwards a fixed number of times without XCUITest, so the log
        /// records each earlier page's cost. Present only with
        /// `-TOMATO_PAGE_BACK <n>`.
        @MainActor
        private func pageBackIfAsked() async {
            let arguments = ProcessInfo.processInfo.arguments
            guard let index = arguments.firstIndex(of: "-TOMATO_PAGE_BACK"),
                  arguments.indices.contains(index + 1),
                  let count = Int(arguments[index + 1]), count > 0
            else { return }
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            AppLog.mark("分页测量开始")
            for step in 0 ..< count {
                guard chat.hasEarlier else { break }
                await chat.loadEarlier()
                try? await Task.sleep(nanoseconds: 600_000_000)
                AppLog.info(.ui, "分页测量 \(step + 1) / \(count)", detail: "\(chat.rows.count) 行")
            }
            AppLog.mark("分页测量结束")
        }

        /// Step through a long transcript without XCUITest, so the frame log
        /// measures the Markdown rows themselves. Present only with
        /// `-TOMATO_AUTOSCROLL_CHAT`.
        /// - Parameter proxy: the transcript's scroll proxy.
        @MainActor
        private func autoscrollTranscriptIfAsked(_ proxy: ScrollViewProxy) async {
            guard ProcessInfo.processInfo.arguments.contains("-TOMATO_AUTOSCROLL_CHAT") else { return }

            var ids: [String] = []
            for _ in 0 ..< 30 {
                ids = chat.transcript.entries.map(\.id)
                if ids.count > 10 {
                    break
                }
                try? await Task.sleep(nanoseconds: 200_000_000)
            }
            guard ids.count > 10 else { return }

            AppLog.mark("自动滚动")
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            let step = max(1, ids.count / 20)
            let targets = stride(from: 0, to: ids.count, by: step).map { ids[$0] }
            for id in targets {
                withAnimation(.linear(duration: 0.25)) {
                    proxy.scrollTo(id, anchor: .top)
                }
                try? await Task.sleep(nanoseconds: 280_000_000)
            }
            for id in targets.reversed() {
                withAnimation(.linear(duration: 0.25)) {
                    proxy.scrollTo(id, anchor: .top)
                }
                try? await Task.sleep(nanoseconds: 280_000_000)
            }
            AppLog.info(.ui, "对话自动滚动结束", detail: "\(ids.count) 行")
        }
    #endif

    /// Open a settled conversation at the start of its newest turn.
    /// Land the opened conversation on its newest Turn: its prompt at the top
    /// of the screen with the answer under it. A live Turn is still writing, so
    /// its newest text is the news and the transcript follows that instead.
    ///
    /// Positioned once, after the opening page is on screen. The opening
    /// snapshot can add older Turns above what a cached page painted, and a
    /// position taken before it moved under those rows.
    /// - Parameter proxy: the transcript's scroll proxy.
    private func anchorNewestTurn(_ proxy: ScrollViewProxy) async {
        guard !anchored else { return }
        anchored = true
        defer { landed = true }
        // Up to ten seconds on a slow link; the opening is usually a fraction.
        for _ in 0 ..< 40 where chat.isOpening || chat.isLoadingInitial {
            guard anchorHolds, !Task.isCancelled else { return }
            try? await Task.sleep(nanoseconds: 250_000_000)
        }
        guard anchorHolds, !chat.transcript.entries.isEmpty else { return }
        if chat.isRunning {
            followsBottom = true
            return
        }
        // The opening's rows need one settled layout before the page has a
        // height to compare and a position to hold.
        await settleHeight()
        // A conversation that fits the screen is already aligned at its top.
        guard anchorHolds, viewportHeight > 0, transcriptHeight > viewportHeight + 4,
              let target = landingTarget
        else { return }
        followsBottom = false
        proxy.scrollTo(target, anchor: .top)
        // Rows above the target were placed from estimates and grow as they
        // take their real heights, which carries the target down the page.
        // Bring it back each time the measured height says that is still
        // happening; two quiet reads end it, and so does the reader's scroll.
        var measured = transcriptHeight
        var quiet = 0
        for _ in 0 ..< 12 {
            try? await Task.sleep(nanoseconds: 120_000_000)
            guard anchorHolds, !Task.isCancelled, quiet < 2 else { return }
            if abs(transcriptHeight - measured) > 0.5 {
                proxy.scrollTo(target, anchor: .top)
                measured = transcriptHeight
                quiet = 0
            } else {
                quiet += 1
            }
        }
    }

    /// Wait for the transcript's measured height to hold still across two
    /// reads, so a position taken afterwards is not moved by pending layout.
    private func settleHeight() async {
        var last: CGFloat = -1
        var steady = 0
        for _ in 0 ..< 20 {
            try? await Task.sleep(nanoseconds: 80_000_000)
            if transcriptHeight > 0, abs(transcriptHeight - last) <= 0.5 {
                steady += 1
                if steady >= 2 {
                    return
                }
            } else {
                steady = 0
            }
            last = transcriptHeight
        }
    }

    /// Where an opened conversation lands: the newest Turn, or the newest
    /// prompt outside any Turn.
    private var landingTarget: String? {
        chat.transcript.entries.last { record in
            switch record.entry {
            case .turn: true
            case let .single(item): item.kind == .user
            case .process: false
            }
        }?.id
    }

    /// Open or close one Turn's process from a tap on its line.
    /// - Parameters:
    ///   - entry: the Turn whose line was tapped.
    ///   - record: the position that draws it.
    private func toggle(_ entry: TurnEntry, record: TranscriptRecord) {
        guard entry.hasProcess else { return }
        withAnimation(.easeOut(duration: 0.18)) {
            chat.setFold(record.id, open: !entry.open)
        }
        // The process opens under the line the reader tapped, so the line
        // stays where it is; one following the end keeps following it as the
        // page grows below.
        if followsBottom, let proxy = scrollProxy {
            scheduleScroll(proxy)
        }
    }

    /// Put a followed transcript back on its newest line after a layout change.
    ///
    /// Cancels any previous in-flight reanchor task so keyboard animation and
    /// multi-line composer growth coalesce into a single bottom settle after the
    /// viewport stops moving, instead of piling up concurrent `scrollTo` bursts
    /// that fight `LazyVStack` layout and blank the visible rows.
    /// - Parameter proxy: the transcript's scroll proxy.
    private func reanchorToBottom(_ proxy: ScrollViewProxy) {
        guard followsBottom else { return }
        reanchorTask?.cancel()
        reanchorTask = Task { @MainActor in
            // Let the keyboard / composer height change settle before scrolling.
            try? await Task.sleep(nanoseconds: 220_000_000)
            guard !Task.isCancelled, !isDragging, followsBottom, transcriptOverflowsViewport(
                contentHeight: transcriptHeight,
                viewportHeight: viewportHeight
            ) else { return }
            // Pin the end-of-page marker so the newest content is always realized
            // and a growing card settles downward instead of under the reader.
            scrollTranscript(proxy, plan: followPlan(), force: false, animated: false)
        }
    }

    /// Where a followed transcript keeps the newest text right now.
    ///
    /// The end of the page, not a row's top edge: an answer that outgrows the
    /// screen would otherwise be pinned above its last line and pulled back on
    /// the next chunk, which is the shake a followed transcript showed on every
    /// burst.
    /// - Returns: the plan for the current stream and entry list.
    private func followPlan() -> TranscriptScrollPlan {
        // The end-of-page marker, not the last row: a turn's files card grows
        // under the rows, and pinning a row's bottom to the viewport bottom makes
        // the first pass land on a frame the layout has not measured yet — the
        // page jumps to the top of the card and then to its bottom. The marker
        // below the card always names the true end.
        transcriptScrollPlan(
            streamingID: chat.streamingText.isEmpty ? nil : transcriptBottomID,
            entries: chat.transcript.entries.map(\.id),
            bottomID: transcriptBottomID
        )
    }

    /// Keep a followed transcript on its newest line.
    ///
    /// The move is not animated. A streamed answer grows several times a second,
    /// and an animated `scrollTo` on a page that is already being laid out
    /// restarts from the offset the previous one had reached: the page drifts up
    /// and snaps back frame after frame. Jumping to the end once per burst shows
    /// the same latest text, without that fight. A move only when the page fits
    /// the screen still asks for nothing.
    ///
    /// The task lives until the transcript stops changing rather than ending
    /// after one quiet pass: a chunk that arrived while the task slept used to
    /// be dropped, and the answer then left the page for good. It also ends as
    /// soon as the reader takes the scroll.
    /// - Parameter proxy: the transcript's scroll proxy.
    private func scheduleScroll(_ proxy: ScrollViewProxy) {
        RenderProbe.count("ChatView.scheduleScroll")
        if !scrollWanted {
            scrollWanted = true
        }
        guard scrollTask == nil else { return }
        scrollTask = Task { @MainActor in
            while true {
                while scrollWanted {
                    scrollWanted = false
                    try? await Task.sleep(nanoseconds: 60_000_000)
                    guard !isDragging, followsBottom,
                          transcriptHeight > viewportHeight + 4
                    else { continue }
                    scrollTranscript(proxy, plan: followPlan(), force: false, animated: false)
                }
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                // A new burst, a finished turn, or the reader's own scroll ends
                // the wait so the next update follows immediately.
                if scrollWanted || !followsBottom {
                    if !followsBottom {
                        scrollTask = nil
                        return
                    }
                    continue
                }
                scrollTask = nil
                return
            }
        }
    }

    /// Keep the dock above the keyboard.
    ///
    /// The system's own avoidance does not reach this pushed screen, so the
    /// dock's clearance comes from the keyboard's end frame: the part of the
    /// keyboard that rises above the window's bottom safe area is exactly the
    /// padding the dock takes.
    /// - Parameter note: a `keyboardWillChangeFrame` notification.
    private func adoptKeyboard(_ note: Notification) {
        guard let keyboard = KeyboardInset.frame(from: note),
              let window = WindowSafeArea.keyWindow
        else { return }
        let padding = KeyboardInset.dockPadding(
            keyboardFrame: keyboard,
            windowFrame: window.convert(window.bounds, to: window.screen.coordinateSpace),
            safeBottom: window.safeAreaInsets.bottom
        )
        guard abs(padding - keyboardInset) > 0.5 else { return }
        withAnimation(KeyboardInset.animation(from: note)) { keyboardInset = padding }
    }

    /// Put the keyboard away from the dock's own key.
    ///
    /// Dropping focus is enough: the field owns the focus binding, so it lets go
    /// of the keyboard itself and the transcript's inset follows in the same
    /// update instead of waiting out a second animation.
    private func collapseComposer() {
        composerFocused = false
    }

    /// Start following the conversation on screen: keep its newest pages, let
    /// the screen's list teach it how old a reading can be, and paint a page
    /// the list warmed before this screen opened.
    private func openConversation() {
        let id = chat.sessionId
        AppLog.screen("对话 \(id.prefix(8))")
        AppLog.info(
            .ui,
            "打开对话 \(id.prefix(8))",
            detail: "\(chat.rows.count) 行 · \(chat.deliverables.count) 个交付物"
        )
        let warm = model.previews.page(for: id) ?? []
        chat.onTranscriptRead = { events in
            model.cacheTranscript(events, sessionId: id)
        }
        chat.model = model
        chat.start(hub: model.hub)
        chat.adoptPreview(warm)
    }

    /// Apply one scroll plan.
    /// - Parameters:
    ///   - proxy: the transcript's scroll proxy.
    ///   - plan: the row to pin.
    ///   - force: move even when the transcript fits the screen.
    ///   - animated: animate the move; the per-burst follow never does.
    private func scrollTranscript(
        _ proxy: ScrollViewProxy,
        plan: TranscriptScrollPlan,
        force: Bool,
        animated: Bool
    ) {
        RenderProbe.count("ChatView.scrollTranscript")
        guard let anchor = plan.anchor else { return }
        if animated || force {
            withAnimation(.easeOut(duration: 0.18)) { proxy.scrollTo(anchor, anchor: .bottom) }
        } else {
            proxy.scrollTo(anchor, anchor: .bottom)
        }
    }

    /// Open or close one turn's tool calls from a tap on their line.
    ///
    /// The fold is the transcript's state rather than each group's own, so the
    /// height change and the scroll that keeps the newest text in view are one
    /// transaction: the line opens and the page settles without a jump.
    /// - Parameters:
    ///   - anchor: the step the tap would show.
    ///   - record: the position whose line was tapped.
    private func reveal(_ anchor: ChatItem, record: TranscriptRecord) {
        let entry = record.entry
        guard case let .process(hole) = entry, !hole.steps.isEmpty else { return }
        let records = chat.transcript.entries
        guard let index = records.firstIndex(where: { $0.id == entry.id }) else { return }
        let opens = !hole.open
        if hole.running, !opens, chat.streamingText.isEmpty {
            // A live turn whose work the reader folded by hand, with no answer
            // written yet: the step itself is what they asked to see.
            detail = anchor
            return
        }
        followsBottom = true
        withAnimation(.easeOut(duration: 0.18)) {
            // The model remembers the choice: another publish regroups the
            // window, and a fold kept only in the published array would snap
            // back shut on the next frame.
            chat.setFold(entry.id, open: opens)
        }
        // The proxy is held rather than captured by the scroll handlers, which
        // run beside the render pass; the move needs a proxy of its own.
        if let proxy = scrollProxy {
            // Unanimated for the same reason the follow is: the list is being
            // laid out at the new height while this runs.
            let anchor = records.indices.contains(index + 1) ? records[index + 1].id : transcriptBottomID
            scrollTranscript(proxy, plan: .follow(id: anchor), force: true, animated: false)
        }
    }

    /// Load the next older page after the measured, reader-driven 30 pt trigger.
    /// The opening layout alone does not fetch pages nobody asked for.
    private func autoLoadEarlier(_ proxy: ScrollViewProxy) async {
        guard !chat.isLoadingInitial, !chat.rows.isEmpty,
              chat.hasEarlier || chat.hiddenRowCount > 0,
              !chat.isLoadingEarlier else { return }
        let anchor = transcriptHistoryAnchorID(entries: chat.transcript.entries)
        // Older rows this screen already holds cost nothing: draw them first,
        // and only ask the Host once the held log is fully on screen.
        if chat.hiddenRowCount > 0 {
            chat.showOlderWindow()
            restoreHistoryAnchor(anchor, proxy: proxy)
            return
        }
        loadEarlier(proxy)
    }

    private func loadEarlier(_ proxy: ScrollViewProxy) {
        // LazyVStack identifies a message as `row-<id>` (and a folded process as
        // `process-<id>`). Scrolling to a raw ChatItem id matched no rendered
        // view, so a prepended page pushed the reader's viewport downward.
        let anchor = transcriptHistoryAnchorID(entries: chat.transcript.entries)
        Task {
            await chat.loadEarlier()
            restoreHistoryAnchor(anchor, proxy: proxy)
        }
    }

    /// Restore after the prepended records have completed a layout pass. No
    /// animation: this is a viewport compensation, not a reader-requested jump.
    private func restoreHistoryAnchor(_ anchor: String?, proxy: ScrollViewProxy) {
        guard let anchor else { return }
        Task { @MainActor in
            await Task.yield()
            proxy.scrollTo(anchor, anchor: .top)
        }
    }
}

extension ChatView {
    /// The choice the next message uses: the Session's recorded one, or the
    /// deployment default until this Session records its own.
    private var modelRoute: ModelRoute? {
        chat.modelSelection ?? models.defaultRoute
    }

    /// The catalog entry of the choice in use, when the Host advertises it.
    private var catalogModel: ModelCatalogModel? {
        modelRoute.flatMap { models.model(for: $0) }
    }

    /// What the model chip shows, or nil when this screen offers no choice.
    private var modelChipTitle: String? {
        guard model.hub != nil, chat.allowsModelSwitch else { return nil }
        return catalogModel?.name ?? modelRoute?.model ?? "选择模型"
    }

    /// The level the next model step actually uses.
    private var effectiveEffort: String? {
        modelRoute?.reasoningEffort ?? catalogModel?.reasoning?.defaultEffort
    }

    /// What the reasoning chip shows, or nil when the model has no levels.
    private var effortChipTitle: String? {
        guard chat.allowsModelSwitch else { return nil }
        if let pinned = modelRoute?.reasoningEffort {
            return ModelEffortLabel.text(pinned, in: catalogModel?.reasoning)
        }
        guard catalogModel?.reasoning != nil else { return nil }
        return ModelEffortLabel.automatic
    }

    /// Whether the model actually reasons, which tints the reasoning chip.
    private var effortIsActive: Bool {
        guard let effort = effectiveEffort else { return false }
        return effort != "off"
    }
}

/// The confirmation a permission escalation needs, drawn as a card.
///
/// Two actions with different weight: 取消 returns the reader to where they
/// were, and the escalation is the one they asked for, filled and labelled with
/// the preset it grants. Both buttons close it through the caller's closures;
/// the caller's scrim cancels on a tap outside the card.
private struct PermissionConfirmCard: View {
    let title: String
    let message: String
    let confirmTitle: String
    let confirm: () -> Void
    let onCancel: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 6) {
                Text(title)
                    .font(.headline)
                    .foregroundStyle(TomatoInk.primary)
                    .fixedSize(horizontal: false, vertical: true)
                Text(message)
                    .font(.footnote)
                    .foregroundStyle(TomatoToken.labelCaption)
                    .lineSpacing(2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            HStack(spacing: 10) {
                Button(action: onCancel) {
                    Text("取消")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(TomatoToken.labelPrimary)
                        .frame(maxWidth: .infinity)
                        .frame(height: 44)
                        .background(TomatoSurface.variant, in: Capsule(style: .continuous))
                }
                .buttonStyle(TomatoPressableStyle())
                .accessibilityIdentifier("permission.cancel")
                Button(action: confirm) {
                    Text(confirmTitle)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.white)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                        .padding(.horizontal, 6)
                        .frame(maxWidth: .infinity)
                        .frame(height: 44)
                        .background(TomatoToken.brandPrimary, in: Capsule(style: .continuous))
                }
                .buttonStyle(TomatoPressableStyle())
                .accessibilityIdentifier("permission.confirm")
            }
        }
        .padding(16)
        .frame(width: 300)
        .background(TomatoSurface.card)
        .clipShape(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
        .shadow(color: .black.opacity(0.12), radius: 24, y: 8)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("permission.confirmCard")
    }
}

private struct ToolDetailSheet: View {
    let tool: ToolDetail
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    HStack(spacing: 8) {
                        StatusPill(text: statusText, tone: tone)
                        if let duration = tool.durationText {
                            Text(duration)
                                .font(.caption)
                                .foregroundStyle(TomatoToken.labelDimmed)
                        }
                    }

                    section("参数", text: ToolDetail.pretty(tool.arguments), monospaced: true)
                    if let result = tool.result, !result.isEmpty {
                        section("结果", text: ToolDetail.pretty(result), monospaced: true)
                    }
                }
                .padding(20)
            }
            .background(TomatoSurface.page)
        }
        // safeAreaInset reserves the header's height: as an overlay its opaque
        // background hid the first card at scroll-top and ate its touches.
        .safeAreaInset(edge: .top, spacing: 0) {
            SheetHeader(title: tool.name, caption: "工具调用", onClose: { dismiss() })
                .background(TomatoSurface.page)
        }
    }

    private func section(_ title: String, text: String, monospaced: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                SectionHeader(title: title)
                Spacer()
                Button {
                    UIPasteboard.general.string = text
                } label: {
                    Image(systemName: "doc.on.doc")
                        .font(.footnote)
                        .foregroundStyle(TomatoToken.labelCaption)
                }
                .buttonStyle(TomatoPressableStyle())
                .accessibilityLabel("复制\(title)")
            }
            Text(text.isEmpty ? "（空）" : text)
                .font(monospaced ? .system(size: 12, design: .monospaced) : .footnote)
                .foregroundStyle(TomatoToken.labelPrimary)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(TomatoSurface.variant)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
    }

    private var statusText: String {
        switch tool.status {
        case .running: "执行中"
        case .done: "完成"
        case .failed: "失败"
        }
    }

    private var tone: StatusPill.Tone {
        switch tool.status {
        case .running: .info
        case .done: .ok
        case .failed: .error
        }
    }
}

private struct AgentSheet: View {
    let sessionId: String
    let preset: String?
    let usage: TokenTotals
    let running: Bool
    /// Model the Session last routed to, when the Host has reported one.
    let model: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    TomatoCard(padding: 18) {
                        AgentIdentity(
                            preset: preset ?? "默认",
                            model: model,
                            running: running,
                            onCopySessionId: { UIPasteboard.general.string = sessionId }
                        )
                    }

                    TomatoCard(padding: 18) {
                        VStack(alignment: .leading, spacing: 12) {
                            SectionHeader(title: "用量")
                            InfoRow(label: "输入", value: formatTokens(usage.input))
                            InfoRow(label: "输出", value: formatTokens(usage.output))
                            InfoRow(label: "缓存读", value: formatTokens(usage.cacheRead))
                            InfoRow(label: "缓存写", value: formatTokens(usage.cacheWrite))
                            InfoRow(label: "工具调用", value: String(usage.toolCalls))
                        }
                    }

                    Text("记忆、技能与日程属于个人 Agent 的下一层：它们读的是 Host 上同一份会话与文件服务，这一页先只汇总本次会话的运行事实。")
                        .font(.caption)
                        .foregroundStyle(TomatoToken.labelDimmed)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(20)
            }
            .background(TomatoSurface.page)
        }
        // Same reason as the tool sheet: the header must reserve its height
        // instead of covering the first row of facts.
        .safeAreaInset(edge: .top, spacing: 0) {
            SheetHeader(title: "Agent", caption: "这个会话当前的运行事实。", onClose: { dismiss() })
                .background(TomatoSurface.page)
        }
    }
}

/// What this Session runs as: the preset, the model, and its live state.
///
/// The preset reads as the row's value, not as a second title, and the
/// Session id is the one fact worth carrying off this sheet, so it is a copy
/// target rather than a truncated string.
private struct AgentIdentity: View {
    let preset: String
    let model: String?
    let running: Bool
    let onCopySessionId: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 16) {
            VStack(alignment: .leading, spacing: 8) {
                InfoRow(label: "预设", value: preset)
                if let model {
                    InfoRow(label: "模型", value: model)
                }
            }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 10) {
                StatusPill(text: running ? "运行中" : "空闲", tone: running ? .active : .idle)
                Button(action: onCopySessionId) {
                    Label("复制会话", systemImage: "doc.on.doc")
                        .font(.caption)
                        .foregroundStyle(TomatoToken.labelCaption)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                        .background(TomatoSurface.variant, in: Capsule())
                        // The pill is caption-sized; the touch target is not.
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(TomatoPressableStyle())
                .accessibilityLabel("复制会话 ID")
                .accessibilityIdentifier("agent.copySessionId")
            }
        }
    }
}

/// Compact token count: 1.2k, 1.2M.
func formatTokens(_ value: Int) -> String {
    if value >= 1_000_000 {
        return String(format: "%.1fM", Double(value) / 1_000_000)
    }
    if value >= 1000 {
        return String(format: "%.1fk", Double(value) / 1000)
    }
    return String(value)
}

// MARK: - Layout measurements

/// One conversation's geometry box. It is intentionally not an ObservableObject:
/// SwiftUI owns the box through @State, while only the derived overflow boolean
/// is allowed to invalidate the view.
@MainActor
private final class TranscriptScrollMetrics {
    var transcriptHeight: CGFloat = 0
    var viewportHeight: CGFloat = 0
    var offset: CGFloat = 0
}

/// Height of the transcript's content, reported by its own layout.
private struct TranscriptHeightKey: PreferenceKey {
    static var defaultValue: CGFloat = 0

    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = max(value, nextValue())
    }
}

private extension View {
    /// Use UIKit-backed scroll geometry where the OS provides it. The named
    /// coordinate-space preference remains the iOS 17 fallback.
    @ViewBuilder
    func onSessionTranscriptOffset(_ action: @escaping (CGFloat) -> Void) -> some View {
        if #available(iOS 18.0, *) {
            onScrollGeometryChange(
                for: CGFloat.self,
                of: { geometry in
                    geometry.contentOffset.y + geometry.contentInsets.top
                },
                action: { _, offset in action(offset) }
            )
        } else {
            onPreferenceChange(TranscriptOffsetKey.self, perform: action)
        }
    }
}

/// Transcript distance from the top of its named scroll coordinate space.
private struct TranscriptOffsetKey: PreferenceKey {
    static var defaultValue: CGFloat = 0

    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = nextValue()
    }
}

/// Height of the transcript's viewport, reported by its own background.
private struct ViewportHeightKey: PreferenceKey {
    static var defaultValue: CGFloat = 0

    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = max(value, nextValue())
    }
}

/// A hairline-free transition into the dock's band: the transcript fades into
/// the page beneath it instead of ending at a divider.
private struct FadeOutToPage: View {
    var body: some View {
        Rectangle()
            .fill(
                LinearGradient(
                    colors: [TomatoSurface.page.opacity(0), TomatoSurface.page],
                    startPoint: .top,
                    endPoint: .bottom
                )
            )
    }
}
