//
//  ComposerLayoutTests.swift
//  TomatoRemoteUITests
//
//  The dock stays a dock: a long draft grows only to four lines before it
//  scrolls inside the field, and sending retracts the keyboard and the field so
//  the conversation gets its screen back.
//

import XCTest

final class ComposerLayoutTests: XCTestCase {
    /// Launch pinned to one fixture conversation, paired against the test Host.
    /// - Parameters:
    ///   - sessionId: the fixture Session to pin, `s2` by default.
    ///   - extraArguments: further launch arguments this test needs.
    /// - Returns: the launched application.
    private func launch(_ sessionId: String = "s2", extraArguments: [String] = []) throws -> XCUIApplication {
        guard let host = ProcessInfo.processInfo.environment["TOMATO_UITEST_HOST"], !host.isEmpty else {
            throw XCTSkip("TOMATO_UITEST_HOST is not set")
        }
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK", "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_PREVIEW_PAIRING", host,
            // The conversation is pinned at the root of the Session tab:
            // walking the list would warm rows whose reads this test does not
            // measure.
            "-TOMATO_OPEN_URL", "tomato://sessions",
            "-TOMATO_CHAT_FIXTURE", sessionId,
        ] + extraArguments
        app.launch()
        return app
    }

    private func attach(_ app: XCUIApplication, _ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    /// A long draft stops at the four-line cap, and sending collapses the dock
    /// back to one line with the keyboard put away.
    func testLongDraftIsCappedAndSendRetractsTheDock() throws {
        let app = try launch()
        let field = app.descendants(matching: .any)["composer.input"]
        XCTAssertTrue(field.waitForExistence(timeout: 20), "the composer did not open")

        field.tap()
        let keyboard = app.keyboards.firstMatch
        let keyboardWasUp = keyboard.waitForExistence(timeout: 5)
        let singleLine = field.frame.height

        field.typeText(String(repeating: "这是一段用来测量输入框高度的长文本。", count: 6))
        Thread.sleep(forTimeInterval: 0.6)
        let grown = field.frame.height
        XCTAssertLessThanOrEqual(
            grown,
            singleLine * 4 + 12,
            "the field grew past its four-line cap: \(grown) vs \(singleLine) single"
        )
        attach(app, "长草稿")

        app.buttons["composer.send"].tap()
        Thread.sleep(forTimeInterval: 0.3)
        XCTAssertLessThanOrEqual(
            field.frame.height,
            singleLine + 4,
            "the field kept its draft height after sending"
        )
        if keyboardWasUp {
            XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5), "the keyboard stayed up after sending")
        }
        attach(app, "发送后")
    }

    /// Focusing the field hides its accessory tabs; collapsing restores them.
    /// The leading microphone and trailing action also share one control size.
    func testExpandedFieldHidesTabsAndLeadingControlMatchesActionSize() throws {
        let app = try launch()
        let field = app.descendants(matching: .any)["composer.input"]
        XCTAssertTrue(field.waitForExistence(timeout: 20), "the composer did not open")
        let model = app.buttons["composer.model"]
        XCTAssertTrue(model.exists, "the accessory tabs are missing")

        let mic = app.buttons["composer.mic"]
        let send = app.buttons["composer.send"]
        XCTAssertEqual(mic.frame.width, send.frame.width, accuracy: 1)
        XCTAssertEqual(mic.frame.height, send.frame.height, accuracy: 1)
        XCTAssertEqual(mic.frame.maxY, send.frame.maxY, accuracy: 1)

        field.tap()
        XCTAssertTrue(app.buttons["composer.collapse"].waitForExistence(timeout: 5))
        XCTAssertFalse(model.exists, "the accessory tabs stayed visible over the expanded input")

        app.buttons["composer.collapse"].tap()
        XCTAssertTrue(model.waitForExistence(timeout: 5), "the accessory tabs did not return after collapsing")
    }

    /// A conversation that fits the screen keeps every row where the reader left
    /// it while the dock grows under it. The dock takes height out of the
    /// transcript's viewport, and the page must not answer that by jumping to
    /// its other edge: the rows would slide up behind the status strip or be
    /// released, leaving the transcript area empty.
    func testGrowingDockKeepsAShortConversationInPlace() throws {
        let app = try launch("s4")
        let first = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "短对话 1：")).firstMatch
        let last = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "短对话 5：")).firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 20), "the conversation did not open")
        XCTAssertTrue(last.isHittable, "the fixture conversation no longer fits the screen")
        let before = first.frame

        let field = app.descendants(matching: .any)["composer.input"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        _ = app.keyboards.firstMatch.waitForExistence(timeout: 5)
        field.typeText(String(repeating: "测量输入框长高以后会话区有没有被顶上去。", count: 3))
        Thread.sleep(forTimeInterval: 1.2)
        attach(app, "输入框长高后")

        XCTAssertTrue(first.exists, "the first message left the transcript area")
        XCTAssertEqual(
            first.frame.minY,
            before.minY,
            accuracy: 8,
            "the grown dock moved the conversation up by \(before.minY - first.frame.minY) pt"
        )
    }

    /// Typing must leave the input line above the keyboard. The screen places
    /// the dock from the keyboard's own frame, so a 300 pt keyboard over the
    /// window lifts the dock's bottom edge to that keyboard's top edge.
    func testDockStaysAboveTheKeyboard() throws {
        let app = try launch(extraArguments: ["-TOMATO_FAKE_KEYBOARD", "300"])
        let field = app.descendants(matching: .any)["composer.input"]
        XCTAssertTrue(field.waitForExistence(timeout: 20), "the composer did not open")
        field.tap()
        Thread.sleep(forTimeInterval: 2.5)
        attach(app, "键盘上方")

        let send = app.buttons["composer.send"]
        XCTAssertTrue(send.exists, "the dock lost its send control")
        let keyboardTop = app.windows.firstMatch.frame.maxY - 300
        XCTAssertLessThanOrEqual(
            send.frame.maxY,
            keyboardTop,
            "the dock's action sat under the keyboard: \(send.frame.maxY) vs keyboard top \(keyboardTop)"
        )
        XCTAssertGreaterThan(
            send.frame.maxY,
            keyboardTop - 60,
            "the dock did not rise to the keyboard: \(send.frame.maxY) vs keyboard top \(keyboardTop)"
        )
    }

    /// The same rule on a transcript that is already scrollable: the row the
    /// reader is on stays where it is while the dock grows under it. This page
    /// has somewhere to scroll to, so a handled follow could move it without the
    /// reader asking.
    func testGrowingDockKeepsTheReaderRowOfALongConversation() throws {
        let app = try launch()
        let row = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "历史消息 51：")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 20), "the conversation did not open")
        // The first page of rows keeps settling its height for a moment after
        // the rows appear; measure once it has.
        Thread.sleep(forTimeInterval: 3.0)
        let before = row.frame

        let field = app.descendants(matching: .any)["composer.input"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.tap()
        _ = app.keyboards.firstMatch.waitForExistence(timeout: 5)
        field.typeText(String(repeating: "测量输入框长高以后正在看的那一行还在不在。", count: 3))
        Thread.sleep(forTimeInterval: 1.2)
        attach(app, "长对话输入中")

        XCTAssertTrue(row.exists, "the row the reader was on left the transcript area")
        XCTAssertEqual(
            row.frame.minY,
            before.minY,
            accuracy: 8,
            "the grown dock moved the reader's row by \(before.minY - row.frame.minY) pt"
        )
    }
}
