//
//  HistoryWindow.swift
//  Tomato Remote
//
//  How much history one read asks for, and what the Host may leave out of it.
//
//  The phone draws conclusions: a person's prompt and the visible text of the
//  answer. An agent Turn takes most of its steps through tools and reasoning
//  that draw nothing, so a page counted in model steps is mostly invisible —
//  pages are counted in whole Turns instead, and a Host that knows the
//  conversation view trims each event to what a reader sees.
//

import Foundation

/// One read's page window and event view.
struct HistoryWindow: Equatable {
    /// Whole Turns: the page reaches back to a Turn start once both minima are met.
    struct Turns: Equatable, Encodable {
        let minMessages: Int
        let minTurns: Int
    }

    let maxMessages: Int
    let turns: Turns?
    /// The Host's projection of each event; nil asks for every event in full.
    let view: String?

    /// The view that keeps only what a conversation draws.
    static let conversation = "conversation"

    /// A message budget no page reaches before its Turn rule does.
    private static let anyMessages = 100_000

    /// The newest messages, the only window a Host that trims nothing can
    /// afford: a whole-Turn page in full is megabytes.
    private static let newestMessages = 20
    /// One step further back through history on such a Host.
    private static let earlierMessages = 24

    /// The opening page.
    /// - Parameter conversation: whether the Host is known to project the
    ///   conversation view; nil when it has not said yet, which asks for the
    ///   view over the newest messages so the answer can tell.
    /// - Returns: the newest whole Turns when the Host projects the view,
    ///   otherwise the newest messages.
    static func opening(conversation: Bool?) -> HistoryWindow {
        switch conversation {
        case true:
            HistoryWindow(maxMessages: anyMessages, turns: Turns(minMessages: 50, minTurns: 30), view: HistoryWindow.conversation)
        case false:
            HistoryWindow(maxMessages: newestMessages, turns: nil, view: nil)
        case nil:
            HistoryWindow(maxMessages: newestMessages, turns: nil, view: HistoryWindow.conversation)
        }
    }

    /// The page before the oldest event already held.
    /// - Parameter conversation: whether the Host projects the conversation view.
    /// - Returns: twenty whole Turns, or the next messages on a Host that
    ///   trims nothing.
    static func earlier(conversation: Bool) -> HistoryWindow {
        conversation
            ? HistoryWindow(maxMessages: anyMessages, turns: Turns(minMessages: 50, minTurns: 20), view: HistoryWindow.conversation)
            : HistoryWindow(maxMessages: earlierMessages, turns: nil, view: nil)
    }

    /// The window's request fields, for a request assembled as JSON.
    var fields: [String: JSONValue] {
        var fields: [String: JSONValue] = ["maxMessages": .number(Double(maxMessages))]
        if let turns {
            fields["turnWindow"] = .object([
                "minMessages": .number(Double(turns.minMessages)),
                "minTurns": .number(Double(turns.minTurns)),
            ])
        }
        if let view {
            fields["view"] = .string(view)
        }
        return fields
    }
}

/// What one paired Host does with a history request, learned from its answers.
///
/// A Host that applied the view is remembered across launches. One that
/// ignored it is remembered for a day and for the rest of this launch: the
/// probe that tells costs a whole-Turn page in full, which is not worth
/// repeating on every open, while a Host that was upgraded is picked up within
/// a day. Each Host address is asked on its own, so a phone that meets a new
/// Host starts with the cheap question instead of another Host's answer.
@MainActor
enum HostCapability {
    private static let appliedPrefix = "host.history.conversationView."
    private static let refusedPrefix = "host.history.conversationView.refusedAt."

    /// How long a refusal stands before the next launch asks again.
    private static let refusalMemory: TimeInterval = 86400

    /// Hosts that already ignored the view since this launch began.
    private static var refusedThisLaunch: Set<String> = []

    /// The part of a Host's address a remembered answer belongs to.
    /// - Parameter base: the Host's base URL.
    /// - Returns: its host and port, which is what a pairing is bound to.
    private static func authority(of base: URL) -> String {
        base.host.flatMap { host in base.port.map { "\(host):\($0)" } ?? host } ?? base.absoluteString
    }

    /// Whether the Host projects the conversation view.
    /// - Parameter base: the Host's base URL.
    /// - Returns: true once this Host applied it, false for a day after it
    ///   refused it, and nil when it has not said, in which case the next
    ///   request asks for the view over a small page.
    static func conversationView(of base: URL) -> Bool? {
        let defaults = UserDefaults.standard
        let authority = authority(of: base)
        if refusedThisLaunch.contains(authority) {
            return false
        }
        if defaults.object(forKey: appliedPrefix + authority) as? Bool == true {
            return true
        }
        if let refusedAt = defaults.object(forKey: refusedPrefix + authority) as? Double,
           Date().timeIntervalSince1970 - refusedAt < refusalMemory
        {
            return false
        }
        return nil
    }

    /// Record what one answered page said about the view its request named.
    /// - Parameters:
    ///   - base: the Host that answered.
    ///   - echoed: the `view` the answer carried, or nil when it carried none.
    ///   - requested: the `view` the request named, or nil when it named none.
    static func noteConversationView(of base: URL, echoed: String?, requested: String?) {
        guard requested == HistoryWindow.conversation else { return }
        let available = echoed == HistoryWindow.conversation
        guard conversationView(of: base) != available else { return }
        let defaults = UserDefaults.standard
        let authority = authority(of: base)
        if available {
            refusedThisLaunch.remove(authority)
            defaults.removeObject(forKey: refusedPrefix + authority)
            defaults.set(true, forKey: appliedPrefix + authority)
        } else {
            refusedThisLaunch.insert(authority)
            defaults.removeObject(forKey: appliedPrefix + authority)
            defaults.set(Date().timeIntervalSince1970, forKey: refusedPrefix + authority)
        }
        AppLog.info(
            .network,
            available ? "Host 按对话视图裁剪历史" : "Host 不裁剪历史",
            detail: "\(authority) · " + (available ? "整轮分页已启用" : "本次运行沿用按消息分页，一天后再探")
        )
    }

    /// Forget every Host's remembered answer.
    static func forgetConversationView() {
        refusedThisLaunch.removeAll()
        let defaults = UserDefaults.standard
        for key in defaults.dictionaryRepresentation().keys
            where key.hasPrefix(appliedPrefix) || key.hasPrefix(refusedPrefix)
        {
            defaults.removeObject(forKey: key)
        }
    }
}
