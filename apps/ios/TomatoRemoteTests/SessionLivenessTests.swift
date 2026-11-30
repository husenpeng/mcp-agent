//
//  SessionLivenessTests.swift
//  TomatoRemoteTests
//
//  A finished turn must not keep a conversation "running": the slow list reading
//  closes a turn the event stream announced, but only if the read came after it.
//

@testable import TomatoRemote
import XCTest

final class SessionLivenessTests: XCTestCase {
    private let turnStart = 1_700_000_000_000.0

    private func date(_ ms: Double) -> Date {
        Date(timeIntervalSince1970: ms / 1000)
    }

    /// The stream says the turn is still going; no reading disagrees.
    func testStreamedTurnRunsUntilSomethingSaysOtherwise() {
        let liveness = SessionLiveness(streamed: true, streamChangedAt: turnStart, reading: nil, readAt: nil)
        XCTAssertTrue(liveness.running(now: date(turnStart + 5000)))
    }

    /// A reading taken after the turn started and reporting it ended closes it.
    func testReadingAfterTheTurnEndsIt() {
        let liveness = SessionLiveness(
            streamed: true,
            streamChangedAt: turnStart,
            reading: false,
            readAt: date(turnStart + 3000)
        )
        XCTAssertFalse(liveness.running(now: date(turnStart + 4000)))
    }

    /// A reading taken before the turn began knows nothing about it.
    func testReadingFromBeforeTheTurnIsIgnored() {
        let liveness = SessionLiveness(
            streamed: true,
            streamChangedAt: turnStart,
            reading: false,
            readAt: date(turnStart - 3000)
        )
        XCTAssertTrue(liveness.running(now: date(turnStart + 4000)))
    }

    /// A reading that still says running never closes the stream's turn.
    func testRunningReadingCannotEndATurn() {
        let liveness = SessionLiveness(
            streamed: true,
            streamChangedAt: turnStart,
            reading: true,
            readAt: date(turnStart + 3000)
        )
        XCTAssertTrue(liveness.running(now: date(turnStart + 4000)))
    }

    /// The stream's own end settles the turn whatever the list says.
    func testStreamedEndEndsTheTurn() {
        let liveness = SessionLiveness(
            streamed: false,
            streamChangedAt: turnStart,
            reading: true,
            readAt: date(turnStart + 3000)
        )
        XCTAssertFalse(liveness.running(now: date(turnStart + 4000)))
    }

    /// Without a word from the stream, a recent reading stands in.
    func testRecentReadingStandsIn() {
        let now = date(turnStart + 10000)
        XCTAssertTrue(SessionLiveness(streamed: nil, streamChangedAt: nil, reading: true, readAt: now).running(now: now))
        XCTAssertFalse(SessionLiveness(streamed: nil, streamChangedAt: nil, reading: false, readAt: now).running(now: now))
    }

    /// A reading that has gone stale cannot keep a screen waiting forever.
    func testStaleReadingStopsStandingIn() {
        let readAt = date(turnStart)
        let late = date(turnStart + SessionLiveness.readingTrustSeconds * 1000 + 1)
        XCTAssertFalse(SessionLiveness(streamed: nil, streamChangedAt: nil, reading: true, readAt: readAt).running(now: late))
    }

    /// A reading that says a turn runs reopens one the stream saw end only when
    /// it is younger than that end.
    func testReadingReopensOnlyWhenYoungerThanTheEnd() {
        let endedAt = turnStart + 5000
        XCTAssertFalse(SessionLiveness.readingReopens(endedAt: endedAt, readAt: date(endedAt - 1)))
        XCTAssertFalse(SessionLiveness.readingReopens(endedAt: endedAt, readAt: date(endedAt + 1999)))
        XCTAssertTrue(SessionLiveness.readingReopens(endedAt: endedAt, readAt: date(endedAt + 2000)))
    }
}
