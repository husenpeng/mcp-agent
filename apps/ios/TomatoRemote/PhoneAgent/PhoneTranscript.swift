//
//  PhoneTranscript.swift
//  Tomato Remote
//
//  Folding Tomato Phone's thinking and tool calls into the turn's work.
//
//  The local agent writes its transcript as separate messages: its thinking and
//  the narration before a tool call ride on assistant messages, the result is a
//  tool message, and the answer is the last assistant message. The screen wants
//  one folded row for that work and the answer alone, so this splitter gives the
//  view those rows without changing what is stored or sent to the model.
//

import Foundation

/// One item of a turn's folded work.
enum PhoneProcessItem: Identifiable, Equatable {
    case thinking(id: String, text: String)
    case note(id: String, text: String)
    case tool(id: String, name: String, result: String)

    var id: String {
        switch self {
        case let .thinking(id, _): id
        case let .note(id, _): id
        case let .tool(id, _, _): id
        }
    }
}

/// One row the local transcript draws: a message, or a turn's folded work.
enum PhoneTranscriptEntry: Identifiable, Equatable {
    case message(AgentMessage)
    case process(id: String, items: [PhoneProcessItem], running: Bool, open: Bool)

    var id: String {
        switch self {
        case let .message(message): message.id
        case let .process(id, _, _, _): id
        }
    }

    /// The message a row shows, when it shows a message.
    var message: AgentMessage? {
        if case let .message(value) = self {
            return value
        }
        return nil
    }

    /// Whether the work is drawn open; a live group stays open and folds once
    /// its turn has settled.
    var isExpanded: Bool {
        switch self {
        case .message: false
        case let .process(_, items, _, open): open && !items.isEmpty
        }
    }
}

/// Split a stored transcript into the rows Tomato Phone shows.
enum PhoneTranscript {
    /// Build the display rows for one conversation.
    ///
    /// Thinking and tool calls are folded into the work of the turn they belong
    /// to; the answer is copied without its reasoning so it cannot be drawn
    /// twice. A live turn may append its streaming reasoning and mark the last
    /// group as still running.
    /// - Parameters:
    ///   - messages: persisted transcript entries in order.
    ///   - liveReasoning: reasoning the endpoint is streaming right now.
    ///   - isRunning: whether the local agent has an active turn.
    ///   - opened: ids of the groups the owner opened, which stay open after
    ///     their turn folds.
    /// - Returns: the rows to draw.
    static func entries(
        from messages: [AgentMessage],
        liveReasoning: String = "",
        isRunning: Bool = false,
        opened: Set<String> = []
    ) -> [PhoneTranscriptEntry] {
        var entries: [PhoneTranscriptEntry] = []
        var items: [PhoneProcessItem] = []
        var groupID = ""

        func add(_ item: PhoneProcessItem, from messageID: String) {
            if items.isEmpty {
                groupID = "process-\(messageID)"
            }
            items.append(item)
        }

        func flush() {
            guard !items.isEmpty else {
                groupID = ""
                return
            }
            entries.append(.process(id: groupID, items: items, running: false, open: opened.contains(groupID)))
            items = []
            groupID = ""
        }

        for message in messages {
            switch message.role {
            case .user:
                flush()
                entries.append(.message(message))
            case .assistant:
                if let reasoning = message.reasoning, !reasoning.isEmpty {
                    add(.thinking(id: "\(message.id)-thinking", text: reasoning), from: message.id)
                }
                if message.toolCalls != nil || message.text.isEmpty {
                    // A step that narrates before calling a tool is text on the
                    // page, not a detail behind the fold: it reads alone, the
                    // way the answer does, and leaves its reasoning behind.
                    if !message.text.isEmpty {
                        var note = message
                        note.reasoning = nil
                        entries.append(.message(note))
                    }
                } else {
                    flush()
                    var answer = message
                    answer.reasoning = nil
                    entries.append(.message(answer))
                }
            case .tool:
                add(.tool(
                    id: message.id,
                    name: message.toolName ?? "工具",
                    result: message.text
                ), from: message.id)
            case .proposal:
                flush()
                entries.append(.message(message))
            }
        }
        flush()
        return withLive(reasoning: liveReasoning, running: isRunning, entries: entries)
    }

    /// Add a live turn's streaming reasoning and running mark to its newest group.
    /// - Parameters:
    ///   - reasoning: reasoning streaming right now, or an empty string.
    ///   - running: whether the local agent has an active turn.
    ///   - entries: rows built from the persisted transcript.
    /// - Returns: the rows with the live tail applied.
    private static func withLive(
        reasoning: String,
        running: Bool,
        entries: [PhoneTranscriptEntry]
    ) -> [PhoneTranscriptEntry] {
        var result = entries
        // Only the turn still working draws open; a settled turn folds, with
        // one animation, the moment its group stops being the live one.
        result = result.map { entry in
            guard case let .process(id, items, _, open) = entry else { return entry }
            return .process(id: id, items: items, running: false, open: open)
        }
        if !reasoning.isEmpty {
            let live = PhoneProcessItem.thinking(id: "live-thinking", text: reasoning)
            if case let .process(id, existing, _, open) = result.last {
                result[result.count - 1] = .process(id: id, items: existing + [live], running: true, open: open)
            } else {
                result.append(.process(id: "live-process", items: [live], running: true, open: true))
            }
        } else if running, case let .process(id, existing, _, _) = result.last {
            result[result.count - 1] = .process(id: id, items: existing, running: true, open: true)
        }
        return result
    }
}

// MARK: - Turn phase

/// The phase of one cloud turn.
///
/// The screen only draws results, so what a turn is doing right now is derived
/// from the same transcript it draws: a step still calling a tool, reasoning it
/// has streamed, or an answer arriving.
enum PhoneTurnPhase: Equatable {
    /// No turn is running.
    case idle
    /// The endpoint is reasoning, or has not written anything yet.
    case thinking
    /// A tool call the step asked for is executing.
    case tool(name: String)
    /// Answer text is streaming in.
    case writing
    /// The service is waiting for the owner to approve a tool.
    case approval(name: String)

    /// Whether the turn is doing something the reader should see.
    var isBusy: Bool {
        self != .idle
    }

    /// What the page says the Agent is doing.
    var title: String {
        switch self {
        case .idle: ""
        case .thinking: "Claude 正在思考…"
        case let .tool(name): "正在调用 \(name)…"
        case .writing: "正在写回答…"
        case let .approval(name): "等待你确认 \(name)"
        }
    }

    /// The short form the folded work's capsule carries.
    var shortTitle: String {
        switch self {
        case .idle: "处理过程"
        case .thinking: "正在思考…"
        case .tool: "正在调用工具…"
        case .writing: "正在写回答…"
        case .approval: "等待确认…"
        }
    }

    /// Glyph paired with the title; colour alone never carries the phase.
    var symbol: String {
        switch self {
        case .idle: "cpu"
        case .thinking: "ellipsis.bubble"
        case .tool: "wrench.and.screwdriver"
        case .writing: "text.cursor"
        case .approval: "hand.raised.fill"
        }
    }

    /// VoiceOver wording for one phase, elapsed time included.
    /// - Parameter elapsed: seconds the phase has lasted, or nil.
    /// - Returns: one spoken sentence.
    func spoken(_ elapsed: TimeInterval?) -> String {
        guard isBusy else { return "" }
        guard let elapsed, elapsed >= 1 else { return title }
        return "\(title)，已用 \(Int(elapsed)) 秒"
    }
}

/// Decides a turn's phase from what the model has published so far.
enum PhoneTurnStatus {
    /// The tool call a running step is waiting on.
    ///
    /// The loop appends the assistant step that asked for the calls, then one
    /// tool message per result. A call with no result after it is the one
    /// executing right now. Result ids decide when the service supplies them,
    /// because parallel calls need not settle in request order; older local
    /// transcripts without ids retain their sequential result order.
    /// - Parameter messages: the persisted transcript, oldest first.
    /// - Returns: the name of the executing call, or nil when none is pending.
    static func pendingTool(in messages: [AgentMessage]) -> String? {
        var answeredIDs: Set<String> = []
        var resultCount = 0
        // Only the current turn's tail can have a call in flight. Walking back
        // from the end avoids rescanning an old conversation on every token.
        for message in messages.reversed() {
            switch message.role {
            case .tool:
                resultCount += 1
                if let id = message.toolCallId {
                    answeredIDs.insert(id)
                }
            case .assistant:
                guard let calls = message.toolCalls, !calls.isEmpty else { return nil }
                if !answeredIDs.isEmpty {
                    return calls.first { !answeredIDs.contains($0.id) }?.name
                }
                guard resultCount < calls.count else { return nil }
                return calls[resultCount].name
            case .user:
                return nil
            case .proposal:
                continue
            }
        }
        return nil
    }

    /// The phase of the turn on screen.
    /// - Parameters:
    ///   - messages: the persisted transcript, oldest first.
    ///   - streamingText: answer text streaming right now.
    ///   - isRunning: whether the local agent has an active turn.
    ///   - approvalTool: tool the service is blocked on, when it is blocked.
    /// - Returns: the phase the page reports.
    static func phase(
        messages: [AgentMessage],
        streamingText: String,
        isRunning: Bool,
        approvalTool: String? = nil
    ) -> PhoneTurnPhase {
        guard isRunning else { return .idle }
        if let approvalTool, !approvalTool.isEmpty {
            return .approval(name: approvalTool)
        }
        if !streamingText.isEmpty {
            return .writing
        }
        if let name = pendingTool(in: messages) {
            return .tool(name: name)
        }
        return .thinking
    }

    /// Whole seconds under a minute, then minutes and seconds.
    /// - Parameter seconds: elapsed seconds.
    /// - Returns: compact text like `12s` or `1m 05s`.
    static func elapsedText(_ seconds: TimeInterval) -> String {
        let whole = Int(seconds.rounded())
        if whole < 60 {
            return "\(whole)s"
        }
        return String(format: "%dm %02ds", whole / 60, whole % 60)
    }
}
