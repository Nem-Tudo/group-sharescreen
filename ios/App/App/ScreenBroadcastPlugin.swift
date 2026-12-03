import UIKit
import ReplayKit
import Capacitor

/// "Compartilhar tela" in the iPhone app — the native half of
/// lib/iosScreenBroadcast.ts.
///
/// The share itself runs in the Broadcast extension (ios/App/Broadcast), a
/// separate process iOS starts once the person confirms the system's
/// broadcast sheet. This plugin only does what the page cannot: leaves the
/// extension its instructions in the App Group (with this process's id — the
/// broadcast ends when this process does), opens that sheet, relays the
/// extension's state back to the page as "stateChange" events, and passes on
/// the pictures of the screen the room's own tile shows ("selfPreview").
@objc(ScreenBroadcastPlugin)
public class ScreenBroadcastPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ScreenBroadcastPlugin"
    public let jsName = "ScreenBroadcast"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "adGate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSelfPreview", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "screenAudio", returnType: CAPPluginReturnPromise),
    ]

    private var lastSent: (String, String?)?
    /// While a broadcast runs: catches the one ending the extension cannot
    /// announce — iOS killing it outright — by watching its heartbeat go stale.
    private var staleTimer: Timer?

    /// The room is showing this iPhone's own screen (see setSelfPreview).
    private var selfPreviewOn = false
    private var selfPreviewTimer: Timer?
    private let selfPreviewReadQueue = DispatchQueue(label: "me.nemtudo.golive.selfPreview.read", qos: .userInitiated)
    private var selfPreviewReading = false

    override public func load() {
        let observer = Unmanaged.passUnretained(self).toOpaque()
        CFNotificationCenterAddObserver(
            CFNotificationCenterGetDarwinNotifyCenter(),
            observer,
            { _, observer, _, _, _ in
                guard let observer else { return }
                let plugin = Unmanaged<ScreenBroadcastPlugin>.fromOpaque(observer).takeUnretainedValue()
                DispatchQueue.main.async { plugin.relayState() }
            },
            BroadcastShared.stateChanged as CFString,
            nil,
            .deliverImmediately
        )
        CFNotificationCenterAddObserver(
            CFNotificationCenterGetDarwinNotifyCenter(),
            observer,
            { _, observer, _, _, _ in
                guard let observer else { return }
                let plugin = Unmanaged<ScreenBroadcastPlugin>.fromOpaque(observer).takeUnretainedValue()
                DispatchQueue.main.async { plugin.relaySelfPreview() }
            },
            BroadcastShared.selfPreviewUpdated as CFString,
            nil,
            .deliverImmediately
        )
        // Off screen the "wanted" mark is not renewed, so the extension stops
        // making pictures nobody sees; back on screen it is renewed at once
        // rather than at the timer's next tick.
        NotificationCenter.default.addObserver(
            forName: UIApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.markSelfPreviewWanted()
        }
        // A suspended app hears none of the above. Coming back to it is the
        // moment the page has to catch up — above all with an ad pause, whose
        // popup is waiting for exactly this.
        NotificationCenter.default.addObserver(
            forName: UIApplication.willEnterForegroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.relayState()
        }
    }

    deinit {
        CFNotificationCenterRemoveEveryObserver(
            CFNotificationCenterGetDarwinNotifyCenter(),
            Unmanaged.passUnretained(self).toOpaque()
        )
    }

    private func relayState() {
        let (state, message) = BroadcastShared.readState()
        if state == "connecting" || state == "live" || state == "paused" {
            if staleTimer == nil {
                staleTimer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in
                    self?.relayState()
                }
            }
        } else {
            staleTimer?.invalidate()
            staleTimer = nil
        }
        if let last = lastSent, last.0 == state, last.1 == message { return }
        lastSent = (state, message)
        notifyListeners("stateChange", data: Self.payload(state, message))
    }

    private static func payload(_ state: String, _ message: String?) -> [String: Any] {
        var payload: [String: Any] = ["state": state]
        if let message { payload["message"] = message }
        if state == "paused", let gate = BroadcastShared.defaults?.string(forKey: BroadcastShared.adGateKey) {
            payload["adGate"] = gate
        }
        return payload
    }

    /// Does nothing: its presence in the plugin's method list is how the site
    /// knows this build's extension can send the screen's sound
    /// (BroadcastConfig.audio, lib/iosScreenBroadcast.ts).
    @objc func screenAudio(_ call: CAPPluginCall) {
        call.resolve(["supported": true])
    }

    /// The ad gate popup's answer, for the extension to send on its own
    /// connection — the one the server paused.
    @objc func adGate(_ call: CAPPluginCall) {
        guard let message = call.getString("message"), let defaults = BroadcastShared.defaults else {
            call.reject("unavailable")
            return
        }
        defaults.set(message, forKey: BroadcastShared.adGateReplyKey)
        BroadcastShared.post(BroadcastShared.adGateReplied)
        call.resolve()
    }

    /// The room shows (on: true) or stops showing this iPhone's own screen.
    /// While on, the extension is told every second that somebody is looking
    /// and leaves a fresh picture in the App Group a few times a second; each
    /// one is handed to the page as a "selfPreview" event.
    @objc func setSelfPreview(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            self.selfPreviewOn = on
            self.selfPreviewTimer?.invalidate()
            self.selfPreviewTimer = nil
            if on {
                self.markSelfPreviewWanted()
                self.selfPreviewTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
                    self?.markSelfPreviewWanted()
                }
                self.relaySelfPreview()
            } else {
                BroadcastShared.defaults?.removeObject(forKey: BroadcastShared.selfPreviewWantedKey)
            }
            call.resolve()
        }
    }

    private func markSelfPreviewWanted() {
        guard selfPreviewOn, UIApplication.shared.applicationState == .active else { return }
        BroadcastShared.defaults?.set(Date().timeIntervalSince1970, forKey: BroadcastShared.selfPreviewWantedKey)
    }

    /// Reads the extension's latest picture off the main thread and passes it
    /// on — unless it is old (left over from a moment ago) or one is already
    /// on its way.
    private func relaySelfPreview() {
        guard selfPreviewOn, !selfPreviewReading, let url = BroadcastShared.selfPreviewURL else { return }
        selfPreviewReading = true
        selfPreviewReadQueue.async { [weak self] in
            var image: String?
            if let modified = (try? FileManager.default.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date,
               Date().timeIntervalSince(modified) < BroadcastShared.selfPreviewStaleAfter,
               let data = try? Data(contentsOf: url), !data.isEmpty {
                image = "data:image/jpeg;base64," + data.base64EncodedString()
            }
            DispatchQueue.main.async {
                guard let self else { return }
                self.selfPreviewReading = false
                guard self.selfPreviewOn, let image else { return }
                self.notifyListeners("selfPreview", data: ["image": image])
            }
        }
    }

    @objc func getState(_ call: CAPPluginCall) {
        let (state, message) = BroadcastShared.readState()
        call.resolve(Self.payload(state, message))
        DispatchQueue.main.async { self.relayState() }
    }

    @objc func start(_ call: CAPPluginCall) {
        guard let config = call.getString("config"), let defaults = BroadcastShared.defaults else {
            call.reject("unavailable")
            return
        }
        defaults.set(config, forKey: BroadcastShared.configKey)
        // Which process the broadcast belongs to: it ends the moment this one
        // no longer exists (see the extension's SampleHandler).
        defaults.set(Int(ProcessInfo.processInfo.processIdentifier), forKey: BroadcastShared.hostPidKey)
        // A previous share's error must not be what the page reads next.
        if BroadcastShared.readState().state == "error" { BroadcastShared.writeState("idle") }

        DispatchQueue.main.async { [weak self] in
            guard let host = self?.bridge?.viewController?.view else {
                call.reject("no-view")
                return
            }
            // The only way into the system's broadcast sheet is this view's own
            // button: there is no API to present it. So the picker is added
            // invisibly and its button pressed for the person, who just pressed
            // ours. preferredExtension makes the sheet list only GoLive.
            let picker = RPSystemBroadcastPickerView(frame: CGRect(x: 0, y: 0, width: 44, height: 44))
            picker.preferredExtension = BroadcastShared.extensionBundleId
            picker.showsMicrophoneButton = false
            picker.alpha = 0.011
            picker.isUserInteractionEnabled = false
            host.addSubview(picker)
            guard let button = Self.firstButton(in: picker) else {
                picker.removeFromSuperview()
                call.reject("no-picker")
                return
            }
            button.sendActions(for: .touchUpInside)
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { picker.removeFromSuperview() }
            call.resolve()
        }
    }

    /// Ends a running broadcast — and one about to start: with the config
    /// gone, a system sheet still open has nothing to start into.
    @objc func stop(_ call: CAPPluginCall) {
        BroadcastShared.requestStop()
        call.resolve()
    }

    private static func firstButton(in view: UIView) -> UIButton? {
        for subview in view.subviews {
            if let button = subview as? UIButton { return button }
            if let nested = firstButton(in: subview) { return nested }
        }
        return nil
    }
}
