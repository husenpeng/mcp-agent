//
//  HomeView.swift
//  Tomato Remote
//
//  Reconstructed 1:1 from the concept demo `viewHome()`: hero page-head,
//  live gradient card, Claude (cloud) entry, 今日回顾 vine, 等你确认,
//  定时任务 switch rows, and the 个人记忆 wash entry.
//

import Combine
import SwiftUI

/// Live progress of one session row: the goal round, its bound, the token count, and the phase text.
private struct LiveMeta {
    let round: Int
    let max: Int?
    let tok: Int?
    let phase: String
}

extension HomeView {
    private func liveMeta(_ s: SessionSummary) -> LiveMeta {
        let values = s.projections?.values
        let goal = GoalProgress(projection: values?["goal"])
        var tok = 0
        var turns = 0
        if let page = model.previews.page(for: s.sessionId) {
            for event in page {
                guard let usage = event["data"]?["usage"] else { continue }
                turns += 1
                tok += Int(usage["inputTokens"]?.doubleValue ?? usage["input"]?.doubleValue ?? 0)
                tok += Int(usage["outputTokens"]?.doubleValue ?? usage["output"]?.doubleValue ?? 0)
            }
        }
        if tok == 0, let usage = values?["usage"] ?? values?["totals"] ?? values?["tokenTotals"] {
            tok = Int(usage["inputTokens"]?.doubleValue ?? 0) + Int(usage["outputTokens"]?.doubleValue ?? 0)
        }
        let round = goal?.roundsStarted ?? turns
        return LiveMeta(round: round, max: goal?.maxGoalRounds, tok: tok > 0 ? tok : nil, phase: goal?.phaseText ?? "进行中")
    }
}

struct HomeView: View {
    @EnvironmentObject private var model: AppModel
    @EnvironmentObject private var interactions: InteractionCenter
    @StateObject private var home = HomeModel()
    @State private var showsPending = false
    @State private var showsMemory = false
    @State private var showsRecapList = false
    @State private var liveIndex = 0

    /// The page index guaranteed to exist this render, so the paging collection
    /// never scrolls to an item the running set no longer has.
    private var safeLiveIndex: Int {
        min(liveIndex, max(0, runningSessions.count - 1))
    }

    @State private var liveMetas: [String: LiveMeta] = [:]

    var body: some View {
        NavigationStack {
            ScrollView {
                // Lazy: the recap, tasks and schedules below the fold cost
                // nothing until they scroll in.
                LazyVStack(alignment: .leading, spacing: 0) {
                    hero
                    liveCard
                    claudeEntry
                    todaySection
                    pendingSection
                    schedulesSection
                    memoryEntry
                }
                .padding(.bottom, 24)
            }
            .background(TomatoSurface.page)
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar(.hidden, for: .navigationBar)
            .tomatoScrollEdge()
            .tomatoFloatingTabs()
            .refreshable {
                await model.refreshSessions()
                home.follow(model.sessions)
                await home.refresh()
            }
            .sheet(isPresented: $showsPending) {
                InteractionSheet(center: interactions)
                    .tomatoSheet()
            }
            .navigationDestination(isPresented: $showsMemory) {
                MemoryView()
            }
            .navigationDestination(isPresented: $showsRecapList) {
                RecapListView(items: home.insights?.recap?.workItems ?? [], day: home.insights?.recap?.day ?? "")
            }
            .task {
                AppLog.screen("今天")
                if model.sessions.isEmpty {
                    await model.refreshSessions()
                }
                home.start(hub: model.hub, sessions: model.sessions)
                // TEMP(demo-verify): 启动参数直达回顾详情，便于真机截图验收。
                if ProcessInfo.processInfo.arguments.contains("-TOMATO_OPEN_RECAP_DETAIL") {
                    try? await Task.sleep(nanoseconds: 1_500_000_000)
                    showsRecapList = true
                }
            }
        }
    }

    // MARK: - Hero (demo .page-head.hero)

    private var hero: some View {
        let recap = home.insights?.recap
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Circle().fill(TomatoBrand.solid).frame(width: 7, height: 7)
                Text("\(recap?.day ?? Self.todayLabel) · Mac \(model.hub == nil ? "离线" : "在线")")
                    .font(.caption.weight(.semibold).monospacedDigit())
                    .foregroundStyle(TomatoInk.secondary)
                Spacer()
                Image(systemName: "sparkles")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(TomatoInk.onRed)
                    .frame(width: 34, height: 34)
                    .background(TomatoGradient.signature, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            HStack(spacing: 8) {
                chip(icon: "bubble.left.fill", label: "消息", value: "\(recap?.messageCount ?? 0)")
                chip(dot: TomatoContainer.success.label, label: "完成", value: "\(doneCount)")
                chip(dot: TomatoBrand.solid, label: "待办", value: "\(home.openTasks.count)")
            }
            .padding(.top, 2)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(TomatoGradient.softWash)
        .clipShape(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous).strokeBorder(TomatoLine.brandSoft, lineWidth: 1))
        .overlay(alignment: .leading) {
            UnevenRoundedRectangle(topLeadingRadius: TomatoCorner.card, bottomLeadingRadius: TomatoCorner.card)
                .fill(TomatoGradient.spine)
                .frame(width: 4)
        }
        .clipShape(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
        .padding(.horizontal, 18)
        .padding(.top, 12)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("home.header")
    }

    private func chip(icon: String? = nil, dot: Color? = nil, label: String, value: String) -> some View {
        HStack(spacing: 5) {
            if let icon {
                Image(systemName: icon).font(.system(size: 11)).foregroundStyle(TomatoInk.secondary)
            }
            if let dot {
                Circle().fill(dot).frame(width: 7, height: 7)
            }
            Text(label).font(.caption).foregroundStyle(TomatoInk.secondary)
            Text(value).font(.caption.weight(.bold).monospacedDigit()).foregroundStyle(TomatoInk.primary)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 5)
        .background(TomatoSurface.card.opacity(0.6), in: Capsule())
    }

    private var doneCount: Int {
        (home.insights?.recap?.workItems ?? []).filter { $0.status == "done" }.count
    }

    private static var todayLabel: String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: Date())
    }

    // MARK: - Live strip (demo .live, compact + marquee)

    private var runningSessions: [SessionSummary] {
        model.sessions.filter(\.running)
    }

    @ViewBuilder
    private var liveCard: some View {
        let running = runningSessions
        if !running.isEmpty {
            // Clamp at render time: an onChange clamp runs after the body that
            // already submitted an out-of-range selection, which crashes the
            // paging collection view when the running set shrinks.
            TabView(selection: Binding(
                get: { safeLiveIndex },
                set: { liveIndex = $0 }
            )) {
                ForEach(Array(running.enumerated()), id: \.element.sessionId) { idx, s in
                    liveStrip(s).tag(idx)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .frame(height: 92)
            .clipShape(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous).strokeBorder(TomatoLine.brandSoft, lineWidth: 1))
            .padding(.horizontal, 18)
            .padding(.top, 12)
            .onReceive(Timer.publish(every: 3, on: .main, in: .common).autoconnect()) { _ in
                for s in running {
                    liveMetas[s.sessionId] = liveMeta(s)
                }
                guard running.count > 1 else { return }
                withAnimation(.easeInOut(duration: 0.45)) {
                    liveIndex = (liveIndex + 1) % running.count
                }
            }
            .task(id: running.map(\.sessionId).joined(separator: ",")) {
                for s in running {
                    await model.prefetch(s)
                    liveMetas[s.sessionId] = liveMeta(s)
                }
            }
            .onChange(of: running.count) { _, n in
                if liveIndex >= n {
                    liveIndex = 0
                }
            }
            .accessibilityIdentifier("home.live")
        }
    }

    private func liveStrip(_ s: SessionSummary) -> some View {
        let meta = liveMetas[s.sessionId] ?? liveMeta(s)
        return Button {
            model.tab = .sessions
        } label: {
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 6) {
                    Circle().fill(.white).frame(width: 6, height: 6)
                        .opacity(0.9)
                    Text("正在发生 · \(meta.phase)")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.white.opacity(0.85))
                    Spacer()
                    if runningSessions.count > 1 {
                        Text("\(safeLiveIndex + 1)/\(runningSessions.count)")
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.white.opacity(0.7))
                    }
                    Image(systemName: "chevron.right")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.8))
                }
                Text(s.displayTitle)
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(.white)
                    .lineLimit(1).truncationMode(.tail)
                HStack(spacing: 8) {
                    if meta.round > 0 {
                        Text(meta.max.map { "第 \(meta.round)/\($0) 轮" } ?? "第 \(meta.round) 轮")
                            .font(.caption2.weight(.semibold).monospacedDigit())
                            .foregroundStyle(.white.opacity(0.9))
                    }
                    if let tok = meta.tok {
                        Text("\(Self.formatTok(tok)) tok")
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.white.opacity(0.9))
                    }
                    if meta.round == 0, meta.tok == nil {
                        Text(s.cwd.map { URL(fileURLWithPath: $0).lastPathComponent } ?? "Mac 会话")
                            .font(.caption2)
                            .foregroundStyle(.white.opacity(0.8))
                            .lineLimit(1)
                        Text(relativeTime(s.updatedAt))
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(.white.opacity(0.8))
                    }
                    Spacer()
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .background(TomatoGradient.signature)
        }
        .buttonStyle(.plain)
    }

    private static func formatTok(_ n: Int) -> String {
        if n >= 1_000_000 {
            return String(format: "%.1fM", Double(n) / 1_000_000)
        }
        if n >= 1000 {
            return String(format: "%.1fk", Double(n) / 1000)
        }
        return "\(n)"
    }

    // MARK: - Claude entry (demo Phone row)

    private var claudeEntry: some View {
        DemoRow(icon: "sparkles", title: "Claude", desc: "云端 Agent 对话与创作，不连 Mac。") {
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(TomatoInk.tertiary)
        } action: {
            model.tab = .phoneAgent
        }
        .padding(.horizontal, 18)
        .padding(.top, 12)
    }

    // MARK: - 今日回顾 (demo vine)

    private var todaySection: some View {
        VStack(alignment: .leading, spacing: 0) {
            DemoSectionHead(title: "今日回顾") {
                Button {
                    showsRecapList = true
                } label: {
                    HStack(spacing: 3) {
                        if let n = home.insights?.recap?.messageCount, n > 0 {
                            Text("\(n) 条消息").font(.caption.monospacedDigit()).foregroundStyle(TomatoInk.tertiary)
                        }
                        Text("查看全部").font(.caption.weight(.semibold)).foregroundStyle(TomatoBrand.solid)
                        Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(TomatoBrand.solid)
                    }
                }
                .buttonStyle(.plain)
            }
            let items = home.insights?.recap?.workItems ?? []
            if items.isEmpty {
                Text(home.isLoading ? "正在读今天的会话……" : "今天还没有可以归纳的会话。")
                    .font(.footnote)
                    .foregroundStyle(TomatoInk.secondary)
                    .padding(.horizontal, 18)
            } else {
                DemoVine(nodes: items.prefix(10).map { item in
                    DemoVine.Node(
                        state: item.status == "done" ? .done : (item.status == "ongoing" ? .live : .open),
                        t: item.problem,
                        d: item.conclusion,
                        when: home.insights?.recap?.day ?? ""
                    )
                })
            }
        }
        .padding(.top, 22)
    }

    // MARK: - 等你确认 (demo mem cand / pending)

    @ViewBuilder
    private var pendingSection: some View {
        if interactions.hasPending {
            VStack(alignment: .leading, spacing: 0) {
                DemoSectionHead(title: "等你确认") {
                    Button("全部") { showsPending = true }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(TomatoBrand.solid)
                }
                DemoRow(icon: "bell.badge.fill", wash: true, title: "Agent 在等你", desc: interactions.pending.first?.summary) {
                    DemoPill(text: "\(interactions.pending.count)", state: .run)
                } action: {
                    showsPending = true
                }
                .padding(.horizontal, 18)
            }
            .padding(.top, 22)
        }
    }

    // MARK: - 定时任务 (demo switch rows)

    private var schedulesSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            DemoSectionHead(title: "定时任务") {
                NavigationLink("管理") { SchedulesView(home: home) }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(TomatoBrand.solid)
            }
            if home.upcoming.isEmpty {
                Text(home.schedulesUnavailable ? "Host 上没有定时任务服务。" : "没有进行中的定时任务。可以在会话里让 Agent 建一个。")
                    .font(.footnote)
                    .foregroundStyle(TomatoInk.secondary)
                    .padding(.horizontal, 18)
            } else {
                VStack(spacing: 8) {
                    ForEach(home.upcoming) { entry in
                        DemoRow(
                            icon: "clock",
                            neutral: true,
                            title: entry.title,
                            desc: entry.recurrence ?? (entry.nextDue?.formatted(date: .omitted, time: .shortened) ?? "")
                        ) {
                            DemoSwitch(on: true) {}
                        }
                    }
                }
                .padding(.horizontal, 18)
            }
        }
        .padding(.top, 22)
    }

    // MARK: - 个人记忆 (demo wash row)

    private var memoryEntry: some View {
        DemoRow(icon: "brain.head.profile", wash: true, title: "个人记忆", desc: "偏好、习惯和事实，由 Agent 记住并在这里确认。") {
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(TomatoInk.tertiary)
        } action: {
            showsMemory = true
        }
        .padding(.horizontal, 18)
        .padding(.top, 22)
        .accessibilityIdentifier("home.memory")
    }
}
