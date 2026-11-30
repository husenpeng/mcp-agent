//
//  SessionReadLimit.swift
//  Tomato Remote
//
//  A bound on one list read: the pull-to-refresh control and the repair reads
//  wait on the same call, so a Host that stops answering must surface a timeout
//  instead of leaving the list loading forever.
//

import Foundation

/// One bounded read.
enum SessionReadLimit {
    /// Await one operation no longer than `seconds`.
    ///
    /// The operation keeps its own failure: it returns an outcome the caller
    /// reads, so a timeout is never confused with the read's own error.
    /// - Parameters:
    ///   - seconds: how long the work may run.
    ///   - work: the read, returning whatever the caller needs to inspect.
    /// - Returns: the work's value, or nil when the deadline passed first.
    static func withinDeadline<Value: Sendable>(
        _ seconds: Double,
        _ work: @escaping @Sendable () async -> Value
    ) async -> Value? {
        await withTaskGroup(of: Value?.self) { group in
            group.addTask { await work() }
            group.addTask {
                try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
    }
}
