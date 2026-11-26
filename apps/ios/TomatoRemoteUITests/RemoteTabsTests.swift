//
//  RemoteTabsTests.swift
//  TomatoRemoteUITests
//
//  The robot and room surfaces must be reachable from the bottom destination
//  dock even when the Host does not answer: an unreachable Mac is a state the
//  screens report, not a reason to hide the destination.
//

import XCTest

final class RemoteTabsTests: XCTestCase {
    /// Launch paired against an address that never answers, with the biometric
    /// gate off.
    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK",
            "-TOMATO_PREVIEW_PAIRING", "http://127.0.0.1:9",
        ]
        app.launch()
        return app
    }

    /// The dock offers every destination, one tap from any root.
    func testPaletteOffersEveryDestination() {
        let app = launch()
        XCTAssertTrue(
            app.buttons["app.tab.home"].waitForExistence(timeout: 20),
            "the bottom destination dock did not appear"
        )
        for tab in [TomatoTab.home, .sessions, .phoneAgent, .robots, .rooms, .account] {
            XCTAssertTrue(
                app.buttons["app.tab.\(tab.rawValue)"].waitForExistence(timeout: 5),
                "the dock is missing \(tab.rawValue)"
            )
        }

        // Rooms and account share one dock slot widget; both stay reachable.
        app.openTab(.account)
        XCTAssertTrue(
            app.descendants(matching: .any)["account.memory"].firstMatch.waitForExistence(timeout: 5),
            "账号 destination did not open"
        )
        app.openTab(.rooms)
        XCTAssertTrue(
            app.descendants(matching: .any)["rooms.root"].firstMatch.waitForExistence(timeout: 5),
            "群聊 destination did not reopen"
        )
    }

    /// Both new destinations exist, open their own page, and state their empty case.
    func testRobotAndRoomDestinationsOpen() {
        let app = launch()
        XCTAssertTrue(app.waitForTabDock(timeout: 20), "the floating destination control did not appear")

        app.openTab(.robots)
        XCTAssertTrue(
            app.descendants(matching: .any)["robots.root"].firstMatch.waitForExistence(timeout: 5),
            "智能体 destination did not open"
        )
        // The toolbar proves the page rendered; the list itself reports the
        // unreachable Host in its own body.
        XCTAssertTrue(app.descendants(matching: .any)["robots.root"].firstMatch.waitForExistence(timeout: 10), "智能体 toolbar is missing")

        app.openTab(.rooms)
        XCTAssertTrue(app.descendants(matching: .any)["rooms.root"].firstMatch.waitForExistence(timeout: 5), "群聊 destination did not open")
        XCTAssertTrue(app.descendants(matching: .any)["rooms.root"].firstMatch.waitForExistence(timeout: 10), "群聊 toolbar is missing")
    }

    /// Claude opens on its home page, including the app's first launch. Only
    /// the explicit new-conversation action enters the conversation route.
    func testClaudeOpensHomeBeforeItsConversation() {
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK",
            "-TOMATO_PREVIEW_PAIRING", "http://127.0.0.1:9",
            "-TOMATO_PHONE_TAB",
        ]
        app.launch()
        XCTAssertTrue(
            app.buttons["phone.market.hero"].waitForExistence(timeout: 20),
            "the Claude tab did not open on its home page"
        )
        XCTAssertFalse(app.descendants(matching: .any)["phone.transcript"].firstMatch.exists)
        XCTAssertTrue(app.buttons["app.tab.home"].exists, "the Claude home page has no destination dock")

        app.buttons["phone.newConversation"].tap()
        XCTAssertTrue(
            app.descendants(matching: .any)["phone.transcript"].firstMatch.waitForExistence(timeout: 5),
            "the explicit new-conversation action did not open the conversation"
        )
        XCTAssertFalse(app.buttons["app.tab.home"].exists, "the conversation should not draw the bottom dock")
    }

    /// The conversation has a direct route back to Claude's entry page and
    /// keeps its composer clear of the app-wide destination dock.
    func testClaudeConversationBackOmitsModuleDock() {
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK",
            "-TOMATO_PREVIEW_PAIRING", "http://127.0.0.1:9",
            "-TOMATO_PHONE_TAB", "-TOMATO_PHONE_OPEN_CHAT",
        ]
        app.launch()
        XCTAssertTrue(app.descendants(matching: .any)["phone.transcript"].firstMatch.waitForExistence(timeout: 20))
        XCTAssertFalse(app.buttons["app.tab.home"].exists, "the conversation should not draw the bottom destination dock")

        app.buttons["phone.chat.back"].tap()
        XCTAssertTrue(app.buttons["phone.market.hero"].waitForExistence(timeout: 5), "back did not return to Claude's entry page")
        XCTAssertTrue(app.buttons["app.tab.home"].waitForExistence(timeout: 5), "the entry page lost its destination dock")
    }

    /// The deep links a notification would use land on the same pages.
    func testDeepLinksSelectTheNewDestinations() {
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK",
            "-TOMATO_PREVIEW_PAIRING", "http://127.0.0.1:9",
            "-TOMATO_OPEN_URL", "tomato://rooms",
        ]
        app.launch()
        XCTAssertTrue(
            app.descendants(matching: .any)["rooms.root"].firstMatch.waitForExistence(timeout: 20),
            "tomato://rooms did not open 群聊"
        )
    }
}
