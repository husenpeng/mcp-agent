//
//  ChatOpeningTests.swift
//  TomatoRemoteUITests
//
//  A conversation whose content never arrives says so. It used to keep its
//  skeleton on screen with no sentence and no way out, which read as a Session
//  that loads forever — and a Session created on the phone stayed empty, so no
//  Desktop ever listed it.
//

import XCTest

final class ChatOpeningTests: XCTestCase {
    /// Launch pinned to one conversation against a Host that accepts the follow
    /// stream and never answers it.
    /// - Parameter sessionId: the fixture Session to pin.
    /// - Returns: the launched application.
    private func launch(_ sessionId: String) throws -> XCUIApplication {
        guard let host = ProcessInfo.processInfo.environment["TOMATO_UITEST_HOST_SILENT"], !host.isEmpty else {
            throw XCTSkip("TOMATO_UITEST_HOST_SILENT is not set")
        }
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK", "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_PREVIEW_PAIRING", host,
            "-TOMATO_OPEN_URL", "tomato://sessions",
            "-TOMATO_CHAT_FIXTURE", sessionId,
        ]
        app.launch()
        return app
    }

    /// The failed opening names itself, and the same text the banner carries is
    /// what the reader can act on: retry.
    func testSilentOpeningReportsItself() throws {
        let app = try launch("s2")
        let notice = app.staticTexts.matching(
            NSPredicate(format: "label CONTAINS %@", "这个会话的内容没有载入")
        ).firstMatch
        XCTAssertTrue(
            notice.waitForExistence(timeout: 25),
            "a conversation that never loaded stayed on its skeleton"
        )
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "打开失败"
        shot.lifetime = .keepAlways
        add(shot)

        // The banner's own control reopens the conversation instead of leaving
        // the reader with a sentence and nothing to press.
        XCTAssertFalse(
            app.descendants(matching: .any)["chat.loadingInitial"].exists,
            "the skeleton stayed on screen under the failure"
        )
    }
}
