//
//  TranscriptIdentityTests.swift
//  TomatoRemoteTests
//
//  The transcript hands SwiftUI one identity per drawn position. Two children
//  sharing a LazyVStack identity is undefined behaviour and forces the stack to
//  re-lay, so every publish must yield unique identities; and the mobile
//  transcript shows the conclusion, never tool process.
//

@testable import TomatoRemote
import XCTest

final class TranscriptIdentityTests: XCTestCase {
    /// A repeated identity collapses to its newest record.
    func testDedupedKeepsNewestPerIdentity() {
        let first = ChatItem(id: "a", kind: .user, text: "one")
        let middle = ChatItem(id: "b", kind: .user, text: "two")
        var newest = ChatItem(id: "a", kind: .user, text: "three")
        newest.pending = true
        let records = TranscriptRecords.grouped([.single(first), .single(middle), .single(newest)])
        let unique = records.deduped()
        XCTAssertEqual(unique.entries.map(\.id), ["row-b", "row-a"])
        XCTAssertEqual(unique.entries.count, Set(unique.entries.map(\.id)).count)
        if case let .single(item) = unique.entries.last?.entry {
            XCTAssertEqual(item.text, "three", "dedupe kept the stale record")
        } else {
            XCTFail("expected the newest single row")
        }
    }

    /// A carried prefix that overlaps the fresh tail still yields unique ids.
    func testCarriedOverlapStaysUnique() {
        let a = ChatItem(id: "a", kind: .user, text: "one")
        let b = ChatItem(id: "b", kind: .user, text: "two")
        let before = TranscriptRecords.grouped([.single(a), .single(b)])
        let after = before.carried(over: [.single(a), .single(b), .single(a)]).deduped()
        XCTAssertEqual(after.entries.count, Set(after.entries.map(\.id)).count)
        XCTAssertEqual(after.entries.map(\.id), ["row-b", "row-a"])
    }

    /// Tool calls and results never become rows, and a merged page publishes
    /// unique identities.
    @MainActor
    func testConclusionOnlyPublishHasUniqueIdsAndNoToolRows() async {
        let chat = ChatModel(sessionId: "identity-test")
        chat.adoptPreview([
            event("user/message", seq: 1, extra: ["role": .string("user"), "source": .object(["kind": .string("user")]), "content": .array([.object(["type": .string("text"), "text": .string("问题")])])]),
            event("tool/call", seq: 2, extra: ["callId": .string("c1"), "name": .string("bash"), "arguments": .string(String(repeating: "x", count: 100_000))]),
            event("tool/result", seq: 3, extra: ["message": .object(["source": .object(["callId": .string("c1")]), "content": .array([.object(["type": .string("text"), "text": .string(String(repeating: "y", count: 100_000))])])])]),
            event("assistant/message", seq: 4, extra: ["message": .object(["role": .string("assistant"), "content": .array([.object(["type": .string("text"), "text": .string("结论")])])])]),
        ])
        let ids = chat.transcript.entries.map(\.id)
        XCTAssertEqual(ids.count, Set(ids).count, "publish produced duplicate LazyVStack identities")
        for record in chat.transcript.entries {
            if case let .single(item) = record.entry {
                XCTAssertNotEqual(item.kind, .tool, "a tool row reached the conclusion-only transcript")
            }
            if case .process = record.entry {
                XCTFail("a tool process capsule reached the conclusion-only transcript")
            }
        }
        XCTAssertFalse(chat.transcript.entries.isEmpty, "the conclusion was not drawn")
    }

    /// One wire event with the given type, sequence, and data fields.
    private func event(_ type: String, seq: Double, extra: [String: JSONValue]) -> JSONValue {
        var data = extra
        data["type"] = .string(type)
        return .object(["type": .string(type), "seq": .number(seq), "time": .number(seq * 1000), "data": .object(data)])
    }
}