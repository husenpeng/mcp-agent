//
//  ProcessGroup.swift
//  Tomato Remote
//
//  One turn's callable work: the tools the Agent asked for, folded under one
//  line so the transcript reads as a conversation — the person's message, the
//  Agent's narration and answer as text, one line naming the calls.
//

import SwiftUI

/// The callable work of one turn: its narration, and the tools it asked for.
///
/// The narration is drawn in the transcript the moment it arrives; the calls
/// fold under one line, which opens to the calls at the reader's tap.
struct ProcessHole: Equatable {
    /// Narration rows, shown in the transcript.
    let notes: [ChatItem]
    /// Tool calls and injected context, shown when the fold is open.
    let steps: [ChatItem]
    /// Whether the turn behind them is still working.
    let running: Bool
    /// Whether the calls are drawn open: live while the turn calls, then the
    /// reader's own choice.
    let open: Bool

    var isExpanded: Bool {
        open && !steps.isEmpty
    }
}

/// How a turn's callable work is drawn, decided once per grouping.
enum ProcessFolding {
    /// Whether one hole's calls are open when the screen has not been told
    /// otherwise.
    ///
    /// A turn that is still working shows what it is calling as it calls it;
    /// the calls fold the moment the turn narrates, answers, or settles. The
    /// reader's own tap comes last, so a tap during the turn is honoured and a
    /// tap on a settled turn reopens or closes it.
    /// - Parameters:
    ///   - steps: the calls the turn asked for.
    ///   - live: whether the turn is still working.
    ///   - running: whether every row of the group is behind the running turn.
    ///   - remembered: the reader's earlier tap on this group, if any.
    ///   - tapped: whether this build follows a tap right now.
    /// - Returns: whether the calls are drawn open.
    static func callsOpen(
        steps: [ChatItem],
        live: Bool,
        running: Bool,
        remembered: Bool?,
        tapped: Bool = false
    ) -> Bool {
        let hasCalls = steps.contains { $0.kind == .tool }
        // Only the group the turn is actively calling into stays open. A group
        // that merely belongs to the running turn (its work settled while the
        // turn moved on to narrate or answer) folds: keeping it open pushed
        // the reply down the page and re-opened height on every regroup.
        let drawn = hasCalls && live
        guard tapped else { return remembered ?? drawn }
        return !(remembered ?? drawn)
    }

    /// Build the hole one turn's work is drawn from.
    /// - Parameters:
    ///   - notes: narration rows, drawn in the transcript.
    ///   - steps: calls and injected context, drawn under the fold.
    ///   - live: whether the turn is still working.
    ///   - running: whether every row of the group is behind the running turn.
    ///   - remembered: the reader's earlier tap on this group, if any.
    ///   - tapped: whether this build follows a tap right now.
    /// - Returns: the hole with its fold resolved.
    static func hole(
        notes: [ChatItem],
        steps: [ChatItem],
        live: Bool,
        running: Bool,
        remembered: Bool?,
        tapped: Bool = false
    ) -> ProcessHole {
        let open = callsOpen(steps: steps, live: live, running: running, remembered: remembered, tapped: tapped)
        return ProcessHole(notes: notes, steps: steps, running: running, open: open)
    }
}

/// What the transcript draws at one position: a row outside any Turn, one
/// Turn's callable work, or a whole Turn.
///
/// Equatable by what each case holds, so a publish that carries an unchanged
/// turn hands the transcript the same value it drew before and that row is not
/// evaluated again.
enum TranscriptEntry: Identifiable, Equatable {
    case single(ChatItem)
    case process(ProcessHole)
    /// One Turn: its prompt, its status line, and the Agent's words under it.
    case turn(TurnEntry)

    var id: String {
        switch self {
        case let .single(item): "row-\(item.id)"
        // The group is keyed by the FIRST row it owns: a live turn appends
        // calls and notes at the tail, and an identity that followed the last
        // row changed on every arrival — the lazy stack then removed and
        // re-inserted the whole group each time, which read as a shake while
        // the turn wrote. The first row never changes once the group exists.
        case let .process(hole): "process-\(hole.notes.first?.id ?? hole.steps.first?.id ?? "none")"
        // A Turn is keyed by its number: rows arrive and change while it runs,
        // but its place in the log does not.
        case let .turn(entry): "turn-\(entry.number)"
        }
    }

    /// Whether the folded work is drawn.
    var isExpanded: Bool {
        switch self {
        case .single: false
        case let .process(hole): hole.isExpanded
        case let .turn(entry): entry.open && entry.hasProcess
        }
    }

    /// Whether the entry is a Turn that has closed and can no longer grow.
    var isSettledTurn: Bool {
        guard case let .turn(entry) = self else { return false }
        return !entry.isRunning
    }
}

extension ProcessGroup: Equatable {
    static func == (lhs: ProcessGroup, rhs: ProcessGroup) -> Bool {
        lhs.hole.sameContent(as: rhs.hole)
    }
}

/// One turn's tool calls under a plain line: the line names them and opens the
/// list; the list is a flat column of calls, with no second rail.
struct ProcessGroup: View {
    let hole: ProcessHole
    let reveal: (ChatItem) -> Void

    private var steps: [ChatItem] {
        hole.steps
    }

    private var running: Bool {
        hole.running
    }

    var body: some View {
        let _ = RenderProbe.count("ProcessGroup.body")
        VStack(alignment: .leading, spacing: 6) {
            header
            if hole.open {
                stepsBody
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// A caption line with the status dot, the step count, and a chevron. The
    /// dot is brand red while the turn runs, leaf green once it has settled.
    ///
    /// The tap hands the line's step to the transcript, which owns the fold: the
    /// group never animates its own height, so the disclosure opens together
    /// with the scroll that keeps the newest text on screen.
    private var header: some View {
        Button {
            if let anchor = steps.first ?? steps.last {
                reveal(anchor)
            }
        } label: {
            HStack(spacing: 6) {
                Circle()
                    .fill(running ? TomatoBrand.solid : TomatoContainer.success.label)
                    .frame(width: 6, height: 6)
                Text(title)
                    .font(.footnote)
                    .lineLimit(1)
                    .layoutPriority(1)
                Spacer(minLength: 0)
                if let trailing {
                    Text(trailing)
                        .font(.caption2.monospacedDigit())
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
                Image(systemName: hole.open ? "chevron.down" : "chevron.right")
                    .font(.caption2.weight(.semibold))
            }
            .foregroundStyle(TomatoInk.secondary)
            .frame(minHeight: 32)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("chat.row.process")
        .accessibilityLabel("\(title)，\(hole.open ? "已展开" : "已收起")")
        .accessibilityHint(hole.open ? "收起工具调用" : "查看工具调用")
    }

    /// The calls, one under another: the tool rows carry their own card, so a
    /// rail beside them only crowded the column.
    private var stepsBody: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(steps) { step in
                detail(step)
            }
        }
        .padding(.leading, 12)
    }

    /// "4 个工具调用" — the count names only the calls; the narration is on the
    /// page, not folded.
    private var title: String {
        let tools = steps.filter { $0.tool != nil }.count
        return "\(max(tools, 1)) 个工具调用"
    }

    /// What sits at the trailing edge: the tools of a live turn, the settled
    /// turn's own duration, or the tool names when the log kept no timestamps.
    private var trailing: String? {
        if running {
            return toolNames
        }
        return span ?? toolNames
    }

    private var toolNames: String {
        let names = steps.compactMap { $0.tool?.name }
        return names.prefix(3).joined(separator: " · ")
    }

    /// How long the turn worked, from its first row to its last.
    private var span: String? {
        guard let first = steps.first?.time, let last = steps.last?.time, last >= first else { return nil }
        let seconds = (last - first) / 1000
        if seconds < 1 {
            return String(format: "%.0fms", seconds * 1000)
        }
        if seconds < 60 {
            return String(format: "%.1fs", seconds)
        }
        return "\(Int(seconds) / 60)m\(Int(seconds) % 60)s"
    }

    @ViewBuilder
    private func detail(_ step: ChatItem) -> some View {
        switch step.kind {
        case .tool:
            if let tool = step.tool {
                ToolCard(tool: tool) { reveal(step) }
            }
        case .context:
            // A group lists the calls a turn made; injected context is not a
            // call, and the transcript no longer holds such rows either.
            EmptyView()
        default:
            EmptyView()
        }
    }
}
