import ActivityKit
import Foundation

/// One file on its way, shown by iOS in the Dynamic Island and on the Lock Screen.
struct Transfer: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var title: String
        var text: String
        /// 0 to 1, or nothing while the progress isn't known yet
        var progress: Double?
        var done: Bool
    }

    /// The same key as on the page, to know which file it is
    var key: String
}
