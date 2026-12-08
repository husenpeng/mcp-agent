//
//  HostSnapshots.swift
//  Tomato Remote
//
//  The last successful read of a Host list, kept on disk.
//
//  A cold launch painted an empty list until the first round trip answered, and
//  a tab return could not tell a slow Host from an empty one. Each snapshot is
//  the previous answer, not authority: the screen paints it at once and the
//  next read replaces it. A missing, corrupt, or foreign file reads as nil, so a
//  snapshot never blocks pairing or a first read.
//

import CryptoKit
import Foundation

/// Serial disk actor so concurrent writes to the same snapshot key land in
/// arrival order and pruning runs off the main actor.
private actor SnapshotDiskQueue {
    static let shared = SnapshotDiskQueue()

    func write(_ data: Data, to url: URL) {
        RenderProbe.measure("HostSnapshots.write", detail: "\(data.count) 字节") {
            try? data.write(to: url, options: .atomic)
        }
    }

    func prune(in folder: URL, safePrefix: String, keep: Int) {
        let files = (try? FileManager.default.contentsOfDirectory(
            at: folder,
            includingPropertiesForKeys: [.contentModificationDateKey],
            options: [.skipsHiddenFiles]
        )) ?? []
        let mine = files.filter { $0.lastPathComponent.hasPrefix(safePrefix) }
        guard mine.count > keep else { return }
        let ordered = mine.sorted { lhs, rhs in
            let l = (try? lhs.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
            let r = (try? rhs.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? .distantPast
            return l > r
        }
        for url in ordered.dropFirst(keep) {
            try? FileManager.default.removeItem(at: url)
        }
    }

    func removeAll(in folder: URL) {
        try? FileManager.default.removeItem(at: folder)
    }
}

/// Disk buffer for Host reads the app can show before revalidating them.
///
/// A snapshot belongs to one paired Host, so the key carries its base address;
/// pairing to another Host therefore starts from an empty screen instead of the
/// previous Host's rows.
enum HostSnapshots {
    /// Folder holding one JSON file per key.
    private static var folder: URL? {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let url = base.appendingPathComponent("TomatoRemote/snapshots", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    /// Read one snapshot.
    /// - Parameters:
    ///   - type: decoded value type.
    ///   - key: identity of the read, including the Host it came from.
    /// - Returns: the buffered value, or nil when nothing usable is stored.
    static func read<T: Decodable>(_ type: T.Type, key: String) -> T? {
        guard let url = file(for: key), let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    /// Read one snapshot off the calling thread.
    ///
    /// The buffered list and transcript pages are hundreds of kilobytes; the
    /// synchronous `read` parses them on whichever thread calls it, which for
    /// the launch path and the push path is the main actor. This hops the parse
    /// to a background task and returns only the finished value.
    /// - Parameters:
    ///   - type: decoded value type.
    ///   - key: identity of the read, including the Host it came from.
    /// - Returns: the buffered value, or nil when nothing usable is stored.
    static func readDetached<T: Decodable & Sendable>(_ type: T.Type, key: String) async -> T? {
        await Task.detached(priority: .userInitiated) { read(type, key: key) }.value
    }

    /// Replace one snapshot, ignoring a write the file system refuses.
    ///
    /// Encoding and disk I/O leave the main actor, and writes funnel through a
    /// serial actor so rapid updates cannot overwrite a newer snapshot with an
    /// older one.
    /// - Parameters:
    ///   - value: decoded value to store.
    ///   - key: identity of the read.
    static func write(_ value: some Encodable & Sendable, key: String) {
        guard let url = file(for: key) else { return }
        Task.detached(priority: .utility) {
            guard let data = RenderProbe.measure("HostSnapshots.encode", work: {
                try? JSONEncoder().encode(value)
            }) else { return }
            await SnapshotDiskQueue.shared.write(data, to: url)
        }
    }

    /// Drop the oldest snapshots whose key starts with a prefix, off the main actor.
    ///
    /// One file per conversation means the folder grows with every Session ever
    /// opened; pruning by write time keeps the newest `keep` and drops the rest.
    /// - Parameters:
    ///   - prefix: key prefix the files share, such as `transcript`.
    ///   - keep: how many of the newest files to leave in place.
    static func prune(prefix: String, keep: Int) {
        guard let folder else { return }
        let safePrefix = safe(prefix)
        Task.detached(priority: .utility) {
            await SnapshotDiskQueue.shared.prune(in: folder, safePrefix: safePrefix, keep: keep)
        }
    }

    /// A key as it appears in a file name.
    /// - Parameter key: snapshot key.
    /// - Returns: the escaped file-name prefix.
    private static func safe(_ key: String) -> String {
        String(key.unicodeScalars.map { scalar -> Character in
            CharacterSet.alphanumerics.contains(scalar) || scalar == "-" || scalar == "_"
                ? Character(scalar)
                : "_"
        })
    }

    /// Drop every buffered read; called when the phone forgets its Host.
    static func removeAll() {
        guard let folder else { return }
        Task.detached(priority: .utility) {
            await SnapshotDiskQueue.shared.removeAll(in: folder)
        }
    }

    /// Stable, collision-free file name for a key.
    ///
    /// Preserves a readable prefix (used by `prune(prefix:keep:)`) and appends
    /// a SHA-256 digest when the escaped key exceeds 100 characters, so long
    /// tunnel Host URLs cannot truncate away the trailing `sessionId`.
    /// - Parameter key: identity of the read.
    /// - Returns: the file name (including `.json`).
    static func fileName(for key: String) -> String {
        let escaped = safe(key)
        if escaped.count <= 100 {
            return escaped + ".json"
        }
        let digest = SHA256.hash(data: Data(key.utf8))
            .prefix(8)
            .map { String(format: "%02x", $0) }
            .joined()
        return String(escaped.prefix(80)) + "-" + digest + ".json"
    }

    /// One file per key, in a name no key can escape.
    /// - Parameter key: identity of the read.
    /// - Returns: the file address, or nil when the folder is unavailable.
    private static func file(for key: String) -> URL? {
        guard let folder else { return nil }
        return folder.appendingPathComponent(fileName(for: key))
    }
}
