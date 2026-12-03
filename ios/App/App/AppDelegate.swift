import UIKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // The "fulano está ao vivo" cards were removed; this takes down any
        // still on the phone and forgets the tokens that brought them.
        LiveActivityCleanup.run()
        return true
    }

    // The app is being closed (swiped away, or iOS ending it while it still
    // runs): the screen broadcast, a separate process, must not outlive it.
    // The extension also checks on its own that this process still exists
    // (see SampleHandler's watchdog), which covers the kills nobody announces;
    // this is the faster path when there is time to say it.
    func applicationWillTerminate(_ application: UIApplication) {
        BroadcastShared.requestStop()
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration",
                                          sessionRole: connectingSceneSession.role)
        config.delegateClass = SceneDelegate.self
        return config
    }

    // Push: @capacitor/push-notifications listens for these two notifications
    // and hands the APNs device token to the site (lib/pushRegistration.ts),
    // which registers it with the API as an "apns" subscription. The API then
    // talks to APNs directly (sharescreen-api/server/apnsSender.ts) — no
    // Firebase SDK in this app.
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    // Cold start from a golive:// link before a scene exists.
    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }
}
