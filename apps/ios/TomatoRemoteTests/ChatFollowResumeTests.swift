//
//  ChatFollowResumeTests.swift
//  TomatoRemoteTests
//
//  A conversation that returns to the foreground asks its stream to resume.
//  Through a tunnel the handshake takes seconds, and a resume that arrived
//  while one was still connecting used to cancel it and start another: a
//  reader who switched apps during those seconds never saw the conversation
//  connect (2026-11-26, three attempts in a row on the test device).
//

@testable import TomatoRemote
import XCTest

@MainActor
final class ChatFollowResumeTests: XCTestCase {
    /// A Host nothing listens on: every follow fails at once and retries.
    private let hub = HubClient(base: URL(string: "http://127.0.0.1:9")!, cookie: "")

    /// A resume that lands while the follow is still connecting keeps that attempt.
    func testResumeKeepsAFollowThatIsStillConnecting() {
        let chat = ChatModel(sessionId: "resume-connecting")
        chat.start(hub: hub)
        let opened = chat.debugFollowGeneration

        chat.resume(hub: hub)

        XCTAssertEqual(chat.debugFollowGeneration, opened, "resume replaced the follow that had not connected yet")
        chat.stop()
    }

    /// A conversation that stopped following — the screen went away, the app
    /// was suspended, or the retries ran out — opens its stream again.
    func testResumeReopensAStoppedFollow() {
        let chat = ChatModel(sessionId: "resume-stopped")
        chat.stop()
        let stopped = chat.debugFollowGeneration

        chat.resume(hub: hub)

        XCTAssertGreaterThan(chat.debugFollowGeneration, stopped, "a stopped conversation must follow again")
        chat.stop()
    }

    /// The reader's own retry reopens the stream at once, replacing a retry
    /// that is still waiting between attempts.
    func testRetryReplacesAFollowThatIsStillConnecting() {
        let chat = ChatModel(sessionId: "retry-connecting")
        chat.start(hub: hub)
        let opened = chat.debugFollowGeneration

        chat.retry(hub: hub)

        XCTAssertGreaterThan(chat.debugFollowGeneration, opened, "the reader's retry must reopen the stream now")
        chat.stop()
    }
}
