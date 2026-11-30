//
//  RoomSettingsSheet.swift
//  Tomato Remote
//
//  Save a work team's name and charter as a new revision without rebuilding or
//  dropping the specification fields the phone does not expose.
//

import SwiftUI

/// Edit the small set of fields a phone should change and publish the complete spec.
struct RoomSettingsSheet: View {
    let room: Room
    let hub: HubClient?

    @Environment(\.dismiss) private var dismiss
    @State private var name: String
    @State private var charter: String
    @State private var isSaving = false
    @State private var errorMessage: String?

    init(room: Room, hub: HubClient?) {
        self.room = room
        self.hub = hub
        _name = State(initialValue: room.name)
        _charter = State(initialValue: room.charter)
    }

    private var canSave: Bool {
        !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !charter.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && room.rawSpec.objectValue != nil
    }

    var body: some View {
        VStack(spacing: 0) {
            SheetHeader(
                title: "群聊设置",
                caption: "保存会生成新版本；成员、主管、权限和限制配置保持不变。",
                onClose: { dismiss() }
            )
            Form {
                Section("群聊") {
                    TextField("名称", text: $name)
                    TextField("团队目标与验收标准", text: $charter, axis: .vertical)
                        .lineLimit(3 ... 7)
                }
                Section {
                    if let root = room.workspaceRoot {
                        LabeledContent("工作目录", value: root)
                    }
                    LabeledContent("当前版本", value: "r\(room.revision)")
                    LabeledContent("主管", value: coordinatorName)
                }
                if let errorMessage {
                    Section {
                        Text(errorMessage)
                            .font(.footnote)
                            .foregroundStyle(TomatoToken.stateErrorPrimary)
                    }
                }
            }
            .tomatoSheetContent()
            SheetPrimaryButton(title: "保存配置", isBusy: isSaving, isEnabled: canSave) {
                Task { await save() }
            }
            .padding(.top, 8)
            .padding(.bottom, 16)
            .accessibilityIdentifier("room.settings.save")
        }
    }

    /// Current coordinator from the spec's routing rather than from member order.
    private var coordinatorName: String {
        guard let id = room.rawSpec["routing"]?["coordinator"]?.stringValue else {
            return room.members.first { $0.role == "coordinator" }?.label ?? "未指定"
        }
        return room.members.first { $0.id == id }?.label ?? id
    }

    /// Publish only the edited fields over the complete current specification.
    private func save() async {
        guard let hub, var fields = room.rawSpec.objectValue else {
            errorMessage = "当前 Host 未提供完整群聊配置，无法保存。"
            return
        }
        isSaving = true
        defer { isSaving = false }
        errorMessage = nil
        fields["name"] = .string(name.trimmingCharacters(in: .whitespacesAndNewlines))
        fields["charter"] = .string(charter.trimmingCharacters(in: .whitespacesAndNewlines))
        do {
            _ = try await hub.publishRoom(id: room.id, spec: .object(fields))
            dismiss()
        } catch {
            errorMessage = describe(error)
        }
    }
}
