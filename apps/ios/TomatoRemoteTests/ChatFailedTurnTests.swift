//
//  ChatFailedTurnTests.swift
//  TomatoRemoteTests
//
//  A turn that ends in an error — a rate limit, a refused request — reaches the
//  phone as an ordinary `turn/end` whose reason says so. The conversation must
//  settle on that frame alone: a reader who opened it from a list row that
//  still said "running" used to see "Tomato 正在思考…" and a Stop button until
//  a later list read happened to correct it.
//

@testable import TomatoRemote
import XCTest

@MainActor
final class ChatFailedTurnTests: XCTestCase {
    /// The Host's wording for a relay that refused the request.
    private let rateLimit = "429: 您的token已达到TPM限制：每分钟最多使用2000000个令牌 (request id: 53dd8e96)"

    private func event(_ json: String) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: Data(json.utf8))
    }

    private func turnStart(_ seq: Int, turn: Int) throws -> JSONValue {
        try event(#"{"type":"turn/start","seq":\#(seq),"time":1000,"data":{"turn":\#(turn)}}"#)
    }

    private func turnEnd(
        _ seq: Int, turn: Int, failedBy message: String? = nil, code: String = "RATE_LIMIT"
    ) throws -> JSONValue {
        let reason = message.map { "{\"kind\":\"error\",\"error\":{\"message\":\"\($0)\",\"code\":\"\(code)\"}}" }
            ?? "{\"kind\":\"completed\"}"
        return try event("{\"type\":\"turn/end\",\"seq\":\(seq),\"time\":9000,\"data\":{\"turn\":\(turn),\"reason\":\(reason)}}")
    }

    /// A running turn ends the moment its failed `turn/end` lands, with no
    /// list reading involved.
    func testFailedTurnEndsFromTheStream() throws {
        let chat = ChatModel(sessionId: "failed-turn")
        try chat.debugMerge(turnStart(1, turn: 1))
        XCTAssertTrue(chat.isRunning, "the turn the stream announced is running")

        try chat.debugMerge(turnEnd(2, turn: 1, failedBy: rateLimit))

        XCTAssertFalse(chat.isRunning, "a failed turn is over; the composer must return to Send")
    }

    /// A turn that completed ends the same way.
    func testCompletedTurnEndsFromTheStream() throws {
        let chat = ChatModel(sessionId: "completed-turn")
        try chat.debugMerge(turnStart(1, turn: 1))
        XCTAssertTrue(chat.isRunning)
        try chat.debugMerge(turnEnd(2, turn: 1))
        XCTAssertFalse(chat.isRunning)
    }

    /// A conversation opened from a row that still says running settles when
    /// the history it folds holds the turn's end.
    func testHistoryHoldingAFailedEndSettlesASeededRunningConversation() throws {
        let chat = ChatModel(sessionId: "failed-history", running: true)
        XCTAssertTrue(chat.isRunning)

        try chat.debugMerge(turnEnd(9, turn: 2, failedBy: rateLimit))

        XCTAssertFalse(chat.isRunning, "the seeded flag must not outlive the turn end the page carries")
    }

    /// A page that ends inside a turn reports it running, whatever the list
    /// row said when the conversation opened.
    func testHistoryEndingInsideATurnRuns() throws {
        let chat = ChatModel(sessionId: "mid-turn", running: false)
        try chat
            .debugMerge(
                event(
                    #"{"type":"assistant/message","seq":4,"time":2000,"data":{"message":{"role":"assistant","content":[{"type":"text","text":"写了一半"}]}}}"#
                )
            )
        try chat.debugMerge(turnStart(5, turn: 3))
        XCTAssertTrue(chat.isRunning)
    }

    /// A failed turn leaves no row, so its reason stays on the status line
    /// until the next turn starts.
    func testFailureStaysOnTheStatusLineUntilTheNextTurn() throws {
        let chat = ChatModel(sessionId: "failure-note")
        try chat.debugMerge(turnStart(1, turn: 1))
        XCTAssertNil(chat.lastTurnFailure)

        try chat.debugMerge(turnEnd(2, turn: 1, failedBy: rateLimit))

        XCTAssertEqual(chat.lastTurnFailure, "运行失败：429 · 您的token已达到TPM限制：每分钟最多使用2000000个令牌")

        try chat.debugMerge(turnStart(3, turn: 2))
        XCTAssertNil(chat.lastTurnFailure, "a new turn retires the failure of the one before it")
    }

    /// A turn the process or a lost login stopped is not called a failure.
    func testInterruptedTurnIsStoppedNotFailed() throws {
        let chat = ChatModel(sessionId: "interrupted-note")
        try chat.debugMerge(turnStart(1, turn: 1))
        try chat.debugMerge(turnEnd(2, turn: 1, failedBy: "The TOMATO process exited before this turn finished", code: "INTERRUPTED"))
        XCTAssertEqual(chat.lastTurnFailure, "已停止：The TOMATO process exited before this turn finished")
    }

    /// A turn that completed reports nothing.
    func testCompletedTurnReportsNoFailure() throws {
        let chat = ChatModel(sessionId: "completed-note")
        try chat.debugMerge(turnStart(1, turn: 1))
        try chat.debugMerge(turnEnd(2, turn: 1))
        XCTAssertNil(chat.lastTurnFailure)
    }

    /// An older page cannot describe the newest turn: the failed end it holds
    /// neither ends the running turn nor becomes the conversation's failure.
    func testOlderPageDoesNotSpeakForTheNewestTurn() throws {
        let chat = ChatModel(sessionId: "older-page")
        try chat.debugMerge(turnStart(10, turn: 4))
        XCTAssertTrue(chat.isRunning)

        try chat.debugPrependOlderPage([turnStart(1, turn: 1), turnEnd(2, turn: 1, failedBy: rateLimit)])

        XCTAssertTrue(chat.isRunning, "an older turn's end must not finish the one running")
        XCTAssertNil(chat.lastTurnFailure)
    }

    /// The list row a conversation is read through, saying the turn runs.
    private func runningRow() -> SessionSummary {
        SessionSummary(
            sessionId: "stale-reading", updatedAt: 0, running: true, blank: false, agentAvailable: true,
            parentSessionId: nil, formatStatus: nil, cwd: nil, origin: nil, projections: nil
        )
    }

    /// A conversation whose failed turn the stream already delivered, with the
    /// list that reported it running. The turn ends at the Host's second 9.
    private func settledFailedChat() throws -> (chat: ChatModel, model: AppModel) {
        let chat = ChatModel(sessionId: "stale-reading", running: true)
        let model = AppModel()
        chat.model = model
        try chat.debugMerge(turnEnd(9, turn: 2, failedBy: rateLimit))
        XCTAssertFalse(chat.isRunning)
        return (chat, model)
    }

    /// A list reading taken before the failed turn ended still says running;
    /// adopting it would put the finished turn back.
    func testAReadingOlderThanTheFailedEndDoesNotReopenTheTurn() throws {
        let (chat, model) = try settledFailedChat()
        model.debugNoteSessionsRead([runningRow()], at: Date(timeIntervalSince1970: 5))

        chat.adopt(running: true, agentAttached: true)

        XCTAssertFalse(chat.isRunning, "a reading older than the turn end must not restart the turn")
    }

    /// A reading the list did not stamp current says nothing about this turn.
    func testAReadingTheListDidNotStampCurrentDoesNotReopenTheTurn() throws {
        let (chat, model) = try settledFailedChat()
        model.sessions = [runningRow()]

        chat.adopt(running: true, agentAttached: true)

        XCTAssertFalse(chat.isRunning)
    }

    /// A reading younger than the end describes a turn that came after, and
    /// does reopen the conversation.
    func testAReadingYoungerThanTheEndReopensTheTurn() throws {
        let (chat, model) = try settledFailedChat()
        model.debugNoteSessionsRead([runningRow()], at: Date(timeIntervalSince1970: 30))

        chat.adopt(running: true, agentAttached: true)

        XCTAssertTrue(chat.isRunning)
    }

    /// Ending the turn is never refused: a reading that says the turn is over
    /// is adopted however old it is.
    func testAnyReadingMayEndTheTurn() {
        let chat = ChatModel(sessionId: "stale-reading", running: true)
        chat.model = AppModel()
        XCTAssertTrue(chat.isRunning)

        chat.adopt(running: false, agentAttached: true)

        XCTAssertFalse(chat.isRunning)
    }
}

/// The status line's wording of a failure the Host wrote for a developer.
final class TurnFailureTests: XCTestCase {
    /// A status code and the provider's sentence survive; the JSON and the
    /// request id do not.
    func testStatusCodeAndProviderSentenceSurvive() {
        let message = "429: {\"code\":\"\",\"message\":\"您的token已达到TPM限制：每分钟最多使用2000000个令牌 (request id: 53dd8e96)\",\"type\":\"blueai_api_error\"}"
        XCTAssertEqual(TurnFailure.summary(of: message), "429 · 您的token已达到TPM限制：每分钟最多使用2000000个令牌")
    }

    /// The sentence may sit under `error`, in an object the Host truncated.
    func testSentenceUnderErrorIsReadFromATruncatedObject() {
        let message = #"400 {"error":{"type":"<nil>","message":"InvokeModelWithResponseStream: operation error Bedrock"#
        XCTAssertEqual(TurnFailure.summary(of: message), "400 · InvokeModelWithResponseStream: operation error Bedrock")
    }

    /// A sentence the provider wrote as plain text is kept as written.
    func testPlainTextIsKept() {
        let message = "llm-pi-ai: provider \"blueai-anthropic\" route sets an unknown compat flag"
        XCTAssertEqual(TurnFailure.summary(of: message), message)
    }

    /// A status code the Host wrote before the object, without a colon, still leads.
    func testLeadingCodeIsKeptWithoutAColon() {
        XCTAssertEqual(TurnFailure.summary(of: "503 upstream connect error"), "503 · upstream connect error")
    }

    /// One line is the budget.
    func testLongTextIsCut() {
        let summary = TurnFailure.summary(of: String(repeating: "很", count: 100))
        XCTAssertEqual(summary?.count, TurnFailure.maxLength + 1)
        XCTAssertTrue(summary?.hasSuffix("…") == true)
    }

    /// Nothing readable means nothing to show.
    func testEmptyFailureHasNoSummary() {
        XCTAssertNil(TurnFailure.summary(of: "   "))
        XCTAssertNil(TurnFailure.summary(of: "{}"))
    }
}
