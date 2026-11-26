//
//  ContextRow.swift
//  Tomato Remote
//
//  One model-context injection, shown the way the Desktop shows it: a subdued
//  line naming the producer, expandable to the text that reached the model.
//
//  These rows exist so the transcript stays faithful without pretending the
//  person typed a turn notice or a compaction checkpoint.
//

import SwiftUI

struct ContextRow: View {
    let label: String
    let text: String
    /// Whether the turn behind this injection is still working; a live row is
    /// shown folded, so its growth never moves the newest line.
    var running = false

    @State private var expanded = false

    /// The injected text only once the turn has settled, or the reader asked.
    private var shown: Bool {
        expanded && !running
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                guard !running else { return }
                expanded.toggle()
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "text.bubble")
                        .font(.caption2)
                    Text(label)
                        .font(.caption.weight(.medium))
                    Text("· \(text.count) 字")
                        .font(.caption2.monospacedDigit())
                    Image(systemName: shown ? "chevron.down" : "chevron.right")
                        .font(.caption2.weight(.semibold))
                    Spacer(minLength: 0)
                }
                .foregroundStyle(TomatoToken.labelCaption)
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .background(TomatoSurface.variant, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                // Same treatment as the process fold: a ~30 pt caption row whose
                // disclosure is worth a 44 pt touch area.
                .contentShape(RoundedRectangle(cornerRadius: 10, style: .continuous).inset(by: -7))
            }
            .buttonStyle(TomatoPressableStyle())
            .accessibilityIdentifier("chat.row.context")

            if shown {
                Text(text)
                    .font(.system(size: 12, design: .monospaced))
                    .foregroundStyle(TomatoToken.labelSecondary)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10)
                    .background(TomatoSurface.card, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
        }
    }
}
