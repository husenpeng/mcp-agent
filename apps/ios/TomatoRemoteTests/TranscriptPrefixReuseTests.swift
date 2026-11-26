//
//  TranscriptPrefixReuseTests.swift
//  TomatoRemoteTests
//
//  Prefix reuse follows the rows, not the window start: an append keeps the
//  closed prefix, while a prepended history page or an out-of-order insert
//  moves the window head and forces a full regroup. Reuse keyed by the window
//  start alone kept the old prefix after a prepend pinned at row zero, so the
//  fresh tail drew those rows a second time and the older page never appeared.
//

@testable import TomatoRemote
import XCTest

final class TranscriptPrefixReuseTests: XCTestCase {
    /// One turn: a prompt, a tool call, its result, and the answer. Only the
    /// prompt and the answer become rows on the conclusion-only transcript.
    private func turn(seq: Double) -> [JSONValue] {
        [
            .object([
                "type": .string("user/message"), "seq": .number(seq), "time": .number(seq * 1000),
                "data": .object([
                    "role": .string("user"),
                    "source": .object(["kind": .string("user")]),
                    "content": .array([.object(["type": .string("text"), "text": .string("第 \(Int(seq)) 条问题")])]),
                ]),
            ]),
            .object([
                "type": .string("tool/call"), "seq": .number(seq + 1), "time": .number(seq * 1000 + 200),
                "data": .object([
                    "callId": .string("c\(Int(seq))"), "name": .string("bash"), "arguments": .string("{}"),
                ]),
            ]),
            .object([
                "type": .string("tool/result"), "seq": .number(seq + 2), "time": .number(seq * 1000 + 400),
                "data": .object([
                    "message": .object([
                        "source": .object(["callId": .string("c\(Int(seq))")]),
                        "content": .array([.object(["type": .string("text"), "text": .string("ok")])]),
                    ]),
                ]),
            ]),
            .object([
                "type": .string("assistant/message"), "seq": .number(seq + 3), "time": .number(seq * 1000 + 600),
                "data": .object([
                    "message": .object([
                        "role": .string("assistant"),
                        "content": .array([.object(["type": .string("text"), "text": .string("第 \(Int(seq)) 条结论")])]),
                    ]),
                ]),
            ]),
        ]
    }

    /// `turns` consecutive turns starting at `start`, oldest first.
    private func page(start: Double, turns: Int) -> [JSONValue] {
        (0 ..< turns).flatMap { turn(seq: start + Double($0 * 4)) }
    }

    /// The ids the window draws: every row here is a user or assistant single,
    /// so one entry per row, in row order.
    @MainActor
    private func expectedIds(_ chat: ChatModel) -> [String] {
        chat.rows.dropFirst(chat.hiddenRowCount).prefix(240).map { "row-\($0.id)" }
    }

    /// A history page prepended while the window sits at row zero must appear
    /// once, in order, with the rows already on screen kept below it.
    @MainActor
    func testPrependAtHeadWindowDrawsOlderPageOnce() {
        let chat = ChatModel(sessionId: "prefix-prepend-head")
        chat.adoptPreview(page(start: 200, turns: 20))
        XCTAssertEqual(chat.hiddenRowCount, 0, "the opening page should fit one window")

        chat.debugPrependOlderPage(page(start: 100, turns: 20))

        let ids = chat.transcript.entries.map(\.id)
        XCTAssertEqual(ids, expectedIds(chat), "the prepended page was not drawn as the window head")
        XCTAssertEqual(ids.count, Set(ids).count, "publish produced duplicate LazyVStack identities")
        XCTAssertEqual(ids.first, "row-user-100.0")
        XCTAssertEqual(ids.last, "row-assistant-279.0")
        XCTAssertEqual(chat.debugRegroupedRows, chat.rows.count, "a moved window head must regroup whole")
    }

    /// A prepend after the window slid keeps every identity unique and lands
    /// the window on the page that was just loaded.
    @MainActor
    func testPrependAfterWindowSlideStaysUnique() {
        let chat = ChatModel(sessionId: "prefix-prepend-slid")
        chat.adoptPreview(page(start: 1000, turns: 130))
        XCTAssertEqual(chat.hiddenRowCount, 20, "260 rows leave 20 above the 240-row window")

        chat.debugPrependOlderPage(page(start: 900, turns: 20))

        let ids = chat.transcript.entries.map(\.id)
        XCTAssertEqual(ids, expectedIds(chat))
        XCTAssertEqual(ids.count, Set(ids).count, "publish produced duplicate LazyVStack identities")
        XCTAssertEqual(ids.first, "row-user-900.0", "the window should show the page just loaded")
        XCTAssertEqual(chat.debugRegroupedRows, 240, "a moved window head must regroup whole")
    }

    /// An appended turn reuses the closed prefix: only the new tail regroups.
    @MainActor
    func testAppendReusesClosedPrefix() {
        let chat = ChatModel(sessionId: "prefix-append")
        chat.adoptPreview(page(start: 200, turns: 20))

        for event in turn(seq: 300) {
            chat.debugMerge(event)
        }

        let ids = chat.transcript.entries.map(\.id)
        XCTAssertEqual(ids, expectedIds(chat))
        XCTAssertEqual(ids.count, Set(ids).count)
        XCTAssertEqual(ids.last, "row-assistant-303.0")
        XCTAssertLessThan(chat.debugRegroupedRows, chat.rows.count, "an append must reuse the closed prefix")
    }

    /// An out-of-order frame inserts above the window head through a rebuild;
    /// the moved head must not keep the old prefix, so the inserted row appears
    /// once, in order. The rebuild publishes twice (rebuild, then the seam's
    /// flush), so the regroup counter is read from the prepend tests instead.
    @MainActor
    func testOutOfOrderInsertDrawsInsertedRowOnce() {
        let chat = ChatModel(sessionId: "prefix-insert")
        chat.adoptPreview(page(start: 200, turns: 10))

        chat.debugMerge(turn(seq: 150)[0])

        let ids = chat.transcript.entries.map(\.id)
        XCTAssertEqual(ids, expectedIds(chat))
        XCTAssertEqual(ids.count, Set(ids).count)
        XCTAssertEqual(ids.first, "row-user-150.0")
        XCTAssertEqual(ids.last, "row-assistant-239.0")
    }
}
