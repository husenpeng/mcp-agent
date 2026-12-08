//
//  TurnE2ETests.swift
//  TomatoRemoteUITests
//
//  End-to-end pictures of the Turn transcript against a live Host: the first
//  screen of a long conversation, the page that follows a reach to the top, a
//  Turn with its process opened, and a Turn still running. The run reads its
//  setup from `apps/ios/.derived/e2e-plan.json` (base URL, cookie, Session,
//  output folder, and whether the fixture streams a live Turn) and writes one
//  PNG per picture there; without the plan the test skips.
//
//  The cookie is a real pairing credential: the plan stays out of the tree.
//

import XCTest

/// One end-to-end run's setup.
struct TurnE2EPlan: Decodable {
    let base: String
    let cookie: String
    let session: String
    let out: String
    /// Whether the Host streams a Turn that is still running when the app opens.
    var live: Bool?
    /// A word the newest Turn's line is expected to carry, such as 失败.
    var newestLineContains: String?
    /// Whether the Host holds more Turns than the opening page carries, so
    /// reaching the top must load the page before it.
    var expectOlderPage: Bool?
}

final class TurnE2ETests: XCTestCase {
    /// `apps/ios/.derived/e2e-plan.json`, beside this file's project.
    private static var planURL: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent(".derived/e2e-plan.json")
    }

    private func plan() throws -> TurnE2EPlan {
        guard FileManager.default.fileExists(atPath: Self.planURL.path) else {
            throw XCTSkip("no e2e plan at \(Self.planURL.path)")
        }
        return try JSONDecoder().decode(TurnE2EPlan.self, from: Data(contentsOf: Self.planURL))
    }

    /// The Turn lines on screen, newest last.
    private func lines(_ app: XCUIApplication) -> [XCUIElement] {
        app.descendants(matching: .any).matching(identifier: "chat.turn.line").allElementsBoundByIndex
    }

    private func shoot(_ app: XCUIApplication, _ plan: TurnE2EPlan, _ name: String) throws {
        let screenshot = app.screenshot()
        try FileManager.default.createDirectory(atPath: plan.out, withIntermediateDirectories: true)
        try screenshot.pngRepresentation
            .write(to: URL(fileURLWithPath: plan.out).appendingPathComponent("\(name).png"))
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func settle(_ seconds: Double) {
        Thread.sleep(forTimeInterval: seconds)
    }

    func testTurnTranscriptPictures() throws {
        let plan = try plan()
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK",
            "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_PREVIEW_PAIRING", plan.base,
            "-TOMATO_PREVIEW_COOKIE", plan.cookie,
            "-TOMATO_OPEN_URL", "tomato://sessions",
            "-TOMATO_OPEN_SESSION", plan.session,
        ]
        app.launch()

        // 1. The first screen: the newest Turn, prompt at the top of the page.
        let first = app.descendants(matching: .any).matching(identifier: "chat.turn.line").firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 30), "no Turn line came on screen")
        settle(1.5)
        try shoot(app, plan, "01-first-screen")
        if let word = plan.newestLineContains {
            let newest = lines(app).last?.label ?? ""
            XCTAssertTrue(newest.contains(word), "newest line «\(newest)» lacks «\(word)»")
        }

        // 2. A Turn still running: its card while it calls tools and while it
        //    writes, then the line it settles on.
        //    The replay keeps the Turn open, so there is no settled line to wait for.
        if plan.live == true {
            settle(5)
            try shoot(app, plan, "02-live-early")
            settle(15)
            try shoot(app, plan, "03-live-calling")
            settle(25)
            try shoot(app, plan, "04-live-writing")
            XCTAssertTrue(lines(app).last?.label.hasPrefix("进行中") == true, "the replayed Turn should still be running")
        }

        //    Only a plan that says the Host holds more Turns than the opening
        //    page carries asks for it.
        if plan.expectOlderPage == true {
            /// 3. Reaching the top loads the page before it with no second gesture.
            ///    The top marker carries the number of rows held, which the page
            ///    that lands above it changes.
            func topMarker() -> XCUIElement {
                app.descendants(matching: .any).matching(identifier: "chat.transcriptTop").firstMatch
            }
            var reached = false
            for _ in 0 ..< 90 where !reached {
                // A fast flick carries further than a drag, which matters on a
                // conversation dozens of screens long.
                app.swipeDown(velocity: .fast)
                settle(0.5)
                let top = topMarker()
                reached = top.exists && top.frame.minY >= 0 && top.frame.minY < app.frame.maxY
            }
            XCTAssertTrue(reached, "the top of the held history never came on screen")
            let held = topMarker().value as? String ?? ""
            try shoot(app, plan, "05-reached-top")
            settle(3.5)
            for _ in 0 ..< 3 where topMarker().exists == false {
                app.swipeDown()
                settle(0.5)
            }
            let loaded = topMarker().value as? String ?? ""
            // The page lands above the row the reader is on, which stays put; a
            // few flicks show what arrived.
            for _ in 0 ..< 4 {
                app.swipeDown(velocity: .fast)
                settle(0.4)
            }
            settle(0.8)
            try shoot(app, plan, "06-older-page")
            if plan.expectOlderPage == true {
                XCTAssertNotEqual(loaded, held, "reaching the top did not load the page before it (\(held) → \(loaded))")
            }
        }

        // 4. A Turn's process, opened from its line.
        let openable = app.buttons.matching(NSPredicate(format: "value == '过程·已收起'"))
        for _ in 0 ..< 12 where !openable.firstMatch.exists {
            app.swipeUp()
            settle(0.6)
        }
        // A conversation whose Turns only answered has nothing to open.
        if openable.firstMatch.exists {
            openable.firstMatch.tap()
            settle(1)
            try shoot(app, plan, "07-process-open")
        }
    }
}
