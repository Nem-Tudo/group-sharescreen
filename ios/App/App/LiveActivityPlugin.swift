import Foundation
import ActivityKit

/// What is left of the "fulano está ao vivo" card (a Live Activity a friend's
/// transmission used to put on this iPhone). The card was removed: the server
/// no longer sends it and the app no longer hands over the tokens for it.
/// This runs once per launch and clears what an earlier version left behind —
/// a card still on the lock screen, and the stored session and tokens.
///
/// The widget extension (../Widgets) and FriendLiveAttributes.swift stay only
/// because taking a target out of the hand-edited project file is a riskier
/// change than leaving it idle; nothing starts a card any more.
enum LiveActivityCleanup {
    private static let storedKeys = [
        "liveActivity.session",
        "liveActivity.sentStartToken",
        "liveActivity.startToken",
    ]

    static func run() {
        for key in storedKeys { UserDefaults.standard.removeObject(forKey: key) }
        guard #available(iOS 16.2, *) else { return }
        Task {
            for activity in Activity<FriendLiveAttributes>.activities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
    }
}
