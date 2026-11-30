//
//  FailedTurnTests.swift
//  TomatoRemoteUITests
//
//  A turn that ends in an error reaches the phone as an ordinary `turn/end`
//  whose reason says so. The conversation must settle on that frame alone:
//  while the list still reports the Session as running, nothing else can.
//
//  Run `failed-turn-fixture.mjs` and name it in TOMATO_UITEST_HOST_FAILED_TURN;
//  without it the test skips.
//

import XCTest

final class FailedTurnTests: XCTestCase {
    /// The Turn's own line carries the failure: the fixture's rate limit.
    private let failed = NSPredicate(format: "label CONTAINS '运行失败'")

    private func launch() throws -> XCUIApplication {
        guard let host = ProcessInfo.processInfo.environment["TOMATO_UITEST_HOST_FAILED_TURN"],
              !host.isEmpty
        else {
            throw XCTSkip("TOMATO_UITEST_HOST_FAILED_TURN is not set")
        }
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK",
            "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_PREVIEW_PAIRING", host,
            "-TOMATO_CHAT_FIXTURE", "session-failed-turn",
            "-TOMATO_OPEN_URL", "tomato://sessions",
        ]
        app.launch()
        return app
    }

    /// The failed turn ends by its own `turn/end`: the composer offers Send
    /// again and the status line names the failure.
    func testFailedTurnEndsAndIsNamed() throws {
        let app = try launch()

        let named = app.descendants(matching: .any)
            .matching(identifier: "chat.turn.line")
            .matching(failed)
            .firstMatch
        XCTAssertTrue(named.waitForExistence(timeout: 30), "the failed Turn's line never named the failure")
        XCTAssertTrue(app.buttons["composer.send"].exists, "the composer does not offer Send for a turn that already ended")
        XCTAssertFalse(app.buttons["composer.stop"].exists, "the composer still offers Stop for a turn that already ended")
    }
}
