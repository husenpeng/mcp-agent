//
//  KeyboardInset.swift
//  Tomato Remote
//
//  The band of the window the software keyboard covers, for the screens that
//  place their own bottom bar instead of taking the system's avoidance.
//

import SwiftUI
import UIKit

/// Measurements for a screen that keeps its own bottom bar above the keyboard.
///
/// SwiftUI's avoidance moves the layout of a focused screen, but a conversation
/// pushed inside the tab's navigation stack does not receive it: its dock stayed
/// at the window's bottom edge with the keyboard over it. These functions turn
/// the keyboard's own end frame into the padding that dock needs.
enum KeyboardInset {
    /// Padding that lifts a bottom-anchored bar to the keyboard's top edge.
    ///
    /// The bar already rests on the window's bottom safe area, so only the part
    /// of the covered band below that clearance is added; a keyboard that stays
    /// inside the clearance adds nothing.
    /// - Parameters:
    ///   - keyboardFrame: the keyboard's end frame, in screen coordinates.
    ///   - windowFrame: the app window's frame, in screen coordinates.
    ///   - safeBottom: the window's bottom safe-area inset.
    /// - Returns: the padding in points, never negative.
    static func dockPadding(keyboardFrame: CGRect, windowFrame: CGRect, safeBottom: CGFloat) -> CGFloat {
        max(0, windowFrame.maxY - keyboardFrame.minY - safeBottom)
    }

    /// The keyboard's end frame carried by a keyboard notification.
    /// - Parameter note: a keyboard notification.
    /// - Returns: its end frame, or nil when the notification carries none.
    static func frame(from note: Notification) -> CGRect? {
        note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect
    }

    /// The system's own duration for one keyboard change.
    /// - Parameter note: a keyboard notification.
    /// - Returns: an animation the dock can travel with.
    static func animation(from note: Notification) -> Animation {
        let duration = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25
        return .easeOut(duration: duration)
    }
}
