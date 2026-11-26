//
//  PhoneProcessGroup.swift
//  Tomato Remote
//
//  One turn's thinking and tool calls, folded under a single row. The answer
//  stays on the transcript; the work that produced it opens on a tap, one item
//  per row, with each row opening its own detail.
//

import SwiftUI

/// A turn's folded work in the Tomato Phone transcript.
struct PhoneProcessGroup: View {
    let items: [PhoneProcessItem]
    let running: Bool
    /// What the running turn is doing, when it is the running one.
    var phase: PhoneTurnPhase = .idle
    /// When the running turn began; the capsule counts from it.
    var startedAt: Date?
    /// Whether the work is drawn open, decided by the transcript.
    let open: Bool
    /// The capsule's tap; the transcript owns the fold.
    let toggle: () -> Void
    /// Tool whose full result is presented.
    @State private var detail: PhoneProcessItem?

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            VStack(spacing: 0) {
                Image(systemName: "cpu")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(TomatoBrand.solid)
                    .frame(width: 26, height: 26)
                    .background(TomatoGradient.softWash, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                Rectangle()
                    .fill(TomatoLine.strong)
                    .frame(width: 2)
                    .padding(.top, 6)
                    .frame(maxHeight: .infinity)
            }
            .frame(width: 26)
            VStack(alignment: .leading, spacing: 8) {
                header
                if open {
                    stepsRail
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .sheet(item: $detail) { item in
            PhoneToolDetailSheet(item: item)
                .tomatoSheet([.large])
        }
    }

    /// Expanded steps: 2pt left rail, 12pt leading padding, 6pt gap, 6pt top.
    private var stepsRail: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(items) { item in
                detailRow(item)
            }
        }
        .padding(.leading, 12)
        .padding(.top, 6)
        .overlay(alignment: .leading) {
            Rectangle()
                .fill(TomatoLine.strong)
                .frame(width: 2)
        }
    }

    /// The one line the transcript shows while the work is folded.
    ///
    /// A running turn names its phase — thinking, calling a tool, writing — so
    /// the folded row says what is happening, not merely that something is. The
    /// seconds beside it answer the question a still page raises.
    private var header: some View {
        Button {
            toggle()
        } label: {
            HStack(spacing: 6) {
                FoldStatusDot(running: running)
                Image(systemName: titleSymbol)
                    .font(.caption2)
                Text(titleText)
                    .font(.caption.weight(.semibold))
                    .lineLimit(1)
                    .layoutPriority(1)
                Spacer(minLength: 4)
                trailingText
                Image(systemName: open ? "xmark" : "chevron.right")
                    .font(.caption2.weight(.semibold))
            }
            .foregroundStyle(AgentTheme.inkSecondary)
            .padding(.horizontal, 12)
            .frame(minHeight: 36)
            .background(AgentTheme.surface, in: Capsule())
            .overlay(Capsule().strokeBorder(AgentTheme.border, lineWidth: 1))
            // Keep the 36 pt capsule; make its touch target at least 44 pt.
            .contentShape(Capsule().inset(by: -4))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("phone.process")
        .accessibilityLabel("\(titleText)，\(accessibilitySummary)，\(open ? "已展开" : "已收起")")
        .accessibilityHint(open ? "收起过程" : "查看过程")
    }

    /// The phase's short title while the turn runs, the fold's name after it.
    private var titleText: String {
        running && phase.isBusy ? phase.shortTitle : "处理过程"
    }

    /// Glyph for the phase, so the capsule is not read by colour alone.
    private var titleSymbol: String {
        running && phase.isBusy ? phase.symbol : "brain"
    }

    /// Live seconds while the turn runs; the contents' count once it settles.
    @ViewBuilder
    private var trailingText: some View {
        if running, let startedAt {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                Text(PhoneTurnStatus.elapsedText(
                    max(0, context.date.timeIntervalSince(startedAt))
                ))
                .font(.caption2.monospacedDigit())
                .foregroundStyle(AgentTheme.inkSecondary)
                .contentTransition(.numericText())
            }
        } else {
            Text(summary)
                .font(.caption2.monospacedDigit())
                .lineLimit(1)
                .truncationMode(.tail)
        }
    }

    /// The folded work, said for a screen reader.
    private var accessibilitySummary: String {
        guard running, let startedAt else { return summary }
        let seconds = max(0, Date.now.timeIntervalSince(startedAt))
        return "\(summary)，已用 \(Int(seconds)) 秒"
    }

    /// What the folded work contains, in a line that fits beside the title.
    private var summary: String {
        let thoughts = items.reduce(0) { count, item in
            if case .thinking = item {
                return count + 1
            }
            return count
        }
        let tools = items.reduce(0) { count, item in
            if case .tool = item {
                return count + 1
            }
            return count
        }
        var parts: [String] = []
        if thoughts > 0 {
            parts.append("思考 \(thoughts)")
        }
        if tools > 0 {
            parts.append("工具 \(tools)")
        }
        return parts.isEmpty ? "\(items.count) 项" : parts.joined(separator: " · ")
    }

    /// One item of the work: thinking, a note, or a tool result.
    /// - Parameter item: item to draw.
    /// - Returns: the row or card that item uses.
    @ViewBuilder
    private func detailRow(_ item: PhoneProcessItem) -> some View {
        switch item {
        case let .thinking(_, text):
            ReasoningBlock(text: text, live: running && item.id == "live-thinking")
        case let .note(_, text):
            PhoneProcessNote(text: text, running: running)
        case .tool:
            PhoneToolRow(item: item) { detail = item }
        }
    }
}

/// One tool result, one line, with its full output behind a tap.
private struct PhoneToolRow: View {
    let item: PhoneProcessItem
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Image(systemName: "wrench.and.screwdriver.fill")
                    .font(.caption2)
                    .foregroundStyle(AgentTheme.accent)
                    .frame(width: 18)
                VStack(alignment: .leading, spacing: 1) {
                    Text(name)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(AgentTheme.ink)
                        .lineLimit(1)
                    Text(preview)
                        .font(.caption2)
                        .foregroundStyle(AgentTheme.inkSecondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.right")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(AgentTheme.inkSecondary)
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(AgentTheme.border, lineWidth: 1)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("phone.process.tool")
        .accessibilityLabel("\(name)，\(preview)")
        .accessibilityHint("查看工具结果")
    }

    private var name: String {
        if case let .tool(_, name, _) = item {
            return name
        }
        return "工具"
    }

    private var preview: String {
        guard case let .tool(_, _, result) = item else { return "无输出" }
        let text = result.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return text.isEmpty ? "无输出" : String(text.prefix(48))
    }
}

/// The full result of one tool call.
private struct PhoneToolDetailSheet: View {
    let item: PhoneProcessItem
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(spacing: 0) {
            SheetHeader(title: name, caption: "工具的执行结果", onClose: { dismiss() })
            ScrollView {
                Text(result.isEmpty ? "没有输出。" : result)
                    .font(.footnote.monospaced())
                    .foregroundStyle(AgentTheme.ink)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 24)
            }
        }
        .background(AgentTheme.canvas)
        .accessibilityIdentifier("phone.process.toolDetail")
    }

    private var name: String {
        if case let .tool(_, name, _) = item {
            return name
        }
        return "工具"
    }

    private var result: String {
        if case let .tool(_, _, result) = item {
            return result
        }
        return ""
    }
}

/// Fold capsule state dot: running = tomato red, 1.2s blink to 30% opacity;
/// done = static leaf green. Reduced motion keeps the dot solid.
private struct FoldStatusDot: View {
    let running: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var blink = false

    var body: some View {
        Circle()
            .fill(running ? AgentTheme.accent : AgentTheme.success)
            .frame(width: 7, height: 7)
            .opacity(running && !reduceMotion ? (blink ? 1 : 0.3) : 1)
            .onAppear {
                guard running, !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 1.2).repeatForever()) { blink = true }
            }
    }
}

/// One narration the agent wrote between tool calls, one line until tapped.
///
/// Live text stays one folded line: a note grows while the endpoint writes it,
/// and letting the streaming line wrap would move the transcript on every burst.
private struct PhoneProcessNote: View {
    let text: String
    /// Whether the turn behind this note is still working.
    let running: Bool
    @State private var expanded = false

    /// The note in full only once its turn has settled, or the reader asked.
    private var shown: Bool {
        expanded && !running
    }

    var body: some View {
        Text(text)
            .font(.caption)
            .foregroundStyle(AgentTheme.inkSecondary)
            .lineSpacing(2)
            .lineLimit(shown ? nil : 1)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 10)
            .padding(.vertical, 8)
            .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(AgentTheme.border, lineWidth: 1)
            )
            .contentShape(Rectangle())
            .onTapGesture {
                guard !running else { return }
                expanded.toggle()
            }
            .accessibilityIdentifier("phone.process.note")
            .accessibilityHint(shown ? "收起说明" : "查看完整说明")
    }
}
