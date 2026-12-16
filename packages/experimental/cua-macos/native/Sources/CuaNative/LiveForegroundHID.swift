// Foreground visual-coordinate HID actions with configurable cursor speed, synthetic event tagging, and single-point AX inspection.
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

/// Pure coordinate/speed math shared with Swift tests.
enum LiveHIDPlanner {
    /// Normalize speed multiplier (0.2 = slow watchable, 1.0 = balanced, 5.0 = fastest) to movement steps & step delay.
    static func movePlan(from: CGPoint, to: CGPoint, speed: Double) -> (steps: Int, intervalSeconds: TimeInterval) {
        let clampedSpeed = max(0.2, min(10.0, speed.isFinite ? speed : 1.0))
        let distance = hypot(to.x - from.x, to.y - from.y)
        if clampedSpeed >= 8.0 || distance < 4.0 {
            return (1, 0.0)
        }
        let baseSteps = min(36, max(2, Int((distance / 32.0).rounded(.up))))
        let steps = max(1, Int((Double(baseSteps) / sqrt(clampedSpeed)).rounded()))
        let durationMs = min(360.0, max(12.0, (distance / (1.8 * clampedSpeed))))
        return (steps, (durationMs / Double(steps)) / 1000.0)
    }

    /// Interpolate points along a straight path from `from` to `to` inclusive of `to`.
    static func pathPoints(from: CGPoint, to: CGPoint, steps: Int) -> [CGPoint] {
        let count = max(1, steps)
        return (1...count).map { index in
            let t = Double(index) / Double(count)
            return CGPoint(x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t)
        }
    }

    /// Map normalized 0...1 or pixel coordinates on a display into global top-left macOS points.
    static func globalPoint(x: Double, y: Double, normalized: Bool, displayBounds: CGRect) throws -> CGPoint {
        guard x.isFinite, y.isFinite else {
            throw RequestParameters.invalid("x and y must be finite numbers")
        }
        if normalized {
            guard (0.0...1.0).contains(x), (0.0...1.0).contains(y) else {
                throw RequestParameters.invalid("Normalized x and y must be within 0...1")
            }
            return CGPoint(
                x: displayBounds.origin.x + x * displayBounds.size.width,
                y: displayBounds.origin.y + y * displayBounds.size.height
            )
        }
        let clampedX = min(max(displayBounds.origin.x, displayBounds.origin.x + x), displayBounds.maxX - 1)
        let clampedY = min(max(displayBounds.origin.y, displayBounds.origin.y + y), displayBounds.maxY - 1)
        return CGPoint(x: clampedX, y: clampedY)
    }
}

/// Dispatches foreground HID events tagged with `LivePreemptionDetector.syntheticEventMarker`.
final class LiveForegroundHID: @unchecked Sendable {
    private let checkCancellation: @Sendable () throws -> Void
    private var cursorSpeed: Double = 1.0

    init(checkCancellation: @escaping @Sendable () throws -> Void = {}) {
        self.checkCancellation = checkCancellation
    }

    func setCursorSpeed(_ speed: Double) {
        cursorSpeed = max(0.2, min(10.0, speed.isFinite ? speed : 1.0))
    }

    private func taggedEvent(_ event: CGEvent?) throws -> CGEvent {
        guard let event else {
            throw NativeFailure(code: "NATIVE_ERROR", message: "Could not create macOS HID event")
        }
        event.setIntegerValueField(.eventSourceUserData, value: LivePreemptionDetector.syntheticEventMarker)
        return event
    }

    func move(to target: CGPoint, speed overrideSpeed: Double? = nil) async throws {
        try NativePlatform.requireAccessibility()
        try NativePlatform.requireUnlocked(NativePlatform.sessionLocked())
        let current = CGEvent(source: nil)?.location ?? target
        let plan = LiveHIDPlanner.movePlan(from: current, to: target, speed: overrideSpeed ?? cursorSpeed)
        let points = LiveHIDPlanner.pathPoints(from: current, to: target, steps: plan.steps)
        for point in points {
            try checkCancellation()
            let event = try taggedEvent(CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left))
            event.post(tap: .cghidEventTap)
            if plan.intervalSeconds > 0 {
                try await Task.sleep(for: .milliseconds(Int((plan.intervalSeconds * 1000).rounded())))
            }
        }
    }

    func click(at target: CGPoint, button: String = "left", count: Int = 1, modifiers: [String] = [], speed: Double? = nil) async throws {
        try await move(to: target, speed: speed)
        let flags = try KeyboardInput.modifierFlags(modifiers)
        let (cgButton, downType, upType): (CGMouseButton, CGEventType, CGEventType)
        switch button {
        case "left": (cgButton, downType, upType) = (.left, .leftMouseDown, .leftMouseUp)
        case "right": (cgButton, downType, upType) = (.right, .rightMouseDown, .rightMouseUp)
        case "middle": (cgButton, downType, upType) = (.center, .otherMouseDown, .otherMouseUp)
        default: throw RequestParameters.invalid("Unsupported mouse button: \(button)")
        }
        let presses = max(1, min(3, count))
        for index in 1...presses {
            try checkCancellation()
            let down = try taggedEvent(CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: target, mouseButton: cgButton))
            down.flags = flags
            down.setIntegerValueField(.mouseEventClickState, value: Int64(index))
            let up = try taggedEvent(CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: target, mouseButton: cgButton))
            up.flags = flags
            up.setIntegerValueField(.mouseEventClickState, value: Int64(index))
            down.post(tap: .cghidEventTap)
            try await Task.sleep(for: .milliseconds(12))
            up.post(tap: .cghidEventTap)
            if index < presses { try await Task.sleep(for: .milliseconds(55)) }
        }
    }

    func drag(from start: CGPoint, to end: CGPoint, button: String = "left", modifiers: [String] = [], speed: Double? = nil) async throws {
        try await move(to: start, speed: speed)
        let flags = try KeyboardInput.modifierFlags(modifiers)
        let cgButton: CGMouseButton = button == "right" ? .right : button == "middle" ? .center : .left
        let downType: CGEventType = button == "right" ? .rightMouseDown : button == "middle" ? .otherMouseDown : .leftMouseDown
        let dragType: CGEventType = button == "right" ? .rightMouseDragged : button == "middle" ? .otherMouseDragged : .leftMouseDragged
        let upType: CGEventType = button == "right" ? .rightMouseUp : button == "middle" ? .otherMouseUp : .leftMouseUp

        let down = try taggedEvent(CGEvent(mouseEventSource: nil, mouseType: downType, mouseCursorPosition: start, mouseButton: cgButton))
        down.flags = flags
        down.post(tap: .cghidEventTap)
        defer {
            if let release = try? taggedEvent(CGEvent(mouseEventSource: nil, mouseType: upType, mouseCursorPosition: end, mouseButton: cgButton)) {
                release.flags = flags
                release.post(tap: .cghidEventTap)
            }
        }
        let plan = LiveHIDPlanner.movePlan(from: start, to: end, speed: speed ?? cursorSpeed)
        for point in LiveHIDPlanner.pathPoints(from: start, to: end, steps: max(4, plan.steps)) {
            try checkCancellation()
            let moveEvt = try taggedEvent(CGEvent(mouseEventSource: nil, mouseType: dragType, mouseCursorPosition: point, mouseButton: cgButton))
            moveEvt.flags = flags
            moveEvt.post(tap: .cghidEventTap)
            try await Task.sleep(for: .milliseconds(max(8, Int((plan.intervalSeconds * 1000).rounded()))))
        }
    }

    func scroll(at target: CGPoint, deltaLinesX: Int32, deltaLinesY: Int32, speed: Double? = nil) async throws {
        try await move(to: target, speed: speed)
        let wheel = try taggedEvent(CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 2, wheel1: deltaLinesY, wheel2: deltaLinesX, wheel3: 0))
        wheel.post(tap: .cghidEventTap)
    }

    func pressKey(_ name: String, modifiers: [String]) throws {
        try NativePlatform.requireAccessibility()
        try NativePlatform.requireUnlocked(NativePlatform.sessionLocked())
        let flags = try KeyboardInput.modifierFlags(modifiers)
        let isPlus = name == "+" || name.lowercased() == "plus"
        let code = try KeyboardInput.keyCode(isPlus ? "=" : name)
        var effectiveFlags = flags
        if isPlus { effectiveFlags.insert(.maskShift) }
        let down = try taggedEvent(CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true))
        down.flags = effectiveFlags
        let up = try taggedEvent(CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false))
        up.flags = effectiveFlags
        down.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.008)
        up.post(tap: .cghidEventTap)
    }

    func typeText(_ text: String) throws {
        try NativePlatform.requireAccessibility()
        try NativePlatform.requireUnlocked(NativePlatform.sessionLocked())
        for scalar in text.replacingOccurrences(of: "\r\n", with: "\n").unicodeScalars {
            try checkCancellation()
            if scalar == "\n" {
                try pressKey("Return", modifiers: [])
                continue
            }
            if scalar == "\t" {
                try pressKey("Tab", modifiers: [])
                continue
            }
            var utf16 = Array(String(scalar).utf16)
            let down = try taggedEvent(CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true))
            down.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: &utf16)
            let up = try taggedEvent(CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false))
            up.keyboardSetUnicodeString(stringLength: utf16.count, unicodeString: &utf16)
            down.post(tap: .cghidEventTap)
            up.post(tap: .cghidEventTap)
            Thread.sleep(forTimeInterval: 0.001)
        }
    }

    /// Single-point AX lookup at global screen coordinates `(x, y)` without traversing any subtree.
    static func inspectElement(at point: CGPoint) throws -> JSONValue {
        try NativePlatform.requireAccessibility()
        let systemWide = AXUIElementCreateSystemWide()
        AXUIElementSetMessagingTimeout(systemWide, 0.5)
        var element: AXUIElement?
        let err = AXUIElementCopyElementAtPosition(systemWide, Float(point.x), Float(point.y), &element)
        guard err == .success, let hit = element else {
            return .object(["found": .bool(false), "x": .number(point.x), "y": .number(point.y)])
        }
        AXUIElementSetMessagingTimeout(hit, 0.5)
        func str(_ attr: String) -> String? {
            var val: CFTypeRef?
            guard AXUIElementCopyAttributeValue(hit, attr as CFString, &val) == .success, let s = val as? String else { return nil }
            return s
        }
        var pid: pid_t = 0
        AXUIElementGetPid(hit, &pid)
        var info: [String: JSONValue] = [
            "found": .bool(true),
            "x": .number(point.x),
            "y": .number(point.y),
            "pid": .number(Double(pid)),
        ]
        if let app = NSRunningApplication(processIdentifier: pid) {
            if let name = app.localizedName { info["appName"] = .string(name) }
            if let bundle = app.bundleIdentifier { info["bundleId"] = .string(bundle) }
        }
        if let role = str(kAXRoleAttribute as String) { info["role"] = .string(role) }
        if let subrole = str(kAXSubroleAttribute as String) { info["subrole"] = .string(subrole) }
        if let title = str(kAXTitleAttribute as String) { info["title"] = .string(title) }
        if let desc = str(kAXDescriptionAttribute as String) { info["description"] = .string(desc) }
        if let label = str("AXHelp") { info["help"] = .string(label) }
        if let value = str(kAXValueAttribute as String) { info["value"] = .string(String(value.prefix(200))) }
        if let identifier = str("AXIdentifier") { info["identifier"] = .string(identifier) }
        return .object(info)
    }

    /// Bring a named or bundle-identified application to the foreground without requiring per-app handle ceremony.
    @MainActor static func focusApp(selector: String) throws -> JSONValue {
        let catalog = ApplicationCatalog.snapshot()
        guard let target = catalog.applications.first(where: { $0.matches(selector) }) else {
            throw NativeFailure(code: "APP_NOT_FOUND", message: "No running application matches '\(selector)'")
        }
        let identity = try NativePlatform.identity(target.pid)
        try ApplicationCatalog.activate(identity)
        return .object([
            "focused": .bool(true),
            "pid": .number(Double(target.pid)),
            "name": target.name.map(JSONValue.string) ?? .null,
            "bundleId": target.bundleID.map(JSONValue.string) ?? .null,
        ])
    }
}
