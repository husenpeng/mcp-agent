//
//  SessionRowUsage.swift
//  Tomato Remote
//
//  Token usage of one Session list row, read without touching the main actor.
//

import Foundation

/// Token usage one row reports.
///
/// Cost is not carried by the iOS data layer, so a row shows tokens only: the
/// usage its warm page carries, or the list projection when that page is not in
/// memory. The page-head total sums the projections on a background thread, so
/// the reading stays nonisolated.
enum SessionRowUsage {
    /// Token usage of one Session from its newest page, or its projection.
    /// - Parameters:
    ///   - summary: the row.
    ///   - page: the Session's newest page, when it is in memory.
    /// - Returns: input plus output tokens.
    nonisolated static func tokens(of summary: SessionSummary, page: [JSONValue]? = nil) -> Int {
        var tok = 0
        if let page {
            for event in page {
                guard let usage = event["data"]?["usage"] else { continue }
                tok += Int(usage["inputTokens"]?.doubleValue ?? usage["input"]?.doubleValue ?? 0)
                tok += Int(usage["outputTokens"]?.doubleValue ?? usage["output"]?.doubleValue ?? 0)
            }
        }
        if tok == 0, let values = summary.projections?.values {
            let usage = values["usage"] ?? values["totals"] ?? values["tokenTotals"]
            tok += Int(usage?["inputTokens"]?.doubleValue ?? 0)
            tok += Int(usage?["outputTokens"]?.doubleValue ?? 0)
        }
        return tok
    }

    /// demo `fmtTok`: thousands render as `18.4k`, smaller counts as-is.
    /// - Parameter n: token count.
    /// - Returns: the compact label.
    static func format(_ n: Int) -> String {
        if n >= 1000 {
            return String(format: "%.1fk", Double(n) / 1000)
        }
        return "\(n)"
    }
}
