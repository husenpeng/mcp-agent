//
//  TranscriptLayoutTests.swift
//  TomatoRemoteTests
//
//  A followed transcript keeps the newest text in view: it pins the end of the
//  page, and treats a shorter page as a fold to re-anchor.
//

@testable import TomatoRemote
import XCTest

final class TranscriptLayoutTests: XCTestCase {
    /// The newest text is followed at the end of the page, stream or not.
    func testFollowedTranscriptPinsThePageEnd() {
        let streaming = transcriptScrollPlan(streamingID: "streaming", entries: ["row-u", "process-a"], bottomID: "bottom")
        XCTAssertEqual(streaming, .follow(id: "bottom"))
        XCTAssertEqual(streaming.anchor, AnyHashable("bottom"))

        let settled = transcriptScrollPlan(streamingID: nil, entries: ["row-u", "row-a"], bottomID: "bottom")
        XCTAssertEqual(settled, .follow(id: "bottom"))
        XCTAssertTrue(settled.isScrolling)
    }

    /// Nothing on the page means nothing to follow.
    func testEmptyTranscriptHasNoAnchor() {
        XCTAssertEqual(transcriptScrollPlan(streamingID: nil, entries: [], bottomID: "bottom"), .nothing)
        XCTAssertNil(TranscriptScrollPlan.nothing.anchor)
        XCTAssertFalse(TranscriptScrollPlan.nothing.isScrolling)
    }

    /// A hold never moves the page.
    func testHoldMovesNothing() {
        XCTAssertNil(TranscriptScrollPlan.hold.anchor)
        XCTAssertFalse(TranscriptScrollPlan.hold.isScrolling)
    }

    /// A fold that shortens the page is the shake a followed scroll re-anchors on.
    func testShrinkingPageAsksForAnAnchor() {
        XCTAssertTrue(transcriptShrank(contentHeight: 2400, to: 1700))
        XCTAssertFalse(transcriptShrank(contentHeight: 1700, to: 2400))
    }

    /// Rounding in the layout pass is not a fold.
    func testRoundingIsNotAFold() {
        XCTAssertFalse(transcriptShrank(contentHeight: 1700, to: 1699.5))
        XCTAssertTrue(transcriptShrank(contentHeight: 1700, to: 1695))
    }

    /// Repeating the same measurement must not invalidate the view again.
    func testDuplicateHeightHasNoUpdate() {
        XCTAssertNil(transcriptHeightUpdate(previousHeight: 1700, nextHeight: 1700, followsBottom: true))
        XCTAssertNil(transcriptHeightUpdate(previousHeight: 1700, nextHeight: .nan, followsBottom: true))
        XCTAssertNil(transcriptHeightUpdate(previousHeight: 1700, nextHeight: .infinity, followsBottom: true))
    }

    /// Growth is recorded without asking for the shrink recovery path.
    func testGrowingHeightOnlyRecordsTheMeasurement() {
        XCTAssertEqual(
            transcriptHeightUpdate(previousHeight: 1700, nextHeight: 2400, followsBottom: true),
            TranscriptHeightUpdate(height: 2400, shouldFollowBottom: false)
        )
    }

    /// A real shrink joins the coalesced follow only while the reader follows.
    func testShrinkingHeightCoalescesOnlyAnActiveFollow() {
        XCTAssertEqual(
            transcriptHeightUpdate(previousHeight: 2400, nextHeight: 1700, followsBottom: true),
            TranscriptHeightUpdate(height: 1700, shouldFollowBottom: true)
        )
        XCTAssertEqual(
            transcriptHeightUpdate(previousHeight: 2400, nextHeight: 1700, followsBottom: false),
            TranscriptHeightUpdate(height: 1700, shouldFollowBottom: false)
        )
    }

    /// Fractional height changes inside the margin do not flip the body input.
    func testOverflowChangesOnlyOutsideTheMargin() {
        XCTAssertFalse(transcriptOverflowsViewport(contentHeight: 604, viewportHeight: 600))
        XCTAssertTrue(transcriptOverflowsViewport(contentHeight: 605, viewportHeight: 600))
        XCTAssertFalse(transcriptOverflowsViewport(contentHeight: 603, viewportHeight: 600))
    }

    /// A reader approaching within 30 pt asks for one page; opening geometry,
    /// an in-flight request, and the absence of older history never do.
    func testEarlierLoadingUsesReaderDrivenThirtyPointThreshold() {
        XCTAssertTrue(shouldLoadEarlier(scrollOffset: 30, readerInitiated: true, hasEarlier: true, isLoading: false))
        XCTAssertTrue(shouldLoadEarlier(scrollOffset: 0, readerInitiated: true, hasEarlier: true, isLoading: false))
        XCTAssertFalse(shouldLoadEarlier(scrollOffset: 30.1, readerInitiated: true, hasEarlier: true, isLoading: false))
        XCTAssertFalse(shouldLoadEarlier(scrollOffset: 20, readerInitiated: false, hasEarlier: true, isLoading: false))
        XCTAssertFalse(shouldLoadEarlier(scrollOffset: 20, readerInitiated: true, hasEarlier: false, isLoading: false))
        XCTAssertFalse(shouldLoadEarlier(scrollOffset: 20, readerInitiated: true, hasEarlier: true, isLoading: true))
    }

    /// The alignment is a fact about the conversation, not about the dock: a
    /// page taller than its scrollport reads from the newest line, and one that
    /// fits reads from the top.
    func testContentAnchorFollowsThePageHeight() {
        XCTAssertEqual(transcriptContentAnchor(contentHeight: 2400, viewportHeight: 700), .bottom)
        XCTAssertEqual(transcriptContentAnchor(contentHeight: 400, viewportHeight: 700), .top)
        // The tolerance keeps a page that exactly fills the scrollport from
        // being treated as scrollable, which is what left a blank band above the
        // first message.
        XCTAssertEqual(transcriptContentAnchor(contentHeight: 702, viewportHeight: 700), .top)
        XCTAssertEqual(transcriptContentAnchor(contentHeight: 705, viewportHeight: 700), .bottom)
    }

    /// History restoration must use the same identity as the LazyVStack row.
    func testHistoryAnchorUsesRenderedRecordIdentity() {
        let first = ChatItem(id: "message-a", kind: .user, text: "first")
        let second = ChatItem(id: "message-b", kind: .assistant, text: "second")
        let records = TranscriptRecords.grouped([.single(first), .single(second)])
        XCTAssertEqual(transcriptHistoryAnchorID(entries: records.entries), "row-message-a")
    }
}
