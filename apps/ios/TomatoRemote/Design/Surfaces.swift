//
//  Surfaces.swift
//  Tomato Remote
//
//  The app's hand-curated visual layer, ported 1:1 from the approved concept
//  demo (concept-demo/番茄调度台.html): punk bright-red on carbon, tech gradients,
//  white-on-red filled surfaces, neon semantic accents, 14/9 radii and red glow.
//  `Tokens.swift` stays generated; this file is the demo-standard override that
//  every primitive / pattern / screen reads.
//

import SwiftUI

/// Solid hairlines and dividers (demo --line / --rail).
enum TomatoLine {
    static let hairline = tomatoDynamic(
        light: Color(.sRGB, red: 0xE3 / 255, green: 0xE6 / 255, blue: 0xEA / 255, opacity: 1),
        dark: Color(.sRGB, red: 0x26 / 255, green: 0x2A / 255, blue: 0x31 / 255, opacity: 1)
    )
    static let strong = tomatoDynamic(
        light: Color(.sRGB, red: 0xD5 / 255, green: 0xD9 / 255, blue: 0xDE / 255, opacity: 1),
        dark: Color(.sRGB, red: 0x33 / 255, green: 0x38 / 255, blue: 0x42 / 255, opacity: 1)
    )
    static let brandSoft = tomatoDynamic(
        light: Color(.sRGB, red: 0xFF / 255, green: 0xB3 / 255, blue: 0xAC / 255, opacity: 1),
        dark: Color(.sRGB, red: 0x6E / 255, green: 0x14 / 255, blue: 0x14 / 255, opacity: 1)
    )
}

/// Carbon / cool-grey surface ladder (demo --paper / --card).
enum TomatoSurface {
    static let page = tomatoDynamic(
        light: Color(.sRGB, red: 0xF4 / 255, green: 0xF5 / 255, blue: 0xF7 / 255, opacity: 1),
        dark: Color(.sRGB, red: 0x0A / 255, green: 0x0B / 255, blue: 0x0E / 255, opacity: 1)
    )
    static let card = tomatoDynamic(
        light: Color(.sRGB, red: 1, green: 1, blue: 1, opacity: 1),
        dark: Color(.sRGB, red: 0x14 / 255, green: 0x16 / 255, blue: 0x1B / 255, opacity: 1)
    )
    static let variant = tomatoDynamic(
        light: Color(.sRGB, red: 0xF4 / 255, green: 0xF5 / 255, blue: 0xF7 / 255, opacity: 1),
        dark: Color(.sRGB, red: 0x1B / 255, green: 0x1E / 255, blue: 0x24 / 255, opacity: 1)
    )
    static let subtle = tomatoDynamic(
        light: Color(.sRGB, red: 0xF4 / 255, green: 0xF5 / 255, blue: 0xF7 / 255, opacity: 1),
        dark: Color(.sRGB, red: 0x17 / 255, green: 0x1A / 255, blue: 0x20 / 255, opacity: 1)
    )
    static let scrim = tomatoDynamic(
        light: Color.black.opacity(0.45),
        dark: Color.black.opacity(0.6)
    )
    /// Code / diagram well: near-black in both appearances (demo --code).
    static let code = tomatoDynamic(
        light: Color(.sRGB, red: 0x10 / 255, green: 0x12 / 255, blue: 0x16 / 255, opacity: 1),
        dark: Color(.sRGB, red: 0x0D / 255, green: 0x0F / 255, blue: 0x13 / 255, opacity: 1)
    )
}

/// Ink ladder (demo --ink / --mute / --faint).
enum TomatoInk {
    static let primary = tomatoDynamic(
        light: Color(.sRGB, red: 0x14 / 255, green: 0x16 / 255, blue: 0x1A / 255, opacity: 1),
        dark: Color(.sRGB, red: 0xF2 / 255, green: 0xF4 / 255, blue: 0xF7 / 255, opacity: 1)
    )
    static let secondary = tomatoDynamic(
        light: Color(.sRGB, red: 0x5C / 255, green: 0x64 / 255, blue: 0x70 / 255, opacity: 1),
        dark: Color(.sRGB, red: 0x9A / 255, green: 0xA3 / 255, blue: 0xAF / 255, opacity: 1)
    )
    static let tertiary = tomatoDynamic(
        light: Color(.sRGB, red: 0x98 / 255, green: 0xA0 / 255, blue: 0xAC / 255, opacity: 1),
        dark: Color(.sRGB, red: 0x6B / 255, green: 0x74 / 255, blue: 0x80 / 255, opacity: 1)
    )
    /// Text on any filled red surface: always white (demo rule).
    static let onRed = Color.white
    /// Code well text (demo --code-ink).
    static let code = Color(.sRGB, red: 0xE6 / 255, green: 0xE9 / 255, blue: 0xEE / 255, opacity: 1)
    /// Code-bar label (demo --code-bar #8B93A0). Additive per spec §7.1; no
    /// existing token changes meaning.
    static let codeBar = Color(.sRGB, red: 0x8B / 255, green: 0x93 / 255, blue: 0xA0 / 255, opacity: 1)
    /// Transcript user-bubble text: ink in light, white in dark (spec §0.1
    /// final ruling). The wash fill + wash-line outline live on the bubble.
    static let userBubble = tomatoDynamic(
        light: Color(.sRGB, red: 0x14 / 255, green: 0x16 / 255, blue: 0x1A / 255, opacity: 1),
        dark: Color.white
    )
}

/// Container / on-container pairs, demo semantic colours. Red surfaces carry
/// white text; neon green / amber surfaces carry dark text for contrast.
enum TomatoContainer {
    struct Pair: Sendable {
        let fill: Color
        let label: Color
    }

    static let primary = Pair(
        fill: tomatoDynamic(
            light: Color(.sRGB, red: 0xFF / 255, green: 0xE7 / 255, blue: 0xE4 / 255, opacity: 1),
            dark: Color(.sRGB, red: 0x3A / 255, green: 0x0D / 255, blue: 0x0D / 255, opacity: 1)
        ),
        label: tomatoDynamic(
            light: Color(.sRGB, red: 0xD4 / 255, green: 0x00 / 255, blue: 0x00 / 255, opacity: 1),
            dark: Color(.sRGB, red: 0xFF / 255, green: 0x6B / 255, blue: 0x5E / 255, opacity: 1)
        )
    )

    static let success = Pair(
        fill: tomatoDynamic(
            light: Color(.sRGB, red: 0xE2 / 255, green: 0xF8 / 255, blue: 0xE9 / 255, opacity: 1),
            dark: Color(.sRGB, red: 0x06 / 255, green: 0x2B / 255, blue: 0x16 / 255, opacity: 1)
        ),
        label: tomatoDynamic(
            light: Color(.sRGB, red: 0x00 / 255, green: 0xA6 / 255, blue: 0x51 / 255, opacity: 1),
            dark: Color(.sRGB, red: 0x3D / 255, green: 0xFF / 255, blue: 0x8C / 255, opacity: 1)
        )
    )

    static let warning = Pair(
        fill: tomatoDynamic(
            light: Color(.sRGB, red: 0xFF / 255, green: 0xF6 / 255, blue: 0xD6 / 255, opacity: 1),
            dark: Color(.sRGB, red: 0x33 / 255, green: 0x2B / 255, blue: 0x00 / 255, opacity: 1)
        ),
        label: tomatoDynamic(
            light: Color(.sRGB, red: 0xA9 / 255, green: 0x7B / 255, blue: 0x00 / 255, opacity: 1),
            dark: Color(.sRGB, red: 0xFF / 255, green: 0xD6 / 255, blue: 0x0A / 255, opacity: 1)
        )
    )

    /// Demo has no blue: informational notices ride the brand red wash.
    static let info = Pair(fill: primary.fill, label: primary.label)

    static let error = Pair(fill: primary.fill, label: primary.label)

    static let neutral = Pair(
        fill: tomatoDynamic(
            light: Color(.sRGB, red: 0xF4 / 255, green: 0xF5 / 255, blue: 0xF7 / 255, opacity: 1),
            dark: Color(.sRGB, red: 0x1B / 255, green: 0x1E / 255, blue: 0x24 / 255, opacity: 1)
        ),
        label: tomatoDynamic(
            light: Color(.sRGB, red: 0x5C / 255, green: 0x64 / 255, blue: 0x70 / 255, opacity: 1),
            dark: Color(.sRGB, red: 0x9A / 255, green: 0xA3 / 255, blue: 0xAF / 255, opacity: 1)
        )
    )
}

/// Demo radius scale: cards 14, small controls 9.
enum TomatoCorner {
    static let chip: CGFloat = 9
    static let control: CGFloat = 14
    static let card: CGFloat = 14
    static let hero: CGFloat = 14
}

/// Shadows: quiet neutral lift for cards, neon red glow for brand surfaces.
enum TomatoShadow {
    static let flat = (
        color: Color(.sRGB, red: 20 / 255, green: 22 / 255, blue: 26 / 255, opacity: 0.05),
        radius: CGFloat(2),
        y: CGFloat(1)
    )
    static let raised = (
        color: Color(.sRGB, red: 20 / 255, green: 22 / 255, blue: 26 / 255, opacity: 0.08),
        radius: CGFloat(12),
        y: CGFloat(4)
    )
    static let floating = (
        color: Color(.sRGB, red: 20 / 255, green: 22 / 255, blue: 26 / 255, opacity: 0.12),
        radius: CGFloat(20),
        y: CGFloat(8)
    )
    static let glow = (color: Color(.sRGB, red: 1, green: 30 / 255, blue: 30 / 255, opacity: 0.35), radius: CGFloat(18), y: CGFloat(6))
}

/// The punk bright-red brand (demo --tomato / --tomato-deep).
enum TomatoBrand {
    static let solid = tomatoDynamic(
        light: Color(.sRGB, red: 0xFF / 255, green: 0x24 / 255, blue: 0x18 / 255, opacity: 1),
        dark: Color(.sRGB, red: 0xFF / 255, green: 0x3B / 255, blue: 0x30 / 255, opacity: 1)
    )
    static let deep = tomatoDynamic(
        light: Color(.sRGB, red: 0xD4 / 255, green: 0x00 / 255, blue: 0x00 / 255, opacity: 1),
        dark: Color(.sRGB, red: 0xFF / 255, green: 0x6B / 255, blue: 0x5E / 255, opacity: 1)
    )
    static let soft = tomatoDynamic(
        light: Color(.sRGB, red: 0xFF / 255, green: 0xE7 / 255, blue: 0xE4 / 255, opacity: 1),
        dark: Color(.sRGB, red: 0x3A / 255, green: 0x0D / 255, blue: 0x0D / 255, opacity: 1)
    )
    static let softBorder = TomatoLine.brandSoft
}

/// Tech gradients (demo --grad / --user-grad / --wash). Filled red surfaces use
/// these and always carry white text; the soft wash backs candidate / hero panels.
enum TomatoGradient {
    static var signature: LinearGradient {
        LinearGradient(
            colors: tomatoDynamicColors(
                light: [0xF4503C, 0xE02412, 0xC00D0D, 0x9E0000],
                dark: [0xD93A2B, 0xC21807, 0xA00000, 0x7E0000]
            ),
            startPoint: .topLeading, endPoint: .bottomTrailing
        )
    }

    static var user: LinearGradient {
        LinearGradient(
            colors: tomatoDynamicColors(
                light: [0xE02412, 0xC00000, 0x9E0000],
                dark: [0xD22A12, 0xB00000, 0x8A0000]
            ),
            startPoint: .topLeading, endPoint: .bottomTrailing
        )
    }

    static var softWash: LinearGradient {
        LinearGradient(
            colors: tomatoDynamicColors(
                light: [0xFFE7E4, 0xFFD3CE, 0xFFE0DA],
                dark: [0x3A0D0D, 0x2A0808, 0x330B0B]
            ),
            startPoint: .topLeading, endPoint: .bottomTrailing
        )
    }

    /// Vertical brand spine used on hero / candidate panels.
    static var spine: LinearGradient {
        LinearGradient(colors: [TomatoBrand.solid, TomatoBrand.deep.opacity(0.2)], startPoint: .top, endPoint: .bottom)
    }
}

private func tomatoDynamicColors(light: [UInt], dark: [UInt]) -> [Color] {
    // Resolve per-appearance by pairing each stop; SwiftUI LinearGradient cannot
    // hold dynamic colors, so build two gradients' stops via UIColor traits.
    zip(light, dark).map { l, d in
        Color(uiColor: UIColor { traits in
            RenderProbe.count("UIColor.dynamicGradient")
            return traits.userInterfaceStyle == .dark ? UIColor(hex: d) : UIColor(hex: l)
        })
    }
}

private extension UIColor {
    convenience init(hex: UInt) {
        self.init(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: 1
        )
    }
}

/// Resolve one token to the appearance the system currently asks for.
private func tomatoDynamic(light: Color, dark: Color) -> Color {
    Color(uiColor: UIColor { traits in
        RenderProbe.count("UIColor.dynamicSurface")
        return traits.userInterfaceStyle == .dark ? UIColor(dark) : UIColor(light)
    })
}
