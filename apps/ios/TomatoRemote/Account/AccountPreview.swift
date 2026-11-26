//
//  AccountPreview.swift
//  Tomato Remote
//
//  Debug-only harness for the account surface's layout.
//
//  The real page needs a paired Host and a signed-in account. This preview
//  draws the settings group and its neighbours over sample rows, so a row's
//  vertical alignment can be inspected on a simulator with no Host at all.
//

#if DEBUG
    import SwiftUI

    /// The account page's settings group under fixed content, for layout checks.
    struct AccountLayoutPreview: View {
        var body: some View {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    sectionTitle("当前 Host")
                    hostRow
                    sectionTitle("设置")
                    settingsGroup
                    sectionTitle("危险操作")
                    dangerRow
                }
                .padding(.horizontal, 18)
                .padding(.vertical, 20)
            }
            .background(TomatoSurface.page)
            .navigationTitle("我的")
            .navigationBarTitleDisplayMode(.inline)
        }

        private func sectionTitle(_ text: String) -> some View {
            Text(text)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(TomatoInk.secondary)
                .padding(.leading, 4)
        }

        private var chevron: some View {
            Image(systemName: "chevron.right")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(TomatoInk.tertiary)
        }

        private var switchOn: some View {
            Toggle("", isOn: .constant(true))
                .labelsHidden()
                .tint(TomatoBrand.solid)
                .allowsHitTesting(false)
        }

        private var hostRow: some View {
            settingCard {
                AccountPreviewHostRow()
            }
        }

        private var dangerRow: some View {
            Button {} label: {
                Label("退出登录", systemImage: "rectangle.portrait.and.arrow.right")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(TomatoBrand.solid)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 14)
                    .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous)
                            .strokeBorder(TomatoLine.hairline, lineWidth: 1)
                    )
            }
            .buttonStyle(.plain)
        }

        /// The same grouped card the page draws: one rounded card, hairline
        /// dividers between the rows.
        private var settingsGroup: some View {
            settingCard {
                VStack(spacing: 0) {
                    AccountPreviewSettingRow(icon: "brain.head.profile", title: "个人记忆", desc: "偏好、习惯和事实") { chevron }
                    Divider().overlay(TomatoLine.hairline)
                    AccountPreviewSettingRow(icon: "desktopcomputer", title: "桌面与配对", desc: "Host 地址、配对与连接") { chevron }
                    Divider().overlay(TomatoLine.hairline)
                    AccountPreviewSettingRow(icon: "doc.text.magnifyingglass", title: "运行日志", desc: "网络、流与界面事件") { chevron }
                    Divider().overlay(TomatoLine.hairline)
                    AccountPreviewSettingRow(icon: "bell", title: "通知", desc: "任务完成与待确认提醒") { switchOn }
                    Divider().overlay(TomatoLine.hairline)
                    AccountPreviewSettingRow(icon: "moon", title: "深色模式", desc: "跟随手动切换") { switchOn }
                    Divider().overlay(TomatoLine.hairline)
                    AccountPreviewSettingRow(icon: "shield.lease", title: "关于与隐私", desc: "版本、数据与权限") { chevron }
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 4)
            }
        }

        private func settingCard(@ViewBuilder _ content: () -> some View) -> some View {
            content()
                .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous)
                        .strokeBorder(TomatoLine.hairline, lineWidth: 1)
                )
        }
    }

    /// The settings row under test, copied from `AccountSettingRow` so the
    /// preview keeps drawing something even while the page changes.
    private struct AccountPreviewSettingRow<Trailing: View>: View {
        let icon: String
        let title: String
        let desc: String
        @ViewBuilder var trailing: () -> Trailing

        var body: some View {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.footnote)
                    .foregroundStyle(TomatoBrand.solid)
                    .frame(width: 22)
                    .frame(maxHeight: .infinity)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(TomatoInk.primary)
                    Text(desc)
                        .font(.caption)
                        .foregroundStyle(TomatoInk.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 6)
                trailing()
            }
            .padding(.horizontal, 4)
            .padding(.vertical, 10)
            .frame(minHeight: 48)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// The 当前 Host row under test, copied for the same reason.
    private struct AccountPreviewHostRow: View {
        var body: some View {
            HStack(spacing: 12) {
                Image(systemName: "desktopcomputer")
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(TomatoContainer.success.label)
                    .frame(width: 36, height: 36)
                    .background(
                        TomatoContainer.success.fill,
                        in: RoundedRectangle(cornerRadius: 11, style: .continuous)
                    )
                VStack(alignment: .leading, spacing: 1) {
                    Text("mounted-lessons-…")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(TomatoInk.primary)
                        .lineLimit(1)
                    Text("https://mounted-lesson…")
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(TomatoInk.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 6)
                DemoPill(text: "在线", state: .ok, icon: DemoPillState.ok.demoIcon)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(minHeight: 56)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
#endif
