//
//  PhoneConversationRenderingTests.swift
//  TomatoRemoteUITests
//
//  Real SwiftUI coverage for starting a cloud conversation on a phone.
//

import XCTest

final class PhoneConversationRenderingTests: XCTestCase {
    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK", "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_PREVIEW_PAIRING", "http://127.0.0.1:9",
            "-TOMATO_PHONE_TAB", "-TOMATO_PHONE_OPEN_CHAT",
            "-TOMATO_CLEAR_ACCOUNT", "-TOMATO_CLEAR_PHONE_HISTORY",
        ]
        app.launch()
        return app
    }

    /// Sending clears the draft, not the transcript. The first prompt and the
    /// running reply surface must remain reachable in the real view hierarchy.
    func testFirstMessageKeepsConversationVisibleAfterSend() {
        let app = launch()
        let field = app.descendants(matching: .any)["phone.composer.input"]
        XCTAssertTrue(field.waitForExistence(timeout: 20), "the composer did not open")
        field.tap()
        field.typeText("模拟器首条消息")
        app.buttons["phone.composer.send"].tap()

        let prompt = app.staticTexts.containing(
            NSPredicate(format: "label CONTAINS %@", "模拟器首条消息")
        ).firstMatch
        XCTAssertTrue(prompt.waitForExistence(timeout: 3), "the first prompt disappeared from the transcript")
        XCTAssertFalse(
            app.staticTexts["你好，我是 Claude"].exists,
            "the blank-conversation greeting replaced the running conversation"
        )
        XCTAssertFalse(
            app.descendants(matching: .any)["phone.status"].exists,
            "the removed top progress spinner came back"
        )

        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "phone-first-message-after-send"
        shot.lifetime = .keepAlways
        add(shot)
    }

    /// Open the service-backed conversation against the local streaming fixture.
    private func launchService() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK", "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_PREVIEW_PAIRING", "http://127.0.0.1:9",
            "-TOMATO_PHONE_TAB", "-TOMATO_PHONE_OPEN_CHAT", "-TOMATO_CLEAR_PHONE_HISTORY",
            "-TOMATO_COMPANY_AUTH", "http://127.0.0.1:43203",
            "-TOMATO_ACCOUNT_SESSION", "ui-test-session",
        ]
        app.launch()
        return app
    }

    /// Type and send one prompt through the real composer.
    private func send(_ text: String, in app: XCUIApplication) {
        let field = app.descendants(matching: .any)["phone.composer.input"]
        XCTAssertTrue(field.waitForExistence(timeout: 20), "the composer did not open")
        field.tap()
        field.typeText(text)
        app.buttons["phone.composer.send"].tap()
    }

    /// The fixture holds the final message back after the first delta. Seeing
    /// only the final text is a failure even when the turn eventually succeeds.
    func testHostDeltaRendersBeforeFinalMessage() {
        let app = launchService()
        let field = app.descendants(matching: .any)["phone.composer.input"]
        XCTAssertTrue(field.waitForExistence(timeout: 20), "the composer did not open")
        field.tap()
        field.typeText("验证流式回复")
        app.buttons["phone.composer.send"].tap()

        let partial = app.staticTexts["第一段"]
        XCTAssertTrue(
            partial.waitForExistence(timeout: 6),
            "the first Host delta never rendered; only a later final response can appear"
        )
        let partialShot = XCTAttachment(screenshot: app.screenshot())
        partialShot.name = "phone-streaming-first-delta"
        partialShot.lifetime = .keepAlways
        add(partialShot)

        let final = app.staticTexts["第一段，第二段"]
        XCTAssertTrue(final.waitForExistence(timeout: 10), "the final Host message did not render")
        XCTAssertTrue(app.staticTexts.containing(
            NSPredicate(format: "label CONTAINS %@", "验证流式回复")
        ).firstMatch.exists, "the prompt disappeared while the Host reply arrived")
    }

    /// The final service message supplies reasoning blocks. The reader opens
    /// the turn's work, then opens and closes the reasoning itself; the answer
    /// stays visible throughout and the full text exists only while expanded.
    func testReasoningBlockExpandsAndFolds() {
        let app = launchService()
        send("验证思考折叠", in: app)
        XCTAssertTrue(app.staticTexts["第一段，第二段"].waitForExistence(timeout: 12))

        let process = app.buttons["phone.process"]
        XCTAssertTrue(process.waitForExistence(timeout: 5), "the reasoning did not reach the turn's process group")
        process.tap()

        let toggle = app.buttons["phone.reasoning.toggle"]
        let fullText = app.descendants(matching: .any)["phone.reasoning.text"].firstMatch
        XCTAssertTrue(toggle.waitForExistence(timeout: 3))
        XCTAssertTrue(app.descendants(matching: .any)["phone.reasoning.preview"].firstMatch.exists)
        XCTAssertFalse(fullText.exists, "reasoning should begin folded")

        toggle.tap()
        XCTAssertTrue(fullText.waitForExistence(timeout: 3), "the reasoning did not expand")
        XCTAssertTrue(app.staticTexts["先理解问题，再组织清晰回答。"].exists)
        toggle.tap()
        XCTAssertFalse(fullText.exists, "the reasoning did not fold again")
        XCTAssertTrue(app.staticTexts["第一段，第二段"].exists, "the answer moved out of the transcript")
    }
}
