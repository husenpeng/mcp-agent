//
//  NetworkReachability.swift
//  Tomato Remote
//
//  Watches the system network path so the app wakes streams and list reads the
//  moment connectivity returns or switches between Wi-Fi and cellular, instead
//  of waiting out a long reconnect backoff.
//

import Foundation
import Network

/// Publishes one tick whenever the network recovers or switches transport.
@MainActor
final class NetworkReachability: ObservableObject {
    /// Incremented whenever the path becomes satisfied after being unsatisfied,
    /// or when the active interface type changes (e.g. Wi-Fi <-> Cellular).
    @Published private(set) var recoveryTick = 0

    private let monitor = NWPathMonitor()
    private let queue = DispatchQueue(label: "ai.tomato.remote.network-monitor", qos: .utility)
    private var started = false
    private var wasSatisfied: Bool?
    private var lastInterface: NWInterface.InterfaceType?

    /// Begin watching system path changes. Idempotent.
    func start() {
        guard !started else { return }
        started = true
        monitor.pathUpdateHandler = { [weak self] path in
            let satisfied = path.status == .satisfied
            let interface = Self.primaryInterface(of: path)
            Task { @MainActor [weak self] in
                self?.handle(satisfied: satisfied, interface: interface)
            }
        }
        monitor.start(queue: queue)
    }

    /// Stop watching. Safe to call repeatedly.
    func stop() {
        guard started else { return }
        started = false
        monitor.cancel()
    }

    /// Apply one path observation; exposed for deterministic unit tests.
    /// - Parameters:
    ///   - satisfied: whether the system currently considers the path usable.
    ///   - interface: primary interface type on the path, if any.
    func handle(satisfied: Bool, interface: NWInterface.InterfaceType?) {
        let previousSatisfied = wasSatisfied
        let previousInterface = lastInterface
        wasSatisfied = satisfied
        lastInterface = interface

        guard satisfied else { return }
        // First observation only establishes the baseline; subsequent recovery
        // from offline or interface switches trigger immediate reconnection.
        guard let previousSatisfied else { return }
        if !previousSatisfied || (previousInterface != nil && interface != nil && previousInterface != interface) {
            recoveryTick += 1
            AppLog.info(
                .network,
                "网络路径恢复或切换",
                detail: "恢复计数 \(recoveryTick)"
            )
        }
    }

    private nonisolated static func primaryInterface(of path: NWPath) -> NWInterface.InterfaceType? {
        for type in [NWInterface.InterfaceType.wifi, .cellular, .wiredEthernet, .other] where path.usesInterfaceType(type) {
            return type
        }
        return nil
    }
}
