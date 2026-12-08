//
//  PhoneAgentView.swift
//  Tomato Remote
//
//  Tomato Phone: the home-first cloud agent tab. The leading menu owns
//  history, the agent market, capability management, settings and the audit log;
//  the transcript and sticky composer own the rest of the page. The former entry
//  page remains a secondary function centre. Model/reasoning sheets, cache
//  notices, voice, attachments, approvals and catalogue installs are retained.
//

import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Two routes the cloud agent tab renders, mirroring demo `phone` and
/// `phone/chat/:id`.
private enum CloudRoute {
    case entry
    case chat
}

/// Tomato Phone tab: home first, with conversations opened explicitly.
struct PhoneAgentView: View {
    @ObservedObject private var agent = PhoneAgentModel.shared
    @ObservedObject private var store = AgentCapabilityStore.shared
    @ObservedObject private var auth = AccountAuthStore.shared

    /// Opening the Claude tab lands on its home page. Starting or opening a
    /// conversation is always an explicit choice, including on first launch.
    @State private var route: CloudRoute = .entry
    /// Entry-page agent-market filter; `all` shows every seed agent.
    @State private var category = "all"
    /// Secondary surfaces opened from the conversation's leading menu.
    @State private var showsConversations = false
    @State private var showsAgentMarket = false
    @State private var showsCapabilities = false
    /// Event log of the conversation on screen.
    @State private var showsAudit = false
    /// Model endpoint, key, and model settings.
    @State private var showsSettings = false
    @State private var showsMCP = false
    @State private var showsSkill = false
    /// Company Feishu sign-in, offered in place when search needs it.
    @State private var showsLogin = false
    /// Capability catalogue kind in the management sheet and function centre.
    @State private var marketKind: AgentCapabilityKind = .mcp
    /// Catalog rows currently connecting or installing.
    @State private var installing: Set<String> = []
    /// Why the last catalog install failed; the row shows it in place.
    @State private var installError: String?
    /// The endpoint, model, and depth the next turn uses.
    @State private var config = AgentConfigStore.load()
    /// Which model picker the composer is showing, if any.
    @State private var picker: PhonePicker?
    /// Photos staged for the next prompt.
    @State private var photos: [StagedPhoto] = []
    @State private var pickerItems: [PhotosPickerItem] = []
    /// Document staged for the next prompt, already read to text.
    @State private var document: AgentDocument?
    @State private var attachError: String?
    @State private var showsImporter = false
    @State private var showsCamera = false
    @FocusState private var composerFocused: Bool
    /// Voice capture for this composer; it becomes the draft text.
    @StateObject private var dictation = VoiceDictation()
    /// Upward travel of the finger on the voice bar; negative is up.
    @State private var dragUp: CGFloat = 0
    /// Whether the composer's attachment grid is expanded.
    @State private var attachExpanded = false
    /// Which surface the composer shows: the text field or the voice bar.
    @State private var inputMode: InputMode = .typing
    /// Toast message and its dismiss task (spec I10: 1800ms auto-hide).
    @State private var toast: String?
    @State private var toastTask: Task<Void, Never>?
    /// Coalesces streamed scroll animations.
    @State private var scrollTask: Task<Void, Never>?
    @State private var scrollWanted = false
    /// The transcript's scroll proxy, held for the fold capsule's own scroll.
    @State private var scrollProxy: ScrollViewProxy?
    /// Work groups the owner opened; a settled turn folds unless it is here.
    @State private var openedWork: Set<String> = []

    /// Which surface the composer shows: the text field or the voice bar.
    private enum InputMode {
        case typing
        case voice
    }

    @State private var draft = ""

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                switch route {
                case .entry: entryColumn
                case .chat: chatColumn
                }
            }
            .background(AgentTheme.canvas.ignoresSafeArea())
            .navigationBarHidden(true)
            // The conversation owns the full composer surface. Its back button
            // returns to Claude's entry page; the app-wide dock belongs to that
            // entry page and the other roots, not to this conversation.
            .tomatoFloatingTabs(showsBall: route == .entry)
            .sheet(isPresented: $showsAudit) {
                PhoneAuditSheet(agent: agent)
                    .tomatoSheet([.large])
            }
            .sheet(
                isPresented: $showsSettings,
                onDismiss: {
                    // The settings sheet edits the same stored model configuration;
                    // the composer's chips must not keep a snapshot taken before it.
                    config = AgentConfigStore.load()
                },
                content: { AgentModelSettingsView().tint(AgentTheme.accent) }
            )
            .sheet(isPresented: $showsConversations) {
                PhoneConversationListSheet(
                    agent: agent,
                    onOpenSettings: { showsSettings = true },
                    onOpenAudit: { showsAudit = true }
                )
                .tomatoSheet([.large])
                .task { await agent.refreshHistory() }
            }
            .sheet(isPresented: $showsAgentMarket) {
                NavigationStack {
                    ScrollView {
                        agentsSection
                            .padding(.vertical, 18)
                    }
                    .background(AgentTheme.canvas)
                    .navigationTitle("智能体市场")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("关闭") { showsAgentMarket = false }
                                .accessibilityIdentifier("phone.market.close")
                        }
                    }
                }
                .tomatoSheet([.large])
            }
            .sheet(isPresented: $showsCapabilities) {
                NavigationStack {
                    ScrollView {
                        capabilitySection
                            .padding(.vertical, 18)
                    }
                    .background(AgentTheme.canvas)
                    .navigationTitle("能力管理")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("关闭") { showsCapabilities = false }
                                .accessibilityIdentifier("phone.capabilities.close")
                        }
                    }
                }
                // These secondary install sheets must be owned by the visible
                // capability sheet, not by the conversation underneath it.
                .sheet(isPresented: $showsMCP) {
                    MCPInstallSheet(store: store)
                }
                .sheet(isPresented: $showsSkill) {
                    SkillInstallSheet(store: store)
                }
                .tomatoSheet([.large])
            }
            .sheet(isPresented: $showsMCP) {
                MCPInstallSheet(store: store)
            }
            .sheet(isPresented: $showsSkill) {
                SkillInstallSheet(store: store)
            }
            .sheet(isPresented: $showsLogin) {
                FeishuLoginSheet(base: CompanyAuth.baseURL) { session, _ in
                    auth.save(sessionId: session, searchBaseURL: CompanyAuth.baseURL.absoluteString)
                }
                .tomatoSheet([.large])
            }
            .sheet(item: $picker) { which in
                switch which {
                case .model:
                    if agent.backend == .service {
                        PhoneServiceModelSheet(agent: agent)
                            .tomatoSheet()
                    } else {
                        PhoneModelSheet(config: $config)
                            .tomatoSheet()
                    }
                case .reasoning:
                    PhoneReasoningSheet(config: $config)
                        .tomatoSheet()
                }
            }
            .fileImporter(
                isPresented: $showsImporter,
                allowedContentTypes: [.pdf, .plainText, .text],
                allowsMultipleSelection: false
            ) { result in
                read(result)
            }
            .fullScreenCover(isPresented: $showsCamera) {
                PhoneCamera(
                    onPhoto: { image in
                        showsCamera = false
                        stage(image)
                    },
                    onCancel: { showsCamera = false }
                )
                .ignoresSafeArea()
            }
            .overlay(alignment: .bottom) {
                if let toast {
                    CloudToast(text: toast)
                        .padding(.bottom, 86)
                        .accessibilityIdentifier("phone.toast")
                }
            }
            .onChange(of: config) { _, next in
                AgentConfigStore.save(next)
            }
            // The finished turn announces itself without a second progress
            // spinner above the transcript.
            .onChange(of: agent.isRunning) { was, running in
                if !running, was {
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                    UIAccessibility.post(notification: .announcement, argument: "Claude 已完成回答")
                }
            }
            .onChange(of: agent.activeConversationId) { _, _ in
                // Staged files and spoken text belong to the conversation they
                // were prepared in; a switch must not carry them across.
                draft = ""
                photos = []
                pickerItems = []
                document = nil
                attachError = nil
                attachExpanded = false
                dictation.cancel()
                composerFocused = false
            }
            .onChange(of: pickerItems) { _, items in
                guard !items.isEmpty else { return }
                let picked = items
                pickerItems = []
                loadPickedPhotos(picked)
            }
            .task {
                stageDebugStateIfAsked()
                // The history read is off the launch path; the tab starts it
                // when the person actually opens Tomato Phone.
                await agent.loadHistoryIfNeeded()
            }
            .onDisappear {
                dictation.cancel()
                scrollTask?.cancel()
                scrollTask = nil
                toastTask?.cancel()
            }
        }
    }

    /// Stage the sample attachment or open a picker a test launch asked for.
    ///
    /// Present only with `-TOMATO_PHONE_SAMPLE_PHOTO`,
    /// `-TOMATO_PHONE_SHEET <model|reasoning>`, `-TOMATO_PHONE_HISTORY`, and
    /// `-TOMATO_PHONE_OPEN_CHAT`; a release build never stages a photo, opens a
    /// sheet, or jumps straight to the chat route on its own.
    private func stageDebugStateIfAsked() {
        #if DEBUG
            let arguments = ProcessInfo.processInfo.arguments
            agent.seedSampleHistoryIfAsked()
            if arguments.contains("-TOMATO_PHONE_HISTORY") {
                showsConversations = true
            }
            if arguments.contains("-TOMATO_PHONE_SAMPLE_PHOTO"), photos.isEmpty {
                let size = CGSize(width: 900, height: 600)
                let image = UIGraphicsImageRenderer(size: size).image { context in
                    let colors = [UIColor.systemRed.cgColor, UIColor.systemOrange.cgColor] as CFArray
                    let space = CGColorSpaceCreateDeviceRGB()
                    if let gradient = CGGradient(colorsSpace: space, colors: colors, locations: [0, 1]) {
                        context.cgContext.drawLinearGradient(
                            gradient,
                            start: .zero,
                            end: CGPoint(x: size.width, y: size.height),
                            options: []
                        )
                    }
                    let label = "Claude 样张" as NSString
                    label.draw(
                        at: CGPoint(x: 40, y: 40),
                        withAttributes: [
                            .font: UIFont.systemFont(ofSize: 48, weight: .semibold),
                            .foregroundColor: UIColor.white,
                        ]
                    )
                }
                if let data = image.jpegData(compressionQuality: 0.8) {
                    photos.append(StagedPhoto(data: data))
                }
            }
            if arguments.contains("-TOMATO_PHONE_OPEN_CHAT") {
                route = .chat
            }
            if let index = arguments.firstIndex(of: "-TOMATO_PHONE_SHEET"),
               arguments.indices.contains(index + 1)
            {
                picker = arguments[index + 1] == "reasoning" ? .reasoning : .model
            }
        #endif
    }

    /// One toast, auto-hidden after 1800ms (spec I10).
    private func showToast(_ message: String) {
        toast = message
        toastTask?.cancel()
        toastTask = Task { @MainActor in
            try? await Task.sleep(nanoseconds: 1_800_000_000)
            toast = nil
        }
    }

    // MARK: - Entry page

    private var entryColumn: some View {
        VStack(spacing: 0) {
            CloudChatHead(title: "Claude", onHistory: { showsConversations = true })
            ZStack(alignment: .bottom) {
                ScrollView {
                    VStack(spacing: 22) {
                        hero
                        agentsSection
                        recentSection
                        capabilitySection
                    }
                    .padding(.bottom, 96)
                }
                .scrollDismissesKeyboard(.immediately)
                newConversationButton
            }
        }
    }

    private var hero: some View {
        CloudHeroHead(modelName: modelLabel)
    }

    /// Model name shown on hero and composer chips; falls back to the demo
    /// default route while the service catalog loads.
    private var modelLabel: String {
        AgentBackendStore.serviceModelRoute ?? "Claude"
    }

    private var filteredAgents: [CloudAgentSeed] {
        CloudAgentSeed.all.filter { category == "all" || $0.category == category }
    }

    private var agentsSection: some View {
        VStack(spacing: 10) {
            DemoSectionHead(title: "智能体市场")
            CloudFilterChip(options: CloudAgentSeed.categoryOptions, selected: category) { next in
                category = next
            }
            VStack(spacing: 8) {
                ForEach(filteredAgents) { seed in
                    DemoRow(
                        icon: seed.icon,
                        title: seed.name,
                        desc: seed.desc,
                        trailing: {
                            Button {
                                openNewChat(agent: seed)
                            } label: {
                                Text("使用")
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(AgentTheme.ink)
                                    .padding(.horizontal, 12)
                                    .frame(minHeight: 36)
                                    .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                                    .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).strokeBorder(
                                        AgentTheme.border,
                                        lineWidth: 1
                                    ))
                            }
                            .buttonStyle(TomatoPressableStyle())
                        },
                        action: nil
                    )
                    .accessibilityIdentifier("phone.agent.\(seed.id)")
                }
            }
            .padding(.horizontal, 18)
        }
    }

    private var recentSection: some View {
        VStack(spacing: 6) {
            DemoSectionHead(title: "最近对话") {
                Button {
                    showsConversations = true
                } label: {
                    Text("全部")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(TomatoBrand.solid)
                }
                .buttonStyle(.plain)
            }
            if agent.conversations.isEmpty {
                DemoEmpty(
                    icon: "bubble.left.and.bubble.right",
                    title: "还没有会话",
                    desc: "发送第一条消息后，会话会按时间列在这里。"
                )
            } else {
                ForEach(recentGroups) { group in
                    DemoGroup(title: group.title, count: group.items.count)
                    VStack(spacing: 0) {
                        ForEach(group.items) { summary in
                            DemoPlain(
                                icon: "bubble.left.and.bubble.right",
                                title: summary.title,
                                desc: summary.preview,
                                when: whenText(summary)
                            ) {
                                openConversation(summary.id)
                            }
                            Divider().overlay(AgentTheme.line).padding(.leading, 30)
                        }
                    }
                    .padding(.horizontal, 18)
                }
            }
        }
    }

    private struct RecentGroup: Identifiable {
        let id: String
        let title: String
        let items: [PhoneConversationSummary]
    }

    private var recentGroups: [RecentGroup] {
        let order = ["今天", "昨天", "更早"]
        let grouped = Dictionary(grouping: agent.conversations) { group(for: $0.updatedAt) }
        return order.compactMap { title in
            guard let items = grouped[title], !items.isEmpty else { return nil }
            return RecentGroup(id: title, title: title, items: items)
        }
    }

    private func group(for date: Date) -> String {
        let calendar = Calendar.current
        if calendar.isDateInToday(date) {
            return "今天"
        }
        if calendar.isDateInYesterday(date) {
            return "昨天"
        }
        return "更早"
    }

    private func whenText(_ summary: PhoneConversationSummary) -> String {
        relativeTime(summary.updatedAt.timeIntervalSince1970 * 1000)
    }

    /// The bottom full-width primary button on the entry page.
    private var newConversationButton: some View {
        TomatoPrimaryButton(title: "新建云端对话", systemImage: "plus") {
            openNewChat(agent: nil)
        }
        .padding(.horizontal, 18)
        .padding(.top, 14)
        .padding(.bottom, 10)
        .background(AgentTheme.canvas)
        .accessibilityIdentifier("phone.newConversation")
    }

    // MARK: - Chat page

    private var chatColumn: some View {
        VStack(spacing: 0) {
            CloudConversationHead(
                title: chatTitle,
                onBack: { route = .entry },
                onNewChat: { openNewChat(agent: nil) }
            ) {
                conversationMenu
            }
            cacheNoticeBar
            transcript
                .accessibilityIdentifier("phone.transcript")
            if !auth.isSignedIn {
                loginNotice
            }
            composer
        }
    }

    /// Every non-conversation destination lives behind one leading control.
    @ViewBuilder
    private var conversationMenu: some View {
        Button {
            showsConversations = true
        } label: {
            Label("会话列表", systemImage: "clock.arrow.circlepath")
        }
        .accessibilityIdentifier("phone.menu.history")

        Button {
            showsAgentMarket = true
        } label: {
            Label("智能体市场", systemImage: "sparkles")
        }
        .accessibilityIdentifier("phone.menu.market")

        Menu {
            Button {
                marketKind = .plugin
                showsCapabilities = true
            } label: {
                Label("插件", systemImage: "puzzlepiece.extension")
            }
            .accessibilityIdentifier("phone.menu.plugins")

            Button {
                marketKind = .skill
                showsCapabilities = true
            } label: {
                Label("Skills", systemImage: "book.closed")
            }
            .accessibilityIdentifier("phone.menu.skills")

            Button {
                marketKind = .mcp
                showsCapabilities = true
            } label: {
                Label("MCP", systemImage: "network")
            }
            .accessibilityIdentifier("phone.menu.mcp")
        } label: {
            Label("能力管理", systemImage: "square.grid.2x2")
        }
        .accessibilityIdentifier("phone.menu.capabilities")

        Divider()

        Button {
            showsSettings = true
        } label: {
            Label("Claude 设置", systemImage: "gearshape")
        }
        .accessibilityIdentifier("phone.menu.settings")

        Button {
            showsAudit = true
        } label: {
            Label("事件记录", systemImage: "list.bullet.rectangle")
        }
        .accessibilityIdentifier("phone.menu.audit")

        Divider()

        Button {
            route = .entry
        } label: {
            Label("功能中心", systemImage: "square.grid.3x3")
        }
        .accessibilityIdentifier("phone.menu.entry")
    }

    private var chatTitle: String {
        let title = agent.currentTitle
        return title.isEmpty || title == PhoneConversation.untitled ? "云端对话" : title
    }

    // MARK: - Turn status

    /// What the running turn is doing. One decision feeds the live transcript
    /// row and the folded work's capsule, so they never describe it differently.
    private var turnPhase: PhoneTurnPhase {
        PhoneTurnStatus.phase(
            messages: agent.messages,
            streamingText: agent.streamingText,
            isRunning: agent.isRunning,
            approvalTool: agent.pendingApproval?.toolName
        )
    }

    /// Seconds the running turn has lasted, for the live row's spoken label.
    /// - Parameter date: the tick the row is drawing.
    /// - Returns: elapsed seconds, or nil before a turn has started.
    private func started(at date: Date) -> TimeInterval? {
        guard let start = agent.turnStartedAt else { return nil }
        return max(0, date.timeIntervalSince(start))
    }

    /// The cache monitor's current conclusion, shown until dismissed.
    /// The cache monitor's current conclusion, shown until dismissed.
    @ViewBuilder
    private var cacheNoticeBar: some View {
        if let notice = agent.cacheNotice {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: notice.severity == .warning ? "exclamationmark.triangle.fill" : "info.circle.fill")
                    .font(.caption)
                    .foregroundStyle(notice.severity == .warning ? AgentTheme.danger : AgentTheme.accent)
                VStack(alignment: .leading, spacing: 3) {
                    Text(notice.title)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(AgentTheme.ink)
                        .accessibilityIdentifier("phone.cache.notice")
                    Text(notice.detail)
                        .font(.caption2)
                        .foregroundStyle(AgentTheme.inkSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 4)
                Button {
                    agent.dismissCacheNotice()
                } label: {
                    Image(systemName: "xmark")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(AgentTheme.inkSecondary)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("phone.cache.dismiss")
            }
            .padding(12)
            .background(
                (notice.severity == .warning ? AgentTheme.danger : AgentTheme.accent).opacity(0.08),
                in: RoundedRectangle(cornerRadius: 14, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(
                        (notice.severity == .warning ? AgentTheme.danger : AgentTheme.accent).opacity(0.25),
                        lineWidth: 0.5
                    )
            )
            .padding(.horizontal, 16)
            .padding(.bottom, 8)
        }
    }

    // MARK: Transcript

    private var transcript: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 16) {
                    if agent.messages.isEmpty {
                        if agent.isLoadingHistory {
                            historyLoading
                        } else {
                            greeting
                        }
                    }
                    ForEach(displayEntries) { entry in
                        switch entry {
                        case let .message(message):
                            row(message)
                                .id(entry.id)
                        case let .process(id, items, running, _):
                            PhoneProcessGroup(
                                items: items,
                                running: running,
                                phase: running ? turnPhase : .idle,
                                startedAt: running ? agent.turnStartedAt : nil,
                                open: entry.isExpanded
                            ) {
                                toggleWork(id)
                            }
                            .id(id)
                        }
                    }
                    if showsLiveTurnRow {
                        liveTurnRow
                            .id("live-turn")
                    }
                    if !agent.streamingText.isEmpty {
                        streamingRow
                            .id("streaming")
                    }
                    if let error = agent.errorMessage {
                        Text(error)
                            .font(.caption)
                            .foregroundStyle(AgentTheme.danger)
                            .padding(.horizontal, 4)
                    }
                }
                .padding(.horizontal, 18)
                .padding(.top, 16)
                .padding(.bottom, 20)
            }
            .onAppear { scrollProxy = proxy }
            .onChange(of: agent.messages.count) { _, _ in scheduleScroll(proxy) }
            // Two conversations can hold the same number of messages, so a
            // switch scrolls on its own identity rather than on the count.
            .onChange(of: agent.activeConversationId) { _, _ in
                scrollProxy = proxy
                scheduleScroll(proxy)
            }
            // An arriving answer, and the same answer settling into its durable
            // row, both put new text at the bottom; the stream is read as a
            // value rather than chunk by chunk.
            .onChange(of: agent.streamingText == "") { _, _ in scheduleScroll(proxy) }
            .onChange(of: agent.streamingReasoning == "") { _, _ in scheduleScroll(proxy) }
            .onChange(of: agent.isRunning) { _, _ in scheduleScroll(proxy) }
            .scrollDismissesKeyboard(.immediately)
        }
    }

    /// The transcript's rows: messages together with each turn's folded work.
    private var displayEntries: [PhoneTranscriptEntry] {
        PhoneTranscript.entries(
            from: agent.messages,
            liveReasoning: agent.streamingReasoning,
            isRunning: agent.isRunning,
            opened: openedWork
        )
    }

    /// Whether the tail of the transcript needs a live line of its own.
    ///
    /// A running turn whose work is already on the page reports its phase on the
    /// folded capsule; a turn that has produced nothing yet — the wait before the
    /// first token — has no such row, and an empty space below the last message
    /// reads as a dead screen.
    private var showsLiveTurnRow: Bool {
        guard agent.isRunning, agent.streamingText.isEmpty else { return false }
        guard case let .process(_, _, running, _)? = displayEntries.last else { return true }
        return !running
    }

    /// The row that stands where the next transcript row will land.
    private var liveTurnRow: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            HStack(spacing: 8) {
                CloudTypingDots()
                Text(turnPhase.title)
                    .font(.caption)
                    .foregroundStyle(AgentTheme.inkSecondary)
                    .lineLimit(1)
                Spacer(minLength: 6)
                if let started = started(at: context.date) {
                    Text(PhoneTurnStatus.elapsedText(started))
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(AgentTheme.inkSecondary)
                        .contentTransition(.numericText())
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel(turnPhase.spoken(started(at: context.date)))
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(AgentTheme.border, lineWidth: 1)
        )
        .accessibilityIdentifier("phone.liveTurn")
    }

    /// Search needs a Feishu session, so the tab offers the sign-in in place
    /// instead of sending the owner to another page to discover the gap.
    private var loginNotice: some View {
        HStack(spacing: 10) {
            Image("FeishuLogo")
                .resizable()
                .scaledToFit()
                .frame(width: 22, height: 22)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("使用公司 agent 需要飞书登录")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(AgentTheme.ink)
                Text("登录由公司飞书完成；登录后模型调用、会话与工具都在公司 agent_service。")
                    .font(.caption2)
                    .foregroundStyle(AgentTheme.inkSecondary)
            }
            Spacer(minLength: 8)
            Button("登录") { showsLogin = true }
                .font(.caption.weight(.semibold))
                .foregroundStyle(AgentTheme.accent)
                .accessibilityIdentifier("phone.login")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(AgentTheme.border, lineWidth: 1)
        )
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
    }

    private var greeting: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("你好，我是 Claude")
                .font(.headline)
                .foregroundStyle(AgentTheme.ink)
            GreetingChipFlow(spacing: 8) {
                ForEach(greetingTags, id: \.title) { tag in
                    GreetingChip(
                        title: tag.title,
                        prompt: tag.prompt,
                        identifier: tag.identifier
                    ) { prompt in
                        // Fill the composer draft only; the user sends explicitly.
                        draft = prompt
                    }
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: AgentTheme.cardRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: AgentTheme.cardRadius, style: .continuous)
                .strokeBorder(AgentTheme.border, lineWidth: 1)
        )
        .padding(.bottom, 4)
    }

    /// Marketing scenario suggestions for the empty chat greeting. Tapping a
    /// tag drops its prompt into the composer draft instead of sending it.
    private struct GreetingTag {
        let title: String
        let prompt: String
        let identifier: String
    }

    private let greetingTags: [GreetingTag] = [
        GreetingTag(title: "文案生成", prompt: "帮我写一段种草文案", identifier: "phone.greeting.tag.copywriting"),
        GreetingTag(title: "海报创意", prompt: "帮我构思一组海报创意", identifier: "phone.greeting.tag.poster"),
        GreetingTag(title: "投放复盘", prompt: "帮我复盘这次投放的效果", identifier: "phone.greeting.tag.review"),
        GreetingTag(title: "选题策划", prompt: "帮我策划一批内容选题", identifier: "phone.greeting.tag.topics"),
        GreetingTag(title: "达人建联", prompt: "帮我整理一批适合建联的达人", identifier: "phone.greeting.tag.creator"),
        GreetingTag(title: "数据解读", prompt: "帮我解读这份投放数据", identifier: "phone.greeting.tag.data"),
    ]

    /// Shown while the on-disk history is being read. The greeting would claim
    /// an empty history the read has not confirmed yet.
    private var historyLoading: some View {
        HStack(spacing: 8) {
            ProgressView()
                .controlSize(.small)
            Text("正在载入本机会话…")
                .font(.subheadline)
                .foregroundStyle(AgentTheme.inkSecondary)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: AgentTheme.cardRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: AgentTheme.cardRadius, style: .continuous)
                .strokeBorder(AgentTheme.border, lineWidth: 1)
        )
        .accessibilityIdentifier("phone.history.loading")
        .padding(.bottom, 4)
    }

    @ViewBuilder
    private func row(_ message: AgentMessage) -> some View {
        switch message.role {
        case .user:
            userRow(message)
        case .assistant:
            assistantRow(message)
        case .tool:
            // Tool results are folded into the turn's process row.
            EmptyView()
        case .proposal:
            proposalCard(message)
        }
    }

    /// One assistant answer. Its thinking and tool work live in the turn's folded
    /// process row, built by `PhoneTranscript`.
    @ViewBuilder
    private func assistantRow(_ message: AgentMessage) -> some View {
        if !message.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            CloudAgentRow(sign: assistantSign) {
                MarkdownView(text: message.text)
            }
            .contextMenu {
                Button("复制") { UIPasteboard.general.string = message.text }
            }
            .accessibilityIdentifier("phone.message.assistant.\(message.id)")
        }
    }

    /// Cloud assistant signature: `Tomato · {模型名}` (spec §4.2.2).
    private var assistantSign: String {
        "Claude · \(modelLabel)"
    }

    /// The answer as it arrives. It occupies the same row the finished message
    /// will, with a cursor-like dot so a slow first token still shows activity.
    private var streamingRow: some View {
        CloudAgentRow(sign: assistantSign) {
            HStack(alignment: .lastTextBaseline, spacing: 2) {
                if agent.streamingText.isEmpty {
                    CloudTypingDots()
                } else {
                    markdown(agent.streamingText)
                        .font(AgentTheme.proseFont)
                        .lineSpacing(2)
                        .foregroundStyle(AgentTheme.ink)
                    RoundedRectangle(cornerRadius: 1, style: .continuous)
                        .fill(AgentTheme.accent.opacity(0.85))
                        .frame(width: 2, height: 14)
                        .accessibilityHidden(true)
                }
            }
        }
        .accessibilityIdentifier("phone.streaming")
    }

    /// One owner turn: staged photos first, then a document badge, then the text
    /// bubble. A prompt may carry any subset.
    private func userRow(_ message: AgentMessage) -> some View {
        let files = message.attachmentList
        let images = files.filter { $0.kind == .image }
        let documents = files.filter { $0.kind == .document }
        return VStack(alignment: .trailing, spacing: 8) {
            if !images.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(images) { attachment in
                            AgentPhotoTile(attachment: attachment, agent: agent)
                        }
                    }
                }
                .frame(maxWidth: 300, alignment: .trailing)
            }
            ForEach(documents) { attachment in
                HStack(spacing: 6) {
                    Image(systemName: "doc.text")
                    Text(attachment.name)
                        .lineLimit(1)
                    Text(ByteCountFormatter.string(fromByteCount: Int64(attachment.byteCount), countStyle: .file))
                        .foregroundStyle(AgentTheme.inkSecondary)
                }
                .font(.caption)
                .foregroundStyle(AgentTheme.inkSecondary)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(AgentTheme.surface, in: Capsule())
                .overlay(Capsule().strokeBorder(AgentTheme.border, lineWidth: 1))
            }
            if !message.text.isEmpty {
                CloudUserBubble(text: message.text)
                    .contextMenu {
                        Button("复制") { UIPasteboard.general.string = message.text }
                    }
                    .accessibilityIdentifier("phone.message.user.\(message.id)")
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
    }

    /// Basic markdown the model commonly writes: bold spans, line breaks.
    private func markdown(_ text: String) -> Text {
        if let attributed = try? AttributedString(
            markdown: text,
            options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        ) {
            return Text(attributed)
        }
        return Text(text)
    }

    private func proposalCard(_ message: AgentMessage) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: message.proposal?.kind.symbol ?? "plus.circle")
                    .foregroundStyle(AgentTheme.accent)
                Text("添加能力：\(message.proposal?.name ?? "")")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(AgentTheme.ink)
            }
            Text(message.proposal?.summary ?? "")
                .font(.caption)
                .foregroundStyle(AgentTheme.inkSecondary)
            Button {
                guard let proposal = message.proposal else { return }
                Task { await agent.install(proposal) }
            } label: {
                Text("添加")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .background(AgentTheme.accentGradient, in: Capsule())
            }
            .buttonStyle(.plain)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(AgentTheme.accent.opacity(0.25), lineWidth: 1)
        )
    }

    /// The service is waiting on a tool approval; both decisions are explicit.
    private func approvalBar(_ approval: AgentServiceApproval) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("服务端要执行：\(approval.toolName)")
                .font(.caption.weight(.medium))
                .foregroundStyle(AgentTheme.ink)
            Text("风险：\(approval.risk)")
                .font(.caption2)
                .foregroundStyle(AgentTheme.inkSecondary)
            HStack(spacing: 10) {
                Button("拒绝") { agent.rejectPendingApproval() }
                    .buttonStyle(.bordered)
                    .accessibilityIdentifier("phone.approval.reject")
                Button("允许") { agent.approvePendingApproval() }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("phone.approval.approve")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 12))
        .padding(.horizontal, 16)
    }

    // MARK: Composer

    private var composer: some View {
        VStack(spacing: 8) {
            if let approval = agent.pendingApproval {
                approvalBar(approval)
            }
            if let attachError {
                Text(attachError)
                    .font(.caption)
                    .foregroundStyle(AgentTheme.danger)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("phone.composer.error")
            }
            if !photos.isEmpty {
                photoStrip
            }
            if let document {
                documentChip(document)
            }
            if let failure = dictation.failure {
                Text(failure)
                    .font(.caption)
                    .foregroundStyle(AgentTheme.danger)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } else if let hint = dictation.hint {
                Text(hint)
                    .font(.caption)
                    .foregroundStyle(AgentTheme.inkSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if dictation.isActive, dictation.phase != .preparing {
                VoiceCapturePanel(
                    live: dictation.live,
                    phase: dictation.phase,
                    startedAt: dictation.startedAt,
                    isCancelling: dragUp <= -VoiceDictation.cancelDistance,
                    isHandsFree: dictation.isHandsFree,
                    isPreviewing: dictation.isPreviewing,
                    onCancel: { dictation.cancel() },
                    onFinish: { finishVoice() }
                )
            }
            chipsRow
            if attachExpanded {
                attachGrid
            }
            inputRow
        }
        .padding(.horizontal, 12)
        .padding(.top, 10)
        .padding(.bottom, 10)
        .background(AgentTheme.surface)
        .overlay(alignment: .top) {
            Rectangle().fill(AgentTheme.line).frame(height: 1)
        }
    }

    /// `.chips`: horizontal scroll, hidden indicator, gap 8, bottom margin 8.
    private var chipsRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ModelChoiceChip(title: modelLabel, identifier: "phone.composer.model") {
                    composerFocused = false
                    picker = .model
                }
                .layoutPriority(1)
                EffortChoiceChip(
                    title: AgentReasoningLevel.title(for: config.reasoningEffort),
                    isActive: config.reasoningEffort != nil,
                    identifier: "phone.composer.effort"
                ) {
                    composerFocused = false
                    picker = .reasoning
                }
                CloudCChip(icon: "paperclip", title: "附件", active: attachExpanded) {
                    attachExpanded.toggle()
                }
                .accessibilityIdentifier("phone.composer.attach")
            }
        }
        .padding(.bottom, 8)
    }

    /// `.attach`: 4-column grid, gap 8, bottom margin 8.
    private var attachGrid: some View {
        let columns = [
            GridItem(.flexible(), spacing: 8),
            GridItem(.flexible(), spacing: 8),
            GridItem(.flexible(), spacing: 8),
            GridItem(.flexible(), spacing: 8),
        ]
        return LazyVGrid(columns: columns, spacing: 8) {
            CloudAttachButton(icon: "camera", title: "拍照") { openCamera() }
                .accessibilityLabel("拍照")
                .accessibilityIdentifier("phone.composer.camera")
            PhotosPicker(
                selection: $pickerItems,
                maxSelectionCount: max(1, 4 - photos.count),
                matching: .images
            ) {
                CloudAttachLabel(icon: "photo.on.rectangle", title: "相册")
            }
            .disabled(photos.count >= 4)
            .accessibilityLabel("附加照片")
            .accessibilityIdentifier("phone.composer.photo")
            CloudAttachButton(icon: "paperclip", title: "文件") {
                composerFocused = false
                showsImporter = true
            }
            .accessibilityLabel("附加文档")
            .accessibilityIdentifier("phone.composer.document")
            CloudAttachButton(icon: "mic", title: "语音") { enterVoiceMode() }
                .accessibilityLabel("语音输入")
                .accessibilityIdentifier("phone.composer.mic")
        }
        .padding(.bottom, 8)
    }

    private var inputRow: some View {
        HStack(alignment: .bottom, spacing: 8) {
            if inputMode == .typing {
                inputField
            } else {
                VoiceInputBar(
                    dictation: dictation,
                    dragUp: $dragUp,
                    identifier: "phone.composer.holdToTalk",
                    onFinish: finishVoice,
                    onCancel: { dictation.cancel() }
                )
            }
            sendButton
        }
    }

    private var inputField: some View {
        TextField("给 Claude 发消息", text: $draft, axis: .vertical)
            .lineLimit(1 ... 4)
            .focused($composerFocused)
            .font(AgentTheme.composerFont)
            .padding(.horizontal, 12)
            .padding(.vertical, 11)
            .background(AgentTheme.canvas, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(composerFocused ? TomatoBrand.solid : AgentTheme.line, lineWidth: 1)
            )
            .animation(.easeOut(duration: 0.16), value: composerFocused)
            .accessibilityIdentifier("phone.composer.input")
    }

    /// `.send`: 44×44, 14pt radius. Running shows a tomato stop; a ready prompt
    /// fills the signature gradient with a white glyph; otherwise the control is
    /// a quiet outline tile.
    private var sendButton: some View {
        let hasContent = !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || !photos.isEmpty
            || document != nil
        return Button {
            if agent.isRunning {
                agent.stop()
            } else {
                send()
            }
        } label: {
            Group {
                if agent.isRunning {
                    Image(systemName: "stop.fill")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(TomatoBrand.solid)
                        .frame(width: 44, height: 44)
                        .background(AgentTheme.surfaceMuted, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(AgentTheme.border, lineWidth: 1))
                } else if hasContent {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(TomatoInk.onRed)
                        .frame(width: 44, height: 44)
                        .background(TomatoGradient.signature, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                } else {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 18, weight: .semibold))
                        .foregroundStyle(TomatoInk.tertiary)
                        .frame(width: 44, height: 44)
                        .background(AgentTheme.surfaceMuted, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
            }
            .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(!hasContent && !agent.isRunning)
        .accessibilityLabel(agent.isRunning ? "停止回答" : "发送")
        .accessibilityIdentifier("phone.composer.send")
    }

    /// Staged photos with a way to drop each one.
    private var photoStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(photos) { photo in
                    ZStack(alignment: .topTrailing) {
                        if let image = photo.image {
                            Image(uiImage: image)
                                .resizable()
                                .scaledToFill()
                                .frame(width: 56, height: 56)
                                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                                        .strokeBorder(AgentTheme.border, lineWidth: 1)
                                )
                        }
                        Button {
                            photos.removeAll { $0.id == photo.id }
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .font(.footnote)
                                .foregroundStyle(AgentTheme.inkSecondary)
                                .background(Circle().fill(AgentTheme.surface))
                        }
                        .buttonStyle(.plain)
                        .offset(x: 5, y: -5)
                        .accessibilityLabel("移除照片")
                    }
                }
            }
            .padding(.top, 5)
            .padding(.trailing, 6)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Staged document, shown by name so the owner knows what rides along.
    private func documentChip(_ document: AgentDocument) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "doc.text")
                .font(.footnote)
                .foregroundStyle(AgentTheme.accent)
            VStack(alignment: .leading, spacing: 2) {
                Text(document.name)
                    .font(.caption)
                    .foregroundStyle(AgentTheme.ink)
                    .lineLimit(1)
                Text(document.truncated
                    ? "已保留前 6 万字 · \(Self.byteCount(document.byteCount))"
                    : Self.byteCount(document.byteCount))
                    .font(.caption2)
                    .foregroundStyle(AgentTheme.inkSecondary)
            }
            Spacer(minLength: 0)
            Button {
                self.document = nil
            } label: {
                Image(systemName: "xmark.circle.fill")
                    .foregroundStyle(AgentTheme.inkSecondary)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("移除文档")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(AgentTheme.border, lineWidth: 1)
        )
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Replace the field with the hold-to-talk bar and ask for permission.
    private func enterVoiceMode() {
        guard inputMode == .typing else { return }
        inputMode = .voice
        composerFocused = false
        Task { await dictation.prepare() }
    }

    /// Return to typing without committing anything the microphone heard.
    private func leaveVoiceMode() {
        dictation.cancel()
        inputMode = .typing
        composerFocused = true
    }

    /// Put the spoken sentence at the end of the draft for review.
    ///
    /// When the on-device sherpa-onnx (SenseVoiceSmall) model is installed,
    /// refine the captured WAV locally before merging into the draft so Claude
    /// sessions benefit from high-accuracy Chinese/English recognition even
    /// without a paired Mac.
    private func finishVoice() {
        Task { @MainActor in
            let capture = await dictation.finish()
            guard capture.text != nil || capture.audio != nil else { return }
            var spoken = capture.text ?? ""
            if let audio = capture.audio, LocalSpeechRecognizer.shared.isAvailableForUse,
               let refined = await LocalSpeechRecognizer.shared.transcribe(wav: audio),
               !refined.isEmpty
            {
                spoken = refined
            }
            guard !spoken.isEmpty else {
                dictation.note("没有听清，请再说一次")
                return
            }
            draft = VoiceTranscription.merged(into: draft, spoken)
            inputMode = .typing
            composerFocused = true
        }
    }

    /// Scroll once per burst: streaming text changes many times per second and
    /// an animation per token makes the transcript stutter.
    ///
    /// The followed row is pinned at its bottom edge: the newest text is the
    /// news, and pinning a row's top edge on an answer that outgrows the screen
    /// pulls the last line back up on the next chunk. The move is unanimated for
    /// the same reason. The task sleeps until the next update instead of ending,
    /// so a chunk that arrives mid-sleep is not dropped.
    private func scheduleScroll(_ proxy: ScrollViewProxy) {
        scrollWanted = true
        guard scrollTask == nil else { return }
        scrollTask = Task { @MainActor in
            while true {
                while scrollWanted {
                    scrollWanted = false
                    try? await Task.sleep(nanoseconds: 80_000_000)
                    let plan = transcriptScrollPlan(
                        streamingID: agent.streamingText.isEmpty ? nil : "streaming",
                        entries: displayEntries.map(\.id),
                        bottomID: "streaming"
                    )
                    guard let anchor = plan.anchor else { continue }
                    // Unanimated: an animation on a page that grows several
                    // times a second restarts from the previous offset and
                    // makes the transcript drift and snap back.
                    proxy.scrollTo(anchor, anchor: .bottom)
                }
                try? await Task.sleep(nanoseconds: 2_000_000_000)
                guard !scrollWanted else { continue }
                scrollTask = nil
                return
            }
        }
    }

    /// Open or close one turn's work from its fold capsule.
    ///
    /// Which groups are open lives here rather than in each group's own state,
    /// so a finished turn folds away by itself and an open fold survives the
    /// next snapshot. The change animates while the page moves in the same
    /// transaction, so the capsule opens and the newest text stays in view
    /// instead of the fold jumping the transcript twice.
    /// - Parameter id: identity of the work group.
    private func toggleWork(_ id: String) {
        if !openedWork.insert(id).inserted {
            openedWork.remove(id)
        }
        withAnimation(.easeOut(duration: 0.18)) {
            if let last = displayEntries.last {
                scrollProxy?.scrollTo(last.id, anchor: .bottom)
            }
        }
    }

    private func send() {
        let text = draft
        let images = photos.map(\.data)
        let file = document
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || !images.isEmpty
            || file != nil
        else { return }
        UIImpactFeedbackGenerator(style: .rigid).impactOccurred()
        dictation.cancel()
        inputMode = .typing
        draft = ""
        photos = []
        pickerItems = []
        document = nil
        attachError = nil
        attachExpanded = false
        composerFocused = false
        agent.send(text, images: images, document: file)
    }

    private func openCamera() {
        guard PhoneCamera.isAvailable else {
            attachError = "这台设备没有可用的相机"
            return
        }
        composerFocused = false
        attachError = nil
        showsCamera = true
    }

    /// Downscale a capture or library photo and stage it.
    private func stage(_ image: UIImage) {
        guard photos.count < 4 else {
            attachError = "一次最多带 4 张照片"
            return
        }
        guard let data = ComposerView.prepare(image) else {
            attachError = "无法压缩这张照片"
            return
        }
        attachError = nil
        photos.append(StagedPhoto(data: data))
    }

    /// Load and stage each picked library photo.
    private func loadPickedPhotos(_ items: [PhotosPickerItem]) {
        Task { @MainActor in
            for item in items {
                guard photos.count < 4 else {
                    attachError = "一次最多带 4 张照片"
                    break
                }
                do {
                    guard let original = try await item.loadTransferable(type: Data.self),
                          let image = UIImage(data: original)
                    else {
                        attachError = "无法读取这张照片"
                        continue
                    }
                    stage(image)
                } catch {
                    attachError = error.localizedDescription
                }
            }
        }
    }

    /// Read a chosen document while its security scope is open.
    private func read(_ result: Result<[URL], Error>) {
        switch result {
        case let .success(urls):
            guard let url = urls.first else { return }
            let accessed = url.startAccessingSecurityScopedResource()
            Task { @MainActor in
                defer {
                    if accessed {
                        url.stopAccessingSecurityScopedResource()
                    }
                }
                do {
                    let file = try await Task.detached { try PhoneDocumentReader.read(url) }.value
                    document = file
                    attachError = nil
                } catch {
                    attachError = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
                }
            }
        case let .failure(error):
            attachError = error.localizedDescription
        }
    }

    private static func byteCount(_ bytes: Int) -> String {
        ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
    }

    /// Start a blank conversation and move to the chat page. An agent seed would
    /// normally prepend its introduction message; the shared core has no public
    /// append-message API, so that seed copy stays a documented residual gap.
    private func openNewChat(agent seed: CloudAgentSeed?) {
        composerFocused = false
        showsAgentMarket = false
        agent.startNewConversation()
        route = .chat
        if seed != nil {
            showToast("已进入 \(seed?.name ?? "智能体") 的新对话")
        }
    }

    /// Open one stored conversation and move to the chat page.
    private func openConversation(_ id: String) {
        composerFocused = false
        agent.selectConversation(id)
        route = .chat
    }

    // MARK: Capability catalogue (entry page)

    private var capabilitySection: some View {
        VStack(spacing: 10) {
            DemoSectionHead(title: "能力管理")
            capabilityKindRow
            if installed(for: marketKind).isEmpty {
                Text(emptyText(for: marketKind))
                    .font(.caption)
                    .foregroundStyle(AgentTheme.inkSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
                    .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            }
            ForEach(installed(for: marketKind)) { capability in
                capabilityCard(capability)
            }
            recommended
            addCard
        }
        .padding(.horizontal, 18)
    }

    private var capabilityKindRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(AgentCapabilityKind.allCases) { kind in
                    let on = marketKind == kind
                    Button {
                        withAnimation(.easeInOut(duration: 0.16)) { marketKind = kind }
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: kind.symbol)
                            Text(kind.title)
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(on ? AgentTheme.onRed : AgentTheme.inkSecondary)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 36)
                        .background(
                            on ? AnyShapeStyle(TomatoGradient.signature) : AnyShapeStyle(AgentTheme.surface),
                            in: Capsule()
                        )
                        .overlay(Capsule().strokeBorder(on ? Color.clear : AgentTheme.border, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("market.kind.\(kind.rawValue)")
                }
            }
        }
    }

    private func installed(for kind: AgentCapabilityKind) -> [AgentCapability] {
        store.items.filter { $0.kind == kind }
    }

    private func emptyText(for kind: AgentCapabilityKind) -> String {
        switch kind {
        case .plugin: "还没有插件。插件把技能和 MCP 组合成一套能力。"
        case .skill: "还没有 Skill。Skill 是给 agent 的指令包，不执行代码。"
        case .mcp: "还没有 MCP。MCP 提供远程工具，所有外部数据都从这里来。"
        }
    }

    private func capabilityCard(_ capability: AgentCapability) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: capability.kind.symbol)
                .font(.body)
                .foregroundStyle(AgentTheme.accent)
                .frame(width: 38, height: 38)
                .background(AgentTheme.accent.opacity(0.10), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(capability.name)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(AgentTheme.ink)
                    Text("v\(capability.version)")
                        .font(.caption2)
                        .foregroundStyle(AgentTheme.inkSecondary)
                }
                Text(capability.summary)
                    .font(.caption)
                    .foregroundStyle(AgentTheme.inkSecondary)
                    .lineLimit(2)
                if !capability.tools.isEmpty {
                    Text("\(capability.tools.count) 个工具")
                        .font(.caption2)
                        .foregroundStyle(AgentTheme.accent)
                }
            }
            Spacer(minLength: 4)
            VStack(spacing: 8) {
                Toggle("", isOn: Binding(
                    get: { capability.enabled },
                    set: { store.setEnabled(capability, $0) }
                ))
                .labelsHidden()
                .tint(AgentTheme.accent)
                Button {
                    store.remove(capability)
                } label: {
                    Image(systemName: "trash")
                        .font(.caption)
                        .foregroundStyle(AgentTheme.inkSecondary)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(14)
        .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(AgentTheme.border, lineWidth: 1)
        )
    }

    @ViewBuilder
    private var addCard: some View {
        switch marketKind {
        case .mcp:
            Button { showsMCP = true } label: { addLabel("添加 MCP 服务器", "连接远程工具服务器") }
                .buttonStyle(.plain)
        case .skill:
            Button { showsSkill = true } label: { addLabel("添加 Skill", "写入一段给 agent 的指令") }
                .buttonStyle(.plain)
        case .plugin:
            Button {
                Task {
                    _ = try? await store.installPlugin(AgentPluginManifest(
                        name: "外卖订单助手",
                        version: "1.0",
                        summary: "把订单查询技能与 MCP 工具组合成一套能力。",
                        skillText: "查订单时先确认平台（淘宝闪购/外卖）与时间范围，再调用订单工具；只读，不下单不支付。",
                        mcpURL: nil,
                        mcpName: nil
                    ))
                }
            } label: { addLabel("安装示例插件", "技能 + MCP 的声明式组合") }
                .buttonStyle(.plain)
        }
    }

    private func addLabel(_ title: String, _ subtitle: String) -> some View {
        HStack(spacing: 12) {
            Image(systemName: "plus")
                .font(.body.weight(.semibold))
                .foregroundStyle(AgentTheme.accent)
                .frame(width: 38, height: 38)
                .background(AgentTheme.accent.opacity(0.10), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(AgentTheme.ink)
                Text(subtitle)
                    .font(.caption)
                    .foregroundStyle(AgentTheme.inkSecondary)
            }
            Spacer()
            Image(systemName: "chevron.right")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(AgentTheme.inkSecondary)
        }
        .padding(14)
        .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(AgentTheme.border, lineWidth: 1)
        )
    }

    /// Open-source capabilities the app knows how to install itself.
    private var recommended: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("推荐安装")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(AgentTheme.ink)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text("内置的开源 Skill、公开 MCP 端点与组合插件，点一下就能安装。")
                .font(.caption2)
                .foregroundStyle(AgentTheme.inkSecondary)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let installError {
                Text(installError)
                    .font(.caption2)
                    .foregroundStyle(AgentTheme.danger)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            ForEach(CapabilityCatalog.entries(for: marketKind)) { entry in
                catalogCard(entry)
            }
        }
        .padding(.top, 4)
    }

    /// One catalog row: what it is, where it comes from, and its install action.
    private func catalogCard(_ entry: CapabilityCatalogEntry) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: entry.kind.symbol)
                .font(.body)
                .foregroundStyle(AgentTheme.accent)
                .frame(width: 38, height: 38)
                .background(AgentTheme.accent.opacity(0.10), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(entry.name)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(AgentTheme.ink)
                        .accessibilityIdentifier("market.recommend.\(entry.id)")
                    Text("v\(entry.version)")
                        .font(.caption2)
                        .foregroundStyle(AgentTheme.inkSecondary)
                }
                Text(entry.summary)
                    .font(.caption)
                    .foregroundStyle(AgentTheme.inkSecondary)
                    .lineLimit(3)
                VStack(alignment: .leading, spacing: 2) {
                    if let url = URL(string: entry.sourceURL) {
                        Link(entry.sourceName, destination: url)
                            .font(.caption2)
                            .foregroundStyle(AgentTheme.accent)
                            .lineLimit(1)
                    } else {
                        Text(entry.sourceName)
                            .font(.caption2)
                            .foregroundStyle(AgentTheme.accent)
                            .lineLimit(1)
                    }
                    Text(entry.license)
                        .font(.caption2)
                        .foregroundStyle(AgentTheme.inkSecondary)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 4)
            installControl(entry)
        }
        .padding(14)
        .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(AgentTheme.border, lineWidth: 1)
        )
    }

    /// Install, installing, or already present.
    @ViewBuilder
    private func installControl(_ entry: CapabilityCatalogEntry) -> some View {
        if isInstalled(entry) {
            Label("已安装", systemImage: "checkmark.circle.fill")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(AgentTheme.success)
                .accessibilityIdentifier("market.installed.\(entry.id)")
        } else if installing.contains(entry.id) {
            ProgressView()
                .controlSize(.small)
                .accessibilityIdentifier("market.installing.\(entry.id)")
        } else {
            Button("安装") {
                install(entry)
            }
            .font(.caption.weight(.semibold))
            .buttonStyle(.bordered)
            .tint(AgentTheme.accent)
            .controlSize(.small)
            .accessibilityIdentifier("market.install.\(entry.id)")
        }
    }

    /// Whether a catalog row is already in the capability table.
    private func isInstalled(_ entry: CapabilityCatalogEntry) -> Bool {
        switch entry.kind {
        case .mcp:
            store.items.contains { $0.kind == .mcp && $0.mcpURL == entry.mcpURL }
        case .skill:
            store.items.contains { $0.kind == .skill && $0.name == entry.name }
        case .plugin:
            store.items.contains { $0.kind == .plugin && $0.name == entry.name }
        }
    }

    /// Install one catalog row; remote entries connect before they appear.
    private func install(_ entry: CapabilityCatalogEntry) {
        installError = nil
        switch entry.kind {
        case .skill:
            guard let text = entry.skillText else { return }
            store.installSkill(name: entry.name, text: text)
        case .mcp, .plugin:
            guard !installing.contains(entry.id) else { return }
            installing.insert(entry.id)
            Task {
                defer { installing.remove(entry.id) }
                do {
                    if entry.kind == .plugin {
                        _ = try await store.installPlugin(entry.manifest)
                    } else if let url = entry.mcpURL {
                        _ = try await store.installMCP(urlString: url, name: entry.name, token: "")
                    }
                } catch {
                    installError = "\(entry.name)：\(error.localizedDescription)"
                }
            }
        }
    }
}

// MARK: - Install sheets

/// Add one MCP server by endpoint.
struct MCPInstallSheet: View {
    @ObservedObject var store: AgentCapabilityStore
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var url = ""
    @State private var token = ""
    @State private var busy = false
    @State private var failure: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("名称", text: $name)
                    TextField("https://… 或 http://…", text: $url)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                    SecureField("Bearer Token（可选）", text: $token)
                } header: {
                    Text("MCP 服务器")
                } footer: {
                    Text("只支持远程 HTTP（Streamable HTTP）。添加时会连接服务器并读取工具列表。")
                }
                if let failure {
                    Section { Text(failure).foregroundStyle(AgentTheme.danger).font(.footnote) }
                }
                Section {
                    Button(busy ? "连接中…" : "连接并添加") { Task { await install() } }
                        .disabled(busy || url.isEmpty)
                }
            }
            .scrollDismissesKeyboard(.immediately)
            .presentationDragIndicator(.visible)
            .navigationTitle("添加 MCP")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } } }
        }
    }

    private func install() async {
        busy = true
        defer { busy = false }
        do {
            try await store.installMCP(urlString: url, name: name, token: token)
            dismiss()
        } catch {
            failure = (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
        }
    }
}

/// Add one skill as instructions.
struct SkillInstallSheet: View {
    @ObservedObject var store: AgentCapabilityStore
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var text = ""

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("名称", text: $name)
                    TextField("给 agent 的指令…", text: $text, axis: .vertical)
                        .lineLimit(4 ... 10)
                } header: {
                    Text("Skill")
                } footer: {
                    Text("Skill 只影响 agent 的提示词，不执行任何代码。")
                }
                Section {
                    Button("添加") {
                        store.installSkill(name: name, text: text)
                        dismiss()
                    }
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .scrollDismissesKeyboard(.immediately)
            .presentationDragIndicator(.visible)
            .navigationTitle("添加 Skill")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("取消") { dismiss() } } }
        }
    }
}

// MARK: - Model settings

/// Model endpoint, key, and model id for the local agent.
struct AgentModelSettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var agent = PhoneAgentModel.shared
    @ObservedObject private var auth = AccountAuthStore.shared
    @State private var showsLogin = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("运行位置", value: "公司 agent_service")
                    if auth.isSignedIn {
                        LabeledContent("账号", value: "已登录")
                        Button("退出登录", role: .destructive) {
                            auth.clear()
                            agent.startNewConversation()
                        }
                    } else {
                        Button("飞书登录") { showsLogin = true }
                            .accessibilityIdentifier("phone.settings.login")
                    }
                } header: {
                    Text("Agent")
                } footer: {
                    Text("模型调用、工具与会话都在公司 agent_service；手机不保存模型 Key。")
                }

                Section {
                    LabeledContent("当前模型", value: AgentBackendStore.serviceModelRoute ?? "服务端默认")
                } header: {
                    Text("模型")
                } footer: {
                    Text("在对话页的模型芯片里切换；选择会写回当前会话，下一条消息生效。")
                }

                Section {
                    LabeledContent("服务端", value: AgentBackendStore.serviceBase.host ?? "测试环境")
                } header: {
                    Text("连接")
                } footer: {
                    Text("固定接入公司 agent_service 测试服务端，无需配置地址。")
                }
            }
            .navigationTitle("Claude 设置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { dismiss() }
                }
            }
            .sheet(isPresented: $showsLogin) {
                FeishuLoginSheet(base: CompanyAuth.baseURL) { session, _ in
                    auth.save(sessionId: session, searchBaseURL: CompanyAuth.baseURL.absoluteString)
                    Task { await agent.refreshServiceConversations() }
                }
                .tomatoSheet([.large])
            }
            .presentationDragIndicator(.visible)
        }
    }
}

// MARK: - Staged photos

/// One JPEG staged for the next Tomato Phone prompt.
private struct StagedPhoto: Identifiable, Equatable {
    let id = UUID()
    let data: Data
    /// Decoded once at staging: the strip and the send path both reuse it, so a
    /// keystroke no longer re-decodes every staged photo.
    let image: UIImage?

    init(data: Data) {
        self.data = data
        image = UIImage(data: data)
    }

    static func == (lhs: StagedPhoto, rhs: StagedPhoto) -> Bool {
        lhs.id == rhs.id && lhs.data == rhs.data
    }
}

/// One attached photo in a transcript row, decoded off the main thread at the
/// size it is drawn.
///
/// The row used to read the file and decode the full-resolution JPEG inside
/// `body`, once per photo per evaluation; a 12 MP pick is tens of milliseconds
/// of main-thread work for a 156 pt tile. Decoded tiles are shared through one
/// cache keyed by the attachment's identity.
private struct AgentPhotoTile: View {
    let attachment: AgentAttachment
    let agent: PhoneAgentModel

    @State private var image: UIImage?

    /// Decoded tiles shared by every row; the transcript holds few distinct
    /// photos and each is immutable once attached. Bounded so a photo-heavy
    /// history cannot grow without limit between memory warnings.
    private static let cache: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 24
        return cache
    }()

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
            } else {
                Color.clear
            }
        }
        .frame(width: 156, height: 156)
        .clipShape(RoundedRectangle(cornerRadius: AgentTheme.bubbleRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: AgentTheme.bubbleRadius, style: .continuous)
                .strokeBorder(AgentTheme.border, lineWidth: 1)
        )
        .accessibilityLabel("附带的照片")
        .task(id: attachment.id) {
            let key = attachment.id as NSString
            if let hit = Self.cache.object(forKey: key) {
                image = hit
                return
            }
            let decoded = await Task.detached(priority: .userInitiated) { [agent, attachment] () -> UIImage? in
                guard let data = agent.imageData(for: attachment) else { return nil }
                return Self.downsampled(data, to: 312)
            }.value
            guard let decoded else { return }
            Self.cache.setObject(decoded, forKey: key)
            image = decoded
        }
    }

    /// Decode straight to the tile size instead of materializing the original.
    private static func downsampled(_ data: Data, to edge: CGFloat) -> UIImage? {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithData(data as CFData, options) else {
            return UIImage(data: data)
        }
        let request = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: edge,
        ] as [CFString: Any] as CFDictionary
        guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, request) else {
            return UIImage(data: data)
        }
        return UIImage(cgImage: cg)
    }
}
