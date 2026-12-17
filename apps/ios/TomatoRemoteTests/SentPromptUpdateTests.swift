//
//  SentPromptUpdateTests.swift
//  TomatoRemoteTests
//
//  A prompt this phone sends is one new position in the transcript, and the
//  Host's recorded copy of it updates that position: the list never republishes
//  the conversation or draws the prompt twice.
//

@testable import TomatoRemote
import XCTest

@MainActor
final class SentPromptUpdateTests: XCTestCase {
    /// One prompt, recorded the way a history page carries it.
    private func userEvent(seq: Double, text: String, requestId: String? = nil) -> JSONValue {
        let source: JSONValue = requestId.map { .object(["kind": .string("user"), "rpcId": .string($0)]) }
            ?? .object(["kind": .string("user")])
        return .object([
            "type": .string("user/message"),
            "seq": .number(seq),
            "time": .number(seq * 1000),
            "data": .object([
                "role": .string("user"),
                "source": source,
                "content": .array([.object(["type": .string("text"), "text": .string(text)])]),
            ]),
        ])
    }

    /// Sending draws one new position: the records already on screen keep their
    /// identity, and the window is not regrouped for the bubble.
    func testSendingAppendsOnePosition() {
        let chat = ChatModel(sessionId: "sent-append")
        chat.adoptPreview([userEvent(seq: 1, text: "先问一句")])
        let drawn = chat.transcript.entries.map(\.id)
        let rows = chat.rows.count

        let requestId = UUID().uuidString
        let id = chat.debugSendPrompt(text: "刚发的一句", requestId: requestId)

        XCTAssertEqual(chat.rows.count, rows + 1, "sending did not append exactly one row")
        XCTAssertEqual(chat.rows.last?.id, id)
        XCTAssertEqual(chat.rows.last?.pending, true, "the bubble must read as still travelling")
        XCTAssertEqual(chat.transcript.entries.count, drawn.count + 1, "sending drew more than one position")
        XCTAssertEqual(Array(chat.transcript.entries.map(\.id).dropLast()), drawn, "positions above the prompt were rewritten")
        XCTAssertEqual(chat.transcript.entries.last?.id, "row-\(id)")
        XCTAssertEqual(chat.debugAppendedPrompts, 1, "the publish regrouped the window instead of appending")
    }

    /// The recorded message carries the request identity the phone chose, so it
    /// updates the bubble the reader is watching instead of replacing it.
    func testTheRecordedCopyUpdatesTheSentBubble() {
        let chat = ChatModel(sessionId: "sent-echo")
        chat.adoptPreview([userEvent(seq: 1, text: "先问一句")])
        let requestId = UUID().uuidString
        let id = chat.debugSendPrompt(text: "刚发的一句", requestId: requestId)
        let drawn = chat.transcript.entries.map(\.id)

        chat.debugMerge(userEvent(seq: 9, text: "刚发的一句", requestId: requestId))

        let prompts = chat.rows.filter { $0.kind == .user }
        XCTAssertEqual(prompts.count, 2, "the recorded copy added a second prompt row")
        XCTAssertEqual(prompts.last?.id, id, "the recorded prompt took a new identity")
        XCTAssertEqual(prompts.last?.pending, false, "the recorded prompt still reads as travelling")
        XCTAssertEqual(chat.transcript.entries.map(\.id), drawn, "the bubble changed position when the Host's copy landed")
    }

    /// A conversation longer than the drawn window slides it by one row; the new
    /// bubble is still the last position, drawn once.
    func testSendingIntoALongConversationSlidesTheWindow() {
        let chat = ChatModel(sessionId: "sent-long")
        chat.adoptPreview((0 ..< 250).map { index in
            userEvent(seq: Double(index + 1), text: "第 \(index) 问")
        })
        let hidden = chat.hiddenRowCount
        XCTAssertGreaterThan(hidden, 0, "the fixture must outgrow the drawn window")

        let id = chat.debugSendPrompt(text: "长会话里再发一句", requestId: UUID().uuidString)

        XCTAssertEqual(chat.hiddenRowCount, hidden + 1, "the window did not follow the appended row")
        XCTAssertEqual(chat.transcript.entries.last?.id, "row-\(id)")
        XCTAssertEqual(
            chat.transcript.entries.count,
            Set(chat.transcript.entries.map(\.id)).count,
            "the slid window drew a position twice"
        )
    }

    /// A prompt the Host refused leaves the transcript as it was: its own
    /// position is the only one withdrawn.
    func testWithdrawingARefusedPromptLeavesTheOthersInPlace() {
        let chat = ChatModel(sessionId: "sent-withdraw")
        chat.adoptPreview([userEvent(seq: 1, text: "先问一句")])
        let drawn = chat.transcript.entries.map(\.id)
        let rows = chat.rows.count

        let id = chat.debugSendPrompt(text: "发不出去的一句", requestId: UUID().uuidString)
        chat.debugWithdrawPrompt(id)

        XCTAssertEqual(chat.rows.count, rows)
        XCTAssertEqual(chat.transcript.entries.map(\.id), drawn)
    }
}
