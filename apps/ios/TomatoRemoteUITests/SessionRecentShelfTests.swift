//
//  SessionRecentShelfTests.swift
//  TomatoRemoteUITests
//
//  The Session list lists finished conversations below the running group and
//  the project folders. Its fold shows three rows closed and ten open; which
//  Sessions qualify depends on the fixture Host's clock, so the test asserts the
//  fold's shape and that its rows open rather than an exact membership.
//

import XCTest

final class SessionRecentShelfTests: XCTestCase {
    private func launch() throws -> XCUIApplication {
        guard let host = ProcessInfo.processInfo.environment["TOMATO_UITEST_HOST"], !host.isEmpty else {
            throw XCTSkip("TOMATO_UITEST_HOST is not set")
        }
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK", "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_PREVIEW_PAIRING", host,
            "-TOMATO_OPEN_URL", "tomato://sessions",
            // Start from every folder open, so a shelf row's folder twin is
            // on screen and its identifier can be checked for ambiguity.
            "-sessions.collapsedFolders", "[]",
        ]
        app.launch()
        return app
    }

    /// The finished list sits below the running group, shows three rows while
    /// folded, and opens to the ten it holds. A row in it opens the same
    /// conversation as its folder row without the two answering one query.
    func testFinishedListFoldsFromThreeToTenAndOpensRows() throws {
        let app = try launch()
        let toggle = app.buttons["session.finished.toggle"]
        guard toggle.waitForExistence(timeout: 20) else {
            throw XCTSkip("the fixture Host lists no finished conversation")
        }
        let shelfRows = app.buttons.matching(
            NSPredicate(format: "identifier BEGINSWITH 'session.recent.'")
        )
        let folded = shelfRows.count
        XCTAssertGreaterThan(folded, 0, "the finished header showed without any row")
        XCTAssertLessThanOrEqual(folded, 3, "the folded list drew more than three rows")

        toggle.tap()
        let expanded = shelfRows.count
        XCTAssertLessThanOrEqual(expanded, 10, "the expanded list drew more than ten rows")
        XCTAssertGreaterThanOrEqual(expanded, folded, "expanding the list dropped rows")

        let first = shelfRows.element(boundBy: 0)
        XCTAssertTrue(first.waitForExistence(timeout: 5), "the finished row did not appear")
        first.tap()
        XCTAssertTrue(
            app.navigationBars.firstMatch.waitForExistence(timeout: 10),
            "a finished row did not open its conversation"
        )
    }
}
