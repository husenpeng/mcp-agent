//
//  PhoneReasoningBlock.swift
//  Tomato Remote
//
//  The thinking Tomato Phone's endpoint streamed for one turn. Rendered under the
//  process group's left rail; the block itself opens on a tap and keeps only its
//  newest line while the turn is still reasoning.
//

import SwiftUI

/// One turn's thinking, shown inline in the expanded process steps.
///
/// A settled block stays folded to its first two lines, so a long reasoning
/// transcript never pushes the answer off the page; the reader's tap opens it.
/// While the turn is still reasoning the row keeps a single, growing line —
/// the newest one — so the block's height does not change on every burst.
struct ReasoningBlock: View {
    let text: String
    let live: Bool
    /// The reader's own fold, once they tap; nil keeps the preview folded.
    @State private var chosen: Bool?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var isOpen: Bool {
        chosen ?? false
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            header
            if isOpen {
                openText
            } else if let preview {
                Text(preview)
                    .font(.caption)
                    .foregroundStyle(AgentTheme.inkSecondary)
                    .lineSpacing(2)
                    .lineLimit(live ? 1 : 2)
                    .truncationMode(.tail)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.leading, 26)
                    .accessibilityIdentifier("phone.reasoning.preview")
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(AgentTheme.surface, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .strokeBorder(AgentTheme.border, lineWidth: 1)
        )
    }

    /// The fold control: what the block is, what it holds, and the chevron.
    private var header: some View {
        Button {
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.18)) {
                chosen = !isOpen
            }
        } label: {
            HStack(spacing: 8) {
                Image(systemName: "brain")
                    .font(.caption2)
                    .foregroundStyle(AgentTheme.accent)
                    .frame(width: 18)
                Text(live ? "正在思考…" : "思考过程")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(AgentTheme.ink)
                if live {
                    ThinkingPulse()
                }
                Spacer(minLength: 4)
                Text(meta)
                    .font(.caption2.monospacedDigit())
                    .foregroundStyle(AgentTheme.inkSecondary)
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(AgentTheme.inkSecondary)
                    .rotationEffect(.degrees(isOpen ? 0 : -90))
            }
            // The row stays compact visually; its hit area reaches 44 pt.
            .frame(minHeight: 28)
            .contentShape(Rectangle().inset(by: -8))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("phone.reasoning.toggle")
        .accessibilityLabel(live ? "正在思考" : "思考过程")
        .accessibilityValue("\(meta)，\(isOpen ? "已展开" : "已收起")")
        .accessibilityHint(isOpen ? "收起思考内容" : "展开思考内容")
    }

    /// The reasoning in full, capped so one long block cannot own the page.
    private var openText: some View {
        ScrollView(.vertical) {
            Text(text)
                .font(.caption)
                .foregroundStyle(AgentTheme.inkSecondary)
                .lineSpacing(2)
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
        }
        .frame(maxHeight: 260)
        .scrollBounceBehavior(.basedOnSize)
        .padding(.leading, 26)
        .accessibilityIdentifier("phone.reasoning.text")
    }

    /// What the folded line shows: the newest line while live, else the start.
    private var preview: String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        guard live else { return trimmed }
        let newest = trimmed
            .split(whereSeparator: \.isNewline)
            .last { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
        return newest.map(String.init) ?? trimmed
    }

    /// Character count, or an ellipsis before any text has arrived.
    private var meta: String {
        text.isEmpty ? "…" : "\(text.count) 字"
    }
}

/// The 1.2 s pulse beside a live reasoning title; solid when motion is reduced.
private struct ThinkingPulse: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var on = false

    var body: some View {
        Circle()
            .fill(AgentTheme.accent)
            .frame(width: 6, height: 6)
            .opacity(reduceMotion ? 1 : (on ? 1 : 0.25))
            .onAppear {
                guard !reduceMotion else { return }
                withAnimation(.easeInOut(duration: 1.2).repeatForever(autoreverses: true)) { on = true }
            }
            .accessibilityHidden(true)
    }
}
