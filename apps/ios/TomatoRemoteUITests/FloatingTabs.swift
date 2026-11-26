//
//  FloatingTabs.swift
//  TomatoRemoteUITests
//
//  Shared way for a test to change destination.
//
//  The tab bar is the demo's fixed bottom dock: six destinations, each carrying
//  its own `app.tab.<id>` identifier. Tests pick one through this helper so a
//  change to the control is changed in one place.
//

import XCTest

/// A destination the bottom dock can open.
enum TomatoTab: String {
    case home
    case sessions
    case phoneAgent
    case robots
    case rooms
    case account
}

extension XCUIApplication {
    /// Wait for the bottom destination dock on the current root screen.
    /// - Parameter timeout: how long the root may take to paint.
    /// - Returns: whether the dock appeared.
    @discardableResult
    func waitForTabDock(timeout: TimeInterval = 20) -> Bool {
        buttons["app.tab.home"].waitForExistence(timeout: timeout)
    }

    /// Pick one destination from the bottom dock.
    /// - Parameters:
    ///   - tab: destination to open.
    ///   - file: test file reported on failure.
    ///   - line: test line reported on failure.
    func openTab(_ tab: TomatoTab, file: StaticString = #filePath, line: UInt = #line) {
        let item = buttons["app.tab.\(tab.rawValue)"]
        XCTAssertTrue(
            item.waitForExistence(timeout: 20),
            "the bottom destination dock did not offer \(tab.rawValue)",
            file: file,
            line: line
        )
        item.tap()
    }
}
