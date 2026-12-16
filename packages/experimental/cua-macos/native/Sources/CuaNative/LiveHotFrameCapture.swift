// Live-mode ScreenCaptureKit hot-frame ring buffer with display targeting and privacy window exclusion.
import AppKit
import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

/// Pixel-encoded display snapshot retained strictly in memory for event-driven CUA Live frame reads.
struct LiveFrame: Sendable {
    let sequence: UInt64
    let capturedAtMs: Int64
    let displayID: UInt32
    let pixelWidth: Int
    let pixelHeight: Int
    let pointBounds: CGRect
    let jpegData: Data
    let digest: UInt64
}

/// Active display metadata reported for multi-display targeting and floating-bar switching.
struct LiveDisplayInfo: Sendable, Equatable {
    let displayID: UInt32
    let width: Int
    let height: Int
    let bounds: CGRect
    let isMain: Bool

    var json: JSONValue {
        .object([
            "displayId": .number(Double(displayID)),
            "width": .number(Double(width)),
            "height": .number(Double(height)),
            "isMain": .bool(isMain),
            "bounds": .object([
                "x": .number(bounds.origin.x),
                "y": .number(bounds.origin.y),
                "width": .number(bounds.size.width),
                "height": .number(bounds.size.height),
            ]),
        ])
    }
}

/// Pure helpers for privacy blocklist matching, display targeting, and lightweight frame hashing.
enum LiveCapturePolicy {
    /// Default privacy-sensitive bundle prefixes excluded from CUA Live screen streams.
    static let defaultBlockedBundleIDs: Set<String> = [
        "com.agilebits.onepassword7",
        "com.1password.1password",
        "com.bitwarden.desktop",
        "com.apple.keychainaccess",
        "com.apple.Passwords",
        "org.keepassxc.keepassxc",
    ]

    /// Normalize user-provided bundle IDs / app names merged with default password-manager exclusions.
    static func mergedBlocklist(_ extra: [String]) -> Set<String> {
        var result = Set(defaultBlockedBundleIDs.map { $0.lowercased() })
        for item in extra {
            let trimmed = item.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            if !trimmed.isEmpty { result.insert(trimmed) }
        }
        return result
    }

    /// Whether a window's owner bundle identifier or application name is matched by the privacy blocklist.
    static func isBlocked(bundleID: String?, applicationName: String?, blocklist: Set<String>) -> Bool {
        if let bundle = bundleID?.lowercased(), blocklist.contains(bundle) { return true }
        if let name = applicationName?.lowercased(), blocklist.contains(name) { return true }
        return false
    }

    /// Select the display containing `point`, falling back to the main display or first available entry.
    static func selectDisplay(containing point: CGPoint, in displays: [LiveDisplayInfo]) -> LiveDisplayInfo? {
        if let hit = displays.first(where: { $0.bounds.contains(point) }) { return hit }
        return displays.first(where: { $0.isMain }) ?? displays.first
    }

    /// Compute a fast FNV-1a 64-bit sample digest over encoded bytes to detect no-op visual changes.
    static func sampleDigest(_ data: Data) -> UInt64 {
        var hash: UInt64 = 0xcbf29ce484222325
        let strideStep = max(1, data.count / 256)
        data.withUnsafeBytes { raw in
            let bytes = raw.bindMemory(to: UInt8.self)
            var index = 0
            while index < bytes.count {
                hash ^= UInt64(bytes[index])
                hash = hash &* 0x100000001b3
                index += strideStep
            }
        }
        return hash
    }

    /// Enumerate online displays using CoreGraphics bounds (top-left global point coordinates).
    static func onlineDisplays() -> [LiveDisplayInfo] {
        var count: UInt32 = 0
        guard CGGetOnlineDisplayList(0, nil, &count) == .success, count > 0 else { return [] }
        var ids = [CGDirectDisplayID](repeating: 0, count: Int(count))
        guard CGGetOnlineDisplayList(count, &ids, &count) == .success else { return [] }
        let mainID = CGMainDisplayID()
        return ids.prefix(Int(count)).map { id in
            let bounds = CGDisplayBounds(id)
            return LiveDisplayInfo(
                displayID: id,
                width: CGDisplayPixelsWide(id),
                height: CGDisplayPixelsHigh(id),
                bounds: bounds,
                isMain: id == mainID
            )
        }
    }
}

/// Manages one live `SCStream` per active CUA Live session, keeping only the latest JPEG frame in memory.
final class LiveHotFrameCapture: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private let sampleQueue = DispatchQueue(label: "dsh.cua.live-capture", qos: .userInteractive)
    private var stream: SCStream?
    private var latest: LiveFrame?
    private var sequence: UInt64 = 0
    private var activeDisplay: LiveDisplayInfo?
    private var blocklist: Set<String> = LiveCapturePolicy.mergedBlocklist([])
    private var maxDimension: Int = 1440
    private var jpegQuality: CGFloat = 0.72
    private var excludedWindowCount: Int = 0
    private var lastError: String?

    var isRunning: Bool { lock.withLock { stream != nil } }

    func currentDisplay() -> LiveDisplayInfo? { lock.withLock { activeDisplay } }

    func currentExcludedCount() -> Int { lock.withLock { excludedWindowCount } }

    func latestFrame() -> LiveFrame? { lock.withLock { latest } }

    /// Start or switch the continuous `SCStream` for `displayID` while excluding privacy-blocked windows.
    func start(
        displayID: UInt32?,
        blockedApps: [String],
        maxDimension: Int = 1440,
        fps: Int = 4,
        jpegQuality: Double = 0.72
    ) async throws -> (display: LiveDisplayInfo, excludedWindows: Int) {
        try NativePlatform.requireScreenRecording()
        await stop()

        let displays = LiveCapturePolicy.onlineDisplays()
        guard !displays.isEmpty else {
            throw NativeFailure(code: "DISPLAY_UNAVAILABLE", message: "No active macOS display was found for live capture")
        }
        let chosen: LiveDisplayInfo
        if let requested = displayID {
            guard let matched = displays.first(where: { $0.displayID == requested }) else {
                throw NativeFailure(code: "DISPLAY_UNAVAILABLE", message: "Display \(requested) is not online")
            }
            chosen = matched
        } else {
            let cursor = CGEvent(source: nil)?.location ?? .zero
            guard let picked = LiveCapturePolicy.selectDisplay(containing: cursor, in: displays) else {
                throw NativeFailure(code: "DISPLAY_UNAVAILABLE", message: "Could not resolve an active display")
            }
            chosen = picked
        }

        let merged = LiveCapturePolicy.mergedBlocklist(blockedApps)
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let scDisplay = content.displays.first(where: { $0.displayID == chosen.displayID }) else {
            throw NativeFailure(code: "DISPLAY_UNAVAILABLE", message: "ScreenCaptureKit could not resolve display \(chosen.displayID)")
        }
        let excluded = content.windows.filter { window in
            LiveCapturePolicy.isBlocked(
                bundleID: window.owningApplication?.bundleIdentifier,
                applicationName: window.owningApplication?.applicationName,
                blocklist: merged
            )
        }
        let filter = SCContentFilter(display: scDisplay, excludingWindows: excluded)
        let clampedDim = max(640, min(2560, maxDimension))
        let scale = min(1.0, Double(clampedDim) / Double(max(1, max(scDisplay.width, scDisplay.height))))
        let targetWidth = max(2, Int((Double(scDisplay.width) * scale).rounded()) & ~1)
        let targetHeight = max(2, Int((Double(scDisplay.height) * scale).rounded()) & ~1)

        let config = SCStreamConfiguration()
        config.width = targetWidth
        config.height = targetHeight
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.showsCursor = true
        config.queueDepth = 2
        let clampedFps = max(1, min(15, fps))
        config.minimumFrameInterval = CMTime(value: 1, timescale: CMTimeScale(clampedFps))

        let scStream = SCStream(filter: filter, configuration: config, delegate: self)
        try scStream.addStreamOutput(self, type: .screen, sampleHandlerQueue: sampleQueue)

        lock.withLock {
            self.blocklist = merged
            self.maxDimension = clampedDim
            self.jpegQuality = CGFloat(max(0.3, min(0.95, jpegQuality)))
            self.activeDisplay = chosen
            self.excludedWindowCount = excluded.count
            self.latest = nil
            self.lastError = nil
            self.stream = scStream
        }

        try await scStream.startCapture()
        return (chosen, excluded.count)
    }

    /// Stop the stream and release the retained in-memory frame immediately so no pixels linger.
    func stop() async {
        let running: SCStream? = lock.withLock {
            let current = stream
            stream = nil
            latest = nil
            activeDisplay = nil
            excludedWindowCount = 0
            return current
        }
        guard let running else { return }
        try? await running.stopCapture()
    }

    /// Return the freshest in-memory frame, waiting briefly for the first sample right after stream start.
    func readHotFrame(waitMs: Int = 500) async throws -> LiveFrame {
        if let frame = latestFrame() { return frame }
        let deadline = Date().addingTimeInterval(Double(max(50, min(5000, waitMs))) / 1000.0)
        while Date() < deadline {
            if let frame = latestFrame() { return frame }
            try await Task.sleep(for: .milliseconds(25))
        }
        let reason = lock.withLock { lastError }
        throw NativeFailure(code: "CAPTURE_UNAVAILABLE", message: reason ?? "No live display frame has arrived yet")
    }

    func stream(_ stream: SCStream, didStopWithError error: any Error) {
        lock.withLock {
            self.lastError = error.localizedDescription
            if self.stream === stream { self.stream = nil }
        }
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, sampleBuffer.isValid,
              let imageBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let (display, quality) = lock.withLock { (activeDisplay, jpegQuality) }
        guard let display else { return }
        guard let encoded = Self.encodeJPEG(pixelBuffer: imageBuffer, quality: quality) else { return }
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        let digest = LiveCapturePolicy.sampleDigest(encoded.data)
        lock.withLock {
            guard self.stream === stream else { return }
            sequence &+= 1
            latest = LiveFrame(
                sequence: sequence,
                capturedAtMs: nowMs,
                displayID: display.displayID,
                pixelWidth: encoded.width,
                pixelHeight: encoded.height,
                pointBounds: display.bounds,
                jpegData: encoded.data,
                digest: digest
            )
        }
    }

    private static func encodeJPEG(pixelBuffer: CVPixelBuffer, quality: CGFloat) -> (data: Data, width: Int, height: Int)? {
        CVPixelBufferLockBaseAddress(pixelBuffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(pixelBuffer, .readOnly) }
        let width = CVPixelBufferGetWidth(pixelBuffer)
        let height = CVPixelBufferGetHeight(pixelBuffer)
        let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
        guard width > 0, height > 0, let base = CVPixelBufferGetBaseAddress(pixelBuffer) else { return nil }
        let colorSpace = CGColorSpaceCreateDeviceRGB()
        let bitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue
        guard let context = CGContext(
            data: base,
            width: width,
            height: height,
            bitsPerComponent: 8,
            bytesPerRow: bytesPerRow,
            space: colorSpace,
            bitmapInfo: bitmapInfo
        ), let cgImage = context.makeImage() else { return nil }
        let mutable = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(mutable, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        let options: [CFString: Any] = [kCGImageDestinationLossyCompressionQuality: quality]
        CGImageDestinationAddImage(dest, cgImage, options as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return nil }
        return (mutable as Data, width, height)
    }
}
