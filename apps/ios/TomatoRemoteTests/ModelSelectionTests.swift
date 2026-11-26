//
//  ModelSelectionTests.swift
//  TomatoRemoteTests
//
//  A switch survives the projection that follows it. The Host reports `next`
//  as the pending choice and `lastUsed` as the route the previous request used;
//  once the next request retires the pending choice, a snapshot reports only
//  the older route. Adopting that snapshot must not repaint the chip with the
//  model the reader just left.
//

@testable import TomatoRemote
import XCTest

@MainActor
final class ModelSelectionTests: XCTestCase {
    private let old = ModelRoute(provider: "anthropic", model: "claude-sonnet-4", reasoningEffort: "high")
    private let new = ModelRoute(provider: "deepseek", model: "DeepSeek-V4.1-Flash", reasoningEffort: "balanced")

    private func route(_ value: ModelRoute) -> String {
        let effort = value.reasoningEffort.map { "\"\($0)\"" } ?? "null"
        return """
        {"provider":"\(value.provider)","model":"\(value.model)","reasoningEffort":\(effort)}
        """
    }

    private func projections(asOfSeq: Double, lastUsed: ModelRoute?, next: ModelRoute?) -> JSONValue {
        let last = lastUsed.map(route) ?? "null"
        let pending = next.map(route) ?? "null"
        let text = """
        {"asOfSeq":\(asOfSeq),"values":{"modelSelection":{"lastUsed":\(last),"next":\(pending)}}}
        """
        return (try? JSONDecoder().decode(JSONValue.self, from: Data(text.utf8))) ?? .null
    }

    /// A snapshot carrying the pending choice paints it.
    func testPendingChoiceIsAdopted() {
        let chat = ChatModel(sessionId: "s1", running: false, selection: old)

        chat.debugAdoptProjection(projections(asOfSeq: 10, lastUsed: old, next: new))
        XCTAssertEqual(chat.modelSelection, new)
    }

    /// A snapshot whose pending choice was retired reports only the route the
    /// last request used. A screen that switched a moment ago keeps the newer
    /// local route until the log carries it.
    func testRetiredPendingDoesNotRevertTheSwitch() {
        let chat = ChatModel(sessionId: "s1", running: false, selection: old)
        chat.debugNoteSwitch(new)
        XCTAssertEqual(chat.modelSelection, new)

        // Retired pending, and `lastUsed` still names the model just left.
        chat.debugAdoptProjection(projections(asOfSeq: 20, lastUsed: old, next: nil))
        XCTAssertEqual(chat.modelSelection, new, "a stale lastUsed must not repaint the chip")

        // Once the projection agrees with the switch, the local marker retires
        // itself and later projections are trusted again.
        chat.debugAdoptProjection(projections(asOfSeq: 30, lastUsed: new, next: nil))
        XCTAssertEqual(chat.modelSelection, new)
    }

    /// A conversation with no recorded choice adopts the projection's route.
    func testUnselectedConversationAdoptsTheProjection() {
        let chat = ChatModel(sessionId: "s2", running: false)
        XCTAssertNil(chat.modelSelection)

        chat.debugAdoptProjection(projections(asOfSeq: 3, lastUsed: old, next: nil))
        XCTAssertEqual(chat.modelSelection, old)
    }

    /// The durable event that records a switch also retires the local marker,
    /// so a later projection is free to report the newest route again.
    func testDurableEventRetiresThePendingMarker() {
        let chat = ChatModel(sessionId: "s3", running: false, selection: old)
        chat.debugNoteSwitch(new)

        let event = """
        {"type":"model/selection","seq":41,"data":\(route(new))}
        """
        let value = (try? JSONDecoder().decode(JSONValue.self, from: Data(event.utf8))) ?? .null
        chat.debugMerge(value)
        XCTAssertEqual(chat.modelSelection, new)

        chat.debugAdoptProjection(projections(asOfSeq: 50, lastUsed: old, next: nil))
        XCTAssertEqual(chat.modelSelection, old, "the log's own route is authoritative after the marker retires")
    }
}