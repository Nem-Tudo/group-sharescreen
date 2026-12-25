"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { signalingClient, type PeerInfo } from "./signalingClient";
import { speakingDetector } from "./speakingDetector";
import { hasFeature, type Feature } from "./entitlements";
import { useAuth } from "./AuthContext";
import { trackEvent } from "./analytics";
import { iceConfigFor, setBackupStun, setTurnAllowed } from "./iceConfig";
import { STUN_BACKUP_FEATURE, watchStunBackup } from "./stunBackup";
import { ensureIceServers, refreshIceServers, setAudioRelayWanted } from "./iceServers";
import { reportPeerConnected, reportUnreachablePeer, TURN_UPSELL_DELAY_MS } from "./turnUpsell";
import { watchTurnRelay } from "./turnRoute";
import {
  captureNoiseSuppressedMic,
  setGraphSuppressionEnabled,
  setGraphInputGain,
  graphSuppressionAvailable,
  clampMicGain,
  DEFAULT_MIC_GAIN,
  detachGraphInputs,
  attachGraphInputs,
  type MicNoiseGraph,
} from "./rnnoise";
import {
  watchMicSendLinks,
  MIC_SOFT_MUTE_FEATURE,
  MIC_SOFT_MUTE_EVENTS,
  MIC_TURN_FREE_FEATURE,
} from "./micReliability";
import {
  getStoredAutoJoin,
  getStoredForceRelayIce,
  setForceRelayAllowed,
  getStoredMicOn,
  getStoredMicsMuted,
  getStoredNoiseSuppressionOn,
  getStoredCameraDeviceId,
  getStoredCameraFacing,
  setStoredCameraFacing,
  type CameraFacing,
  getStoredShareResolution,
  setStoredShareResolution,
  getStoredShareFps,
  setStoredShareFps,
  getStoredShareBitrate,
  setStoredShareBitrate,
  getStoredShareProfile,
  setStoredShareProfile,
  getStoredSmartQuality,
  getStoredNativeVideo,
  setStoredNativeVideo,
  getStoredNativeVideoMethod,
  setStoredNativeVideoMethod,
  setStoredSmartQuality,
  getStoredMicDeviceId,
  getStoredMicGain,
  setStoredMicGain,
  getStoredSpeakerDeviceId,
  setStoredAutoJoin,
  setStoredForceRelayIce,
  setStoredMicOn,
  setStoredNoiseSuppressionOn,
  setStoredCameraDeviceId,
  setStoredMicDeviceId,
  setStoredSpeakerDeviceId,
  getStoredExtraMicDeviceIds,
  setStoredExtraMicDeviceIds,
} from "./mediaPreferences";
import {
  BEST_TIER,
  MAX_TIER_FPS,
  capTier,
  tierForRenderedSize,
  type QualityTier,
} from "./videoQuality";
import {
  localMediaSources,
  LOCAL_MEDIA_SLOTS,
  setLocalAudioTracksEnabled,
  type LocalMediaSlot,
  type LocalMediaAction,
} from "./localMediaSource";
import { FILE_AUDIO_TRACKS_FEATURE, startFileAudioTracks } from "./fileAudioTracks";
import {
  androidDualCameraSupport,
  AndroidDualCameraError,
  startAndroidDualCamera,
  type AndroidDualCamera,
} from "./androidDualCamera";
import {
  EXTRA_SCREEN_SLOTS,
  clearDualCameraUnsupported,
  isDualCameraUnsupported,
  markDualCameraUnsupported,
  type ExtraScreenSlot,
} from "./multiScreen";
import {
  EXTRA_CAMERA_SLOTS,
  MULTI_CAMERA_EVENTS,
  getExtraCameraSource,
  setExtraCameraSource,
  type ExtraCameraSlot,
  type ExtraCameraSource,
} from "./multiCamera";
import {
  acquireExtraPhoneCamera,
  extraPhoneCameraTrack,
  onExtraPhoneEnded,
  onExtraPhonePaired,
  releaseExtraPhoneCamera,
} from "./extraPhoneCameras";
import { PeerQualityRegistry, setRelayCapExempt, type DegradationMode } from "./peerQualityController";
import { qualityNegotiator, type QualityChannel } from "./qualityNegotiation";
import { connectionRegistry } from "./connectionRegistry";
import { connectionDiagLink } from "./connectionDiagLink";
import { setTelemetryShareSettings, startConnectionTelemetry } from "./connectionTelemetry";
import { mediaStats, type CapacitySample } from "./mediaStats";
import {
  applyVideoCodecPreferences,
  choosesCodecPerConnection,
  contentHintForShare,
  stillScreenFloor,
  videoCodecOrder,
  type VideoCodecOrder,
} from "./videoCodecPreferences";
import { getSharedAudioContext, setPreferredAudioSink } from "./audioContext";
import { startExcludedSystemAudio, prewarmExcludedSystemAudio } from "./desktopSystemAudio";
import {
  captureAndroidScreen,
  isAndroidScreenCaptureAvailable,
  type SystemAudioUnavailableReason,
} from "./androidScreenCapture";
import { useT } from "@/lib/useI18n";
import { translate } from "@/lib/i18n";
import { getDesktopBridge } from "./desktop";
import {
  ELEVATED_WINDOW_SHARE_FEATURE,
  isElevatedWindowSeen,
  onElevatedWindowSeen,
  setElevatedWindowShare,
  takeWindowShareReport,
  windowCaptureBlockedMessage,
} from "./elevatedWindowShare";
import { trackFeatureEvent, useFeature } from "./features";
import {
  OWN_AUDIO_FILTER_FEATURE,
  ownAudioConstraints,
  reportShareAudio,
  reportShareAudioRefused,
  setOwnAudioFilterEnabled,
} from "./ownAudioFilter";
import {
  SHARE_AUDIO_FALLBACK_EVENTS,
  SHARE_AUDIO_FALLBACK_FEATURE,
  countShareAudioFallback,
  filteredAudioRemembered,
  rememberFilteredAudio,
  setShareAudioFallbackEnabled,
  shouldRetryFiltered,
} from "./shareAudioFallback";
import { GPU_SURVEY_FEATURE, noteGpuShareStarted } from "./gpuShareSurvey";
import { isClassicSend, NEW_SEND_FEATURE, setClassicSend } from "./classicSend";
import { H264_SEND_FEATURE, setH264Send } from "./h264Send";
import { ADAPT_FIX_FEATURE, setAdaptFix } from "./adaptFix";
import { OFF_CARD_CAP_FEATURE, setOffCardCap } from "./offCardCap";
import { answerToApply, FAST_START_FEATURE, setFastStart } from "./fastStart";
import { measureStart } from "./fastStartStats";
import { GPU_RATE_FEATURE, setGpuRate } from "./gpuRate";
import { KEY_PACE_FEATURE, setKeyPace } from "./keyPace";
import { setSteadyCodec, STEADY_CODEC_FEATURE } from "./sharpPace";
import { setVideoH264, VIDEO_H264_FEATURE } from "./videoH264";
import { DRAWN_SIZE_FEATURE, setDrawnSize } from "./drawnSize";
import { SCREEN_CODEC_FEATURE, setScreenCodecVariant } from "./screenCodec";
import { AV1_HW_ONLY_FEATURE, declineCostlyCodecs, setAv1HwOnly } from "./receiveCodecs";
import { releasePeerConnection } from "./peerConnectionRelease";
import { TILE_EXPERIMENT_EVENTS, trackTileExperiment, useTileExperiment } from "./clipsMode";
import {
  acquirePhoneCamera,
  getPhoneCameraState,
  PhoneCameraError,
  onPhoneCameraEvent,
  PHONE_CAMERA_EVENTS,
  phoneCameraLive,
  phoneCameraStartBlocked,
  phoneMicLive,
  releasePhoneIfIdle,
  releaseUnlessSource as releaseUnchosenPhoneCamera,
  retainPhoneCameraHost,
  setPhoneCameraInUse,
  setPhoneCameraSource,
  setPhoneMicInUse,
  setPhoneMicSource,
  usePhoneCamera,
} from "./phoneCamera";
import { createPhoneCameraPlaceholder, isPhoneCameraPlaceholder } from "./phoneCameraPlaceholder";
import {
  CAMERA_EFFECTS_3D_FEATURE,
  CAMERA_WARP_FEATURE,
  CAMERA_STREAM_BG_FEATURE,
  CUSTOM_BG_FREE_FEATURE,
  canUseCustomBackground,
  useCameraEffectsSupported,
  createCameraEffectsTrack,
  cameraEffectsPrepared,
  prepareCameraEffects,
  discardCameraEffectsTrack,
  effectiveCameraEffects,
  hasAnyCameraEffect,
  isCameraEffectsTrack,
  setCameraEffectsTarget,
  useCameraEffectSettings,
  useCustomCameraBackground,
  type CameraEffectSettings,
} from "./cameraEffects";
import { CAMERA_CUSTOM_FEATURE, useCustomCameraEffects } from "./cameraCustomEffects";
import { useReceivedCameraEffect } from "./cameraEffectGift";
import { useStreamBackgroundSelected } from "./cameraStreamBackground";
import { noteShareSurface } from "./roomDeclutter";
import {
  answerMirroringStereo,
  offerToSend,
  setMicStereoEnabled,
  setStereoAudioEnabled,
  STEREO_AUDIO_FEATURE,
  STEREO_AUDIO_SHARE_EVENT,
} from "./opusStereo";
import { isHardwareImplementation } from "./connectionDiagnostics";
import {
  HIDDEN_WINDOWS_EVENTS,
  HIDDEN_WINDOWS_FEATURE,
  NATIVE_VIDEO_FEATURE,
  NATIVE_VIDEO_TROUBLE,
  setNativeVideoIntent,
  NATIVE_VIDEO_VARIANTS,
  hasNativeVideoBridge,
  nativeSinkPauseChangedAt,
  nativeSinkPaused,
  nativeSinkStats,
  nativeVideoPeerConfig,
  nativeVideoSourceFor,
  probeNativeVideo,
  startNativeVideo,
  type NativeVideoMethod,
  type NativeVideoOptions,
} from "./nativeVideoCapture";
import {
  FIRST_FRAME_WAIT_MS,
  SHARE_NO_FRAMES_EVENTS,
  SHARE_NO_FRAMES_FEATURE,
  waitForFirstFrame,
} from "./shareFrameWatch";

// "file1".."file3" are local video or audio files played into the room (see
// lib/localMediaSource.ts). Each is a full sibling of screen and camera — its
// own peer connections, its own tiles, its own start/stop — rather than a mode
// of the screen channel, which is what lets several of them run at once and
// alongside a screen share.
// "screen2".."screen10" are the extra screens/windows of "Várias telas" (see
// lib/multiScreen.ts) — siblings of "screen" for the same reason.
// "camera2" is the phone's other lens, sent alongside "camera" (front and
// rear at once) — see the dual camera below.
// "camera3".."camera10" are the extra cameras of "Várias câmeras" (see
// lib/multiCamera.ts) — siblings of "camera" like the extra screens.
type Channel = "screen" | "camera" | "camera2" | "mic" | LocalMediaSlot | ExtraScreenSlot | ExtraCameraSlot;
// Where the screen channel's picture comes from. "display" is a real screen
// capture; "camera" is the phone fallback (no getDisplayMedia there, so
// "compartilhar tela" opens the camera). A local file is *not* one of these:
// it has a channel of its own (see the `file` channel below), so that playing
// something for the room and showing your screen are two things a person can
// do at the same time rather than a choice between them.
type ShareSource = "display" | "camera";

type SignalData = {
  channel?: Channel;
  role?: "broadcaster" | "viewer";
  // "quality" is a viewer telling us the tier it actually needs, derived
  // from the size it renders our video at (see qualityNegotiation.ts). The
  // signalling server relays `data` opaquely, so this kind needed no backend
  // change to exist.
  // "reconnect-request" is a viewer telling us our sendPC to them is dead on
  // their end, even if it looks fine on ours — see requestReconnect's doc
  // comment.
  // "diag-request" / "diag" carry the sender's half of a connection report to
  // a viewer with the stats panel open (see connectionDiagLink.ts).
  // "route" is a viewer telling us their end of our connection to them is (or
  // no longer is) relayed through a TURN server — see lib/turnRoute.ts. An
  // older broadcaster ignores it, like any kind it does not know.
  kind?:
    | "offer"
    | "answer"
    | "ice"
    | "stop"
    | "resume"
    | "peer-left"
    | "quality"
    | "reconnect-request"
    | "diag-request"
    | "diag"
    | "route";
  // Present only on "diag". Shape-checked by connectionDiagLink before use.
  diag?: unknown;
  // Present only on "route".
  // Named for when only Cloudflare's relay was capped; now means any TURN relay.
  cloudflare?: boolean;
  sdp?: RTCSessionDescriptionInit;
  // Set on an offer that renegotiates an *existing* connection with fresh ICE
  // credentials rather than opening a new session (see openSendPC's
  // restartSendIce). The receiving side must answer it on the pc it already
  // has: an ICE restart keeps the DTLS association, so replacing the
  // connection on one side only would leave the two ends unable to agree.
  // Absent from every offer an older client sends, which is exactly right —
  // those are all full sessions and get the rebuild they have always got.
  iceRestart?: boolean;
  candidate?: RTCIceCandidateInit;
  tier?: QualityTier;
  // Present only on "quality": this viewer is not looking at us, so nothing
  // needs encoding for them until they say otherwise (see
  // qualityNegotiation). A broadcaster that does not know it reads the tier
  // alone, which is the smallest there is.
  idle?: boolean;
  // Only on "diag" and "diag-request" nowadays: whose picture they are about.
  originId?: string;
};

// Mesh P2P means whoever shares their screen uploads one full encode per
// viewer (see AGENTS.md-adjacent discussion in useRoomMedia's callers) — in
// a big room that upload is often the actual bottleneck, so letting the
// broadcaster trade resolution/fps/bitrate down independently is the one
// lever that helps without a server-side media relay.
// The top of each dial is gated — see each SHARE_*_OPTIONS' `feature` key,
// lib/entitlements.ts for what the keys mean, and WatchRoom.tsx, which
// renders a locked option disabled and labelled with the tier that unlocks
// it. Nothing in this file itself checks entitlements: no code path here can
// set a value the picker did not offer, since a disabled <option> cannot be
// chosen. The check that *matters* is the server's — an account's feature
// list is computed there (see the API's entitlements.ts) and this end only
// ever reads it.
export type ShareResolution = "2160p" | "1440p" | "1080p" | "720p" | "576p";
export type ShareFps = 15 | 24 | 30 | 60 | 120 | 240;
// "maximo" is gated — see SHARE_BITRATE_OPTIONS' `feature` key and the doc
// comment above ShareResolution/ShareFps for the same pattern.
export type ShareBitrate = "low" | "medium" | "high" | "ultra" | "maximo" | "extremo";

type QualityPreset = {
  width: number;
  height: number;
  frameRate: number;
  // The bitrate dial, in kbps — a hard per-viewer ceiling, and on the higher
  // settings a lift above what the tier would spend on its own. Handed to
  // every PeerQualityController; see encoderCeilingKbps.
  maxBitrateKbps: number;
  // The best tier any viewer may be served at, from the broadcaster's dials.
  // A viewer asking for more than this is capped; a viewer asking for less
  // gets less. Nobody is served above it, so the dials still mean something.
  ceilingTier: QualityTier;
  // What to give up first when something runs short: "text" keeps the picture
  // sharp and lets frame rate fall; "motion" does the reverse. See
  // lib/sendAdaptation.
  degradation: DegradationMode;
  // When false ("smart quality" off) every viewer is pinned to ceilingTier
  // and their size-based requests are ignored — the broadcaster's pick wins
  // outright, which is what someone presenting to a few fullscreen viewers
  // actually wants.
  honorViewerRequests: boolean;
};

// 576p is the lowest setting offered, matching the floor of the tier ladder
// (see videoQuality's TIERS). Below it a shared screen stops being readable,
// and an unreadable stream is not a saving.
const RESOLUTION_DIMENSIONS: Record<ShareResolution, { width: number; height: number }> = {
  // 3840x2160 rather than DCI's 4096 wide: this is a screen share, and a
  // screen is UHD. Asking for a width no display actually has would make
  // getDisplayMedia scale to something arbitrary.
  "2160p": { width: 3840, height: 2160 },
  "1440p": { width: 2560, height: 1440 },
  "1080p": { width: 1920, height: 1080 },
  "720p": { width: 1280, height: 720 },
  "576p": { width: 1024, height: 576 },
};

// What each dial position is worth in kbps — the numbers the picker's own
// labels promise, and now the only thing the bitrate dial controls.
//
// It used to map to a *tier* instead, which quietly made it the master
// quality control: picking "médio" capped everyone at 720p no matter what the
// resolution dial said, and anything below "ultra" capped frame rate at 30 no
// matter what the fps dial said. Someone who asked for 1080p60 and left
// bitrate on its default got 1080p30 and no indication why. The three dials
// are meant to be independent — resolution caps pixels, fps caps frames,
// bitrate caps bits — so each now does exactly the one thing it is named for.
//
// "ultra" and "máximo" also used to be the identical tier, i.e. the same
// setting listed twice under two different promises.
//
// "alto", the default, is 6 Mbps because H264 needs it: a 1080p video goes from 39.3 dB
// at 4 Mbps to 42.6 at 6, for 7% more CPU, and the estimator holds it to what the link
// carries either way.
const BITRATE_CEILING_KBPS: Record<ShareBitrate, number> = {
  low: 700,
  medium: 2000,
  high: 6000,
  ultra: 8000,
  maximo: 16000,
  extremo: 32000,
};
// Outside experiment sq-new-send, "high" is what it was (see lib/classicSend).
const CLASSIC_HIGH_KBPS = 4000;

function bitrateCeilingKbps(bitrate: ShareBitrate, classic: boolean): number {
  return classic && bitrate === "high" ? CLASSIC_HIGH_KBPS : BITRATE_CEILING_KBPS[bitrate];
}

// The best tier the resolution + fps dials allow. Reusing the tile-size
// selector is deliberate: "the cheapest tier that still covers this many
// pixels at up to this frame rate" is exactly the question, and asking it in
// one place keeps a dial from ever landing on a tier that does not exist
// (720p at 60fps, say) and silently rounding somewhere surprising.
//
// The fps goes in rounded *up* to a rate the ladder has at every resolution
// (30 and above). Passed in raw, 24 and 15 matched only 576p15 — the one tier
// that low — so picking 24 fps at 1080p served everyone 1024x576 at 15 fps.
// The dial's own rate is still what gets sent: the capture is asked for it
// (see captureConstraints), and an encoder never produces more frames than
// its source hands it.
export function ceilingTierFor(resolution: ShareResolution, fps: number): QualityTier {
  const dims = RESOLUTION_DIMENSIONS[resolution];
  return tierForRenderedSize(dims.width, dims.height, 1, Math.max(30, fps));
}

// What a capture asks for: the picked resolution and fps, the fps held to the
// highest rate any tier sends (MAX_TIER_FPS). Above that the extra frames
// were captured, copied and scaled, then dropped by every sender.
//
// `bounded` adds a `max` to the frame rate, for getDisplayMedia: with ideal
// alone a screen capture on a high-refresh monitor may run faster than asked,
// and every sender then pays for frames it throws away. Only the rate — the
// dimensions keep ideal alone, so a portrait window or an ultrawide screen is
// scaled exactly as before. Not for cameras at all: a hard ceiling a webcam
// cannot meet is an OverconstrainedError, and a camera that fails to open is
// far worse than one running a little over.
export function captureConstraints(
  resolution: ShareResolution,
  fps: number,
  bounded: boolean
): MediaTrackConstraints {
  const dims = RESOLUTION_DIMENSIONS[resolution];
  const frameRate = Math.min(fps, MAX_TIER_FPS);
  return {
    width: { ideal: dims.width },
    height: { ideal: dims.height },
    frameRate: bounded ? { ideal: frameRate, max: frameRate } : { ideal: frameRate },
  };
}

// The peer-count throttle tables that used to live here are gone on purpose.
// They guessed at cost from a headcount ("4 peers, shed 120 kbps each") while
// knowing nothing about the two things that actually decide it: how big each
// viewer renders the video, and how expensive the content really is. They
// also forced a 1080p share down to the bottom of the ladder at 14+ peers,
// which made the stated goal of 1080p in a large room unreachable by
// construction. Both inputs are now measured — see videoQuality and mediaStats.

function getPeerCount() {
  return signalingClient.state.peers.length;
}
function getPeerCountServer() {
  return 0;
}
// `feature` names the entitlement an option needs (see lib/entitlements.ts).
// WatchRoom.tsx still lists every option for everybody — the picker is also
// how people find out these exist — but renders a locked one disabled, with
// the tier that unlocks it spelled out beside the label.
//
// It replaced a plain `accountOnly` boolean, which could only express one
// kind of lock. The moment there were two ("conta" and "Premium") a boolean
// would have had to become two booleans, and the option list would have
// become the place where entitlement rules live. Naming the feature instead
// keeps that in one table, and adding a paid option later means writing one
// key here.
export const SHARE_RESOLUTION_OPTIONS: {
  value: ShareResolution;
  label: string;
  feature?: Feature;
}[] = [
  { value: "576p", label: "576p" },
  { value: "720p", label: "720p" },
  { value: "1080p", get label() { return translate("useRoomMedia.fullHd1080p"); } },
  // Its own key since the `share-2k-free` experiment (lib/share2kFree.ts),
  // which grants 2K and not 4K. Every plan carries both keys (the API gives a
  // tier all of its rung's features), so for a subscriber nothing changed.
  { value: "1440p", label: "2K (1440p)", feature: "quality_1440p" },
  { value: "2160p", label: "4K (2160p)", feature: "quality_2160p" },
];

export const SHARE_FPS_OPTIONS: { value: ShareFps; label: string; feature?: Feature }[] = [
  { value: 15, label: "15 fps" },
  { value: 24, label: "24 fps" },
  { value: 30, label: "30 fps" },
  { value: 60, label: "60 fps" },
  { value: 120, label: "120 fps", feature: "fps_120" },
  // Gated by the same key as 120 rather than a new one: these keys name a *rung on the ladder*, not a literal ceiling, and
  // both of these are the same rung — anyone who may send 120 may send 240.
  // A separate fps_240 would buy nothing today and would need a second line
  // on /pro saying almost the same thing. It is worth adding the day a plan
  // wants one without the other.
  { value: 240, label: "240 fps", feature: "fps_120" },
];

// Beside the other three because it is the same kind of thing and now has
// the same two consumers: the picker in WatchRoom, and the "is this a value
// we still offer?" check that guards a setting restored from a previous
// session. Kept inline in the component, those two would have drifted.
export const SHARE_PROFILE_OPTIONS: {
  value: DegradationMode;
  label: string;
  hint: string;
}[] = [
  { value: "text", get label() { return translate("useRoomMedia.textCode"); }, hint: "prioriza nitidez" },
  { value: "balanced", get label() { return translate("useRoomMedia.balanced"); }, hint: "nitidez e fluidez" },
  { value: "motion", get label() { return translate("useRoomMedia.videoGame"); }, hint: "prioriza fluidez" },
];

export const SHARE_BITRATE_OPTIONS: { value: ShareBitrate; label: string; feature?: Feature }[] = [
  { value: "low", get label() { return translate("useRoomMedia.lowBitrate700Kbps"); } },
  { value: "medium", get label() { return translate("useRoomMedia.mediumBitrate2Mbps"); } },
  { value: "high", get label() { return translate(isClassicSend() ? "useRoomMedia.highBitrate4Mbps" : "useRoomMedia.highBitrate6Mbps"); } },
  { value: "ultra", get label() { return translate("useRoomMedia.ultraBitrate8Mbps"); } },
  { value: "maximo", get label() { return translate("useRoomMedia.maximumBitrate16Mbps"); }, feature: "bitrate_maximo" },
  // Same key as "máximo" above, for the same reason 240 fps shares fps_120:
  // both are the paid rung, and anyone allowed 16 Mbps is allowed 32. Kept as
  // a separate step rather than raising "máximo" because 32 Mbps is a lot of
  // upload to spend by accident — somebody should have to reach for it.
  { value: "extremo", get label() { return translate("useRoomMedia.extremeBitrate32Mbps"); }, feature: "bitrate_maximo" },
];

/**
 * A dial's value restored from a previous session, or the default.
 *
 * The stored value is checked against the options actually on offer rather
 * than trusted: localStorage outlives the code that wrote it, so it can hold
 * a setting from a build where the ladder had different rungs, or whatever
 * somebody typed into devtools. An unrecognised value is not a smaller
 * problem than no value — it is the one that ends up in a MediaTrackConstraint
 * or a tier lookup — so both take the same path back to the default.
 */
function restoredSetting<T extends string | number>(
  stored: string | number | null,
  options: readonly { value: T }[],
  fallback: T
): T {
  const match = options.find((opt) => opt.value === stored);
  return match ? match.value : fallback;
}

// How far apart (in ms) openSendPCsStaggered spaces out opening sendPCs to
// many peers at once. 150ms means a 50-person room's burst spreads across
// ~7.5s instead of landing in a single instant, so it no longer clusters
// entirely inside one wsSignalLimiter window (server/rateLimiter.ts) or
// spikes the encoder with every peer's addTrack/createOffer at the same
// moment.
const STAGGER_MS = 150;

// How long onRoomJoined below waits before treating a peer missing from a
// fresh room-state as genuinely gone. When the signaling server itself
// restarts, every connection in every room drops at once and each client
// reconnects on its own independent backoff — so the very first room-state
// a client gets back can legitimately be missing peers who simply haven't
// finished reconnecting yet, not peers who actually left. Without this grace
// period, that snapshot pruned their (still perfectly healthy, TURN-relayed)
// connection immediately — tearing down and rebuilding it a second later,
// which visibly froze every tile in the room and, for whoever had one
// fullscreened, silently kicked the browser out of fullscreen (removing the
// fullscreened element from the DOM auto-exits it). Long enough to outlast a
// same-restart reconnect elsewhere; short enough that a peer who genuinely
// left while this client was disconnected still disappears promptly.
const PEER_PRUNE_GRACE_MS = 5000;

// How long after a "peer-left" a peer we were watching is still asked for its
// stream back when it reappears (see departedWhileWatching). Covers a sender
// whose socket was down longer than the server's departure hold
// (PEER_LEFT_GRACE_MS, 8 s) and then reconnected, with room for a slow
// reconnect backoff. Past this, a return is treated like any new arrival:
// the sender opens its connections on its own.
const REJOIN_RESUME_WINDOW_MS = 120_000;

// If a sendPC hasn't reached "connected" within this long, treat it as dead
// and retry — see openSendPC's doc comment on why this exists *in addition
// to* the connectionState === "failed" handler below it: a silently-dropped
// offer/ICE candidate (see the wsSignalLimiter doc comment on the server)
// never makes the connection transition to "failed" at all, since ICE never
// even started on the other end — it just sits at "new"/"connecting"
// forever. Generous enough to cover the stagger delay above (up to ~7.5s
// for the last peer in a 50-person burst) plus normal ICE/TURN negotiation
// time on a slow link.
const CONNECT_TIMEOUT_MS = 15_000;

// Soft mute's bounds (see turnMicOff). Up to this many other people, a muted
// mic keeps its connections; above it each muted person would hold one to
// everybody for nothing, and the old full stop is the better trade.
const SOFT_MUTE_MAX_PEERS = 12;
// Muted longer than this and the connections are let go for real: somebody
// listening for the evening should not hold the room's mesh open.
const SOFT_MUTE_HOLD_MS = 10 * 60_000;

// Backoff for retrying a sendPC that failed or never connected — see
// scheduleSendRetry. The first retry is as prompt as it always was, so an
// ordinary blip still recovers in a couple of seconds; repeated failures for
// the same peer back off toward the ceiling instead of hammering forever.
const RETRY_BASE_DELAY_MS = 2000;
const RETRY_MAX_DELAY_MS = 30_000;

// How long a broadcaster waits for an ICE restart to actually take before
// giving up on it and rebuilding the connection outright (see restartSendIce).
// Deliberately shorter than CONNECT_TIMEOUT_MS: that budget has to cover the
// staggered opening burst of a whole room, whereas a restart is one already
// established peer re-gathering candidates.
const ICE_RESTART_TIMEOUT_MS = 6000;

// How long a viewer keeps a dead recvPC around after asking the broadcaster to
// fix it, before concluding no restart is coming and forcing a clean rebuild.
//
// Must stay comfortably above ICE_RESTART_TIMEOUT_MS. The two are a pair: the
// broadcaster is the side that decides between restarting and rebuilding, and
// it can only restart if our pc is still here to accept the offer — but it has
// to be given long enough to make that decision and act on it first. Falling
// back sooner than they do would guarantee we tear ours down mid-restart,
// which is the one outcome neither side can recover from cheaply.
const RECV_RECOVERY_TIMEOUT_MS = 9000;

// How long a peer may sit in `resumingPeers` before this side stops waiting.
//
// Every route into that set is a promise that something is on its way — a
// resume we just asked for, or a handover whose new parent is mid-offer — and
// every one of them was made with nothing behind it. "Retomando..." has no
// timeout, no retry and no button (see ResumingPeerTile), so any lost message
// anywhere along the way left that tile dead for the rest of the room's life,
// with the person watching it unable to do a single thing about it. The
// signalling socket drops outright while reconnecting (see signalingClient's
// rawSend), the server drops over its rate limit and when a target's pending
// queue overflows, and an offer that never arrives leaves a pc that never even
// starts ICE and so never reaches "failed" — there are a lot of ways for the
// promise not to be kept.
//
// Generous enough to cover a slow ICE/TURN negotiation on a bad link (the
// same budget CONNECT_TIMEOUT_MS gives the direct path) so a connection that
// is merely taking its time is never given up on.
const RESUME_WATCHDOG_MS = 15_000;

// Shared connection-management for a single media channel (screen share or
// mic), broadcast from this client to every peer in the room. Each channel
// gets its own set of peer connections and its own signaling namespace so
// screen-share and mic negotiation never interfere with each other.
// One local-file slot. A thin wrapper so the three of them below read as three
// of the same thing rather than as three copies of an eight-argument call.
function useLocalFileChannel(
  slot: LocalMediaSlot,
  room: string,
  forceRelayIce: boolean,
  autoJoin: boolean,
  quality: QualityPreset,
  fpsRef: { current: number }
) {
  const t = useT();
  // The resolution dial caps the picture drawn for the room (see
  // LocalMediaSource.setMaxSize), live, like it caps a screen share.
  useEffect(() => {
    localMediaSources[slot].setMaxSize(quality.width, quality.height);
  }, [slot, quality.width, quality.height]);
  return useBroadcastChannel(
    slot,
    room,
    // Nothing to request from the OS and no permission prompt: the file is
    // already decoding in an element this page owns, because the picker filled
    // this slot's queue before this ran. The picture is the file's own size,
    // held to the resolution dial (see the effect above).
    () => localMediaSources[slot].captureStream(fpsRef.current),
    // Whether the element can actually be captured is checked inside
    // captureStream, which is the only place that knows.
    () => true,
    t("useRoomMedia.thisBrowserDoesNotAllowPlaying"),
    t("useRoomMedia.couldNotPlayThatFileTo"),
    forceRelayIce,
    autoJoin,
    // Motion, always — see the contentHint block in start().
    quality,
    // Stops this slot's playback when the channel carrying it ends.
    () => localMediaSources[slot].release()
  );
}

// One extra screen or window of "Várias telas" (see lib/multiScreen.ts). A
// plain browser capture and nothing else: no system audio (the first screen
// already carries it, and two loopbacks would play the room everything
// twice), no GPU helper, no phone fallback. Same resolution and fps dials as
// the first screen, read at start like the first screen does.
function useExtraScreenChannel(
  slot: ExtraScreenSlot,
  room: string,
  forceRelayIce: boolean,
  autoJoin: boolean,
  quality: QualityPreset,
  resolutionRef: { current: ShareResolution },
  fpsRef: { current: number }
) {
  const t = useT();
  return useBroadcastChannel(
    slot,
    room,
    async () => {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: captureConstraints(resolutionRef.current, fpsRef.current, true),
          audio: false,
        });
      } catch (err) {
        const report = await takeWindowShareReport();
        if (isVideoSourceFailure(err)) throw await windowCaptureBlocked(report);
        throw err;
      }
      void takeWindowShareReport();
      return stream;
    },
    () => hasDisplayCapture(),
    t("useRoomMedia.yourBrowserSupportsNeitherScreenSharing"),
    t("useRoomMedia.couldNotStartSharingCheckThe"),
    forceRelayIce,
    autoJoin,
    quality
  );
}

// One extra camera of "Várias câmeras" (see lib/multiCamera.ts), fed by what
// was picked for the slot right before it started: another webcam on this
// computer, or another phone (lib/extraPhoneCameras). No effects, no
// fallback to the default camera — a webcam that is gone is an error rather
// than a second copy of the first camera.
//
// A phone whose page is not open yet starts as the "phone not connected"
// screen, like the main camera's, and its video is swapped in over it when it
// arrives; a phone that never comes ends the slot with the reason.
function useExtraCameraChannel(
  slot: ExtraCameraSlot,
  room: string,
  forceRelayIce: boolean,
  autoJoin: boolean,
  quality: QualityPreset,
  resolutionRef: { current: ShareResolution },
  fpsRef: { current: number }
) {
  const t = useT();
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const channelRef = useRef<ReturnType<typeof useBroadcastChannel> | null>(null);
  const channel = useBroadcastChannel(
    slot,
    room,
    async () => {
      const source = getExtraCameraSource(slot);
      if (!source) throw new ShareStartError(t("useRoomMedia.couldNotStartTheCameraCheck"));
      const video = captureConstraints(resolutionRef.current, fpsRef.current, false);
      if (source.kind === "webcam") {
        try {
          return await navigator.mediaDevices.getUserMedia({
            video: { ...video, deviceId: { exact: source.deviceId } },
          });
        } catch (err) {
          trackFeatureEvent(MULTI_CAMERA_EVENTS.error);
          throw err;
        }
      }
      setPhoneError(null);
      const live = extraPhoneCameraTrack(slot);
      // A clone: the channel's teardown stops what it holds, and that must
      // not end the connection to the phone.
      if (live) return new MediaStream([live.clone()]);
      acquireExtraPhoneCamera(slot, source.deviceId, source.name).then(
        () => {
          const current = channelRef.current;
          if (!current?.active) return;
          void current.swapCapture().then((swapped) => {
            const now = channelRef.current;
            if (swapped || !now?.active) return;
            now.stop();
            void now.start();
          });
        },
        (err: unknown) => {
          const code = err instanceof PhoneCameraError ? err.code : "failed";
          if (code === "cancelled") return;
          setPhoneError(`${source.name}: ${t(`useRoomMedia.phoneCamera_${code === "nomic" ? "failed" : code}`)}`);
          channelRef.current?.stop();
        }
      );
      return new MediaStream([
        createPhoneCameraPlaceholder({
          title: t("useRoomMedia.phoneCameraOfflineTitle"),
          description: t("useRoomMedia.phoneCameraOfflineDescription"),
          stepsTitle: t("useRoomMedia.phoneCameraOfflineStepsTitle"),
          steps: [
            t("useRoomMedia.phoneCameraOfflineStep1"),
            t("useRoomMedia.phoneCameraOfflineStep2"),
            t("useRoomMedia.phoneCameraOfflineStep3"),
            t("useRoomMedia.phoneCameraOfflineStep4"),
          ],
        }),
      ]);
    },
    () => hasCameraCapture(),
    t("useRoomMedia.yourBrowserDoesNotSupportA"),
    t("useRoomMedia.couldNotStartTheCameraCheck"),
    forceRelayIce,
    autoJoin,
    quality,
    // Its phone stops filming. What the slot is fed by is kept: a restart
    // reads it again, and the next "+" overwrites it.
    () => releaseExtraPhoneCamera(slot)
  );
  useEffect(() => {
    channelRef.current = channel;
  });
  return { ...channel, error: channel.error ?? phoneError };
}

// The capture's own hint to the encoder about what it is looking at. Unlike
// the codec ordering it is a plain property of the track, so it can be
// corrected on a live share — which is the whole reason it lives here instead
// of inline in start(): the mid-share profile switch has to be able to
// recompute it, and the two must not be able to disagree about what a given
// profile means.
function contentHintFor(
  channel: Channel,
  source: ShareSource | undefined,
  mode: DegradationMode
): "motion" | "detail" | "text" {
  // Camera is always motion. The "screen" channel is not always a screen: on
  // a phone, which has no getDisplayMedia, "compartilhar tela" captures the
  // camera instead (see getScreenShareMode), so the source, not the channel
  // name, decides.
  // A file is moving pictures too, whatever the "compartilhar tela" dial is
  // set to — same reasoning — and so is everything else that is not a real
  // screen share.
  if (!channel.startsWith("screen") || source === "camera") return "motion";
  // On a real screen share it goes with the codec (see lib/videoCodecPreferences), which
  // where each viewer has their own (see choosesCodecFor) makes this the preview's only.
  return contentHintForShare(mode);
}

// Whether a viewer of this capture gets a codec of their own, and with it a copy of
// the track: the encoder's mode is a property of the track, and it goes with the codec.
// Nobody else's: a camera is moving pictures in the cheapest thing there is whatever
// the machine could afford, and the same goes for a file (see contentHintFor).
function choosesCodecFor(channel: Channel, source: ShareSource | undefined): boolean {
  return channel.startsWith("screen") && source !== "camera" && choosesCodecPerConnection();
}

// A clone starts from what the capture has, and what was asked of it a moment ago, the
// minimum frame rate for a start, may not have got there yet.
function copyForViewer(track: MediaStreamTrack): MediaStreamTrack {
  const copy = track.clone();
  copy.applyConstraints(track.getConstraints()).catch(() => {});
  return copy;
}

// ---------------------------------------------------------------------------
// Screen share statistics, for the GPU capture experiment
//
// Reported with trackFeatureEvent, so each one is counted per group of every
// live feature aimed at this person — native-video-capture among them — and
// the admin panel can put the ordinary share and the helper's side by side.
// Every share reports them, native or not: the comparison is the point.
//
//   screen_share_start           a share started (value: 1)
//   screen_share_error           a share failed to start (not a cancel)
//   screen_share_lost            ended without the person pressing stop
//   screen_share_lost.<surface>  ...split by what was captured: monitor,
//                                window, browser (a tab) or other (the
//                                helper, anything without a displaySurface).
//                                A whole screen cannot close, so "monitor"
//                                is the browser's own "Stop sharing" bar (or
//                                the OS); "window"/"browser" mix that bar
//                                with the window or tab going away
//   screen_share_restart        started within a minute of the last one ending
//   screen_share_restart.<why>  ...and what the one before looked like, to
//                                tell a fix from a habit (several can fire):
//                                after_lost   it ended without stop pressed
//                                after_stop   the person pressed stop
//                                after_short  it ran under 30 s
//                                after_black  viewers were connected and not
//                                             one frame had gone out
//                                same_source  the same screen/window again
//                                new_source   a different one
//   screen_share_seconds         on stop; value = how long it ran
//   screen_share_fps             on stop; value = average frames sent per second
//   screen_share_low_fps         on stop, below 60% of the frame rate asked for
//   screen_share_cpu_limited     on stop, when the encoder spent over a fifth
//                                of the share limited by the CPU
//   screen_share_bw_limited      ...the same, limited by "bandwidth" — which on
//                                a software H264 is mostly its own quality
//                                scaler cutting frames, not the link
//   screen_codec_*               on stop, the codec it ran on and whether the
//                                encoder was hardware
//   screen_share_height          on stop; value = the height last being sent
//   screen_share_peer_failures   on stop; value = viewer connections that failed
//   screen_share_quality_change  on stop; value = dials moved mid-share
//   native_video_start           the helper took over
//   native_video_fallback        the helper was wanted and could not start
//   native_video_no_frames       ...because its encoder never produced a frame
//   native_video_opt_in / _out   the quality panel switch was turned on / off
//   native_video_method_dupl     the capture method was set to Desktop Duplication
//   native_video_method_wgc      ...or to Windows Graphics Capture
//   screen_share_apply_restart   "Reiniciar transmissão" pressed to apply settings
//
// Averages are the value total over the event count, per group.
export const SCREEN_SHARE_STATS = {
  start: "screen_share_start",
  error: "screen_share_error",
  lost: "screen_share_lost",
  restart: "screen_share_restart",
  seconds: "screen_share_seconds",
  fps: "screen_share_fps",
  lowFps: "screen_share_low_fps",
  cpuLimited: "screen_share_cpu_limited",
  bandwidthLimited: "screen_share_bw_limited",
  peerFailures: "screen_share_peer_failures",
  qualityChange: "screen_share_quality_change",
  nativeStart: "native_video_start",
  nativeFallback: "native_video_fallback",
  nativeNoFrames: "native_video_no_frames",
  nativeOptIn: "native_video_opt_in",
  nativeOptOut: "native_video_opt_out",
  nativeMethodDuplication: "native_video_method_dupl",
  nativeMethodWgc: "native_video_method_wgc",
  manualRestart: "screen_share_apply_restart",
  height: "screen_share_height",
  codecH264: "screen_codec_h264",
  codecVp8: "screen_codec_vp8",
  codecVp9: "screen_codec_vp9",
  codecAv1: "screen_codec_av1",
  codecOther: "screen_codec_other",
  codecHardware: "screen_codec_hardware",
} as const;

const RESTART_WINDOW_MS = 60_000;
const SHARE_SAMPLE_MS = 5_000;
// How long a share that started black is watched for frames that come late
// (see guardFirstFrame) — long enough for a minimized window to be restored.
const LATE_FRAME_WAIT_MS = 5 * 60_000;
let lastScreenShareEndedAt = 0;
// What the last share looked like when it ended, for screen_share_restart.<why>.
// The label (a window title, "screen:0:0") never leaves this page: it is only
// compared with the next share's.
let lastShareEnd: { lost: boolean; seconds: number; black: boolean; label: string } | null = null;
// Under this a share counts as a false start (see screen_share_restart.after_short).
const SHORT_SHARE_S = 30;

interface ScreenStartConfig {
  native: boolean;
  method: NativeVideoMethod;
  /** Whether the helper actually took over. */
  usedNative: boolean;
  resolution: ShareResolution;
  fps: ShareFps;
}

interface ShareStats {
  startedAt: number;
  targetFps: number;
  quality: QualityPreset | null;
  qualityChanges: number;
  peerFailures: number;
  lost: boolean;
  /** What was captured, for screen_share_lost.<surface>. */
  surface: ShareSurface;
  /** The capture's track label, compared with the next share's (see lastShareEnd). */
  label: string;
  /** Frames sent, summed over samples, and the seconds they covered. */
  frames: number;
  seconds: number;
  samples: number;
  cpuSamples: number;
  bandwidthSamples: number;
  /** The codec, encoder and height of the last sample, for the end-of-share events. */
  codec: string | null;
  hardware: boolean | null;
  height: number;
  sampling: boolean;
  timer: ReturnType<typeof setInterval>;
  last: { framesSent: number; at: number } | null;
  /** A GPU share that stopped sending was counted already. */
  stalled: boolean;
}

type ShareSurface = "monitor" | "window" | "browser" | "other";

function shareSurface(stream: MediaStream): ShareSurface {
  const surface = (stream.getVideoTracks()[0]?.getSettings() as { displaySurface?: string } | undefined)
    ?.displaySurface;
  return surface === "monitor" || surface === "window" || surface === "browser" ? surface : "other";
}

function startShareStats(quality: QualityPreset | null, surface: ShareSurface, label: string): ShareStats {
  const now = Date.now();
  trackFeatureEvent(SCREEN_SHARE_STATS.start, { value: 1 });
  if (lastScreenShareEndedAt && now - lastScreenShareEndedAt < RESTART_WINDOW_MS) {
    trackFeatureEvent(SCREEN_SHARE_STATS.restart);
    const previous = lastShareEnd;
    if (previous) {
      const why = (reason: string) => trackFeatureEvent(`${SCREEN_SHARE_STATS.restart}.${reason}`);
      why(previous.lost ? "after_lost" : "after_stop");
      if (previous.seconds < SHORT_SHARE_S) why("after_short");
      if (previous.black) why("after_black");
      if (previous.label && label) why(previous.label === label ? "same_source" : "new_source");
    }
  }
  const stats: ShareStats = {
    startedAt: now,
    targetFps: quality?.frameRate ?? 30,
    quality,
    qualityChanges: 0,
    peerFailures: 0,
    lost: false,
    surface,
    label,
    frames: 0,
    seconds: 0,
    samples: 0,
    cpuSamples: 0,
    bandwidthSamples: 0,
    codec: null,
    hardware: null,
    height: 0,
    last: null,
    stalled: false,
    sampling: false,
    timer: setInterval(() => {
      // One sample at a time; see MediaStatsPump for what overlapping reads
      // of the same counters do to the differences taken between them.
      if (stats.sampling) return;
      stats.sampling = true;
      void sampleShare(stats).finally(() => {
        stats.sampling = false;
      });
    }, SHARE_SAMPLE_MS),
  };
  return stats;
}

// One viewer connection is enough: the encoder is shared (and the helper's
// stream is one stream), so what one sender sends is what the share makes.
async function sampleShare(stats: ShareStats) {
  const video = connectionRegistry.list().find((entry) => entry.channel === "screen" && entry.direction === "send");
  if (!video) {
    stats.last = null;
    return;
  }
  try {
    const report = await video.pc.getStats();
    let framesSent: number | null = null;
    let limitation: string | null = null;
    let codecId: string | null = null;
    let encoder: string | null = null;
    let powerEfficient: boolean | null = null;
    let height = 0;
    report.forEach((entry) => {
      if (entry.type !== "outbound-rtp" || (entry as RTCOutboundRtpStreamStats).kind !== "video") return;
      const outbound = entry as RTCOutboundRtpStreamStats & {
        qualityLimitationReason?: string;
        encoderImplementation?: string;
        powerEfficientEncoder?: boolean;
      };
      framesSent = outbound.framesSent ?? null;
      limitation = outbound.qualityLimitationReason ?? null;
      codecId = outbound.codecId ?? null;
      encoder = outbound.encoderImplementation ?? null;
      powerEfficient = typeof outbound.powerEfficientEncoder === "boolean" ? outbound.powerEfficientEncoder : null;
      height = outbound.frameHeight ?? 0;
    });
    if (framesSent === null) return;
    const mime = codecId ? (report.get(codecId) as { mimeType?: string } | undefined)?.mimeType : undefined;
    if (mime) stats.codec = mime.replace(/^video\//i, "");
    if (encoder || powerEfficient !== null) stats.hardware = isHardwareImplementation(encoder, powerEfficient);
    if (height > 0) stats.height = height;
    const at = performance.now();
    const previous = stats.last;
    stats.last = { framesSent, at };
    // A different connection than last time, or the first sample: nothing
    // to take a difference from yet.
    if (!previous || framesSent < previous.framesSent) return;
    // The helper sends at least one frame a second even of a still screen, so none at
    // all to somebody who is looking is a picture frozen on their side.
    if (
      framesSent === previous.framesSent &&
      !stats.stalled &&
      nativeSinkStats(video.pc) &&
      video.pc.connectionState === "connected" &&
      !nativeSinkPaused(video.pc) &&
      Date.now() - nativeSinkPauseChangedAt(video.pc) > SHARE_SAMPLE_MS * 2
    ) {
      stats.stalled = true;
      trackFeatureEvent(NATIVE_VIDEO_TROUBLE.stall, { feature: NATIVE_VIDEO_FEATURE });
    }
    stats.frames += framesSent - previous.framesSent;
    stats.seconds += (at - previous.at) / 1000;
    stats.samples += 1;
    if (limitation === "cpu") stats.cpuSamples += 1;
    if (limitation === "bandwidth") stats.bandwidthSamples += 1;
  } catch {
    stats.last = null;
  }
}

function reportShareEnd(stats: ShareStats) {
  clearInterval(stats.timer);
  lastScreenShareEndedAt = Date.now();
  const seconds = Math.round((lastScreenShareEndedAt - stats.startedAt) / 1000);
  lastShareEnd = {
    lost: stats.lost,
    seconds,
    // A viewer connection was sampled and had sent nothing: the black share.
    black: stats.last !== null && stats.last.framesSent === 0 && stats.frames === 0,
    label: stats.label,
  };
  trackFeatureEvent(SCREEN_SHARE_STATS.seconds, { value: seconds });
  if (stats.lost) {
    trackFeatureEvent(SCREEN_SHARE_STATS.lost);
    trackFeatureEvent(`${SCREEN_SHARE_STATS.lost}.${stats.surface}`);
  }
  if (stats.peerFailures > 0) trackFeatureEvent(SCREEN_SHARE_STATS.peerFailures, { value: stats.peerFailures });
  if (stats.qualityChanges > 0) {
    trackFeatureEvent(SCREEN_SHARE_STATS.qualityChange, { value: stats.qualityChanges });
  }
  // Only a share that was watched long enough to say something.
  if (stats.seconds >= 15) {
    const fps = stats.frames / stats.seconds;
    trackFeatureEvent(SCREEN_SHARE_STATS.fps, { value: Math.round(fps) });
    if (fps < stats.targetFps * 0.6) trackFeatureEvent(SCREEN_SHARE_STATS.lowFps, { value: Math.round(fps) });
    if (stats.cpuSamples / stats.samples > 0.2) trackFeatureEvent(SCREEN_SHARE_STATS.cpuLimited);
    if (stats.bandwidthSamples / stats.samples > 0.2) trackFeatureEvent(SCREEN_SHARE_STATS.bandwidthLimited);
    if (stats.height > 0) trackFeatureEvent(SCREEN_SHARE_STATS.height, { value: stats.height });
    const codec = stats.codec?.toUpperCase();
    trackFeatureEvent(
      codec === "H264"
        ? SCREEN_SHARE_STATS.codecH264
        : codec === "VP8"
          ? SCREEN_SHARE_STATS.codecVp8
          : codec === "VP9"
            ? SCREEN_SHARE_STATS.codecVp9
            : codec === "AV1"
              ? SCREEN_SHARE_STATS.codecAv1
              : SCREEN_SHARE_STATS.codecOther
    );
    if (stats.hardware) trackFeatureEvent(SCREEN_SHARE_STATS.codecHardware);
  }
}

function useBroadcastChannel(
  channel: Channel,
  room: string,
  capture: (source?: ShareSource) => Promise<MediaStream>,
  isSupported: () => boolean,
  notSupportedMessage: string,
  failureMessage: string,
  // "Impedir conexões diretas" — see iceConfig.ts's iceConfigFor. Applies to
  // every peer connection this channel opens, sending or receiving.
  forceRelayIce: boolean,
  // "Entrar em transmissões automaticamente" — when false, a peer's very
  // first offer for a fresh share (never one we've already decided about)
  // is declined instead of answered: we tell them to stop (see
  // stopWatchingPeer) without ever opening a recvPC, and the tile shows a
  // "click to watch" placeholder instead of connecting on its own. Always
  // true for mic — this is about screen/camera video, not audio.
  autoJoin: boolean,
  // Only meaningful for the screen channel — mic never passes this. When it
  // changes while a share is already active, the live track and every
  // current sender get updated in place instead of requiring a restart.
  videoQuality?: QualityPreset,
  // Runs synchronously at the end of stop(), for teardown this hook cannot
  // know about — the mic's RNNoise graph, which owns a raw capture and a
  // worklet that outlive the track this hook stops (see rnnoise.ts).
  //
  // Synchronous, rather than the caller watching `active` go false, because
  // switching input device is stop() immediately followed by start(): an
  // effect-driven teardown races the new capture being assigned and can
  // release the graph that just replaced the one it meant to release.
  onStopped?: () => void,
  // Mic only: whether the room should be told the mic is on while this channel
  // is active. False while soft-muted (experiment "mic-soft-mute"): the channel
  // and its connections stay up, but nobody is being transmitted to — so the
  // re-announce after a signalling reconnect must not light the icon again.
  micAnnounced?: () => boolean
) {
  const eventPrefix = channel === "mic" ? "mic" : `${channel}_share`;
  const micAnnouncedRef = useRef(micAnnounced);
  useEffect(() => {
    micAnnouncedRef.current = micAnnounced;
  }, [micAnnounced]);
  // The send-side measurement of a mic that just came on (see
  // lib/micReliability). Cancelled by stop(): the mic going off before every
  // answer is in is not a failure.
  const sendLinkWatch = useRef<(() => void) | null>(null);
  // What the screen share did, for the GPU capture experiment (see
  // SCREEN_SHARE_STATS). Per share; reset by start().
  const shareStatsRef = useRef<ShareStats | null>(null);
  // Held in a ref so a caller passing an inline arrow does not change stop()'s
  // identity — stop() is a dependency of the unmount effect below, and an
  // unstable one would make that effect's cleanup fire on every render.
  const onStoppedRef = useRef(onStopped);
  useEffect(() => {
    onStoppedRef.current = onStopped;
  }, [onStopped]);
  const [active, setActive] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  // Read off the render path by the resume watchdog, which has to answer
  // "did anything actually arrive for this origin?" from inside a timer.
  const remoteStreamsRef = useRef(remoteStreams);
  useEffect(() => {
    remoteStreamsRef.current = remoteStreams;
  }, [remoteStreams]);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<ShareSource | undefined>(undefined);
  // Peers whose stream WE (as a viewer) deliberately stopped receiving, via
  // stopWatchingPeer below — kept separate from remoteStreams (which loses
  // the entry the moment the recvPC closes) so the UI can still render a
  // "you left this stream" placeholder in that peer's tile slot instead of
  // the tile just disappearing.
  const [stoppedPeers, setStoppedPeers] = useState<Set<string>>(new Set());
  const stoppedPeersRef = useRef(stoppedPeers);
  useEffect(() => {
    stoppedPeersRef.current = stoppedPeers;
  }, [stoppedPeers]);
  // Peers between resumeWatchingPeer() and their fresh stream actually
  // arriving — without tracking this separately the tile has nothing to show
  // for that stretch (not stopped anymore, but remoteStreams has nothing
  // yet), which used to just make it vanish instead of reading "Retomando...".
  const [resumingPeers, setResumingPeers] = useState<Set<string>>(new Set());
  const resumingPeersRef = useRef(resumingPeers);
  useEffect(() => {
    resumingPeersRef.current = resumingPeers;
  }, [resumingPeers]);
  // Live RTCPeerConnection.connectionState for each peer we're receiving
  // from — keyed by origin, same as remoteStreams, so a relayed stream's
  // entry survives under the real broadcaster's id. Absent entirely before
  // the first recvPC opens for that peer. This is what lets the UI tell
  // "never connected yet" / "connecting" apart from "was connected, now
  // isn't" (see WatchRoom's participant list and its "Conectando..." banner).
  const [recvConnectionStates, setRecvConnectionStates] = useState<
    Record<string, RTCPeerConnectionState>
  >({});
  const localStreamRef = useRef<MediaStream | null>(null);
  const sendPCs = useRef<Map<string, RTCPeerConnection>>(new Map());
  // Each viewer's own copy of the capture, where they have one (see choosesCodecFor).
  // Left running, one of these keeps the capture alive after the share has stopped.
  const sendTracks = useRef<Map<string, MediaStreamTrack>>(new Map());
  const recvPCs = useRef<Map<string, RTCPeerConnection>>(new Map());
  const activeRef = useRef(false);
  // The capture start() is waiting on, if any. `active` only turns true once
  // the capture resolves — a getUserMedia on a slow Windows driver, or behind
  // a permission prompt, can take seconds — and before this existed that gap
  // was a hole: stop() saw nothing active and did nothing, and a second click
  // (toggleMic reads `active`, still false) opened a *second* capture. Both
  // resolved, one was orphaned, and the microphone stayed open with the
  // button showing it off — the "it records me while muted" report.
  // stop() now marks the pending capture cancelled, and start() closes what a
  // cancelled capture brings back instead of broadcasting it.
  const pendingStartRef = useRef<{ cancelled: boolean; source?: ShareSource } | null>(null);
  const [starting, setStarting] = useState(false);
  const pendingSendCandidates = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const pendingRecvCandidates = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  // Peers who (as viewers of OUR stream) asked us to stop sending — mirrors
  // stoppedPeers but for the opposite direction. Consulted by the
  // peer-list-driven reconnect loop below so it doesn't just re-open a sendPC
  // that was deliberately paused the moment anyone else joins/leaves the room.
  const viewerPausedPeers = useRef<Set<string>>(new Set());
  // The peer array the reconnect loop below last looked at, so it can tell a
  // peer-list change from the far more common signaling messages that leave
  // the list alone. Holds the array by identity only — never read for its
  // contents, and never a reason to keep a stale one alive.
  const lastScannedPeers = useRef<PeerInfo[] | null>(null);
  // Peers missing from a fresh room-state, waiting out PEER_PRUNE_GRACE_MS
  // before onRoomJoined below actually tears down their connection — see its
  // own comment for why an immediate prune is wrong right after a signaling
  // server restart.
  const pendingPruneTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // Peers we were receiving from on this channel when a "peer-left" arrived
  // for them, with when it arrived. A sender whose socket stays down past the
  // server's departure hold is announced as gone, so we close our connection
  // — but its own connection to us never heard about that and still looks
  // fine to it, so when it reconnects it has no reason to send a new offer,
  // and nothing on our side ever asked. The tile stayed empty until the
  // viewer left and rejoined the room. When such a peer reappears, the
  // subscriber below asks it for a fresh connection ("resume").
  const departedWhileWatching = useRef<Map<string, number>>(new Map());
  // Mirrors the forceRelayIce prop for callbacks below that must read the
  // live value without becoming a dependency of every connection-opening
  // useCallback — same pattern as videoQualityRef.
  const forceRelayIceRef = useRef(forceRelayIce);
  const autoJoinRef = useRef(autoJoin);
  useEffect(() => {
    autoJoinRef.current = autoJoin;
  }, [autoJoin]);
  // Peers whose first offer for a fresh share we've already decided about
  // (declined via the autoJoin gate, or let through normally) — stops that
  // gate from re-firing on every retry/renegotiation offer from the same
  // share, which would otherwise decline it forever instead of just once.
  // Cleared when the peer's share actually ends (closeRecvPCFully) so the
  // *next* share they start is judged fresh.
  const autoJoinDecidedRef = useRef<Set<string>>(new Set());
  // Owns one PeerQualityController per sendPC. Telemetry comes from the single
  // shared mediaStats pump instead of one timer and one getStats() pass per
  // peer, which in a 30-person room was 29 uncoordinated polls competing with
  // the encoding those same 29 peers need.
  const qualityRegistry = useRef(new PeerQualityRegistry(`channel:${channel}`));
  // Tier each viewer has asked us for, from the size they render us at (see
  // qualityNegotiation). Kept outside the controllers because a request can
  // arrive before that peer's sendPC exists, and must survive a reconnect.
  const requestedTiers = useRef<Map<string, QualityTier>>(new Map());
  // Pending timers scheduled by openSendPCsStaggered — cleared in stop() so
  // a share that already ended never opens a late connection.
  const staggerTimers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  // Peers with a staggered open already scheduled but not yet attempted —
  // stops the peer-list-driven reconnect subscription below (which re-scans
  // on *every* signaling state change, not just peer-list changes) from
  // queuing the same still-waiting peer again and again.
  const pendingStaggeredPeers = useRef<Set<string>>(new Set());
  // Per-peer "never finished connecting" timers — see CONNECT_TIMEOUT_MS's
  // doc comment. Cleared in closeSendPC (covers the retry/failure paths) and
  // in stop() (covers a deliberate stop before one ever fires).
  const connectTimeouts = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // Consecutive failed attempts per peer, driving scheduleSendRetry's backoff.
  // Reset the moment a connection actually comes up, so a peer that has one bad
  // minute and then recovers is not punished with a 30s delay on its next blip.
  const sendRetryAttempts = useRef<Map<string, number>>(new Map());
  // Pending retry timers, so a deliberate stop() cannot leave one to fire into
  // a share that has already ended.
  const sendRetryTimers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  // Per-peer "I asked for a reconnect and am holding this pc open for the
  // answer" timers — see recoverRecvPC.
  const recvRecoveryTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const recvTurnCleanups = useRef<Map<string, () => void>>(new Map());
  // Per-peer handle onto the ICE restart of their live sendPC (see
  // openSendPC's restartSendIce, which owns the connection this closes over).
  // Exposed here so the "reconnect-request" handler can reach it too: that is
  // the asymmetric failure — their end is dead, ours still reports
  // "connected" — and renegotiating the candidate pair is the whole fix for
  // it. Returns false when a restart is not available or was already spent on
  // this failure, and the caller rebuilds instead.
  const sendIceRestarters = useRef<Map<string, () => boolean>>(new Map());
  // Same idea for the viewer side: recoverRecvPC per peer, so a wake can start
  // recovery without waiting for the browser's slow ICE consent timeout. Stale
  // entries are harmless, recoverRecvPC checks the pc is still current.
  const recvRecoverers = useRef<Map<string, () => void>>(new Map());


  const clearStopped = useCallback((peerId: string) => {
    setStoppedPeers((prev) => {
      if (!prev.has(peerId)) return prev;
      const next = new Set(prev);
      next.delete(peerId);
      return next;
    });
  }, []);
  // The timers that stop "Retomando..." from being forever — one per peer in
  // resumingPeers, keyed by origin exactly as that set is. See
  // RESUME_WATCHDOG_MS.
  const resumeWatchdogs = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const clearResumeWatchdog = useCallback((peerId: string) => {
    const timer = resumeWatchdogs.current.get(peerId);
    if (timer) clearTimeout(timer);
    resumeWatchdogs.current.delete(peerId);
  }, []);
  // Lets the watchdog re-arm itself for its second attempt without the
  // callback having to close over its own binding.
  const armResumeWatchdogRef = useRef<(peerId: string, attempt: number) => void>(() => {});
  const armResumeWatchdog = useCallback(
    (peerId: string, attempt: number) => {
      const previous = resumeWatchdogs.current.get(peerId);
      if (previous) clearTimeout(previous);
      const timer = setTimeout(() => {
        resumeWatchdogs.current.delete(peerId);
        // Resolved the ordinary way while we waited — the stream arrived (see
        // openRecvPC's ontrack), or something took this peer out of the set.
        if (!resumingPeersRef.current.has(peerId)) return;
        // Or it was already here and the placeholder is merely stale: asking
        // for a repair to something that is playing would tear down a working
        // stream to rebuild it.
        if (remoteStreamsRef.current[peerId]) {
          setResumingPeers((prev) => {
            if (!prev.has(peerId)) return prev;
            const next = new Set(prev);
            next.delete(peerId);
            return next;
          });
          return;
        }
        if (attempt === 0) {
          // Ask once, as loudly as the protocol allows, before giving up.
          // "resume" is the strongest thing a viewer can say: the broadcaster
          // force-rebuilds the connection regardless of what its own side
          // believes is true.
          signalingClient.sendSignal(peerId, { channel, role: "viewer", kind: "resume" });
          armResumeWatchdogRef.current(peerId, 1);
          return;
        }
        // Nothing came of that either. Stop claiming something is on its way:
        // a placeholder that is lying is a permanently dead tile, where a
        // stopped one is one click from trying the whole thing again.
        setResumingPeers((prev) => {
          if (!prev.has(peerId)) return prev;
          const next = new Set(prev);
          next.delete(peerId);
          return next;
        });
        setStoppedPeers((prev) => {
          if (prev.has(peerId)) return prev;
          const next = new Set(prev);
          next.add(peerId);
          return next;
        });
        trackEvent(`${eventPrefix}_resume_timeout`);
      }, RESUME_WATCHDOG_MS);
      resumeWatchdogs.current.set(peerId, timer);
    },
    [channel, eventPrefix]
  );
  useEffect(() => {
    armResumeWatchdogRef.current = armResumeWatchdog;
  }, [armResumeWatchdog]);

  const clearResuming = useCallback(
    (peerId: string) => {
      clearResumeWatchdog(peerId);
      setResumingPeers((prev) => {
        if (!prev.has(peerId)) return prev;
        const next = new Set(prev);
        next.delete(peerId);
        return next;
      });
    },
    [clearResumeWatchdog]
  );
  const markResuming = useCallback((peerId: string) => {
    // The mirror of stopWatchingPeer's clearResuming. The two sets are read as
    // alternatives everywhere, and a peer in both renders two tiles under one
    // id — WatchRoom keys both placeholders by tileId(kind, peer.id).
    clearStopped(peerId);
    armResumeWatchdog(peerId, 0);
    setResumingPeers((prev) => {
      if (prev.has(peerId)) return prev;
      const next = new Set(prev);
      next.add(peerId);
      return next;
    });
  }, [clearStopped, armResumeWatchdog]);
  const videoQualityRef = useRef(videoQuality);
  // What was last actually asked of the capture, so the mid-share effect
  // below can tell a resolution/fps change from a change to some other part
  // of the preset. Null while nothing is being captured.
  const appliedConstraints = useRef<{ width: number; height: number; frameRate: number; floor: number } | null>(
    null
  );
  // Which of the codec orderings the currently-open senders were negotiated
  // with, and the source this share is capturing — both read by that same
  // effect, which runs outside start()'s closure. Null while inactive.
  const codecOrderRef = useRef<VideoCodecOrder | null>(null);
  const sourceRef = useRef<ShareSource | undefined>(undefined);
  const qualityCeilingRef = useRef<QualityTier>(videoQuality?.ceilingTier ?? BEST_TIER);
  const degradationModeRef = useRef<DegradationMode>(videoQuality?.degradation ?? "text");
  const honorRequestsRef = useRef<boolean>(videoQuality?.honorViewerRequests ?? true);
  useEffect(() => {
    videoQualityRef.current = videoQuality;
    qualityCeilingRef.current = videoQuality?.ceilingTier ?? BEST_TIER;
    degradationModeRef.current = videoQuality?.degradation ?? "text";
    honorRequestsRef.current = videoQuality?.honorViewerRequests ?? true;
  }, [videoQuality]);

  // See stillScreenFloor; 0 for none. Only a real screen capture: a camera delivers
  // frames on its own, and asking one to reconfigure is not free. The GPU capture's
  // track is not a capture at all.
  const screenFloorFor = useCallback(
    (track: MediaStreamTrack | undefined, requestedSource?: ShareSource): number => {
      const preset = videoQualityRef.current;
      if (!track || !preset || !channel.startsWith("screen") || requestedSource === "camera") return 0;
      if (nativeVideoSourceFor(track)) return 0;
      return Math.min(stillScreenFloor(preset.maxBitrateKbps)?.min ?? 0, preset.frameRate);
    },
    [channel]
  );

  // The tier one peer should actually be served at: their size-based request
  // capped by our ceiling, or the ceiling flat out when the broadcaster has
  // turned per-viewer sizing off.
  const tierForPeer = useCallback((peerId: string): QualityTier => {
    const ceiling = qualityCeilingRef.current;
    if (!honorRequestsRef.current) return ceiling;
    const requested = requestedTiers.current.get(peerId);
    return requested ? capTier(requested, ceiling) : ceiling;
  }, []);

  const removeRemoteStream = useCallback((peerId: string) => {
    setRemoteStreams((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
  }, []);

  const closeSendPC = useCallback((peerId: string) => {
    const pc = sendPCs.current.get(peerId);
    if (pc) {
      nativeVideoSourceFor(localStreamRef.current?.getVideoTracks()[0])?.detach(pc);
      releasePeerConnection(pc);
      sendPCs.current.delete(peerId);
      if (channel !== "mic") connectionRegistry.unregister(pc);
    }
    sendTracks.current.get(peerId)?.stop();
    sendTracks.current.delete(peerId);
    // Drops this peer's controller and unregisters it from the stats pump.
    // The requested tier deliberately survives in requestedTiers: a reconnect
    // should resume at the size that viewer actually renders us at, not snap
    // back to full quality and have to re-learn it.
    qualityRegistry.current.remove(peerId);
    sendIceRestarters.current.delete(peerId);
    pendingSendCandidates.current.delete(peerId);
    const connectTimeout = connectTimeouts.current.get(peerId);
    if (connectTimeout) clearTimeout(connectTimeout);
    connectTimeouts.current.delete(peerId);
  }, [channel]);


  const closeRecvPC = useCallback(
    (peerId: string) => {
      const turnCleanup = recvTurnCleanups.current.get(peerId);
      recvTurnCleanups.current.delete(peerId);
      const pc = recvPCs.current.get(peerId);
      if (pc) {
        releasePeerConnection(pc, [turnCleanup]);
        recvPCs.current.delete(peerId);
        if (channel !== "mic") connectionRegistry.unregister(pc);
      } else {
        turnCleanup?.();
      }
      pendingRecvCandidates.current.delete(peerId);
      const recovery = recvRecoveryTimers.current.get(peerId);
      if (recovery) clearTimeout(recovery);
      recvRecoveryTimers.current.delete(peerId);
      removeRemoteStream(peerId);
      setRecvConnectionStates((prev) => {
        if (!(peerId in prev)) return prev;
        const next = { ...prev };
        delete next[peerId];
        return next;
      });
    },
    [channel, removeRemoteStream]
  );

  // Called when a peer is genuinely gone (left the room, or stopped sharing
  // altogether) rather than just paused by us — the placeholder tile has
  // nothing left to "come back" to, so drop the stopped-by-us marker too.
  const closeRecvPCFully = useCallback(
    (peerId: string) => {
      closeRecvPC(peerId);
      clearStopped(peerId);
      clearResuming(peerId);
      // This peer is genuinely gone, so drop the size we were tracking for
      // their tile — otherwise the periodic re-announce keeps sending quality
      // requests to someone who left, for as long as the room stays open.
      if (channel !== "mic") qualityNegotiator.forget(channel as QualityChannel, peerId);
      // Their share actually ended — the next one they start should be
      // judged fresh by the autoJoin gate, not treated as a continuation.
      autoJoinDecidedRef.current.delete(peerId);
    },
    [closeRecvPC, clearStopped, clearResuming, channel]
  );

  // Asks a broadcaster to rebuild their sendPC to us from scratch. Exists
  // because recv-side failure recovery used to be entirely passive: a viewer
  // whose recvPC died (ICE "failed", or "disconnected" that never came back)
  // had no way to do anything about it — it just waited for the broadcaster's
  // OWN sendPC to independently notice the same link is bad and retry (see
  // openSendPC's scheduleSendRetry/CONNECT_TIMEOUT_MS). ICE connection state
  // is computed independently on each side, so the two do not always reach
  // "failed" together; when only our side notices, the broadcaster's sendPC
  // can sit at "connected" indefinitely, believing everything is fine, while
  // our tile is permanently gone. This turns that into an active request
  // instead of a hope: the broadcaster force-recreates its sendPC (see the
  // "reconnect-request" handler below) regardless of what its own pc thinks
  // its state is.
  const requestReconnect = useCallback(
    (peerId: string) => {
      signalingClient.sendSignal(peerId, { channel, role: "viewer", kind: "reconnect-request" });
    },
    [channel]
  );

  // Lets a viewer stop receiving one specific peer's stream without touching
  // anyone else's — closes our recvPC for it (freeing decode/network
  // resources on our end) and tells that peer to close their matching sendPC
  // (freeing their upload resources too), instead of just hiding the tile
  // locally while the connection keeps running in the background.
  const stopWatchingPeer = useCallback(
    (peerId: string) => {
      closeRecvPC(peerId);
      signalingClient.sendSignal(peerId, { channel, role: "viewer", kind: "stop" });
      // Stopping someone we were part-way through resuming (hyperfocus does
      // exactly this to everyone else in the room) has to take them out of
      // `resumingPeers` too — the recvPC that resume was waiting on is the one
      // just closed above, so nothing was ever going to arrive and clear it.
      // The two sets are read as alternatives everywhere (see WatchRoom's
      // tiles), and a peer in both is one peer with two contradictory tiles.
      clearResuming(peerId);
      // Stop telling them what size to serve us, too. closeRecvPCFully has
      // always done this for a peer who left; this path — the one hyperfocus
      // and the auto-join gate take — never did, and it is the one that runs
      // on almost everybody at once. After a hyperfocus in a room of eighty,
      // seventy-nine entries went on re-announcing every twenty seconds for
      // the life of the room, roughly four messages a second describing tiles
      // nobody is rendering.
      if (channel !== "mic") qualityNegotiator.forget(channel as QualityChannel, peerId);
      setStoppedPeers((prev) => {
        if (prev.has(peerId)) return prev;
        const next = new Set(prev);
        next.add(peerId);
        return next;
      });
    },
    [channel, closeRecvPC, clearResuming]
  );

  const resumeWatchingPeer = useCallback(
    (peerId: string) => {
      // markResuming rather than the same three lines inline: it is the one
      // place that keeps the two placeholder sets exclusive and arms the
      // watchdog, and this used to be the route into `resumingPeers` that had
      // neither. A single "resume" over a socket that silently drops what it
      // cannot send (see signalingClient's rawSend) was the entire recovery
      // story for a tile with no other way back.
      markResuming(peerId);
      signalingClient.sendSignal(peerId, { channel, role: "viewer", kind: "resume" });
    },
    [channel, markResuming]
  );

  const openSendPCRef = useRef<(peerId: string) => void>(() => {});

  const scheduleSendRetry = useCallback((peerId: string) => {
    // A P2P link can die from a transient network blip (wifi/cell handoff,
    // brief packet loss, TURN hiccup) without the peer actually leaving the
    // room. Nothing else would ever re-offer, so without this retry the
    // tile just stays dead forever.
    //
    // Backed off rather than a flat 2s, because the case this loop actually
    // spends most of its life in is not a blip: it is a peer there is no path
    // to at all (UDP blocked with no TCP/TLS TURN to fall back on, symmetric
    // NAT). At a flat 2s that peer cost a fresh RTCPeerConnection, a full ICE
    // gather and a signalling burst every ~17s forever — and every one of
    // those addTrack calls forces a keyframe out of the encoder that is
    // shared with everyone else in the room, so one unreachable participant
    // was quietly degrading the picture for all the reachable ones. The delay
    // grows to RETRY_MAX_DELAY_MS and stays there: still recovering on its
    // own if the network comes back, just not at everyone else's expense.
    const attempt = sendRetryAttempts.current.get(peerId) ?? 0;
    sendRetryAttempts.current.set(peerId, attempt + 1);
    const delay = Math.min(RETRY_BASE_DELAY_MS * 2 ** attempt, RETRY_MAX_DELAY_MS);
    const timer = setTimeout(() => {
      sendRetryTimers.current.delete(timer);
      if (activeRef.current && signalingClient.state.peers.some((p) => p.id === peerId)) {
        openSendPCRef.current(peerId);
      }
    }, delay);
    sendRetryTimers.current.add(timer);
  }, []);

  const openSendPC = useCallback(
    (peerId: string) => {
      if (sendPCs.current.has(peerId) || !localStreamRef.current) return;
      const stream = localStreamRef.current;
      // A share encoded by the desktop app's helper travels in place of a
      // stand-in track, which needs the connection built for it (see
      // lib/nativeVideoCapture.ts).
      const nativeVideo = nativeVideoSourceFor(stream.getVideoTracks()[0]);
      const iceConfig = iceConfigFor(forceRelayIceRef.current, channel);
      const pc = new RTCPeerConnection(nativeVideo ? nativeVideoPeerConfig(iceConfig) : iceConfig);
      sendPCs.current.set(peerId, pc);
      if (channel !== "mic") {
        connectionRegistry.register({ channel, direction: "send", peerId, originId: null, pc });
      }
      stream.getTracks().forEach((track) => {
        if (nativeVideo && track === nativeVideo.track) {
          // One stream for every viewer, paced by the helper rather than by a
          // per-viewer controller; see NativeVideoSource.
          nativeVideo.attach(pc, stream);
          return;
        }
        const choosesCodec = track.kind === "video" && !nativeVideo && choosesCodecFor(channel, sourceRef.current);
        const sendTrack = choosesCodec ? copyForViewer(track) : track;
        if (choosesCodec) sendTracks.current.set(peerId, sendTrack);
        const sender = pc.addTrack(sendTrack, stream);
        if (nativeVideo) {
          nativeVideo.passThrough(sender);
          return;
        }
        if (track.kind === "video") {
          const transceivers = pc.getTransceivers();
          const transceiver = transceivers.find((t) => t.sender === sender);
          const mode = degradationModeRef.current;
          if (transceiver) applyVideoCodecPreferences(transceiver, mode);

          // Serve this peer at the lower of what they asked for and the
          // ceiling we picked. Before their first request arrives we assume
          // they need the ceiling — erring towards too much quality for a
          // second or two is far less noticeable than starting everyone at
          // thumbnail resolution and visibly ramping up.
          const tier = tierForPeer(peerId);
          const settings = track.getSettings();
          const captureWidth = settings.width ?? videoQualityRef.current?.width ?? 1920;
          const captureHeight = settings.height ?? videoQualityRef.current?.height ?? 1080;
          qualityRegistry.current.setDegradation(mode);
          const ceilingKbps = videoQualityRef.current?.maxBitrateKbps;
          if (ceilingKbps) qualityRegistry.current.setBitrateCeiling(ceilingKbps);
          qualityRegistry.current.add(peerId, pc, sender, tier, captureWidth, captureHeight, choosesCodec);
        }
      });
      pc.onicecandidate = (e) => {
        if (e.candidate) {
          signalingClient.sendSignal(peerId, {
            channel,
            role: "broadcaster",
            kind: "ice",
            candidate: e.candidate.toJSON(),
          });
        }
      };
      // Arms the "this never came up" backstop. Used both for the initial
      // offer (see CONNECT_TIMEOUT_MS's doc comment — a silently-dropped offer
      // never makes connectionState reach "failed" at all, so nothing else
      // would ever retry it) and after an ICE restart, which can equally well
      // go nowhere and must not be waited on forever.
      //
      // Whether an ICE restart is in flight on this pc: from the moment its
      // offer is on its way until the link is back or this timeout gives up on
      // it. See recover() for why that window has to be known.
      let restartPending = false;
      const armConnectTimeout = (ms: number) => {
        const previous = connectTimeouts.current.get(peerId);
        if (previous) clearTimeout(previous);
        connectTimeouts.current.set(
          peerId,
          setTimeout(() => {
            connectTimeouts.current.delete(peerId);
            // Given up on, whatever the outcome below. Left set, a restart
            // that never took on a pc our side still calls "connected" (the
            // asymmetric failure) would swallow every later request forever.
            restartPending = false;
            if (sendPCs.current.get(peerId) === pc && pc.connectionState !== "connected") {
              closeSendPC(peerId);
              scheduleSendRetry(peerId);
            }
          }, ms)
        );
      };

      // Renegotiates this same connection with fresh ICE credentials instead
      // of throwing it away and building another.
      //
      // Worth the extra code because a rebuild is far from free: it discards
      // this viewer's PeerQualityController along with what it learned about
      // their link, and starts a new encoder. An ICE restart keeps the sender,
      // the encoder, the learned state and the DTLS association; only the
      // candidate pair is renegotiated, which is exactly what changed when
      // someone's wifi handed over to cellular or their NAT binding moved.
      //
      // Returns false when this pc is in no state to be restarted, in which
      // case the caller falls back to the rebuild.
      const restartSendIce = () => {
        // An ICE restart is a fresh offer/answer, so it needs the signalling
        // state to be idle. "closed" is terminal and restarts nothing.
        if (pc.connectionState === "closed" || pc.signalingState !== "stable") return false;
        // restartIce() is the modern spelling; the createOffer option is what
        // older implementations actually honour. Doing both is harmless and
        // leaves the intent explicit in the SDP that goes out.
        try {
          pc.restartIce?.();
        } catch {
          return false;
        }
        restartPending = true;
        pc.createOffer({ iceRestart: true })
          .then(async (offer) => {
            if (sendPCs.current.get(peerId) !== pc) return;
            await pc.setLocalDescription(offer);
            if (sendPCs.current.get(peerId) !== pc) return;
            signalingClient.sendSignal(peerId, {
              channel,
              role: "broadcaster",
              kind: "offer",
              sdp: offerToSend(pc.localDescription, channel),
              // Without this the viewer cannot tell an ICE restart from a
              // brand-new session, and its offer handler would answer by
              // tearing its own pc down and building another. That is not
              // merely wasteful: the two sides have to keep or replace their
              // connections together, or the surviving side is left holding a
              // DTLS association the other end has already forgotten.
              iceRestart: true,
            });
            armConnectTimeout(ICE_RESTART_TIMEOUT_MS);
          })
          .catch(() => {
            if (sendPCs.current.get(peerId) !== pc) return;
            closeSendPC(peerId);
            scheduleSendRetry(peerId);
          });
        return true;
      };

      // One restart per failure episode, reset once the link is healthy again
      // (below). So a connection that drops twice in a session gets the cheap
      // recovery both times, while a single drop the restart cannot fix still
      // falls through to a rebuild instead of restarting in a loop.
      let iceRestartTried = false;
      sendIceRestarters.current.set(peerId, () => {
        // Already restarting: that is the repair being asked for. Answering
        // false here meant a rebuild, which tore down the restart mid-flight.
        if (restartPending) return true;
        if (iceRestartTried) return false;
        iceRestartTried = true;
        return restartSendIce();
      });
      const recover = () => {
        if (sendPCs.current.get(peerId) !== pc) return;
        // Both ends notice a dead link at about the same moment — our own
        // "disconnected" timer here, their "reconnect-request" through the
        // restarter above — and whichever came second used to find the
        // restart already spent and rebuild the connection, throwing away the
        // restart the first one had just started. So a drop of more than a few
        // seconds almost never got the cheap repair. A restart in flight has
        // its own timeout (armConnectTimeout), which rebuilds if it fails.
        if (restartPending) return;
        if (shareStatsRef.current) shareStatsRef.current.peerFailures += 1;
        if (!iceRestartTried) {
          iceRestartTried = true;
          if (restartSendIce()) return;
        }
        closeSendPC(peerId);
        scheduleSendRetry(peerId);
      };

      pc.onconnectionstatechange = () => {
        // Ignore events from a pc that's already been superseded (e.g. a
        // retry already replaced it) — otherwise this stale callback could
        // tear down the new connection instead of the dead one.
        if (sendPCs.current.get(peerId) !== pc) return;
        if (pc.connectionState === "failed") {
          recover();
        } else if (pc.connectionState === "disconnected") {
          // Some browsers (notably mobile Safari) can sit in "disconnected"
          // for a long time instead of ever declaring "failed", even though
          // the link is actually dead — which left the tile frozen
          // indefinitely instead of retrying. Give it a few seconds to
          // recover on its own from a brief blip first.
          setTimeout(() => {
            if (sendPCs.current.get(peerId) === pc && pc.connectionState === "disconnected") {
              recover();
            }
          }, 4000);
        } else if (pc.connectionState === "closed") {
          closeSendPC(peerId);
        } else if (pc.connectionState === "connected") {
          const connectTimeout = connectTimeouts.current.get(peerId);
          if (connectTimeout) clearTimeout(connectTimeout);
          connectTimeouts.current.delete(peerId);
          // This peer is demonstrably reachable, so the next failure is a
          // fresh blip and deserves the fast first retry again.
          sendRetryAttempts.current.delete(peerId);
          if (stream.getVideoTracks().length > 0) {
            const kind = nativeVideo ? "gpu" : channel === "screen" || channel === "camera" ? channel : "file";
            measureStart(pc, kind, signalingClient.state.peers.length);
          }
          iceRestartTried = false;
          restartPending = false;
        }
      };
      armConnectTimeout(CONNECT_TIMEOUT_MS);
      pc.createOffer()
        .then(async (offer) => {
          if (sendPCs.current.get(peerId) !== pc) return;
          await pc.setLocalDescription(offer);
          if (sendPCs.current.get(peerId) !== pc) return;
          signalingClient.sendSignal(peerId, {
            channel,
            role: "broadcaster",
            kind: "offer",
            sdp: offerToSend(pc.localDescription, channel),
          });
        })
        .catch(() => {
          // Offer creation/negotiation can fail outright (not just go
          // "failed" after connecting) — e.g. a dropped signaling message.
          // Without a retry here the peer's "sharing" indicator stays on
          // forever with no video ever arriving, since nothing else re-runs
          // openSendPC until the peer list itself changes.
          if (sendPCs.current.get(peerId) !== pc) return;
          closeSendPC(peerId);
          scheduleSendRetry(peerId);
        });
    },
    [channel, closeSendPC, scheduleSendRetry, tierForPeer]
  );

  useEffect(() => {
    openSendPCRef.current = openSendPC;
  }, [openSendPC]);

  // Opens sendPCs to many peers spread out over time (see STAGGER_MS's doc
  // comment) instead of all in the same instant — used for the initial
  // "start sharing into an already-full room" burst and for the peer-list-
  // driven reconnect loop below, the two places that could otherwise hand
  // openSendPC a whole room's worth of peers at once. A single peer joining
  // normally (the common case) just gets one immediately-firing timer, so
  // this changes nothing about how fast that feels.
  const openSendPCsStaggered = useCallback(
    (peerIds: string[]) => {
      const toSchedule = peerIds.filter(
        (id) => !sendPCs.current.has(id) && !pendingStaggeredPeers.current.has(id)
      );
      toSchedule.forEach((peerId, index) => {
        pendingStaggeredPeers.current.add(peerId);
        const timer = setTimeout(() => {
          staggerTimers.current.delete(timer);
          pendingStaggeredPeers.current.delete(peerId);
          if (activeRef.current) openSendPC(peerId);
        }, index * STAGGER_MS);
        staggerTimers.current.add(timer);
      });
    },
    [openSendPC]
  );

  // Measures how long the connections to everyone in the room take to come up
  // from now (see lib/micReliability). Called when the mic comes on — by
  // start() below, and by a soft unmute, whose connections are already up.
  const watchSendLinks = useCallback(() => {
    sendLinkWatch.current?.();
    const peerIds = signalingClient.state.peers
      .filter((peer) => !peer.bot && !viewerPausedPeers.current.has(peer.id))
      .map((peer) => peer.id);
    sendLinkWatch.current = watchMicSendLinks(peerIds, (peerId) => sendPCs.current.get(peerId)?.connectionState);
  }, []);

  // Lets the broadcaster change resolution/fps/bitrate mid-share to react to
  // a room bogging down, instead of having to stop and restart the whole
  // capture. Skipped while inactive — a change picked before starting is
  // simply read fresh by `capture` (via videoQualityRef-equivalent state in
  // the caller) the next time start() runs.
  useEffect(() => {
    if (!videoQuality || !activeRef.current || !localStreamRef.current) return;
    const track = localStreamRef.current.getVideoTracks()[0];

    // A dial moved mid-share — usually because the share looked wrong.
    const stats = shareStatsRef.current;
    if (stats && stats.quality !== videoQuality) {
      stats.quality = videoQuality;
      stats.qualityChanges += 1;
    }

    // Only when the capture's own dimensions actually moved. This used to run
    // on any change to the preset object at all, and the preset also carries
    // the content profile — so picking "Vídeo / jogo" mid-share reconfigured
    // a perfectly good capture with the identical width, height and frame
    // rate it already had. That is not free: applyConstraints asks the OS
    // capturer to reconfigure a live surface, and the rejection is swallowed
    // here, so a capture left wedged by one reported nothing at all. What the
    // room saw was a share that simply stopped arriving.
    const wanted = {
      width: videoQuality.width,
      height: videoQuality.height,
      // Held to what any tier sends, as at start (see captureConstraints).
      frameRate: Math.min(videoQuality.frameRate, MAX_TIER_FPS),
      floor: screenFloorFor(track, sourceRef.current),
    };
    const applied = appliedConstraints.current;
    const dimensionsChanged =
      !applied ||
      applied.width !== wanted.width ||
      applied.height !== wanted.height ||
      applied.frameRate !== wanted.frameRate ||
      applied.floor !== wanted.floor;
    if (track && dimensionsChanged) {
      appliedConstraints.current = wanted;
      const constraints = {
        width: { ideal: wanted.width },
        height: { ideal: wanted.height },
        frameRate: {
          ideal: wanted.frameRate,
          // A screen, where a ceiling cannot be refused (see captureConstraints).
          ...(wanted.floor > 0 ? { min: wanted.floor, max: wanted.frameRate } : {}),
        },
      };
      // A track's constraints are its own, and what its copies were cloned with is not
      // what they get after that.
      for (const copy of sendTracks.current.values()) copy.applyConstraints(constraints).catch(() => {});
      track
        .applyConstraints(constraints)
        .catch(() => {
          // Nothing was applied, so the record above cannot stand: left as
          // it is, the comparison matches on every later run and the retry
          // never happens. Cleared rather than restored to the previous
          // value, because after two quick changes that previous value may
          // be another failed attempt rather than what the capture is
          // actually running at — and null, meaning "unknown", is the one
          // answer that is never wrong here: it costs one redundant
          // applyConstraints on the next change and buys back the guarantee
          // that a failure is always retried. The identity check is what
          // keeps a late failure from clearing a later attempt's record, or
          // writing anything at all over a share that has since stopped.
          if (appliedConstraints.current === wanted) appliedConstraints.current = null;
        });
    }

    // The hint is a plain property of the track, so — unlike the codec
    // ordering below — switching profile can correct it in place, and it has
    // to: it is half of what a profile means to the encoder. Frozen at
    // whatever start() picked, a share switched to "Vídeo / jogo" went on
    // telling the encoder to protect sharpness and drop frames, which is the
    // one thing that profile exists to stop it doing.
    if (track) {
      const hint = contentHintFor(channel, sourceRef.current, videoQuality.degradation);
      if (track.contentHint !== hint) track.contentHint = hint;
    }

    const settings = track?.getSettings();
    qualityRegistry.current.setCaptureSize(settings?.width ?? videoQuality.width, settings?.height ?? videoQuality.height);
    qualityRegistry.current.setDegradation(videoQuality.degradation);
    qualityRegistry.current.setBitrateCeiling(videoQuality.maxBitrateKbps);
    nativeVideoSourceFor(track)?.setCeiling(videoQuality.maxBitrateKbps);

    // Re-cap every peer against the new ceiling. This only moves the *assigned
    // tier*: each controller keeps what it has learned about that viewer's link.
    for (const peerId of sendPCs.current.keys()) {
      const controller = qualityRegistry.current.get(peerId);
      if (!controller) continue;
      controller.setTier(tierForPeer(peerId));
    }

    // The codec ordering is the one part of a profile that cannot be changed
    // on a connection that already exists: setCodecPreferences applies to a
    // transceiver at negotiation time, so every sender opened before the
    // switch keeps the ordering the *old* profile asked for.
    //
    // So renegotiate — but only when the switch actually changed which codec
    // goes first (see videoCodecOrder), so that moving a dial the codec does
    // not care about costs nothing. The viewer side handles the fresh offer by
    // rebuilding its recvPC (see the offer branch in onSignal). Staggered like
    // any other burst of connections.
    const codecOrder = videoCodecOrder(videoQuality.degradation);
    if (codecOrderRef.current !== null && codecOrderRef.current !== codecOrder) {
      const peerIds = [...sendPCs.current.keys()];
      for (const peerId of peerIds) closeSendPC(peerId);
      openSendPCsStaggered(peerIds);
      trackEvent(`${eventPrefix}_profile_renegotiate`);
    }
    codecOrderRef.current = codecOrder;
  }, [
    videoQuality,
    tierForPeer,
    channel,
    eventPrefix,
    closeSendPC,
    openSendPCsStaggered,
    screenFloorFor,
  ]);

  // The captured height is read once, when a sendPC opens, and is what every
  // scaleResolutionDownBy in this channel is computed from (see
  // videoQuality.scaleForHeight). It is not a constant for the life of a share:
  // the person can switch which window they are sharing, resize it, or drag it
  // to a monitor of a different resolution, and getDisplayMedia follows the
  // surface. When it moved, every sender kept dividing by the old number — so
  // viewers were served visibly too small or too large for the tier they had
  // asked for, with nothing to correct it short of restarting the share.
  //
  // Cheap enough to just re-read: getSettings() is a synchronous property read,
  // and setCaptureSize is a no-op when the value has not changed. Once the frames
  // themselves have been measured they speak for it (see PeerQualityController).
  useEffect(() => {
    if (!active) return;
    const sync = () => {
      const settings = localStreamRef.current?.getVideoTracks()[0]?.getSettings();
      if (settings?.width && settings.height) qualityRegistry.current.setCaptureSize(settings.width, settings.height);
    };
    const timer = setInterval(sync, 3000);
    return () => clearInterval(timer);
  }, [active]);

  const stop = useCallback(() => {
    // Asked to stop before the capture came back: start() closes it when it
    // does (see pendingStartRef). Nothing else exists yet to tear down.
    if (pendingStartRef.current && !pendingStartRef.current.cancelled) {
      pendingStartRef.current.cancelled = true;
      setStarting(false);
    }
    if (!activeRef.current) return;
    activeRef.current = false;
    setActive(false);
    sendLinkWatch.current?.();
    sendLinkWatch.current = null;
    if (shareStatsRef.current) {
      reportShareEnd(shareStatsRef.current);
      shareStatsRef.current = null;
    }
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    setLocalStream(null);
    appliedConstraints.current = null;
    codecOrderRef.current = null;
    sourceRef.current = undefined;
    setSource(undefined);
    qualityRegistry.current.clear();
    requestedTiers.current.clear();
    // Nothing still pending from openSendPCsStaggered should open once this
    // share has already ended.
    for (const timer of staggerTimers.current) clearTimeout(timer);
    staggerTimers.current.clear();
    pendingStaggeredPeers.current.clear();
    for (const timeout of connectTimeouts.current.values()) clearTimeout(timeout);
    connectTimeouts.current.clear();
    for (const timer of sendRetryTimers.current) clearTimeout(timer);
    sendRetryTimers.current.clear();
    sendRetryAttempts.current.clear();
    for (const [peerId, pc] of sendPCs.current) {
      signalingClient.sendSignal(peerId, { channel, role: "broadcaster", kind: "stop" });
      releasePeerConnection(pc);
      if (channel !== "mic") connectionRegistry.unregister(pc);
    }
    sendPCs.current.clear();
    for (const copy of sendTracks.current.values()) copy.stop();
    sendTracks.current.clear();
    // A brand-new share later starts clean — mirrors the viewer side, which
    // has its "stopped watching" marker cleared the moment this "stop"
    // signal makes closeRecvPCFully run for them (see the onSignal handler
    // below), since there's no longer a stream to have stopped watching.
    viewerPausedPeers.current.clear();
    // Each channel only ever reports its *own* half: `setSharing` merges the
    // pair (see signalingClient.setSharing). Before that merge existed this
    // branch read `channel === "screen" ? setSharing(false) : setMic(false)`,
    // which meant stopping a *camera* share announced the mic as off — the
    // mic channel never re-announced itself, so the indicator stayed wrong
    // for everyone else while the audio kept flowing.
    if (channel === "mic") signalingClient.setMic(false);
    else signalingClient.setSharing({ [channel]: false });
    onStoppedRef.current?.();
    trackEvent(`${eventPrefix}_stop`);
  }, [channel, eventPrefix]);

  const holdStillScreenFloor = useCallback(
    (track: MediaStreamTrack | undefined, requestedSource?: ShareSource): number => {
      const preset = videoQualityRef.current;
      const floor = screenFloorFor(track, requestedSource);
      if (!track || !preset || floor === 0) return floor;
      const frameRate = Math.min(preset.frameRate, MAX_TIER_FPS);
      // Refused by a browser that will not hold a minimum: it goes on as it was.
      track
        .applyConstraints({
          width: { ideal: preset.width },
          height: { ideal: preset.height },
          frameRate: { min: floor, ideal: frameRate, max: frameRate },
        })
        .catch(() => {});
      return floor;
    },
    [screenFloorFor]
  );

  const start = useCallback(async (requestedSource?: ShareSource) => {
    if (activeRef.current) return;
    // A capture is already on its way. Never a second one alongside it: if it
    // was cancelled (on → off → on, faster than the device opens) and is for
    // the same thing, it simply goes ahead after all.
    const inFlight = pendingStartRef.current;
    if (inFlight) {
      if (inFlight.cancelled && inFlight.source === requestedSource) {
        inFlight.cancelled = false;
        setStarting(true);
      }
      return;
    }
    setError(null);
    if (!isSupported()) {
      setError(notSupportedMessage);
      return;
    }
    const pending: { cancelled: boolean; source?: ShareSource } = { cancelled: false, source: requestedSource };
    pendingStartRef.current = pending;
    setStarting(true);
    try {
      let stream: MediaStream;
      try {
        stream = await capture(requestedSource);
      } finally {
        pendingStartRef.current = null;
        setStarting(false);
      }
      if (pending.cancelled) {
        // Stopped while the device was opening: close it, and let the owner
        // release what it built around it (the mic's noise graph holds the
        // raw capture — stopping only this output would leave it open).
        stream.getTracks().forEach((t) => t.stop());
        onStoppedRef.current?.();
        trackEvent(`${eventPrefix}_cancelled`);
        return;
      }
      // contentHint steers the encoder's whole strategy, and the right value
      // depends entirely on what is being shared — which is why this is a
      // user-facing choice rather than a constant. See contentHintFor, which
      // the mid-share profile switch shares with this.
      const hint = contentHintFor(channel, requestedSource, degradationModeRef.current);
      stream.getVideoTracks().forEach((track) => {
        track.contentHint = hint;
      });
      const floor = holdStillScreenFloor(stream.getVideoTracks()[0], requestedSource);
      localStreamRef.current = stream;
      activeRef.current = true;
      // Everything the mid-share quality effect needs to know about what this
      // capture was built with, so that it can tell what a later change to
      // the preset actually changed. `capture` was just handed exactly these
      // constraints, so recording them here is what stops that effect from
      // re-applying them to a live capture for no reason.
      const preset = videoQualityRef.current;
      appliedConstraints.current = preset
        ? { width: preset.width, height: preset.height, frameRate: preset.frameRate, floor }
        : null;
      codecOrderRef.current = videoCodecOrder(degradationModeRef.current);
      sourceRef.current = requestedSource;
      setLocalStream(stream);
      setActive(true);
      setSource(requestedSource);
      if (channel === "mic") signalingClient.setMic(true);
      else signalingClient.setSharing({ [channel]: true });
      trackEvent(`${eventPrefix}_start`);
      if (channel === "screen" && requestedSource !== "camera") {
        shareStatsRef.current = startShareStats(
          videoQualityRef.current ?? null,
          shareSurface(stream),
          stream.getVideoTracks()[0]?.label ?? ""
        );
      }
      if (channel !== "mic" && stream.getAudioTracks().length > 0) {
        trackFeatureEvent(STEREO_AUDIO_SHARE_EVENT, { feature: STEREO_AUDIO_FEATURE });
      }
      stream.getTracks().forEach((track) =>
        track.addEventListener("ended", () => {
          // The capture went away without the person pressing stop: the
          // window closed, the helper died, the OS took the surface back.
          if (shareStatsRef.current) shareStatsRef.current.lost = true;
          stop();
        })
      );
      // Staggered (see STAGGER_MS's doc comment) — starting a share into an
      // already-large room is exactly the burst that used to overwhelm the
      // signaling rate limit and leave some viewers' connections stuck.
      openSendPCsStaggered(signalingClient.state.peers.map((peer) => peer.id));
      if (channel === "mic") watchSendLinks();
    } catch (err) {
      // Nobody is waiting for this capture any more: failing is not news.
      if (pending.cancelled) return;
      // A failure the capture already worked out the reason for carries the
      // message that fits it — `failureMessage` is a per-channel fallback for
      // everything else, and "verifique as permissões" is the wrong thing to
      // say when permissions were never involved.
      // Which error it was goes along with the event. "_error" on its own had
      // no way to tell a blocked window from a missing permission from a
      // driver fault, so a bug reported by a handful of people could not be
      // told apart from any other in the numbers.
      const errorInfo =
        err instanceof DOMException || err instanceof Error
          ? { name: err.name, message: err.message.slice(0, 120) }
          : undefined;
      if (err instanceof ShareStartError) {
        setError(err.message);
        trackEvent(`${eventPrefix}_error`, errorInfo);
        if (channel === "screen") trackFeatureEvent(SCREEN_SHARE_STATS.error);
        return;
      }
      // Clicking "share" and then Cancel on the browser's own picker throws
      // the same NotAllowedError a real OS/browser permission denial does —
      // there is no reliable way to tell them apart from here. Treating it
      // as silent is the better trade: a cancel is the overwhelmingly common
      // case, and surfacing "verifique as permissões" every time someone
      // just changes their mind was the actual complaint. AbortError covers
      // the same gesture on browsers that use that name instead.
      const cancelled = isCancelLikeError(err);
      if (cancelled) {
        trackEvent(`${eventPrefix}_cancelled`);
      } else {
        setError(failureMessage);
        trackEvent(`${eventPrefix}_error`, errorInfo);
        if (channel === "screen") trackFeatureEvent(SCREEN_SHARE_STATS.error);
      }
    }
  }, [
    capture,
    isSupported,
    notSupportedMessage,
    failureMessage,
    channel,
    eventPrefix,
    openSendPCsStaggered,
    stop,
    holdStillScreenFloor,
    watchSendLinks,
  ]);

  // Whether a swap is already in flight. Two flips in quick succession — a
  // double tap on the button is all it takes — would otherwise open two
  // cameras and race to decide which one the room ends up watching.
  const swapping = useRef(false);

  /**
   * Points this channel at a freshly captured source without the viewers
   * noticing anything beyond a moment's freeze.
   *
   * The thing it replaces is `stop()` followed by `start()`, which is what
   * switching cameras used to do. That works, and it is brutal: stopping a
   * channel sends every viewer a "stop", which tears their recvPC down, drops
   * their tile, takes anyone watching fullscreen back out to the grid, and
   * loses the per-viewer state that went with it — their chosen tier, their
   * volume, what their PeerQualityController learned. Starting again then
   * rebuilt all of it from nothing. For the person flipping from
   * the front camera to the rear one, that is a whole room interrupted to
   * answer a question about their own phone.
   *
   * replaceTrack asks none of it. The sender, the transceiver, the encoder's
   * parameters and the DTLS association all stay exactly as they are; only
   * the media feeding the sender changes, and because the new track is the
   * same kind as the old one it needs no renegotiation — the viewer's
   * recvPC never learns anything happened. The one visible cost is the
   * keyframe the new encoder has to emit, which viewers see as a brief hitch.
   *
   * Returns false when the swap could not be done, in which case the caller
   * should fall back to the restart. Crucially, a *capture* that fails costs
   * nothing at all: the old one is still running and still being sent, so a
   * flip to a camera the phone will not open leaves the room watching what it
   * was already watching rather than watching nothing.
   *
   * `wrap` swaps in something built *from* the live capture instead of a
   * fresh one — the camera effects (lib/cameraEffects), which take the
   * running camera over rather than opening it a second time (a phone will
   * not). The old track is then left running: the new one owns it.
   */
  const swapCapture = useCallback(
    async (
      requestedSource?: ShareSource,
      wrap?: (current: MediaStreamTrack) => MediaStream | Promise<MediaStream>
    ): Promise<boolean> => {
      if (!activeRef.current || swapping.current) return false;
      const previous = localStreamRef.current;
      const previousVideo = previous?.getVideoTracks()[0];
      // Nothing to replace: a channel mid-teardown, or one whose stream has
      // no video at all. The caller's restart is the right answer there.
      if (!previous || !previousVideo) return false;

      swapping.current = true;
      let next: MediaStream;
      try {
        next = wrap ? await wrap(previousVideo) : await capture(requestedSource);
      } catch {
        // Deliberately swallowed rather than surfaced through setError: the
        // share the person is running is untouched and still fine, and
        // painting a red banner over a working transmission because the
        // *other* camera would not open says the wrong thing. The caller
        // sees false and can decide.
        swapping.current = false;
        return false;
      }

      const nextVideo = next.getVideoTracks()[0];
      // The share may have been stopped while getUserMedia was open, in which
      // case this capture is already orphaned and must not be left running.
      if (!activeRef.current || !nextVideo || localStreamRef.current !== previous) {
        if (!wrap) next.getTracks().forEach((t) => t.stop());
        swapping.current = false;
        return false;
      }

      nextVideo.contentHint = contentHintFor(
        channel,
        requestedSource,
        degradationModeRef.current
      );
      const floor = holdStillScreenFloor(nextVideo, requestedSource);

      // Each viewer with a copy of the old capture gets a copy of the new one, in the
      // encoder's mode they were in.
      const nextCopies = new Map<string, MediaStreamTrack>();
      try {
        await Promise.all(
          [...sendPCs.current.entries()].flatMap(([peerId, pc]) =>
            pc
              .getSenders()
              .filter((sender) => sender.track?.kind === "video")
              .map((sender) => {
                if (!sendTracks.current.has(peerId)) return sender.replaceTrack(nextVideo);
                const copy = copyForViewer(nextVideo);
                copy.contentHint = sender.track?.contentHint ?? "";
                nextCopies.set(peerId, copy);
                return sender.replaceTrack(copy);
              })
          )
        );
      } catch {
        // replaceTrack refuses when the new track cannot be encoded by the
        // parameters already negotiated. Rare, and recoverable only by
        // renegotiating — which is exactly the restart the caller falls back
        // to, so this capture is discarded and the old one left in place.
        // A wrapper owns the old track, so it is not stopped with it here.
        for (const copy of nextCopies.values()) copy.stop();
        if (!wrap) next.getTracks().forEach((t) => t.stop());
        swapping.current = false;
        return false;
      }
      for (const [peerId, copy] of nextCopies) {
        sendTracks.current.get(peerId)?.stop();
        sendTracks.current.set(peerId, copy);
      }

      // The MediaStream object itself is kept and its tracks swapped inside
      // it, rather than a new one being put into state. Every local consumer
      // holds this exact object as a <video> srcObject; handing them a new
      // one would remount the element and make the local preview flash for
      // the one person who did not need telling that their camera changed.
      //
      // Added before the old one is removed, so the stream is never briefly
      // without a video track at all: an attached <video> whose stream loses
      // its last video track can go black and stay black even once another
      // is added, and the order here costs nothing to avoid it.
      previous.addTrack(nextVideo);
      previous.removeTrack(previousVideo);
      // Moved over before the old track is stopped: stop() fires no event,
      // but `ended` on a track already being watched would reach the listener
      // start() installed and take the whole share down with it.
      if (!wrap) previousVideo.stop();
      // The new track needs the same backstop the original got — a camera
      // that disappears mid-share (unplugged, or taken by another app) should
      // still end the transmission rather than leave a frozen tile.
      nextVideo.addEventListener("ended", () => stop());

      // What the sender's scaleResolutionDownBy is computed from. The
      // periodic sync would pick this up within three seconds anyway; doing
      // it here means the first frames out of the new camera are already
      // scaled for the tier each viewer asked for, instead of arriving
      // visibly wrong and being corrected.
      const nextSettings = nextVideo.getSettings();
      if (nextSettings.width && nextSettings.height) {
        qualityRegistry.current.setCaptureSize(nextSettings.width, nextSettings.height);
      }

      const preset = videoQualityRef.current;
      appliedConstraints.current = preset
        ? { width: preset.width, height: preset.height, frameRate: preset.frameRate, floor }
        : null;
      sourceRef.current = requestedSource;
      setSource(requestedSource);

      swapping.current = false;
      trackEvent(`${eventPrefix}_swap`);
      return true;
    },
    [capture, channel, eventPrefix, stop, holdStillScreenFloor]
  );

  const openRecvPC = useCallback(
    (peerId: string) => {
      const pc = new RTCPeerConnection(iceConfigFor(forceRelayIceRef.current, channel));
      recvPCs.current.set(peerId, pc);
      // Experiment "stun-backup": measured on the viewer connections of shares.
      if (channel === "screen") watchStunBackup(pc);
      if (channel !== "mic") {
        connectionRegistry.register({ channel, direction: "recv", peerId, originId: peerId, pc });
        // Our end relaying through TURN is invisible to whoever sends to
        // us, and they are the one who decides what is encoded — so say so.
        recvTurnCleanups.current.get(peerId)?.();
        const unwatchTurn = watchTurnRelay(pc, (via) => {
          signalingClient.sendSignal(peerId, {
            channel,
            role: "viewer",
            kind: "route",
            cloudflare: via,
          });
        });
        recvTurnCleanups.current.set(peerId, unwatchTurn);
      }
      setRecvConnectionStates((prev) => ({ ...prev, [peerId]: pc.connectionState }));
      // Never connected in time without TURN: the "Pro relays" notice (see
      // lib/turnUpsell). A no-op for an account that has TURN.
      setTimeout(() => {
        if (recvPCs.current.get(peerId) === pc && pc.connectionState !== "connected") reportUnreachablePeer();
      }, TURN_UPSELL_DELAY_MS);
      pc.ontrack = (e) => {
        // Smooth out network jitter for viewers with fluctuating or high-latency
        // connections (absorbs micro-bursts without causing frame freezes). Not
        // for the mic: a tenth of a second is nothing on a picture and a lot in
        // a conversation.
        if (channel !== "mic" && e.receiver && "playoutDelayHint" in e.receiver) {
          try {
            (e.receiver as RTCRtpReceiver & { playoutDelayHint?: number }).playoutDelayHint = 0.1;
          } catch {
            // Ignored on unsupported browsers
          }
        }
        // Every RTP packet already carries the sender's own measured audio
        // level, so handing the receiver over lets the speaking indicator
        // read it instead of building an analyser per participant to measure
        // the same thing again here. Only the mic channel: the others carry
        // audio nobody draws a speaking ring for.
        if (channel === "mic" && e.streams[0]) {
          speakingDetector.attachReceiver(e.streams[0].id, e.receiver);
        }
        setRemoteStreams((prev) => ({ ...prev, [peerId]: e.streams[0] }));
        clearResuming(peerId);
        // A stream is arriving from them, so neither placeholder is true any
        // more — including the stopped one, which only clearResuming's twin
        // used to retire. That mattered once the resume watchdog started
        // moving a peer into stoppedPeers after giving up on them: the
        // broadcaster's own retry loop can perfectly well succeed afterwards,
        // and the marker it left behind would then sit there being wrong,
        // waiting to caption the next gap as "you left this transmission".
        clearStopped(peerId);
        // A fresh track means a brand new sender on their side, which has
        // never heard what size we render them at — so it is currently
        // encoding at its own ceiling for us. Re-announce immediately rather
        // than waiting for the next resize or the periodic refresh.
        if (channel !== "mic") {
          qualityNegotiator.bindStream(channel as QualityChannel, peerId, e.streams[0]);
          qualityNegotiator.announce(channel as QualityChannel, peerId);
        }
      };
      pc.onicecandidate = (e) => {
        if (e.candidate) {
          signalingClient.sendSignal(peerId, {
            channel,
            role: "viewer",
            kind: "ice",
            candidate: e.candidate.toJSON(),
          });
        }
      };
      // Asks the broadcaster to repair this link, and — crucially — keeps our
      // connection alive while they do.
      //
      // Closing it immediately, which is what this used to do, quietly ruled
      // out the cheap repair entirely: an ICE restart renegotiates the pc both
      // sides already have, so if ours is gone by the time their offer lands
      // there is nothing left to restart and they are forced into a full
      // rebuild. Holding it open for RECV_RECOVERY_TIMEOUT_MS gives them the
      // chance to take that path, and costs nothing when they do not — a
      // rebuild arrives as an ordinary offer, and the handler below replaces
      // this pc for that case exactly as it always has.
      const recoverRecvPC = () => {
        if (recvPCs.current.get(peerId) !== pc) return;
        if (recvRecoveryTimers.current.has(peerId)) return;
        // See requestReconnect's doc comment: ICE state is computed
        // independently on each side, so the broadcaster may still believe
        // this link is perfectly healthy and would otherwise never act.
        requestReconnect(peerId);
        const timer = setTimeout(() => {
          recvRecoveryTimers.current.delete(peerId);
          if (recvPCs.current.get(peerId) !== pc) return;
          if (pc.connectionState === "connected") return;
          // No restart came, or it did not take. Start over from scratch.
          closeRecvPC(peerId);
          requestReconnect(peerId);
        }, RECV_RECOVERY_TIMEOUT_MS);
        recvRecoveryTimers.current.set(peerId, timer);
      };
      recvRecoverers.current.set(peerId, recoverRecvPC);

      pc.onconnectionstatechange = () => {
        if (recvPCs.current.get(peerId) !== pc) return;
        setRecvConnectionStates((prev) => ({ ...prev, [peerId]: pc.connectionState }));
        if (pc.connectionState === "closed") {
          closeRecvPC(peerId);
          requestReconnect(peerId);
        } else if (pc.connectionState === "failed") {
          reportUnreachablePeer();
          recoverRecvPC();
        } else if (pc.connectionState === "disconnected") {
          // Don't tear down a viewer's tile over a brief blip — give it a
          // few seconds to recover on its own first.
          setTimeout(() => {
            if (recvPCs.current.get(peerId) === pc && pc.connectionState === "disconnected") {
              recoverRecvPC();
            }
          }, 4000);
        } else if (pc.connectionState === "connected") {
          // Counts for turn-upsell-copy when the "Pro relays" notice was up.
          reportPeerConnected();
          // Recovered, by whichever route. Drop the fallback so it cannot
          // later tear down a connection that is working again.
          const recovery = recvRecoveryTimers.current.get(peerId);
          if (recovery) clearTimeout(recovery);
          recvRecoveryTimers.current.delete(peerId);
        }
      };
      return pc;
    },
    [channel, closeRecvPC, clearResuming, clearStopped, requestReconnect]
  );

  useEffect(() => {
    const unsubscribeSignal = signalingClient.onSignal((from, rawData) => {
      const data = rawData as SignalData;
      if (data.kind === "peer-left") {
        if (recvPCs.current.has(from)) departedWhileWatching.current.set(from, Date.now());
        closeSendPC(from);
        closeRecvPCFully(from);
        viewerPausedPeers.current.delete(from);
        // Not cleared in closeSendPC: that runs on the failure path itself,
        // immediately before scheduling the next retry, and resetting it there
        // would flatten the backoff back to a constant interval.
        sendRetryAttempts.current.delete(from);
        return;
      }
      if (data.channel !== channel) return;
      if (data.role === "broadcaster") {
        if (data.kind === "offer" && data.sdp) {
          // "Entrar em transmissões automaticamente" off: decline this
          // peer's first offer for a fresh share instead of answering it —
          // no recvPC ever opens, so no bandwidth is spent on a tile nobody
          // asked to see yet. stopWatchingPeer both tells them to stop
          // retrying (mirrors what it does for a deliberate mid-call stop)
          // and marks the tile "stopped" so the grid shows a resume prompt.
          // Marked decided *before* calling it so the "stop" signal this
          // sends doesn't loop back through this same gate.
          if (
            channel !== "mic" &&
            !autoJoinRef.current &&
            !autoJoinDecidedRef.current.has(from)
          ) {
            autoJoinDecidedRef.current.add(from);
            stopWatchingPeer(from);
            return;
          }
          // There are two kinds of offer, and telling them apart is the whole
          // job here.
          //
          // An offer with no `iceRestart` flag is a brand-new session from a
          // brand-new RTCPeerConnection on the sender's side. If we still have
          // a pc for this peer it belongs to a superseded one, and reusing it
          // would feed unrelated SDP into it instead of cleanly replacing the
          // connection — which can leave two live tracks feeding the same
          // rendered stream (duplicated, echoing audio) rather than one. So
          // that case still closes and rebuilds, exactly as before.
          //
          // An offer that *is* flagged is the same session asking to
          // renegotiate its candidate pair (see openSendPC's restartSendIce).
          // Answering it on the pc we already have is the entire point: the
          // stream, the decoder and the tile all survive, where a rebuild
          // blanks the tile and costs the sender a keyframe out of an encoder
          // the rest of the room is sharing. It only works while our side is
          // genuinely still there and idle enough to take an offer, so
          // anything else falls back to the rebuild.
          const existingPc = recvPCs.current.get(from);
          const restartInPlace =
            data.iceRestart === true &&
            existingPc !== undefined &&
            existingPc.connectionState !== "closed" &&
            existingPc.signalingState === "stable";
          if (existingPc && !restartInPlace) closeRecvPC(from);
          const thisPc = restartInPlace && existingPc ? existingPc : openRecvPC(from);
          thisPc
            .setRemoteDescription(data.sdp)
            .then(async () => {
              if (recvPCs.current.get(from) !== thisPc) return null;
              const queued = pendingRecvCandidates.current.get(from);
              if (queued) {
                pendingRecvCandidates.current.delete(from);
                for (const candidate of queued) {
                  await thisPc.addIceCandidate(candidate).catch(() => {});
                }
              }
              await declineCostlyCodecs(thisPc);
              if (recvPCs.current.get(from) !== thisPc) return null;
              return thisPc.createAnswer();
            })
            .then((answer) => {
              if (!answer || recvPCs.current.get(from) !== thisPc) return;
              // A sharer asking for stereo gets it from here: the answer is
              // what its encoder is set up from (see lib/opusStereo).
              return thisPc.setLocalDescription(answerMirroringStereo(data.sdp, answer));
            })
            .then(() => {
              if (recvPCs.current.get(from) !== thisPc) return;
              signalingClient.sendSignal(from, {
                channel,
                role: "viewer",
                kind: "answer",
                sdp: thisPc.localDescription,
              });
            })
            .catch(() => {
              if (recvPCs.current.get(from) === thisPc) closeRecvPC(from);
            });
        } else if (data.kind === "ice" && data.candidate) {
          const pc = recvPCs.current.get(from);
          if (pc && pc.remoteDescription) {
            pc.addIceCandidate(data.candidate).catch(() => {});
          } else {
            const queue = pendingRecvCandidates.current.get(from) ?? [];
            queue.push(data.candidate);
            pendingRecvCandidates.current.set(from, queue);
          }
        } else if (data.kind === "stop") {
          // The broadcaster stopped sharing entirely — nothing to "come
          // back" to, so this fully clears the tile rather than leaving a
          // stopped-by-us placeholder behind.
          closeRecvPCFully(from);
        } else if (data.kind === "diag") {
          if (channel !== "mic") connectionDiagLink.accept(channel, from, data.originId, data.diag);
        }
      } else if (data.role === "viewer") {
        if (data.kind === "diag-request") {
          // connectionDiagLink ignores anyone we do not send to.
          if (channel === "mic") return;
          connectionDiagLink.respond(channel, from, data.originId, () => {
            const preset = videoQualityRef.current;
            return {
              tier: tierForPeer(from),
              profile: degradationModeRef.current,
              height: preset?.height,
              frameRate: preset?.frameRate,
              maxBitrateKbps: preset?.maxBitrateKbps,
            };
          });
          return;
        }
        if (data.kind === "quality" && data.tier) {
          // This viewer told us how large they actually render our video, and
          // whether they are looking at it at all. Recorded even when no sendPC
          // exists yet (a request can beat the connection, and must survive a
          // reconnect), then applied to the live controller if there is one.
          requestedTiers.current.set(from, data.tier);
          const idle = data.idle === true;
          qualityRegistry.current.get(from)?.setRequest(tierForPeer(from), idle);
          const pc = sendPCs.current.get(from);
          if (pc) {
            nativeVideoSourceFor(localStreamRef.current?.getVideoTracks()[0])?.setViewerPaused(
              pc,
              idle && !isClassicSend()
            );
          }
        } else if (data.kind === "route") {
          // This viewer's end of our connection to them is relayed through
          // a TURN server (or stopped being). Caps only what is encoded
          // for them — see lib/turnRoute.ts.
          qualityRegistry.current.setRemoteRelayRoute(from, data.cloudflare === true);
        } else if (data.kind === "stop") {
          // This peer (as a viewer of OUR stream) asked us to stop sending —
          // free the upload-side connection and remember not to reopen it on
          // our own until they explicitly ask to resume.
          viewerPausedPeers.current.add(from);
          closeSendPC(from);
        } else if (data.kind === "resume") {
          viewerPausedPeers.current.delete(from);
          // Closed first, deliberately. openSendPC is a no-op when a pc for
          // this peer already exists, and one can perfectly well still be
          // sitting there: the "stop" that should have torn it down is sent
          // over the signalling socket, which drops messages outright while it
          // is reconnecting (see signalingClient.rawSend). When that happened
          // the resume did nothing at all and the viewer sat on "Retomando..."
          // forever, with nothing anywhere to ever try again.
          if (activeRef.current) {
            closeSendPC(from);
            openSendPC(from);
          }
        } else if (data.kind === "reconnect-request") {
          // This viewer's recvPC died on their end, even though ours may
          // still report "connected" — ICE state is computed independently
          // on each side, so ours has no reason to have noticed anything is
          // wrong on its own. Force a fresh sendPC regardless of what ours
          // currently thinks, unless they deliberately paused us.
          if (viewerPausedPeers.current.has(from)) return;
          if (!activeRef.current) return;
          // Renegotiate in place if we still can. Their pc is being held open
          // for exactly this (see recoverRecvPC), so the cheap repair is on
          // the table right up until their own fallback fires.
          if (sendIceRestarters.current.get(from)?.() === true) return;
          closeSendPC(from);
          // Through the backoff, like every other retry, rather than straight
          // away. A pair with no path between them only ever ends up here: the
          // viewer's connection fails, it asks, a new connection goes through
          // ICE and fails the same way. Answered at once, that was a fresh
          // connection every 25 seconds for as long as both stayed in the room,
          // 5% of pairs in the reports, each one a new encoder on the sender.
          scheduleSendRetry(from);
        } else if (data.kind === "answer" && data.sdp) {
          const pc = sendPCs.current.get(from);
          pc?.setRemoteDescription(channel === "mic" ? data.sdp : answerToApply(pc, data.sdp, signalingClient.state.peers.length))
            .then(async () => {
              const queued = pendingSendCandidates.current.get(from);
              if (queued) {
                pendingSendCandidates.current.delete(from);
                for (const candidate of queued) {
                  await pc.addIceCandidate(candidate).catch(() => {});
                }
              }
            })
            .catch(() => {});
        } else if (data.kind === "ice" && data.candidate) {
          const pc = sendPCs.current.get(from);
          if (pc && pc.remoteDescription) {
            pc.addIceCandidate(data.candidate).catch(() => {});
          } else {
            const queue = pendingSendCandidates.current.get(from) ?? [];
            queue.push(data.candidate);
            pendingSendCandidates.current.set(from, queue);
          }
        }
      }
    });

    const unsubscribeState = signalingClient.subscribe(() => {
      // Staggered (see STAGGER_MS's doc comment). This fires on *every*
      // signaling state change (chat, typing, presence, mic toggles), but
      // only a change to the peer list can change the answer — and setState
      // leaves `peers` at the same identity unless it actually replaced it,
      // so comparing the reference skips the ~95% of messages that have
      // nothing to do with peers. That matters more than it looks: this hook
      // is instantiated once per broadcast channel (screen, camera, mic and
      // three file slots), so the scan used to run six times per message.
      //
      // A peer property changing (someone toggling their mic) does replace
      // the array and still gets through, which is correct and cheap —
      // openSendPCsStaggered's own pendingStaggeredPeers dedup absorbs the
      // repeat for peers already waiting on a first attempt.
      //
      // Viewer side first, since it runs whether or not we broadcast: a peer
      // we were watching when its "peer-left" came is back (see
      // departedWhileWatching). "resume" rather than "reconnect-request",
      // because the latter tries an ICE restart first, and a restart offer
      // cannot rebuild the connection we already closed. Marked decided so
      // the autoJoin gate lets the fresh offer through: closeRecvPCFully
      // forgot the decision, and this is the same share continuing.
      const departed = departedWhileWatching.current;
      if (departed.size > 0) {
        const now = Date.now();
        const present = new Set(signalingClient.state.peers.map((p) => p.id));
        for (const [peerId, leftAt] of departed) {
          if (now - leftAt > REJOIN_RESUME_WINDOW_MS) {
            departed.delete(peerId);
          } else if (present.has(peerId)) {
            departed.delete(peerId);
            autoJoinDecidedRef.current.add(peerId);
            signalingClient.sendSignal(peerId, { channel, role: "viewer", kind: "resume" });
          }
        }
      }
      if (!activeRef.current) return;
      const peers = signalingClient.state.peers;
      if (peers === lastScannedPeers.current) return;
      lastScannedPeers.current = peers;
      const readyPeerIds: string[] = [];
      for (const peer of peers) {
        if (viewerPausedPeers.current.has(peer.id)) continue;
        readyPeerIds.push(peer.id);
      }
      openSendPCsStaggered(readyPeerIds);
    });

    // Actually tears a peer down — the five cleanups onRoomJoined below used
    // to run immediately off a single snapshot. Pulled out so both the
    // grace-period timeout and (if the peer never even reappears) the
    // eventual real prune share one implementation.
    function pruneMissingPeer(peerId: string) {
      if (sendPCs.current.has(peerId)) closeSendPC(peerId);
      if (recvPCs.current.has(peerId)) closeRecvPCFully(peerId);
      if (stoppedPeersRef.current.has(peerId)) clearStopped(peerId);
      if (resumingPeersRef.current.has(peerId)) clearResuming(peerId);
      viewerPausedPeers.current.delete(peerId);
      sendRetryAttempts.current.delete(peerId);
    }

    // After a sleep the ICE state machines are the last to notice (consent
    // checks take ~30s). Signaling is proven alive by the time this runs, so
    // start recovery now: every peer if the sleep is certain, else only the
    // ones already unhealthy.
    const unsubscribeWake = signalingClient.onWake((forced) => {
      for (const [peerId, restart] of sendIceRestarters.current) {
        const pc = sendPCs.current.get(peerId);
        if (!pc || (!forced && pc.connectionState === "connected")) continue;
        if (!restart()) {
          closeSendPC(peerId);
          scheduleSendRetry(peerId);
        }
      }
      for (const [peerId, recover] of recvRecoverers.current) {
        const pc = recvPCs.current.get(peerId);
        if (!pc || (!forced && pc.connectionState === "connected")) continue;
        recover();
      }
    });

    const unsubscribeRoomJoined = signalingClient.onRoomJoined(() => {
      // Our own signaling socket reconnecting replaces the whole peer list
      // at once instead of emitting individual peer-left events — so if
      // someone actually left the room while we were briefly disconnected,
      // nothing else would ever tell us. Without this, their connection and
      // video/audio tile would linger as a permanent ghost. Stable
      // client ids (see signalingClient) mean everyone who's still around
      // keeps the same id, so this only prunes genuinely departed peers —
      // eventually: see PEER_PRUNE_GRACE_MS for why this doesn't prune the
      // instant a peer is missing from one snapshot. A peer reappearing
      // cancels its pending prune below; one that's still missing once the
      // grace period elapses gets pruned for real, re-checked against
      // whatever the room looks like *then*, not this stale snapshot.
      const currentIds = new Set(signalingClient.state.peers.map((p) => p.id));
      const tracked = new Set([
        ...sendPCs.current.keys(),
        ...recvPCs.current.keys(),
        ...stoppedPeersRef.current,
        ...resumingPeersRef.current,
        ...viewerPausedPeers.current,
      ]);
      for (const peerId of tracked) {
        if (currentIds.has(peerId)) {
          const timer = pendingPruneTimers.current.get(peerId);
          if (timer) {
            clearTimeout(timer);
            pendingPruneTimers.current.delete(peerId);
          }
          continue;
        }
        if (pendingPruneTimers.current.has(peerId)) continue;
        const timer = setTimeout(() => {
          pendingPruneTimers.current.delete(peerId);
          const stillMissing = !signalingClient.state.peers.some((p) => p.id === peerId);
          if (stillMissing) pruneMissingPeer(peerId);
        }, PEER_PRUNE_GRACE_MS);
        pendingPruneTimers.current.set(peerId, timer);
      }

      // The server has a fresh entry with sharing/mic reset to false —
      // re-announce our actual state so other peers' indicators don't go
      // stale.
      if (!activeRef.current) return;
      if (channel === "mic") signalingClient.setMic(micAnnouncedRef.current?.() ?? true);
      else signalingClient.setSharing({ [channel]: true });
    });

    // Captured now (not read as pendingPruneTimers.current inside the
    // cleanup below) so the cleanup always clears the exact Map this effect
    // instance scheduled into, regardless of ref-timing nuances.
    const pendingPruneTimersAtSetup = pendingPruneTimers.current;
    return () => {
      unsubscribeSignal();
      unsubscribeState();
      unsubscribeRoomJoined();
      unsubscribeWake();
      for (const timer of pendingPruneTimersAtSetup.values()) clearTimeout(timer);
      pendingPruneTimersAtSetup.clear();
    };
  }, [
    channel,
    openRecvPC,
    openSendPC,
    openSendPCsStaggered,
    closeSendPC,
    closeRecvPC,
    stopWatchingPeer,
    closeRecvPCFully,
    clearStopped,
    clearResuming,
    tierForPeer,
    scheduleSendRetry,
  ]);

  // Existing connections were built under whatever ICE policy was in effect
  // at the time — RTCPeerConnection.iceTransportPolicy can't be changed in
  // place, only chosen at construction — so toggling "Impedir conexões
  // diretas" mid-call must rebuild every live connection for it to actually
  // take effect on them, not just on the next one opened. sendPCs rebuild
  // themselves directly; recvPCs ask the other side to send us a fresh offer
  // (see requestReconnect) since we don't initiate those ourselves. Skipped
  // on mount (nothing to rebuild yet) via the ref-vs-prop comparison.
  useEffect(() => {
    const changed = forceRelayIceRef.current !== forceRelayIce;
    forceRelayIceRef.current = forceRelayIce;
    if (!changed) return;
    for (const peerId of [...sendPCs.current.keys()]) {
      closeSendPC(peerId);
      if (activeRef.current) openSendPC(peerId);
    }
    for (const peerId of [...recvPCs.current.keys()]) {
      closeRecvPC(peerId);
      requestReconnect(peerId);
    }
  }, [forceRelayIce, closeSendPC, openSendPC, closeRecvPC, requestReconnect]);

  useEffect(() => {
    const pcs = recvPCs.current;
    const turnCleanups = recvTurnCleanups.current;
    const pausedPeers = viewerPausedPeers.current;
    const recoveryTimers = recvRecoveryTimers.current;
    const watchdogs = resumeWatchdogs.current;
    return () => {
      stop();
      // Closing the pcs directly rather than through closeRecvPC means these
      // are not cleared along the way. They are harmless if they do fire (each
      // checks that its pc is still the current one, which it will not be), but
      // there is no reason to leave a room-change trailing timers that go on to
      // ask a room we have left for a reconnect.
      for (const timer of recoveryTimers.values()) clearTimeout(timer);
      recoveryTimers.clear();
      // Same reasoning, and these are not harmless if left: the resumingPeers
      // set is emptied below, so every one of them would fire against a room
      // that no longer exists and send a "resume" into it.
      for (const timer of watchdogs.values()) clearTimeout(timer);
      watchdogs.clear();
      for (const [peerId, pc] of pcs.entries()) {
        releasePeerConnection(pc, [turnCleanups.get(peerId)]);
        if (channel !== "mic") connectionRegistry.unregister(pc);
      }
      turnCleanups.clear();
      if (channel !== "mic") {
        for (const peerId of pcs.keys()) qualityNegotiator.forget(channel as QualityChannel, peerId);
      }
      pcs.clear();
      pendingRecvCandidates.current.clear();
      pendingSendCandidates.current.clear();
      setRemoteStreams({});
      setStoppedPeers(new Set());
      setResumingPeers(new Set());
      pausedPeers.clear();
    };
  }, [room, stop, channel]);

  return {
    active,
    /** start() is waiting on the capture; `active` is not true yet. */
    starting,
    start,
    stop,
    swapCapture,
    localStream,
    remoteStreams,
    error,
    source,
    stoppedPeers,
    resumingPeers,
    recvConnectionStates,
    stopWatchingPeer,
    resumeWatchingPeer,
    watchSendLinks,
  };
}

// A start failure this code already worked out the reason for. Anything else
// falls back to the channel's generic message — see start()'s catch.
class ShareStartError extends Error {}

// The picked screen or window could not be captured at all — Chromium's
// "Could not start video source". Told apart from the audio failing, which
// arrives under the same NotReadableError and is worth a video-only retry;
// this is not.
function isVideoSourceFailure(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    err.name === "NotReadableError" &&
    /video source/i.test(err.message)
  );
}

// What that failure almost always is, in practice, and what to do about it.
// Reported as "only GoLive's own window can be shared; every other one fails"
// — which is the Windows privacy switch for screen capture (Settings →
// Privacy & security → Screenshots and screen recording), switched off for
// desktop apps: it blocks Windows Graphics Capture, the API Chromium shares
// windows with, for other programs' windows. The other known cause is the
// window belonging to a program running as administrator. The miniatures in
// the picker still work either way, because they are taken another way,
// which is what makes this look like our bug rather than the OS's.
//
// Which of those it was, the desktop shell can tell for the elevated case, and
// the switch exists only on Windows 11 — so the text depends on both (see
// lib/elevatedWindowShare.ts).
async function windowCaptureBlocked(report: Awaited<ReturnType<typeof takeWindowShareReport>>): Promise<ShareStartError> {
  return new ShareStartError(await windowCaptureBlockedMessage(report));
}

// "The user dismissed the picker" and "this call no longer has a user gesture
// behind it" arrive as the same DOMException name, which is why the caller
// has to bring its own evidence (see activationLost in the display capture).
function isCancelLikeError(err: unknown): boolean {
  return (
    err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "AbortError")
  );
}

// The shapes a refusal for a missing/expired user gesture arrives in.
// NotAllowedError is what Chromium actually raises (and is indistinguishable
// by name from a dismissed picker, hence the activation check alongside it);
// InvalidStateError is what the spec calls for, so it is matched too rather
// than being left to surface as a wrong generic message on some future build.
function isActivationRefusal(err: unknown): boolean {
  return (
    isCancelLikeError(err) || (err instanceof DOMException && err.name === "InvalidStateError")
  );
}

// Whether this call still counts as "in response to a click". Absent in
// browsers without the User Activation API — reported as still-active there,
// so a missing API never invents a failure that isn't there.
function hasUserActivation(): boolean {
  const activation = typeof navigator !== "undefined" ? navigator.userActivation : undefined;
  return activation ? activation.isActive : true;
}

function hasDisplayCapture() {
  return typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getDisplayMedia);
}
function hasCameraCapture() {
  return typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

// Which physical camera to open. `exact` rather than `ideal` on purpose: an
// ignored deviceId would leave someone broadcasting a camera other than the
// one their picker shows as selected, and on a phone it would also defeat
// picking the rear lens.
//
// With nothing picked by hand, the *facing* preference decides (see
// mediaPreferences' CameraFacing) — which is what the phone's flip button
// sets. `ideal` there, not `exact`: a laptop with one webcam has no
// environment-facing camera at all, and an exact constraint would fail the
// capture outright rather than opening the only camera there is.
function cameraSourceConstraints(
  deviceId: string | null,
  facing: CameraFacing
): MediaTrackConstraints {
  return deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: facing } };
}

// A picked camera can simply be gone by the time it is opened — unplugged,
// or a deviceId stored in a previous session on a machine that no longer
// has it. Browsers report that as OverconstrainedError/NotFoundError, which
// start()'s catch would turn into "verifique as permissões do navegador" —
// a message about something that was never the problem. Retrying on the
// default camera keeps the transmission working; the choice itself is kept,
// so the next start tries it again once the device is back.
function isMissingDeviceError(err: unknown): boolean {
  const name = (err as { name?: string } | null | undefined)?.name;
  return name === "OverconstrainedError" || name === "NotFoundError";
}

async function captureCamera(
  video: MediaTrackConstraints,
  deviceId: string | null,
  facing: CameraFacing
): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { ...video, ...cameraSourceConstraints(deviceId, facing) },
    });
  } catch (err) {
    if (!deviceId || !isMissingDeviceError(err)) throw err;
    // The picked lens is gone. Falling back to the facing preference rather
    // than to nothing keeps a phone that was on its rear camera on the rear
    // camera, instead of quietly turning itself around.
    return navigator.mediaDevices.getUserMedia({
      video: { ...video, ...cameraSourceConstraints(null, facing) },
    });
  }
}

// Most mobile browsers (all of iOS Safari, most of Android Chrome) don't
// support getDisplayMedia at all, so screen capture from a website simply
// isn't possible there. Falling back to the device camera lets mobile users
// still broadcast something instead of just hitting an unsupported error.
//
// The Android *app* is the one exception: isAndroidScreenCaptureAvailable()
// is true there, and lib/androidScreenCapture.ts captures the screen through
// a native MediaProjection plugin instead of the (nonexistent) browser API —
// see that file's own comment for why the plugin bridge, not getDisplayMedia,
// is what "display" means on this one platform.
type ScreenShareMode = "display" | "camera" | "unsupported";

function getScreenShareMode(): ScreenShareMode {
  if (hasDisplayCapture() || isAndroidScreenCaptureAvailable()) return "display";
  if (hasCameraCapture()) return "camera";
  return "unsupported";
}
function getScreenShareModeServer(): ScreenShareMode {
  return "display";
}
function noopSubscribe() {
  return () => {};
}

export function useScreenShareMode() {
  return useSyncExternalStore(noopSubscribe, getScreenShareMode, getScreenShareModeServer);
}

export function useRoomMedia(room: string) {
  const t = useT();
  // Per-session connection-quality reports (see connectionTelemetry.ts).
  // Process-wide and idempotent, so mounting a second room is harmless.
  useEffect(() => {
    startConnectionTelemetry();
    // Cloudflare's TURN servers (see lib/iceServers.ts). Same shape: once per
    // tab, and a room is the first place a peer connection can be opened.
    ensureIceServers();
  }, []);
  // "Impedir conexões diretas": forces every peer connection this client
  // creates — sending or receiving, any channel — through the TURN relay
  // instead of negotiating a direct P2P path. Declared first because
  // useBroadcastChannel (screen/camera/mic below) needs it at construction
  // time. This is about hiding your own IP from whoever you connect to.
  // Seeded from localStorage like the other device-local preferences below.
  //
  // Pro Max only (feature "force_relay"). The stored switch is kept as it is,
  // but only counts while the account has the feature — so somebody whose plan
  // lapsed with it on stops relaying, and gets it back if they resubscribe.
  // While the account is still resolving, the stored switch is trusted: the
  // alternative is a paying subscriber opening their first connections
  // directly, leaking the IP this exists to hide, and a wrong "yes" only costs
  // one reconnect when the answer arrives (see the forceRelayIce effect).
  const { account, loading: resolvingAccount } = useAuth();
  const forceRelayAllowed = resolvingAccount || hasFeature("force_relay", account?.features ?? []);
  const [storedForceRelayIce, setForceRelayIceState] = useState(getStoredForceRelayIce);
  const forceRelayIce = storedForceRelayIce && forceRelayAllowed;
  useEffect(() => {
    setForceRelayAllowed(forceRelayAllowed);
  }, [forceRelayAllowed]);
  // Pro Ultra: connections relayed through TURN are not capped (see
  // lib/turnRoute.ts). Unlike force_relay, a resolving account is not trusted
  // here — the cap is the safe default.
  const relayCapExempt = hasFeature("uncapped_relay", account?.features ?? []);
  // Pro: any TURN at all (see lib/iceConfig's setTurnAllowed and the API's
  // GET /ice-servers). On a change — login, upgrade, lapse — ask the API
  // again, since what it answers depends on the account.
  const turnAllowed = hasFeature("dedicated_turn", account?.features ?? []);
  useEffect(() => {
    if (resolvingAccount) return;
    setTurnAllowed(turnAllowed);
    refreshIceServers();
  }, [turnAllowed, resolvingAccount]);
  // Experiment "stun-backup" (see lib/stunBackup): a second STUN server, for
  // every connection of the room. Counted for everyone in one.
  const stunBackup = useFeature(STUN_BACKUP_FEATURE, { track: true });
  useEffect(() => {
    setBackupStun(stunBackup.enabled);
  }, [stunBackup.enabled]);
  // Experiment "mic-turn-free": the relay for the microphone only, for an
  // account without the plan above. About 5.6% of pairs never connect without
  // TURN (measured on video, 2026-11-19); a voice relayed costs ~40 kbps, so
  // this is the cheap half of "TURN for everybody". Accounts only — the API
  // decides by account id, which a guest does not have. Counted for everyone
  // it could apply to: a signed-in account without TURN, in a room.
  const eligibleForAudioRelay = !resolvingAccount && Boolean(account) && !turnAllowed;
  const micTurnFree = useFeature(MIC_TURN_FREE_FEATURE, { track: eligibleForAudioRelay });
  useEffect(() => {
    if (resolvingAccount) return;
    setAudioRelayWanted(eligibleForAudioRelay && micTurnFree.enabled);
  }, [resolvingAccount, eligibleForAudioRelay, micTurnFree.enabled]);
  useEffect(() => {
    setRelayCapExempt(relayCapExempt);
  }, [relayCapExempt]);
  const toggleForceRelayIce = useCallback(() => {
    setForceRelayIceState((prev: boolean) => {
      const next = !prev;
      setStoredForceRelayIce(next);
      trackEvent(next ? "force_relay_ice_on" : "force_relay_ice_off");
      return next;
    });
  }, []);

  // "Entrar em transmissões automaticamente" — see mediaPreferences.ts and
  // useBroadcastChannel's autoJoin gate. Screen/camera only; mic always
  // auto-connects regardless of this.
  const [autoJoin, setAutoJoinState] = useState(getStoredAutoJoin);
  const toggleAutoJoin = useCallback(() => {
    setAutoJoinState((prev: boolean) => {
      const next = !prev;
      setStoredAutoJoin(next);
      trackEvent(next ? "auto_join_on" : "auto_join_off");
      return next;
    });
  }, []);

  // Each of the three dials is independent so the person can e.g. keep
  // 720p but drop bitrate, or keep quality but drop fps. Refs mirror the
  // state (same pattern as noiseSuppressionOnRef below) because capture()
  // only runs once per share start and would otherwise close over a stale
  // value from whatever render happened to create it.
  // Seeded from the last session (see lib/mediaPreferences). Lazy
  // initialisers rather than an effect: an effect would render the defaults
  // first and then correct them, which is a visible flicker in the picker and
  // — worse — a window in which a share started from the wrong preset.
  const [shareResolution, setShareResolutionState] = useState<ShareResolution>(() =>
    restoredSetting(getStoredShareResolution(), SHARE_RESOLUTION_OPTIONS, "1080p")
  );
  const [shareFps, setShareFpsState] = useState<ShareFps>(() =>
    restoredSetting(getStoredShareFps(), SHARE_FPS_OPTIONS, 30)
  );
  const [shareBitrate, setShareBitrateState] = useState<ShareBitrate>(() =>
    restoredSetting(getStoredShareBitrate(), SHARE_BITRATE_OPTIONS, "high")
  );
  // On by default. It no longer means "step quality down as the headcount
  // rises" — that guessed cost from a number of people while knowing nothing
  // about how large anyone renders the video. It now means "let each viewer
  // be served at the tier their own tile actually needs". Turning it off
  // forces the picked tier on everyone, which is what someone streaming to a
  // handful of fullscreen viewers may genuinely want.
  const [smartQualityEnabled, setSmartQualityEnabledState] = useState(getStoredSmartQuality);
  // What is being shared, which decides what gets given up first when something
  // runs short (see lib/sendAdaptation). "balanced" is the default: most shares
  // are neither pure text nor pure motion. Held apart from the person's own pick
  // so that the default can change without rewriting anyone's choice.
  const [pickedShareProfile, setPickedShareProfile] = useState<DegradationMode | null>(() => {
    const stored = getStoredShareProfile();
    return SHARE_PROFILE_OPTIONS.find((opt) => opt.value === stored)?.value ?? null;
  });

  // Experiment "sq-new-send" (see lib/classicSend): read all over the send path, so
  // decided here; the exposure is counted once a screen share runs.
  const newSendFeature = useFeature(NEW_SEND_FEATURE, { track: false });
  useEffect(() => {
    setClassicSend(!newSendFeature.enabled);
  }, [newSendFeature.enabled]);
  // Outside it, experiment "screen-codec" has its say (see lib/screenCodec).
  const screenCodecFeature = useFeature(SCREEN_CODEC_FEATURE, { track: false });
  useEffect(() => {
    setScreenCodecVariant(screenCodecFeature.variant);
  }, [screenCodecFeature.variant]);
  const shareProfile: DegradationMode =
    pickedShareProfile ?? (!newSendFeature.enabled && screenCodecFeature.variant === "text" ? "text" : "balanced");
  // The same for experiment "sq-h264-send" (see lib/h264Send).
  const h264SendFeature = useFeature(H264_SEND_FEATURE, { track: false });
  useEffect(() => {
    setH264Send(h264SendFeature.enabled);
  }, [h264SendFeature.enabled]);
  // And for the send path's repairs of 2026-11-25: experiments "sq-adapt-fix" (lib/adaptFix),
  // "sq-offcard-cap" (lib/offCardCap) and, for the GPU capture, "sq-key-pace" (lib/keyPace).
  const adaptFixFeature = useFeature(ADAPT_FIX_FEATURE, { track: false });
  useEffect(() => {
    setAdaptFix(adaptFixFeature.enabled);
  }, [adaptFixFeature.enabled]);
  const offCardCapFeature = useFeature(OFF_CARD_CAP_FEATURE, { track: false });
  useEffect(() => {
    setOffCardCap(offCardCapFeature.enabled);
  }, [offCardCapFeature.enabled]);
  // Experiment "elevated-window-share" (lib/elevatedWindowShare.ts): counted
  // from the first elevated window this person picks, the only moment it can
  // change anything.
  const elevatedWindowSeen = useSyncExternalStore(onElevatedWindowSeen, isElevatedWindowSeen, () => false);
  const elevatedWindowShareFeature = useFeature(ELEVATED_WINDOW_SHARE_FEATURE, { track: elevatedWindowSeen });
  useEffect(() => {
    setElevatedWindowShare(elevatedWindowShareFeature.enabled);
  }, [elevatedWindowShareFeature.enabled]);
  const keyPaceFeature = useFeature(KEY_PACE_FEATURE, { track: false });
  useEffect(() => {
    setKeyPace(keyPaceFeature.enabled);
  }, [keyPaceFeature.enabled]);
  // The ones of 2026-12-22: "sq-gpu-rate" (lib/gpuRate, the GPU capture), "sq-fast-start"
  // (lib/fastStart, every video we send) and "sq-steady-codec" (lib/sharpPace).
  const gpuRateFeature = useFeature(GPU_RATE_FEATURE, { track: false });
  useEffect(() => {
    setGpuRate(gpuRateFeature.enabled);
  }, [gpuRateFeature.enabled]);
  const fastStartFeature = useFeature(FAST_START_FEATURE, { track: false });
  useEffect(() => {
    setFastStart(fastStartFeature.enabled);
  }, [fastStartFeature.enabled]);
  const steadyCodecFeature = useFeature(STEADY_CODEC_FEATURE, { track: false });
  useEffect(() => {
    setSteadyCodec(steadyCodecFeature.enabled);
  }, [steadyCodecFeature.enabled]);
  // Experiment "sq-video-h264" (lib/videoH264): a moving picture leaves AV1 for the graphics card.
  const videoH264Feature = useFeature(VIDEO_H264_FEATURE, { track: false });
  useEffect(() => {
    setVideoH264(videoH264Feature.enabled);
  }, [videoH264Feature.enabled]);
  // Experiment "sq-drawn-size" (see lib/drawnSize): the viewer's side, read by every tile
  // when it reports its size; the exposure is counted once a share is being received.
  const drawnSizeFeature = useFeature(DRAWN_SIZE_FEATURE, { track: false });
  useEffect(() => {
    setDrawnSize(drawnSizeFeature.enabled);
  }, [drawnSizeFeature.enabled]);
  // Experiment "sq-av1-hw-only" (see lib/receiveCodecs): the viewer's side, read when
  // answering a share; the exposure is counted once one is being received.
  const av1HwOnlyFeature = useFeature(AV1_HW_ONLY_FEATURE, { track: false });
  useEffect(() => {
    setAv1HwOnly(av1HwOnlyFeature.enabled);
  }, [av1HwOnlyFeature.enabled]);
  // Experiment "stereo-audio" (see lib/opusStereo): read by every offer
  // that goes out, so decided here; exposure counted while sharing, below.
  const stereoAudioFeature = useFeature(STEREO_AUDIO_FEATURE, { track: false });
  useEffect(() => {
    setStereoAudioEnabled(stereoAudioFeature.enabled);
  }, [stereoAudioFeature.enabled]);
  // Experiment "share-own-audio-filter" (see lib/ownAudioFilter): read when
  // a screen share asks for system audio; exposure counted while sharing.
  const ownAudioFilterFeature = useFeature(OWN_AUDIO_FILTER_FEATURE, { track: false });
  useEffect(() => {
    setOwnAudioFilterEnabled(ownAudioFilterFeature.enabled);
  }, [ownAudioFilterFeature.enabled]);
  // Experiment "share-audio-fallback" (see lib/shareAudioFallback): read when
  // a screen share's system audio is refused; exposure counted while sharing.
  const shareAudioFallbackFeature = useFeature(SHARE_AUDIO_FALLBACK_FEATURE, { track: false });
  useEffect(() => {
    setShareAudioFallbackEnabled(shareAudioFallbackFeature.enabled);
  }, [shareAudioFallbackFeature.enabled]);

  const shareResolutionRef = useRef(shareResolution);
  const shareFpsRef = useRef(shareFps);
  // Whether the *next* share should carry system audio. A ref and not state,
  // and deliberately not stored: unlike every other dial here this one is
  // answered fresh each time, always starting unticked (see
  // MobileQualitySheet). Sharing what the phone is playing is a decision
  // about this moment — a setting that remembered "yes" would eventually
  // broadcast something nobody meant to share.
  //
  // Only the Android app reads it; every other platform gets its system
  // audio from getDisplayMedia or from the desktop helper instead.
  const shareSystemAudioRef = useRef(false);
  // Set when that was asked for and could not be delivered — an old Android,
  // a refused microphone permission, a device with no capture path. The
  // share itself is fine and running, so this is a notice rather than an
  // error, and it is what stops a ticked box from silently doing nothing.
  // Null while there is nothing to say; otherwise why, so the notice can
  // point somebody whose permission is blocked at the settings screen.
  // "refused": the browser could not start the system audio at all (a
  // driver that refuses the loopback), so the share went out video only.
  // "filtered": it went out with the filtered capture instead (see
  // lib/shareAudioFallback.ts), which leaves the browser's own sound out.
  const [systemAudioUnavailable, setSystemAudioUnavailable] = useState<
    SystemAudioUnavailableReason | "refused" | "filtered" | null
  >(null);
  // The share is running but its capture has never produced a picture (see
  // lib/shareFrameWatch.ts) — the room says so instead of a silent black tile.
  const [shareNoFrames, setShareNoFrames] = useState(false);
  const shareBitrateRef = useRef(shareBitrate);
  const smartQualityEnabledRef = useRef(smartQualityEnabled);

  const setShareResolution = useCallback((value: ShareResolution) => {
    shareResolutionRef.current = value;
    setShareResolutionState(value);
    setStoredShareResolution(value);
    trackEvent(`screen_share_resolution_${value}`);
  }, []);
  const setShareFps = useCallback((value: ShareFps) => {
    shareFpsRef.current = value;
    setShareFpsState(value);
    setStoredShareFps(value);
    trackEvent(`screen_share_fps_${value}`);
  }, []);
  const setShareSystemAudio = useCallback((value: boolean) => {
    shareSystemAudioRef.current = value;
    trackEvent(value ? "screen_share_system_audio_on" : "screen_share_system_audio_off");
  }, []);
  const setShareBitrate = useCallback((value: ShareBitrate) => {
    shareBitrateRef.current = value;
    setShareBitrateState(value);
    setStoredShareBitrate(value);
    trackEvent(`screen_share_bitrate_${value}`);
  }, []);
  const setSmartQualityEnabled = useCallback((value: boolean) => {
    smartQualityEnabledRef.current = value;
    setSmartQualityEnabledState(value);
    setStoredSmartQuality(value);
    trackEvent(value ? "smart_quality_on" : "smart_quality_off");
  }, []);
  const setShareProfile = useCallback((value: DegradationMode) => {
    setPickedShareProfile(value);
    setStoredShareProfile(value);
    // Above 30fps only makes sense once the encoder is allowed to give frame
    // rate some weight, which "text" alone does not — picking it while asking
    // for 60fps is exactly the combination that produces a stuttering share,
    // so nudge fps down with it. Deliberately not applied to "balanced":
    // holding a high frame rate is half of what that profile is for.
    if (value === "text" && shareFpsRef.current > 30) {
      shareFpsRef.current = 30;
      setShareFpsState(30);
      // Persisted as well: this path sets the state directly instead of going
      // through setShareFps, and without this the next visit would restore
      // the 60 that was just overruled while the picker showed 30.
      setStoredShareFps(30);
    }
    trackEvent(`screen_share_profile_${value}`);
  }, []);

  // Other peers in the room. Still surfaced (the UI shows it) but deliberately
  // not an input to quality:
  // headcount is a bad proxy for cost, and using it is what previously
  // forced a 1080p share down to the bottom of the ladder at 14 peers
  // regardless of whether anyone's link or CPU was actually under strain.
  const peerCount = useSyncExternalStore(signalingClient.subscribe, getPeerCount, getPeerCountServer);
  const peerCountRef = useRef(peerCount);
  useEffect(() => {
    peerCountRef.current = peerCount;
  }, [peerCount]);

  // The capture constraints plus the ceiling nobody is served above. Note
  // what is NOT here any more: peerCount. This object changing is what makes
  // useBroadcastChannel re-cap every sender, so keeping headcount out of it
  // means a person joining or leaving no longer perturbs anyone's quality at
  // all — the per-viewer requests handle that, and they only move the one
  // viewer whose tile actually changed.
  // What the telemetry reports as this share's dials — see
  // setTelemetryShareSettings for why not the stored values.
  useEffect(() => {
    setTelemetryShareSettings({
      resolution: shareResolution,
      fps: shareFps,
      bitrate: shareBitrate,
      profile: shareProfile,
    });
  }, [shareResolution, shareFps, shareBitrate, shareProfile]);

  const screenQualityPreset = useMemo<QualityPreset>(() => {
    const dims = RESOLUTION_DIMENSIONS[shareResolution];
    return {
      width: dims.width,
      height: dims.height,
      frameRate: shareFps,
      maxBitrateKbps: bitrateCeilingKbps(shareBitrate, !newSendFeature.enabled),
      ceilingTier: ceilingTierFor(shareResolution, shareFps),
      degradation: shareProfile,
      honorViewerRequests: smartQualityEnabled,
    };
  }, [shareResolution, shareFps, shareBitrate, smartQualityEnabled, shareProfile, newSendFeature.enabled]);

  // The camera runs the screen's resolution/fps/bitrate dials — those are what
  // the picker offers — but never its content profile. A camera is motion, and
  // saying otherwise is not a small mismatch: "text" hands the sender
  // degradationPreference "maintain-resolution" and puts VP9 ahead of H264 (see
  // peerQualityController and videoCodecPreferences), i.e. protect sharpness,
  // drop frames, and do it in software. The capture's own contentHint has
  // always been "motion" here, so the encoder was being told two opposite
  // things at once, and the one that won turned a webcam into a slideshow the
  // moment anything got tight.
  const cameraQualityPreset = useMemo<QualityPreset>(
    () => ({ ...screenQualityPreset, degradation: "motion" }),
    [screenQualityPreset]
  );

  // The camera the two camera-capturing paths below open: the camera
  // channel, and the screen channel's mobile fallback (a phone has no
  // getDisplayMedia, so "compartilhar tela" captures the camera there).
  // Same "ref mirrors state, for the capture closure" pattern as the mic's
  // device below — useBroadcastChannel calls capture once per start, so a
  // captured `const` would go stale the moment someone switches camera.
  const cameraDeviceIdRef = useRef<string | null>(getStoredCameraDeviceId());
  const [cameraDeviceId, setCameraDeviceIdState] = useState<string | null>(() =>
    getStoredCameraDeviceId()
  );
  // Which way the camera points when no specific lens is picked — the phone's
  // flip button (see setCameraFacing below). Same ref-mirrors-state pattern
  // and for the same reason: the capture closure runs once per start and
  // would otherwise hold whichever value was current when it was created.
  const cameraFacingRef = useRef<CameraFacing>(getStoredCameraFacing());
  const [cameraFacing, setCameraFacingState] = useState<CameraFacing>(() =>
    getStoredCameraFacing()
  );

  // The GPU capture experiment (see lib/nativeVideoCapture.ts): the desktop
  // app's helper takes over from Chromium's capture once the picker has been
  // answered. Only where the helper shipped, so nobody else is counted in the
  // experiment; the probe runs early so the share does not wait on it.
  //
  // Three sides besides control (see NATIVE_VIDEO_VARIANTS): always on, and a
  // switch in the quality panel that starts off or on. A variant with any
  // other name counts as "always on".
  const nativeVideoBridge = useMemo(() => hasNativeVideoBridge(), []);
  const nativeVideoFeature = useFeature(NATIVE_VIDEO_FEATURE, { track: nativeVideoBridge });
  const nativeVideoVariant = nativeVideoBridge ? nativeVideoFeature.variant : null;
  const nativeVideoHasOption =
    nativeVideoVariant === NATIVE_VIDEO_VARIANTS.optIn || nativeVideoVariant === NATIVE_VIDEO_VARIANTS.optOut;
  const [storedNativeVideo, setStoredNativeVideoState] = useState(getStoredNativeVideo);
  /** The switch's state, or null where this person is not offered one. */
  const nativeVideoOption = nativeVideoHasOption
    ? storedNativeVideo ?? nativeVideoVariant === NATIVE_VIDEO_VARIANTS.optOut
    : null;
  const nativeVideoWanted =
    nativeVideoVariant !== null && (nativeVideoHasOption ? nativeVideoOption === true : true);
  const setNativeVideoOption = useCallback((value: boolean) => {
    setStoredNativeVideoState(value);
    setStoredNativeVideo(value);
    trackFeatureEvent(value ? SCREEN_SHARE_STATS.nativeOptIn : SCREEN_SHARE_STATS.nativeOptOut);
  }, []);
  // How a whole screen is captured, chosen in the same card. Offered to
  // everyone on a side of the experiment, the switch or not; null elsewhere.
  const [storedNativeVideoMethod, setStoredNativeVideoMethodState] = useState(getStoredNativeVideoMethod);
  const nativeVideoMethod: NativeVideoMethod | null = nativeVideoVariant !== null ? storedNativeVideoMethod : null;
  const nativeVideoMethodRef = useRef(storedNativeVideoMethod);
  const setNativeVideoMethod = useCallback((value: NativeVideoMethod) => {
    nativeVideoMethodRef.current = value;
    setStoredNativeVideoMethodState(value);
    setStoredNativeVideoMethod(value);
    trackFeatureEvent(value === "wgc" ? SCREEN_SHARE_STATS.nativeMethodWgc : SCREEN_SHARE_STATS.nativeMethodDuplication);
  }, []);
  // Keeping chosen applications out of the picture of a share — the picker's
  // "não mostrar estas janelas" panel. Its own rollout, tracked where the
  // control can actually appear: the panel is drawn by the desktop app's
  // picker, and only when the helper is going to capture the share, so
  // counting anybody else as exposed to it would be counting people who were
  // never shown anything.
  const hiddenWindowsFeature = useFeature(HIDDEN_WINDOWS_FEATURE, {
    track: nativeVideoBridge && nativeVideoWanted,
  });
  const hiddenWindowsOn = nativeVideoBridge && nativeVideoWanted && hiddenWindowsFeature.enabled;

  // "A transmissão por GPU ficou melhor?", asked once after a long one (see
  // lib/gpuShareSurvey.ts). Tracked where it can actually be shown — only
  // somebody capturing on the GPU is ever asked — so the exposure count is
  // the people who could see it rather than everybody in a room.
  const gpuSurveyFeature = useFeature(GPU_SURVEY_FEATURE, {
    track: nativeVideoBridge && nativeVideoWanted,
  });
  const gpuSurveyOn = nativeVideoBridge && gpuSurveyFeature.enabled;

  // "Tela preta": a capture that never produces a frame (see
  // lib/shareFrameWatch.ts). Exposure is counted from the first share
  // attempted on this page — that is where the check runs, and counting
  // everybody who merely opened a room would drown the few it is about.
  // Control measures only; "on" also tries the GPU helper and warns.
  const [shareAttempted, setShareAttempted] = useState(false);
  const noFramesFeature = useFeature(SHARE_NO_FRAMES_FEATURE, { track: shareAttempted });
  const noFramesRef = useRef({ group: noFramesFeature.group, on: noFramesFeature.enabled });
  useEffect(() => {
    noFramesRef.current = { group: noFramesFeature.group, on: noFramesFeature.enabled };
  }, [noFramesFeature.group, noFramesFeature.enabled]);

  const nativeVideoWantedRef = useRef(false);
  useEffect(() => {
    nativeVideoWantedRef.current = nativeVideoWanted;
    if (nativeVideoWanted) void probeNativeVideo();
  }, [nativeVideoWanted]);
  // The shell decides what the picker offers, and it has to know before the
  // picker opens — which is before any of this has been asked for.
  useEffect(() => {
    setNativeVideoIntent(hiddenWindowsOn);
  }, [hiddenWindowsOn]);

  // Swaps Chromium's video track for the helper's when the experiment is on
  // and the helper starts; the share is otherwise returned as it was, so
  // every failure here is a share that works the ordinary way.
  //
  // What the running share was started with, as far as settings that only a
  // restart applies are concerned — compared below to offer one.
  const [screenStartConfig, setScreenStartConfig] = useState<ScreenStartConfig | null>(null);
  //
  // `rescueMethod` is the no-frames rescue (see guardFirstFrame below): the
  // helper is tried with that method whether or not this person is in the GPU
  // experiment, and it does not count as the experiment's start or fallback.
  const withNativeVideo = useCallback(async (stream: MediaStream, rescueMethod?: NativeVideoMethod): Promise<MediaStream> => {
    // While the browser's track is still on it: the helper's stand-in says
    // nothing about what was captured (see lib/roomDeclutter).
    noteShareSurface(stream);
    const config: ScreenStartConfig = {
      native: nativeVideoWantedRef.current,
      method: nativeVideoMethodRef.current,
      usedNative: false,
      resolution: shareResolutionRef.current,
      fps: shareFpsRef.current,
    };
    if (nativeVideoBridge && !rescueMethod) setScreenStartConfig(config);
    if (!nativeVideoWantedRef.current && !rescueMethod) return stream;
    const dims = RESOLUTION_DIMENSIONS[shareResolutionRef.current];
    const options: NativeVideoOptions = {
      maxWidth: dims.width,
      maxHeight: dims.height,
      // Held to what any tier sends, like every other capture (see
      // captureConstraints): the helper encodes every frame it captures.
      fps: Math.min(shareFpsRef.current, MAX_TIER_FPS),
      bitrateKbps: bitrateCeilingKbps(shareBitrateRef.current, isClassicSend()),
      captureMethod: rescueMethod ?? nativeVideoMethodRef.current,
    };
    const { source: native, failure, hidden } = await startNativeVideo(options, { rescue: Boolean(rescueMethod) });
    if (!native) {
      if (rescueMethod) return stream;
      // Null failure: not tried at all (turned off for this session after an
      // earlier failure), which is not a new fallback to count.
      if (failure !== null) {
        trackFeatureEvent(SCREEN_SHARE_STATS.nativeFallback);
        if (failure === "no-frames") trackFeatureEvent(SCREEN_SHARE_STATS.nativeNoFrames);
      }
      return stream;
    }
    for (const track of stream.getVideoTracks()) {
      stream.removeTrack(track);
      track.stop();
    }
    stream.addTrack(native.track);
    if (rescueMethod) {
      // The share is on the helper now, so the settings only it reads at
      // start (resolution, fps) need a restart to change, as usual.
      setScreenStartConfig((current) => ({ ...(current ?? config), usedNative: true }));
      return stream;
    }
    setScreenStartConfig({ ...config, usedNative: true });
    // Armed here rather than in the survey module's own timer: this is the
    // one place that knows the share is on the GPU *and* what it was set to,
    // which is the context the answers are read next to.
    noteGpuShareStarted(gpuSurveyOn, {
      encoder: native.encoder,
      method: nativeVideoMethodRef.current,
      resolution: `${dims.width}x${dims.height}`,
      fps: shareFpsRef.current,
    });
    // The picker collected these in the shell, which has no way to reach the
    // statistics; they come back with the start result instead. "Opened the
    // panel" and "went through with it" are counted apart on purpose — the
    // gap between them is the difference between a feature nobody wants and
    // one nobody can find.
    if (hidden?.panelOpened) trackFeatureEvent(HIDDEN_WINDOWS_EVENTS.open);
    if (hidden && hidden.count > 0) {
      trackFeatureEvent(HIDDEN_WINDOWS_EVENTS.share, { value: hidden.count });
    }
    trackFeatureEvent(SCREEN_SHARE_STATS.nativeStart);
    trackEvent("screen_share_native_video", { encoder: native.encoder.slice(0, 60) });
    return stream;
  }, [nativeVideoBridge, gpuSurveyOn]);

  // The last step of every desktop share: makes sure the capture is producing
  // a picture at all (see lib/shareFrameWatch.ts). The ordinary share is
  // returned untouched the moment its first frame arrives — tens of
  // milliseconds — so this only ever waits on a capture that is broken.
  //
  // When it is: the GPU helper gets one try with the method that was *not*
  // just used (Chromium's capture of a screen is DXGI, so Windows Graphics
  // Capture; or the other one of the helper's, when the helper was already
  // tried and fell back). If that does not produce frames either, the share
  // goes on as it is and the room says why the picture is black.
  const guardFirstFrame = useCallback(
    async (stream: MediaStream): Promise<MediaStream> => {
      setShareNoFrames(false);
      setShareAttempted(true);
      const track = stream.getVideoTracks()[0];
      // The helper watches its own first frame and falls back without one.
      if (!track || nativeVideoSourceFor(track)) return stream;
      const { group, on } = noFramesRef.current;
      if (group === null) return stream;
      const surface = (track.getSettings() as { displaySurface?: string }).displaySurface;
      const report = () => {
        trackFeatureEvent(SHARE_NO_FRAMES_EVENTS.noFrames);
        trackFeatureEvent(
          surface === "window" ? SHARE_NO_FRAMES_EVENTS.noFramesWindow : SHARE_NO_FRAMES_EVENTS.noFramesScreen
        );
      };
      // Frames that turn up after all — a minimized window restored, a driver
      // that took its time — take the warning away and count as a false alarm.
      const watchLate = () => {
        void waitForFirstFrame(track, LATE_FRAME_WAIT_MS).then((got) => {
          if (!got) return;
          trackFeatureEvent(SHARE_NO_FRAMES_EVENTS.late);
          setShareNoFrames(false);
        });
      };
      if (!on) {
        // Control: the same measurement, off the share's critical path, and
        // nothing else.
        void waitForFirstFrame(track, FIRST_FRAME_WAIT_MS).then((got) => {
          if (got !== false || track.readyState === "ended") return;
          report();
          watchLate();
        });
        return stream;
      }
      const got = await waitForFirstFrame(track, FIRST_FRAME_WAIT_MS);
      if (got !== false || track.readyState === "ended") return stream;
      report();
      if (nativeVideoBridge) {
        const triedMethod = nativeVideoWantedRef.current ? nativeVideoMethodRef.current : null;
        const rescued = await withNativeVideo(stream, triedMethod === "wgc" ? "duplication" : "wgc");
        if (nativeVideoSourceFor(rescued.getVideoTracks()[0])) {
          trackFeatureEvent(SHARE_NO_FRAMES_EVENTS.rescued);
          return rescued;
        }
      }
      trackFeatureEvent(SHARE_NO_FRAMES_EVENTS.failed);
      setShareNoFrames(true);
      watchLate();
      return stream;
    },
    [nativeVideoBridge, withNativeVideo]
  );

  const screen = useBroadcastChannel(
    "screen",
    room,
    async (source) => {
      // Capture at the full picked resolution regardless of room size. The
      // per-viewer tiers downscale each *sender* independently (see
      // peerQualityController), so capturing small would only put a hard
      // ceiling on the one or two people actually watching fullscreen while
      // saving nothing for the many watching in a grid.
      const videoConstraints = captureConstraints(shareResolutionRef.current, shareFpsRef.current, false);
      const displayConstraints = captureConstraints(shareResolutionRef.current, shareFpsRef.current, true);
      if (source === "camera") {
        return captureCamera(videoConstraints, cameraDeviceIdRef.current, cameraFacingRef.current);
      }
      // The Android app: a real screen capture, just not through
      // getDisplayMedia (which does not exist there — see
      // lib/androidScreenCapture.ts). No system-audio exclusion, no retry
      // path below — the native capture is video-only from the start, the
      // same degraded shape a browser without loopback audio already hands
      // back here.
      if (isAndroidScreenCaptureAvailable()) {
        // Cleared per attempt rather than on stop: the notice belongs to one
        // share, and leaving the previous one's up while a new share starts
        // would be saying something untrue about the share in front of you.
        setSystemAudioUnavailable(null);
        const dims = RESOLUTION_DIMENSIONS[shareResolutionRef.current];
        return captureAndroidScreen({
          width: dims.width,
          height: dims.height,
          fps: shareFpsRef.current,
          systemAudio: shareSystemAudioRef.current,
          onSystemAudioUnavailable: setSystemAudioUnavailable,
        });
      }
      // No fallback to the camera here — on browsers without getDisplayMedia
      // (most mobile ones) this throws synchronously, which start() below
      // turns into a visible error instead of silently switching sources.
      // Explicit false on the mic-oriented processing constraints: left
      // unset, Chrome runs tab/system audio through the same APM pipeline
      // as a microphone (echo cancellation, noise suppression, AGC), which
      // mangles music/game audio into something that sounds noise-gated.
      // Screen/tab audio isn't a voice call, so it should pass through
      // unprocessed — stereo, uncompressed dynamic range.
      // Every attempt starts with no notice: one left from the previous
      // share would be saying something untrue about this one.
      setSystemAudioUnavailable(null);
      // Experiment "share-audio-fallback": this browser already learned that
      // only the filtered capture works here (see lib/shareAudioFallback.ts).
      const rememberedFiltered = filteredAudioRemembered();
      const audioConstraints: MediaTrackConstraints & { restrictOwnAudio?: boolean } = {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        // Experiment "share-own-audio-filter": leave the room's own voices
        // out of the system audio (see lib/ownAudioFilter.ts).
        ...ownAudioConstraints(),
        ...(rememberedFiltered ? { restrictOwnAudio: true } : {}),
      };
      const askedFiltered = audioConstraints.restrictOwnAudio === true;
      if (rememberedFiltered) countShareAudioFallback(SHARE_AUDIO_FALLBACK_EVENTS.remembered);
      // In the desktop app on Windows 11, the system audio comes from
      // somewhere else entirely: a native helper capturing the mix with
      // GoLive's own process tree excluded, so the share does not carry the
      // room's voices — or the audio of a share being watched — back to the
      // room. See lib/desktopSystemAudio.ts.
      //
      // Started before getDisplayMedia and not after, because a capture
      // already running is how the shell knows to withhold its own loopback
      // track from this request. Null everywhere else (every browser, macOS,
      // Linux, Windows 10), and the line below then asks for system audio
      // the way it always did.
      const excluded = await startExcludedSystemAudio();
      // Everything above ran between the click and this call, and
      // getDisplayMedia needs that click's transient activation to still be
      // valid. When it isn't, Chromium rejects with NotAllowedError — the
      // same name it uses for "the user dismissed the picker", which start()
      // below deliberately swallows. Checking here is what tells the two
      // apart, so a share that failed for this reason says so instead of
      // looking like nothing happened at all.
      const activationLost = !hasUserActivation();
      // Set when the request with system audio was refused and retried
      // without it, so that share is not also counted as one that asked.
      let audioRetried = false;
      const capture = navigator.mediaDevices
        .getDisplayMedia({
          video: displayConstraints,
          audio: excluded ? false : audioConstraints,
        })
        .then((stream) => {
          // Read even when nothing is done with it: it is what counts the
          // monitor offered (and taken) in place of an elevated window.
          void takeWindowShareReport();
          return stream;
        })
        .catch(async (err) => {
          // What the shell learned about the window, if it was one — read on
          // every outcome, so it never lingers into the next share.
          const report = await takeWindowShareReport();
          // Requesting system audio can fail for reasons that have nothing
          // to do with the user's choice in the picker: no default loopback
          // device, a driver/backend conflict, an OS that doesn't expose
          // one at all. Chrome/Edge surface that as NotReadableError for
          // the whole call — video capture would have worked fine on its
          // own, but getDisplayMedia doesn't offer a partial result, so
          // without this retry the entire share fails with a message that
          // tells the user to "check browser permissions" when permissions
          // were never the problem. Retrying video-only turns that into a
          // share that still works, just without system audio — same
          // outcome as Firefox, which silently drops the audio track
          // instead of erroring (bugzilla.mozilla.org/show_bug.cgi?id=1541425).
          // NotAllowedError/AbortError (the user cancelling the picker
          // outright) are deliberately not retried here — start()'s catch
          // treats those as a silent cancel, and retrying would just pop
          // the picker again right after they dismissed it.
          //
          // Only when it is the *audio* that failed, though. The same error
          // name also covers the video not starting ("Could not start video
          // source"), and there a video-only retry is the identical request
          // failing the identical way — after putting the picker on screen a
          // second time, since every getDisplayMedia is a new pick.
          if (isVideoSourceFailure(err)) throw await windowCaptureBlocked(report);
          if (err instanceof DOMException && err.name === "NotReadableError") {
            if (!excluded) reportShareAudioRefused();
            audioRetried = true;
            // The remembered filtered capture stopped working too (driver
            // changed, headset unplugged): forget it, the next share asks
            // for the full mix again.
            if (rememberedFiltered) rememberFilteredAudio(false);
            return (async () => {
              // Experiment "share-audio-fallback": before giving up on sound,
              // ask for the filtered capture, which Chromium takes through a
              // different Windows path than the default output's loopback
              // (see lib/shareAudioFallback.ts). In a browser this opens the
              // picker once more; the next share remembers and skips this.
              if (!excluded && shouldRetryFiltered(askedFiltered)) {
                countShareAudioFallback(SHARE_AUDIO_FALLBACK_EVENTS.retry);
                await getDesktopBridge()?.useSavedShareSource?.();
                try {
                  const filtered = await navigator.mediaDevices.getDisplayMedia({
                    video: displayConstraints,
                    audio: { ...audioConstraints, restrictOwnAudio: true } as MediaTrackConstraints,
                  });
                  void takeWindowShareReport();
                  if (filtered.getAudioTracks().length > 0) {
                    countShareAudioFallback(SHARE_AUDIO_FALLBACK_EVENTS.ok);
                    rememberFilteredAudio(true);
                    setSystemAudioUnavailable("filtered");
                  }
                  return filtered;
                } catch (filteredErr) {
                  const filteredReport = await takeWindowShareReport();
                  if (isVideoSourceFailure(filteredErr)) throw await windowCaptureBlocked(filteredReport);
                  // Anything but the same refusal (the picker cancelled) ends here.
                  if (!(filteredErr instanceof DOMException && filteredErr.name === "NotReadableError")) {
                    throw filteredErr;
                  }
                  countShareAudioFallback(SHARE_AUDIO_FALLBACK_EVENTS.fail);
                }
              }
              // In the desktop app the retry would otherwise open the picker
              // again, for a choice the person made a second ago. The shell
              // saved that choice on the way out (see its display-media
              // handler), so this reuses it without asking.
              await getDesktopBridge()?.useSavedShareSource?.();
              let retried: MediaStream;
              try {
                retried = await navigator.mediaDevices.getDisplayMedia({
                  video: displayConstraints,
                  audio: false,
                });
              } catch (retryErr) {
                const retryReport = await takeWindowShareReport();
                if (isVideoSourceFailure(retryErr)) throw await windowCaptureBlocked(retryReport);
                throw retryErr;
              }
              void takeWindowShareReport();
              // The share works, but silent: say so, instead of leaving the
              // person to find out from the room that nobody hears anything.
              setSystemAudioUnavailable("refused");
              return retried;
            })();
          }
          if (activationLost && isActivationRefusal(err)) {
            throw new ShareStartError(
              t("useRoomMedia.preparingTheSystemAudioTookToo")
            );
          }
          throw err;
        });

      if (!excluded) {
        const stream = await capture;
        // A refused request was retried video-only and already reported as
        // such; this is the share that asked for system audio and got an
        // answer (see lib/ownAudioFilter.ts).
        if (!audioRetried) reportShareAudio(stream);
        return guardFirstFrame(await withNativeVideo(stream));
      }

      // The picker is still open at this point, and it is the one place the
      // share can still be called off. A cancelled picker rejects here, and
      // the helper started above would otherwise keep an OS audio capture
      // running with nothing at the other end of it.
      let stream: MediaStream;
      try {
        stream = await capture;
      } catch (err) {
        excluded.stop();
        throw err;
      }
      // From here on the track is an ordinary member of the stream: the
      // share's teardown stops every track it finds without caring where
      // they came from, and this one's stop() takes the helper with it (see
      // desktopSystemAudio.ts).
      stream.addTrack(excluded.track);
      return guardFirstFrame(await withNativeVideo(stream));
    },
    () => hasDisplayCapture() || isAndroidScreenCaptureAvailable() || hasCameraCapture(),
    t("useRoomMedia.yourBrowserSupportsNeitherScreenSharing"),
    t("useRoomMedia.couldNotStartSharingCheckThe"),
    forceRelayIce,
    autoJoin,
    screenQualityPreset
  );

  // Settings changed since the screen share started that only take effect on
  // a new one: the GPU capture switch and its method, and — for a share the
  // helper is capturing, which reads them once at start — resolution and fps.
  const screenRestartNeeded =
    screen.active &&
    screen.source !== "camera" &&
    screenStartConfig !== null &&
    (screenStartConfig.native !== nativeVideoWanted ||
      (screenStartConfig.native && screenStartConfig.method !== storedNativeVideoMethod) ||
      (screenStartConfig.usedNative &&
        (screenStartConfig.resolution !== shareResolution || screenStartConfig.fps !== shareFps)));

  // Stops the screen share and starts it again on the same surface, without
  // the picker (the shell remembers what was chosen). Has to run from a click:
  // getDisplayMedia still needs the gesture.
  const restartScreenShare = useCallback(async () => {
    if (!screen.active) return;
    const source = screen.source;
    screen.stop();
    // Counted as what it is (manualRestart), not as a share restarted out of
    // dissatisfaction (screen_share_restart).
    lastScreenShareEndedAt = 0;
    lastShareEnd = null;
    await getDesktopBridge()?.useSavedShareSource?.();
    trackFeatureEvent(SCREEN_SHARE_STATS.manualRestart);
    screen.start(source);
  }, [screen]);

  // Front and rear at once in the Android app (see lib/androidDualCamera.ts):
  // while set, *both* camera channels are fed by the native plugin, because
  // the WebView cannot hold one lens while the plugin opens the other. Null
  // the rest of the time — one camera is always the WebView's.
  const nativeDualRef = useRef<AndroidDualCamera | null>(null);
  // What the camera should be drawn with (see wantedCameraEffects below),
  // read by the capture when the camera (re)opens.
  const cameraEffectsRef = useRef<CameraEffectSettings | null>(null);
  // "Celular como câmera" (see lib/phoneCamera): whether the experiment's
  // switch is on, and whether the running camera is the phone's.
  const phoneCameraModeRef = useRef(false);
  const cameraFromPhoneRef = useRef(false);
  // The same, as state: announced to the server so the admin panel can
  // filter on it. A swap between webcam and phone keeps camera.active as it
  // was, so the ref alone would never re-announce.
  const [cameraFromPhone, setCameraFromPhone] = useState(false);
  // The "phone not connected" screen (lib/phoneCameraPlaceholder): whether a
  // capture showing it should also ask the phone (not when the phone itself
  // just stopped — it would get a request it did not want), what asks it
  // (set below, once the channel exists), and whether the screen was shown
  // since the phone was last live (counted when the phone comes back).
  const askPhoneCameraRef = useRef(true);
  const awaitPhoneCameraRef = useRef<() => void>(() => {});
  const phonePlaceholderShownRef = useRef(false);

  const camera = useBroadcastChannel(
    "camera",
    room,
    async () => {
      const native = nativeDualRef.current;
      if (native) {
        const main = cameraFacingRef.current === "environment" ? native.back : native.front;
        return new MediaStream(main.getVideoTracks());
      }
      // A phone chosen as the camera: its video instead of a webcam's. A
      // clone, because the channel's teardown stops every track it holds,
      // and this one must not end the connection to the phone with it.
      if (phoneCameraModeRef.current && getPhoneCameraState().source) {
        cameraFromPhoneRef.current = true;
        setCameraFromPhone(true);
        setPhoneCameraInUse(true);
        // Not coming in (page closed, phone offline, never paired here): the
        // camera comes on anyway, as a black screen saying so and how to fix
        // it. The phone is asked for meanwhile, and its video is swapped in
        // over the screen once it connects (see awaitPhoneCamera).
        if (!phoneCameraLive()) {
          if (askPhoneCameraRef.current) awaitPhoneCameraRef.current();
          trackFeatureEvent(PHONE_CAMERA_EVENTS.offlineScreen);
          phonePlaceholderShownRef.current = true;
          return new MediaStream([
            createPhoneCameraPlaceholder({
              title: t("useRoomMedia.phoneCameraOfflineTitle"),
              description: t("useRoomMedia.phoneCameraOfflineDescription"),
              stepsTitle: t("useRoomMedia.phoneCameraOfflineStepsTitle"),
              steps: [
                t("useRoomMedia.phoneCameraOfflineStep1"),
                t("useRoomMedia.phoneCameraOfflineStep2"),
                t("useRoomMedia.phoneCameraOfflineStep3"),
                t("useRoomMedia.phoneCameraOfflineStep4"),
              ],
            }),
          ]);
        }
        const remote = await acquirePhoneCamera();
        if (phonePlaceholderShownRef.current) {
          phonePlaceholderShownRef.current = false;
          trackFeatureEvent(PHONE_CAMERA_EVENTS.reconnected);
        }
        const clone = remote.clone();
        // Effects not loaded yet: the plain camera now, swapped over once they
        // are (the effect below) instead of a picture frozen while they load.
        if (!cameraEffectsRef.current || !cameraEffectsPrepared()) return new MediaStream([clone]);
        try {
          return new MediaStream([await createCameraEffectsTrack(clone)]);
        } catch {
          return new MediaStream([clone]);
        }
      }
      cameraFromPhoneRef.current = false;
      setCameraFromPhone(false);
      setPhoneCameraInUse(false);
      // Capture at the full picked resolution regardless of room size. The
      // per-viewer tiers downscale each *sender* independently (see
      // peerQualityController), so capturing small would only put a hard
      // ceiling on the one or two people actually watching fullscreen while
      // saving nothing for the many watching in a grid.
      const stream = await captureCamera(
        captureConstraints(shareResolutionRef.current, shareFpsRef.current, false),
        cameraDeviceIdRef.current,
        cameraFacingRef.current
      );
      // "Efeitos de câmera": only when something is picked, so a camera with
      // no effect is the plain capture, exactly as before.
      // Not loaded yet: see the phone's case above.
      const raw = stream.getVideoTracks()[0];
      if (!cameraEffectsRef.current || !raw || !cameraEffectsPrepared()) return stream;
      try {
        return new MediaStream([await createCameraEffectsTrack(raw)]);
      } catch {
        return stream;
      }
    },
    () => hasCameraCapture(),
    t("useRoomMedia.yourBrowserDoesNotSupportA"),
    t("useRoomMedia.couldNotStartTheCameraCheck"),
    forceRelayIce,
    autoJoin,
    cameraQualityPreset
  );

  // Front and rear at once: "camera2" opens the lens facing the other way from
  // the one "camera" is on. Whether a phone allows two cameras open at the
  // same time is up to the phone — many (every iPhone, plenty of Androids)
  // pause or end the first one the moment the second opens, without an error.
  // So after opening it we watch the first camera for a moment, and if it went
  // quiet we close the second and say so, instead of leaving a frozen tile.
  // False once this device has shown it cannot do it (see the capture below).
  const [dualCameraSupported, setDualCameraSupported] = useState(() => !isDualCameraUnsupported());
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraStartRef = useRef<() => void>(() => {});
  const cameraRef = useRef(camera);
  useEffect(() => {
    cameraStreamRef.current = camera.localStream;
    cameraStartRef.current = () => void camera.start();
    cameraRef.current = camera;
  });
  // Where the app can do it natively, and whether it can: null off the
  // Android app (the browser path applies), otherwise the plugin's answer. A
  // phone that says no never sees the button.
  const [nativeDualSupported, setNativeDualSupported] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void androidDualCameraSupport().then((support) => {
      if (cancelled || !support) return;
      setNativeDualSupported(support.supported);
      // A "no" remembered from the browser path (NotReadableError) is about
      // the WebView, not the phone — the plugin's yes overrides it.
      if (support.supported) {
        clearDualCameraUnsupported();
        setDualCameraSupported(true);
      }
      if (!support.supported) {
        trackEvent("dual_camera_error", { reason: `native: ${support.reason ?? "unsupported"}` });
        markDualCameraUnsupported();
        setDualCameraSupported(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const [nativeDualError, setNativeDualError] = useState<string | null>(null);
  // Runs whenever the second camera stops (its onStopped). With the plugin
  // feeding both, the plugin is closed and the main camera, if still on,
  // starts again on the WebView — a moment's blip for the room, the price of
  // the WebView not being able to share a lens with the plugin.
  const revertNativeDualRef = useRef<() => void>(() => {});
  useEffect(() => {
    revertNativeDualRef.current = () => {
      const native = nativeDualRef.current;
      if (!native) return;
      nativeDualRef.current = null;
      const main = cameraRef.current;
      const wasOn = main.active;
      if (wasOn) main.stop();
      native.stop();
      if (wasOn) void main.start();
    };
  });
  const camera2 = useBroadcastChannel(
    "camera2",
    room,
    async () => {
      const native = nativeDualRef.current;
      if (native) {
        const other = cameraFacingRef.current === "environment" ? native.front : native.back;
        return new MediaStream(other.getVideoTracks());
      }
      const mainTrack = cameraStreamRef.current?.getVideoTracks()[0];
      if (!mainTrack) throw new ShareStartError(t("useRoomMedia.dualCameraNeedsCamera"));
      const mainFacing = mainTrack.getSettings().facingMode ?? cameraFacingRef.current;
      const other: CameraFacing = mainFacing === "environment" ? "user" : "environment";
      const video = captureConstraints(shareResolutionRef.current, shareFpsRef.current, false);
      // What went wrong, as the browser said it, so the message tells a real
      // limit apart from something fixable — and so the numbers do too.
      // Every path into this is the device itself saying no (a permission
      // refusal or a cancelled prompt is rethrown before it), so it is not
      // offered on this device again.
      const fail = (reason: string): never => {
        trackEvent("dual_camera_error", { reason: reason.slice(0, 120) });
        markDualCameraUnsupported();
        setDualCameraSupported(false);
        throw new ShareStartError(`${t("useRoomMedia.dualCameraUnsupported")} (${reason})`);
      };
      const describe = (err: unknown) =>
        err instanceof DOMException || err instanceof Error
          ? `${err.name}${err.message ? `: ${err.message}` : ""}`
          : String(err);
      let stream: MediaStream | null = null;
      let firstError: unknown = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { ...video, facingMode: { exact: other } },
        });
      } catch (err) {
        firstError = err;
      }
      // A phone that does not say which way its lenses face refuses the
      // `exact` facing outright (OverconstrainedError). Any other lens, picked
      // by id, is the same thing asked differently.
      if (!stream) {
        const mainDeviceId = mainTrack.getSettings().deviceId;
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        const others = devices.filter((d) => d.kind === "videoinput" && d.deviceId && d.deviceId !== mainDeviceId);
        for (const device of others) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { ...video, deviceId: { exact: device.deviceId } },
            });
            break;
          } catch (err) {
            firstError ??= err;
          }
        }
        if (!stream) {
          // Permission refused or prompt dismissed: the person's answer, not
          // the device's, so it is not remembered as "unsupported".
          if (firstError && isCancelLikeError(firstError)) throw firstError;
          fail(others.length === 0 && !firstError ? "no second camera found" : describe(firstError));
        }
      }
      const opened = stream as MediaStream;
      await new Promise((resolve) => setTimeout(resolve, 1200));
      if (mainTrack.readyState === "ended" || mainTrack.muted) {
        const ended = mainTrack.readyState === "ended";
        opened.getTracks().forEach((track) => track.stop());
        // The phone took the first camera away to open this one: give it back.
        if (ended) cameraStartRef.current();
        fail(ended ? "the first camera was closed by the system" : "the first camera was paused by the system");
      }
      return opened;
    },
    () => hasCameraCapture(),
    t("useRoomMedia.yourBrowserDoesNotSupportA"),
    t("useRoomMedia.couldNotStartTheCameraCheck"),
    forceRelayIce,
    autoJoin,
    cameraQualityPreset,
    // Back to one camera: if both were on the plugin, the main one returns to
    // the WebView (see revertNativeDual).
    () => revertNativeDualRef.current()
  );
  const camera2Ref = useRef(camera2);
  useEffect(() => {
    camera2Ref.current = camera2;
  }, [camera2]);
  // The dual-camera button. In the Android app on a phone that can, both
  // lenses move to the plugin: the WebView's camera is released first (the
  // plugin cannot open a lens the WebView holds), then both channels start on
  // the plugin's streams. Everywhere else, the browser path above.
  const startDualCamera = useCallback(async () => {
    if (camera2.active || !camera.active) return;
    setNativeDualError(null);
    if (!nativeDualSupported) {
      await camera2.start();
      return;
    }
    const dims = RESOLUTION_DIMENSIONS[shareResolutionRef.current];
    camera.stop();
    let native: AndroidDualCamera;
    try {
      native = await startAndroidDualCamera({
        width: dims.width,
        height: dims.height,
        fps: shareFpsRef.current,
        // Android took the cameras away (app in the background, another app):
        // down to one camera, on the WebView.
        onStopped: (reason) => {
          trackEvent("dual_camera_error", { reason: `native stopped: ${reason}`.slice(0, 120) });
          camera2Ref.current.stop();
        },
      });
    } catch (err) {
      const reason = err instanceof AndroidDualCameraError ? `${err.code}: ${err.message}` : String(err);
      trackEvent("dual_camera_error", { reason: `native: ${reason}`.slice(0, 120) });
      if (err instanceof AndroidDualCameraError && err.code === "unsupported") {
        markDualCameraUnsupported();
        setDualCameraSupported(false);
      }
      setNativeDualError(`${t("useRoomMedia.dualCameraUnsupported")} (${reason})`);
      // The camera that was on before goes back on.
      await camera.start();
      return;
    }
    nativeDualRef.current = native;
    await camera.start();
    await camera2.start();
  }, [camera, camera2, nativeDualSupported, t]);

  // "Efeitos de câmera" (see lib/cameraEffects): the switch (experiment
  // "camera-effects") and what is picked, as one thing — null unless the
  // camera should actually be drawn on. Picking another effect on a camera
  // already going through them only tells the worker; the first pick on a
  // plain camera swaps the effects track in over the running capture (no
  // second getUserMedia, which a phone would refuse). Un-picking leaves the
  // pipeline passing frames straight through until the camera next starts.
  // The dual camera's native path is left alone: it has its own pipeline.
  const cameraEffectsMode = useTileExperiment("cameraEffects").active;
  // The 3D faces only for whoever is in "camera-effects-3d" (see
  // effectiveCameraEffects); exposure is counted where they are offered.
  const allowCameraEffects3d = useFeature(CAMERA_EFFECTS_3D_FEATURE, { track: false }).enabled;
  // The warps likewise, for "camera-warp".
  const allowCameraWarp = useFeature(CAMERA_WARP_FEATURE, { track: false }).enabled;
  const storedCameraEffects = useCameraEffectSettings();
  // The custom background only on the plan for it, and only with an image.
  const customCameraBackground = useCustomCameraBackground();
  const customBackgroundFree = useFeature(CUSTOM_BG_FREE_FEATURE, { track: false }).enabled;
  const allowCustomCameraBackground =
    canUseCustomBackground(account?.flags, customBackgroundFree) && customCameraBackground !== null;
  // A transmission as the background: "camera-stream-bg", Pro Max (or
  // "custom-bg-free", which frees it too), and the one picked still in the room.
  const cameraStreamBackgroundExperiment = useFeature(CAMERA_STREAM_BG_FEATURE, { track: false }).enabled;
  const cameraStreamBackground = useStreamBackgroundSelected();
  const allowCameraStreamBackground =
    cameraStreamBackgroundExperiment &&
    canUseCustomBackground(account?.flags, customBackgroundFree) &&
    cameraStreamBackground !== null;
  // An effect the person made: "camera-custom-effects", and it still existing.
  const cameraCustomEffectsExperiment = useFeature(CAMERA_CUSTOM_FEATURE, { track: false }).enabled;
  const cameraCustomEffects = useCustomCameraEffects();
  const allowCameraCustomEffect =
    cameraCustomEffectsExperiment && cameraCustomEffects.some((effect) => effect.id === storedCameraEffects.custom);
  // Safari's answer comes in after the first render (see cameraEffectsSupported).
  const cameraEffectsCanRun = useCameraEffectsSupported();
  const cameraEffectSettings = useMemo(
    () =>
      effectiveCameraEffects(
        storedCameraEffects,
        allowCameraEffects3d,
        allowCustomCameraBackground,
        allowCameraWarp,
        allowCameraStreamBackground,
        allowCameraCustomEffect
      ),
    [
      storedCameraEffects,
      allowCameraEffects3d,
      allowCustomCameraBackground,
      allowCameraWarp,
      allowCameraStreamBackground,
      allowCameraCustomEffect,
    ]
  );
  // An effect somebody put on this camera ("camera-effect-others", see
  // components/CameraEffectForOthers) goes instead of the person's own until they
  // take it off, whatever their own switch says: they were told, and it is one click.
  const receivedCameraEffectSettings = useReceivedCameraEffect(account?.blockCameraEffects === true);
  const wantedCameraEffects = useMemo(() => {
    if (!cameraEffectsCanRun) return null;
    if (receivedCameraEffectSettings) return receivedCameraEffectSettings;
    return cameraEffectsMode && hasAnyCameraEffect(cameraEffectSettings) ? cameraEffectSettings : null;
  }, [cameraEffectsMode, cameraEffectsCanRun, cameraEffectSettings, receivedCameraEffectSettings]);
  const cameraLocalStream = camera.localStream;
  // Bumped when the effects track is swapped into the running camera: the
  // swap keeps the same MediaStream, so nothing else re-renders to notice
  // (see cameraEffectsLive).
  const [cameraEffectsSwaps, setCameraEffectsSwaps] = useState(0);
  useEffect(() => {
    cameraEffectsRef.current = wantedCameraEffects;
    setCameraEffectsTarget(wantedCameraEffects);
    if (!wantedCameraEffects || !cameraLocalStream) return;
    // Looked at again and again rather than once per change of these deps: a
    // swap can be turned down or put off for passing reasons (another under way,
    // a connection closing among the senders, the camera mid-start), and with a
    // single look nothing asked again until the picked effect changed, leaving a
    // camera started with an effect plain. Once the effects are in, each look is
    // one comparison; it also catches a later swap that brought the plain camera
    // back while the effects were not ready.
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let delay = 1000;
    let lastReason = "";
    const note = (reason: string) => {
      if (reason === lastReason) return;
      lastReason = reason;
      console.info(`[camera-effects] ${reason}`);
    };
    // Why the camera cannot take the effects now, or null if it can.
    const blocked = () => {
      const cam = cameraRef.current;
      if (!cam.active) return "waiting: camera not active";
      if (nativeDualRef.current) return "waiting: native dual camera";
      const track = cameraLocalStream.getVideoTracks()[0];
      if (!track) return "waiting: no video track";
      if (isCameraEffectsTrack(track)) return "effects in the camera";
      if (isPhoneCameraPlaceholder(track)) return "waiting: phone placeholder";
      return null;
    };
    const look = async () => {
      const reason = blocked();
      if (reason) {
        note(reason);
        delay = 1000;
      } else {
        // The plain camera keeps going out while the models load (see
        // prepareCameraEffects); the swap is only made once they are in.
        note("preparing");
        await prepareCameraEffects();
        if (stopped) return;
        if (!blocked()) {
          let created: MediaStreamTrack | null = null;
          const swapped = await cameraRef.current.swapCapture(undefined, async (current) => {
            created = await createCameraEffectsTrack(current);
            return new MediaStream([created]);
          });
          if (swapped) {
            setCameraEffectsSwaps((n) => n + 1);
            // The same stream with another track in it, which a <video> already
            // holding it does not always pick up: the person would go on seeing
            // the plain camera in their own tile. Given the stream again.
            document.querySelectorAll("video").forEach((video) => {
              if (video.srcObject !== cameraLocalStream) return;
              video.srcObject = cameraLocalStream;
              void video.play().catch(() => {});
            });
            delay = 1000;
          } else {
            if (created) discardCameraEffectsTrack(created);
            note("swap turned down, will try again");
            delay = Math.min(delay * 2, 10_000);
          }
        }
      }
      if (!stopped) timer = setTimeout(() => void look(), delay);
    };
    void look();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [wantedCameraEffects, cameraLocalStream]);

  // "Celular como câmera": the relay socket while the switch is on, and the
  // room's camera following the phone — on when the phone starts by itself
  // (its page was opened), off when it stops, swapped over when the person
  // picks another source with the camera on. A phone the camera has not used
  // for a few seconds is let go, so it stops filming (a stop/start of the
  // channel — a restart — keeps it).
  const phoneCameraMode = useTileExperiment("phoneCamera").active;
  useEffect(() => {
    phoneCameraModeRef.current = phoneCameraMode;
    if (!phoneCameraMode) return;
    return retainPhoneCameraHost();
  }, [phoneCameraMode]);
  useEffect(
    () =>
      onPhoneCameraEvent((event) => {
        const cam = cameraRef.current;
        if (event === "arrived") {
          if (!phoneCameraModeRef.current || nativeDualRef.current) return;
          // A phone that came back as the microphone only is the mic's
          // business (see the mic's own listener), not the camera's.
          const phone = getPhoneCameraState();
          if (!phone.session || phone.source !== (phone.session.deviceId ?? "once")) return;
          if (!cam.active) {
            // Not allowed to (the room turned cameras off for this person),
            // or it would not start: the phone has nobody to film for.
            if (phoneCameraStartBlocked()) {
              releasePhoneIfIdle();
              return;
            }
            void cam.start().then(() => {
              if (!cameraRef.current.active) releasePhoneIfIdle();
            });
            return;
          }
          void cam.swapCapture().then((swapped) => {
            const now = cameraRef.current;
            if (swapped || !now.active) return;
            now.stop();
            void now.start();
          });
        } else if (cam.active && cameraFromPhoneRef.current) {
          // The phone went away (page closed, connection lost, stopped on
          // it): the camera stays on, showing the "not connected" screen,
          // until the phone starts again by itself. Not asked again from
          // here — a phone that stopped on purpose would get a request.
          const resume = () => {
            askPhoneCameraRef.current = true;
          };
          askPhoneCameraRef.current = false;
          void cam.swapCapture().then((swapped) => {
            const now = cameraRef.current;
            if (swapped || !now.active) return resume();
            now.stop();
            void now.start().finally(resume);
          });
        }
      }),
    []
  );
  // Asks for the phone behind the "not connected" screen and, when it comes
  // in, swaps its video over the screen (only if the screen is still what
  // the camera shows — a newer capture may have replaced it already).
  const phoneCameraWaitRef = useRef(0);
  useEffect(() => {
    awaitPhoneCameraRef.current = () => {
      const wait = ++phoneCameraWaitRef.current;
      acquirePhoneCamera().then(
        () => {
          const cam = cameraRef.current;
          if (wait !== phoneCameraWaitRef.current || !cam.active) return;
          if (!isPhoneCameraPlaceholder(cam.localStream?.getVideoTracks()[0])) return;
          void cam.swapCapture().then((swapped) => {
            const now = cameraRef.current;
            if (swapped || !now.active) return;
            now.stop();
            void now.start();
          });
        },
        // Not there in time, refused, or called off: the screen stays, and
        // the phone opening its page later still brings it in ("arrived").
        () => {}
      );
    };
  });
  // The relay was not up when the screen went on (nothing could be asked
  // then): ask now that it is.
  const phoneCameraConnected = usePhoneCamera().connected;
  useEffect(() => {
    if (!phoneCameraConnected || !askPhoneCameraRef.current) return;
    const cam = cameraRef.current;
    if (!cam.active || getPhoneCameraState().session) return;
    if (isPhoneCameraPlaceholder(cam.localStream?.getVideoTracks()[0])) awaitPhoneCameraRef.current();
  }, [phoneCameraConnected]);
  // A swap that did not happen (the phone said no, or never answered) puts
  // the choice back where it was, quietly: the camera keeps what it had,
  // and the phone is not asked a second time by a restart.
  const phoneCameraSource = usePhoneCamera().source;
  const lastPhoneCameraSource = useRef(phoneCameraSource);
  useEffect(() => {
    const previous = lastPhoneCameraSource.current;
    if (previous === phoneCameraSource) return;
    lastPhoneCameraSource.current = phoneCameraSource;
    const cam = cameraRef.current;
    if (!cam.active || nativeDualRef.current) {
      releaseUnchosenPhoneCamera();
      return;
    }
    // One phone for another: only one connection to a phone at a time, so
    // the first goes before the second is asked — a restart, not a swap.
    if (previous && phoneCameraSource && cameraFromPhoneRef.current) {
      cam.stop();
      releaseUnchosenPhoneCamera();
      void cam.start();
      return;
    }
    void cam.swapCapture().then((swapped) => {
      if (!swapped && cameraRef.current.active && lastPhoneCameraSource.current === phoneCameraSource) {
        lastPhoneCameraSource.current = previous;
        setPhoneCameraSource(previous);
      }
      releaseUnchosenPhoneCamera();
    });
  }, [phoneCameraSource]);
  useEffect(() => {
    if (camera.active) return;
    const timer = setTimeout(() => {
      if (cameraRef.current.active) return;
      cameraFromPhoneRef.current = false;
      setCameraFromPhone(false);
      setPhoneCameraInUse(false);
      phonePlaceholderShownRef.current = false;
      // The mic may still be using the same phone: then it only closes its camera.
      releasePhoneIfIdle();
    }, 5000);
    return () => clearTimeout(timer);
  }, [camera.active]);

  // The second lens only makes sense next to the first.
  const cameraIsActive = camera.active;
  const camera2Stop = camera2.stop;
  useEffect(() => {
    if (!cameraIsActive) camera2Stop();
  }, [cameraIsActive, camera2Stop]);

  // A local video or audio file played into the room (see
  // lib/localMediaSource.ts). Its own channel, and that is the whole point:
  // the file used to ride the screen channel, which meant putting a film on
  // for the room and showing your screen were the same slot — starting one
  // ended the other. They are different things people want at the same time,
  // so they get different channels, the same way the camera does.
  //
  // Everything else about it is the ordinary broadcast path: its own peer
  // connections, its own per-viewer quality tiers, its own tiles. The server
  // needs to know nothing about it beyond the sharing flags — the signalling
  // relay forwards a channel's payloads opaquely (see the "signal" case in
  // server/signaling.ts).
  // One hook per slot, spelled out rather than looped: hooks cannot be called
  // in a loop of varying length, and a fixed three is also the honest ceiling
  // (each slot is another canvas capture and another encode on this machine).
  const file1 = useLocalFileChannel("file1", room, forceRelayIce, autoJoin, cameraQualityPreset, shareFpsRef);
  const file2 = useLocalFileChannel("file2", room, forceRelayIce, autoJoin, cameraQualityPreset, shareFpsRef);
  const file3 = useLocalFileChannel("file3", room, forceRelayIce, autoJoin, cameraQualityPreset, shareFpsRef);
  const fileChannels = useMemo(
    () => ({ file1, file2, file3 }) as Record<LocalMediaSlot, ReturnType<typeof useBroadcastChannel>>,
    [file1, file2, file3]
  );

  // "Várias telas" (see lib/multiScreen.ts): the second to tenth screen or
  // window. Spelled out for the same reason as the file slots above. Every
  // client has all nine, sharing or not, because watching them needs the
  // channel as much as sending them does; an idle one costs a signal listener
  // that returns on the channel name.
  const xs = [
    useExtraScreenChannel("screen2", room, forceRelayIce, autoJoin, screenQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraScreenChannel("screen3", room, forceRelayIce, autoJoin, screenQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraScreenChannel("screen4", room, forceRelayIce, autoJoin, screenQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraScreenChannel("screen5", room, forceRelayIce, autoJoin, screenQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraScreenChannel("screen6", room, forceRelayIce, autoJoin, screenQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraScreenChannel("screen7", room, forceRelayIce, autoJoin, screenQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraScreenChannel("screen8", room, forceRelayIce, autoJoin, screenQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraScreenChannel("screen9", room, forceRelayIce, autoJoin, screenQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraScreenChannel("screen10", room, forceRelayIce, autoJoin, screenQualityPreset, shareResolutionRef, shareFpsRef),
  ] as const;
  const extraScreens = useMemo(
    () =>
      Object.fromEntries(EXTRA_SCREEN_SLOTS.map((slot, i) => [slot, xs[i]])) as Record<
        ExtraScreenSlot,
        ReturnType<typeof useBroadcastChannel>
      >,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [xs[0], xs[1], xs[2], xs[3], xs[4], xs[5], xs[6], xs[7], xs[8]]
  );
  const extraScreensActive = EXTRA_SCREEN_SLOTS.filter((slot) => extraScreens[slot].active).length;

  // Starts the next free extra screen. The limit is the caller's to check
  // (it depends on the plan, see multiScreenLimit); this only refuses when all
  // nine are taken. Must run from a click: getDisplayMedia needs the gesture.
  const addExtraScreen = useCallback(async (): Promise<boolean> => {
    const slot = EXTRA_SCREEN_SLOTS.find((candidate) => !extraScreens[candidate].active);
    if (!slot) return false;
    await extraScreens[slot].start();
    return true;
  }, [extraScreens]);

  // "Várias câmeras" (see lib/multiCamera.ts): the second to ninth camera.
  // Spelled out like the screens above, and every client has all eight for
  // the same reason: watching them needs the channel too.
  const xc = [
    useExtraCameraChannel("camera3", room, forceRelayIce, autoJoin, cameraQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraCameraChannel("camera4", room, forceRelayIce, autoJoin, cameraQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraCameraChannel("camera5", room, forceRelayIce, autoJoin, cameraQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraCameraChannel("camera6", room, forceRelayIce, autoJoin, cameraQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraCameraChannel("camera7", room, forceRelayIce, autoJoin, cameraQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraCameraChannel("camera8", room, forceRelayIce, autoJoin, cameraQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraCameraChannel("camera9", room, forceRelayIce, autoJoin, cameraQualityPreset, shareResolutionRef, shareFpsRef),
    useExtraCameraChannel("camera10", room, forceRelayIce, autoJoin, cameraQualityPreset, shareResolutionRef, shareFpsRef),
  ] as const;
  const extraCameras = useMemo(
    () =>
      Object.fromEntries(EXTRA_CAMERA_SLOTS.map((slot, i) => [slot, xc[i]])) as Record<
        ExtraCameraSlot,
        ReturnType<typeof useExtraCameraChannel>
      >,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [xc[0], xc[1], xc[2], xc[3], xc[4], xc[5], xc[6], xc[7]]
  );
  const extraCamerasActive = EXTRA_CAMERA_SLOTS.filter((slot) => extraCameras[slot].active).length;
  const extraCamerasRef = useRef(extraCameras);
  useEffect(() => {
    extraCamerasRef.current = extraCameras;
  }, [extraCameras]);

  // Starts the next free extra camera on `source`. The limit is the caller's
  // to check (see multiCameraLimit); this only refuses when all eight are
  // taken. A phone is asked for right here, synchronously, before the slot
  // starts: one just paired would otherwise offer first and be taken by the
  // main session as *the* camera (see onExtraPhonePaired).
  const addExtraCamera = useCallback(async (source: ExtraCameraSource): Promise<boolean> => {
    const channels = extraCamerasRef.current;
    const slot = EXTRA_CAMERA_SLOTS.find((candidate) => !channels[candidate].active);
    if (!slot) return false;
    setExtraCameraSource(slot, source);
    if (source.kind === "phone") {
      acquireExtraPhoneCamera(slot, source.deviceId, source.name).catch(() => {
        // The slot's own capture asks again and reports why.
      });
    }
    await channels[slot].start();
    return true;
  }, []);

  // A phone linked from the "+" is added as soon as it is confirmed.
  useEffect(
    () =>
      onExtraPhonePaired((deviceId, name) => {
        const going =
          (cameraRef.current.active ? 1 : 0) +
          EXTRA_CAMERA_SLOTS.filter((slot) => extraCamerasRef.current[slot].active).length;
        trackFeatureEvent(MULTI_CAMERA_EVENTS.add, { value: going + 1 });
        trackFeatureEvent(MULTI_CAMERA_EVENTS.addPhone);
        void addExtraCamera({ kind: "phone", deviceId, name });
      }),
    [addExtraCamera]
  );
  // A phone that went away takes its camera with it.
  useEffect(
    () =>
      onExtraPhoneEnded((slot) => {
        const channel = extraCamerasRef.current[slot as ExtraCameraSlot];
        if (channel?.active) channel.stop();
      }),
    []
  );
  // The phone relay stays up while the switch is on, where phones are offered
  // at all ("Celular como câmera" is the feature that owns pairing them).
  const multiCameraMode = useTileExperiment("multiCamera").active;
  const phoneCameraOffered = useTileExperiment("phoneCamera").available;
  useEffect(() => {
    if (!multiCameraMode || !phoneCameraOffered) return;
    return retainPhoneCameraHost();
  }, [multiCameraMode, phoneCameraOffered]);

  // Re-opens whichever live captures are running off the camera, so a change
  // to which lens that means actually reaches the room.
  //
  // A swap first, and a stop/start only if that could not be done. The
  // difference matters most on exactly the control this exists for: the
  // phone's flip button. Restarting the channel sends every viewer a "stop",
  // which drops their tile, throws anyone watching fullscreen back out to the
  // grid and loses the per-viewer state built up around that stream — a whole
  // room interrupted because one person turned their phone around. swapCapture
  // changes the track under the senders instead and none of that happens; see
  // its own doc comment.
  //
  // The fallback is kept rather than assumed away because swapCapture has real
  // ways to decline (a capture that will not open, a replaceTrack the
  // negotiated parameters refuse), and a camera control that silently did
  // nothing would be worse than one that blinks.
  const reopenCameraCaptures = useCallback(() => {
    // Turning the first camera round would point both at the same side. With
    // the plugin feeding both, stopping the second already restarts the first
    // on the WebView with the new lens, so there is nothing left to reopen.
    if (camera2.active) {
      const wasNative = Boolean(nativeDualRef.current);
      camera2.stop();
      if (wasNative) return;
    }
    if (camera.active) {
      void camera.swapCapture().then((swapped) => {
        if (swapped || !camera.active) return;
        camera.stop();
        camera.start();
      });
    }
    // Only when the screen channel is itself running off the camera (the
    // mobile fallback). Switching cameras must never interrupt a real screen
    // share.
    if (screen.active && screen.source === "camera") {
      void screen.swapCapture("camera").then((swapped) => {
        if (swapped || !screen.active) return;
        screen.stop();
        screen.start("camera");
      });
    }
  }, [camera, camera2, screen]);

  // Flips between the front and rear camera. The phone's version of the
  // picker below, and deliberately not built on it: on Android the lens ids
  // are opaque and their labels only readable after permission, so a flip
  // built on that list would be guessing which entry is the back one — and
  // guessing wrong on the phones that expose three.
  //
  // Clears the picked device id, which is the point rather than a side
  // effect: picking a specific lens and asking for "the other way round" are
  // two different intentions, and an `exact` deviceId left in place would win
  // over the facing constraint and make the button do nothing at all.
  const setCameraFacing = useCallback(
    (facing: CameraFacing) => {
      cameraFacingRef.current = facing;
      setCameraFacingState(facing);
      setStoredCameraFacing(facing);
      cameraDeviceIdRef.current = null;
      setCameraDeviceIdState(null);
      setStoredCameraDeviceId(null);
      reopenCameraCaptures();
    },
    [reopenCameraCaptures]
  );

  const setCameraDevice = useCallback(
    (deviceId: string | null) => {
      cameraDeviceIdRef.current = deviceId;
      setCameraDeviceIdState(deviceId);
      setStoredCameraDeviceId(deviceId);
      reopenCameraCaptures();
    },
    [reopenCameraCaptures]
  );

  // Every slot's playback state, so the announcement below can describe all of
  // them. Three fixed subscriptions for the same reason there are three fixed
  // channels.
  const media1 = useSyncExternalStore(
    localMediaSources.file1.subscribe,
    localMediaSources.file1.getSnapshot,
    localMediaSources.file1.getSnapshot
  );
  const media2 = useSyncExternalStore(
    localMediaSources.file2.subscribe,
    localMediaSources.file2.getSnapshot,
    localMediaSources.file2.getSnapshot
  );
  const media3 = useSyncExternalStore(
    localMediaSources.file3.subscribe,
    localMediaSources.file3.getSnapshot,
    localMediaSources.file3.getSnapshot
  );
  const mediaSnapshots = useMemo(
    () => ({ file1: media1, file2: media2, file3: media3 }),
    [media1, media2, media3]
  );

  // What the room is told about each live file slot. Only the discrete facts:
  // which file, who may drive it, whether it is playing and where it was at
  // `updatedAt`. A playing file's position is a function of time, so everyone
  // else extrapolates it (see lib/localMediaSource's localFilePosition) rather
  // than being sent a stream of positions — the same arithmetic a room video
  // source has always used.
  //
  // Just the filename, never the path: the folders above it are this person's
  // disk layout, not something a tile in someone else's room should show.
  const announcedFiles = LOCAL_MEDIA_SLOTS.flatMap((slot) => {
    if (!fileChannels[slot].active) return [];
    const snap = mediaSnapshots[slot];
    const raw = snap.queue[snap.index]?.name ?? null;
    if (!raw) return [];
    return [
      {
        channel: slot,
        name: raw.split("/").pop() ?? raw,
        mode: snap.mode,
        controlMode: snap.controlMode,
        playing: snap.playing,
        positionSeconds: snap.position,
        duration: snap.duration,
        index: snap.index,
        count: snap.queue.length,
      },
    ];
  });
  // Serialized, and then parsed back: the array above is a fresh literal on
  // every render, so listing it as a dependency would re-announce on every
  // keystroke in the room. The string is what actually changed or didn't, and
  // rebuilding the array from it inside the effect keeps the effect honest
  // about its own dependencies instead of reaching for a ref written during
  // render.
  const announcedFilesKey = JSON.stringify(announcedFiles);

  // The camera going out is drawn on by an effect actually picked (an
  // un-picked pipeline only passes frames through). Only the admin panel
  // reads it, to filter on people using camera effects. Recomputed on
  // cameraEffectsSwaps too, since a swap changes the track and not the stream.
  const cameraEffectsLive = useMemo(
    () =>
      camera.active &&
      wantedCameraEffects !== null &&
      isCameraEffectsTrack(cameraLocalStream?.getVideoTracks()[0]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [camera.active, wantedCameraEffects, cameraLocalStream, cameraEffectsSwaps]
  );

  useEffect(() => {
    signalingClient.setSharing({
      // The extra screens are not announced one by one (the server knows
      // nothing about them); they count as the person sharing a screen.
      screen: screen.active || extraScreensActive > 0,
      camera: camera.active || camera2.active || extraCamerasActive > 0,
      files: JSON.parse(announcedFilesKey) as typeof announcedFiles,
      cameraEffects: cameraEffectsLive,
      phoneCamera: camera.active && cameraFromPhone,
      // Counted for the admin panel's "mais de uma tela/câmera" filters.
      screens: (screen.active ? 1 : 0) + extraScreensActive,
      cameras: (camera.active ? 1 : 0) + (camera2.active ? 1 : 0) + extraCamerasActive,
    });
  }, [
    screen.active,
    extraScreensActive,
    camera.active,
    camera2.active,
    extraCamerasActive,
    announcedFilesKey,
    cameraEffectsLive,
    cameraFromPhone,
  ]);

  const anyFileActive = LOCAL_MEDIA_SLOTS.some((slot) => fileChannels[slot].active);

  // Experiment "file-audio-tracks": every audio track of a local file, each
  // viewer picking theirs (see lib/fileAudioTracks). An exposure once a file
  // is actually being played. The signal handling runs for everyone — a
  // viewer outside the experiment still gets to pick on a broadcaster inside.
  const fileAudioTracks = useFeature(FILE_AUDIO_TRACKS_FEATURE, { track: anyFileActive });
  useEffect(() => {
    setLocalAudioTracksEnabled(fileAudioTracks.enabled);
  }, [fileAudioTracks.enabled]);
  useEffect(() => {
    startFileAudioTracks();
  }, []);

  // "Todos podem controlar", from the other side. A viewer's transport cannot
  // touch this machine's playback, so it asks: the request rides the ordinary
  // signalling relay (which forwards a payload opaquely — see the "signal"
  // case in server/signaling.ts), addressed at the slot it means, and lands
  // here. Whether to honour it is decided by the slot itself, which is where
  // its control mode actually lives.
  //
  // A listener of its own rather than a branch inside useBroadcastChannel:
  // this has nothing to do with negotiating a connection, and every channel's
  // handler would otherwise have to know to ignore it.
  useEffect(() => {
    const unsubscribe = signalingClient.onSignal((from, rawData) => {
      const data = rawData as { kind?: string; channel?: string } & LocalMediaAction;
      if (data?.kind !== "file-control") return;
      const slot = LOCAL_MEDIA_SLOTS.find((candidate) => candidate === data.channel);
      if (!slot) return;
      // Whether the asker runs this room, read at the moment the request
      // arrives rather than remembered: a promotion or a demotion between one
      // track and the next should take effect on the next button they press.
      // Only music files admit it at all (see LocalMediaControlMode).
      const room = signalingClient.getSnapshot();
      const asker = room.peers.find((peer) => peer.id === from);
      const askerId = asker?.userId;
      const fromRoomManager = Boolean(
        askerId &&
          (room.roomOwnerId === askerId || room.roomAdmins.some((a) => a.id === askerId))
      );
      localMediaSources[slot].applyRemote(data, fromRoomManager);
    });
    return () => {
      unsubscribe();
    };
  }, []);
  // What the stats pump last read about our uplink, for the quality panel.
  const [capacity, setCapacity] = useState<CapacitySample>(() => mediaStats.getCapacity());
  useEffect(() => mediaStats.onCapacity(setCapacity), []);

  useFeature(NEW_SEND_FEATURE, { track: screen.active });
  useFeature(H264_SEND_FEATURE, { track: screen.active });
  useFeature(STEREO_AUDIO_FEATURE, { track: screen.active });
  useFeature(OWN_AUDIO_FILTER_FEATURE, { track: screen.active });
  useFeature(SHARE_AUDIO_FALLBACK_FEATURE, { track: screen.active });
  useFeature(AV1_HW_ONLY_FEATURE, { track: Object.keys(screen.remoteStreams).length > 0 });
  useFeature(ADAPT_FIX_FEATURE, { track: screen.active });
  useFeature(OFF_CARD_CAP_FEATURE, { track: screen.active });
  useFeature(KEY_PACE_FEATURE, { track: screen.active && nativeVideoBridge && nativeVideoWanted });
  useFeature(GPU_RATE_FEATURE, { track: screen.active && nativeVideoBridge && nativeVideoWanted });
  useFeature(FAST_START_FEATURE, { track: screen.active || camera.active });
  useFeature(STEADY_CODEC_FEATURE, { track: screen.active });
  useFeature(VIDEO_H264_FEATURE, { track: screen.active });
  useFeature(DRAWN_SIZE_FEATURE, { track: Object.keys(screen.remoteStreams).length > 0 });

  // Mirrors noiseSuppressionOn below without going stale inside the capture
  // closure, which useBroadcastChannel only ever calls once per mic start
  // (long after a later render could have updated a captured `const`).
  // Seeded from localStorage so a returning visitor's last choice carries
  // over instead of resetting to "on" every reload.
  const noiseSuppressionOnRef = useRef(getStoredNoiseSuppressionOn());
  const [noiseSuppressionOn, setNoiseSuppressionOnState] = useState(getStoredNoiseSuppressionOn);
  // Non-null only while the mic is active AND RNNoise actually loaded —
  // used both to reroute the live audio graph on toggle and to tell the UI
  // whether suppression is really in effect right now.
  const micGraphRef = useRef<MicNoiseGraph | null>(null);
  // Lets the capture closure below reach mic.stop(), which is declared after
  // it. Needed because the raw capture can die on its own (device unplugged,
  // permission revoked, another app seizing it) while the RNNoise graph goes
  // right on emitting digital silence into a perfectly healthy set of peer
  // connections — the mic has to actually be turned off for the UI, and the
  // rest of the room, to reflect that.
  const micStopRef = useRef<() => void>(() => {});
  const [noiseSuppressionAvailable, setNoiseSuppressionAvailable] = useState(true);

  // The input-volume dial, 0.01-2. Same "ref mirrors state, for the capture
  // closure" pattern as noiseSuppressionOnRef, and for the same reason: the
  // start callback runs once per mic start, so a captured `const` would hand
  // a stale level to a capture started after the slider moved. Clamped on the
  // way out of storage rather than on the way in — the range belongs to
  // rnnoise.ts, and a value stored by an older build with a wider one should
  // land inside today's rather than be treated as no preference at all.
  const micGainRef = useRef(clampMicGain(getStoredMicGain() ?? DEFAULT_MIC_GAIN));
  const [micGain, setMicGainState] = useState(() => clampMicGain(getStoredMicGain() ?? DEFAULT_MIC_GAIN));
  // False once the mic has started without a graph to hang the gain node on
  // (a suspended/unavailable AudioContext — see captureNoiseSuppressedMic).
  // The capture is broadcast raw in that state, so the dial does nothing and
  // the UI says so instead of pretending.
  const [micGainAvailable, setMicGainAvailable] = useState(true);

  // "Microfone estéreo" (experiment "stereo-mic", switch in the mic's panel):
  // the capture, the graph and the offers all in two channels. Same "ref
  // mirrors state, for the capture closure" pattern as above; the switch
  // itself restarts the mic, further down.
  const stereoMic = useTileExperiment("stereoMic").active;
  const stereoMicRef = useRef(stereoMic);

  // Same "ref mirrors state, for the capture closure" pattern as
  // noiseSuppressionOnRef above — useBroadcastChannel only calls this start
  // callback once per mic start, so a captured `const` would go stale if the
  // user switches input device without restarting the mic.
  const micDeviceIdRef = useRef<string | null>(getStoredMicDeviceId());
  const [micDeviceId, setMicDeviceIdState] = useState<string | null>(() => getStoredMicDeviceId());
  const [speakerDeviceId, setSpeakerDeviceIdState] = useState<string | null>(() => getStoredSpeakerDeviceId());

  // "Várias entradas de áudio" (experiment "multi-mic", switch in the mic's
  // panel): the inputs mixed in with the one above. The stored list survives
  // the switch going off; it just stops being opened.
  const multiMic = useTileExperiment("multiMic").active;
  const [extraMicDeviceIds, setExtraMicDeviceIdsState] = useState<string[]>(() => getStoredExtraMicDeviceIds());
  // What the next capture opens — empty unless the switch is on. Kept in
  // step by setExtraMicDevices and the multiMic effect below.
  const extraMicDeviceIdsRef = useRef<string[]>([]);

  // Idempotent: rnnoise's own teardown is guarded, so calling this from both
  // the stop path and unmount costs nothing.
  const releaseMicGraph = useCallback(() => {
    // Cleared before the stop, so the graph's own ended-callback can tell
    // this (we stopped it) from its input dying under it.
    const graph = micGraphRef.current;
    micGraphRef.current = null;
    graph?.stop();
  }, []);

  // "Celular como microfone" (see lib/phoneCamera): whether the running mic
  // is the phone's, whether it is the silence that stands in while the phone
  // is not there (announced to the room page as a notice), whether a capture
  // standing in should also ask the phone (not right after the phone itself
  // stopped), and what asks it (set below, once the channel exists).
  const micFromPhoneRef = useRef(false);
  // Whether the running mic is the phone's audio (not the stand-in silence).
  const phoneMicLiveInMicRef = useRef(false);
  const [phoneMicOffline, setPhoneMicOffline] = useState(false);
  const askPhoneMicRef = useRef(true);
  const awaitPhoneMicRef = useRef<() => void>(() => {});
  // Restarts the mic off the phone's audio (gone) or onto it (back) — once,
  // however many of the paths that notice it get there in the same moment.
  const restartPhoneMicRef = useRef<(ask: boolean) => void>(() => {});

  // Soft mute (experiment "mic-soft-mute", see the block after the channel):
  // muted with the connections kept. Declared up here because the channel
  // asks it what to announce after a signalling reconnect.
  const micSoftMutedRef = useRef(false);
  const micAnnounced = useCallback(() => !micSoftMutedRef.current, []);

  const mic = useBroadcastChannel(
    "mic",
    room,
    async () => {
      // Belt and braces for a start that follows a stop too closely to have
      // released the previous graph yet (the device picker does exactly this):
      // opening a second capture of the same input device while the first is
      // still held is how Windows in particular hands back a silent track.
      releaseMicGraph();
      const extras = extraMicDeviceIdsRef.current;
      // A phone chosen as the microphone: its audio, through the same graph
      // as any mic (suppression, leveler, the volume dial). Not there yet
      // (page closed, offline): the mic comes on anyway, silent, with a notice
      // saying why — and the phone's audio replaces the silence once it
      // connects (see awaitPhoneMic), as the camera's screen does.
      let rawOverride: MediaStream | undefined;
      const fromPhone = phoneCameraModeRef.current && Boolean(getPhoneCameraState().micSource);
      micFromPhoneRef.current = fromPhone;
      setPhoneMicInUse(fromPhone);
      if (fromPhone) {
        if (phoneMicLive()) {
          const remote = await acquirePhoneCamera("mic");
          rawOverride = new MediaStream([remote.clone()]);
          setPhoneMicOffline(false);
        } else {
          const silence = getSharedAudioContext()?.createMediaStreamDestination().stream;
          if (!silence) throw new ShareStartError(t("useRoomMedia.phoneMicOfflineTitle"));
          if (askPhoneMicRef.current) awaitPhoneMicRef.current();
          trackFeatureEvent(PHONE_CAMERA_EVENTS.micOffline);
          setPhoneMicOffline(true);
          rawOverride = silence;
        }
      } else {
        setPhoneMicOffline(false);
      }
      let built: MicNoiseGraph | null = null;
      const { stream, graph, inputs } = await captureNoiseSuppressedMic(
        noiseSuppressionOnRef.current,
        () => {
          const ownInputDied = built !== null && micGraphRef.current === built;
          micGraphRef.current = null;
          // The phone's audio ending is the phone going away, not the mic:
          // it stays on, silent, waiting for the phone (see above). Only when
          // the input died — a stop of ours is just a stop.
          if (fromPhone) {
            if (ownInputDied) restartPhoneMicRef.current(false);
            return;
          }
          // Reached only when the graph tore itself down rather than being
          // stopped by us — i.e. the raw capture ended underneath it. Turning
          // the channel off is what stops us broadcasting silence and what
          // makes the button reflect reality.
          micStopRef.current();
        },
        micDeviceIdRef.current,
        micGainRef.current,
        stereoMicRef.current,
        extras,
        rawOverride
      );
      if (extras.length) trackTileExperiment(TILE_EXPERIMENT_EVENTS.multiMic.start, inputs);
      built = graph;
      micGraphRef.current = graph;
      setNoiseSuppressionAvailable(graphSuppressionAvailable(graph));
      setMicGainAvailable(graph !== null);
      return stream;
    },
    () => Boolean(navigator.mediaDevices?.getUserMedia),
    t("useRoomMedia.yourBrowserDoesNotSupportA2"),
    t("useRoomMedia.couldNotTurnOnTheMicrophone"),
    forceRelayIce,
    true, // autoJoin: mic always auto-connects, this setting is screen/camera only
    undefined, // videoQuality: audio has none
    // The RNNoise graph outlives the track it feeds, because stopping a track
    // is not the same as the track ending: stop() calls
    // MediaStreamTrack.stop(), which by spec never raises "ended", so the
    // graph's own teardown could never have been hung off that. Releasing it
    // here is what actually frees the raw microphone (browser indicator off,
    // device available to the next getUserMedia) and destroys the RNNoise
    // worklet, instead of leaking one running on the shared context per start.
    releaseMicGraph,
    micAnnounced
  );

  const micStop = mic.stop;
  useEffect(() => {
    micStopRef.current = micStop;
  }, [micStop]);

  // "Celular como microfone": the mic follows the phone like the camera
  // does — onto its audio when it comes in, back to silence (still on) when
  // it goes, and moved when the source changes. Only ever restarts a mic
  // that is on: whether the mic is on stays the person's own choice.
  const micRef = useRef(mic);
  useEffect(() => {
    micRef.current = mic;
  });
  const micRestartPendingRef = useRef(false);
  useEffect(() => {
    restartPhoneMicRef.current = (ask) => {
      if (micRestartPendingRef.current) return;
      micRestartPendingRef.current = true;
      setTimeout(() => {
        micRestartPendingRef.current = false;
        const m = micRef.current;
        if (!m.active) return;
        // Muted (soft): the phone moving does not turn the mic back on.
        if (micSoftMutedRef.current) {
          m.stop();
          return;
        }
        askPhoneMicRef.current = ask;
        m.stop();
        void Promise.resolve(m.start()).finally(() => {
          askPhoneMicRef.current = true;
        });
      }, 0);
    };
    awaitPhoneMicRef.current = () => {
      acquirePhoneCamera("mic").then(
        () => {
          // Still standing in with silence: the phone's audio takes over.
          if (micRef.current.active && micFromPhoneRef.current && !phoneMicLiveInMicRef.current) {
            restartPhoneMicRef.current(true);
          }
        },
        // Not there in time, refused, or called off: the silence stays, and
        // the phone opening its page later still brings it in ("arrived").
        () => {}
      );
    };
  });
  useEffect(() => {
    phoneMicLiveInMicRef.current = mic.active && micFromPhoneRef.current && !phoneMicOffline;
  });
  useEffect(
    () =>
      onPhoneCameraEvent((event) => {
        const m = micRef.current;
        if (!m.active || !micFromPhoneRef.current) return;
        if (event === "ended") {
          restartPhoneMicRef.current(false);
          return;
        }
        const phone = getPhoneCameraState();
        if (phone.session && phone.micSource === (phone.session.deviceId ?? "once") && !phoneMicLiveInMicRef.current) {
          restartPhoneMicRef.current(true);
        }
      }),
    []
  );
  // Another source picked for the mic (a phone, or back to this computer's):
  // a mic that is on restarts on it; the phone it no longer uses is let go.
  const phoneMicSource = usePhoneCamera().micSource;
  const lastPhoneMicSource = useRef(phoneMicSource);
  useEffect(() => {
    if (lastPhoneMicSource.current === phoneMicSource) return;
    lastPhoneMicSource.current = phoneMicSource;
    if (micRef.current.active) restartPhoneMicRef.current(true);
    else releaseUnchosenPhoneCamera();
  }, [phoneMicSource]);
  // The relay was not up when the silence went on: ask now that it is.
  const phoneRelayConnected = usePhoneCamera().connected;
  useEffect(() => {
    if (!phoneRelayConnected || !micRef.current.active || !micFromPhoneRef.current) return;
    if (phoneMicLiveInMicRef.current || getPhoneCameraState().session) return;
    awaitPhoneMicRef.current();
  }, [phoneRelayConnected]);
  // A mic that went off lets go of the phone a moment later, unless the
  // camera is still using it (a restart keeps it).
  useEffect(() => {
    if (mic.active) return;
    const timer = setTimeout(() => {
      if (micRef.current.active) return;
      micFromPhoneRef.current = false;
      setPhoneMicOffline(false);
      setPhoneMicInUse(false);
      releasePhoneIfIdle();
    }, 5000);
    return () => clearTimeout(timer);
  }, [mic.active]);

  // Leaving the page mid-call is the same release, for the same reasons — and
  // covers a graph built by a capture whose start never completed.
  useEffect(() => {
    return () => {
      releaseMicGraph();
    };
  }, [releaseMicGraph]);

  // "Mutar sem desconectar" (experiment "mic-soft-mute").
  //
  // Muting used to be mic.stop(): every connection carrying this mic closed,
  // and unmuting was mic.start() — the device opened again, then a brand-new
  // connection negotiated with every person in the room, 150 ms apart. The
  // first second or three of whatever was said after unmuting reached nobody,
  // and anybody whose negotiation failed that time heard nothing at all until
  // CONNECT_TIMEOUT_MS and a retry later: "às vezes o áudio não sai", "um ouve
  // e o outro não".
  //
  // In the experiment, muting lets go of the microphone (device released, the
  // browser's indicator off — the privacy half of the old behaviour is kept)
  // and leaves the graph and every connection up, sending silence. Unmuting
  // opens the device into the same graph: nothing to negotiate.
  //
  // Bounded, because connections kept for a muted mic are connections every
  // other person in the room keeps too: only in rooms up to
  // SOFT_MUTE_MAX_PEERS, and let go for real after SOFT_MUTE_HOLD_MS muted.
  // Anything the graph cannot do (no graph — the context never ran; a phone as
  // the mic) falls back to the full stop, as before.
  const micSoftMuteFeature = useFeature(MIC_SOFT_MUTE_FEATURE, { track: mic.active });
  const micSoftMuteOnRef = useRef(micSoftMuteFeature.enabled);
  useEffect(() => {
    micSoftMuteOnRef.current = micSoftMuteFeature.enabled;
  }, [micSoftMuteFeature.enabled]);
  // Which capture is soft-muted. Tied to the stream rather than a plain flag so
  // that the mic going off and on again (a new stream) is never read as muted.
  const [softMutedStream, setSoftMutedStream] = useState<MediaStream | null>(null);
  const micSoftMuted = mic.active && softMutedStream !== null && softMutedStream === mic.localStream;
  const softMuteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped by anything that makes a pending unmute stale: muting again, or the
  // mic going off altogether, while the device was still opening.
  const softUnmuteSeq = useRef(0);

  const endSoftMute = useCallback(() => {
    micSoftMutedRef.current = false;
    setSoftMutedStream(null);
    if (softMuteTimer.current) clearTimeout(softMuteTimer.current);
    softMuteTimer.current = null;
  }, []);

  // The mic going off by any route — a stop, a room change, its input dying,
  // the hold running out — ends a soft mute with it. Only the refs here: the
  // state follows by itself (see softMutedStream).
  useEffect(() => {
    if (mic.active) return;
    softUnmuteSeq.current += 1;
    micSoftMutedRef.current = false;
    if (softMuteTimer.current) clearTimeout(softMuteTimer.current);
    softMuteTimer.current = null;
  }, [mic.active]);

  const turnMicOff = useCallback(() => {
    if (micSoftMutedRef.current) return;
    // Still opening: cancel the capture, there is nothing to keep.
    if (!mic.active) {
      mic.stop();
      return;
    }
    if (micSoftMuteOnRef.current) {
      const graph = micGraphRef.current;
      const roomSize = signalingClient.state.peers.length;
      if (graph && !micFromPhoneRef.current && roomSize <= SOFT_MUTE_MAX_PEERS && detachGraphInputs(graph)) {
        softUnmuteSeq.current += 1;
        micSoftMutedRef.current = true;
        setSoftMutedStream(mic.localStream);
        signalingClient.setMic(false);
        if (softMuteTimer.current) clearTimeout(softMuteTimer.current);
        softMuteTimer.current = setTimeout(() => {
          softMuteTimer.current = null;
          if (!micSoftMutedRef.current) return;
          trackFeatureEvent(MIC_SOFT_MUTE_EVENTS.expired, { feature: MIC_SOFT_MUTE_FEATURE });
          micRef.current.stop();
        }, SOFT_MUTE_HOLD_MS);
        trackFeatureEvent(MIC_SOFT_MUTE_EVENTS.mute, { feature: MIC_SOFT_MUTE_FEATURE });
        return;
      }
      trackFeatureEvent(MIC_SOFT_MUTE_EVENTS.fallback, { feature: MIC_SOFT_MUTE_FEATURE });
    }
    mic.stop();
  }, [mic]);

  const turnMicOn = useCallback(() => {
    if (!micSoftMutedRef.current) {
      mic.start();
      return;
    }
    const graph = micGraphRef.current;
    if (!graph || graph.disposed || !mic.active) {
      softUnmuteSeq.current += 1;
      endSoftMute();
      mic.stop();
      mic.start();
      return;
    }
    // On at once for the button — the device opening is the only wait left —
    // and announced to the room once there is actually something to hear.
    endSoftMute();
    const seq = ++softUnmuteSeq.current;
    const startedAt = Date.now();
    attachGraphInputs(graph, {
      deviceId: micDeviceIdRef.current,
      stereo: stereoMicRef.current,
      extraDeviceIds: extraMicDeviceIdsRef.current,
      suppressionEnabled: noiseSuppressionOnRef.current,
    }).then(
      () => {
        if (seq !== softUnmuteSeq.current) {
          // Muted again while the device opened: let it go again.
          if (micSoftMutedRef.current) detachGraphInputs(graph);
          return;
        }
        signalingClient.setMic(true);
        micRef.current.watchSendLinks();
        trackFeatureEvent(MIC_SOFT_MUTE_EVENTS.unmute, {
          feature: MIC_SOFT_MUTE_FEATURE,
          value: Math.max(1, Date.now() - startedAt),
        });
      },
      () => {
        if (seq !== softUnmuteSeq.current) return;
        // The device would not open again (unplugged, refused): off for real,
        // rather than a lit button over a graph sending silence.
        micRef.current.stop();
      }
    );
  }, [mic, endSoftMute]);

  // What a change to the capture's setup does to a mic that is on: stop and
  // start on the new setup. A soft-muted mic is off as far as the person is
  // concerned, so it just goes off properly — never back on behind their back.
  const restartLiveMic = useCallback(() => {
    const m = micRef.current;
    if (!m.active) return;
    if (micSoftMutedRef.current) {
      m.stop();
      return;
    }
    m.stop();
    m.start();
  }, []);

  const toggleMic = useCallback(() => {
    // Still opening counts as on: a click then is the person changing their
    // mind, so it cancels the capture rather than opening a second one.
    const on = (mic.active && !micSoftMutedRef.current) || mic.starting;
    setStoredMicOn(!on);
    if (on) turnMicOff();
    else turnMicOn();
  }, [mic, turnMicOff, turnMicOn]);

  /**
   * Opens or closes the mic explicitly, **without** touching the stored
   * preference.
   *
   * For a mic change that is a consequence rather than a decision — today,
   * deafening yourself, which closes the mic and reopens it when you undeafen
   * (see WatchRoom). Two things follow from that and both are deliberate:
   *
   * Explicit rather than toggleMic, because a consequence has a target state,
   * not a direction. A toggle called from an effect that ran on a value it
   * read one render ago can flip the wrong way; this cannot.
   *
   * And it leaves setStoredMicOn alone, because the stored value is what you
   * chose, and being deafened is not a choice about your microphone. Without
   * that, deafening once would persist "mic off" and you would come back to a
   * closed mic on the next visit having never asked for one.
   */
  const setMicOn = useCallback(
    (on: boolean) => {
      // Opening counts as on — deafening while the mic is still coming up
      // must cancel it, not wait for it to arrive and leave it open.
      if (((mic.active && !micSoftMutedRef.current) || mic.starting) === on) return;
      if (on) turnMicOn();
      else turnMicOff();
    },
    [mic, turnMicOn, turnMicOff]
  );

  // Switches the input device the mic captures from. If the mic is live
  // right now, restarts the capture (stop, then start) so the new device
  // actually takes effect — same trade-off phone/desktop call apps make,
  // a brief drop beats silently continuing to broadcast the old device.
  const setMicDevice = useCallback(
    (deviceId: string | null) => {
      // Picking one of this computer's mics is also leaving the phone. Marked
      // as already seen, so the source's own effect does not restart the mic
      // a second time on top of the restart below.
      if (getPhoneCameraState().micSource) {
        lastPhoneMicSource.current = null;
        setPhoneMicSource(null);
      }
      micDeviceIdRef.current = deviceId;
      setMicDeviceIdState(deviceId);
      setStoredMicDeviceId(deviceId);
      // Soft-muted: nothing to restart — the unmute opens the new device.
      if (mic.active && !micSoftMutedRef.current) {
        mic.stop();
        mic.start();
      }
    },
    [mic]
  );

  // Adds or removes an extra input. Restarts a live mic for the same reason
  // setMicDevice does: the mix is wired when the capture is built.
  const setExtraMicDevices = useCallback(
    (ids: string[]) => {
      setExtraMicDeviceIdsState(ids);
      setStoredExtraMicDeviceIds(ids);
      extraMicDeviceIdsRef.current = multiMic ? ids : [];
      // Soft-muted: the unmute opens the new set.
      if (mic.active && !micSoftMutedRef.current) {
        mic.stop();
        mic.start();
      }
    },
    [mic, multiMic]
  );

  // Flipping "Várias entradas de áudio" with extras picked changes what the
  // capture holds, so a live mic restarts on it like a device switch.
  const multiMicPrevRef = useRef(multiMic);
  useEffect(() => {
    extraMicDeviceIdsRef.current = multiMic ? extraMicDeviceIds : [];
    if (multiMicPrevRef.current === multiMic) return;
    multiMicPrevRef.current = multiMic;
    if (mic.active && !micSoftMutedRef.current && extraMicDeviceIds.length) {
      mic.stop();
      mic.start();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [multiMic]);

  // Flipping "Microfone estéreo" mid-call restarts the mic, like switching
  // device: the capture constraints change, and so does what the offers ask
  // for (see lib/opusStereo) — only a fresh set of connections carries that.
  useEffect(() => {
    setMicStereoEnabled(stereoMic);
    if (stereoMicRef.current === stereoMic) return;
    stereoMicRef.current = stereoMic;
    // The graph's channel count changes too, so a soft-muted mic cannot keep
    // it: restartLiveMic turns that one off properly instead.
    restartLiveMic();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stereoMic]);

  const setSpeakerDevice = useCallback((deviceId: string | null) => {
    setSpeakerDeviceIdState(deviceId);
    setStoredSpeakerDeviceId(deviceId);
  }, []);

  // Remote audio doesn't come out of the <audio> element while the gain graph
  // has it (see audioGain.ts), so telling only the element about the chosen
  // speaker left it playing on the system default — for anyone whose default
  // is a monitor with no speakers, that reads as "picked my headset and still
  // hear nothing". The shared context has to be pointed at it too, and where
  // it can't be, this is what makes playback fall back to the element so the
  // choice is honoured at all.
  //
  // An effect rather than a line in setSpeakerDevice above, so a device
  // restored from storage on load is applied as well as one just picked.
  useEffect(() => {
    setPreferredAudioSink(speakerDeviceId);
  }, [speakerDeviceId]);

  // Restores a returning visitor's mic-on preference — fires on mount and
  // again after a room switch (the mic itself always stops on a room
  // change, same as screen/camera share, so without this it would silently
  // stay off instead of carrying over like noise suppression/mute do).
  // Only ever reads the persisted value once per room; a manual toggle
  // afterwards is respected instead of being fought on the next render.
  //
  // Not while deafened ("silenciar microfones", also stored): that used to
  // bring somebody back with the room silenced and their own mic open — heard
  // by everyone, hearing no one, which is the one state deafening exists to
  // rule out. The room remembers the mic was on (see WatchRoom's
  // micBeforeDeafenRef) and undeafening opens it, as after a deafen made here.
  useEffect(() => {
    if (getStoredMicOn() && !getStoredMicsMuted()) mic.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room]);

  // Fetches the system-audio worklet up front, in the desktop app on a
  // machine that can use it, so that the first screen share of a session
  // doesn't spend the click's user-activation budget on a network round trip
  // and then get refused by getDisplayMedia. See
  // prewarmExcludedSystemAudio's doc comment — that failure looked exactly
  // like "clicking share does nothing", and only ever on the first try.
  // Fire-and-forget and a no-op everywhere else.
  useEffect(() => {
    prewarmExcludedSystemAudio();
  }, []);

  // Sets how loud this microphone is sent. Applied to the live graph rather
  // than by restarting the capture, so — unlike switching input device —
  // dragging the slider mid-call costs nothing: no gap, no renegotiation,
  // and the person hears the result on the other end as they move it.
  const setMicGain = useCallback((value: number) => {
    const clamped = clampMicGain(value);
    micGainRef.current = clamped;
    setMicGainState(clamped);
    setStoredMicGain(clamped);
    setGraphInputGain(micGraphRef.current, clamped);
  }, []);

  // "Tentar de novo" on a person whose audio is not reaching us (experiment
  // "mic-link-status"). "resume" is the strongest thing a listener can say: the
  // sender drops whatever connection it holds to us and builds a fresh one,
  // whatever its own side believes (see the handler in useBroadcastChannel).
  const retryMicFrom = useCallback((peerId: string) => {
    signalingClient.sendSignal(peerId, { channel: "mic", role: "viewer", kind: "resume" });
  }, []);

  const toggleNoiseSuppression = useCallback(() => {
    const next = !noiseSuppressionOnRef.current;
    noiseSuppressionOnRef.current = next;
    setNoiseSuppressionOnState(next);
    setStoredNoiseSuppressionOn(next);
    setGraphSuppressionEnabled(micGraphRef.current, next);
    trackEvent(next ? "noise_suppression_on" : "noise_suppression_off");
  }, []);

  return {
    isSharing: screen.active || camera.active,
    // The camera that is on is a phone's (see lib/phoneCamera).
    cameraFromPhone: camera.active && cameraFromPhone,
    // The mic is on and should be the phone's, which is not there: it is
    // sending silence (see the mic's capture) — the room says why.
    phoneMicOffline: mic.active && phoneMicOffline,
    startShare: screen.start,
    stopShare: screen.stop,
    localStream: screen.localStream,
    remoteStreams: screen.remoteStreams,
    shareError: screen.error,
    shareSource: screen.source,
    // Answered once per share, at the moment it starts — see
    // shareSystemAudioRef for why this one is never remembered.
    setShareSystemAudio,
    shareSystemAudioUnavailable: systemAudioUnavailable,
    // The share's capture has produced no picture at all (see
    // lib/shareFrameWatch.ts); only while the share is still on.
    shareNoFrames: shareNoFrames && screen.active,
    // The local-file slots (see useLocalFileChannel). A record rather than a
    // flat set of fields, because there are three of them and every consumer
    // wants to walk them.
    fileChannels,
    // Each slot's playback state, for the tile that renders its transport.
    localMediaSnapshots: mediaSnapshots,
    anyFileActive,
    // "Várias telas" — see lib/multiScreen.ts.
    extraScreens,
    extraScreensActive,
    addExtraScreen,
    // "Várias câmeras" — see lib/multiCamera.ts.
    extraCameras,
    extraCamerasActive,
    addExtraCamera,
    // The other lens, at the same time (see camera2 above).
    dualCamera: camera2,
    dualCameraSupported,
    startDualCamera,
    dualCameraError: nativeDualError ?? camera2.error,
    isCameraSharing: camera.active,
    startCameraShare: camera.start,
    stopCameraShare: camera.stop,
    localCameraStream: camera.localStream,
    remoteCameraStreams: camera.remoteStreams,
    cameraShareError: camera.error,
    cameraDeviceId,
    setCameraDevice,
    cameraFacing,
    setCameraFacing,
    stoppedPeers: screen.stoppedPeers,
    resumingPeers: screen.resumingPeers,
    stopWatchingPeer: screen.stopWatchingPeer,
    resumeWatchingPeer: screen.resumeWatchingPeer,
    stoppedCameraPeers: camera.stoppedPeers,
    resumingCameraPeers: camera.resumingPeers,
    stopWatchingCameraPeer: camera.stopWatchingPeer,
    resumeWatchingCameraPeer: camera.resumeWatchingPeer,
    shareResolution,
    setShareResolution,
    shareFps,
    setShareFps,
    shareBitrate,
    setShareBitrate,
    smartQualityEnabled,
    setSmartQualityEnabled,
    nativeVideoOption,
    setNativeVideoOption,
    nativeVideoMethod,
    setNativeVideoMethod,
    screenRestartNeeded,
    restartScreenShare,
    shareProfile,
    setShareProfile,
    // Live telemetry, for the share panel: measured uplink, measured content
    // cost, and whether the room currently needs anyone to relay.
    meshCapacity: capacity,

    forceRelayIce,
    forceRelayAllowed,
    toggleForceRelayIce,
    autoJoin,
    toggleAutoJoin,

    // A soft-muted mic is off for everything that asks: the buttons, the
    // sounds, push-to-talk's gate, the speaking ring.
    isMicOn: mic.active && !micSoftMuted,
    toggleMic,
    setMicOn,
    micError: mic.error,
    localMicStream: micSoftMuted ? null : mic.localStream,
    remoteMicStreams: mic.remoteStreams,
    // Per-peer audio recvPC state (origin id -> RTCPeerConnectionState) — the
    // room isn't fully "connected" the instant signaling joins; each
    // person's mic audio still needs its own peer connection to come up
    // first. Drives the "Conectando..." banner and the per-participant
    // connection-lost dot in WatchRoom.
    micConnectionStates: mic.recvConnectionStates,
    retryMicFrom,
    micDeviceId,
    setMicDevice,
    extraMicDeviceIds,
    setExtraMicDevices,
    micGain,
    setMicGain,
    // Like noiseSuppressionAvailable, only meaningful once the mic has
    // actually started.
    micGainAvailable,
    speakerDeviceId,
    setSpeakerDevice,

    noiseSuppressionOn,
    // Only meaningful once the mic has actually started — before that it's
    // just the pending preference for the next start.
    noiseSuppressionAvailable,
    toggleNoiseSuppression,
    stereoMic,
  };
}
