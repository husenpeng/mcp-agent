//
//  AgentServiceContractTests.swift
//  TomatoRemoteTests
//
//  The phone reads the same agent-v2 contract as the web assistant
//  (client-monorepo lib/agentV2): session detail pins, turn status for resume,
//  attachment metadata, pure-attachment history rows, and turn/end error text.
//

@testable import TomatoRemote
import XCTest

final class AgentServiceContractTests: XCTestCase {
    /// Client whose transport answers one JSON body with a 200.
    private func client(body: String) throws -> AgentServiceClient {
        let base = try XCTUnwrap(URL(string: "https://service.example"))
        var client = AgentServiceClient(base: base, sessionId: "cookie-session")
        client.fetch = { request in
            let url = try XCTUnwrap(request.url)
            let response = try XCTUnwrap(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil))
            return (Data(body.utf8), response)
        }
        return client
    }

    /// Session detail exposes the effective pins as snake_case members.
    func testSessionDetailReadsSnakeCasePins() async throws {
        let body = #"""
        {"code":0,"message":"ok","data":{"sessionId":"s1","clientId":"web","userId":"u1","agentName":"default","agentRevision":"1","status":"open","pins":{"model_route":"claude","thinking_level":"high"},"title":"帮我记住","createdAt":"2026-11-20T09:00:00Z","lastActiveAt":null}}
        """#
        let detail = try await client(body: body).session(sessionId: "s1")

        XCTAssertEqual(detail.sessionId, "s1")
        XCTAssertEqual(detail.title, "帮我记住")
        XCTAssertEqual(detail.modelRoute, "claude")
        XCTAssertEqual(detail.thinkingLevel, "high")
    }

    /// Absent or empty pins read as "follow the default", never as a pin.
    func testSessionDetailWithoutPinsFollowsDefaults() async throws {
        let body = #"{"code":0,"message":"ok","data":{"sessionId":"s1","pins":{"model_route":"","thinking_level":null},"title":null}}"#
        let detail = try await client(body: body).session(sessionId: "s1")

        XCTAssertNil(detail.modelRoute)
        XCTAssertNil(detail.thinkingLevel)
        XCTAssertNil(detail.title)
    }

    /// Turn status decides resume: queued/running are active, terminal states are not.
    func testTurnDetailActiveStatuses() async throws {
        for status in ["queued", "running"] {
            let body = #"{"code":0,"message":"ok","data":{"turnId":"t1","sessionId":"s1","status":"\#(status)","error":null,"createdAt":"2026-11-20T09:00:00Z","startedAt":null,"endedAt":null}}"#
            let turn = try await client(body: body).turn(sessionId: "s1", turnId: "t1")
            XCTAssertTrue(turn.isActive, status)
        }
        for status in ["completed", "failed", "aborted"] {
            let body = #"{"code":0,"message":"ok","data":{"turnId":"t1","sessionId":"s1","status":"\#(status)"}}"#
            let turn = try await client(body: body).turn(sessionId: "s1", turnId: "t1")
            XCTAssertFalse(turn.isActive, status)
        }
    }

    /// Attachment metadata carries the signed links and preview kind.
    func testAttachmentMetadataDecodesSignedLinks() async throws {
        let body = #"""
        {"code":0,"message":"ok","data":{"attachmentId":"att_1","sessionId":"s1","filename":"报告.pdf","mimeType":"application/pdf","sizeBytes":1024,"tosUrl":null,"downloadUrl":"https://tos.example/d?sig=a","previewUrl":"https://tos.example/p?sig=b","previewKind":"pdf","rawChars":100,"contextChars":80,"createdAt":"2026-11-20T09:00:00Z"}}
        """#
        let attachment = try await client(body: body).attachment(sessionId: "s1", attachmentId: "att_1")

        XCTAssertEqual(attachment.attachmentId, "att_1")
        XCTAssertEqual(attachment.filename, "报告.pdf")
        XCTAssertEqual(attachment.sizeBytes, 1024)
        XCTAssertEqual(attachment.downloadUrl, "https://tos.example/d?sig=a")
        XCTAssertEqual(attachment.previewKind, "pdf")
    }

    /// A history user message carries its turn id and attachment refs; a
    /// pure-attachment row (empty text) still decodes its refs.
    func testHistoryMessageDecodesTurnIdAndAttachments() async throws {
        let body = #"""
        {"code":0,"message":"ok","data":{"sessionId":"s1","hasMore":false,"nextBeforeSeq":null,"items":[
          {"messageId":"m1","seq":1,"turnId":"t1","role":"user","kind":"message","text":"","data":{"attachments":[{"attachmentId":"att_1","filename":"图.png","mimeType":"image/png","sizeBytes":2048}]},"createdAt":"2026-11-20T09:00:00Z"},
          {"messageId":"m2","seq":2,"turnId":"t1","role":"assistant","kind":"message","text":"收到","data":{},"createdAt":"2026-11-20T09:00:01Z"}
        ]}}
        """#
        let page = try await client(body: body).messages(sessionId: "s1")

        let first = try XCTUnwrap(page.items.first)
        XCTAssertEqual(first.turnId, "t1")
        XCTAssertEqual(first.attachmentRefs.count, 1)
        XCTAssertEqual(first.attachmentRefs.first?.attachmentId, "att_1")
        XCTAssertEqual(first.attachmentRefs.first?.mimeType, "image/png")
        XCTAssertEqual(page.items.last?.turnId, "t1")
    }

    /// Malformed attachment entries are dropped, valid ones kept.
    func testAttachmentRefsGuardRejectsInvalidEntries() throws {
        let data = Data(
            #"{"messageId":"m1","role":"user","kind":"message","text":"","data":{"attachments":[{"attachmentId":"","filename":"x"},{"attachmentId":"a","filename":""},{"attachmentId":"ok","filename":"f.txt","mimeType":"text/plain","sizeBytes":3}]}}"#
                .utf8
        )
        let message = try JSONDecoder().decode(AgentServiceMessage.self, from: data)

        XCTAssertEqual(message.attachmentRefs.map(\.attachmentId), ["ok"])
    }

    /// turn/end failed carries the service's error message through to the UI.
    func testTurnEndErrorReadsServiceMessage() {
        let event = AgentServiceEvent(
            name: "turn/end",
            id: "8",
            data: .object(["data": .object([
                "type": .string("turn/end"),
                "seq": .number(8),
                "payload": .object([
                    "status": .string("failed"),
                    "error": .object(["code": .string("LLM_ERROR"), "message": .string("relay HTTP 404: model gone")]),
                ]),
            ])])
        )
        XCTAssertEqual(event.turnEndError, "relay HTTP 404: model gone")

        let codeOnly = AgentServiceEvent(
            name: "turn/end",
            id: "9",
            data: .object(["data": .object([
                "payload": .object(["status": .string("failed"), "error": .object(["code": .string("INTERNAL_ERROR")])]),
            ])])
        )
        XCTAssertEqual(codeOnly.turnEndError, "INTERNAL_ERROR")
    }

    /// A completed turn/end has no failure text.
    func testTurnEndCompletedHasNoError() {
        let event = AgentServiceEvent(
            name: "turn/end",
            id: "8",
            data: .object(["data": .object([
                "payload": .object(["status": .string("completed"), "finish_reason": .string("stop")]),
            ])])
        )
        XCTAssertNil(event.turnEndError)
    }

    /// assistant/message without blocks falls back to the plain text member.
    func testAssistantTextFallsBackToPlainMember() {
        let event = AgentServiceEvent(
            name: "assistant/message",
            id: "5",
            data: .object(["data": .object([
                "payload": .object(["text": .string("整段回答")]),
            ])])
        )
        XCTAssertEqual(event.assistantText, "整段回答")
    }

    /// Reasoning blocks stay separate from the visible answer and survive only
    /// on the final message, where the service makes them authoritative.
    func testAssistantMessageSeparatesReasoningBlocks() {
        let event = AgentServiceEvent(
            name: "assistant/message",
            id: "6",
            data: .object(["data": .object([
                "payload": .object(["blocks": .array([
                    .object(["type": .string("reasoning"), "text": .string("先分析，再回答")]),
                    .object(["type": .string("text"), "text": .string("整段回答")]),
                ])]),
            ])])
        )
        XCTAssertEqual(event.assistantReasoning, "先分析，再回答")
        XCTAssertEqual(event.assistantText, "整段回答")
    }

    /// Token deltas use the same event envelope as the Host's web stream.
    func testParserDecodesAssistantDelta() {
        let frame = #"""
        event: assistant/delta
        data: {"event":"assistant/delta","data":{"type":"assistant/delta","stepId":"step-1","attempt":1,"text":"片段"}}

        """#
        var parser = AgentServiceSSEParser()
        var parsed: AgentServiceEvent?
        for line in frame.components(separatedBy: "\n") {
            if let event = parser.ingest(line) {
                parsed = event
            }
        }
        XCTAssertEqual(parsed?.name, "assistant/delta")
        XCTAssertEqual(parsed?.delta?.text, "片段")
    }

    /// A delta must reach the caller while the HTTP response is still open;
    /// waiting for the final assistant/message would look non-streaming.
    func testStreamYieldsDeltaBeforeResponseCompletes() async throws {
        let url = try XCTUnwrap(URL(string: "https://service.example/stream"))
        var reader: AgentServiceStreamReader?
        let stream = AsyncThrowingStream<AgentServiceEvent, Error> { continuation in
            let created = AgentServiceStreamReader(continuation: continuation, turnId: "t1")
            reader = created
            continuation.onTermination = { _ in created.cancel() }
        }
        let session = URLSession(configuration: .ephemeral)
        let task = session.dataTask(with: URLRequest(url: url))
        let delivered = expectation(description: "the data callback delivered its delta")
        let readerTask = Task<String?, Error> {
            for try await event in stream {
                let text = event.delta?.text
                delivered.fulfill()
                return text
            }
            return nil
        }
        let frame = #"""
        event: assistant/delta
        data: {"event":"assistant/delta","data":{"type":"assistant/delta","stepId":"step-1","attempt":1,"text":"片段"}}

        """#
        let dataReader = try XCTUnwrap(reader)
        dataReader.urlSession(session, dataTask: task, didReceive: Data((frame + "\n").utf8))
        await fulfillment(of: [delivered], timeout: 2)
        dataReader.cancel()
        readerTask.cancel()
        let text = try? await readerTask.value
        XCTAssertEqual(text, "片段")
        session.invalidateAndCancel()
    }

    /// Control frames (connected/heartbeat) never reach the transcript.
    func testParserDropsControlFrames() {
        var parser = AgentServiceSSEParser()
        for line in ["event: connected", #"data: {"event":"connected","data":{"serverTime":"2026-11-20T09:00:00Z"}}"#, ""] {
            XCTAssertNil(parser.ingest(line))
        }
        for line in ["event: heartbeat", #"data: {"event":"heartbeat","data":{"ts":"2026-11-20T09:00:05Z"}}"#, ""] {
            XCTAssertNil(parser.ingest(line))
        }
        var business: AgentServiceEvent?
        for line in [
            "id: 3",
            "event: turn/end",
            #"data: {"event":"turn/end","data":{"seq":3,"type":"turn/end","payload":{"status":"completed"}}}"#,
            "",
        ] {
            if let event = parser.ingest(line) {
                business = event
            }
        }
        XCTAssertEqual(business?.name, "turn/end")
    }
}
