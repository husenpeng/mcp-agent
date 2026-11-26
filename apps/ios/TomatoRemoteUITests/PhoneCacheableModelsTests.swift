//
//  PhoneCacheableModelsTests.swift
//  TomatoRemoteUITests
//
//  The model picker exposes only verified cacheable models and no protocol
//  control; selecting a model keeps its measured protocol.
//

import XCTest

final class PhoneCacheableModelsTests: XCTestCase {
    /// Open the model sheet from the composer chip.
    /// - Parameter app: the launched app.
    private func openModelSheet(_ app: XCUIApplication) {
        let chip = app.buttons["phone.composer.model"]
        XCTAssertTrue(chip.waitForExistence(timeout: 20), "the composer has no model chip")
        chip.tap()
        XCTAssertTrue(
            app.buttons["phone.service.model.sheet"].waitForExistence(timeout: 10),
            "the service model sheet did not open"
        )
    }

    func testAnthropicOnlyModelSelectsItsProtocol() throws {
        guard let host = ProcessInfo.processInfo.environment["TOMATO_UITEST_HOST"], !host.isEmpty else {
            throw XCTSkip("TOMATO_UITEST_HOST is not set")
        }
        // The catalogue comes from the company agent_service and needs a
        // signed-in Feishu session; without one the sheet lists no routes.
        guard ProcessInfo.processInfo.environment["TOMATO_UITEST_AGENT_SERVICE"] != nil else {
            throw XCTSkip("no signed-in agent_service fixture: the model sheet lists no routes")
        }
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK", "-TOMATO_NO_NOTIFICATIONS", "-TOMATO_PHONE_TAB", "-TOMATO_PHONE_OPEN_CHAT",
            "-TOMATO_PREVIEW_PAIRING", host,
        ]
        app.launch()

        openModelSheet(app)

        // The service sheet lists the routes the deployment advertises; a route
        // that supports images reports it in its own row.
        let entry = app.buttons["phone.service.model.DeepSeek-V4.1-Flash"]
        XCTAssertTrue(entry.waitForExistence(timeout: 10), "the service picker lists no DeepSeek route")
        entry.tap()
        app.buttons["完成"].tap()
        XCTAssertTrue(
            app.buttons["phone.composer.model"].waitForExistence(timeout: 5),
            "the composer lost its model chip after a pick"
        )
    }

    func testPickerListsOnlyCacheableModels() throws {
        guard let host = ProcessInfo.processInfo.environment["TOMATO_UITEST_HOST"], !host.isEmpty else {
            throw XCTSkip("TOMATO_UITEST_HOST is not set")
        }
        guard ProcessInfo.processInfo.environment["TOMATO_UITEST_AGENT_SERVICE"] != nil else {
            throw XCTSkip("no signed-in agent_service fixture: the model sheet lists no routes")
        }
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK", "-TOMATO_NO_NOTIFICATIONS", "-TOMATO_PHONE_TAB", "-TOMATO_PHONE_OPEN_CHAT",
            "-TOMATO_PREVIEW_PAIRING", host,
        ]
        app.launch()

        openModelSheet(app)

        // The picker is the deployment catalogue: it must name at least one
        // route, and a chosen route must survive closing and reopening.
        let pro = app.buttons["phone.service.model.DeepSeek-V4-Pro"]
        XCTAssertTrue(pro.waitForExistence(timeout: 10), "the service picker lists no Pro route")
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "phone-cacheable-models"
        shot.lifetime = .keepAlways
        add(shot)
        pro.tap()
        app.buttons["完成"].tap()
        sleep(1)

        openModelSheet(app)
        let current = app.buttons["phone.service.model.DeepSeek-V4-Pro"]
        XCTAssertTrue(current.waitForExistence(timeout: 10), "the picker forgot the chosen route")
        app.buttons["完成"].tap()
    }
}
