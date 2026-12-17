// Unit tests for CUA Live macOS native primitives: preemption, privacy blocklist, HID planning, audio codec, and overlay parsing.
import CoreGraphics
import Foundation
import Testing
@testable import CuaNative

@Test func syntheticMouseEventsNeverTriggerPhysicalPreemption() {
    var detector = LivePreemptionDetector(doubleEscapeWindowMs: 400, mouseThresholdPx: 5.0)
    #expect(detector.observeMouse(x: 100, y: 100, userData: LivePreemptionDetector.syntheticEventMarker) == nil)
    #expect(detector.observeMouse(x: 350, y: 400, userData: LivePreemptionDetector.syntheticEventMarker) == nil)
    // First physical event seeds origin; second exceeding threshold triggers preemption.
    #expect(detector.observeMouse(x: 10, y: 10, userData: 0) == nil)
    #expect(detector.observeMouse(x: 12, y: 11, userData: 0) == nil)
    #expect(detector.observeMouse(x: 30, y: 10, userData: 0) == .physicalMouseMoved(x: 30, y: 10))
}

@Test func doubleEscapeFiresOnlyWithinWindowAndIgnoresSyntheticKeys() {
    var detector = LivePreemptionDetector(doubleEscapeWindowMs: 400, mouseThresholdPx: 6.0)
    #expect(detector.observeKeyDown(keyCode: LivePreemptionDetector.escapeKeyCode, userData: LivePreemptionDetector.syntheticEventMarker, nowMs: 1000) == nil)
    #expect(detector.observeKeyDown(keyCode: LivePreemptionDetector.escapeKeyCode, userData: LivePreemptionDetector.syntheticEventMarker, nowMs: 1100) == nil)
    #expect(detector.observeKeyDown(keyCode: LivePreemptionDetector.escapeKeyCode, userData: 0, nowMs: 2000) == nil)
    #expect(detector.observeKeyDown(keyCode: LivePreemptionDetector.escapeKeyCode, userData: 0, nowMs: 2600) == nil)
    #expect(detector.observeKeyDown(keyCode: LivePreemptionDetector.escapeKeyCode, userData: 0, nowMs: 2850) == .doubleEscape)
}

@Test func privacyBlocklistMergesDefaultsAndMatchesCaseInsensitively() {
    let blocklist = LiveCapturePolicy.mergedBlocklist(["  CustomSecretApp ", "com.example.Vault"])
    #expect(LiveCapturePolicy.isBlocked(bundleID: "com.apple.keychainaccess", applicationName: nil, blocklist: blocklist))
    #expect(LiveCapturePolicy.isBlocked(bundleID: "COM.EXAMPLE.VAULT", applicationName: nil, blocklist: blocklist))
    #expect(LiveCapturePolicy.isBlocked(bundleID: "com.other.app", applicationName: "customsecretapp", blocklist: blocklist))
    #expect(!LiveCapturePolicy.isBlocked(bundleID: "com.apple.Safari", applicationName: "Safari", blocklist: blocklist))
}

@Test func displaySelectionTargetsCursorDisplayAndFallsBackToMain() {
    let main = LiveDisplayInfo(displayID: 1, width: 1440, height: 900, bounds: CGRect(x: 0, y: 0, width: 1440, height: 900), isMain: true)
    let ext = LiveDisplayInfo(displayID: 2, width: 1920, height: 1080, bounds: CGRect(x: 1440, y: 0, width: 1920, height: 1080), isMain: false)
    #expect(LiveCapturePolicy.selectDisplay(containing: CGPoint(x: 1600, y: 200), in: [main, ext]) == ext)
    #expect(LiveCapturePolicy.selectDisplay(containing: CGPoint(x: -50, y: -50), in: [ext, main]) == main)
}

@Test func hidPlannerMapsNormalizedAndClampedPixelCoordinatesAndCursorSpeed() throws {
    let bounds = CGRect(x: 1440, y: 0, width: 1920, height: 1080)
    let norm = try LiveHIDPlanner.globalPoint(x: 0.5, y: 0.25, normalized: true, displayBounds: bounds)
    #expect(norm.x == 2400 && norm.y == 270)
    let clamped = try LiveHIDPlanner.globalPoint(x: 5000, y: -20, normalized: false, displayBounds: bounds)
    #expect(clamped.x == 3359 && clamped.y == 0)

    let slow = LiveHIDPlanner.movePlan(from: .zero, to: CGPoint(x: 800, y: 0), speed: 0.5)
    let fast = LiveHIDPlanner.movePlan(from: .zero, to: CGPoint(x: 800, y: 0), speed: 9.0)
    #expect(slow.steps > fast.steps)
    #expect(fast.steps == 1 && fast.intervalSeconds == 0.0)
}

@Test func audioCodecComputesPCM16RoundTripAndRMS() {
    let samples: [Float] = [0.0, 0.5, -0.5, 1.0]
    let pcm = samples.withUnsafeBufferPointer { LiveAudioCodec.float32ToPCM16($0.baseAddress!, count: $0.count) }
    #expect(pcm.count == 8)
    let rms = LiveAudioCodec.rmsPCM16(pcm)
    #expect(rms > 0.5 && rms < 0.7)
    let buffer = LiveAudioCodec.pcm16ToFloatBuffer(pcm, sampleRate: 16000)
    #expect(buffer?.frameLength == 4)
}

@Test func overlayShapeParserValidatesKindsAndDefaults() throws {
    let shape = try LiveOverlayShape.parse(.object([
        "kind": .string("circle"),
        "x": .number(120),
        "y": .number(240),
        "text": .string("Click here"),
    ]))
    #expect(shape.kind == .circle)
    #expect(shape.width == 44 && shape.height == 44)
    #expect(shape.text == "Click here")
    #expect(throws: NativeFailure.self) {
        _ = try LiveOverlayShape.parse(.object(["kind": .string("triangle"), "x": .number(1), "y": .number(2)]))
    }
}
