// Per-session connection-quality reports, sent to the API.
//
// The stats panel answers "why is *this* stream bad" for whoever opens it. It
// cannot answer the question behind the reports that prompted it — is it the
// broadcaster's machine, the pair's route, or our TURN server — because that
// needs many sessions side by side, including the ones nobody complained
// about. This collects exactly that: one compact summary per video connection
// when it ends.
//
// What is sent, and what is deliberately not:
//   - every *bad* session (see connectionTelemetrySummary's rule), and a
//     random QUALITY_SAMPLE_RATE of the good ones. The good sample is the control
//     group: "80% of bad sessions go through TURN" means nothing without
//     knowing how many sessions go through TURN at all;
//   - no IP address and nothing from a candidate but its type;
//   - nothing for the mic mesh, and nothing for a session under
//     MIN_SESSION_S, which is a reconnect or a glance, not a stream.
//
// Cost is kept flat in a big room the same way mediaStats keeps it: one timer,
// a bounded round-robin window of connections per pass, sequential getStats().

import { connectionRegistry, createStatsSampler, type RegisteredConnection } from "./connectionRegistry";
import {
  addSnapshot,
  createAccumulator,
  noteIceAttempt,
  noteSteps,
  QUALITY_SAMPLE_RATE,
  summarize,
  type PageSample,
  type SessionAccumulator,
  type SessionSummary,
} from "./connectionTelemetrySummary";
import type { PcSnapshot } from "./connectionDiagnostics";
import { cpuBusyNow, longTaskTotal, presentedTotal, startPageHealth } from "./pageHealth";
import { signalingClient } from "./signalingClient";
import { getSignalingHttpBase } from "./roomsApi";
import { getAccountToken } from "./accountApi";
import { getStoredGuestToken } from "./guestToken";
import { isDesktopApp, isIOSApp, isMobileApp } from "./desktop";
import {
  getEffectiveForceRelayIce,
  getStoredShareBitrate,
  getStoredShareFps,
  getStoredShareProfile,
  getStoredShareResolution,
} from "./mediaPreferences";
import { turnProvider } from "./iceConfig";
import { trackFeatureEvent } from "./features";
import { isClassicSend, NEW_SEND_FEATURE } from "./classicSend";
import { defaultShareProfile, screenCodecTag } from "./screenCodec";
import { H264_SEND_FEATURE, isH264Send } from "./h264Send";
import { AV1_HW_ONLY_FEATURE, isAv1HwOnly } from "./receiveCodecs";
import { ADAPT_FIX_FEATURE, isAdaptFix } from "./adaptFix";
import { isOffCardCap, OFF_CARD_CAP_FEATURE } from "./offCardCap";
import { FAST_START_FEATURE, isFastStart } from "./fastStart";
import { GPU_RATE_FEATURE, isGpuRate } from "./gpuRate";
import { isKeyPace, KEY_PACE_FEATURE } from "./keyPace";
import { isSteadyCodec, STEADY_CODEC_FEATURE } from "./sharpPace";
import { isVideoH264, VIDEO_H264_FEATURE } from "./videoH264";
import { DRAWN_SIZE_FEATURE, isDrawnSize } from "./drawnSize";
import { senderQualityState } from "./peerQualityController";
import { qualityNegotiator } from "./qualityNegotiation";
import { nativeSinkPauseChangedAt, nativeSendDelayMs, nativeSinkPaused, nativeSinkStats } from "./nativeVideoCapture";

// One of each per session of our own screen, at its end, from both groups of
// experiments sq-new-send and sq-h264-send (see lib/classicSend, lib/h264Send), so
// the admin compares like with like. The GPU capture, which no group changes, is left
// out.
//   send_session            a connection carrying our screen
//   send_session_fps        ...its average fps (value)
//   send_session_height     ...its average height (value)
//   send_session_slideshow  ...averaged under 10 fps while carrying real bitrate
//   send_link_held          ...spent over a tenth of its time held down by its link
//   send_machine_held       ...spent over a tenth of its time held down by the machine
//   send_paused             ...spent over a tenth of its time with nobody looking
//   send_moving_picture     ...settled in the camera mode of the costly codec at some point
// The same from both groups of sq-adapt-fix (lib/adaptFix), with these, which say how much
// the adapters moved:
//   send_link_downs         ...value = times its link held it down a step
//   send_link_flaps         ...value = steps up its link took back within 25 s
//   send_codec_switches     ...value = codec changes on the running connection
//   send_camera_tries       ...value = tries of the costly codec's camera mode
// And from both groups of sq-offcard-cap (lib/offCardCap), only for shares with a connection
// off the card or five viewers or more, with the attributes `viewers` (1, 2-4, 5-9, 10p: most
// at once) and `card` (on, off: whether this connection went off the card), and this one:
// And from both groups of sq-steady-codec (lib/sharpPace), send_codec_switches and:
//   send_sharp_share        ...value = percent of its time in the costly codec (AV1)
// From both groups of sq-video-h264 (lib/videoH264) too, only for connections that carried a
// moving picture at some point, which are the ones it changes.
// sq-offcard-cap's own:
//   send_off_card           ...spent over a tenth of its time past what the graphics card holds
export const SEND_SESSION_EVENTS = {
  session: "send_session",
  fps: "send_session_fps",
  height: "send_session_height",
  slideshow: "send_session_slideshow",
  linkHeld: "send_link_held",
  machineHeld: "send_machine_held",
  paused: "send_paused",
  movingPicture: "send_moving_picture",
  linkDowns: "send_link_downs",
  linkFlaps: "send_link_flaps",
  codecSwitches: "send_codec_switches",
  cameraTries: "send_camera_tries",
  offCard: "send_off_card",
  sharpShare: "send_sharp_share",
} as const;

// One of each per connection of a GPU capture (see lib/nativeVideoCapture), at its end, from
// both groups of experiment sq-key-pace (see lib/keyPace):
//   gpu_send_session        a connection carrying our GPU capture
//   gpu_send_keys           ...value = IDRs that reached it, per 10 minutes
//   gpu_send_key_wait       ...value = seconds its picture waited for one, per 10 minutes
//   gpu_send_holds          ...value = keyframes its viewer asked for, per 10 minutes
// with the attribute `viewers` (1, 2-4, 5-9, 10p: most at once). For sq-gpu-rate also:
//   gpu_send_resyncs        ...value = times its frame chain restarted, per 10 minutes
//   gpu_send_fps            ...value = average fps that went out
//   gpu_send_kbps           ...value = average bitrate that went out
//   gpu_send_delay          ...value = ms its packets waited to be sent, on average
//   gpu_send_first          ...value = ms from connected to its first keyframe
//   gpu_send_stuck          ...spent over 5% of its time waiting for a keyframe, picture stopped
// and the attributes `fast_start` and `key_pace` (on, off): whether this person is also in those
// experiments, which touch the same shares, to see if one changes what the other does.
export const GPU_SESSION_EVENTS = {
  session: "gpu_send_session",
  keys: "gpu_send_keys",
  keyWait: "gpu_send_key_wait",
  holds: "gpu_send_holds",
  resyncs: "gpu_send_resyncs",
  fps: "gpu_send_fps",
  kbps: "gpu_send_kbps",
  delay: "gpu_send_delay",
  first: "gpu_send_first",
  stuck: "gpu_send_stuck",
} as const;

const ENABLED = process.env.NEXT_PUBLIC_QUALITY_TELEMETRY_ENABLED !== "false";

const POLL_MS = 10_000;
const MAX_PER_PASS = 8;
const MIN_SESSION_S = 20;
// Connections per pass to look at while they have not come up. They live for 20 or
// 30 seconds at a time, so a pass every 10 seconds finds each one at least once.
const MAX_STUCK_PER_PASS = 4;
// Reports are batched rather than sent the moment a session ends: a share
// stopping ends every viewer's session at once, and that should be one request.
const FLUSH_DELAY_MS = 5000;
const MAX_BATCH = 20;
// A session whose report never got sent (offline, API down) is not retried
// forever; the queue keeps the newest.
const MAX_QUEUE = 60;

export interface ConnectionQualityReport extends SessionSummary {
  v: 1;
  roomId: string;
  channel: string;
  direction: "send" | "recv";
  selfPeerId: string;
  peerId: string;
  /**
   * The other end's stable identity (account id, or "guest:…"), from the room
   * state the server sent us. A claim, not a proof — the API verifies only the
   * reporter's own — but it is what lets reports about the same broadcaster
   * be grouped across their reconnects, which a peer id never survives.
   */
  peerUserId: string | null;
  originId: string | null;
  startedAt: number;
  endedBy: "close" | "pagehide";
  forceRelay: boolean;
  /** Whose TURN server our end relayed through, when it did. */
  turnProvider: "own" | "cloudflare" | null;
  /** Our side of the transport experiments: "sq-new-send=on", or "screen-codec=auto" outside it. */
  experiments: string | null;
  /**
   * Send only, the desktop app's GPU capture (native-video-capture): how its
   * keyframe slots went on this connection — held for a fresh IDR, filled
   * with a stale one, and restarts of the frame chain. Null on any other share.
   */
  nativeKeyHolds: number | null;
  nativeKeyStale: number | null;
  nativeResyncs: number | null;
  /** ...and IDRs that reached it, and seconds its picture waited for one (experiment sq-key-pace). */
  nativeKeys: number | null;
  nativeKeyWaitS: number | null;
  settings: ShareSettings | null;
  device: {
    cores: number | null;
    memoryGb: number | null;
    browser: string;
    app: "web" | "desktop" | "android" | "ios";
  };
}

export interface ShareSettings {
  resolution: string;
  fps: number;
  bitrate: string;
  profile: string;
}

// The screen share's dials as useRoomMedia is actually running them. The
// stored values alone were not enough: they are only written when somebody
// moves a dial, so a person who never opened the picker was reported with
// whatever default this file guessed — "text" for the profile, when the real
// default had become "balanced". Every analysis by profile was split on that
// mislabel. Null until useRoomMedia says (the stored values stand in).
let liveShareSettings: ShareSettings | null = null;

/** The screen share's dials as they are really set. Called by useRoomMedia. */
export function setTelemetryShareSettings(settings: ShareSettings | null) {
  liveShareSettings = settings;
}

function experimentsTag(): string | null {
  const send = isClassicSend()
    ? screenCodecTag()
    : [NEW_SEND_FEATURE, isH264Send() && H264_SEND_FEATURE, isAdaptFix() && ADAPT_FIX_FEATURE, isOffCardCap() && OFF_CARD_CAP_FEATURE, isSteadyCodec() && STEADY_CODEC_FEATURE, isVideoH264() && VIDEO_H264_FEATURE]
        .filter(Boolean)
        .map((key) => `${key}=on`)
        .join(";");
  // The GPU capture's, which goes through neither send path.
  const gpu = [isKeyPace() && KEY_PACE_FEATURE, isGpuRate() && GPU_RATE_FEATURE]
    .filter(Boolean)
    .map((key) => `${key}=on`)
    .join(";");
  // Either way of sending, camera included.
  const start = isFastStart() ? `${FAST_START_FEATURE}=on` : null;
  // The viewer's own, whichever way this machine sends (see lib/receiveCodecs, lib/drawnSize).
  const recv = [isAv1HwOnly() && AV1_HW_ONLY_FEATURE, isDrawnSize() && DRAWN_SIZE_FEATURE]
    .filter(Boolean)
    .map((key) => `${key}=on`)
    .join(";");
  return [send, gpu, start, recv].filter(Boolean).join(";") || null;
}

/** Most viewers at once, as an event attribute. */
function viewersTag(viewersMax: number | null): string {
  const n = viewersMax ?? 1;
  return n <= 1 ? "1" : n <= 4 ? "2-4" : n <= 9 ? "5-9" : "10p";
}

interface Session {
  connection: RegisteredConnection;
  roomId: string;
  selfPeerId: string;
  peerUserId: string | null;
  acc: SessionAccumulator;
  movingPicture: boolean;
  /** Whether it ever was a moving picture by the bits it takes (see lib/videoH264). */
  video: boolean;
  /** The page counters at this session's last sample, to take differences (see PageSample). */
  lastLongTask: number | null;
  lastPresented: number | null;
  lastDecoded: number | null;
  lastSeen: boolean;
  /** The last minute of samples, for the stall report (see recentSamples). */
  recent: RecentSample[];
}

/** One sample, cut down to what a stall report reads. */
export interface RecentSample {
  at: number;
  intervalS: number;
  fps: number | null;
  height: number | null;
  kbps: number | null;
  loss: number | null;
  freezes: number | null;
  freezeS: number | null;
  dropShare: number | null;
  jitterBufferMs: number | null;
  rttMs: number | null;
  decoder: string | null;
  decodeLoad: number | null;
  paused: boolean;
  visible: boolean | null;
}

const RECENT_SAMPLES = 6;

function browserOf(ua: string): string {
  const pick = (name: string, re: RegExp) => {
    const m = re.exec(ua);
    return m ? `${name} ${m[1]}` : null;
  };
  return (
    pick("Edge", /Edg\/(\d+)/) ??
    pick("Opera", /OPR\/(\d+)/) ??
    pick("Firefox", /Firefox\/(\d+)/) ??
    pick("Chrome", /Chrome\/(\d+)/) ??
    pick("Safari", /Version\/(\d+).*Safari/) ??
    "other"
  );
}

class ConnectionTelemetry {
  private sessions = new Map<RTCPeerConnection, Session>();
  private queue: ConnectionQualityReport[] = [];
  private sample = createStatsSampler();
  private timer: ReturnType<typeof setInterval> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private cursor = 0;
  private passing = false;
  private started = false;

  start() {
    if (this.started || !ENABLED || typeof window === "undefined") return;
    this.started = true;
    startPageHealth();
    connectionRegistry.subscribe((event, connection) => {
      if (event === "open") this.open(connection);
      else this.close(connection.pc, "close");
    });
    for (const connection of connectionRegistry.list()) this.open(connection);
    // pagehide, not unload/beforeunload: it is the one that fires reliably on
    // mobile and when a tab is discarded, and sendBeacon is made for it.
    window.addEventListener("pagehide", () => this.onPageHide());
  }

  private open(connection: RegisteredConnection) {
    if (this.sessions.has(connection.pc)) return;
    const acc = createAccumulator(Date.now());
    // Whether this pc ever came up — the half of "no video" that is the path's
    // fault (see connectionTelemetrySummary). Never removed: a closed pc
    // fires nothing more, and the session is gone with it.
    const pc = connection.pc;
    const noteConnected = () => {
      if (pc.connectionState === "connected") acc.connectedAt ??= Date.now();
    };
    noteConnected();
    pc.addEventListener("connectionstatechange", noteConnected);
    this.sessions.set(connection.pc, {
      connection,
      // Read at open, not at close: by the time a session ends the room may
      // already be the next one.
      roomId: signalingClient.state.room ?? "",
      selfPeerId: signalingClient.state.selfId ?? "",
      peerUserId: signalingClient.state.peers.find((p) => p.id === connection.peerId)?.userId ?? null,
      acc,
      movingPicture: false,
      video: false,
      lastLongTask: longTaskTotal(),
      lastPresented: null,
      lastDecoded: null,
      lastSeen: false,
      recent: [],
    });
    if (!this.timer) {
      this.timer = setInterval(() => {
        // One pass at a time: a slow one (a busy main thread, eight
        // connections read in sequence) must not have the next start on top
        // of it and read the same counters twice.
        if (this.passing) return;
        this.passing = true;
        void this.pass().finally(() => {
          this.passing = false;
        });
      }, POLL_MS);
    }
  }

  private async pass() {
    // A pc closed on a path that never unregistered it fires no event at all
    // (see connectionRegistry.list). Left here it would be reported at
    // pagehide, hours later, with that whole gap counted as its duration.
    for (const [pc] of [...this.sessions]) {
      if (pc.connectionState === "closed") this.close(pc, "close");
    }
    const stuck = [...this.sessions.values()].filter(
      (s) => s.acc.connectedAt === null && s.connection.pc.connectionState !== "connected"
    );
    for (const session of stuck.slice(0, MAX_STUCK_PER_PASS)) {
      const { pc } = session.connection;
      const report = await pc.getStats().catch(() => null);
      if (report && this.sessions.has(pc)) noteIceAttempt(session.acc, report.values() as Iterable<Record<string, unknown>>);
    }
    const live = [...this.sessions.values()].filter((s) => s.connection.pc.connectionState === "connected");
    if (live.length === 0) return;
    let visit = live;
    if (live.length > MAX_PER_PASS) {
      visit = [];
      for (let i = 0; i < MAX_PER_PASS; i += 1) visit.push(live[(this.cursor + i) % live.length]);
      this.cursor = (this.cursor + MAX_PER_PASS) % live.length;
    }
    for (const session of visit) {
      const snapshot = await this.sample(session.connection.pc);
      // Closed while awaiting: close() has already summarised it.
      if (!snapshot || !this.sessions.has(session.connection.pc)) continue;
      // What our quality controller is doing to this viewer, read beside the
      // encoder's own numbers (see SenderControlSample).
      const { connection } = session;
      const control = connection.direction === "send" ? senderQualityState(connection.pc) : null;
      if (control?.movingPicture) session.movingPicture = true;
      if (control?.video) session.video = true;
      const visible =
        connection.direction === "recv" ? qualityNegotiator.isVisible(connection.channel, connection.peerId) : null;
      const pausedNow =
        connection.direction === "send"
          ? control?.paused === true || nativeSinkPaused(connection.pc)
          : qualityNegotiator.isIdle(connection.channel, connection.peerId);
      // A sample that spans the end of a pause is mostly the pause. Its frame rate is averaged
      // over the whole interval and its codec can be the one the stopped encoder was left on,
      // so taken as a stream it read as a near-zero frame rate, and hardware H264 as hardware
      // VP8. It counts as paused instead.
      const changedAt =
        connection.direction === "send"
          ? Math.max(control?.pauseChangedAt ?? 0, nativeSinkPauseChangedAt(connection.pc))
          : qualityNegotiator.idleChangedAt(connection.channel, connection.peerId);
      const paused = pausedNow || (changedAt > 0 && changedAt > snapshot.at - snapshot.intervalSeconds * 1000);
      const page = this.pageSample(session, snapshot, visible, paused);
      addSnapshot(session.acc, snapshot, control, visible, paused, page);
      session.recent.push({
        at: snapshot.at,
        intervalS: Math.round(snapshot.intervalSeconds),
        fps: snapshot.recv?.fps ?? snapshot.send?.fps ?? null,
        height: snapshot.recv?.height ?? snapshot.send?.height ?? null,
        kbps: snapshot.recv?.kbps ?? snapshot.send?.kbps ?? null,
        loss: snapshot.recv?.loss ?? snapshot.send?.remoteLoss ?? null,
        freezes: snapshot.recv?.freezes ?? null,
        freezeS: snapshot.recv?.freezeSeconds ?? null,
        dropShare: snapshot.recv?.dropShare ?? null,
        jitterBufferMs: snapshot.recv?.jitterBufferMs ?? null,
        rttMs: snapshot.route.rttMs ?? null,
        decoder: snapshot.recv?.decoder ?? null,
        decodeLoad: snapshot.recv?.decodeLoad ?? null,
        paused,
        visible,
      });
      if (session.recent.length > RECENT_SAMPLES) session.recent.shift();
      // Our decoder falling behind steps this tile's request down.
      if (snapshot.recv && snapshot.intervalSeconds > 0 && !paused) {
        qualityNegotiator.noteDecoderDrops(
          connection.channel,
          connection.peerId,
          snapshot.recv.dropShare,
          snapshot.recv.decodeLoad ?? null
        );
      }
    }
  }

  // See PageSample. Differences are taken against this session's own last sample,
  // because sessions are visited round robin and their intervals differ.
  private pageSample(session: Session, snapshot: PcSnapshot, visible: boolean | null, paused: boolean): PageSample {
    const { connection } = session;
    const longTask = longTaskTotal();
    const longTaskMs =
      longTask !== null && session.lastLongTask !== null && snapshot.intervalSeconds > 0
        ? longTask - session.lastLongTask
        : null;
    session.lastLongTask = longTask;

    let viewers: number | null = null;
    if (connection.direction === "send") {
      viewers = 0;
      for (const other of connectionRegistry.list()) {
        if (other.direction !== "send" || other.channel !== connection.channel || other.originId !== connection.originId) continue;
        if (other.pc.connectionState !== "connected") continue;
        if (senderQualityState(other.pc)?.paused === true || nativeSinkPaused(other.pc)) continue;
        viewers += 1;
      }
    }

    // Painted against decoded, only over an interval the tile was on screen in a
    // visible page from end to end: a hidden page paints nothing on purpose.
    let presentedFrames: number | null = null;
    let decodedFrames: number | null = null;
    if (connection.direction === "recv" && connection.originId) {
      const presented = presentedTotal(connection.channel, connection.originId);
      const decoded = snapshot.recv?.framesDecodedTotal ?? null;
      const seen = visible === true && !paused && typeof document !== "undefined" && document.visibilityState === "visible";
      if (
        seen &&
        session.lastSeen &&
        snapshot.intervalSeconds > 0 &&
        presented !== null &&
        session.lastPresented !== null &&
        decoded !== null &&
        session.lastDecoded !== null &&
        decoded >= session.lastDecoded
      ) {
        presentedFrames = Math.max(0, presented - session.lastPresented);
        decodedFrames = decoded - session.lastDecoded;
      }
      session.lastPresented = presented;
      session.lastDecoded = decoded;
      session.lastSeen = seen;
    }
    return { viewers, longTaskMs, cpuBusy: cpuBusyNow(), presentedFrames, decodedFrames };
  }

  /**
   * The receiving session of one picture, as it stands: its summary so far and
   * its last minute of samples. Null when we hold no such connection.
   */
  recentFor(channel: string, originId: string): { summary: SessionSummary; recent: RecentSample[]; peerId: string; roomId: string; peerUserId: string | null } | null {
    for (const session of this.sessions.values()) {
      const { connection } = session;
      if (connection.direction !== "recv" || connection.channel !== channel || connection.originId !== originId) continue;
      return {
        summary: summarize(session.acc, Date.now(), "recv", channel),
        recent: [...session.recent],
        peerId: connection.peerId,
        roomId: session.roomId,
        peerUserId: session.peerUserId,
      };
    }
    return null;
  }

  private close(pc: RTCPeerConnection, endedBy: "close" | "pagehide") {
    const session = this.sessions.get(pc);
    if (!session) return;
    this.sessions.delete(pc);
    if (this.sessions.size === 0 && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const report = this.buildReport(session, endedBy);
    if (!report) return;
    this.queue.push(report);
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    if (endedBy === "close") this.scheduleFlush();
  }

  private buildReport(session: Session, endedBy: "close" | "pagehide"): ConnectionQualityReport | null {
    const { connection, acc } = session;
    // The controller's counters as they ended, not as the last sample found them.
    const control = connection.direction === "send" ? senderQualityState(connection.pc) : null;
    if (control) noteSteps(acc, control);
    const summary = summarize(acc, Date.now(), connection.direction, connection.channel);
    // Too short to be a stream, or never measured over an interval at all —
    // unless that is the finding: a tile that never got a picture.
    const noVideo = summary.causes.includes("no-video");
    if (summary.durationS < MIN_SESSION_S || (summary.kbpsAvg === null && !noVideo)) return null;
    const provider = acc.relayUrl ? turnProvider(acc.relayUrl) : null;
    // Before the sampling below: the experiment counts every session.
    this.countSendSession(summary, connection, session.movingPicture, session.video);
    this.countGpuSession(summary, connection);
    if (!summary.bad && Math.random() >= QUALITY_SAMPLE_RATE) return null;
    const native = connection.direction === "send" ? nativeSinkStats(connection.pc) : null;

    const ownShare = connection.direction === "send";
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    return {
      ...summary,
      v: 1,
      roomId: session.roomId,
      channel: connection.channel,
      direction: connection.direction,
      selfPeerId: session.selfPeerId,
      peerId: connection.peerId,
      peerUserId: session.peerUserId,
      originId: connection.originId,
      startedAt: acc.startedAt,
      endedBy,
      forceRelay: getEffectiveForceRelayIce(),
      turnProvider: provider,
      experiments: experimentsTag(),
      nativeKeyHolds: native?.keyHolds ?? null,
      nativeKeyStale: native?.keyStale ?? null,
      nativeResyncs: native?.resyncs ?? null,
      // A worker from before sq-key-pace does not count these.
      nativeKeys: typeof native?.keys === "number" ? native.keys : null,
      nativeKeyWaitS: typeof native?.keyWaitMs === "number" ? Math.round(native.keyWaitMs / 100) / 10 : null,
      // The dials as they stand now — see setTelemetryShareSettings. The
      // stored values only until useRoomMedia has said, with the defaults it
      // really uses.
      settings: ownShare
        ? (liveShareSettings ?? {
            resolution: getStoredShareResolution() ?? "1080p",
            fps: getStoredShareFps() ?? 30,
            bitrate: getStoredShareBitrate() ?? "high",
            profile: getStoredShareProfile() ?? defaultShareProfile(),
          })
        : null,
      device: {
        cores: nav?.hardwareConcurrency || null,
        memoryGb: (nav as (Navigator & { deviceMemory?: number }) | undefined)?.deviceMemory ?? null,
        browser: browserOf(nav?.userAgent ?? ""),
        app: isIOSApp() ? "ios" : isMobileApp() ? "android" : isDesktopApp() ? "desktop" : "web",
      },
    };
  }

  // See SEND_SESSION_EVENTS.
  private countSendSession(summary: SessionSummary, connection: RegisteredConnection, movingPicture: boolean, video: boolean) {
    if (connection.direction !== "send" || !connection.channel.startsWith("screen")) return;
    const height = summary.heightAvg ?? 0;
    // The GPU capture's stand-in track measures 16 px tall; nothing else does.
    if (height > 0 && height < 40) return;
    const offCard = (summary.offCardShare ?? 0) >= 0.1;
    // sq-offcard-cap only changes anything with more connections than the card holds, so it
    // counts only those shares, the same ones in both groups (any connection off the card, or
    // five viewers or more), split by how many viewers and whether this one was off the card.
    const offCardShare = (summary.offCardShare ?? 0) > 0 || (summary.viewersMax ?? 0) >= 5;
    const features = [NEW_SEND_FEATURE, H264_SEND_FEATURE, ADAPT_FIX_FEATURE, STEADY_CODEC_FEATURE, ...(offCardShare ? [OFF_CARD_CAP_FEATURE] : []), ...(video ? [VIDEO_H264_FEATURE] : [])];
    for (const feature of features) {
      const tags =
        feature === OFF_CARD_CAP_FEATURE ? { viewers: viewersTag(summary.viewersMax), card: offCard ? "off" : "on" } : undefined;
      const count = (name: string, value?: number) => trackFeatureEvent(name, { feature, value, tags });
      count(SEND_SESSION_EVENTS.session);
      count(SEND_SESSION_EVENTS.fps, summary.fpsAvg === null ? 0 : Math.round(summary.fpsAvg));
      count(SEND_SESSION_EVENTS.height, height);
      if (summary.fpsAvg !== null && summary.fpsAvg < 10 && (summary.kbpsAvg ?? 0) >= 300) count(SEND_SESSION_EVENTS.slideshow);
      if ((summary.linkCapShare ?? 0) >= 0.1) count(SEND_SESSION_EVENTS.linkHeld);
      if ((summary.machineCapShare ?? 0) >= 0.1) count(SEND_SESSION_EVENTS.machineHeld);
      if ((summary.pausedShare ?? 0) >= 0.1) count(SEND_SESSION_EVENTS.paused);
      if (movingPicture) count(SEND_SESSION_EVENTS.movingPicture);
      if (feature === OFF_CARD_CAP_FEATURE && offCard) count(SEND_SESSION_EVENTS.offCard);
      // The adapters' steps, for the experiment that changes them.
      if (feature === STEADY_CODEC_FEATURE || feature === VIDEO_H264_FEATURE) {
        if (summary.codecSwitches) count(SEND_SESSION_EVENTS.codecSwitches, summary.codecSwitches);
        if (summary.sharpShare !== null) count(SEND_SESSION_EVENTS.sharpShare, Math.round(summary.sharpShare * 100));
      }
      if (feature !== ADAPT_FIX_FEATURE) continue;
      if (summary.linkDowns) count(SEND_SESSION_EVENTS.linkDowns, summary.linkDowns);
      if (summary.linkFailedUps) count(SEND_SESSION_EVENTS.linkFlaps, summary.linkFailedUps);
      if (summary.codecSwitches) count(SEND_SESSION_EVENTS.codecSwitches, summary.codecSwitches);
      if (summary.cameraTries) count(SEND_SESSION_EVENTS.cameraTries, summary.cameraTries);
    }
  }

  // See GPU_SESSION_EVENTS.
  private countGpuSession(summary: SessionSummary, connection: RegisteredConnection) {
    if (connection.direction !== "send" || !connection.channel.startsWith("screen")) return;
    const native = nativeSinkStats(connection.pc);
    if (!native || typeof native.keys !== "number") return;
    // Per 10 minutes of what was really sent, so long sessions and short ones weigh the same.
    const minutes = (summary.durationS * (1 - (summary.pausedShare ?? 0))) / 60;
    if (minutes < 0.5) return;
    const per10 = (n: number) => Math.round((n * 10) / minutes);
    const viewers = viewersTag(summary.viewersMax);
    for (const feature of [KEY_PACE_FEATURE, GPU_RATE_FEATURE]) {
      const tags =
        feature === GPU_RATE_FEATURE
          ? { viewers, fast_start: isFastStart() ? "on" : "off", key_pace: isKeyPace() ? "on" : "off" }
          : { viewers };
      const count = (name: string, value?: number) => trackFeatureEvent(name, { feature, tags, value });
      count(GPU_SESSION_EVENTS.session);
      count(GPU_SESSION_EVENTS.keys, per10(native.keys));
      count(GPU_SESSION_EVENTS.keyWait, per10(native.keyWaitMs / 1000));
      count(GPU_SESSION_EVENTS.holds, per10(native.keyHolds));
      if (feature !== GPU_RATE_FEATURE) continue;
      count(GPU_SESSION_EVENTS.resyncs, per10(native.resyncs));
      if (summary.fpsAvg !== null) count(GPU_SESSION_EVENTS.fps, Math.round(summary.fpsAvg));
      if (summary.kbpsAvg !== null) count(GPU_SESSION_EVENTS.kbps, Math.round(summary.kbpsAvg));
      const delay = nativeSendDelayMs(connection.pc);
      if (delay !== null) count(GPU_SESSION_EVENTS.delay, delay);
      if (native.firstKeyMs !== undefined) count(GPU_SESSION_EVENTS.first, Math.round(native.firstKeyMs));
      if (native.keyWaitMs / 60_000 >= minutes * 0.05) count(GPU_SESSION_EVENTS.stuck);
    }
  }

  private scheduleFlush() {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, FLUSH_DELAY_MS);
  }

  private endpoint() {
    return `${getSignalingHttpBase()}/telemetry/connection-quality`;
  }

  private async flush() {
    while (this.queue.length > 0) {
      const batch = this.queue.slice(0, MAX_BATCH);
      const token = getAccountToken() ?? getStoredGuestToken();
      try {
        const res = await fetch(this.endpoint(), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ reports: batch }),
          keepalive: true,
        });
        // A 4xx will not get better by retrying; drop the batch. Anything
        // else (5xx, rate limit) stays queued for the next session's flush.
        if (!res.ok && (res.status >= 500 || res.status === 429)) return;
      } catch {
        return;
      }
      this.queue.splice(0, batch.length);
    }
  }

  private onPageHide() {
    for (const pc of [...this.sessions.keys()]) this.close(pc, "pagehide");
    if (this.queue.length === 0) return;
    // sendBeacon carries no Authorization header, so these arrive without an
    // account; they still count in every aggregate that is not per person.
    // text/plain keeps it a CORS "simple" request — no preflight to lose.
    const batch = this.queue.splice(0, MAX_BATCH);
    try {
      const body = new Blob([JSON.stringify({ reports: batch })], { type: "text/plain" });
      navigator.sendBeacon?.(this.endpoint(), body);
    } catch {
      // Nothing left to try on a page that is going away.
    }
  }
}

const telemetry = new ConnectionTelemetry();

/** See ConnectionTelemetry.recentFor. Null until telemetry has started, or when disabled. */
export function recentReceiveSession(channel: string, originId: string) {
  return telemetry.recentFor(channel, originId);
}

/** Starts collecting. Idempotent; a no-op on the server and when disabled. */
export function startConnectionTelemetry() {
  telemetry.start();
}
