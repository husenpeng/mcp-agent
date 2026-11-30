//
//  TurnTranscriptTests.swift
//  TomatoRemoteTests
//
//  A conversation is read in whole Turns: the person's prompt, the Agent's
//  last words, and one line about the work between them. These cover the fold
//  that groups rows into a Turn, the line it writes, and the history window
//  the phone asks the Host for.
//

@testable import TomatoRemote
import XCTest

@MainActor
final class TurnTranscriptTests: XCTestCase {
    private func event(_ json: String) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: Data(json.utf8))
    }

    private func turnStart(_ seq: Int, turn: Int, time: Double = 1000) throws -> JSONValue {
        try event(#"{"type":"turn/start","seq":\#(seq),"time":\#(time),"data":{"turn":\#(turn)}}"#)
    }

    private func prompt(_ seq: Int, _ text: String) throws -> JSONValue {
        try event(
            #"{"type":"user/message","seq":\#(seq),"time":1100,"data":{"role":"user","source":{"kind":"user"},"content":[{"type":"text","text":"\#(text)"}]}}"#
        )
    }

    private func call(_ seq: Int, turn: Int, step: Int, _ name: String) throws -> JSONValue {
        try event(
            #"{"type":"tool/call","seq":\#(seq),"time":1200,"data":{"turn":\#(turn),"step":\#(step),"callId":"c\#(seq)","name":"\#(name)","arguments":"{}"}}"#
        )
    }

    private func answer(_ seq: Int, turn: Int, step: Int, _ text: String) throws -> JSONValue {
        try event(
            #"{"type":"assistant/message","seq":\#(seq),"time":1300,"data":{"turn":\#(turn),"step":\#(step),"message":{"role":"assistant","content":[{"type":"text","text":"\#(text)"}]}}}"#
        )
    }

    private func turnEnd(_ seq: Int, turn: Int, time: Double = 9000, reason: String = "{\"kind\":\"completed\"}") throws -> JSONValue {
        try event(#"{"type":"turn/end","seq":\#(seq),"time":\#(time),"data":{"turn":\#(turn),"reason":\#(reason)}}"#)
    }

    /// The settled Turn in the transcript, or nil when the newest entry is not one.
    private func turn(_ chat: ChatModel) -> TurnEntry? {
        guard case let .turn(entry)? = chat.transcript.entries.last?.entry else { return nil }
        return entry
    }

    /// One Turn folds into one entry: the prompt, what the Agent said on the
    /// way, its last words, and what it did that draws no row.
    func testTurnFoldsIntoOneEntry() throws {
        let chat = ChatModel(sessionId: "turn-fold")
        try chat.debugMerge(turnStart(0, turn: 1))
        try chat.debugMerge(prompt(1, "读一下 README"))
        try chat.debugMerge(call(2, turn: 1, step: 1, "bash"))
        try chat.debugMerge(answer(3, turn: 1, step: 1, "先看看目录里有什么"))
        try chat.debugMerge(call(4, turn: 1, step: 2, "read"))
        try chat.debugMerge(call(5, turn: 1, step: 2, "bash"))
        try chat.debugMerge(answer(6, turn: 1, step: 2, "目录里只有 README.md。"))
        try chat.debugMerge(turnEnd(7, turn: 1))

        XCTAssertEqual(chat.transcript.entries.count, 1, "one Turn is one position on the transcript")
        let entry = try XCTUnwrap(turn(chat))
        XCTAssertEqual(entry.number, 1)
        XCTAssertEqual(entry.prompt?.text, "读一下 README")
        XCTAssertEqual(entry.process.map(\.text), ["先看看目录里有什么"])
        XCTAssertEqual(entry.conclusion?.text, "目录里只有 README.md。")
        XCTAssertEqual(entry.facts.steps, [1, 2])
        XCTAssertEqual(entry.facts.tools, ["bash", "read", "bash"])
        XCTAssertEqual(entry.facts.outcome, .completed)
        XCTAssertEqual(entry.facts.seconds, 8)
        XCTAssertEqual(entry.facts.summary, "2 步 · 8s")
        XCTAssertEqual(entry.rows.map(\.text), ["读一下 README", "先看看目录里有什么", "目录里只有 README.md。"])
        XCTAssertEqual(chat.transcript.entries.first?.id, "turn-1")
    }

    /// While the Turn runs its entry stays open, counts each step, and names
    /// the tool it is calling.
    func testRunningTurnCountsStepsAndNamesItsTool() throws {
        let chat = ChatModel(sessionId: "turn-running")
        try chat.debugMerge(turnStart(0, turn: 2))
        try chat.debugMerge(prompt(1, "继续"))
        try chat.debugMerge(call(2, turn: 2, step: 1, "bash"))
        try chat.debugMerge(answer(3, turn: 2, step: 1, "先跑测试"))

        let entry = try XCTUnwrap(turn(chat))
        XCTAssertTrue(entry.isRunning)
        XCTAssertEqual(entry.facts.outcome, .running)
        XCTAssertEqual(entry.facts.summary, "", "a running Turn has no summary yet")
        XCTAssertEqual(entry.facts.progress(now: 21000), "第 1 步 · bash · 20s")
        XCTAssertEqual(entry.conclusion?.text, "先跑测试", "the words so far stand in for the conclusion")

        try chat.debugMerge(call(4, turn: 2, step: 2, "bash"))
        try chat.debugMerge(answer(5, turn: 2, step: 2, "测试都过了"))
        let grown = try XCTUnwrap(turn(chat))
        XCTAssertEqual(grown.facts.steps, [1, 2])
        XCTAssertEqual(grown.process.map(\.text), ["先跑测试"])
        XCTAssertEqual(grown.conclusion?.text, "测试都过了", "the last words are the conclusion once later ones arrive")
        XCTAssertEqual(grown.facts.progress(now: nil), "第 2 步 · bash", "no clock to compare leaves the time out")
    }

    /// A Turn the Host failed leaves its prompt and a line saying so; the
    /// Turn is over the moment the frame lands.
    func testFailedTurnKeepsItsPromptAndSaysWhy() throws {
        let chat = ChatModel(sessionId: "turn-failed", running: true)
        try chat.debugMerge(turnStart(0, turn: 3))
        try chat.debugMerge(prompt(1, "你好"))
        try chat.debugMerge(call(2, turn: 3, step: 1, "bash"))
        try chat.debugMerge(answer(3, turn: 3, step: 1, "先看一下配置"))
        try chat.debugMerge(turnEnd(
            4, turn: 3,
            reason: "{\"kind\":\"error\",\"error\":{\"message\":\"429: 您的token已达到TPM限制\",\"code\":\"RATE_LIMIT\"}}"
        ))

        let entry = try XCTUnwrap(turn(chat))
        XCTAssertFalse(chat.isRunning)
        XCTAssertEqual(entry.prompt?.text, "你好")
        XCTAssertNil(entry.conclusion, "a failed Turn has no conclusion to draw")
        XCTAssertEqual(entry.process.map(\.text), ["先看一下配置"], "what it said on the way is process, behind the line")
        guard case let .failed(reason) = entry.facts.outcome else {
            return XCTFail("the Turn failed, not completed")
        }
        XCTAssertEqual(entry.facts.summary, "1 步 · 8s · \(reason ?? "运行失败")")
        XCTAssertTrue(entry.facts.summary.contains("失败"), entry.facts.summary)
    }

    /// A Turn stopped by a person reads as stopped, and one cut at its token
    /// ceiling as completed.
    func testStoppedAndCutOffTurnsReadApart() throws {
        let chat = ChatModel(sessionId: "turn-stopped")
        try chat.debugMerge(turnStart(0, turn: 1))
        try chat.debugMerge(prompt(1, "停"))
        try chat.debugMerge(turnEnd(2, turn: 1, reason: "{\"kind\":\"aborted\",\"reason\":\"user\"}"))
        XCTAssertEqual(turn(chat)?.facts.outcome, .stopped)
        XCTAssertEqual(turn(chat)?.facts.summary, "1 步 · 8s · 已停止")

        try chat.debugMerge(turnStart(3, turn: 2))
        try chat.debugMerge(prompt(4, "写长一点"))
        try chat.debugMerge(turnEnd(5, turn: 2, reason: "{\"kind\":\"max-tokens\"}"))
        XCTAssertEqual(turn(chat)?.facts.outcome, .completed)
    }

    /// The process opens by the reader's choice and stays open while the Turn
    /// keeps writing.
    func testProcessOpensByChoiceAndStaysOpen() throws {
        let chat = ChatModel(sessionId: "turn-open")
        try chat.debugMerge(turnStart(0, turn: 1))
        try chat.debugMerge(prompt(1, "看看"))
        try chat.debugMerge(answer(2, turn: 1, step: 1, "过程说明"))
        try chat.debugMerge(answer(3, turn: 1, step: 1, "结论"))
        XCTAssertFalse(try XCTUnwrap(turn(chat)).open)

        chat.setFold("turn-1", open: true)
        XCTAssertTrue(try XCTUnwrap(turn(chat)).open)
        XCTAssertTrue(chat.transcript.entries.first?.entry.isExpanded == true)

        try chat.debugMerge(answer(4, turn: 1, step: 2, "补充结论"))
        let entry = try XCTUnwrap(turn(chat))
        XCTAssertTrue(entry.open)
        XCTAssertEqual(entry.process.map(\.text), ["过程说明", "结论"])
        XCTAssertEqual(entry.conclusion?.text, "补充结论")
    }

    /// A Turn that only answered has nothing to open, and a row outside any
    /// Turn stays a plain row.
    func testAnswerOnlyTurnHasNoProcessAndLooseRowsStayPlain() throws {
        let chat = ChatModel(sessionId: "turn-plain")
        try chat.debugMerge(turnStart(0, turn: 1))
        try chat.debugMerge(prompt(1, "你好"))
        try chat.debugMerge(answer(2, turn: 1, step: 1, "你好！"))
        try chat.debugMerge(turnEnd(3, turn: 1))
        XCTAssertFalse(try XCTUnwrap(turn(chat)).hasProcess)
        XCTAssertFalse(chat.transcript.entries.first?.entry.isExpanded == true, "nothing to open is never drawn open")

        try chat.debugMerge(answer(4, turn: 0, step: 1, "没有轮次的一句话"))
        XCTAssertEqual(chat.transcript.entries.count, 2)
        guard case let .single(item)? = chat.transcript.entries.last?.entry else {
            return XCTFail("a row outside any Turn is a plain row")
        }
        XCTAssertEqual(item.text, "没有轮次的一句话")
    }

    /// Opening on a Host that projects the conversation asks for whole Turns;
    /// one that trims nothing gets the newest messages only, and a Host that
    /// has not said yet is asked small, with the view named so the answer tells.
    func testHistoryWindowFollowsTheHost() {
        let whole = HistoryWindow.opening(conversation: true)
        XCTAssertEqual(whole.turns, .init(minMessages: 50, minTurns: 30))
        XCTAssertEqual(whole.view, "conversation")
        XCTAssertGreaterThan(whole.maxMessages, 50, "the message budget must not cut the Turn rule short")

        let unknown = HistoryWindow.opening(conversation: nil)
        XCTAssertEqual(unknown.maxMessages, 20)
        XCTAssertEqual(unknown.view, "conversation")

        let plain = HistoryWindow.opening(conversation: false)
        XCTAssertEqual(plain.maxMessages, 20)
        XCTAssertNil(plain.turns)
        XCTAssertNil(plain.view)

        XCTAssertEqual(HistoryWindow.earlier(conversation: true).turns?.minTurns, 20)
        XCTAssertEqual(HistoryWindow.earlier(conversation: false).maxMessages, 24)

        XCTAssertEqual(whole.fields["view"], .string("conversation"))
        XCTAssertEqual(
            whole.fields["turnWindow"],
            .object(["minMessages": .number(50), "minTurns": .number(30)])
        )
        XCTAssertEqual(plain.fields.keys.sorted(), ["maxMessages"])
    }

    /// The window's fields sit at the top level of a page and a follow request,
    /// and an unset one is left out rather than sent as null.
    func testRequestsCarryTheWindowAtTheTopLevel() throws {
        let encoder = JSONEncoder()
        let page = try JSONSerialization.jsonObject(with: encoder.encode(SessionPageRequest(
            address: SessionAddress(sessionId: "s"),
            throughSeq: 99,
            beforeSeq: nil,
            window: HistoryWindow.opening(conversation: true)
        ))) as? [String: Any]
        XCTAssertEqual(page?["maxMessages"] as? Int, 100_000)
        XCTAssertEqual((page?["turnWindow"] as? [String: Any])?["minTurns"] as? Int, 30)
        XCTAssertEqual(page?["view"] as? String, "conversation")
        XCTAssertNil(page?["beforeSeq"])

        let follow = try JSONSerialization.jsonObject(with: encoder.encode(SessionFollowRequest(
            address: SessionAddress(sessionId: "s"),
            assistantStream: true,
            window: HistoryWindow.opening(conversation: false)
        ))) as? [String: Any]
        XCTAssertEqual(follow?["maxMessages"] as? Int, 20)
        XCTAssertNil(follow?["turnWindow"])
        XCTAssertNil(follow?["view"])
    }

    /// The Host's answer about the view is learned once a request named it:
    /// an echo says the Host trims and is remembered, a missing one says it
    /// does not and is remembered for a day, an answer to a request that named
    /// no view says nothing, and each Host is asked on its own.
    func testHostViewIsLearnedOnlyFromAnAnswerThatCanTell() throws {
        let mac = try XCTUnwrap(URL(string: "http://127.0.0.1:43110"))
        let tunnel = try XCTUnwrap(URL(string: "https://guided-releases-whatever-contacted.trycloudflare.com"))
        // The test host is the app: leave what it knew about its own Hosts.
        let defaults = UserDefaults.standard
        let saved = defaults.dictionaryRepresentation().filter { $0.key.hasPrefix("host.history.conversationView") }
        defer {
            HostCapability.forgetConversationView()
            for (key, value) in saved {
                defaults.set(value, forKey: key)
            }
        }
        HostCapability.forgetConversationView()
        XCTAssertNil(HostCapability.conversationView(of: mac))

        HostCapability.noteConversationView(of: mac, echoed: nil, requested: nil)
        XCTAssertNil(HostCapability.conversationView(of: mac), "a request that named no view cannot tell")

        HostCapability.noteConversationView(of: mac, echoed: "conversation", requested: "conversation")
        XCTAssertEqual(HostCapability.conversationView(of: mac), true)
        XCTAssertNil(
            HostCapability.conversationView(of: tunnel),
            "another Host is still asked with the cheap question, not trusted with whole pages"
        )

        // A Host that refused the view is not sent whole pages again at once.
        HostCapability.noteConversationView(of: mac, echoed: nil, requested: "conversation")
        XCTAssertEqual(HostCapability.conversationView(of: mac), false)
        XCTAssertNotNil(
            defaults.object(forKey: "host.history.conversationView.refusedAt.127.0.0.1:43110"),
            "the refusal is remembered for a day"
        )

        HostCapability.noteConversationView(of: mac, echoed: "conversation", requested: nil)
        XCTAssertEqual(HostCapability.conversationView(of: mac), false)
        HostCapability.noteConversationView(of: mac, echoed: "conversation", requested: "conversation")
        XCTAssertEqual(HostCapability.conversationView(of: mac), true, "a Host that applies it again is believed again")

        // A day-old refusal no longer decides: the next request asks again.
        HostCapability.forgetConversationView()
        defaults.set(Date().timeIntervalSince1970 - 90000, forKey: "host.history.conversationView.refusedAt.127.0.0.1:43110")
        XCTAssertNil(HostCapability.conversationView(of: mac))
    }

    /// The tools a Turn used are named once each, and counted when listed.
    func testToolLines() {
        XCTAssertEqual(TurnCard.distinct(["bash", "read", "bash", "edit", "read"]), ["bash", "read", "edit"])
        XCTAssertEqual(TurnCard.toolLine(["bash", "read", "bash"]), "工具：bash ×2 · read ×1")
        XCTAssertEqual(TurnFacts.durationText(8), "8s")
        XCTAssertEqual(TurnFacts.durationText(552), "9m12s")
    }
}
