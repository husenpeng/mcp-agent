//
//  SessionReadLimitTests.swift
//  TomatoRemoteTests
//
//  A list read is bounded: a Host that stops answering ends the wait, so the
//  pull-to-refresh control cannot spin forever.
//

@testable import TomatoRemote
import XCTest

final class SessionReadLimitTests: XCTestCase {
    /// A read that answers inside the deadline returns its own value.
    func testFastReadReturnsItsValue() async {
        let value = await SessionReadLimit.withinDeadline(2) { "rows" }
        XCTAssertEqual(value, "rows")
    }

    /// A read that outlives the deadline ends the wait instead of spinning.
    func testSlowReadEndsAtTheDeadline() async {
        let started = Date()
        let value = await SessionReadLimit.withinDeadline(0.2) { () -> String in
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            return "rows"
        }
        XCTAssertNil(value, "a read past the deadline must not deliver rows")
        XCTAssertLessThan(Date().timeIntervalSince(started), 2, "the deadline did not end the wait")
    }
}