//
//  TurnFailure.swift
//  Tomato Remote
//
//  One line for a turn the Host ended with an error.
//
//  The Host words a failure for a developer: a status code, then the
//  provider's JSON error object with a request id. The status line under a
//  conversation has room for one sentence, so only what the reader can act on
//  survives.
//

import Foundation

/// A failed turn's message, condensed for the conversation's status line.
enum TurnFailure {
    /// Longest summary the status line carries.
    static let maxLength = 72

    /// Codes for a turn something other than the model stopped: the process
    /// left before the turn finished, or the account signed out.
    static let stoppedCodes: Set<String> = ["INTERRUPTED", "ACCOUNT_SIGNED_OUT"]

    /// The status line's wording for a `turn/end` whose reason kind is `error`.
    /// - Parameters:
    ///   - code: `reason.error.code`, when the Host named one.
    ///   - message: `reason.error.message`.
    /// - Returns: what happened to the turn and why, in one line; a turn that
    ///   was stopped is not called a failure.
    static func line(code: String?, message: String) -> String {
        let outcome = stoppedCodes.contains(code ?? "") ? "已停止" : "运行失败"
        return "\(outcome)：\(summary(of: message) ?? "Host 结束了本轮运行")"
    }

    /// Condense the Host's failure text.
    /// - Parameter message: `reason.error.message` of a `turn/end` whose
    ///   reason kind is `error`.
    /// - Returns: a leading status code and the provider's own sentence when
    ///   the text carries either, without the request id; nil when nothing
    ///   readable remains.
    static func summary(of message: String) -> String? {
        var text = message.trimmingCharacters(in: .whitespacesAndNewlines)
        var code = ""
        // "429: {…}" and "400 {…}" both keep their status code.
        let digits = text.prefix(while: \.isNumber)
        let rest = text.dropFirst(digits.count).drop(while: { $0 == ":" || $0.isWhitespace })
        if !digits.isEmpty, !rest.isEmpty {
            code = String(digits) + " · "
            text = String(rest)
        }
        // An error object with no readable sentence says nothing to the reader.
        if text.firstIndex(of: "{") != nil {
            guard let sentence = embeddedSentence(in: text) else { return nil }
            text = sentence
        }
        // The request id names one call the reader cannot look up.
        if let id = text.range(of: "(request id:") {
            text = text[..<id.lowerBound].trimmingCharacters(in: .whitespaces)
        }
        text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        guard text.count > maxLength else { return code + text }
        return code + text.prefix(maxLength).trimmingCharacters(in: .whitespaces) + "…"
    }

    /// The provider's own sentence when the text embeds a JSON error object.
    /// - Parameter text: failure text after any status code was removed.
    /// - Returns: the object's `message`, directly or under `error`, or nil
    ///   when the text carries no such object.
    private static func embeddedSentence(in text: String) -> String? {
        guard let brace = text.firstIndex(of: "{") else { return nil }
        let json = String(text[brace...])
        if let data = json.data(using: .utf8),
           let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        {
            if let message = object["message"] as? String {
                return message
            }
            if let inner = object["error"] as? [String: Any], let message = inner["message"] as? String {
                return message
            }
        }
        // A truncated object still names its message; its closing quote may be
        // the part the Host cut.
        guard let regex = try? NSRegularExpression(pattern: #""message"\s*:\s*"([^"]*)"#),
              let match = regex.firstMatch(in: json, range: NSRange(json.startIndex..., in: json)),
              let range = Range(match.range(at: 1), in: json)
        else { return nil }
        return String(json[range])
    }
}
