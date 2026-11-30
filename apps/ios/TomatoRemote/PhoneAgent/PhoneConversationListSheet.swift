//
//  PhoneConversationListSheet.swift
//  Tomato Remote
//
//  Tomato Phone's history sheet: account row, pgrid shortcuts, grouped
//  conversations to switch between, rename, and remove. Search, swipe actions,
//  and the rename/delete flows are retained.
//

import SwiftUI
import UIKit

/// The history sheet under the Tomato Phone header.
struct PhoneConversationListSheet: View {
    @ObservedObject var agent: PhoneAgentModel
    @ObservedObject private var auth = AccountAuthStore.shared
    /// Settings and audit are owned by the parent tab; the pgrid and audit row
    /// hand the taps back.
    var onOpenSettings: () -> Void = {}
    var onOpenAudit: () -> Void = {}

    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    /// Conversation being renamed.
    @State private var renaming: PhoneConversationSummary?
    /// Conversation the delete confirmation names.
    @State private var pendingDelete: PhoneConversationSummary?
    /// Local placeholder toast for demo-only grid actions.
    @State private var placeholder: String?
    @State private var placeholderTask: Task<Void, Never>?
    /// The account the BFF verified for this phone, once the read lands.
    @State private var profile: CompanyUser?

    var body: some View {
        VStack(spacing: 0) {
            SheetHeader(
                title: "会话",
                caption: "Claude 的对话只保存在这台手机上。",
                onClose: { dismiss() }
            )
            ScrollView {
                VStack(spacing: 12) {
                    accountRow
                    pgrid
                    if agent.isRunning {
                        runningNotice
                    }
                    if !agent.conversations.isEmpty {
                        searchField
                    }
                    content
                }
                .padding(.horizontal, 18)
                .padding(.bottom, 20)
            }
        }
        .background(TomatoSurface.page)
        .task { await loadProfile() }
        .overlay(alignment: .bottom) {
            if let placeholder {
                CloudToast(text: placeholder)
                    .padding(.bottom, 86)
            }
        }
        .sheet(item: $renaming) { summary in
            PhoneConversationRenameSheet(title: summary.title) { title in
                agent.rename(summary.id, to: title)
                renaming = nil
            }
            .tomatoSheet([.height(260)])
        }
        .confirmationDialog(
            "删除这个会话？",
            isPresented: Binding(
                get: { pendingDelete != nil },
                set: {
                    if !$0 {
                        pendingDelete = nil
                    }
                }
            ),
            titleVisibility: .visible,
            presenting: pendingDelete
        ) { summary in
            Button("删除", role: .destructive) {
                agent.delete(summary)
                pendingDelete = nil
            }
            Button("取消", role: .cancel) {
                pendingDelete = nil
            }
        } message: { summary in
            Text(deleteMessage(for: summary))
        }
    }

    // MARK: Account + shortcuts

    /// The signed-in account: 34pt gradient avatar, name and email, status pill.
    /// The row names the person the BFF verified, never a placeholder: the
    /// history sheet is the first surface a reader checks the phone against, so
    /// an invented `me@example.com` there read as a real account. Until the
    /// profile lands it says what it knows — a signed-in cloud account — and
    /// the name and email fill in when the read settles.
    private var accountRow: some View {
        HStack(spacing: 12) {
            Text(accountInitial)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(TomatoInk.onRed)
                .frame(width: 34, height: 34)
                .background(TomatoGradient.signature, in: Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text(accountTitle)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(AgentTheme.ink)
                    .lineLimit(1)
                Text(accountSubtitle)
                    .font(.caption)
                    .foregroundStyle(AgentTheme.inkSecondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
            Spacer(minLength: 8)
            DemoPill(
                text: auth.isSignedIn ? "已登录" : "未登录",
                state: auth.isSignedIn ? .ok : .idle,
                icon: auth.isSignedIn ? "checkmark" : "person"
            )
        }
        .padding(.vertical, 4)
    }

    /// First letter of the verified name, or the account glyph before it lands.
    private var accountInitial: String {
        guard let letter = profile?.displayName.first else { return "U" }
        return String(letter).uppercased()
    }

    /// The person's name, the verified email, or the signed-in state.
    private var accountTitle: String {
        if let profile {
            return profile.displayName
        }
        return auth.isSignedIn ? "云端账号" : "未登录"
    }

    /// Where the account lives, plus the email once the profile names it.
    private var accountSubtitle: String {
        guard let profile else {
            return auth.isSignedIn ? "正在读取账号…" : "登录后可跨设备使用"
        }
        let trimmed = profile.email.trimmingCharacters(in: .whitespacesAndNewlines)
        // The name falls back to the email, so the line does not repeat it.
        guard !trimmed.isEmpty, trimmed != profile.displayName else { return "云端账号" }
        return "云端账号 · \(trimmed)"
    }

    /// Demo pgrid: new conversation, my agents, favourites placeholder, settings.
    private var pgrid: some View {
        CloudPGrid(items: [
            CloudPGrid.Item(icon: "plus", title: "新对话", identifier: "phone.history.new") {
                agent.startNewConversation()
                dismiss()
            },
            CloudPGrid.Item(icon: "cpu", title: "我的智能体") {
                dismiss()
            },
            CloudPGrid.Item(icon: "sparkles", title: "收藏") {
                showPlaceholder("演示中：收藏")
            },
            CloudPGrid.Item(icon: "gearshape", title: "设置") {
                dismiss()
                onOpenSettings()
            },
        ])
        .padding(.bottom, 4)
    }

    /// Audit entry kept reachable next to the pgrid; the demo has no home for it.
    private var auditRow: some View {
        Button {
            dismiss()
            onOpenAudit()
        } label: {
            HStack(spacing: 12) {
                Image(systemName: "list.bullet.rectangle")
                    .font(.body)
                    .foregroundStyle(AgentTheme.accent)
                    .frame(width: 38, height: 38)
                    .background(AgentTheme.accent.opacity(0.10), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text("会话审计")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(AgentTheme.ink)
                    Text("查看服务端事件与缓存记录")
                        .font(.caption)
                        .foregroundStyle(AgentTheme.inkSecondary)
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.right")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(AgentTheme.inkSecondary)
            }
            .padding(12)
            .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(AgentTheme.border, lineWidth: 1)
            )
        }
        .buttonStyle(TomatoPressableStyle())
        .accessibilityIdentifier("phone.audit")
    }

    /// One local placeholder toast, auto-hidden after 1800ms.
    private func showPlaceholder(_ message: String) {
        placeholder = message
        placeholderTask?.cancel()
        placeholderTask = Task { @MainActor in
            try? await Task.sleep(nanoseconds: 1_800_000_000)
            placeholder = nil
        }
    }

    /// A turn belongs to the conversation it started in, so the sheet says what
    /// switching will do before the reader taps a row.
    private var runningNotice: some View {
        HStack(spacing: 6) {
            RunningDot()
            Text("回答进行中，切换会话会停止当前回答。")
                .font(.caption)
                .foregroundStyle(TomatoToken.labelCaption)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.bottom, 4)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("回答进行中，切换会话会停止当前回答。")
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.footnote)
                .foregroundStyle(TomatoToken.labelDimmed)
            TextField("搜索会话", text: $query)
                .font(.subheadline)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
                .accessibilityIdentifier("phone.conversation.search")
            if !query.isEmpty {
                Button {
                    query = ""
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.footnote)
                        .foregroundStyle(TomatoToken.labelDimmed)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("清除搜索")
            }
        }
        .padding(.horizontal, 12)
        .frame(height: 38)
        .background(TomatoSurface.variant, in: Capsule())
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        if agent.conversations.isEmpty {
            EmptyPlaceholder(
                systemImage: "clock.arrow.circlepath",
                title: "还没有会话",
                detail: "发送第一条消息后，会话会按时间列在这里。"
            )
        } else if filtered.isEmpty {
            EmptyPlaceholder(
                systemImage: "magnifyingglass",
                title: "没有匹配的会话",
                detail: "换一个关键词试试。"
            )
        } else {
            VStack(spacing: 12) {
                auditRow
                ForEach(groups) { group in
                    VStack(spacing: 6) {
                        DemoGroup(title: group.title, count: group.items.count)
                        VStack(spacing: 0) {
                            ForEach(group.items) { summary in
                                HStack(spacing: 4) {
                                    DemoPlain(
                                        icon: "bubble.left.and.bubble.right",
                                        title: summary.title,
                                        desc: summary.preview,
                                        when: whenText(summary),
                                        identifier: "phone.conversation.row.\(summary.id)"
                                    ) {
                                        open(summary)
                                    }
                                    // The rows are a plain stack, not a `List`:
                                    // `swipeActions` only fire inside a list, so
                                    // the row carried no working way to rename or
                                    // delete it. A visible menu restores both.
                                    Menu {
                                        Button {
                                            renaming = summary
                                        } label: {
                                            Label("重命名", systemImage: "pencil")
                                        }
                                        Button(role: .destructive) {
                                            pendingDelete = summary
                                        } label: {
                                            Label("删除", systemImage: "trash")
                                        }
                                    } label: {
                                        Image(systemName: "ellipsis")
                                            .font(.footnote.weight(.semibold))
                                            .foregroundStyle(AgentTheme.inkSecondary)
                                            .frame(width: 32, height: 44)
                                            .contentShape(Rectangle())
                                    }
                                    .accessibilityLabel("会话操作")
                                    .accessibilityIdentifier("phone.conversation.menu.\(summary.id)")
                                }
                                .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                                    Button(role: .destructive) {
                                        pendingDelete = summary
                                    } label: {
                                        Label("删除", systemImage: "trash")
                                    }
                                    Button {
                                        renaming = summary
                                    } label: {
                                        Label("重命名", systemImage: "pencil")
                                    }
                                    .tint(AgentTheme.accent)
                                }
                                .contextMenu {
                                    if let preview = summary.preview, !preview.isEmpty {
                                        Button {
                                            UIPasteboard.general.string = preview
                                        } label: {
                                            Label("复制消息", systemImage: "doc.on.doc")
                                        }
                                    }
                                    Button {
                                        renaming = summary
                                    } label: {
                                        Label("重命名", systemImage: "pencil")
                                    }
                                    Button(role: .destructive) {
                                        pendingDelete = summary
                                    } label: {
                                        Label("删除", systemImage: "trash")
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private struct SummaryGroup: Identifiable {
        let id: String
        let title: String
        let items: [PhoneConversationSummary]
    }

    private var groups: [SummaryGroup] {
        let order = ["今天", "昨天", "更早"]
        let grouped = Dictionary(grouping: filtered) { group(for: $0.updatedAt) }
        return order.compactMap { title in
            guard let items = grouped[title], !items.isEmpty else { return nil }
            return SummaryGroup(id: title, title: title, items: items)
        }
    }

    /// Conversations matching the search, in history order.
    private var filtered: [PhoneConversationSummary] {
        let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !needle.isEmpty else { return agent.conversations }
        return agent.conversations.filter {
            $0.title.localizedCaseInsensitiveContains(needle)
                || ($0.preview ?? "").localizedCaseInsensitiveContains(needle)
        }
    }

    /// Read the verified account for this phone, once per opening.
    ///
    /// A signed-out phone, or one whose stored session carries no BFF origin,
    /// has nothing to verify and leaves `profile` nil; the row then reports the
    /// signed-in state instead of inventing a person.
    private func loadProfile() async {
        guard profile == nil, let context = auth.searchContext else { return }
        do {
            let user = try await CompanyAuth.verify(base: context.base, sessionId: context.sessionId)
            guard !Task.isCancelled else { return }
            profile = user
        } catch {
            // The row is secondary to the conversation list; a failed read
            // leaves the generic signed-in wording rather than an error banner.
            AppLog.warning(.app, "会话列表读取账号失败", detail: describe(error))
        }
    }

    /// Open one conversation and leave the history.
    /// - Parameter summary: the row the reader tapped.
    private func open(_ summary: PhoneConversationSummary) {
        agent.selectConversation(summary.id)
        dismiss()
    }
}

extension PhoneConversationListSheet {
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

    private func deleteMessage(for summary: PhoneConversationSummary) -> String {
        let isRunning = agent.isRunning && summary.id == agent.activeConversationId
        if isRunning {
            return "当前回答会停止；消息和附件会从这台手机上移除，不能恢复。"
        }
        return "消息和附件会从这台手机上移除，不能恢复。"
    }
}

/// One title field for a stored conversation.
private struct PhoneConversationRenameSheet: View {
    let onSave: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var title: String

    /// Open the field on the conversation's current name.
    /// - Parameters:
    ///   - title: the name the row shows now.
    ///   - onSave: called with the trimmed, non-empty new name.
    init(title: String, onSave: @escaping (String) -> Void) {
        _title = State(initialValue: title)
        self.onSave = onSave
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SheetHeader(title: "重命名会话", caption: "只改列表里的显示名。", onClose: { dismiss() })
            TextField("标题", text: $title)
                .font(.body)
                .padding(.horizontal, 14)
                .frame(height: 46)
                .background(TomatoSurface.variant, in: RoundedRectangle(cornerRadius: TomatoRadius.md, style: .continuous))
                .padding(.horizontal, 20)
                .accessibilityIdentifier("phone.conversation.rename")
            Spacer(minLength: 0)
            SheetPrimaryButton(
                title: "保存",
                isEnabled: !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ) {
                let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty else { return }
                onSave(trimmed)
                dismiss()
            }
            .padding(.bottom, 22)
        }
        .background(TomatoSurface.page)
    }
}
