import ReplayKit
import Darwin

/// The entry point iOS calls once the person confirms "Iniciar transmissão"
/// for GoLive. Everything about the room lives in ScreenSession; this class
/// only connects ReplayKit's callbacks to it and ends the broadcast with a
/// message when the session gives up (iOS shows that message itself).
///
/// It also holds the one rule that must never break: the broadcast does not
/// outlive the app that started it. ReplayKit runs this extension as a
/// process of its own, and left alone it carries on sending the screen after
/// the app is swiped away — with the person gone from the room. So:
///   - the app says so when it is closing (BroadcastShared.requestStop, from
///     applicationWillTerminate and sceneDidDisconnect);
///   - and, for every death nobody announces (a swipe while suspended, a
///     crash, iOS reclaiming memory), a watchdog here checks twice a second
///     that the app's process still exists, and ends the share when it does
///     not. Only a process that is gone ends it: an app merely suspended
///     behind another one — the normal way to show the screen — is alive.
class SampleHandler: RPBroadcastSampleHandler {
    private var session: ScreenSession?
    private var observingStop = false
    private var finishing = false
    /// finishBroadcastWithError called — main thread only.
    private var finished = false
    private var watchdog: DispatchSourceTimer?

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        // On the main thread, where every ending runs too (they all hop
        // there): a stop can then never land halfway through the start.
        DispatchQueue.main.async { self.begin() }
    }

    private func begin() {
        guard !finishing else { return }
        // Listening before the config is taken: a "stop" from the app (the
        // person left the room right after confirming the sheet) can no
        // longer fall in the gap between the two.
        observeStopRequests()
        guard let config = Self.takeConfig() else {
            BroadcastShared.writeState("idle")
            end(Strings.openFromRoom)
            return
        }
        // No app to stay alive with — already gone, or a build that did not
        // say which it is — means no broadcast. Failing closed: a share that
        // could outlive the app is worse than one that does not start.
        guard let hostPid = Self.takeHostPid(), Self.isAlive(hostPid) else {
            BroadcastShared.writeState("idle")
            end(Strings.appClosed)
            return
        }
        startWatchdog(hostPid)
        let session = ScreenSession(config: config) { [weak self] message in
            self?.end(message)
        }
        self.session = session
        session.start()
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        switch sampleBufferType {
        case .video:
            session?.push(sampleBuffer)
        case .audioApp:
            // The sound the phone's apps are playing, when the site asked for
            // it (ReplayAudioDevice); otherwise the session drops it.
            session?.pushAudio(sampleBuffer)
        default:
            // The microphone: the person's voice already goes out from the
            // app itself, and twice would be an echo.
            break
        }
    }

    /// Ended from outside — the red pill, Control Center. iOS ends this
    /// process soon after this returns, so it waits (a second at most) for
    /// the room to be told; otherwise the screen stayed frozen on everyone's
    /// view until the server noticed the dead connection.
    override func broadcastFinished() {
        let finishNow: () -> ScreenSession? = {
            self.finishing = true
            self.stopObservingStopRequests()
            self.stopWatchdog()
            let session = self.session
            self.session = nil
            return session
        }
        // The same main-thread rule as begin(); called there, it runs in place.
        let session = Thread.isMainThread ? finishNow() : DispatchQueue.main.sync(execute: finishNow)
        if let session {
            let told = DispatchSemaphore(value: 0)
            session.stop { told.signal() }
            _ = told.wait(timeout: .now() + 1.2)
        }
        BroadcastShared.writeState("idle")
    }

    /// The config the site left for this broadcast, if it is fresh. Removed as
    /// it is read: a broadcast started later from Control Center, without
    /// going through a room, must not walk back into whatever room this was.
    private static func takeConfig() -> BroadcastConfig? {
        guard let defaults = BroadcastShared.defaults,
              let raw = defaults.string(forKey: BroadcastShared.configKey) else { return nil }
        defaults.removeObject(forKey: BroadcastShared.configKey)
        guard let data = raw.data(using: .utf8),
              let config = try? JSONDecoder().decode(BroadcastConfig.self, from: data) else { return nil }
        // Written the moment "Compartilhar tela" was pressed; the sheet is
        // answered within seconds. Five minutes covers someone hesitating on
        // it, and nothing older than that is a share anybody is waiting for.
        let ageSeconds = Date().timeIntervalSince1970 - config.createdAt / 1000
        guard ageSeconds < 300 else { return nil }
        return config
    }

    /// The process id of the app that wrote the config (written with it).
    private static func takeHostPid() -> pid_t? {
        guard let defaults = BroadcastShared.defaults else { return nil }
        let pid = defaults.integer(forKey: BroadcastShared.hostPidKey)
        defaults.removeObject(forKey: BroadcastShared.hostPidKey)
        return pid > 0 ? pid_t(pid) : nil
    }

    /// Whether a process with this id exists. kill() with signal 0 sends
    /// nothing; it only checks. The kernel looks the process up before it
    /// asks the sandbox whether this extension may signal it, so a process
    /// that is gone answers ESRCH, and a live one answers 0 or EPERM — both
    /// "alive" here. Anything but ESRCH counts as alive, so an unexpected
    /// answer can never end a broadcast by mistake.
    private static func isAlive(_ pid: pid_t) -> Bool {
        if kill(pid, 0) == 0 { return true }
        return errno != ESRCH
    }

    private func startWatchdog(_ pid: pid_t) {
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .userInitiated))
        timer.schedule(deadline: .now() + 0.5, repeating: 0.5, leeway: .milliseconds(100))
        timer.setEventHandler { [weak self] in
            guard !SampleHandler.isAlive(pid) else { return }
            DispatchQueue.main.async {
                guard let self, !self.finishing else { return }
                BroadcastShared.writeState("idle")
                self.end(Strings.appClosed)
            }
        }
        timer.resume()
        watchdog = timer
    }

    private func stopWatchdog() {
        watchdog?.cancel()
        watchdog = nil
    }

    /// Ends the broadcast with `message` (iOS shows it). Frames stop at once;
    /// the broadcast itself ends once the room has been told, about a second
    /// at most.
    private func end(_ message: String) {
        guard !finishing else { return }
        finishing = true
        stopObservingStopRequests()
        stopWatchdog()
        let error = NSError(domain: "me.nemtudo.golive.broadcast", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
        guard let session else {
            finishBroadcastWithError(error)
            return
        }
        self.session = nil
        let finish = {
            guard !self.finished else { return }
            self.finished = true
            self.finishBroadcastWithError(error)
        }
        session.stop { DispatchQueue.main.async(execute: finish) }
        // Whatever holds the session up, the broadcast ends.
        DispatchQueue.main.asyncAfter(deadline: .now() + 2, execute: finish)
    }

    // "Parar" pressed in the room, leaving the room, or the app closing: the
    // only ways for the app to end a broadcast that is not its own process.
    private func observeStopRequests() {
        guard !observingStop else { return }
        observingStop = true
        CFNotificationCenterAddObserver(
            CFNotificationCenterGetDarwinNotifyCenter(),
            Unmanaged.passUnretained(self).toOpaque(),
            { _, observer, _, _, _ in
                guard let observer else { return }
                let handler = Unmanaged<SampleHandler>.fromOpaque(observer).takeUnretainedValue()
                DispatchQueue.main.async {
                    guard !handler.finishing else { return }
                    BroadcastShared.writeState("idle")
                    handler.end(Strings.stoppedFromApp)
                }
            },
            BroadcastShared.stopRequested as CFString,
            nil,
            .deliverImmediately
        )
    }

    private func stopObservingStopRequests() {
        guard observingStop else { return }
        observingStop = false
        CFNotificationCenterRemoveEveryObserver(
            CFNotificationCenterGetDarwinNotifyCenter(),
            Unmanaged.passUnretained(self).toOpaque()
        )
    }
}
