//
//  TranscriptGroupIdentityTests.swift
//  TomatoRemoteTests
//
//  A process group keeps one identity while its turn appends calls. The id
//  keyed by the group's LAST row changed on every tool arrival, so the lazy
//  stack removed and re-inserted the whole group each time — the shake the
//  transcript showed while a turn wrote tool messages.
//

@testable import TomatoRemote
import XCTest

final class TranscriptGroupIdentityTests: XCTestCase {
    private func call(_ id: String) -> ChatItem {
        ChatItem(id: id, kind: .tool, text: "", tool: ToolDetail(callId: id, name: "bash", arguments: "{}", status: .done))
    }

    private func note(_ id: String) -> ChatItem {
        ChatItem(id: id, kind: .assistant, text: "先看一下")
    }

    /// Appending a call to a live group must not change its identity.
    func testAppendingCallsKeepsGroupIdentity() {
        let first = ProcessHole(notes: [], steps: [call("t1")], running: true, open: true)
        let grown = ProcessHole(notes: [], steps: [call("t1"), call("t2"), call("t3")], running: true, open: true)

        XCTAssertEqual(TranscriptEntry.process(first).id, TranscriptEntry.process(grown).id)
    }

    /// Narration arriving before the first call also keeps the identity: the
    /// group is keyed by the first row it owns, notes included.
    func testNarrationThenCallsKeepGroupIdentity() {
        let notesOnly = ProcessHole(notes: [note("n1")], steps: [], running: true, open: false)
        let withCalls = ProcessHole(notes: [note("n1")], steps: [call("t1")], running: true, open: true)

        XCTAssertEqual(TranscriptEntry.process(notesOnly).id, TranscriptEntry.process(withCalls).id)
    }

    /// Two different turns keep different identities even when their newest
    /// call ids would collide across regroupings.
    func testDifferentGroupsKeepDifferentIdentities() {
        let a = ProcessHole(notes: [], steps: [call("a1")], running: false, open: false)
        let b = ProcessHole(notes: [], steps: [call("b1")], running: false, open: false)

        XCTAssertNotEqual(TranscriptEntry.process(a).id, TranscriptEntry.process(b).id)
    }

    /// A settled group's identity survives the fold closing (steps unchanged).
    func testFoldChangeKeepsIdentity() {
        let open = ProcessHole(notes: [note("n")], steps: [call("t1"), call("t2")], running: false, open: true)
        let closed = ProcessHole(notes: [note("n")], steps: [call("t1"), call("t2")], running: false, open: false)

        XCTAssertEqual(TranscriptEntry.process(open).id, TranscriptEntry.process(closed).id)
    }
}