//
//  TranscriptRecordTests.swift
//  TomatoRemoteTests
//
//  What a transcript publish hands the lazy stack: a position the publish did
//  not rewrite keeps the record it drew, so only changed rows re-evaluate.
//

@testable import TomatoRemote
import XCTest

final class TranscriptRecordTests: XCTestCase {
    /// An unchanged position keeps its record; a settled tool does not.
    ///
    /// A row's text is fixed at creation, so the publish hot path compares
    /// identity plus tool settlement rather than walking the text; the change
    /// that republishes a row is its tool settling, modelled here.
    func testCarryKeepsUnchangedPositions() {
        let first = ChatItem(id: "u1", kind: .user, text: "问题")
        var running = ChatItem(id: "t1", kind: .tool, text: "")
        running.tool = ToolDetail(callId: "t1", name: "bash", arguments: "{}", status: .running)
        let entries: [TranscriptEntry] = [.single(first), .single(running)]
        let before = TranscriptRecords.grouped(entries)

        var settled = running
        settled.tool = ToolDetail(callId: "t1", name: "bash", arguments: "{}", result: "ok", status: .done)
        let after = before.carried(over: [.single(first), .single(settled)])

        XCTAssertEqual(after.entries[0], before.entries[0], "the untouched row's record changed")
        XCTAssertNotEqual(after.entries[1], before.entries[1], "the settled tool kept its old record")
        XCTAssertEqual(after.entries.map(\.id), before.entries.map(\.id), "the positions' identities moved")
    }

    /// A hole that grew keeps its identity but not its record.
    func testGrowingHoleKeepsIdentity() {
        let note = ChatItem(id: "a1", kind: .assistant, text: "说明")
        let call = ChatItem(id: "t1", kind: .tool, text: "")
        let hole = ProcessHole(notes: [note], steps: [call], running: true, open: true)
        let before = TranscriptRecords.grouped([.process(hole)])

        var nextCall = ChatItem(id: "t2", kind: .tool, text: "")
        nextCall.turn = 1
        let grown = ProcessHole(notes: [note], steps: [call, nextCall], running: true, open: true)
        let after = before.carried(over: [.process(grown)])

        XCTAssertEqual(after.entries[0].id, before.entries[0].id, "the growing hole changed identity")
        XCTAssertNotEqual(after.entries[0], before.entries[0], "the grown hole kept its old record")
    }

    /// An empty previous grouping builds every record fresh.
    func testFirstGroupingBuildsAll() {
        let item = ChatItem(id: "u1", kind: .user, text: "问题")
        let records = TranscriptRecords.empty.carried(over: [.single(item)])
        XCTAssertEqual(records.entries.count, 1)
        XCTAssertEqual(records.entries[0].entry, .single(item))
    }
}