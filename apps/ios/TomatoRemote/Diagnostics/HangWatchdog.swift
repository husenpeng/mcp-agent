//
//  HangWatchdog.swift
//  Tomato Remote
//
//  Notices when the main thread stops answering.
//
//  iOS kills an app whose main thread blocks for roughly twenty seconds and
//  writes a watchdog report the app never sees. A background timer that pings
//  the main actor every fifth of a second can observe the stall while it is
//  happening, and the last activity the app reported narrows it to a screen or
//  a stream.
//

import Darwin
import Foundation

/// Main-thread responsiveness probe.
///
/// The probe runs off the main thread and only reads two timestamps under a
/// lock, so it still works while the main thread is blocked.
final class HangWatchdog: @unchecked Sendable {
    static let shared = HangWatchdog()

    /// A stall shorter than this is a slow frame, not a hang.
    private static let threshold: TimeInterval = 2.0
    /// At most one fault report per stall window.
    private static let reportInterval: TimeInterval = 10

    private let lock = NSLock()
    private var lastBeat = CFAbsoluteTimeGetCurrent()
    private var stallStart: CFAbsoluteTime?
    private var lastReport: CFAbsoluteTime = 0
    private var timer: DispatchSourceTimer?
    private var beatTask: Task<Void, Never>?
    private var started = false
    /// The main thread's mach port, captured from the main actor's own beat.
    private static var mainPort: thread_t = 0

    private init() {}

    /// Begin probing. Idempotent.
    func start() {
        lock.lock()
        guard !started else {
            lock.unlock()
            return
        }
        started = true
        lock.unlock()

        beatTask = Task { @MainActor in
            while !Task.isCancelled {
                HangWatchdog.shared.beat()
                try? await Task.sleep(nanoseconds: 200_000_000)
            }
        }

        let source = DispatchSource.makeTimerSource(queue: DispatchQueue(label: "ai.tomato.remote.hang", qos: .utility))
        source.schedule(deadline: .now() + 1, repeating: 0.5)
        source.setEventHandler { [weak self] in self?.check() }
        source.resume()
        timer = source
    }

    /// Anchor the beat clock again after a lifecycle transition.
    ///
    /// The beat task stops while the process is suspended, so the first probe
    /// after the app returns would otherwise report the whole suspension as a
    /// stall and blame whatever step was marked before it.
    func resetClock() {
        let now = CFAbsoluteTimeGetCurrent()
        lock.lock()
        lastBeat = now
        stallStart = nil
        lastReport = 0
        lock.unlock()
    }

    /// Mark the main thread alive. Called on the main actor.
    func beat() {
        if Self.mainPort == 0 {
            Self.mainPort = pthread_mach_thread_np(pthread_self())
        }
        let now = CFAbsoluteTimeGetCurrent()
        lock.lock()
        lastBeat = now
        let start = stallStart
        stallStart = nil
        lock.unlock()
        if let start {
            let seconds = max(0, now - start)
            RenderProbe.flush(reason: "主线程恢复")
            AppLog.warning(
                .diagnostics,
                "主线程恢复，阻塞约 \(Self.seconds(seconds)) 秒",
                detail: "最后操作：\(AppLog.shared.currentActivity)"
            )
        }
    }

    private func check() {
        guard AppDiagnostics.isForeground else { return }
        let now = CFAbsoluteTimeGetCurrent()
        lock.lock()
        let stalled = now - lastBeat
        // The main thread answered since the last probe: whatever the beat task
        // did not close is closed by the next beat, and no report is due.
        guard stalled > Self.threshold else {
            lock.unlock()
            return
        }
        // Every duration below counts from the beat that started the stall, so
        // a fault and the recovery that closes it cannot name two lengths for
        // the same window.
        if let start = stallStart {
            guard now - lastReport >= Self.reportInterval else {
                lock.unlock()
                return
            }
            lastReport = now
            lock.unlock()
            AppLog.fault(
                .diagnostics,
                "主线程仍无响应约 \(Self.seconds(now - start)) 秒",
                detail: "最后操作：\(AppLog.shared.currentActivity)"
            )
            return
        }
        stallStart = lastBeat
        lastReport = now
        lock.unlock()
        RenderProbe.flush(reason: "检测到卡顿")
        // The mark names the screen; the backtrace names the code. Sampled once
        // per stall, off the main thread, while the main thread is suspended.
        let stack = Self.mainThreadBacktrace()
        AppLog.fault(
            .diagnostics,
            "主线程无响应约 \(Self.seconds(stalled)) 秒",
            detail: "最后操作：\(AppLog.shared.currentActivity)"
        )
        if !stack.isEmpty {
            AppLog.fault(.diagnostics, "阻塞栈", detail: stack.joined(separator: " ← "))
        }
    }

    /// The main thread's call stack at the moment of a stall.
    ///
    /// Walks the arm64 frame-pointer chain of the suspended main thread into a
    /// stack buffer (no heap allocation while it is suspended), resumes it, and
    /// only then symbolicates — `dladdr` takes dyld locks the main thread may
    /// hold, so it must run after the resume.
    /// - Returns: symbol names, innermost first; empty where unavailable.
    private static func mainThreadBacktrace() -> [String] {
        #if arch(arm64)
            let thread = Self.mainPort
            guard thread != 0, thread_suspend(thread) == KERN_SUCCESS else { return [] }
            var state = arm_thread_state64_t()
            var count = mach_msg_type_number_t(MemoryLayout<arm_thread_state64_t>.size / MemoryLayout<natural_t>.size)
            let kr = withUnsafeMutablePointer(to: &state) { ptr in
                ptr.withMemoryRebound(to: natural_t.self, capacity: Int(count)) {
                    thread_get_state(thread, ARM_THREAD_STATE64, $0, &count)
                }
            }
            var frames = [UInt64](repeating: 0, count: 24)
            var depth = 0
            if kr == KERN_SUCCESS {
                var fp = state.__fp
                var pc = state.__pc
                frames[0] = pc
                depth = 1
                while depth < frames.count, fp != 0, fp % 8 == 0 {
                    var record: (next: UInt64, lr: UInt64) = (0, 0)
                    var read: vm_size_t = 0
                    let ok = withUnsafeMutablePointer(to: &record) { buf in
                        vm_read_overwrite(mach_task_self_, vm_address_t(fp), vm_size_t(16), vm_address_t(UInt(bitPattern: buf)), &read)
                    }
                    guard ok == KERN_SUCCESS, read == 16, record.lr != 0 else { break }
                    frames[depth] = record.lr
                    depth += 1
                    guard record.next > fp else { break }
                    fp = record.next
                    pc = record.lr
                }
                _ = pc
            }
            thread_resume(thread)
            var names: [String] = []
            for index in 0 ..< depth {
                var info = Dl_info()
                if dladdr(UnsafeMutableRawPointer(bitPattern: UInt(frames[index])), &info) != 0, let symbol = info.dli_sname {
                    names.append(String(cString: symbol))
                } else {
                    names.append(String(format: "0x%llx", frames[index]))
                }
            }
            return names
        #else
            return []
        #endif
    }

    private static func seconds(_ value: TimeInterval) -> String {
        String(format: "%.1f", value)
    }
}
