// Self-contained CUA Live session coordinator hosted inside the shared macOS Swift helper.
import AppKit
import CoreGraphics
import Foundation

/// Owns the active CUA Live resources (capture, audio, preemption tap, overlay, HID) so teardown never leaks into turn-based CUA.
@MainActor final class LiveSessionRuntime {
    private let capture = LiveHotFrameCapture()
    private let audio = LiveAudioEngine()
    private let preemption = LivePreemptionMonitor()
    private let overlay = LiveOverlayController()
    private let hid: LiveForegroundHID
    private let emitEvent: @Sendable (JSONValue) -> Void
    private var active = false
    private var currentDisplay: LiveDisplayInfo?
    private var blockedApps: [String] = []
    private var maxDimension: Int = 1440
    private var fps: Int = 4
    private var jpegQuality: Double = 0.72
    private var modelBadge: String = ""

    init(cancellation: CancellationLatch, emitEvent: @escaping @Sendable (JSONValue) -> Void) {
        self.emitEvent = emitEvent
        self.hid = LiveForegroundHID(checkCancellation: { try cancellation.check() })
    }

    var isActive: Bool { active }

    func listDisplays() -> JSONValue {
        .array(LiveCapturePolicy.onlineDisplays().map(\.json))
    }

    func start(params: RequestParameters) async throws -> JSONValue {
        await stop()
        let displayID: UInt32? = params.contains("displayId") ? UInt32(try params.integer("displayId", in: 1...Int(UInt32.max))) : nil
        let blocked = params.contains("blockedApps") ? try params.strings("blockedApps") : []
        let maxDim = params.contains("maxDimension") ? try params.integer("maxDimension", in: 640...2560) : 1440
        let targetFps = params.contains("fps") ? try params.integer("fps", in: 1...15) : 4
        let quality = params.contains("jpegQuality") ? try params.number("jpegQuality") : 0.72
        let cursorSpeed = params.contains("cursorSpeed") ? try params.number("cursorSpeed") : 1.0
        let enableAudio = try params.optionalBoolean("enableAudio") ?? false
        let enableOverlay = try params.optionalBoolean("enableOverlay") ?? true
        let badge = try params.optionalString("modelBadge") ?? ""

        hid.setCursorSpeed(cursorSpeed)
        let started = try await capture.start(
            displayID: displayID,
            blockedApps: blocked,
            maxDimension: maxDim,
            fps: targetFps,
            jpegQuality: quality
        )

        var audioStarted = false
        var aecEnabled = false
        if enableAudio {
            let emitter = emitEvent
            aecEnabled = try audio.start { chunk in
                emitter(.object([
                    "type": .string("liveEvent"),
                    "event": .string("audioChunk"),
                    "sequence": .number(Double(chunk.sequence)),
                    "sampleRate": .number(Double(chunk.sampleRate)),
                    "rms": .number(chunk.rmsLevel),
                    "pcm16Base64": .string(chunk.pcm16Data.base64EncodedString()),
                ]))
            }
            audioStarted = true
        }

        let emitter = emitEvent
        let audioRef = audio
        try preemption.start { [weak self] event in
            switch event {
            case .physicalMouseMoved(let x, let y):
                audioRef.interruptPlayback()
                emitter(.object([
                    "type": .string("liveEvent"),
                    "event": .string("preempted"),
                    "reason": .string("physical_mouse"),
                    "x": .number(x),
                    "y": .number(y),
                ]))
            case .doubleEscape:
                audioRef.interruptPlayback()
                emitter(.object([
                    "type": .string("liveEvent"),
                    "event": .string("stopped"),
                    "reason": .string("double_escape"),
                ]))
                Task { @MainActor [weak self] in await self?.stop() }
            }
        }

        if enableOverlay {
            overlay.show(on: started.display, status: "Live", modelBadge: badge) { [weak self] action in
                Task { @MainActor [weak self] in
                    await self?.handleBarAction(action)
                }
            }
        }

        active = true
        currentDisplay = started.display
        blockedApps = blocked
        maxDimension = maxDim
        fps = targetFps
        jpegQuality = quality
        modelBadge = badge

        return .object([
            "started": .bool(true),
            "display": started.display.json,
            "excludedWindows": .number(Double(started.excludedWindows)),
            "audioStarted": .bool(audioStarted),
            "voiceProcessing": .bool(aecEnabled),
            "overlayVisible": .bool(enableOverlay),
        ])
    }

    func switchDisplay(displayID: UInt32?) async throws -> JSONValue {
        guard active else {
            throw NativeFailure(code: "LIVE_NOT_ACTIVE", message: "No active CUA Live session is running")
        }
        let displays = LiveCapturePolicy.onlineDisplays()
        let nextID: UInt32?
        if let displayID {
            nextID = displayID
        } else if let current = currentDisplay, displays.count > 1,
                  let idx = displays.firstIndex(where: { $0.displayID == current.displayID }) {
            nextID = displays[(idx + 1) % displays.count].displayID
        } else {
            nextID = currentDisplay?.displayID
        }
        let started = try await capture.start(
            displayID: nextID,
            blockedApps: blockedApps,
            maxDimension: maxDimension,
            fps: fps,
            jpegQuality: jpegQuality
        )
        currentDisplay = started.display
        if overlay.isVisible {
            overlay.show(on: started.display, status: "Live", modelBadge: modelBadge) { [weak self] action in
                Task { @MainActor [weak self] in await self?.handleBarAction(action) }
            }
        }
        return .object([
            "switched": .bool(true),
            "display": started.display.json,
            "excludedWindows": .number(Double(started.excludedWindows)),
        ])
    }

    func readHotFrame(waitMs: Int) async throws -> JSONValue {
        guard active else {
            throw NativeFailure(code: "LIVE_NOT_ACTIVE", message: "No active CUA Live session is running")
        }
        let frame = try await capture.readHotFrame(waitMs: waitMs)
        return .object([
            "sequence": .number(Double(frame.sequence)),
            "capturedAtMs": .number(Double(frame.capturedAtMs)),
            "displayId": .number(Double(frame.displayID)),
            "mimeType": .string("image/jpeg"),
            "data": .string(frame.jpegData.base64EncodedString()),
            "pixelWidth": .number(Double(frame.pixelWidth)),
            "pixelHeight": .number(Double(frame.pixelHeight)),
            "digest": .string(String(frame.digest, radix: 16)),
            "bounds": .object([
                "x": .number(frame.pointBounds.origin.x),
                "y": .number(frame.pointBounds.origin.y),
                "width": .number(frame.pointBounds.size.width),
                "height": .number(frame.pointBounds.size.height),
            ]),
        ])
    }

    func performAction(params: RequestParameters) async throws -> JSONValue {
        guard active, let display = currentDisplay else {
            throw NativeFailure(code: "LIVE_NOT_ACTIVE", message: "No active CUA Live session is running")
        }
        let action = try params.string("action")
        let normalized = try params.optionalBoolean("normalized") ?? false
        let speed: Double? = params.contains("cursorSpeed") ? try params.number("cursorSpeed") : nil

        switch action {
        case "move":
            let pt = try LiveHIDPlanner.globalPoint(x: params.number("x"), y: params.number("y"), normalized: normalized, displayBounds: display.bounds)
            try await hid.move(to: pt, speed: speed)
            return .object(["dispatched": .bool(true), "x": .number(pt.x), "y": .number(pt.y)])
        case "click":
            let pt = try LiveHIDPlanner.globalPoint(x: params.number("x"), y: params.number("y"), normalized: normalized, displayBounds: display.bounds)
            let button = try params.optionalString("mouseButton") ?? "left"
            let count = params.contains("clickCount") ? try params.integer("clickCount", in: 1...3) : 1
            let modifiers = try params.modifiers()
            try await hid.click(at: pt, button: button, count: count, modifiers: modifiers, speed: speed)
            return .object(["dispatched": .bool(true), "x": .number(pt.x), "y": .number(pt.y)])
        case "drag":
            let fromPt = try LiveHIDPlanner.globalPoint(x: params.number("fromX"), y: params.number("fromY"), normalized: normalized, displayBounds: display.bounds)
            let toPt = try LiveHIDPlanner.globalPoint(x: params.number("toX"), y: params.number("toY"), normalized: normalized, displayBounds: display.bounds)
            let button = try params.optionalString("mouseButton") ?? "left"
            let modifiers = try params.modifiers()
            try await hid.drag(from: fromPt, to: toPt, button: button, modifiers: modifiers, speed: speed)
            return .object(["dispatched": .bool(true)])
        case "scroll":
            let pt = try LiveHIDPlanner.globalPoint(x: params.number("x"), y: params.number("y"), normalized: normalized, displayBounds: display.bounds)
            let dx = Int32(try params.integer("deltaLinesX", in: -20...20))
            let dy = Int32(try params.integer("deltaLinesY", in: -20...20))
            try await hid.scroll(at: pt, deltaLinesX: dx, deltaLinesY: dy, speed: speed)
            return .object(["dispatched": .bool(true)])
        case "pressKey":
            try hid.pressKey(try params.string("key"), modifiers: try params.modifiers())
            return .object(["dispatched": .bool(true)])
        case "typeText":
            try hid.typeText(try params.string("text"))
            return .object(["dispatched": .bool(true)])
        case "focusApp":
            return try LiveForegroundHID.focusApp(selector: try params.string("selector"))
        case "inspectElementAt":
            let pt = try LiveHIDPlanner.globalPoint(x: params.number("x"), y: params.number("y"), normalized: normalized, displayBounds: display.bounds)
            return try LiveForegroundHID.inspectElement(at: pt)
        case "setCursorSpeed":
            let next = try params.number("cursorSpeed")
            hid.setCursorSpeed(next)
            return .object(["cursorSpeed": .number(next)])
        default:
            throw RequestParameters.invalid("Unsupported live action: \(action)")
        }
    }

    func updateOverlay(params: RequestParameters) throws -> JSONValue {
        if let status = try params.optionalString("status") {
            let badge = try params.optionalString("modelBadge")
            if let badge { modelBadge = badge }
            overlay.updateStatus(status, modelBadge: badge)
        }
        if let token = try params.optionalString("confirmToken"),
           let message = try params.optionalString("confirmMessage") {
            overlay.showConfirmation(token: token, message: message)
        } else if try params.optionalBoolean("clearConfirmation") == true {
            overlay.clearConfirmation()
        }
        if let rawShapes = params.values["shapes"] {
            guard case .array(let items) = rawShapes else {
                throw RequestParameters.invalid("shapes must be an array")
            }
            let shapes = try items.map(LiveOverlayShape.parse)
            let text = try params.optionalString("text")
            let ttlMs = params.contains("ttlMs") ? try params.integer("ttlMs", in: 0...60_000) : 2500
            overlay.annotate(shapes: shapes, text: text, ttlMs: ttlMs)
        }
        return .object(["updated": .bool(true)])
    }

    func playAudio(params: RequestParameters) throws -> JSONValue {
        if try params.optionalBoolean("interrupt") == true {
            audio.interruptPlayback()
            return .object(["interrupted": .bool(true)])
        }
        if let muted = try params.optionalBoolean("muted") {
            audio.setMuted(muted)
            return .object(["muted": .bool(muted)])
        }
        let encoded = try params.string("pcm16Base64")
        guard let bytes = Data(base64Encoded: encoded) else {
            throw RequestParameters.invalid("pcm16Base64 must be valid base64")
        }
        let rate = params.contains("sampleRate") ? try params.integer("sampleRate", in: 8000...48000) : nil
        audio.enqueuePlayback(pcm16Data: bytes, sampleRate: rate)
        return .object(["queuedBytes": .number(Double(bytes.count))])
    }

    func stop() async {
        active = false
        currentDisplay = nil
        preemption.stop()
        audio.stop()
        await capture.stop()
        overlay.hide()
    }

    private func handleBarAction(_ action: LiveOverlayBarAction) async {
        switch action {
        case .stop:
            emitEvent(.object(["type": .string("liveEvent"), "event": .string("stopped"), "reason": .string("stop_button")]))
            await stop()
        case .toggleMute:
            let next = !audio.isMuted
            audio.setMuted(next)
            emitEvent(.object(["type": .string("liveEvent"), "event": .string("muteChanged"), "muted": .bool(next)]))
        case .switchDisplay:
            if let result = try? await switchDisplay(displayID: nil) {
                emitEvent(.object(["type": .string("liveEvent"), "event": .string("displaySwitched"), "result": result]))
            }
        case .setSpeed(let speed):
            hid.setCursorSpeed(speed)
            emitEvent(.object(["type": .string("liveEvent"), "event": .string("cursorSpeedChanged"), "cursorSpeed": .number(speed)]))
        case .submitText(let text):
            emitEvent(.object(["type": .string("liveEvent"), "event": .string("userText"), "text": .string(text)]))
        case .confirmDecision(let approved, let token):
            emitEvent(.object([
                "type": .string("liveEvent"),
                "event": .string("confirmDecision"),
                "token": .string(token),
                "approved": .bool(approved),
            ]))
        }
    }
}
