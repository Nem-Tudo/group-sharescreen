import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        // Ours rather than CAPBridgeViewController: see GoLiveViewController.
        window?.rootViewController = GoLiveViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    // The window, and the page in it — the room — are gone: iOS discarded
    // the scene, or the app is closing. A screen broadcast started from that
    // room has nobody behind it any more.
    func sceneDidDisconnect(_ scene: UIScene) {
        BroadcastShared.requestStop()
    }

    // golive:// links — the OAuth hand-back and "abrir no app" (see the site's
    // lib/capacitorBridge.ts). Forwarded to Capacitor, which raises appUrlOpen.
    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
