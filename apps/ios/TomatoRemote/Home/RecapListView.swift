//
//  RecapListView.swift
//  Tomato Remote
//
//  今日回顾 full list: demo-styled rows, lazy pagination (20/page), tap a row
//  to read the whole work item in RecapDetailView.
//

import SwiftUI

struct RecapListView: View {
    let items: [DailyRecap.WorkItem]
    let day: String
    @State private var visible = 20
    @State private var selected: DailyRecap.WorkItem?

    private var page: [DailyRecap.WorkItem] {
        Array(items.prefix(visible))
    }

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 8) {
                ForEach(Array(page.enumerated()), id: \.offset) { idx, item in
                    Button {
                        selected = item
                    } label: {
                        row(item)
                    }
                    .buttonStyle(.plain)
                    .onAppear {
                        if idx == page.count - 1, visible < items.count {
                            visible += 20
                        }
                    }
                }
                if visible < items.count {
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.small)
                        Text("加载更多…").font(.caption).foregroundStyle(TomatoInk.tertiary)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 12)
                } else if !items.isEmpty {
                    Text("已加载全部 \(items.count) 条").font(.caption).foregroundStyle(TomatoInk.tertiary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                }
            }
            .padding(.horizontal, 18)
            .padding(.top, 12)
            .padding(.bottom, 24)
        }
        .background(TomatoSurface.page)
        .navigationTitle("今日回顾")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .toolbarBackground(TomatoSurface.page, for: .navigationBar)
        .navigationDestination(item: $selected) { item in
            RecapDetailView(item: item, day: day)
        }
        .overlay {
            if items.isEmpty {
                DemoEmpty(icon: "checklist", title: "今天还没有回顾", desc: "会话产生结论后会在这里归纳。")
            }
        }
        .onAppear {
            // TEMP(demo-verify): 启动参数直接打开第一条详情，便于真机截图验收。
            if ProcessInfo.processInfo.arguments.contains("-TOMATO_OPEN_RECAP_DETAIL"), selected == nil {
                selected = items.first
            }
        }
    }

    private func row(_ item: DailyRecap.WorkItem) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Circle()
                .fill(item.status == "done" ? TomatoContainer.success
                    .label : (item.status == "ongoing" ? TomatoBrand.solid : TomatoSurface.card))
                .frame(width: 10, height: 10)
                .overlay(Circle().strokeBorder(item.status == "done" ? TomatoContainer.success.label : TomatoBrand.solid, lineWidth: 2))
                .padding(.top, 5)
            VStack(alignment: .leading, spacing: 3) {
                Text(item.problem)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(TomatoInk.primary)
                    .lineLimit(1).truncationMode(.tail)
                Text(item.conclusion)
                    .font(.caption)
                    .foregroundStyle(TomatoInk.secondary)
                    .lineLimit(2).truncationMode(.tail)
            }
            Spacer(minLength: 0)
            DemoPill(text: statusText(item.status), state: statusState(item.status))
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous).strokeBorder(TomatoLine.hairline, lineWidth: 1))
    }

    private func statusText(_ s: String) -> String {
        switch s {
        case "done": "完成"
        case "ongoing": "进行中"
        case "blocked": "受阻"
        default: s
        }
    }

    private func statusState(_ s: String) -> DemoPillState {
        switch s {
        case "done": .ok
        case "ongoing": .run
        case "blocked": .bad
        default: .idle
        }
    }
}

struct RecapDetailView: View {
    let item: DailyRecap.WorkItem
    let day: String

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 8) {
                    DemoPill(
                        text: item.status == "done" ? "完成" : (item.status == "ongoing" ? "进行中" : "受阻"),
                        state: item.status == "done" ? .ok : (item.status == "ongoing" ? .run : .bad)
                    )
                    Text(day).font(.caption.monospacedDigit()).foregroundStyle(TomatoInk.tertiary)
                    Spacer()
                }
                Text(item.problem)
                    .font(.title3.weight(.bold))
                    .foregroundStyle(TomatoInk.primary)
                    .fixedSize(horizontal: false, vertical: true)
                VStack(alignment: .leading, spacing: 6) {
                    Text("结论").font(.caption.weight(.bold)).foregroundStyle(TomatoInk.tertiary)
                    Text(item.conclusion)
                        .font(.subheadline)
                        .foregroundStyle(TomatoInk.secondary)
                        .lineSpacing(4)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous).strokeBorder(
                    TomatoLine.hairline,
                    lineWidth: 1
                ))
                if let ids = item.sessionIds, !ids.isEmpty {
                    Text("关联会话 \(ids.count) 个").font(.caption).foregroundStyle(TomatoInk.tertiary)
                }
            }
            .padding(18)
        }
        .background(TomatoSurface.page)
        .navigationTitle("回顾详情")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .toolbarBackground(TomatoSurface.page, for: .navigationBar)
    }
}
