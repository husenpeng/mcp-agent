//
//  VoiceCapturePanel.swift
//  Tomato Remote
//
//  The recording surface and the separate, editable transcription state.
//  Neither surface writes into the formal composer draft: only the review
//  card's explicit confirmation may do that.
//

import SwiftUI

/// The push-to-talk recording state: cancel, live waveform, and finish.
struct VoiceCapturePanel: View {
    /// The live level, observed here so only this card re-renders while the
    /// recognizer keeps updating it.
    @ObservedObject var live: VoiceLiveCapture
    let phase: VoiceDictation.Phase
    let startedAt: Date?
    let isCancelling: Bool
    let isHandsFree: Bool
    /// Whether Apple's on-device model is producing the live transcript.
    let isPreviewing: Bool
    let onCancel: () -> Void
    let onFinish: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            HStack(spacing: 8) {
                Image(systemName: phase == .finishing ? "text.bubble" : "mic.fill")
                    .font(.caption.weight(.semibold))
                Text(title)
                    .font(.caption.weight(.medium))
                Spacer(minLength: 8)
                clock
                    .font(.caption.monospacedDigit())
            }
            .foregroundStyle(Color.white.opacity(0.92))

            HStack(spacing: 18) {
                recordingButton(
                    icon: "xmark",
                    label: "取消录音",
                    identifier: "composer.dictationCancel",
                    action: onCancel
                )
                waveform
                recordingButton(
                    icon: "arrow.up",
                    label: "完成录音",
                    identifier: "composer.dictationFinish",
                    action: onFinish
                )
            }

            Text(caption)
                .font(.caption)
                .foregroundStyle(Color.white.opacity(0.88))
                .frame(maxWidth: .infinity, alignment: .center)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
        .frame(maxWidth: .infinity)
        .background(
            LinearGradient(
                colors: [TomatoToken.buttonInfoHover, TomatoToken.buttonInfoFill],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            ),
            in: RoundedRectangle(cornerRadius: 20, style: .continuous)
        )
        .accessibilityElement(children: .contain)
        .accessibilityLabel("语音输入")
        .accessibilityIdentifier("composer.dictationPanel")
    }

    @ViewBuilder
    private var clock: some View {
        if let startedAt {
            TimelineView(.periodic(from: startedAt, by: 0.5)) { context in
                Text(Self.clock(context.date.timeIntervalSince(startedAt)))
            }
        } else {
            Text("0:00")
        }
    }

    /// One canvas draws all bars, so a level update does not rebuild a view per
    /// bar ten times a second.
    private var waveform: some View {
        Canvas { context, size in
            let bars = live.meter
            guard !bars.isEmpty else { return }
            let slot = size.width / CGFloat(bars.count)
            let width = max(2, slot * 0.52)
            let color = Color.white.opacity(isListening ? 0.94 : 0.45)
            for (index, value) in bars.enumerated() {
                let height = max(3, size.height * CGFloat(value))
                let rect = CGRect(
                    x: slot * CGFloat(index) + (slot - width) / 2,
                    y: (size.height - height) / 2,
                    width: width,
                    height: height
                )
                context.fill(Path(roundedRect: rect, cornerRadius: width / 2), with: .color(color))
            }
        }
        .frame(maxWidth: .infinity)
        .frame(height: 44)
        .opacity(isCancelling ? 0.45 : 1)
        .accessibilityHidden(true)
    }

    private func recordingButton(
        icon: String,
        label: String,
        identifier: String,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(TomatoToken.buttonInfoFill)
                .frame(width: 44, height: 44)
                .background(Color.white.opacity(0.94), in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(TomatoPressableStyle())
        .disabled(!isListening)
        .opacity(isListening ? 1 : 0.6)
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier)
    }

    private var title: String {
        switch phase {
        case .preparing:
            "正在准备麦克风"
        case .finishing:
            "正在转成文字"
        case .listening:
            isPreviewing ? "正在听写 · 本机实时" : "正在录音"
        case .idle:
            "录音已结束"
        }
    }

    private var caption: String {
        if isCancelling {
            return "松开取消"
        }
        switch phase {
        case .preparing:
            return "正在请求麦克风权限"
        case .finishing:
            return "识别结果会先供你编辑，不会直接改写输入框"
        case .listening:
            return isHandsFree ? "轻点上箭头完成，或点 X 取消" : "上滑取消 · 松开转文字"
        case .idle:
            return ""
        }
    }

    private var isListening: Bool {
        phase == .listening
    }

    /// Elapsed time as `m:ss`, the shape a voice message shows.
    static func clock(_ seconds: TimeInterval) -> String {
        let whole = max(0, Int(seconds.rounded(.down)))
        return String(format: "%d:%02d", whole / 60, whole % 60)
    }
}

/// An editable intermediate transcript. Confirming is the only path that merges
/// recognized speech into the formal composer field.
struct VoiceTranscriptEditor: View {
    @Binding var draft: VoiceTranscriptDraft
    let isRefining: Bool
    @Binding var isEditing: Bool
    let onCancel: () -> Void
    let onConfirm: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 7) {
                Image(systemName: "waveform")
                    .foregroundStyle(TomatoToken.buttonInfoFill)
                Text("确认识别文字")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(TomatoToken.labelSecondary)
                Spacer(minLength: 8)
                if isRefining {
                    ProgressView()
                        .controlSize(.mini)
                    Text("Mac 精修中")
                        .font(.caption)
                        .foregroundStyle(TomatoToken.labelCaption)
                        .accessibilityIdentifier("composer.refining")
                }
            }

            TextField(
                "识别文字，可直接修改",
                text: Binding(
                    get: { draft.text },
                    set: { draft.edit($0) }
                ),
                axis: .vertical
            )
            .lineLimit(2 ... 5)
            .font(.body)
            .foregroundStyle(TomatoToken.labelPrimary)
            .focused($focused)
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(TomatoSurface.page, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .accessibilityLabel("编辑识别文字")
            .accessibilityIdentifier("composer.transcriptInput")

            HStack(spacing: 12) {
                Button("取消", role: .cancel, action: onCancel)
                    .font(.callout.weight(.medium))
                    .foregroundStyle(TomatoToken.labelSecondary)
                    .frame(minWidth: 64, minHeight: 44)
                    .contentShape(Rectangle())
                    .accessibilityIdentifier("composer.transcriptCancel")
                Spacer(minLength: 8)
                Button(action: onConfirm) {
                    Label("加入输入框", systemImage: "arrow.down.to.line")
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 16)
                        .frame(minHeight: 44)
                        .background(TomatoToken.buttonInfoFill, in: Capsule())
                        .contentShape(Capsule())
                }
                .buttonStyle(TomatoPressableStyle())
                .disabled(draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                .opacity(draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.5 : 1)
                .accessibilityIdentifier("composer.transcriptConfirm")
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(TomatoToken.buttonInfoFill.opacity(0.28), lineWidth: 1)
        )
        .accessibilityElement(children: .contain)
        .accessibilityLabel("编辑语音识别结果")
        .accessibilityIdentifier("composer.transcriptPanel")
        .onChange(of: focused) { _, value in
            isEditing = value
        }
        .onDisappear {
            isEditing = false
        }
    }
}
