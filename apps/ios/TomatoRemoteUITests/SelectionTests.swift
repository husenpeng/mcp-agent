//
//  SelectionTests.swift
//  TomatoRemoteUITests
//
//  A transcript message can be partly selected and partly copied.
//
//  Both speakers used to attach a long-press context menu ("复制") to the very
//  text that had `.textSelection(.enabled)`. The menu won the gesture, so a
//  long-press opened one blanket copy action and the system never began a
//  selection: a reader could copy the whole message but never a sentence of it.
//  Headings, list items and quotes were not selectable at all, because the
//  selection modifier sat on paragraphs only.
//

import XCTest

final class SelectionTests: XCTestCase {
    /// The long prompt the bubble's copy control is asserted on.
    static let longPrompt = "帮我把这个会话页的 Markdown 图片渲染修一下，顺便看看长消息能不能只复制其中一段。"

    /// The paragraph the selection test drags across.
    private static let sample = "这是用来验证局部选中与部分复制的示例文字，长度足够跨越多行，"
        + "这样拖出的选区只覆盖其中一段而不是整条消息。"

    /// Open the selection preview: one answer paragraph, no Host involved.
    /// - Returns: the launched application.
    private func launch() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK", "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_PREVIEW_PAIRING", "http://127.0.0.1:9",
            "-TOMATO_SELECTION_PREVIEW",
        ]
        app.launch()
        return app
    }

    /// A long press followed by a drag selects a range and offers the system's
    /// own copy action — not a one-item "复制" menu.
    func testLongPressDragSelectsPartOfAMessage() {
        let app = launch()
        let paragraph = app.staticTexts[Self.sample]
        XCTAssertTrue(paragraph.waitForExistence(timeout: 20), "the sample answer never painted")

        let start = paragraph.coordinate(withNormalizedOffset: CGVector(dx: 0.08, dy: 0.35))
        let end = paragraph.coordinate(withNormalizedOffset: CGVector(dx: 0.6, dy: 0.35))
        start.press(forDuration: 1.1, thenDragTo: end)

        // The blanket menu the rows used to attach is gone…
        XCTAssertFalse(
            app.menuItems["复制"].waitForExistence(timeout: 2),
            "the old blanket copy menu still steals the long press"
        )
        // …and the system's selection menu took the gesture instead.
        let systemCopy = app.menuItems.matching(
            NSPredicate(format: "label IN {'Copy', '拷贝', '拷貝', '複製'}")
        ).firstMatch
        XCTAssertTrue(systemCopy.waitForExistence(timeout: 6), "no selection menu appeared")

        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "长按拖选"
        shot.lifetime = .keepAlways
        add(shot)

        systemCopy.tap()

        app.buttons["selection.inspector"].tap()
        let report = app.staticTexts["selection.pasted"]
        XCTAssertTrue(report.waitForExistence(timeout: 5))
        let label = report.label
        let copiedCount = Self.copiedCount(in: label)
        XCTAssertGreaterThan(copiedCount, 0, "nothing reached the pasteboard: \(label)")
        XCTAssertLessThan(
            copiedCount, Self.sample.count,
            "the whole message was copied instead of the selected range: \(label)"
        )

        let copiedShot = XCTAttachment(screenshot: app.screenshot())
        copiedShot.name = "局部复制结果"
        copiedShot.lifetime = .keepAlways
        add(copiedShot)
    }

    /// A long prompt copies in full from its own control, and a short one keeps
    /// its bubble free of chrome.
    func testUserBubbleCopiesTheWholeShortMessageOnly() {
        let app = launch()
        let copies = app.buttons.matching(identifier: "chat.copy.user")
        XCTAssertTrue(copies.firstMatch.waitForExistence(timeout: 20), "a long prompt lost its copy control")
        // Two prompts are on the page; only the long one earns the control.
        XCTAssertEqual(copies.count, 1, "a short prompt must not carry the control")

        copies.firstMatch.tap()
        app.buttons["selection.inspector"].tap()
        let report = app.staticTexts["selection.pasted"]
        XCTAssertTrue(report.waitForExistence(timeout: 5))
        XCTAssertGreaterThan(
            Self.copiedCount(in: report.label), 30,
            "the whole prompt should reach the pasteboard: \(report.label)"
        )
    }

    /// The row still offers copy-all, now as a real button rather than a menu
    /// that would swallow the selection gesture.
    func testAnswerRowKeepsACopyControlOutsideTheText() {
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK", "-TOMATO_NO_NOTIFICATIONS",
            "-TOMATO_PREVIEW_PAIRING", "http://127.0.0.1:9",
            "-TOMATO_CHAT_STYLE_PREVIEW",
        ]
        app.launch()

        let copy = app.buttons["chat.copy.assistant"].firstMatch
        XCTAssertTrue(copy.waitForExistence(timeout: 20), "the answer row lost its copy control")
        copy.tap()
    }

    /// Reads the copied length out of the inspector's sentence.
    /// - Parameter label: "已复制 N 个字符：…".
    /// - Returns: N, or 0 when the sentence does not carry one.
    private static func copiedCount(in label: String) -> Int {
        guard let range = label.range(of: #"已复制 (\d+) 个字符"#, options: .regularExpression) else {
            return 0
        }
        let digits = label[range].filter(\.isNumber)
        return Int(digits) ?? 0
    }
}
