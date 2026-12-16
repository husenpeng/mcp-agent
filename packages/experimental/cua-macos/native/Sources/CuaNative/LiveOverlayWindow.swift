// Non-activating click-through NSWindow overlay for CUA Live annotations and compact floating control bar.
import AppKit
import CoreGraphics
import Foundation

/// One geometric annotation drawn over the active display during CUA Live.
struct LiveOverlayShape: Sendable, Equatable {
    enum Kind: String, Sendable {
        case circle
        case rect
        case arrow
        case label
    }
    let kind: Kind
    let x: Double
    let y: Double
    let width: Double
    let height: Double
    let toX: Double?
    let toY: Double?
    let text: String?
    let colorHex: String

    static func parse(_ raw: JSONValue) throws -> LiveOverlayShape {
        guard let obj = raw.object,
              let kindText = obj["kind"]?.string,
              let kind = Kind(rawValue: kindText),
              let x = obj["x"]?.number, x.isFinite,
              let y = obj["y"]?.number, y.isFinite else {
            throw RequestParameters.invalid("Overlay shape requires valid kind, x, and y")
        }
        return LiveOverlayShape(
            kind: kind,
            x: x,
            y: y,
            width: obj["width"]?.number ?? 44,
            height: obj["height"]?.number ?? 44,
            toX: obj["toX"]?.number,
            toY: obj["toY"]?.number,
            text: obj["text"]?.string,
            colorHex: obj["color"]?.string ?? "#E04F33"
        )
    }
}

/// Interactive event emitted from the floating control bar back to `@tomato/cua-live`.
enum LiveOverlayBarAction: Sendable {
    case stop
    case toggleMute
    case switchDisplay
    case setSpeed(Double)
    case submitText(String)
    case confirmDecision(approved: Bool, token: String)
}

private final class AnnotationCanvasView: NSView {
    var shapes: [LiveOverlayShape] = [] { didSet { needsDisplay = true } }
    var captionText: String? { didSet { needsDisplay = true } }

    override var isFlipped: Bool { true }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.clear.setFill()
        dirtyRect.fill()
        for shape in shapes {
            let color = Self.color(hex: shape.colorHex)
            color.setStroke()
            switch shape.kind {
            case .circle:
                let rect = NSRect(x: shape.x - shape.width / 2, y: shape.y - shape.height / 2, width: shape.width, height: shape.height)
                let path = NSBezierPath(ovalIn: rect)
                path.lineWidth = 3.0
                path.stroke()
            case .rect:
                let rect = NSRect(x: shape.x, y: shape.y, width: shape.width, height: shape.height)
                let path = NSBezierPath(roundedRect: rect, xRadius: 8, yRadius: 8)
                path.lineWidth = 3.0
                color.withAlphaComponent(0.12).setFill()
                path.fill()
                path.stroke()
            case .arrow:
                let end = NSPoint(x: shape.toX ?? (shape.x + 60), y: shape.toY ?? shape.y)
                let path = NSBezierPath()
                path.move(to: NSPoint(x: shape.x, y: shape.y))
                path.line(to: end)
                path.lineWidth = 3.0
                path.stroke()
            case .label:
                if let text = shape.text, !text.isEmpty {
                    drawBadge(text: text, at: NSPoint(x: shape.x, y: shape.y), accent: color)
                }
            }
            if shape.kind != .label, let text = shape.text, !text.isEmpty {
                drawBadge(text: text, at: NSPoint(x: shape.x, y: max(8, shape.y - 28)), accent: color)
            }
        }
        if let captionText, !captionText.isEmpty {
            drawBadge(text: captionText, at: NSPoint(x: 24, y: 24), accent: Self.color(hex: "#0F172A"))
        }
    }

    private func drawBadge(text: String, at point: NSPoint, accent: NSColor) {
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 13, weight: .semibold),
            .foregroundColor: NSColor.white,
        ]
        let attributed = NSAttributedString(string: text, attributes: attrs)
        let size = attributed.size()
        let rect = NSRect(x: point.x, y: point.y, width: size.width + 18, height: size.height + 10)
        let bg = NSBezierPath(roundedRect: rect, xRadius: 7, yRadius: 7)
        accent.withAlphaComponent(0.92).setFill()
        bg.fill()
        attributed.draw(at: NSPoint(x: rect.minX + 9, y: rect.minY + 5))
    }

    private static func color(hex: String) -> NSColor {
        let cleaned = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        guard cleaned.count == 6, let rgb = UInt32(cleaned, radix: 16) else { return NSColor.systemRed }
        return NSColor(
            calibratedRed: CGFloat((rgb >> 16) & 0xFF) / 255.0,
            green: CGFloat((rgb >> 8) & 0xFF) / 255.0,
            blue: CGFloat(rgb & 0xFF) / 255.0,
            alpha: 1.0
        )
    }
}

/// Manages the click-through annotation window and compact floating bar on the active display.
@MainActor final class LiveOverlayController: NSObject, NSTextFieldDelegate {
    private var annotationWindow: NSPanel?
    private var canvasView: AnnotationCanvasView?
    private var barWindow: NSPanel?
    private var statusLabel: NSTextField?
    private var modelBadgeLabel: NSTextField?
    private var inputField: NSTextField?
    private var confirmPanel: NSStackView?
    private var confirmLabel: NSTextField?
    private var pendingConfirmToken: String?
    private var clearTimer: Timer?
    private var onAction: (@Sendable (LiveOverlayBarAction) -> Void)?

    var isVisible: Bool { annotationWindow != nil || barWindow != nil }

    func show(on display: LiveDisplayInfo, status: String, modelBadge: String, onAction: @escaping @Sendable (LiveOverlayBarAction) -> Void) {
        self.onAction = onAction
        let screenFrame = Self.appKitFrame(for: display)

        if annotationWindow == nil {
            let panel = NSPanel(
                contentRect: screenFrame,
                styleMask: [.borderless, .nonactivatingPanel],
                backing: .buffered,
                defer: false
            )
            panel.level = .screenSaver
            panel.isOpaque = false
            panel.backgroundColor = .clear
            panel.ignoresMouseEvents = true
            panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
            panel.isReleasedWhenClosed = false
            let canvas = AnnotationCanvasView(frame: NSRect(origin: .zero, size: screenFrame.size))
            panel.contentView = canvas
            annotationWindow = panel
            canvasView = canvas
        } else {
            annotationWindow?.setFrame(screenFrame, display: true)
            canvasView?.frame = NSRect(origin: .zero, size: screenFrame.size)
        }
        annotationWindow?.orderFrontRegardless()

        if barWindow == nil {
            let width: CGFloat = 580
            let height: CGFloat = 88
            let origin = NSPoint(x: screenFrame.midX - width / 2, y: screenFrame.minY + 36)
            let bar = NSPanel(
                contentRect: NSRect(origin: origin, size: NSSize(width: width, height: height)),
                styleMask: [.borderless, .nonactivatingPanel],
                backing: .buffered,
                defer: false
            )
            bar.level = .floating
            bar.isOpaque = false
            bar.backgroundColor = NSColor(calibratedWhite: 0.08, alpha: 0.92)
            bar.hasShadow = true
            bar.isMovableByWindowBackground = true
            bar.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
            bar.isReleasedWhenClosed = false
            bar.contentView = buildBarView(size: NSSize(width: width, height: height))
            barWindow = bar
        } else if let bar = barWindow {
            let size = bar.frame.size
            bar.setFrameOrigin(NSPoint(x: screenFrame.midX - size.width / 2, y: screenFrame.minY + 36))
        }
        updateStatus(status, modelBadge: modelBadge)
        barWindow?.orderFrontRegardless()
    }

    func updateStatus(_ status: String, modelBadge: String? = nil) {
        statusLabel?.stringValue = status
        if let modelBadge { modelBadgeLabel?.stringValue = modelBadge }
    }

    func annotate(shapes: [LiveOverlayShape], text: String?, ttlMs: Int) {
        clearTimer?.invalidate()
        clearTimer = nil
        canvasView?.shapes = shapes
        canvasView?.captionText = text
        if ttlMs > 0 {
            clearTimer = Timer.scheduledTimer(withTimeInterval: Double(ttlMs) / 1000.0, repeats: false) { [weak self] _ in
                Task { @MainActor [weak self] in
                    self?.canvasView?.shapes = []
                    self?.canvasView?.captionText = nil
                }
            }
        }
    }

    func showConfirmation(token: String, message: String) {
        pendingConfirmToken = token
        confirmLabel?.stringValue = message
        confirmPanel?.isHidden = false
    }

    func clearConfirmation() {
        pendingConfirmToken = nil
        confirmPanel?.isHidden = true
    }

    func hide() {
        clearTimer?.invalidate()
        clearTimer = nil
        canvasView?.shapes = []
        canvasView?.captionText = nil
        annotationWindow?.orderOut(nil)
        barWindow?.orderOut(nil)
        pendingConfirmToken = nil
        confirmPanel?.isHidden = true
        onAction = nil
    }

    private func buildBarView(size: NSSize) -> NSView {
        let root = NSView(frame: NSRect(origin: .zero, size: size))
        root.wantsLayer = true
        root.layer?.cornerRadius = 14
        root.layer?.masksToBounds = true

        let status = NSTextField(labelWithString: "CUA Live")
        status.textColor = .white
        status.font = NSFont.systemFont(ofSize: 12.5, weight: .semibold)
        statusLabel = status

        let badge = NSTextField(labelWithString: "")
        badge.textColor = NSColor(calibratedRed: 0.78, green: 0.86, blue: 1.0, alpha: 1.0)
        badge.font = NSFont.monospacedSystemFont(ofSize: 11, weight: .medium)
        modelBadgeLabel = badge

        let muteBtn = NSButton(title: "Mute", target: self, action: #selector(handleMute))
        let screenBtn = NSButton(title: "Display", target: self, action: #selector(handleSwitchDisplay))
        let stopBtn = NSButton(title: "Stop (Esc×2)", target: self, action: #selector(handleStop))
        stopBtn.bezelColor = NSColor.systemRed

        let topRow = NSStackView(views: [status, badge, muteBtn, screenBtn, stopBtn])
        topRow.orientation = .horizontal
        topRow.spacing = 8
        topRow.edgeInsets = NSEdgeInsets(top: 8, left: 12, bottom: 4, right: 12)

        let field = NSTextField(string: "")
        field.placeholderString = "Speak or type instruction to steer CUA Live…"
        field.delegate = self
        inputField = field

        let confirmText = NSTextField(labelWithString: "")
        confirmText.textColor = NSColor.systemYellow
        confirmLabel = confirmText
        let approveBtn = NSButton(title: "Allow", target: self, action: #selector(handleApprove))
        let denyBtn = NSButton(title: "Cancel", target: self, action: #selector(handleDeny))
        let confirmRow = NSStackView(views: [confirmText, approveBtn, denyBtn])
        confirmRow.orientation = .horizontal
        confirmRow.spacing = 8
        confirmRow.isHidden = true
        confirmPanel = confirmRow

        let stack = NSStackView(views: [topRow, field, confirmRow])
        stack.orientation = .vertical
        stack.spacing = 4
        stack.frame = root.bounds
        stack.autoresizingMask = [.width, .height]
        root.addSubview(stack)
        return root
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy commandSelector: Selector) -> Bool {
        if commandSelector == #selector(NSResponder.insertNewline(_:)), let field = inputField {
            let text = field.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty {
                field.stringValue = ""
                onAction?(.submitText(text))
            }
            return true
        }
        return false
    }

    @objc private func handleStop() { onAction?(.stop) }
    @objc private func handleMute() { onAction?(.toggleMute) }
    @objc private func handleSwitchDisplay() { onAction?(.switchDisplay) }
    @objc private func handleApprove() {
        guard let token = pendingConfirmToken else { return }
        clearConfirmation()
        onAction?(.confirmDecision(approved: true, token: token))
    }
    @objc private func handleDeny() {
        guard let token = pendingConfirmToken else { return }
        clearConfirmation()
        onAction?(.confirmDecision(approved: false, token: token))
    }

    /// Convert CoreGraphics top-left display bounds to AppKit bottom-left screen coordinates.
    static func appKitFrame(for display: LiveDisplayInfo) -> NSRect {
        if let screen = NSScreen.screens.first(where: {
            ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == display.displayID
        }) {
            return screen.frame
        }
        let mainHeight = CGDisplayBounds(CGMainDisplayID()).height
        return NSRect(
            x: display.bounds.origin.x,
            y: mainHeight - display.bounds.origin.y - display.bounds.height,
            width: display.bounds.width,
            height: display.bounds.height
        )
    }
}
