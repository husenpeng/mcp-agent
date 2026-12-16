// Global CGEventTap distinguishing physical human input from helper-synthesized HID events.
import ApplicationServices
import CoreGraphics
import Foundation

/// Event emitted when the human physically grabs the mouse or double-presses Escape.
enum LivePreemptionEvent: Sendable, Equatable {
    case physicalMouseMoved(x: Double, y: Double)
    case doubleEscape
}

/// Pure, testable state machine for synthetic-event filtering, movement jitter thresholds, and double-Esc timing.
struct LivePreemptionDetector: Sendable {
    /// Magic marker written into `CGEventField.eventSourceUserData` on every helper-synthesized event.
    static let syntheticEventMarker: Int64 = 0x544F_4D41_544F_4355 // "TOMATOCU"
    /// Escape key virtual keycode on macOS.
    static let escapeKeyCode: Int64 = 53

    private var lastEscapeMs: Int64?
    private var lastPhysicalPoint: CGPoint?
    private var active = true
    let doubleEscapeWindowMs: Int64
    let mouseThresholdPx: Double

    init(doubleEscapeWindowMs: Int64 = 450, mouseThresholdPx: Double = 6.0) {
        self.doubleEscapeWindowMs = doubleEscapeWindowMs
        self.mouseThresholdPx = mouseThresholdPx
    }

    mutating func reset() {
        lastEscapeMs = nil
        lastPhysicalPoint = nil
        active = true
    }

    mutating func setMonitoring(_ enabled: Bool) {
        active = enabled
        if !enabled { lastPhysicalPoint = nil }
    }

    /// Evaluate a mouse-moved or left/right-down event; synthetic events carrying our marker are ignored.
    mutating func observeMouse(x: Double, y: Double, userData: Int64) -> LivePreemptionEvent? {
        guard active, userData != Self.syntheticEventMarker else { return nil }
        let point = CGPoint(x: x, y: y)
        guard let previous = lastPhysicalPoint else {
            lastPhysicalPoint = point
            return nil
        }
        let dx = point.x - previous.x
        let dy = point.y - previous.y
        if hypot(dx, dy) >= mouseThresholdPx {
            lastPhysicalPoint = point
            return .physicalMouseMoved(x: x, y: y)
        }
        return nil
    }

    /// Evaluate a keyDown event; two physical Escape presses within `doubleEscapeWindowMs` emit `.doubleEscape`.
    mutating func observeKeyDown(keyCode: Int64, userData: Int64, nowMs: Int64) -> LivePreemptionEvent? {
        guard userData != Self.syntheticEventMarker else { return nil }
        guard keyCode == Self.escapeKeyCode else {
            lastEscapeMs = nil
            return nil
        }
        if let previous = lastEscapeMs, nowMs - previous <= doubleEscapeWindowMs {
            lastEscapeMs = nil
            return .doubleEscape
        }
        lastEscapeMs = nowMs
        return nil
    }
}

/// Hosts a listen-only `CGEventTap` on a dedicated CFRunLoop thread so physical preemption fires even while the main actor is busy.
final class LivePreemptionMonitor: @unchecked Sendable {
    private let lock = NSLock()
    private var detector = LivePreemptionDetector()
    private var tap: CFMachPort?
    private var runLoopSource: CFRunLoopSource?
    private var runLoop: CFRunLoop?
    private var callback: (@Sendable (LivePreemptionEvent) -> Void)?
    private var running = false

    var isRunning: Bool { lock.withLock { running } }

    func start(onEvent: @escaping @Sendable (LivePreemptionEvent) -> Void) throws {
        try NativePlatform.requireAccessibility()
        stop()

        let mask: CGEventMask =
            (1 << CGEventType.mouseMoved.rawValue)
            | (1 << CGEventType.leftMouseDown.rawValue)
            | (1 << CGEventType.rightMouseDown.rawValue)
            | (1 << CGEventType.keyDown.rawValue)

        let refcon = Unmanaged.passUnretained(self).toOpaque()
        guard let machPort = CGEvent.tapCreate(
            tap: .cgSessionEventTap,
            place: .headInsertEventTap,
            options: .listenOnly,
            eventsOfInterest: mask,
            callback: { _, type, event, userInfo in
                guard let userInfo else { return Unmanaged.passUnretained(event) }
                let monitor = Unmanaged<LivePreemptionMonitor>.fromOpaque(userInfo).takeUnretainedValue()
                monitor.handle(type: type, event: event)
                return Unmanaged.passUnretained(event)
            },
            userInfo: refcon
        ) else {
            throw NativeFailure(code: "PERMISSION_DENIED", message: "Could not install macOS CGEventTap; grant Accessibility permission and retry")
        }

        let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, machPort, 0)
        lock.withLock {
            detector.reset()
            callback = onEvent
            tap = machPort
            runLoopSource = source
            running = true
        }

        let ready = DispatchSemaphore(value: 0)
        let thread = Thread { [weak self] in
            guard let self else { ready.signal(); return }
            let loop = CFRunLoopGetCurrent()
            self.lock.withLock { self.runLoop = loop }
            if let source { CFRunLoopAddSource(loop, source, .commonModes) }
            CGEvent.tapEnable(tap: machPort, enable: true)
            ready.signal()
            CFRunLoopRun()
        }
        thread.name = "dsh.cua.preemption-tap"
        thread.start()
        ready.wait()
    }

    func setMousePreemptionEnabled(_ enabled: Bool) {
        lock.withLock { detector.setMonitoring(enabled) }
    }

    func stop() {
        let (machPort, source, loop) = lock.withLock { () -> (CFMachPort?, CFRunLoopSource?, CFRunLoop?) in
            let currentTap = tap
            let currentSource = runLoopSource
            let currentLoop = runLoop
            tap = nil
            runLoopSource = nil
            runLoop = nil
            callback = nil
            running = false
            return (currentTap, currentSource, currentLoop)
        }
        if let machPort {
            CGEvent.tapEnable(tap: machPort, enable: false)
            CFMachPortInvalidate(machPort)
        }
        if let loop {
            if let source { CFRunLoopRemoveSource(loop, source, .commonModes) }
            CFRunLoopStop(loop)
        }
    }

    private func handle(type: CGEventType, event: CGEvent) {
        if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
            if let machPort = lock.withLock({ tap }) { CGEvent.tapEnable(tap: machPort, enable: true) }
            return
        }
        let userData = event.getIntegerValueField(.eventSourceUserData)
        let emitted: LivePreemptionEvent?
        let sink: (@Sendable (LivePreemptionEvent) -> Void)?
        switch type {
        case .mouseMoved, .leftMouseDown, .rightMouseDown:
            let loc = event.location
            (emitted, sink) = lock.withLock { (detector.observeMouse(x: loc.x, y: loc.y, userData: userData), callback) }
        case .keyDown:
            let keyCode = event.getIntegerValueField(.keyboardEventKeycode)
            let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            (emitted, sink) = lock.withLock { (detector.observeKeyDown(keyCode: keyCode, userData: userData, nowMs: nowMs), callback) }
        default:
            return
        }
        if let emitted, let sink { sink(emitted) }
    }
}
