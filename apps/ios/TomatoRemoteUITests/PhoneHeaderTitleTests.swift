//
//  PhoneHeaderTitleTests.swift
//  TomatoRemoteUITests
//
//  The Claude page's header names the conversation in a band between its back
//  and menu buttons and its new-conversation button. A conversation titled
//  with a long address used to run under those buttons: the title was inset
//  from the screen edges by less than the buttons take, and its truncation was
//  clipped at the edge instead of ending before them.
//

import XCTest

final class PhoneHeaderTitleTests: XCTestCase {
    /// Launch on the Claude page with one conversation titled by a long address.
    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK",
            "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_PREVIEW_PAIRING", "http://127.0.0.1:9",
            "-TOMATO_PHONE_TAB", "-TOMATO_PHONE_OPEN_CHAT",
            "-TOMATO_CLEAR_PHONE_HISTORY",
            "-TOMATO_PHONE_SAMPLE_HISTORY",
            "-TOMATO_PHONE_LONG_TITLE",
        ]
        app.launch()
        return app
    }

    /// A long title is drawn between the header's buttons, not over them, and
    /// ends with an ellipsis inside the page rather than at its edge.
    func testLongTitleStaysBetweenTheHeaderButtons() {
        let app = launch()
        let title = app.staticTexts["phone.chat.title"]
        XCTAssertTrue(title.waitForExistence(timeout: 20), "the Claude header drew no title")
        let menu = app.buttons["phone.chat.menu"]
        XCTAssertTrue(menu.exists, "the Claude header has no function menu")
        let newChat = app.buttons["phone.chat.new"]
        XCTAssertTrue(newChat.exists, "the Claude header has no new-conversation button")

        let screen = app.frame
        XCTAssertGreaterThanOrEqual(
            title.frame.minX, menu.frame.maxX,
            "the title starts over the function menu (\(title.frame) beside \(menu.frame))"
        )
        XCTAssertLessThanOrEqual(
            title.frame.maxX, newChat.frame.minX,
            "the title runs under the new-conversation button (\(title.frame) beside \(newChat.frame))"
        )
        XCTAssertLessThanOrEqual(title.frame.maxX, screen.maxX, "the title leaves the page")
        XCTAssertTrue(title.label.hasPrefix("读取 https://"), "the title lost its address: «\(title.label)»")

        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "claude-header-long-title"
        shot.lifetime = .keepAlways
        add(shot)
    }
}
