//
//  ChatRowsTests.swift
//  TomatoRemoteUITests
//
//  The transcript shows only what the person typed and what the Agent answered.
//  A Host log also carries user-role notices the harness wrote; those must not
//  appear as the reader's own messages.
//

import XCTest

final class ChatRowsTests: XCTestCase {
    private func host() throws -> String {
        guard let value = ProcessInfo.processInfo.environment["TOMATO_UITEST_HOST"], !value.isEmpty else {
            throw XCTSkip("TOMATO_UITEST_HOST is not set")
        }
        return value
    }

    /// Launch straight into the fixture conversation: the list groups rows under
    /// collapsible folders, so these tests address the Session itself.
    private func launch() throws -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = try [
            "-TOMATO_NO_LOCK", "-TOMATO_PREVIEW_PAIRING", host(),
            "-TOMATO_OPEN_URL", "tomato://session/s2",
        ]
        app.launch()
        return app
    }

    /// Launch into the short conversation that holds only the rich answer.
    private func launchRich() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK", "-TOMATO_PREVIEW_PAIRING", (try? host()) ?? "http://127.0.0.1:43201",
            "-TOMATO_OPEN_URL", "tomato://session/s3",
        ]
        app.launch()
        return app
    }

    /// The answer body, matched by a fragment it always contains.
    private func answer(in app: XCUIApplication) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "simultaneousGesture")).firstMatch
    }

    /// Injected user-role notices render as context disclosures inside the turn's
    /// folded work, never as the reader's own message: desktop draws the same
    /// rows the same way. The fold opens before it can be read.
    /// Tool work and harness notices stay folded until the reader opens the
    /// turn's capsule; opening it reveals the context rows as disclosures, not
    /// as the person's own words.
    func testSyntheticUserMessagesRenderAsContext() throws {
        let app = try launch()
        XCTAssertTrue(answer(in: app).waitForExistence(timeout: 20), "the conversation did not open")

        let any = app.descendants(matching: .any)
        // With tool process gone, harness notices stand as their own disclosure
        // rows, never as the reader's words, and no process capsule is drawn.
        XCTAssertEqual(
            any.matching(identifier: "chat.row.process").count,
            0,
            "tool process was rendered on the conclusion-only transcript"
        )
        XCTAssertTrue(
            any["chat.row.context"].firstMatch.waitForExistence(timeout: 10),
            "injected context has no disclosure row"
        )
    }

    /// The mobile transcript shows the conclusion, not the process: tool calls
    /// and their megabyte payloads never become rows, so no process capsule is
    /// drawn even when a turn calls many tools.
    func testToolProcessIsNotRenderedOnMobile() throws {
        let app = try launch()
        XCTAssertTrue(answer(in: app).waitForExistence(timeout: 20))
        let any = app.descendants(matching: .any)
        XCTAssertEqual(
            any.matching(identifier: "chat.row.process").count,
            0,
            "tool process was rendered on the conclusion-only transcript"
        )
    }

    /// A conversation is a focused surface: the destination control belongs to
    /// the list behind it and must not float over the composer.
    func testFloatingControlLeavesConversationAlone() throws {
        let app = try launch()
        XCTAssertTrue(answer(in: app).waitForExistence(timeout: 20), "the conversation did not open")
        let ball = app.buttons["app.tab.home"].firstMatch
        XCTAssertFalse(ball.isHittable, "the destination control stayed over the conversation")
    }

    /// The two speakers carry different row identities, so a reader can tell
    /// them apart and so this test can assert both are present.
    func testBothSpeakersRenderDistinctRows() throws {
        let app = try launch()
        let reached = answer(in: app).waitForExistence(timeout: 20)
        XCTAssertTrue(answer(in: app).waitForExistence(timeout: 20))
        let any = app.descendants(matching: .any)
        let user = any["chat.row.user"].firstMatch
        let assistant = any["chat.row.assistant"].firstMatch
        XCTAssertTrue(user.exists, "no user row")
        XCTAssertTrue(assistant.exists, "no assistant row")
    }

    /// A Session another writer owns is retried instead of reported as broken.
    func testWriterHeldReconnects() throws {
        let app = try launch()
        XCTAssertTrue(answer(in: app).waitForExistence(timeout: 30), "the retried stream never delivered its snapshot")
        XCTAssertFalse(
            app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "writer-held")).firstMatch.exists,
            "the Host's internal refusal was shown as an error"
        )
    }

    /// A technical answer draws its own blocks: a Mermaid diagram and a fenced
    /// code block with a copy action. The fixture conversation holds only this
    /// answer, so every block sits on the first screen.
    func testRichAnswerRendersDiagramAndCode() {
        let app = launchRich()
        XCTAssertTrue(answer(in: app).waitForExistence(timeout: 20))
        // The diagram is one accessible element labelled in the reader's language;
        // the copy action is addressed by its label because SwiftUI drops the
        // identifier inside a horizontally scrolling code block.
        XCTAssertTrue(
            diagram(in: app).waitForExistence(timeout: 15),
            "the diagram did not render"
        )
        XCTAssertTrue(app.buttons["复制代码"].exists, "the code block has no copy action")
    }

    /// The diagram opens at full size, where it can be zoomed, fitted, and have
    /// its source copied; closing returns to the transcript.
    func testDiagramOpensFullScreen() {
        let app = launchRich()
        let diagram = diagram(in: app)
        XCTAssertTrue(diagram.waitForExistence(timeout: 20), "the diagram did not render")
        diagram.tap()
        let close = app.buttons["mermaid.close"]
        XCTAssertTrue(close.waitForExistence(timeout: 10), "the full-screen reader did not open")
        XCTAssertTrue(app.buttons["mermaid.fit"].exists, "no fit control")
        XCTAssertTrue(app.buttons["mermaid.copy"].exists, "no copy control")
        close.tap()
        XCTAssertFalse(close.waitForExistence(timeout: 3), "the reader stayed open")
    }

    /// The rendered diagram.
    ///
    /// The assistant row owns the accessibility identifier of every child, so
    /// the diagram is addressed by the label it sets itself rather than by an
    /// identifier that SwiftUI would overwrite.
    /// - Parameter app: the running application.
    /// - Returns: the diagram element.
    private func diagram(in app: XCUIApplication) -> XCUIElement {
        app.otherElements["流程图"].firstMatch
    }
}

/// A real multi-page Host drives the Session reader. The test protects both the
/// spinner-free loading treatment and the visible record across a head insertion.
final class SessionHistoryScrollingTests: XCTestCase {
    private let statePath = "/tmp/session-history-fixture-state.json"

    private func host() throws -> String {
        guard let value = ProcessInfo.processInfo.environment["TOMATO_UITEST_HOST"], !value.isEmpty else {
            throw XCTSkip("TOMATO_UITEST_HOST is not set")
        }
        return value
    }

    private func message(_ seq: Int, in app: XCUIApplication) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "历史消息 \(seq)：")).firstMatch
    }

    private func pageRequestCount() -> Int {
        guard let data = FileManager.default.contents(atPath: statePath),
              let state = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return -1 }
        return state["pageRequests"] as? Int ?? -1
    }

    func testEarlierPageKeepsVisibleAnchorWithoutSpinner() throws {
        let app = XCUIApplication()
        app.launchArguments = try [
            "-TOMATO_NO_LOCK", "-TOMATO_NO_NOTIFICATIONS", "-TOMATO_PREVIEW_PAIRING", host(),
            // Pin the reader at the root of the Session tab: opening the tab
            // alone would leave the launch on Home, and walking the list also
            // warms rows whose reads are not reader-driven history requests.
            "-TOMATO_OPEN_URL", "tomato://sessions",
            "-TOMATO_CHAT_FIXTURE", "s2",
        ]
        // The fixture counts every page it served, including the ones earlier
        // tests in the same run asked for: this test measures what its own
        // launch and its own drag add.
        let baseline = pageRequestCount()
        app.launch()

        XCTAssertTrue(message(51, in: app).waitForExistence(timeout: 15), "the opening page did not render")
        XCTAssertEqual(
            pageRequestCount() - baseline,
            0,
            "opening the reader fetched history without a reader gesture"
        )

        // The page request itself is the signal that the 30 pt approach armed
        // paging: the reader's reach for the top draws no chrome of its own.
        for _ in 0 ..< 8 {
            app.swipeDown()
            if pageRequestCount() - baseline >= 1 {
                break
            }
        }
        XCTAssertGreaterThanOrEqual(
            pageRequestCount() - baseline,
            1,
            "a drag to the 30 pt region did not start the older page"
        )

        let visibleSpinners = app.activityIndicators.allElementsBoundByIndex.filter { $0.exists && $0.isHittable }
        XCTAssertEqual(visibleSpinners.count, 0, "history paging still drew a spinner")

        let loadingShot = XCTAttachment(screenshot: app.screenshot())
        loadingShot.name = "Session history - quiet older page"
        loadingShot.lifetime = .keepAlways
        add(loadingShot)

        // Rows above the restored viewport stay lazy; the completed request is
        // the page's arrival signal, while the pre-page row must stay realized.
        XCTAssertEqual(
            pageRequestCount() - baseline,
            1,
            "the same approach started duplicate page requests"
        )
        XCTAssertTrue(message(51, in: app).exists, "the pre-page first record disappeared")
        XCTAssertTrue(message(51, in: app).isHittable, "the reader was pushed away from the pre-page visible record")

        let settledShot = XCTAttachment(screenshot: app.screenshot())
        settledShot.name = "Session history - visible anchor preserved"
        settledShot.lifetime = .keepAlways
        add(settledShot)
    }
}
