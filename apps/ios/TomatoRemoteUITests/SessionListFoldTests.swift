//
//  SessionListFoldTests.swift
//  TomatoRemoteUITests
//
//  A turn a Host announces while the list is open moves one row into the
//  running group and returns it to its folder when the turn ends. The run needs
//  a Host that forwards `api-session/status` for a finished row with a unique
//  title; it skips without one, because nothing outside the Host can start a
//  turn on a row the fixture already lists.
//

import XCTest

final class SessionListFoldTests: XCTestCase {
    /// Title of the row the Host is expected to start a turn on.
    private static let foldedTitle = "整理本周发布说明"

    private func launch() throws -> XCUIApplication {
        guard let host = ProcessInfo.processInfo.environment["TOMATO_UITEST_HOST"], !host.isEmpty else {
            throw XCTSkip("TOMATO_UITEST_HOST is not set")
        }
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK", "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_PREVIEW_PAIRING", host,
            "-TOMATO_OPEN_URL", "tomato://sessions",
            "-sessions.collapsedFolders", "[]",
        ]
        app.launch()
        return app
    }

    private func attach(_ app: XCUIApplication, _ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    /// One row moves into the running group and back into its folder.
    func testAnnouncedTurnMovesItsRowInPlace() throws {
        let app = try launch()
        let row = app.buttons.matching(
            NSPredicate(format: "identifier BEGINSWITH %@", "session.row.")
        ).matching(NSPredicate(format: "label CONTAINS %@", Self.foldedTitle)).firstMatch
        guard row.waitForExistence(timeout: 20) else {
            throw XCTSkip("the test Host does not list a row the run can follow")
        }
        attach(app, "推进前：行在文件夹里")

        // A row executing a turn draws the running pill as part of its label.
        let running = app.buttons.matching(
            NSPredicate(format: "identifier BEGINSWITH %@ AND label CONTAINS %@", "session.row.", "进行中")
        ).matching(NSPredicate(format: "label CONTAINS %@", Self.foldedTitle)).firstMatch
        XCTAssertTrue(
            running.waitForExistence(timeout: 25),
            "the announced turn did not move its row into the running group"
        )
        attach(app, "推进后：行在运行中")

        // The turn ends: the row returns to its folder.
        XCTAssertTrue(
            running.waitForNonExistence(timeout: 25),
            "the finished row stayed in the running group"
        )
        XCTAssertTrue(row.waitForExistence(timeout: 10), "the finished row did not return to its folder")
        attach(app, "结束后：行回到文件夹")
    }
}
