//
//  LocalSpeechSettingsView.swift
//  Tomato Remote
//
//  Manage the on-device sherpa-onnx (SenseVoiceSmall INT8) speech recognition
//  model: download on demand with progress, toggle on/off, or remove to reclaim
//  storage.
//

import SwiftUI

struct LocalSpeechSettingsView: View {
    @ObservedObject private var speech = LocalSpeechRecognizer.shared

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                headerCard
                statusCard
                noteCard
            }
            .padding(.horizontal, 18)
            .padding(.top, 14)
            .padding(.bottom, 40)
        }
        .background(TomatoSurface.page)
        .navigationTitle("离线语音识别")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { speech.refreshAvailability() }
    }

    private var headerCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 10) {
                Image(systemName: "waveform.badge.mic")
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(TomatoBrand.solid)
                VStack(alignment: .leading, spacing: 2) {
                    Text("SenseVoiceSmall (INT8)")
                        .font(.headline)
                        .foregroundStyle(TomatoInk.primary)
                    Text("开源 sherpa-onnx 端侧推理 · 中英混排高精度")
                        .font(.caption)
                        .foregroundStyle(TomatoInk.secondary)
                }
            }
            Text("松开录音后直接在手机本地完成二次精修，自动加标点并转简体，无需连网或依赖 Mac；在会话页与 Claude 页均可使用。")
                .font(.footnote)
                .foregroundStyle(TomatoInk.secondary)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous)
                .strokeBorder(TomatoLine.hairline, lineWidth: 1)
        )
    }

    private var statusCard: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("启用端侧精修")
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(TomatoInk.primary)
                Spacer()
                DemoSwitch(on: speech.enabled) {
                    speech.enabled.toggle()
                }
            }

            Divider().overlay(TomatoLine.hairline)

            HStack {
                Text("模型状态")
                    .font(.subheadline)
                    .foregroundStyle(TomatoInk.secondary)
                Spacer()
                Text(statusLabel)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(statusColor)
            }

            switch speech.state {
            case .notDownloaded:
                TomatoPrimaryButton(title: "下载离线模型（约 229 MB）", systemImage: "arrow.down.circle") {
                    speech.prepareModel()
                }
            case let .downloading(progress, resource):
                VStack(alignment: .leading, spacing: 8) {
                    ProgressView(value: progress)
                        .tint(TomatoBrand.solid)
                    HStack {
                        Text("正在下载 \(resource)… \(Int(progress * 100))%")
                            .font(.caption)
                            .foregroundStyle(TomatoInk.secondary)
                        Spacer()
                        Button("取消") { speech.cancelDownload() }
                            .font(.caption.weight(.medium))
                            .foregroundStyle(TomatoToken.stateErrorPrimary)
                    }
                }
            case let .verifying(resource):
                HStack(spacing: 8) {
                    ProgressView()
                    Text("正在校验 \(resource) SHA-256…")
                        .font(.caption)
                        .foregroundStyle(TomatoInk.secondary)
                }
            case .ready:
                TomatoSecondaryButton(
                    title: "删除本地模型（释放约 229 MB）",
                    systemImage: "trash",
                    isDestructive: true
                ) {
                    speech.removeModel()
                }
            case let .failed(reason):
                VStack(alignment: .leading, spacing: 10) {
                    Text(reason)
                        .font(.caption)
                        .foregroundStyle(TomatoToken.stateErrorPrimary)
                    TomatoPrimaryButton(title: "重新下载", systemImage: "arrow.clockwise") {
                        speech.prepareModel()
                    }
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: TomatoCorner.card, style: .continuous)
                .strokeBorder(TomatoLine.hairline, lineWidth: 1)
        )
    }

    private var noteCard: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("识别优先级")
                .font(.caption.weight(.semibold))
                .foregroundStyle(TomatoInk.secondary)
            Text(
                "1. 录音中由系统端侧语音引擎提供实时字幕预览。\n2. 松手后若已下载本模型，立即在手机端用 sherpa-onnx (SenseVoiceSmall) 离线精修。\n3. 未下载本地模型时，在已配对会话页自动回落到 Mac Host 精修，无 Mac 时保留系统识别结果。"
            )
            .font(.caption)
            .foregroundStyle(TomatoInk.tertiary)
        }
        .padding(.horizontal, 4)
    }

    private var statusLabel: String {
        switch speech.state {
        case .notDownloaded: "未下载"
        case .downloading: "下载中"
        case .verifying: "校验中"
        case .ready: "已就绪"
        case .failed: "下载失败"
        }
    }

    private var statusColor: Color {
        switch speech.state {
        case .ready: TomatoContainer.success.label
        case .failed: TomatoToken.stateErrorPrimary
        default: TomatoInk.secondary
        }
    }
}
