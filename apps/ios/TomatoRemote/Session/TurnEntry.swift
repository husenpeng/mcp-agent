//
//  TurnEntry.swift
//  Tomato Remote
//
//  One Turn as the transcript draws it: what the person asked, what the Agent
//  concluded, and what the Turn did that no row carries.
//
//  A phone reads conclusions. An agent Turn takes most of its steps through
//  tools and reasoning that draw nothing here, so the Turn's work is one line
//  under its prompt — how many steps, how long, how it ended — and what the
//  Agent said on the way is one tap away, under that line.
//

import Foundation

/// What one Turn did that no row carries.
struct TurnFacts: Equatable {
    enum Outcome: Equatable {
        /// The Turn is open and its steps are still arriving.
        case running
        case completed
        /// The Host ended the Turn with an error; the value is the line the
        /// status shows.
        case failed(String?)
        /// A person or the Host stopped it before it finished.
        case stopped
    }

    /// Step numbers the Turn took, as the events that name one reported them.
    var steps: Set<Int> = []
    /// Tools the Turn called, in call order.
    var tools: [String] = []
    /// Host milliseconds when the Turn opened and when it closed.
    var startedAt: Double?
    var endedAt: Double?
    var outcome: Outcome = .running

    /// Wall-clock span of the Turn in seconds, once both ends landed.
    var seconds: Double? {
        guard let startedAt, let endedAt, endedAt >= startedAt else { return nil }
        return (endedAt - startedAt) / 1000
    }

    /// One line for a settled Turn: how much it did, how long, how it ended.
    var summary: String {
        switch outcome {
        case .running:
            ""
        case let .failed(reason):
            ["\(count) 步", duration, reason ?? "运行失败"].compactMap { $0 }.joined(separator: " · ")
        case .stopped:
            ["\(count) 步", duration, "已停止"].compactMap { $0 }.joined(separator: " · ")
        case .completed:
            ["\(count) 步", duration].compactMap { $0 }.joined(separator: " · ")
        }
    }

    /// One line on a running Turn's card: the step it is on, the tool it is
    /// calling, and the time so far.
    /// - Parameter now: the current instant in Host milliseconds, or nil when
    ///   the clocks cannot be compared.
    /// - Returns: the progress line.
    func progress(now: Double?) -> String {
        let parts = ["第 \(max(steps.count, 1)) 步", tools.last, elapsed(now)].compactMap { $0 }
        return parts.joined(separator: " · ")
    }

    /// How long a running Turn has worked so far.
    /// - Parameter now: the current instant in Host milliseconds.
    /// - Returns: the elapsed time, or nil without a start or a clock.
    func elapsed(_ now: Double?) -> String? {
        guard let startedAt, let now, now >= startedAt else { return nil }
        return TurnFacts.durationText((now - startedAt) / 1000)
    }

    /// "9m12s" for a Turn that long.
    /// - Parameter seconds: a span in seconds.
    /// - Returns: the span as one short token.
    static func durationText(_ seconds: Double) -> String {
        if seconds < 60 {
            return String(format: "%.0fs", seconds)
        }
        return "\(Int(seconds) / 60)m\(Int(seconds) % 60)s"
    }

    private var count: Int {
        max(steps.count, 1)
    }

    private var duration: String? {
        seconds.map(TurnFacts.durationText)
    }
}

/// One Turn's rows, grouped the way the transcript draws them.
struct TurnEntry: Equatable {
    /// The Turn's number in the log.
    let number: Int
    /// The person's prompt, when the log holds it.
    let prompt: ChatItem?
    /// What the Agent said between the prompt and its conclusion.
    let process: [ChatItem]
    /// The Turn's last visible words; provisional while the Turn runs.
    let conclusion: ChatItem?
    let facts: TurnFacts
    /// Whether the reader opened the Turn's process.
    let open: Bool

    /// Every row the entry owns, in the order the log holds them.
    var rows: [ChatItem] {
        [prompt].compactMap { $0 } + process + [conclusion].compactMap { $0 }
    }

    /// Whether the Turn is still working.
    var isRunning: Bool {
        facts.outcome == .running
    }

    /// Whether there is anything to open: a Turn that only answered has no
    /// process to show.
    var hasProcess: Bool {
        !process.isEmpty || !facts.tools.isEmpty
    }
}
