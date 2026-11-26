//
//  TranscriptStorageTests.swift
//  TomatoRemoteTests
//
//  A multi-megabyte answer must not stay resident in full: the fold bounds the
//  stored text and marks the row, while a normal answer is kept verbatim.
//

@testable import TomatoRemote
import XCTest

final class TranscriptStorageTests: XCTestCase {
    /// An oversized answer is bounded in memory and flagged; a small one is not.
    @MainActor
    func testOversizedAnswerIsBoundedAndFlagged() async {
        let chat = ChatModel(sessionId: "storage-test")
        let huge = String(repeating: "x", count: 1_000_000)
        chat.adoptPreview([
            answer(seq: 1, text: huge),
            answer(seq: 2, text: "正常结论"),
        ])
        let rows = chat.transcript.entries.compactMap { record -> ChatItem? in
            if case let .single(item) = record.entry, item.kind == .assistant { return item }
            return nil
        }
        XCTAssertEqual(rows.count, 2)
        let bounded = rows.first
        let normal = rows.last
        XCTAssertEqual(bounded?.storedTruncated, true, "the oversized answer was not flagged")
        XCTAssertLessThan(bounded?.text.utf8.count ?? .max, 300_000, "the oversized answer stayed resident in full")
        XCTAssertEqual(normal?.storedTruncated, false)
        XCTAssertEqual(normal?.text, "正常结论")
    }

    /// One assistant wire event carrying the given text.
    private func answer(seq: Double, text: String) -> JSONValue {
        .object([
            "type": .string("assistant/message"),
            "seq": .number(seq),
            "time": .number(seq * 1000),
            "data": .object([
                "message": .object([
                    "role": .string("assistant"),
                    "content": .array([.object(["type": .string("text"), "text": .string(text)])]),
                ]),
            ]),
        ])
    }
}