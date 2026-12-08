//
//  AccountView.swift
//  Tomato Remote
//
//  The 我的 tab, reconstructed 1:1 from the concept demo `viewAccount()`:
//  a page head with Host / 记忆 / 通知 chips, the signed-in profile row, the
//  当前 Host group row, the 设置 grouped plain rows (three destinations,
//  two toggles, the about sheet), and the danger actions at the bottom.
//  Pairing, Feishu sign-in, session reads and route pushes are unchanged.
//

import SwiftUI

struct AccountView: View {
    @EnvironmentObject private var model: AppModel
    @EnvironmentObject private var journal: UsageJournal
    @StateObject private var auth = AccountAuthStore.shared

    @State private var session: AccountSession?
    /// Account the phone's own Feishu session names, when it has one.
    @State private var localUser: CompanyUser?
    @State private var errorMessage: String?
    @State private var isLoading = false
    @State private var isSigningOut = false
    @State private var showsLogin = false
    @State private var showsAbout = false
    /// When the account card last read successfully; a tab return inside the
    /// window reuses it.
    @State private var loadedAt: Date?
    /// Pushed destinations; a deep link appends the memory page once rather
    /// than flipping a bound presentation flag from two places.
    @State private var path = NavigationPath()

    /// 通知偏好：演示里是内存态开关；本机尚未持久化通知设置。
    @State private var notifyEnabled = true
    /// Appearance choice, stored under the same `tomato.appearance` key the
    /// root scene reads to apply `.preferredColorScheme`.
    @AppStorage("tomato.appearance") private var appearance = "dark"

    private static let memoryRoute = "memory"
    private static let desktopRoute = "desktop"
    private static let speechRoute = "speech"
    private static let logsRoute = "logs"

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                // Lazy: the sections below the fold are not built during the
                // tab switch, which measured as a 291 ms stall.
                LazyVStack(alignment: .leading, spacing: 0) {
                    pageHead

                    if let errorMessage {
                        ErrorBanner(message: errorMessage) { Task { await load() } }
                            .padding(.horizontal, 18)
                            .padding(.top, 12)
                    }

                    profileRow

                    if !isSignedIn {
                        loginButton
                    }

                    hostSection
                    settingsSection
                    actions
                }
                .padding(.bottom, 88)
            }
            .background(TomatoSurface.page)
            // No page title: the head card and the rows are the page.
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            .tomatoScrollEdge()
            .tomatoFloatingTabs()
            .navigationDestination(for: String.self) { route in
                switch route {
                case Self.memoryRoute: MemoryView()
                case Self.desktopRoute: DesktopStatusView()
                case Self.speechRoute: LocalSpeechSettingsView()
                case Self.logsRoute: DiagnosticsView()
                default: EmptyView()
                }
            }
            .task(id: model.showsMemory) {
                guard model.showsMemory, path.isEmpty else { return }
                path.append(Self.memoryRoute)
                model.showsMemory = false
            }
            .task(id: model.showsLogs) {
                guard model.showsLogs, path.isEmpty else { return }
                path.append(Self.logsRoute)
                model.showsLogs = false
            }
            .task {
                if let loadedAt, Date().timeIntervalSince(loadedAt) < 30 {
                    return
                }
                await load()
                if errorMessage == nil {
                    loadedAt = Date()
                }
            }
            .refreshable {
                await load()
                if errorMessage == nil {
                    loadedAt = Date()
                }
            }
            .task {
                #if DEBUG
                    // A sign-in check can open the flow without a tap; a release
                    // build never reaches this branch.
                    if ProcessInfo.processInfo.arguments.contains("-TOMATO_OPEN_LOGIN"), !isSignedIn {
                        showsLogin = true
                    }
                #endif
            }
            .sheet(isPresented: $showsLogin) {
                FeishuLoginSheet(base: CompanyAuth.baseURL) { session, user in
                    auth.save(sessionId: session, searchBaseURL: CompanyAuth.baseURL.absoluteString)
                    localUser = user
                    Task { await load() }
                }
                .tomatoSheet([.large])
            }
            .sheet(isPresented: $showsAbout) {
                AboutPrivacySheet()
                    .tomatoSheet([.medium])
            }
            .onChange(of: auth.isSignedIn) { _, signedIn in
                // The web view's own dismiss can race the cookie hand-off; the
                // parent closes the sheet as soon as the session is stored.
                if signedIn {
                    showsLogin = false
                }
            }
        }
    }

    // MARK: - Page head (demo .pageHead)

    private var pageHead: some View {
        DemoPageHead(
            icon: "person.fill",
            title: "我的",
            sub: "账号、Host 与偏好设置。",
            chips: [
                (TomatoContainer.success.label, "Host", hostState),
                (nil, "记忆", "\(memoryCount)"),
                (nil, "通知", notifyEnabled ? "开" : "关"),
            ]
        )
        .padding(.horizontal, 18)
        .padding(.top, 12)
    }

    // MARK: - Profile row (demo .row under the head)

    private var profileRow: some View {
        HStack(spacing: 12) {
            AccountAvatar(initial: displayName?.first.map(String.init))
            VStack(alignment: .leading, spacing: 2) {
                Text(profileTitle)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(TomatoInk.primary)
                    .lineLimit(1)
                Text(profileSubtitle)
                    .font(.caption)
                    .foregroundStyle(TomatoInk.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 6)
            let profileState: DemoPillState = isSignedIn ? .ok : .idle
            DemoPill(text: statusText, state: profileState, icon: profileState.demoIcon)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(minHeight: 56)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous)
                .strokeBorder(TomatoLine.hairline, lineWidth: 1)
        )
        .padding(.horizontal, 18)
        .padding(.top, 12)
    }

    /// The one account action a signed-out phone needs, kept beside the profile
    /// card instead of at the bottom of the page.
    private var loginButton: some View {
        FeishuLoginButton(
            title: "用飞书登录",
            isEnabled: !isLoading,
            isBusy: isLoading
        ) {
            showsLogin = true
        }
        .accessibilityIdentifier("account.login")
        .padding(.horizontal, 18)
        .padding(.top, 12)
    }

    // MARK: - Current Host (demo .group + .row)

    private var hostSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            DemoGroup(title: "当前 Host")
            AccountHostRow(
                icon: "desktopcomputer",
                title: hostName,
                desc: model.hostLabel,
                trailing: {
                    let hostPillState: DemoPillState = model.hub == nil ? .idle : .ok
                    DemoPill(text: hostState, state: hostPillState, icon: hostPillState.demoIcon)
                }
            ) {
                path.append(Self.desktopRoute)
            }
            .accessibilityIdentifier("account.desktop")
            .padding(.horizontal, 18)
        }
    }

    // MARK: - Settings (demo .group + card of .plain rows)

    private var settingsSection: some View {
        VStack(alignment: .leading, spacing: 0) {
            DemoGroup(title: "设置")
            VStack(spacing: 0) {
                AccountSettingRow(
                    icon: "brain.head.profile",
                    title: "个人记忆",
                    desc: "偏好、习惯和事实",
                    trailing: { settingsChevron }
                ) {
                    path.append(Self.memoryRoute)
                }
                .accessibilityIdentifier("account.memory")

                rowDivider

                AccountSettingRow(
                    icon: "desktopcomputer",
                    title: "桌面与配对",
                    desc: "Host 地址、配对与连接",
                    trailing: { settingsChevron }
                ) {
                    path.append(Self.desktopRoute)
                }

                rowDivider

                AccountSettingRow(
                    icon: "waveform.badge.mic",
                    title: "离线语音识别",
                    desc: LocalSpeechRecognizer.shared.isModelInstalled ? "SenseVoiceSmall 已就绪" : "按需下载 sherpa-onnx 模型",
                    trailing: { settingsChevron }
                ) {
                    path.append(Self.speechRoute)
                }
                .accessibilityIdentifier("account.speech")

                rowDivider

                AccountSettingRow(
                    icon: "doc.text.magnifyingglass",
                    title: "运行日志",
                    desc: "网络、流与界面事件",
                    trailing: { settingsChevron }
                ) {
                    path.append(Self.logsRoute)
                }
                .accessibilityIdentifier("account.logs")

                rowDivider

                AccountSettingRow(
                    icon: "bell",
                    title: "通知",
                    desc: "任务完成与待确认提醒",
                    trailing: {
                        DemoSwitch(on: notifyEnabled) { notifyEnabled.toggle() }
                    }
                )

                rowDivider

                AccountSettingRow(
                    icon: "moon",
                    title: "深色模式",
                    desc: "跟随手动切换",
                    trailing: {
                        DemoSwitch(on: appearance != "light") {
                            appearance = appearance == "light" ? "dark" : "light"
                        }
                    }
                )

                rowDivider

                AccountSettingRow(
                    icon: "shield.lease",
                    title: "关于与隐私",
                    desc: "版本、数据与权限",
                    trailing: { settingsChevron }
                ) {
                    showsAbout = true
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 4)
            .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous)
                    .strokeBorder(TomatoLine.hairline, lineWidth: 1)
            )
            .padding(.horizontal, 18)
        }
    }

    private var settingsChevron: some View {
        Image(systemName: "chevron.right")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(TomatoInk.tertiary)
    }

    private var rowDivider: some View {
        Divider().overlay(TomatoLine.hairline)
    }

    // MARK: - Danger actions

    private var actions: some View {
        VStack(spacing: 12) {
            if isSignedIn {
                TomatoSecondaryButton(
                    title: "退出登录",
                    systemImage: "rectangle.portrait.and.arrow.right",
                    isDestructive: true,
                    isEnabled: !isSigningOut
                ) {
                    Task { await signOut() }
                }
            }
            TomatoSecondaryButton(
                title: "解除配对",
                systemImage: "link.badge.plus",
                isDestructive: true
            ) {
                model.unpair()
            }
            Text("登录由公司飞书完成，会话保存在这台手机的钥匙串；没有配对 Mac 也能登录。解除配对只清除这台 Mac 的配对凭据。")
                .font(.caption)
                .foregroundStyle(TomatoInk.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 18)
        .padding(.top, 16)
    }

    // MARK: - Actions

    private func load() async {
        AppLog.screen("账号")
        isLoading = true
        defer { isLoading = false }
        // A session without an origin cannot verify or search; keep none.
        if auth.isSignedIn, auth.searchContext == nil {
            auth.clear()
        }
        if let context = auth.searchContext {
            do {
                localUser = try await CompanyAuth.verify(base: context.base, sessionId: context.sessionId)
                session = nil
                errorMessage = nil
                return
            } catch {
                guard let authError = error as? CompanyAuthError, case .expired = authError else {
                    // The session came from a completed Feishu exchange; a
                    // profile read that fails does not make it invalid. The
                    // Host projection, when this phone is paired, still names
                    // the person.
                    AppLog.warning(.app, "飞书账号读取失败", detail: describe(error))
                    await loadHostProjection()
                    return
                }
                // The stored session no longer verifies; forget it and fall
                // back to the Host's projection, which may still be signed in.
                AppLog.warning(.app, "飞书会话失效", detail: describe(error))
                auth.clear()
                localUser = nil
            }
        }
        await loadHostProjection()
    }

    /// Read the account a paired Host projects, or leave the phone's own signed
    /// state visible when no Host is reachable.
    private func loadHostProjection() async {
        guard let hub = model.hub else {
            session = nil
            if !auth.isSignedIn {
                localUser = nil
            }
            errorMessage = nil
            return
        }
        do {
            session = try await hub.accountSession()
            errorMessage = nil
        } catch {
            // The phone's own session is still valid; a Host that is asleep is
            // not a reason to show a sign-in failure on this card.
            if auth.isSignedIn {
                session = nil
                errorMessage = nil
            } else {
                errorMessage = describe(error)
            }
        }
    }

    private func signOut() async {
        isSigningOut = true
        defer { isSigningOut = false }
        if let context = auth.searchContext {
            await CompanyAuth.logout(base: context.base, sessionId: context.sessionId)
        }
        if let hub = model.hub {
            do {
                try await hub.signOutAccount()
            } catch {
                errorMessage = describe(error)
            }
        }
        // The local session is cleared even when a service could not be told; a
        // phone that keeps a revoked cookie would look signed in forever.
        auth.clear()
        localUser = nil
        await load()
    }
}

extension AccountView {
    /// Whether this phone holds a session of its own or inherits the Host's.
    private var isSignedIn: Bool {
        auth.isSignedIn || session?.isSignedIn == true
    }

    /// Display name from whichever account the phone can see.
    private var displayName: String? {
        localUser?.displayName ?? session?.user?.displayName
    }

    /// Email from whichever account the phone can see.
    private var email: String? {
        localUser?.email ?? session?.user?.email
    }

    private var profileTitle: String {
        if let displayName {
            return displayName
        }
        return isSignedIn ? "已登录" : "未登录"
    }

    private var profileSubtitle: String {
        email ?? subtitle
    }

    private var subtitle: String {
        if auth.isSignedIn {
            return "本机飞书登录"
        }
        if session?.isUnavailable == true {
            return "Host 没有配置登录服务"
        }
        if session?.isShared == true {
            return "来自这台 Mac 的登录"
        }
        return session?.user?.email ?? "Host 账号"
    }

    private var statusText: String {
        if isLoading {
            return "读取中"
        }
        if isSignedIn {
            return "已登录"
        }
        if session?.isUnavailable == true {
            return "未启用"
        }
        return "未登录"
    }

    private var hostName: String {
        model.profile?.authority ?? "未配对"
    }

    private var hostState: String {
        model.hub == nil ? "离线" : "在线"
    }

    /// Derived personal facts this device proposes; mirrors the demo's memory
    /// count chip without touching the memory data layer.
    private var memoryCount: Int {
        PersonalMemory.derive(from: journal.events).facts.count
    }
}

// MARK: - Account-scoped private components

/// demo .avatar: 44pt gradient circle carrying the account initial or a glyph.
private struct AccountAvatar: View {
    let initial: String?

    var body: some View {
        ZStack {
            Circle().fill(TomatoGradient.user)
            if let initial {
                Text(initial)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(TomatoInk.onRed)
            } else {
                Image(systemName: "person.fill")
                    .font(.system(size: 18))
                    .foregroundStyle(TomatoInk.onRed)
            }
        }
        .frame(width: 44, height: 44)
    }
}

/// demo .row with a `chip-ico.leaf` (green wash + green glyph), used by the
/// 当前 Host entry.
private struct AccountHostRow<Trailing: View>: View {
    let icon: String
    let title: String
    let desc: String
    @ViewBuilder var trailing: () -> Trailing
    var action: (() -> Void)?

    var body: some View {
        Button(action: { action?() }) {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 16, weight: .medium))
                    .foregroundStyle(TomatoContainer.success.label)
                    .frame(width: 36, height: 36)
                    .background(
                        TomatoContainer.success.fill,
                        in: RoundedRectangle(cornerRadius: 11, style: .continuous)
                    )
                VStack(alignment: .leading, spacing: 1) {
                    Text(title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(TomatoInk.primary)
                        .lineLimit(1)
                    Text(desc)
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(TomatoInk.secondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 6)
                trailing()
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(minHeight: 56)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                TomatoSurface.card,
                in: RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous)
            )
            .overlay(
                RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous)
                    .strokeBorder(TomatoLine.hairline, lineWidth: 1)
            )
        }
        .buttonStyle(TomatoPressableStyle())
    }
}

/// demo .plain: borderless settings row inside the grouped card, with a
/// brand-coloured glyph and an arbitrary trailing view (chevron or switch).
private struct AccountSettingRow<Trailing: View>: View {
    let icon: String
    let title: String
    let desc: String
    @ViewBuilder var trailing: () -> Trailing
    var action: (() -> Void)?

    /// The glyph is centred on the row's full height, not on the text block.
    ///
    /// The row's content is the two text lines and the trailing control; the
    /// two-line block carries a little more above its centre than below (a
    /// short caption line under a taller title), so an icon centred in the
    /// stack sat high against the chevron. The icon alone takes the row's own
    /// height as its frame, which puts its centre on the row's centre.
    var body: some View {
        Button(action: { action?() }) {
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
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// demo aboutSheet: version / data / memory / permission facts in a sheet.
private struct AboutPrivacySheet: View {
    @Environment(\.dismiss) private var dismiss

    private var version: String {
        let short = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0"
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String
        return build.map { "\(short) (\($0))" } ?? short
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SheetHeader(title: "关于与隐私", caption: "版本、数据与权限说明", onClose: { dismiss() })
            VStack(spacing: 0) {
                kv("版本", version)
                kv("数据", "本机账号与会话缓存")
                kv("记忆", "个人记忆保存在本机，可同步到配对 Host")
                kv("网络", "仅与配对 Host 直连")
            }
            .padding(.horizontal, 20)
        }
        .padding(.bottom, 20)
        .tomatoSheetContent()
    }

    private func kv(_ key: String, _ value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(key)
                .font(.footnote)
                .foregroundStyle(TomatoInk.secondary)
            Spacer(minLength: 12)
            Text(value)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(TomatoInk.primary)
                .multilineTextAlignment(.trailing)
        }
        .padding(.vertical, 11)
        .overlay(alignment: .bottom) {
            Divider().overlay(TomatoLine.hairline)
        }
    }
}
