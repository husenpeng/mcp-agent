//
//  TranscriptScrollJitterTests.swift
//  TomatoRemoteTests
//
//  A followed transcript shook in place while a turn wrote: a fractional
//  re-measure of the same layout was read as a new page height, queued another
//  follow move, and the two moves fought over the same offset. A bounce at the
//  end of the page was read as the reader leaving the newest message, which
//  released the follow and made the page jerk back up as a turn's files landed.
//

@testable import TomatoRemote
import XCTest

final class TranscriptScrollJitterTests: XCTestCase {
    /// A third of a point is rounding, not a new page height.
    func testFractionalRemeasureDoesNotQueueAFollow() {
        XCTAssertNil(
            transcriptHeightUpdate(previousHeight: 1000, nextHeight: 1000.3, followsBottom: true),
            "a sub-point re-measure must not queue a move"
        )
        XCTAssertNil(
            transcriptHeightUpdate(previousHeight: 1000, nextHeight: 999.6, followsBottom: false)
        )
    }

    /// A settled fold that really shortened the page asks the queue to follow.
    func testShrinkAboveToleranceFollowsBottom() throws {
        let update = try XCTUnwrap(
            transcriptHeightUpdate(previousHeight: 1200, nextHeight: 900, followsBottom: true)
        )
        XCTAssertEqual(update.height, 900)
        XCTAssertTrue(update.shouldFollowBottom, "a shrink on a followed page re-anchors the end")
    }

    /// Growth is followed by the entrants that append rows, not by the height
    /// callback: a growing answer must not queue a second move per chunk.
    func testGrowthIsRecordedWithoutAnotherFollow() throws {
        let update = try XCTUnwrap(
            transcriptHeightUpdate(previousHeight: 900, nextHeight: 1200, followsBottom: true)
        )
        XCTAssertEqual(update.height, 1200)
        XCTAssertFalse(update.shouldFollowBottom, "growth alone must not queue a second move")
    }

    /// A shrink while the reader is away from the end changes the height but
    /// never pulls the page back down to the newest message.
    func testShrinkWithoutFollowingStaysPut() throws {
        let update = try XCTUnwrap(
            transcriptHeightUpdate(previousHeight: 1200, nextHeight: 900, followsBottom: false)
        )
        XCTAssertFalse(update.shouldFollowBottom, "a reader reading older messages must not be moved")
    }

    /// The follow plan names the end-of-page marker, which sits below a turn's
    /// files card — a row's estimated bottom landed the page on the card's top.
    func testFollowPlanPinsTheEndOfPageMarker() {
        let plan = transcriptScrollPlan(
            streamingID: nil,
            entries: ["row-1", "row-2"],
            bottomID: transcriptBottomID
        )
        XCTAssertEqual(plan.anchor, AnyHashable(transcriptBottomID))
    }
}
