//
//  RoomWorkSheet.swift
//  Tomato Remote
//
//  The supervisor and member-triggered Tickets of one work team, with the
//  persistent member Session behind each assignment.
//

import SwiftUI

/// The room's real work records, read through `room/work` when the sheet opens.
struct RoomWorkSheet: View {
    @EnvironmentObject private var app: AppModel
    @Environment(\.dismiss) private var dismiss
    let room: Room
    @ObservedObject var thread: RoomThreadModel

    var body: some View {
        NavigationStack {
            Group {
                if let error = thread.workErrorMessage {
                    ErrorBanner(message: error) {
                        Task { await thread.loadWork() }
                    }
                    .padding(20)
                }
                if thread.isLoadingWork, thread.work.isEmpty {
                    ProgressView("正在读取 Ticket…")
                        .frame(maxWidth: .infinity)
                        .padding(.top, 60)
                } else if thread.work.isEmpty {
                    EmptyPlaceholder(
                        systemImage: "ticket",
                        title: "还没有 Ticket",
                        detail: "把任务交给主管或 @ 一位成员后，分派和执行记录会出现在这里。"
                    )
                } else {
                    List {
                        ForEach(thread.work) { record in
                            NavigationLink {
                                ChatView(
                                    sessionId: "room-\(room.id)-\(record.member)",
                                    title: "\(memberName(record.member)) · 执行会话",
                                    model: app
                                )
                            } label: {
                                row(record)
                            }
                            .accessibilityIdentifier("room.work.\(record.ticket)")
                        }
                    }
                    .listStyle(.plain)
                }
            }
            .background(TomatoSurface.page)
            .navigationTitle("任务 Ticket")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") { dismiss() }
                }
                ToolbarItem(placement: .topBarLeading) {
                    if thread.isLoadingWork, !thread.work.isEmpty {
                        ProgressView().controlSize(.small)
                    }
                }
            }
        }
    }

    /// One Ticket and its latest assignment state.
    private func row(_ record: RoomWorkRecord) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                StatusPill(text: roomWorkStateLabel(record.state), tone: roomWorkStateTone(record.state))
                Spacer(minLength: 6)
                Text(relativeTime(record.at))
                    .font(.caption2)
                    .foregroundStyle(TomatoToken.labelCaption)
            }
            Text(record.subject)
                .font(.subheadline.weight(.medium))
                .foregroundStyle(TomatoToken.labelPrimary)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                Text(memberName(record.member))
                    .font(.caption)
                    .foregroundStyle(TomatoToken.labelCaption)
                Text("\(record.rounds) 轮执行")
                    .font(.caption)
                    .foregroundStyle(TomatoToken.labelCaption)
                if let review = record.review {
                    Text("\(review.rounds) 轮验收")
                        .font(.caption)
                        .foregroundStyle(TomatoToken.labelCaption)
                }
            }
            if let findings = record.review?.findings, !findings.isEmpty {
                Text(findings.joined(separator: "；"))
                    .font(.caption)
                    .foregroundStyle(TomatoToken.labelCaption)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 5)
    }

    /// Display name of the member who owns the Ticket.
    private func memberName(_ id: String) -> String {
        room.members.first { $0.id == id }?.label ?? id
    }
}

/// Human label of a Ticket's latest assignment state.
func roomWorkStateLabel(_ state: String) -> String {
    switch state {
    case "running": "执行中"
    case "ready": "已交付"
    case "blocked": "受阻"
    case "failed": "失败"
    case "dropped": "已中止"
    default: state
    }
}

/// Tone of a Ticket's latest assignment state.
func roomWorkStateTone(_ state: String) -> StatusPill.Tone {
    switch state {
    case "running": .active
    case "ready": .ok
    case "blocked", "failed": .error
    default: .idle
    }
}
