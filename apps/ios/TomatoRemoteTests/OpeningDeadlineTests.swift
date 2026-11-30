//
//  OpeningDeadlineTests.swift
//  TomatoRemoteTests
//
//  An opening that never arrives must say so instead of drawing a skeleton
//  forever: a Session created a moment ago looked like a conversation still
//  loading, so the reader never reached the composer to type in it.
//

@testable import TomatoRemote
import XCTest

final class OpeningDeadlineTests: XCTestCase {
    /// A silent opening reports itself once the deadline passes.
    func testSilentOpeningReportsItself() {
        XCTAssertFalse(OpeningDeadline.stalled(waited: 1, isLoadingInitial: true, rowsEmpty: true))
        XCTAssertTrue(OpeningDeadline.stalled(waited: OpeningDeadline.seconds, isLoadingInitial: true, rowsEmpty: true))
    }

    /// Nothing painted yet is the only case that reports: content that arrived,
    /// or an opening already resolved, is not stalled.
    func testOnlyAnUnpaintedOpeningIsStalled() {
        XCTAssertFalse(OpeningDeadline.stalled(
            waited: OpeningDeadline.seconds,
            isLoadingInitial: false,
            rowsEmpty: true
        ))
        XCTAssertFalse(OpeningDeadline.stalled(
            waited: OpeningDeadline.seconds,
            isLoadingInitial: true,
            rowsEmpty: false
        ))
    }

    /// The sentence names what the reader can act on and is the message the
    /// snapshot handler clears, so it has to stay a single constant.
    func testTimeoutMessageIsActionable() {
        XCTAssertTrue(OpeningDeadline.message.contains("重试"))
        XCTAssertTrue(OpeningDeadline.message.contains("Host"))
    }
}
