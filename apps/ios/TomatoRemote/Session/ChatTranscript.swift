//
//  ChatTranscript.swift
//  Tomato Remote
//
//  The rows one conversation renders and the values a tool card needs. The
//  reader that produces them lives in `ChatModel`.
//

import Foundation
import SwiftUI

// MARK: - Rendered model

/// One assistant or user message, one tool call, or one quiet notice.
struct ChatItem: Identifiable, Equatable {
    enum Kind: Equatable {
        case user
        case assistant
        case tool
        /// Model context the harness injected: a turn notice, an action-card
        /// status, a compaction checkpoint. Desktop shows these as a disclosure,
        /// never as the person's own message.
        case context
        case notice
    }

    let id: String
    let kind: Kind
    var text: String
    /// Photos the message carries, in the order they were sent. An image-only
    /// prompt has no text at all; the transcript draws the photos themselves.
    var images: [ChatImageRef] = []
    var pending: Bool = false
    var time: Double?
    /// Turn the row was recorded in, so one turn's work folds as a unit even
    /// when the Agent writes text between its tool calls.
    var turn: Int?
    /// Short label for a context row, taken from the producer that injected it.
    var label: String?
    var tool: ToolDetail?
    /// The stored text was bounded because the wire answer was a multi-megabyte
    /// dump; the head is kept and the rest is not resident in memory.
    var storedTruncated = false
    /// Prompt identity this phone chose; set only on a local echo, so the row
    /// steps aside once the durable message carrying the same `rpcId` arrives.
    var requestId: String?
}

/// The transcript as records grouped once.
///
/// Each record is one drawn position, and its identity is the position's. A
/// publish carries over every record whose entry is unchanged — the same value,
/// not an equal copy — so the transcript hands those positions back to SwiftUI
/// as unchanged and only the record a new event rewrote is evaluated again.
struct TranscriptRecords: Equatable {
    /// The records, in display order.
    var entries: [TranscriptRecord] = []

    /// Every record of a publish that starts over.
    static let empty = TranscriptRecords()

    /// Records built from a freshly grouped window.
    /// - Parameter entries: the entries the grouping produced.
    /// - Returns: one record per entry.
    static func grouped(_ entries: [TranscriptEntry]) -> TranscriptRecords {
        TranscriptRecords(entries: entries.map { TranscriptRecord(entry: $0) })
    }

    /// The records with duplicate identities collapsed, keeping the newest.
    ///
    /// A prefix carried from the previous grouping and a freshly grouped tail
    /// can name the same position twice when the window's row composition
    /// shifts; two children sharing one `LazyVStack` identity is undefined
    /// behaviour and forces SwiftUI to re-lay the stack, so the publish path
    /// guarantees unique identities.
    /// - Returns: records with one entry per identity, newest wins.
    func deduped() -> TranscriptRecords {
        var seen = Set<String>()
        var keep = [TranscriptRecord]()
        keep.reserveCapacity(entries.count)
        for record in entries.reversed() {
            if seen.insert(record.id).inserted {
                keep.append(record)
            }
        }
        return TranscriptRecords(entries: keep.reversed())
    }

    /// Records after a change, keeping the record every unchanged position drew.
    /// - Parameter next: the entries after the change.
    /// - Returns: the records to draw.
    func carried(over next: [TranscriptEntry]) -> TranscriptRecords {
        guard !entries.isEmpty else { return .grouped(next) }
        var before: [String: TranscriptRecord] = [:]
        before.reserveCapacity(entries.count)
        for record in entries {
            before[record.id] = record
        }
        return TranscriptRecords(entries: next.map { entry in
            if let kept = before[entry.id], kept.entry.sameContent(as: entry) {
                return kept
            }
            return TranscriptRecord(entry: entry)
        })
    }
}

/// One identity a drawn transcript position keeps across publishes.
struct TranscriptRecord: Identifiable, Equatable {
    let entry: TranscriptEntry

    var id: String {
        entry.id
    }

    static func == (lhs: TranscriptRecord, rhs: TranscriptRecord) -> Bool {
        lhs.entry.sameContent(as: rhs.entry)
    }
}

extension ChatItem {
    /// Cheap content identity for the publish hot path.
    ///
    /// A row's text and images are fixed when it is created; only its tool
    /// detail settles afterwards, and settlement always moves `status` and
    /// `finishedAt`. Comparing identity plus those two fields therefore decides
    /// "unchanged" in O(1). Any touch of the text/result strings — even
    /// `String.count` or `==` on a foreign (JSON-decoded) string — walks
    /// megabytes and blocked the main thread for seconds on large dumps.
    /// - Parameter other: the row to compare against.
    /// - Returns: true when the row would draw unchanged.
    func sameContent(as other: ChatItem) -> Bool {
        id == other.id
            && pending == other.pending
            && tool?.status == other.tool?.status
            && tool?.finishedAt == other.tool?.finishedAt
    }
}

extension ProcessHole {
    /// Cheap content identity: the fold state plus each owned row's identity.
    /// - Parameter other: the hole to compare against.
    /// - Returns: true when the group would draw unchanged.
    func sameContent(as other: ProcessHole) -> Bool {
        guard running == other.running, open == other.open,
              notes.count == other.notes.count, steps.count == other.steps.count
        else { return false }
        for (a, b) in zip(notes, other.notes) where !a.sameContent(as: b) {
            return false
        }
        for (a, b) in zip(steps, other.steps) where !a.sameContent(as: b) {
            return false
        }
        return true
    }
}

extension TranscriptEntry {
    /// Cheap content identity used to carry unchanged positions across publishes.
    /// - Parameter other: the entry to compare against.
    /// - Returns: true when the position would draw unchanged.
    func sameContent(as other: TranscriptEntry) -> Bool {
        switch (self, other) {
        case let (.single(a), .single(b)): a.sameContent(as: b)
        case let (.process(a), .process(b)): a.sameContent(as: b)
        case let (.turn(a), .turn(b)): a == b
        default: false
        }
    }
}

/// One transcript row behind a cheap content identity.
///
/// Wrapping the row build lets SwiftUI skip an unchanged row entirely — its
/// body, and the deep text equality of the inner markdown/tool views, never run
/// on a publish that did not touch it.
struct TranscriptItemRow: View, Equatable {
    let item: ChatItem
    let build: (ChatItem) -> AnyView

    static func == (lhs: TranscriptItemRow, rhs: TranscriptItemRow) -> Bool {
        lhs.item.sameContent(as: rhs.item)
    }

    var body: some View {
        let _ = RenderProbe.count("TranscriptItemRow.body")
        build(item)
    }
}

/// One photo inside one of the person's messages.
///
/// The key is what the transcript looks the picture up by: the Host's durable
/// attachment identity once the message is recorded, or a prompt's temporary key
/// while it is still on its way. The recorded reference travels with the row
/// because the Host verifies a read against the whole reference.
struct ChatImageRef: Identifiable, Equatable {
    let id: String
    /// The Host's complete reference; nil while the prompt is still on its way.
    var attachment: ChatImageAttachment?

    /// A prompt's photo, which this phone already holds.
    /// - Parameter id: the prompt's temporary store key.
    init(id: String) {
        self.id = id
        attachment = nil
    }

    /// A photo the Host recorded on a settled message.
    /// - Parameter attachment: the complete reference from the log.
    init(_ attachment: ChatImageAttachment) {
        id = attachment.attachmentId
        self.attachment = attachment
    }

    /// Whether the message carrying this photo is still being sent.
    var isPending: Bool {
        id.hasPrefix("pending:")
    }
}

/// What one of the person's messages carries, before it becomes a row.
struct ChatMessageContent: Equatable {
    /// The words the person typed.
    var text = ""
    /// Photos, in sent order.
    var images: [ChatImageRef] = []
    /// Staged documents, still shown as one line inside the bubble.
    var files = 0

    /// Whether the message would draw anything at all.
    var isEmpty: Bool {
        text.isEmpty && images.isEmpty && files == 0
    }
}

/// Everything a tool card needs, including the payload behind its detail sheet.
struct ToolDetail: Equatable {
    enum Status: Equatable {
        case running
        case done
        case failed
    }

    let callId: String
    var name: String
    var arguments: String
    var result: String?
    var status: Status
    var startedAt: Double?
    var finishedAt: Double?
    /// One line that tells apart two calls of the same tool. Arguments are
    /// immutable after the call event, so this is derived once at construction
    /// instead of re-parsing the payload on every card body evaluation.
    let summary: String

    /// Defaults keep the two construction sites (call, then result) short.
    init(
        callId: String,
        name: String,
        arguments: String,
        result: String? = nil,
        status: Status,
        startedAt: Double? = nil,
        finishedAt: Double? = nil
    ) {
        self.callId = callId
        self.name = name
        self.arguments = arguments
        self.result = result
        self.status = status
        self.startedAt = startedAt
        self.finishedAt = finishedAt
        summary = Self.summarize(name: name, arguments: arguments)
    }

    /// One line that tells apart two calls of the same tool.
    /// - Parameters:
    ///   - name: tool name, the fallback when the payload names nothing.
    ///   - arguments: raw JSON payload the call carried.
    /// - Returns: the first identifying string the payload holds.
    static func summarize(name: String, arguments: String) -> String {
        if let parsed = json(arguments) as? [String: Any] {
            for key in ["command", "path", "pattern", "url", "query", "prompt", "description"] {
                if let value = parsed[key] as? String, !value.isEmpty {
                    return value.replacingOccurrences(of: "\n", with: " ")
                }
            }
        }
        return name
    }

    var durationText: String? {
        guard let startedAt, let finishedAt, finishedAt >= startedAt else { return nil }
        let seconds = (finishedAt - startedAt) / 1000
        return seconds < 1 ? String(format: "%.0f ms", seconds * 1000) : String(format: "%.1f s", seconds)
    }

    /// Pretty-printed JSON when the payload is JSON, otherwise the raw text.
    static func pretty(_ raw: String) -> String {
        guard let value = json(raw),
              let data = try? JSONSerialization.data(withJSONObject: value, options: [.prettyPrinted, .sortedKeys]),
              let text = String(data: data, encoding: .utf8)
        else { return raw }
        return text
    }

    private static func json(_ raw: String) -> Any? {
        guard let data = raw.data(using: .utf8) else { return nil }
        return try? JSONSerialization.jsonObject(with: data)
    }
}

/// Token totals the Host reported for this Session's assistant messages.
struct TokenTotals: Equatable {
    var input = 0
    var output = 0
    var cacheRead = 0
    var cacheWrite = 0
    var toolCalls = 0

    var isEmpty: Bool {
        input == 0 && output == 0 && cacheRead == 0 && cacheWrite == 0
    }

    /// This total plus another, field by field. Paging folds one older page on
    /// its own and adds the result to what the screen already showed.
    /// - Parameter other: the totals to add.
    /// - Returns: the combined totals.
    func adding(_ other: TokenTotals) -> TokenTotals {
        var sum = self
        sum.input += other.input
        sum.output += other.output
        sum.cacheRead += other.cacheRead
        sum.cacheWrite += other.cacheWrite
        sum.toolCalls += other.toolCalls
        return sum
    }

    mutating func add(usage: JSONValue?) {
        guard let usage else { return }
        input += finiteInt(usage["inputTokens"]?.doubleValue)
        output += finiteInt(usage["outputTokens"]?.doubleValue)
        cacheRead += finiteInt(usage["cacheReadTokens"]?.doubleValue)
        cacheWrite += finiteInt(usage["cacheWriteTokens"]?.doubleValue)
    }
}
