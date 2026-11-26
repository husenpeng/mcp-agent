//
//  SessionListSliceTests.swift
//  TomatoRemoteTests
//
//  What a published change hands each section: a group whose rows did not move
//  keeps the slice it drew, so the section around it is not evaluated again.
//

@testable import TomatoRemote
import XCTest

@MainActor
final class SessionListSliceTests: XCTestCase {
    /// A rename in one folder leaves every other folder's slice equal.
    func testUnchangedFoldersKeepTheirSlice() async throws {
        let model = SessionListModel()
        let rows = [
            row("a1", folder: "alpha", updatedAt: 600),
            row("a2", folder: "alpha", updatedAt: 500),
            row("b1", folder: "beta", updatedAt: 400),
            row("b2", folder: "beta", updatedAt: 300),
        ]
        model.apply(rows, query: "")
        try await waitForGroups(model)
        let before = model.folderSections
        XCTAssertEqual(before.count, 2)

        var renamed = rows
        renamed[0] = retitled(renamed[0], "改名")
        model.apply(renamed, query: "", changed: ["a1"])
        let after = model.folderSections

        let betaBefore = before.first { $0.id == "/Users/me/beta" }
        let betaAfter = after.first { $0.id == "/Users/me/beta" }
        XCTAssertEqual(betaBefore, betaAfter, "the untouched folder's slice changed")
        let alphaBefore = before.first { $0.id == "/Users/me/alpha" }
        let alphaAfter = after.first { $0.id == "/Users/me/alpha" }
        XCTAssertNotEqual(alphaBefore, alphaAfter, "the renamed folder's slice did not change")
    }

    /// A change below the running group leaves the running slice equal.
    func testRunningSliceSurvivesAnIdleRename() async throws {
        let model = SessionListModel()
        let rows = [
            row("run", folder: "alpha", updatedAt: 600, running: true),
            row("idle", folder: "beta", updatedAt: 400),
        ]
        model.apply(rows, query: "")
        try await waitForGroups(model)
        let runningBefore = model.runningRows

        var renamed = rows
        renamed[1] = retitled(renamed[1], "改名")
        model.apply(renamed, query: "", changed: ["idle"])

        XCTAssertEqual(model.runningRows, runningBefore, "the running slice changed with an idle rename")
    }

    /// Wait for the throttled off-main grouping to land.
    private func waitForGroups(_ model: SessionListModel) async throws {
        for _ in 0 ..< 40 where model.groups == .empty {
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        XCTAssertNotEqual(model.groups, .empty, "the grouping never landed")
    }

    /// One row in a named folder.
    private func row(_ id: String, folder: String, updatedAt: Double, running: Bool = false) -> SessionSummary {
        SessionSummary(
            sessionId: id,
            updatedAt: updatedAt,
            running: running,
            blank: false,
            agentAvailable: true,
            parentSessionId: nil,
            formatStatus: "current",
            cwd: "/Users/me/\(folder)",
            origin: "user",
            projections: SessionSummary.Projections(kind: "chat", asOfSeq: 1, values: ["title": .string(id)])
        )
    }
}