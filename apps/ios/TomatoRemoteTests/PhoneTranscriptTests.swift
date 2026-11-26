//
//  PhoneTranscriptTests.swift
//  TomatoRemoteTests
//
//  Tomato Phone's transcript splitter: thinking and tool calls fold into the
//  turn's work, and the answer is drawn without its reasoning.
//

@testable import TomatoRemote
import XCTest

final class PhoneTranscriptTests: XCTestCase {
    private let call = AgentToolCall(id: "call_1", name: "web_search", arguments: .object([:]))

    /// A turn's narration reads on the page; its thinking and tool result fold
    /// ahead of the answer.
    func testTurnFoldsThinkingAndToolsBeforeTheAnswer() {
        let messages = [
            AgentMessage(id: "u", role: .user, text: "查一下"),
            AgentMessage(id: "a1", role: .assistant, text: "我查一下", toolCalls: [call], reasoning: "先拆解"),
            AgentMessage(id: "t", role: .tool, text: "搜索结果", toolName: "web_search", toolCallId: "call_1"),
            AgentMessage(id: "a2", role: .assistant, text: "答案", reasoning: "整理"),
        ]

        let entries = PhoneTranscript.entries(from: messages)

        XCTAssertEqual(entries.count, 4)
        XCTAssertEqual(entries[0].id, "u")
        // The narration before the call reads on the page, without its thinking.
        guard case let .message(note) = entries[1] else {
            return XCTFail("narration before a call should read as a message")
        }
        XCTAssertEqual(note.text, "我查一下")
        XCTAssertNil(note.reasoning)
        XCTAssertEqual(entries[2], .process(id: "process-a1", items: [
            .thinking(id: "a1-thinking", text: "先拆解"),
            .tool(id: "t", name: "web_search", result: "搜索结果"),
            .thinking(id: "a2-thinking", text: "整理"),
        ], running: false, open: false))
        guard case let .message(answer) = entries[3] else {
            return XCTFail("the answer is not a visible message")
        }
        XCTAssertEqual(answer.text, "答案")
        XCTAssertNil(answer.reasoning, "the answer's thinking belongs to the folded work")
    }

    /// A plain answer stays one row.
    func testPlainAnswerHasNoProcess() {
        let time = Date(timeIntervalSince1970: 1)
        let user = AgentMessage(id: "u", role: .user, text: "你好", time: time)
        let answer = AgentMessage(id: "a", role: .assistant, text: "你好，我是 Tomato。", time: time)
        XCTAssertEqual(PhoneTranscript.entries(from: [user, answer]), [
            .message(user),
            .message(answer),
        ])
    }

    /// Consecutive observations start a new turn's group.
    func testUserMessageSplitsTheTurnGroups() {
        let messages = [
            AgentMessage(id: "u1", role: .user, text: "第一件"),
            AgentMessage(id: "a1", role: .assistant, text: "第一件答案", reasoning: "想第一件"),
            AgentMessage(id: "u2", role: .user, text: "第二件"),
            AgentMessage(id: "a2", role: .assistant, text: "第二件答案", reasoning: "想第二件"),
        ]
        let entries = PhoneTranscript.entries(from: messages)
        // Each message and its thinking stay one per turn, so the groups sit at
        // 1 and 4.
        XCTAssertEqual(entries.count, 6)
        guard case let .process(firstID, _, _, _) = entries[1],
              case let .process(secondID, _, _, _) = entries[4]
        else {
            return XCTFail("each turn should keep its own process group")
        }
        XCTAssertEqual(firstID, "process-a1")
        XCTAssertEqual(secondID, "process-a2")
    }

    /// A capability proposal stays a card rather than becoming a folded detail.
    func testProposalStaysAVisibleCard() {
        let proposal = AgentProposal(kind: .mcp, name: "地图", url: "https://example.com/mcp", summary: "查路线")
        let messages = [
            AgentMessage(id: "u", role: .user, text: "加个地图"),
            AgentMessage(id: "t", role: .tool, text: "已检查", toolName: "capability_propose", toolCallId: "call_1"),
            AgentMessage(id: "p", role: .proposal, text: "查路线", proposal: proposal),
        ]
        let entries = PhoneTranscript.entries(from: messages)
        XCTAssertEqual(entries.count, 3)
        guard case .process = entries[1], case let .message(message) = entries[2] else {
            return XCTFail("the proposal should stay a visible message")
        }
        XCTAssertEqual(message.id, "p")
    }

    /// A live turn's streaming reasoning joins the group and marks it running.
    func testLiveReasoningJoinsTheRunningGroup() {
        let messages = [
            AgentMessage(id: "u", role: .user, text: "想一下"),
        ]
        let entries = PhoneTranscript.entries(from: messages, liveReasoning: "正在拆解", isRunning: true)
        XCTAssertEqual(entries.count, 2)
        XCTAssertEqual(entries[1], .process(id: "live-process", items: [
            .thinking(id: "live-thinking", text: "正在拆解"),
        ], running: true, open: true))
    }

    /// Only the newest group is marked running; settled groups stay closed.
    func testOnlyTheNewestGroupRuns() {
        let messages = [
            AgentMessage(id: "u1", role: .user, text: "第一件"),
            AgentMessage(id: "a1", role: .assistant, text: "第一件答案", reasoning: "想第一件"),
            AgentMessage(id: "u2", role: .user, text: "第二件"),
            AgentMessage(id: "a2", role: .assistant, text: "", toolCalls: [call], reasoning: "想第二件"),
            AgentMessage(id: "t", role: .tool, text: "结果", toolName: "web_search", toolCallId: "call_1"),
        ]
        let entries = PhoneTranscript.entries(from: messages, isRunning: true)
        guard case let .process(_, _, firstRunning, firstOpen) = entries[1],
              case let .process(_, _, secondRunning, secondOpen) = entries[4]
        else {
            return XCTFail("the two turns should keep their groups")
        }
        XCTAssertFalse(firstRunning)
        XCTAssertTrue(secondRunning, "the live turn's group is the one that runs")
        XCTAssertFalse(firstOpen, "a settled turn folds its work away")
        XCTAssertTrue(secondOpen, "the live turn keeps its work open")
    }

    /// A group the owner opened stays open after its turn settles.
    func testOpenedGroupStaysOpenWhenTheTurnSettles() {
        let messages = [
            AgentMessage(id: "u", role: .user, text: "查一下"),
            AgentMessage(id: "a", role: .assistant, text: "", toolCalls: [call], reasoning: "先拆解"),
            AgentMessage(id: "t", role: .tool, text: "结果", toolName: "web_search", toolCallId: "call_1"),
        ]
        let entries = PhoneTranscript.entries(from: messages, opened: ["process-u", "process-a"])
        guard case let .process(_, _, running, open) = entries[1] else {
            return XCTFail("the tool call should fold under one group")
        }
        XCTAssertFalse(running)
        XCTAssertTrue(open, "the reader opened this turn's work")
    }

    /// The phase names the tool still waiting for its result, even when another
    /// parallel call settles first; answer text and approvals take precedence.
    func testTurnPhaseUsesThePendingToolResult() {
        let second = AgentToolCall(id: "call_2", name: "read_file", arguments: .object([:]))
        var messages = [
            AgentMessage(id: "u", role: .user, text: "查一下"),
            AgentMessage(id: "a", role: .assistant, text: "", toolCalls: [call, second]),
        ]
        XCTAssertEqual(PhoneTurnStatus.phase(messages: messages, streamingText: "", isRunning: true),
                       .tool(name: "web_search"))

        messages.append(AgentMessage(
            id: "t2", role: .tool, text: "文件", toolName: "read_file", toolCallId: "call_2"
        ))
        XCTAssertEqual(PhoneTurnStatus.phase(messages: messages, streamingText: "", isRunning: true),
                       .tool(name: "web_search"), "an out-of-order result must not complete the wrong call")
        XCTAssertEqual(PhoneTurnStatus.phase(messages: messages, streamingText: "答案", isRunning: true),
                       .writing)
        XCTAssertEqual(PhoneTurnStatus.phase(
            messages: messages, streamingText: "", isRunning: true, approvalTool: "bash"
        ), .approval(name: "bash"))
        XCTAssertEqual(PhoneTurnStatus.phase(messages: messages, streamingText: "", isRunning: false), .idle)
    }

    /// Local transcripts saved before tool result ids still use sequential results.
    func testPendingToolFallsBackToSequentialResultsWithoutIDs() {
        let second = AgentToolCall(id: "call_2", name: "read_file", arguments: .object([:]))
        let messages = [
            AgentMessage(id: "a", role: .assistant, text: "", toolCalls: [call, second]),
            AgentMessage(id: "t1", role: .tool, text: "搜索", toolName: "web_search"),
        ]
        XCTAssertEqual(PhoneTurnStatus.pendingTool(in: messages), "read_file")
    }
}
