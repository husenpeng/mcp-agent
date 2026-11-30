//
//  SendingWaitTests.swift
//  TomatoRemoteTests
//
//  A prompt keeps the turn running from the tap until the Host opens its Turn.
//  That wait has to end when the Turn ends even if the Turn opened and closed
//  between two publishes: nothing then held a start for the header to read,
//  and the composer stayed on Stop with the header counting for good.
//

@testable import TomatoRemote
import XCTest

@MainActor
final class SendingWaitTests: XCTestCase {
    private func event(_ json: String) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: Data(json.utf8))
    }

    private func turn(_ seq: Int, _ kind: String, turn: Int, reason: String = "{\"kind\":\"completed\"}") throws -> JSONValue {
        try event(#"{"type":"\#(kind)","seq":\#(seq),"time":1000,"data":{"turn":\#(turn),"reason":\#(reason)}}"#)
    }

    private func prompt(_ seq: Int, _ text: String) throws -> JSONValue {
        try event(
            #"{"type":"user/message","seq":\#(seq),"time":1000,"data":{"role":"user","source":{"kind":"user"},"content":[{"type":"text","text":"\#(text)"}]}}"#
        )
    }

    private func answer(_ seq: Int, turn: Int, _ text: String) throws -> JSONValue {
        try event(
            #"{"type":"assistant/message","seq":\#(seq),"time":1000,"data":{"turn":\#(turn),"step":1,"message":{"role":"assistant","content":[{"type":"text","text":"\#(text)"}]}}}"#
        )
    }

    /// A Turn that opened and closed within one publish still ends the wait.
    func testFastTurnEndsTheSendingWait() throws {
        let chat = ChatModel(sessionId: "fast-turn")
        chat.beginAwaitingTurn()
        chat.debugFlush()
        XCTAssertTrue(chat.awaitingTurn)
        XCTAssertTrue(chat.isRunning, "the prompt counts as a running turn from the tap")

        try chat.debugMerge(turn(1, "turn/start", turn: 1), publish: false)
        try chat.debugMerge(answer(2, turn: 1, "好"), publish: false)
        try chat.debugMerge(turn(3, "turn/end", turn: 1), publish: false)
        chat.debugFlush()

        XCTAssertFalse(chat.awaitingTurn, "the Turn ended; the wait is over")
        XCTAssertFalse(chat.isRunning, "the composer must offer Send again")
    }

    /// So does a Turn the Host fails at once.
    func testFastFailedTurnEndsTheSendingWait() throws {
        let chat = ChatModel(sessionId: "fast-failed-turn")
        chat.beginAwaitingTurn()
        chat.debugFlush()
        XCTAssertTrue(chat.isRunning)

        try chat.debugMerge(turn(1, "turn/start", turn: 1), publish: false)
        try chat.debugMerge(
            turn(2, "turn/end", turn: 1, reason: "{\"kind\":\"error\",\"error\":{\"code\":\"RATE_LIMIT\",\"message\":\"429\"}}"),
            publish: false
        )
        chat.debugFlush()

        XCTAssertFalse(chat.awaitingTurn)
        XCTAssertFalse(chat.isRunning)
        XCTAssertEqual(chat.lastTurnFailure, "运行失败：429")
    }

    /// A Turn that ended before the prompt left does not end the wait for the
    /// Turn the prompt is about to open.
    func testAnEarlierEndDoesNotEndTheNextWait() throws {
        let chat = ChatModel(sessionId: "wait-turn")
        try chat.debugMerge(turn(1, "turn/start", turn: 1))
        try chat.debugMerge(turn(2, "turn/end", turn: 1))
        XCTAssertFalse(chat.isRunning)

        chat.beginAwaitingTurn()
        // The durable prompt lands before the Host's own `turn/start`.
        try chat.debugMerge(prompt(3, "再来一次"))
        XCTAssertTrue(chat.awaitingTurn, "the Turn has not opened yet")
        XCTAssertTrue(chat.isRunning)

        try chat.debugMerge(turn(4, "turn/start", turn: 2))
        XCTAssertFalse(chat.awaitingTurn, "the Turn's start ends the wait")
        XCTAssertTrue(chat.isRunning)

        try chat.debugMerge(turn(5, "turn/end", turn: 2))
        XCTAssertFalse(chat.isRunning)
    }
}
