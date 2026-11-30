//
//  HubClient+Create.swift
//  Tomato Remote
//
//  Creating the two shared objects a Desktop also owns: a hired Rbot from one of
//  the Host's templates, and a room assembled from published robots.
//
//  Both writes land in the Host's own store, so the Desktop lists them on its
//  next read without any sync step of its own.
//

import Foundation

extension HubClient {
    /// Hire one robot from a registered template.
    /// - Parameters:
    ///   - templateId: template to copy.
    ///   - name: display name; the Host uses the template's localized name when nil.
    ///   - locale: locale whose template copy fills the specification.
    ///   - workspaceRoot: directory a rootless template inherits; nil keeps its own roots.
    /// - Returns: the hired robot.
    func hireRobot(templateId: String, name: String?, locale: String = "zh-CN", workspaceRoot: String? = nil) async throws -> Robot {
        var request: [String: JSONValue] = [
            "templateId": .string(templateId),
            "locale": .string(locale),
        ]
        if let name, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            request["name"] = .string(name)
        }
        if let workspaceRoot, !workspaceRoot.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            request["workspaceRoot"] = .string(workspaceRoot)
        }
        return try await call("robot/hire", body: JSONValue.object(request), as: Robot.self)
    }

    /// Publish a new room or save a new revision of an existing one.
    /// - Parameters:
    ///   - id: existing room to revise; nil creates a new room.
    ///   - spec: complete specification, preserving fields the phone does not edit.
    /// - Returns: the stored room and its new revision.
    func publishRoom(id: String? = nil, spec: JSONValue) async throws -> Room {
        var request: [String: JSONValue] = ["spec": spec]
        if let id {
            request["id"] = .string(id)
        }
        return try await call("room/publish", body: JSONValue.object(request), as: Room.self)
    }
}
