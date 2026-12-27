import ActivityKit
import UIKit

/// Starts, updates and ends the Live Activity (Apple's ActivityKit).
@MainActor
final class Live {
    private var activity: Activity<Transfer>?
    private var last: Transfer.ContentState?
    private var sentAt = Date.distantPast
    /// Updates leave one after the other, in order
    private var queue: Task<Void, Never>?

    var busy: Bool { activity != nil && last?.done == false }

    init() {
        // Left over from a previous launch: nobody updates them any more
        for old in Activity<Transfer>.activities { Task { await old.end(nil, dismissalPolicy: .immediate) } }
    }

    func show(key: String, _ state: Transfer.ContentState) {
        if let activity, activity.attributes.key == key {
            guard state != last else { return }
            // The page moves several times a second: once a second is enough here
            if !state.done, last?.progress != nil, Date.now.timeIntervalSince(sentAt) < 1 { return }
            let ready = state.done && last?.done == false
            last = state
            sentAt = .now
            // The island opens by itself when the file is ready
            let alert = ready ? AlertConfiguration(title: "\(state.title)", body: "\(state.text)", sound: .default) : nil
            then { await activity.update(Self.content(state), alertConfiguration: alert) }
            if state.done, UIApplication.shared.applicationState == .active { close(after: 4) }
            return
        }
        // iOS only lets an app start one while it is on screen
        guard !state.done, ActivityAuthorizationInfo().areActivitiesEnabled, UIApplication.shared.applicationState != .background else { return }
        close()
        activity = try? Activity.request(attributes: Transfer(key: key), content: Self.content(state), pushType: nil)
        last = activity == nil ? nil : state
        sentAt = .now
    }

    /// Nothing is moving any more. A finished file stays until Konvert is opened again.
    func nothing() {
        if last?.done != true { close() }
    }

    func isBack() {
        if last?.done == true { close() }
    }

    private func close(after seconds: Double = 0) {
        guard let activity else { return }
        self.activity = nil
        last = nil
        then { await activity.end(nil, dismissalPolicy: seconds > 0 ? .after(.now + seconds) : .immediate) }
    }

    private func then(_ step: @escaping () async -> Void) {
        let before = queue
        queue = Task { await before?.value; await step() }
    }

    /// Without news for a minute, the island says so instead of showing a frozen number
    private static func content(_ s: Transfer.ContentState) -> ActivityContent<Transfer.ContentState> {
        .init(state: s, staleDate: s.done ? nil : .now + 60, relevanceScore: s.done ? 100 : 50)
    }
}
