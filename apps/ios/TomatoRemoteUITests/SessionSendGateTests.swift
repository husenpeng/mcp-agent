//
//  SessionSendGateTests.swift
//  TomatoRemoteUITests
//
//  A prompt may not leave the phone before the newest history has landed: the
//  answer would be written against a log this screen never read.
//

import XCTest

final class SessionSendGateTests: XCTestCase {
    /// Launch a conversation against a Host that resolves the list but never
    /// sends the follow stream, so the newest history stays on its way.
    private func launchWithheld() throws -> XCUIApplication {
        guard let host = ProcessInfo.processInfo.environment["TOMATO_UITEST_HOST_HOLDING"],
              !host.isEmpty
        else {
            throw XCTSkip("TOMATO_UITEST_HOST_HOLDING is not set")
        }
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK",
            "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_PREVIEW_PAIRING", host,
            "-TOMATO_OPEN_URL", "tomato://session/s-normal",
        ]
        app.launch()
        return app
    }

    /// The composer takes text but the send action stays disabled while the
    /// newest messages are missing, and the status line says why.
    func testSendIsDisabledUntilTheNewestHistoryArrives() throws {
        let app = try launchWithheld()

        let field = app.descendants(matching: .any)["composer.input"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 20), "the composer did not open")
        field.tap()
        field.typeText("这条消息不该发出去")

        let send = app.buttons["composer.send"]
        XCTAssertTrue(send.exists, "the send action is missing")
        XCTAssertFalse(send.isEnabled, "a prompt could leave before the history arrived")
        XCTAssertTrue(
            app.staticTexts["正在读取最新消息，稍后可发送"].waitForExistence(timeout: 5),
            "the status line does not say why sending is unavailable"
        )
    }
}
