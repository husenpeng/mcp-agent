//
//  SendPromptE2ETests.swift
//  TomatoRemoteUITests
//
//  End-to-end pictures of sending one prompt from the phone against a live
//  Host: the composer, the echo, the Turn while it runs, and the line it
//  settles on. The run reads its setup from `apps/ios/.derived/e2e-plan.json`
//  (base URL, cookie, Session, output folder, and the prompt) and writes one
//  PNG per picture there, each named with how many seconds after the send it
//  was taken; without the plan the test skips.
//
//  A picture is also measured: the share of its pixels that differ from the
//  page's own background. A screen that went blank reports a share near zero,
//  which the test fails on.
//

import UIKit
import XCTest

/// One end-to-end run's setup.
struct SendPromptPlan: Decodable {
    let base: String
    let cookie: String
    let session: String
    let out: String
    let send: String
}

final class SendPromptE2ETests: XCTestCase {
    /// `apps/ios/.derived/e2e-plan.json`, beside this file's project.
    private static var planURL: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent(".derived/e2e-plan.json")
    }

    private func plan() throws -> SendPromptPlan {
        guard FileManager.default.fileExists(atPath: Self.planURL.path) else {
            throw XCTSkip("no e2e plan at \(Self.planURL.path)")
        }
        return try JSONDecoder().decode(SendPromptPlan.self, from: Data(contentsOf: Self.planURL))
    }

    private func settle(_ seconds: Double) {
        Thread.sleep(forTimeInterval: seconds)
    }

    /// The share of pixels that are not the page's background color, sampled
    /// on a small copy of the picture.
    /// - Parameter image: one screenshot.
    /// - Returns: 0 for a blank page, growing with the ink on it.
    private func ink(_ image: UIImage) -> Double {
        let width = 48
        let height = 96
        guard let context = CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ), let source = image.cgImage else {
            return 1
        }
        context.draw(source, in: CGRect(x: 0, y: 0, width: width, height: height))
        guard let data = context.data else { return 1 }
        let pixels = data.bindMemory(to: UInt8.self, capacity: width * height * 4)
        let background = (pixels[0], pixels[1], pixels[2])
        var different = 0
        for pixel in 1 ..< width * height {
            let at = pixel * 4
            if abs(Int(pixels[at]) - Int(background.0)) > 12
                || abs(Int(pixels[at + 1]) - Int(background.1)) > 12
                || abs(Int(pixels[at + 2]) - Int(background.2)) > 12
            {
                different += 1
            }
        }
        return Double(different) / Double(width * height)
    }

    @discardableResult
    private func shoot(_ app: XCUIApplication, _ plan: SendPromptPlan, _ name: String) -> Double {
        let screenshot = app.screenshot()
        let share = ink(screenshot.image)
        do {
            try FileManager.default.createDirectory(atPath: plan.out, withIntermediateDirectories: true)
            try screenshot.pngRepresentation
                .write(to: URL(fileURLWithPath: plan.out).appendingPathComponent("\(name).png"))
        } catch {
            XCTFail("could not write \(name): \(error)")
        }
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        return share
    }

    func testSendPromptPictures() throws {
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

        // 1. An empty conversation: the composer and the welcome words.
        let field = app.descendants(matching: .any).matching(
            NSPredicate(format: "placeholderValue == '给 Tomato 发消息'")
        ).firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 30), "the composer never appeared")
        let send = app.buttons["composer.send"].firstMatch
        XCTAssertTrue(send.waitForExistence(timeout: 10), "the Send button never appeared")
        settle(1.5)
        let before = shoot(app, plan, "01-before-send")
        XCTAssertGreaterThan(before, 0.01, "the conversation was blank before anything was sent")

        // 2. Type and send.
        field.tap()
        settle(0.8)
        field.typeText(plan.send)
        settle(0.6)
        shoot(app, plan, "02-typed")
        let sent = Date()
        send.tap()

        // 3. The screen in the seconds after: the echo, then the Turn's card.
        //    Each picture is measured; a blank one fails the test.
        var elapsed = 0.0
        for mark in [0.4, 1.0, 2.0, 3.5, 6.0, 10.0] {
            let wait = mark - elapsed
            if wait > 0 {
                settle(wait)
            }
            elapsed = mark
            let share = shoot(app, plan, String(format: "03-after-send-%04.1fs", mark))
            XCTAssertEqual(app.state, .runningForeground, "the app left the foreground \(mark) s after the send")
            XCTAssertGreaterThan(share, 0.01, "the screen was blank \(mark) s after the send")
        }

        // 4. The Turn settles on its line.
        let running = app.buttons.matching(NSPredicate(format: "label BEGINSWITH '进行中'")).firstMatch
        _ = running.waitForExistence(timeout: 5)
        let settled = NSPredicate(format: "NOT label BEGINSWITH '进行中'")
        if running.exists {
            _ = XCTWaiter.wait(for: [expectation(for: settled, evaluatedWith: running)], timeout: 120)
        }
        settle(1)
        let after = shoot(app, plan, "04-settled-\(Int(Date().timeIntervalSince(sent)))s")
        XCTAssertGreaterThan(after, 0.01, "the screen was blank once the Turn settled")
        // A settled Turn returns the composer to Send; a wait that never ends
        // leaves Stop on screen with the header still counting.
        XCTAssertTrue(app.buttons["composer.send"].firstMatch.waitForExistence(timeout: 10), "Send did not come back")
        XCTAssertFalse(app.buttons["composer.stop"].firstMatch.exists, "Stop is still offered after the Turn settled")
    }
}
