//
//  MarkdownImage.swift
//  Tomato Remote
//
//  One markdown image: `![alt](url)` drawn as the picture it names.
//
//  An answer links pictures the way a document does — an absolute Mac path, a
//  remote https URL, or a data URI — and a phone can only draw the last two.
//  Remote bytes are read once, downsampled to what a phone row shows, and kept
//  in a bounded cache so scrolling a transcript does not refetch them.
//

import SwiftUI
import UIKit

/// Draws one `![alt](url)` image, or says why it cannot.
struct MarkdownImage: View {
    let alt: String
    let url: String

    @State private var image: UIImage?
    @State private var failed = false
    @State private var isLoading = true

    /// Height cap for one picture: a tall screenshot should not take the whole
    /// screen away from the answer that explains it.
    private static let maxHeight: CGFloat = 320

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: .infinity)
                    .frame(maxHeight: Self.maxHeight)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .strokeBorder(TomatoLine.hairline, lineWidth: 1)
                    )
                    .accessibilityLabel(alt.isEmpty ? "图片" : alt)
            } else {
                placeholder
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: url) { await load() }
        .accessibilityIdentifier("markdown.image")
    }

    /// What an image that is loading, failed, or lives on the Mac looks like.
    private var placeholder: some View {
        HStack(spacing: 8) {
            Image(systemName: failed ? "photo.badge.exclamationmark" : "photo")
                .font(.callout)
                .foregroundStyle(TomatoInk.tertiary)
            VStack(alignment: .leading, spacing: 2) {
                Text(alt.isEmpty ? "图片" : alt)
                    .font(.footnote)
                    .foregroundStyle(TomatoInk.secondary)
                    .lineLimit(2)
                if failed {
                    Text(Self.explanation(for: url))
                        .font(.caption2)
                        .foregroundStyle(TomatoInk.tertiary)
                        .lineLimit(2)
                }
            }
            Spacer(minLength: 0)
            if isLoading, !failed {
                ProgressView().controlSize(.small)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(TomatoSurface.variant, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(TomatoLine.hairline, lineWidth: 1)
        )
    }

    /// Read the bytes this URL names, once per URL.
    private func load() async {
        if let ready = MarkdownImageCache.shared.image(for: url) {
            image = ready
            isLoading = false
            return
        }
        guard let source = MarkdownImageSource(url) else {
            failed = true
            isLoading = false
            return
        }
        let loaded = await MarkdownImageCache.shared.load(source)
        guard !Task.isCancelled else { return }
        image = loaded
        failed = loaded == nil
        isLoading = false
    }

    /// Why one address cannot be drawn here.
    /// - Parameter url: the token's address.
    /// - Returns: a sentence the reader can act on.
    private static func explanation(for url: String) -> String {
        if url.hasPrefix("/") {
            return "图片在 Mac 上，读取失败"
        }
        return "图片加载失败"
    }
}

/// Where one markdown image's bytes come from.
enum MarkdownImageSource: Equatable {
    case remote(URL)
    case local(URL)
    case inline(Data)
    /// Absolute path on the paired Mac; the Host answers its bytes at `/api/file`.
    case host(String)

    /// Classify one `![alt](…)` address.
    /// - Parameter url: the address as the answer wrote it.
    /// - Returns: the source, or nil when a phone cannot read it.
    init?(_ url: String) {
        let trimmed = url.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasPrefix("data:image/"), let comma = trimmed.firstIndex(of: ",") {
            let base64 = String(trimmed[trimmed.index(after: comma)...])
            guard let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) else { return nil }
            self = .inline(data)
            return
        }
        if trimmed.hasPrefix("http://") || trimmed.hasPrefix("https://") {
            guard let parsed = URL(string: trimmed) else { return nil }
            self = .remote(parsed)
            return
        }
        if trimmed.hasPrefix("file://") {
            guard let parsed = URL(string: trimmed) else { return nil }
            self = .local(parsed)
            return
        }
        if trimmed.hasPrefix("/") {
            // An absolute path names a file on the Mac; the paired Host serves it.
            self = .host(trimmed)
            return
        }
        guard let parsed = URL(string: trimmed), parsed.scheme != nil else { return nil }
        self = .remote(parsed)
    }
}

/// Bounded cache of markdown images, keyed by the address the answer wrote.
///
/// A transcript redraws its rows while scrolling, and a remote picture costs a
/// round trip; the cache keeps the decoded thumbnail instead. Reads are deduped
/// so ten redraws of one row start one request.
final class MarkdownImageCache: @unchecked Sendable {
    static let shared = MarkdownImageCache()

    /// Pictures kept at once. Each is a downsampled thumbnail, not the original.
    private static let limit = 24
    /// Bytes one image may cost before it is refused as too large to draw.
    private static let maximumBytes = 24 * 1024 * 1024
    /// Longest edge a kept thumbnail is downsampled to.
    private static let maximumEdge: CGFloat = 1600

    private let lock = NSLock()
    private var images: [String: UIImage] = [:]
    private var order: [String] = []
    private var failures: Set<String> = []
    private var inFlight: [String: Task<UIImage?, Never>] = [:]

    /// A picture already decoded, if any.
    /// - Parameter url: the address the answer wrote.
    /// - Returns: the cached image.
    func image(for url: String) -> UIImage? {
        lock.lock()
        defer { lock.unlock() }
        guard let hit = images[url] else { return nil }
        touch(url)
        return hit
    }

    /// Read one image, joining a request already travelling.
    /// - Parameter source: where the bytes come from.
    /// - Returns: the decoded picture, or nil when it cannot be drawn.
    func load(_ source: MarkdownImageSource) async -> UIImage? {
        let key = Self.key(for: source)
        lock.lock()
        if let hit = images[key] {
            touch(key)
            lock.unlock()
            return hit
        }
        if failures.contains(key) {
            lock.unlock()
            return nil
        }
        if let running = inFlight[key] {
            lock.unlock()
            return await running.value
        }
        let task = Task<UIImage?, Never> { await Self.decode(source) }
        inFlight[key] = task
        lock.unlock()

        let decoded = await task.value

        lock.lock()
        inFlight[key] = nil
        if let decoded {
            images[key] = decoded
            order.append(key)
            while order.count > Self.limit {
                let evicted = order.removeFirst()
                images[evicted] = nil
            }
        } else {
            failures.insert(key)
        }
        lock.unlock()
        return decoded
    }

    /// Cache identity of one source.
    /// - Parameter source: where the bytes come from.
    /// - Returns: a stable key.
    private static func key(for source: MarkdownImageSource) -> String {
        switch source {
        case let .remote(url), let .local(url): url.absoluteString
        case let .host(path): "host-\(path)"
        case let .inline(data): "inline-\(data.count)-\(data.hashValue)"
        }
    }

    /// Read and decode one source off the main actor.
    /// - Parameter source: where the bytes come from.
    /// - Returns: the downsampled picture.
    private static func decode(_ source: MarkdownImageSource) async -> UIImage? {
        let data: Data
        switch source {
        case let .inline(bytes):
            data = bytes
        case let .local(url):
            data = (try? Data(contentsOf: url)) ?? Data()
        case let .remote(url):
            var request = URLRequest(url: url)
            request.timeoutInterval = 20
            guard let (bytes, response) = try? await URLSession.shared.data(for: request),
                  let http = response as? HTTPURLResponse,
                  (200 ..< 300).contains(http.statusCode),
                  bytes.count <= maximumBytes
            else { return nil }
            data = bytes
        case let .host(path):
            // The picture lives on the Mac the Session runs on; the paired Host
            // reads it, so a screenshot the Agent saved is visible on the phone.
            guard let hub = await HostFileBridge.shared.hub(),
                  let bytes = try? await hub.download(path: path).data,
                  bytes.count <= maximumBytes
            else { return nil }
            data = bytes
        }
        guard !data.isEmpty, data.count <= maximumBytes, let decoded = UIImage(data: data) else { return nil }
        return downsampled(decoded, maximumEdge: maximumEdge)
    }

    /// Shrink one picture to the longest edge a row shows.
    /// - Parameters:
    ///   - image: the decoded picture.
    ///   - maximumEdge: longest edge to keep.
    /// - Returns: the scaled picture, or the original when it is already small.
    private static func downsampled(_ image: UIImage, maximumEdge: CGFloat) -> UIImage {
        let longest = max(image.size.width, image.size.height)
        guard longest > maximumEdge, longest > 0 else { return image }
        let scale = maximumEdge / longest
        let target = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        return UIGraphicsImageRenderer(size: target, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
    }

    /// Move one key to the most-recently-used end. Called with the lock held.
    /// - Parameter key: the address that was just read.
    private func touch(_ key: String) {
        order.removeAll { $0 == key }
        order.append(key)
    }
}

/// The paired Host, as the image cache sees it.
///
/// An answer may link a picture by its Mac path, and only the Host that owns
/// that file can read it. The app publishes the current client here whenever the
/// pairing changes, so a block view needs no environment object of its own.
@MainActor
final class HostFileBridge {
    static let shared = HostFileBridge()

    private var client: HubClient?

    /// Point the bridge at the client the app is paired with, or nil when unpaired.
    /// - Parameter hub: the current client.
    func attach(_ hub: HubClient?) {
        client = hub
    }

    /// The client to read a Host file with.
    /// - Returns: the current client, or nil when unpaired.
    func hub() -> HubClient? {
        client
    }
}
