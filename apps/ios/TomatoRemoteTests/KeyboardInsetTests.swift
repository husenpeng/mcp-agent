//
//  KeyboardInsetTests.swift
//  TomatoRemoteTests
//
//  The dock's clearance is the keyboard's own band over the window, minus the
//  bottom inset the layout already keeps clear.
//

import UIKit
import XCTest

@testable import TomatoRemote

final class KeyboardInsetTests: XCTestCase {
    /// An 874 pt phone window with a 34 pt home indicator, and a keyboard that
    /// covers 300 pt of it.
    func testDockPaddingAddsOnlyTheKeyboardBeyondTheSafeArea() {
        let padding = KeyboardInset.dockPadding(
            keyboardFrame: CGRect(x: 0, y: 574, width: 402, height: 300),
            windowFrame: CGRect(x: 0, y: 0, width: 402, height: 874),
            safeBottom: 34
        )
        XCTAssertEqual(padding, 266, accuracy: 0.5)
    }

    /// A keyboard put away reports a frame below the window; nothing is added.
    func testDockPaddingIsZeroForAKeyboardBelowTheWindow() {
        let padding = KeyboardInset.dockPadding(
            keyboardFrame: CGRect(x: 0, y: 891, width: 402, height: 233),
            windowFrame: CGRect(x: 0, y: 0, width: 402, height: 874),
            safeBottom: 34
        )
        XCTAssertEqual(padding, 0)
    }

    /// A keyboard that stays inside the home-indicator band covers nothing the
    /// dock needs to clear.
    func testDockPaddingIsZeroWhenTheKeyboardOnlyCoversTheSafeArea() {
        let padding = KeyboardInset.dockPadding(
            keyboardFrame: CGRect(x: 0, y: 850, width: 402, height: 24),
            windowFrame: CGRect(x: 0, y: 0, width: 402, height: 874),
            safeBottom: 34
        )
        XCTAssertEqual(padding, 0)
    }

    /// A window with no home indicator, such as an iPad pane, clears the whole
    /// covered band.
    func testDockPaddingClearsTheWholeBandOnAWindowWithoutABottomInset() {
        let padding = KeyboardInset.dockPadding(
            keyboardFrame: CGRect(x: 0, y: 600, width: 1180, height: 420),
            windowFrame: CGRect(x: 0, y: 0, width: 1180, height: 1020),
            safeBottom: 0
        )
        XCTAssertEqual(padding, 420, accuracy: 0.5)
    }

    /// The notification carries the keyboard's end frame, which is the one the
    /// dock follows rather than its starting frame.
    func testFrameComesFromTheNotificationsEndFrame() {
        let note = Notification(
            name: UIResponder.keyboardWillChangeFrameNotification,
            object: nil,
            userInfo: [UIResponder.keyboardFrameEndUserInfoKey: CGRect(x: 0, y: 600, width: 402, height: 274)]
        )
        XCTAssertEqual(KeyboardInset.frame(from: note)?.minY, 600)
    }
}
