//
//  SessionListGroupsTests.swift
//  TomatoRemoteTests
//
//  What a forwarded change costs the Session list: the rows it names are folded
//  into the groups on screen, and the result matches a full regroup whenever the
//  list still holds the same rows.
//

@testable import TomatoRemote
import XCTest

final class SessionListGroupsTests: XCTestCase {
    /// A turn that starts moves its row into the running group ahead of the
    /// rows it outranks.
    func testStartingTurnJoinsTheRunningGroupInOrder() {
        let before = [
            row("a", updatedAt: 300),
            row("b", updatedAt: 200),
            row("c", updatedAt: 100, running: true),
        ]
        let groups = group(before)
        var after = before
        after[0].running = true
        let folded = SessionListGroups.folded(before, to: after, from: groups, query: "", changed: ["a"])
        XCTAssertEqual(folded?.running.map(\.sessionId), ["a", "c"])
        XCTAssertEqual(folded?.folders.flatMap(\.items).map(\.sessionId), ["b"])
        XCTAssertEqual(folded, regrouped(after))
    }

    /// A rename leaves the order alone and republishes the row's own value.
    func testRenameRepublishesOnlyThatRow() {
        let before = [row("a", updatedAt: 300), row("b", updatedAt: 200)]
        let groups = group(before)
        var after = before
        after[1] = retitled(after[1], "改名")
        let folded = SessionListGroups.folded(before, to: after, from: groups, query: "", changed: ["b"])
        XCTAssertEqual(folded?.folders.first?.items.map(\.displayTitle), ["a", "改名"])
        XCTAssertEqual(folded, regrouped(after))
    }

    /// Newer activity moves the row within its folder.
    func testNewerActivityReordersTheFolder() {
        let before = [row("a", updatedAt: 300), row("b", updatedAt: 200), row("c", updatedAt: 100)]
        let groups = group(before)
        var after = before
        after[2].updatedAt = 400
        let folded = SessionListGroups.folded(before, to: after, from: groups, query: "", changed: ["c"])
        XCTAssertEqual(folded?.folders.first?.items.map(\.sessionId), ["c", "a", "b"])
        XCTAssertEqual(folded?.folders.first?.latest, 400)
        XCTAssertEqual(folded, regrouped(after))
    }

    /// A turn ending returns the row to its folder, and the shelf takes the
    /// newest finished rows.
    func testEndingTurnReturnsToTheFolder() {
        let before = [row("a", updatedAt: 300, running: true), row("b", updatedAt: 200)]
        let groups = group(before)
        var after = before
        after[0].running = false
        let folded = SessionListGroups.folded(before, to: after, from: groups, query: "", changed: ["a"])
        XCTAssertTrue(folded?.running.isEmpty ?? false)
        XCTAssertEqual(folded?.folders.first?.items.map(\.sessionId), ["a", "b"])
        XCTAssertEqual(folded?.recent.map(\.sessionId), ["a", "b"])
        XCTAssertEqual(folded, regrouped(after))
    }

    /// A row that joins a folder the screen does not show yet is left to a full
    /// regroup.
    func testUnfiledFolderNeedsARegroup() {
        let before = [row("a", updatedAt: 300), row("b", updatedAt: 200)]
        let groups = group(before)
        var after = before
        after[1] = relocated(after[1], cwd: "/Users/me/other")
        XCTAssertNil(SessionListGroups.folded(before, to: after, from: groups, query: "", changed: ["b"]))
    }

    /// A change that adds a row is not folded at all.
    func testAddedRowNeedsARegroup() {
        let before = [row("a", updatedAt: 300)]
        let groups = group(before)
        let after = before + [row("b", updatedAt: 400)]
        XCTAssertNil(SessionListGroups.folded(before, to: after, from: groups, query: "", changed: ["b"]))
    }

    /// A rename that drops a row out of the search empties its folder, which the
    /// fold cannot remove in place; it declines and the caller regroups whole.
    func testSearchNarrowingRenameFallsBackToRegroup() {
        let before = [row("a", updatedAt: 300), row("b", updatedAt: 200)]
        let groups = group(before, query: "a")
        var after = before
        after[0] = retitled(after[0], "zzz")
        let folded = SessionListGroups.folded(before, to: after, from: groups, query: "a", changed: ["a"])
        XCTAssertNil(folded, "emptying a matched folder must fall back to a regroup")
        let regrouped = regrouped(after, query: "a")
        XCTAssertTrue(regrouped.folders.isEmpty)
        XCTAssertEqual(regrouped.recent.map(\.sessionId), ["a", "b"], "the shelf is not narrowed by the search")
    }

    /// A full regroup lists the running group, the folders, and the shelf, with
    /// subagent children and robot runs left out.
    func testRegroupExcludesChildAndRobotRows() {
        let rows = SessionListGroups.candidates([
            row("a", updatedAt: 300),
            row("child", updatedAt: 400, origin: "subagent"),
            row("robot", updatedAt: 500, robot: true),
        ])
        let groups = SessionListGroups.grouped(rows, query: "")
        XCTAssertEqual(groups.visible.map(\.sessionId), ["a", "a"])
    }

    /// Finished conversations are drawn below the running group, and the fold
    /// holds ten of them while the page shows three.
    func testFinishedListDrawsBelowRunningAndHoldsTen() {
        var rows = (1 ... 12).map { row("f\($0)", updatedAt: Double(100 - $0)) }
        rows.append(row("live", updatedAt: 500, running: true))
        let groups = SessionListGroups.grouped(SessionListGroups.candidates(rows), query: "")

        XCTAssertEqual(groups.running.map(\.sessionId), ["live"])
        XCTAssertEqual(groups.recent.count, SessionListGroups.recentExpandedLimit)
        XCTAssertEqual(SessionListGroups.recentCollapsedLimit, 3)
        XCTAssertEqual(SessionListGroups.recentExpandedLimit, 10)

        // The page order starts with the running group and puts the finished list
        // directly after it, so every finished row sits below the ongoing one.
        XCTAssertEqual(groups.visible.first?.sessionId, "live")
        XCTAssertEqual(
            Array(groups.visible.prefix(1 + groups.recent.count)).map(\.sessionId),
            ["live"] + groups.recent.map(\.sessionId)
        )
    }

    /// A forwarded change keeps the finished window at its expanded size, so an
    /// open fold never shrinks under the reader.
    func testFoldedFinishedWindowStaysAtItsExpandedSize() {
        let before = (1 ... 12).map { row("f\($0)", updatedAt: Double(100 - $0)) }
        let groups = group(before)
        var after = before
        after[0].updatedAt = 900
        let folded = SessionListGroups.folded(before, to: after, from: groups, query: "", changed: ["f1"])

        XCTAssertEqual(folded?.recent.count, SessionListGroups.recentExpandedLimit)
        XCTAssertEqual(folded, regrouped(after))
    }

    /// The fold and a full regroup agree on the same rows.
    private func regrouped(_ sessions: [SessionSummary], query: String = "") -> SessionListGroups {
        SessionListGroups.grouped(SessionListGroups.candidates(sessions), query: query)
    }

    /// The groups the page drew for one list.
    private func group(_ sessions: [SessionSummary], query: String = "") -> SessionListGroups {
        regrouped(sessions, query: query)
    }

    /// One row in the shared folder.
    private func row(
        _ id: String,
        updatedAt: Double,
        running: Bool = false,
        origin: String? = nil,
        robot: Bool = false
    ) -> SessionSummary {
        SessionSummary(
            sessionId: id,
            updatedAt: updatedAt,
            running: running,
            blank: false,
            agentAvailable: true,
            parentSessionId: origin == "subagent" ? "owner" : nil,
            formatStatus: "current",
            cwd: "/Users/me/work",
            origin: origin,
            projections: robot
                ? SessionSummary.Projections(kind: "sequenced", asOfSeq: 7, values: ["robotRun": .object([:])])
                : SessionSummary.Projections(kind: "chat", asOfSeq: 1, values: ["title": .string(id)])
        )
    }
}

/// Rebuild a row under a new display title; `projections` is immutable.
func retitled(_ row: SessionSummary, _ title: String) -> SessionSummary {
    SessionSummary(
        sessionId: row.sessionId,
        updatedAt: row.updatedAt,
        running: row.running,
        blank: row.blank,
        agentAvailable: row.agentAvailable,
        parentSessionId: row.parentSessionId,
        formatStatus: row.formatStatus,
        cwd: row.cwd,
        origin: row.origin,
        projections: SessionSummary.Projections(kind: "chat", asOfSeq: 9, values: ["title": .string(title)])
    )
}

/// Rebuild a row under a new working directory; `cwd` is immutable.
func relocated(_ row: SessionSummary, cwd: String) -> SessionSummary {
    SessionSummary(
        sessionId: row.sessionId,
        updatedAt: row.updatedAt,
        running: row.running,
        blank: row.blank,
        agentAvailable: row.agentAvailable,
        parentSessionId: row.parentSessionId,
        formatStatus: row.formatStatus,
        cwd: cwd,
        origin: row.origin,
        projections: row.projections
    )
}
