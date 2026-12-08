//
//  TurnCard.swift
//  Tomato Remote
//
//  One Turn on the transcript: what the person asked, one status line about
//  the Turn's work, and the Agent's words under it.
//

import SwiftUI

/// A Turn's prompt, a status line directly under it, and the Agent's words
/// under that. While the Turn runs the line names the step it is on and the
/// words are the ones being written; once it ended the line says how it went
/// and the words are its conclusion. The line opens the Turn's process below
/// it, where the work happened.
struct TurnCard: View, Equatable {
    let entry: TurnEntry
    /// The answer being written right now; empty once its message is durable.
    let streaming: String
    /// Builds the transcript's row for one message.
    let build: (ChatItem) -> AnyView
    /// Opens or closes what the Agent said on the way to its conclusion.
    let toggle: () -> Void

    static func == (lhs: TurnCard, rhs: TurnCard) -> Bool {
        lhs.entry == rhs.entry && lhs.streaming == rhs.streaming
    }

    private var isRunning: Bool {
        entry.isRunning
    }

    var body: some View {
        let _ = RenderProbe.count("TurnCard.body")
        VStack(alignment: .leading, spacing: 16) {
            if let prompt = entry.prompt {
                TranscriptItemRow(item: prompt, build: build)
            }
            line
            if entry.open, entry.hasProcess {
                process
            }
            conclusion
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// The Turn's last words, or the ones arriving now.
    @ViewBuilder
    private var conclusion: some View {
        if isRunning, !streaming.isEmpty {
            AssistantRow(text: streaming, pending: true)
        } else if let conclusion = entry.conclusion {
            TranscriptItemRow(item: conclusion, build: build)
        }
    }

    /// What the Agent said before its conclusion, each as the row it always
    /// was, with the tools it used named once under them. It opens under the
    /// line, where the work happened: between the prompt and the answer.
    private var process: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(entry.process) { item in
                TranscriptItemRow(item: item, build: build)
            }
            if !entry.facts.tools.isEmpty {
                Text(TurnCard.toolLine(entry.facts.tools))
                    .font(.caption2)
                    .foregroundStyle(TomatoToken.labelCaption)
            }
        }
        .padding(.leading, 12)
    }

    /// The Turn's one status line, under its prompt and over everything the
    /// Agent did: the step it is on while it runs, how the Turn went once it
    /// ended. It opens the Turn's process, below it, when there is one to open.
    @ViewBuilder
    private var line: some View {
        if isRunning {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                lineBody(now: context.date.timeIntervalSince1970 * 1000)
            }
        } else {
            lineBody(now: nil)
        }
    }

    private func lineBody(now: Double?) -> some View {
        Button(action: toggle) {
            HStack(spacing: 6) {
                Circle()
                    .fill(dot)
                    .frame(width: 6, height: 6)
                Text(isRunning ? "第 \(max(entry.facts.steps.count, 1)) 步" : entry.facts.summary)
                    .font(.footnote)
                    .lineLimit(isRunning ? 1 : 2)
                    .layoutPriority(1)
                Spacer(minLength: 0)
                if let trailing = trailing(now) {
                    Text(trailing)
                        .font(.caption2.monospacedDigit())
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
                if entry.hasProcess {
                    Image(systemName: entry.open ? "chevron.down" : "chevron.right")
                        .font(.caption2.weight(.semibold))
                }
            }
            .foregroundStyle(TomatoInk.secondary)
            .frame(minHeight: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(!entry.hasProcess)
        .accessibilityIdentifier("chat.turn.line")
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibilityLabel)
        .accessibilityValue(entry.hasProcess ? (entry.open ? "过程·已展开" : "过程·已收起") : "")
        .accessibilityHint(entry.hasProcess ? (entry.open ? "收起过程" : "查看过程") : "")
    }

    /// What sits at the trailing edge while the Turn runs: the tool it is
    /// calling and the time so far. A settled Turn keeps the edge free for its
    /// summary; the tools it used are listed inside its process.
    private func trailing(_ now: Double?) -> String? {
        guard isRunning else { return nil }
        return [entry.facts.tools.last, entry.facts.elapsed(now)].compactMap { $0 }.joined(separator: " · ")
    }

    private var dot: Color {
        switch entry.facts.outcome {
        case .running: TomatoBrand.solid
        case .completed: TomatoContainer.success.label
        case .failed: TomatoToken.stateErrorPrimary
        case .stopped: TomatoToken.stateIdlePrimary
        }
    }

    private var accessibilityLabel: String {
        let head = isRunning ? "进行中，第 \(max(entry.facts.steps.count, 1)) 步" : entry.facts.summary
        return entry.open ? "\(head)，已展开" : head
    }

    /// The tools a Turn called, each named once, in call order.
    /// - Parameter tools: every call's tool name.
    /// - Returns: the names without repeats.
    static func distinct(_ tools: [String]) -> [String] {
        var seen: Set<String> = []
        return tools.filter { seen.insert($0).inserted }
    }

    /// "bash ×80 · read ×12": how often each tool was called.
    /// - Parameter tools: every call's tool name.
    /// - Returns: one line naming the tools in call order.
    static func toolLine(_ tools: [String]) -> String {
        var counts: [(String, Int)] = []
        for tool in tools {
            if let index = counts.firstIndex(where: { $0.0 == tool }) {
                counts[index].1 += 1
            } else {
                counts.append((tool, 1))
            }
        }
        return "工具：" + counts.map { "\($0.0) ×\($0.1)" }.joined(separator: " · ")
    }
}
