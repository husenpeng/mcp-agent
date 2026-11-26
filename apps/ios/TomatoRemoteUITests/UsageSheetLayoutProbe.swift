//
//  UsageSheetLayoutProbe.swift
//  TomatoRemoteUITests
//
//  Opens the usage sheet against the mock Host and attaches a screenshot,
//  so the per-turn table's column layout can be checked by eye. Present only
//  with TOMATO_UITEST_HOST set; a normal run skips it.
//

import XCTest

final class UsageSheetLayoutProbe: XCTestCase {
    func testUsageSheetColumnsRenderHorizontally() throws {
        guard let host = ProcessInfo.processInfo.environment["TOMATO_UITEST_HOST"], !host.isEmpty else {
            throw XCTSkip("TOMATO_UITEST_HOST is not set")
        }
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK", "-TOMATO_PREVIEW_PAIRING", host,
            "-TOMATO_CHAT_FIXTURE", "s1",
            "-TOMATO_OPEN_URL", "tomato://sessions",
            "-TOMATO_OPEN_USAGE_SHEET",
        ]
        app.launch()
        // A stale "open in app" system alert from an earlier deep link can
        // sit over the sheet; dismiss it if present.
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let openButton = springboard.buttons["取消"]
        if openButton.waitForExistence(timeout: 2) {
            openButton.tap()
        }
        let header = app.staticTexts["用量记录"]
        XCTAssertTrue(header.waitForExistence(timeout: 15))
        // The turn title must render on ONE line: its frame height stays near
        // one line of 13pt text, not the six-line stack the bug produced.
        let turnCell = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH '第'")).firstMatch
        XCTAssertTrue(turnCell.waitForExistence(timeout: 5))
        XCTAssertLessThan(turnCell.frame.height, 30, "turn cell wrapped vertically:\n\(turnCell.frame)")
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = "usage-sheet"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
