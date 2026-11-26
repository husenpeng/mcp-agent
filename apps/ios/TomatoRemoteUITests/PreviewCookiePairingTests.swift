//
//  PreviewCookiePairingTests.swift
//  TomatoRemoteUITests
//
//  `-TOMATO_PREVIEW_COOKIE` attaches a real signed cookie to the preview
//  pairing, so a simulator run — whose unsigned build has no keychain
//  entitlement and cannot complete the token exchange — still reaches the
//  paired phase with a credential the Host accepts.
//

import XCTest

final class PreviewCookiePairingTests: XCTestCase {
    /// With a cookie argument the launch skips the pairing screen entirely.
    func testPreviewCookieEntersThePairedPhase() {
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK",
            "-TOMATO_PREVIEW_PAIRING", "http://127.0.0.1:9",
            "-TOMATO_PREVIEW_COOKIE", "tomato-auth-test=v1.body.signature",
        ]
        app.launch()

        XCTAssertTrue(
            app.descendants(matching: .any)["home.header"].firstMatch.waitForExistence(timeout: 20),
            "the paired home never appeared"
        )
        XCTAssertFalse(
            app.textFields["pairing.link"].exists,
            "the pairing screen must not appear for a preview pairing"
        )
    }

    /// Without the cookie argument the preview pairing behaves as before:
    /// paired phase, empty credential, no pairing screen.
    func testPreviewPairingWithoutCookieStillSkipsThePairingScreen() {
        let app = XCUIApplication()
        app.launchArguments = [
            "-TOMATO_NO_LOCK",
            "-TOMATO_PREVIEW_PAIRING", "http://127.0.0.1:9",
        ]
        app.launch()

        XCTAssertTrue(app.descendants(matching: .any)["home.header"].firstMatch.waitForExistence(timeout: 20))
        XCTAssertFalse(app.textFields["pairing.link"].exists)
    }
}
