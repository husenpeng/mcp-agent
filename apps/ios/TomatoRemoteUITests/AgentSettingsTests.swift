//
//  AgentSettingsTests.swift
//  TomatoRemoteUITests
//
//  Tomato Phone model settings must survive closing the sheet, and every text
//  field must let the keyboard go.
//

import XCTest

final class AgentSettingsTests: XCTestCase {
    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK",
            "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_PREVIEW_PAIRING", "http://127.0.0.1:9",
            "-TOMATO_PHONE_TAB", "-TOMATO_PHONE_OPEN_CHAT",
        ]
        app.launch()
        return app
    }

    private func replace(_ field: XCUIElement, with text: String) {
        field.tap(withNumberOfTaps: 3, numberOfTouches: 1)
        field.typeText(text)
    }

    /// The Claude screen's settings state the fixed service endpoint and close
    /// with 完成. The endpoint is no longer editable: the app ships against the
    /// company agent service, so there is no Base URL field to persist.
    func testClaudeSettingsShowsTheServiceEndpoint() {
        let app = launch()
        let menu = app.buttons["phone.chat.menu"]
        XCTAssertTrue(menu.waitForExistence(timeout: 20), "the Claude header has no function menu")
        menu.tap()

        let settings = app.buttons["phone.menu.settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 10), "the function menu has no settings entry")
        settings.tap()

        XCTAssertTrue(app.navigationBars["Claude 设置"].waitForExistence(timeout: 10), "settings did not open")
        XCTAssertTrue(app.staticTexts["服务端"].waitForExistence(timeout: 5), "the endpoint row is missing")
        app.buttons["完成"].tap()
        XCTAssertTrue(app.navigationBars["Claude 设置"].waitForNonExistence(timeout: 5), "settings stayed open")
    }

    /// Plugins and Skills open directly from the conversation's function menu.
    func testCapabilityMenuOpensPluginsAndSkills() {
        let app = launch()
        let menu = app.buttons["phone.chat.menu"]
        XCTAssertTrue(menu.waitForExistence(timeout: 20))

        for (item, kind) in [("插件", "plugin"), ("Skills", "skill")] {
            menu.tap()
            let capabilities = app.buttons["phone.menu.capabilities"]
            XCTAssertTrue(capabilities.waitForExistence(timeout: 5))
            capabilities.tap()
            let entry = app.buttons[item]
            XCTAssertTrue(entry.waitForExistence(timeout: 5))
            entry.tap()

            let close = app.buttons["phone.capabilities.close"]
            XCTAssertTrue(close.waitForExistence(timeout: 10), "capability management did not open")
            XCTAssertTrue(app.buttons["market.kind.\(kind)"].exists, "the requested capability kind is missing")
            close.tap()
            XCTAssertTrue(menu.waitForExistence(timeout: 5))
        }
    }

    /// The reasoning chip opens its level sheet with the shipped choices.
    func testReasoningSheetListsLevels() {
        let app = launch()
        let effort = app.descendants(matching: .any)["phone.composer.effort"].firstMatch
        XCTAssertTrue(effort.waitForExistence(timeout: 20), "reasoning chip missing")
        effort.tap()
        XCTAssertTrue(app.staticTexts["推理等级"].waitForExistence(timeout: 5), "reasoning sheet did not open")
        app.buttons["关闭"].tap()
    }
}

// MARK: - Composer inputs

extension AgentSettingsTests {
    /// Tomato Phone's composer offers the model and reasoning choices plus the
    /// photo library, camera, and document inputs.
    func testComposerOffersModelReasoningAndAttachments() {
        let app = launch()
        let any = app.descendants(matching: .any)

        let model = any["phone.composer.model"].firstMatch
        XCTAssertTrue(model.waitForExistence(timeout: 20), "model chip missing from the phone composer")
        XCTAssertTrue(any["phone.composer.effort"].firstMatch.exists, "reasoning chip missing")
        // The attachment controls sit in a grid the 附件 chip reveals.
        let attachments = app.buttons["phone.composer.attach"]
        XCTAssertTrue(attachments.waitForExistence(timeout: 5), "attachment toggle missing")
        attachments.tap()
        XCTAssertTrue(app.buttons["phone.composer.photo"].waitForExistence(timeout: 5), "photo picker missing")
        XCTAssertTrue(app.buttons["phone.composer.camera"].exists, "camera missing")
        XCTAssertTrue(app.buttons["phone.composer.document"].exists, "document picker missing")
        attachments.tap()

        model.tap()
        XCTAssertTrue(app.staticTexts["选择模型"].waitForExistence(timeout: 5), "model sheet did not open")
        app.buttons["关闭"].tap()
        XCTAssertTrue(model.waitForExistence(timeout: 5), "model sheet did not close")

        any["phone.composer.effort"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["推理等级"].waitForExistence(timeout: 5), "reasoning sheet did not open")
        XCTAssertTrue(app.buttons["phone.reasoning.auto"].exists, "automatic level missing")
        XCTAssertTrue(app.buttons["phone.reasoning.high"].exists, "high level missing")
        app.buttons["关闭"].tap()
    }

    /// The composer has no dismiss chevron: dragging the transcript puts the
    /// keyboard away, which is the affordance the chat surface ships with.
    func testDraggingTheTranscriptDismissesTheKeyboard() {
        let app = launch()
        let field = app.descendants(matching: .any)["phone.composer.input"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 20), "phone composer field missing")
        field.tap()
        field.typeText("测试")
        XCTAssertTrue(app.keyboards.element.waitForExistence(timeout: 10), "keyboard did not open")

        let transcript = app.descendants(matching: .any)["phone.transcript"].firstMatch
        XCTAssertTrue(transcript.waitForExistence(timeout: 5), "the transcript is unreachable")
        transcript.swipeDown()
        let gone = XCTNSPredicateExpectation(
            predicate: NSPredicate(format: "exists == false"),
            object: app.keyboards.element
        )
        XCTAssertEqual(XCTWaiter().wait(for: [gone], timeout: 5), .completed, "keyboard stayed open")
    }
}

// MARK: - Feishu sign-in

extension AgentSettingsTests {
    /// The phone drives the Host's Feishu flow in its own web view and adopts
    /// the session cookie when the callback page settles.
    ///
    /// Runs only with `TOMATO_UITEST_FEISHU_HOST`, a Host that exposes the
    /// three auth routes; the default suite skips it.
    func testFeishuLoginCompletes() throws {
        guard let host = ProcessInfo.processInfo.environment["TOMATO_UITEST_FEISHU_HOST"],
              !host.isEmpty
        else {
            throw XCTSkip("TOMATO_UITEST_FEISHU_HOST is not set")
        }
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK",
            "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_CLEAR_ACCOUNT",
            "-TOMATO_PREVIEW_PAIRING", host,
            "-TOMATO_OPEN_URL", "tomato://account",
        ]
        app.launch()

        let login = app.buttons["account.login"]
        XCTAssertTrue(login.waitForExistence(timeout: 20), "Feishu login action missing")
        login.tap()
        XCTAssertTrue(app.navigationBars["飞书登录"].waitForExistence(timeout: 8), "login sheet did not open")
        XCTAssertTrue(app.staticTexts["飞书测试"].waitForExistence(timeout: 20), "account did not show the signed-in user")
    }
}
