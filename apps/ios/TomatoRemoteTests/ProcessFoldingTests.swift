//
//  ProcessFoldingTests.swift
//  TomatoRemoteTests
//
//  A live turn shows the calls it is making; a settled one folds them away, and
//  the reader's own tap is the only thing that overrules either.
//

@testable import TomatoRemote
import XCTest

final class ProcessFoldingTests: XCTestCase {
    private func call(_ id: String) -> ChatItem {
        ChatItem(id: id, kind: .tool, text: "", tool: ToolDetail(callId: id, name: "bash", arguments: "{}", status: .done))
    }

    private func note(_ id: String) -> ChatItem {
        ChatItem(id: id, kind: .assistant, text: "先看一下")
    }

    private func context(_ id: String) -> ChatItem {
        ChatItem(id: id, kind: .context, text: "注入")
    }

    /// The turn that is calling keeps its calls open, narration or not.
    func testLiveTurnShowsItsCalls() {
        XCTAssertTrue(ProcessFolding.callsOpen(steps: [context("c"), call("t")], live: true, running: false, remembered: nil))
        XCTAssertTrue(ProcessFolding.callsOpen(steps: [call("t1"), call("t2")], live: true, running: true, remembered: nil))
    }

    /// A settled turn folds its calls even while the group is the newest one.
    func testSettledTurnFoldsItsCalls() {
        XCTAssertFalse(ProcessFolding.callsOpen(steps: [call("t")], live: false, running: true, remembered: nil))
    }

    /// A tap during the turn closes the list the turn opened.
    func testTapDuringALiveTurnClosesIt() {
        XCTAssertFalse(ProcessFolding.callsOpen(steps: [call("t")], live: true, running: true, remembered: nil, tapped: true))
        XCTAssertFalse(ProcessFolding.callsOpen(steps: [call("t")], live: true, running: false, remembered: nil, tapped: true))
    }

    /// A tap on a settled turn opens it.
    func testTapOnASettledTurnOpensIt() {
        XCTAssertTrue(ProcessFolding.callsOpen(steps: [call("t")], live: false, running: false, remembered: nil, tapped: true))
    }

    /// A remembered choice is honoured over the default.
    func testRememberedChoiceWins() {
        XCTAssertTrue(ProcessFolding.callsOpen(steps: [call("t")], live: false, running: false, remembered: true))
        XCTAssertFalse(ProcessFolding.callsOpen(steps: [call("t")], live: true, running: true, remembered: false))
    }

    /// Injected context with no call behind it stays a plain row.
    func testContextOnlyGroupNeverOpens() {
        XCTAssertFalse(ProcessFolding.callsOpen(steps: [context("c")], live: true, running: true, remembered: nil))
        XCTAssertTrue(ProcessFolding.callsOpen(steps: [context("c")], live: false, running: false, remembered: true))
    }

    /// The hole a grouping builds carries the resolved fold for its view.
    func testHoleCarriesTheFold() {
        let hole = ProcessFolding.hole(notes: [note("n")], steps: [call("t")], live: true, running: false, remembered: nil)
        XCTAssertTrue(hole.open)
        XCTAssertEqual(hole.notes.map(\.id), ["n"])
    }
}
