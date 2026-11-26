//
//  AgentTheme.swift
//  Tomato Remote
//
//  Visual tokens for Tomato Phone.
//
//  Tomato Phone is one of the app's own surfaces, so it reads the same Tomato
//  tokens as the Host client: one brand red, one page background, one text ramp.
//  The names stay intent-based (`accent`, `canvas`, `surface`) so the phone
//  screens do not spell token identifiers on every line.
//

import SwiftUI

/// Colors and metrics shared by every Tomato Phone screen.
enum AgentTheme {
    /// Page background behind cards and the composer.
    static let canvas = TomatoSurface.page
    /// Card and bubble surface.
    static let surface = TomatoSurface.card
    /// Secondary surface for tool cards and suggestion chips.
    static let surfaceMuted = TomatoSurface.variant
    /// Headline and body text.
    static let ink = TomatoToken.labelPrimary
    /// Supporting copy.
    static let inkSecondary = TomatoToken.labelCaption
    /// Accent used for primary actions and the user's own messages.
    static let accent = TomatoToken.brandPrimary
    /// Accent gradient end.
    static let accentSoft = TomatoToken.stateErrorSecondary
    /// Hairline border on cards.
    static let border = TomatoLine.hairline
    /// Destructive action.
    static let danger = TomatoToken.stateErrorPrimary
    /// Success status.
    static let success = TomatoToken.stateSuccessPrimary

    /// The send control keeps the existing gradient API but uses one solid brand
    /// colour, so primary actions do not become decorative red gradients.
    static var accentGradient: LinearGradient {
        LinearGradient(colors: [accent, accent], startPoint: .topLeading, endPoint: .bottomTrailing)
    }

    /// Conversation text. One step below the system body size, so a turn reads
    /// like a transcript rather than a document.
    static let messageFont = Font.subheadline
    /// What the owner types; larger than the transcript, smaller than a title.
    static let inputFont = Font.callout

    /// Card radius, sharing the Host client's card geometry.
    static let cardRadius: CGFloat = TomatoCorner.card
    /// Message bubble radius.
    static let bubbleRadius: CGFloat = TomatoCorner.control
    /// Composer and chip radius.
    static let pillRadius: CGFloat = 20

    // MARK: - Cloud demo aliases (spec §1, additive)

    /// Demo --mute: supporting copy.
    static let mute = TomatoInk.secondary
    /// Demo --faint: weak copy and icons.
    static let faint = TomatoInk.tertiary
    /// Demo --line: 1px outline and divider.
    static let line = TomatoLine.hairline
    /// Wash gradient behind the user bubble and selected option rows.
    static var washFill: LinearGradient {
        TomatoGradient.softWash
    }

    /// Wash outline.
    static let washLine = TomatoLine.brandSoft
    /// Signature red gradient for filled brand surfaces.
    static var signature: LinearGradient {
        TomatoGradient.signature
    }

    /// White text on any filled red surface.
    static let onRed = TomatoInk.onRed

    /// Agent prose: 15pt, 1.65 line height (spec §2.2 `.prose`).
    static let proseFont = Font.system(size: 15)
    /// Composer textarea: 16pt, 1.4 line height (spec §2.2).
    static let composerFont = Font.system(size: 16)
}
