//
//  RenderProbe.swift
//  Tomato Remote
//
//  Low-volume timing and invocation counters for main-thread render stalls.
//

import Foundation
import os

/// Signposted timings and aggregated view invocation counts.
///
/// Individual `body` evaluations are counted without writing individual log
/// lines. A background drain reports a short window every two seconds, including
/// while the main thread is stalled. Debug builds keep the probe; Release builds
/// execute the measured work directly.
enum RenderProbe {
    #if DEBUG
        private static let shared = RenderProbeStore()
    #endif

    /// Count one synchronous invocation, such as a SwiftUI `body` evaluation.
    /// - Parameter name: stable metric name.
    static func count(_ name: StaticString) {
        #if DEBUG
            shared.count(String(describing: name))
        #endif
    }

    /// Measure one operation and emit an Instruments signpost interval.
    /// - Parameters:
    ///   - name: signpost name.
    ///   - key: aggregation key; defaults to `name`.
    ///   - detail: counts or sizes, never message contents.
    ///   - work: operation to execute.
    /// - Returns: the operation's result.
    static func measure<Value>(
        _ name: StaticString,
        key: String? = nil,
        detail: @autoclosure () -> String = "",
        work: () throws -> Value
    ) rethrows -> Value {
        #if DEBUG
            try shared.measure(
                name,
                key: key ?? String(describing: name),
                detail: detail(),
                work: work
            )
        #else
            try work()
        #endif
    }

    /// Write the current window without waiting for the next periodic drain.
    /// - Parameter reason: why this snapshot was requested.
    static func flush(reason: String) {
        #if DEBUG
            shared.flush(reason: reason)
        #endif
    }
}

#if DEBUG
    /// Thread-safe storage behind `RenderProbe`.
    private final class RenderProbeStore: @unchecked Sendable {
        private struct Value {
            var calls = 0
            var mainThreadCalls = 0
            var totalMilliseconds = 0.0
            var maximumMilliseconds = 0.0
        }

        private let lock = NSLock()
        private var values: [String: Value] = [:]
        private var windowStarted = CFAbsoluteTimeGetCurrent()
        private let queue = DispatchQueue(label: "ai.tomato.remote.render-probe", qos: .utility)
        private var timer: DispatchSourceTimer?
        private let signposter = OSSignposter(subsystem: "ai.tomato.remote", category: "RenderProbe")

        init() {
            let timer = DispatchSource.makeTimerSource(queue: queue)
            timer.schedule(deadline: .now() + 2, repeating: 2)
            timer.setEventHandler { [weak self] in
                self?.flush(reason: "周期")
            }
            timer.resume()
            self.timer = timer
        }

        func count(_ key: String) {
            add(key, milliseconds: nil)
        }

        func measure<Value>(
            _ name: StaticString,
            key: String,
            detail: String,
            work: () throws -> Value
        ) rethrows -> Value {
            let id = signposter.makeSignpostID()
            let state = signposter.beginInterval(name, id: id)
            let started = CFAbsoluteTimeGetCurrent()
            defer {
                let milliseconds = max(0, (CFAbsoluteTimeGetCurrent() - started) * 1000)
                signposter.endInterval(name, state)
                add(key, milliseconds: milliseconds)
                if milliseconds >= 100 {
                    let thread = Thread.isMainThread ? "主线程" : "后台"
                    let suffix = detail.isEmpty ? "" : " · \(detail)"
                    AppLog.warning(
                        .diagnostics,
                        "慢调用 \(key)",
                        detail: "\(Self.number(milliseconds)) ms · \(thread)\(suffix)"
                    )
                }
            }
            return try work()
        }

        private func add(_ key: String, milliseconds: Double?) {
            lock.lock()
            var value = values[key] ?? Value()
            value.calls += 1
            if Thread.isMainThread {
                value.mainThreadCalls += 1
            }
            if let milliseconds {
                value.totalMilliseconds += milliseconds
                value.maximumMilliseconds = max(value.maximumMilliseconds, milliseconds)
            }
            values[key] = value
            lock.unlock()
        }

        func flush(reason: String) {
            lock.lock()
            let snapshot = values
            let started = windowStarted
            let ended = CFAbsoluteTimeGetCurrent()
            values.removeAll(keepingCapacity: true)
            windowStarted = ended
            lock.unlock()
            guard !snapshot.isEmpty else { return }

            let window = max(0, ended - started)
            let text = snapshot.keys.sorted().map { key -> String in
                guard let value = snapshot[key] else { return "" }
                var line = "\(key)=\(value.calls)次"
                if value.mainThreadCalls != value.calls {
                    line += "(主线程\(value.mainThreadCalls))"
                }
                if value.maximumMilliseconds > 0 {
                    line += "/总\(Self.number(value.totalMilliseconds))ms/最大\(Self.number(value.maximumMilliseconds))ms"
                }
                return line
            }.joined(separator: " · ")
            AppLog.debug(
                .diagnostics,
                "调用统计（\(reason)）",
                detail: "窗口 \(Self.number(window * 1000)) ms · \(text)"
            )
        }

        private static func number(_ value: Double) -> String {
            String(format: "%.1f", value)
        }
    }
#endif
