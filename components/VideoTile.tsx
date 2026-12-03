"use client";

import {
  memo,
  useContext,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import {
  SpeakerIcon,
  SpeakerMuteIcon,
  PipIcon,
  PipExitIcon,
  FullscreenIcon,
  FullscreenExitIcon,
  EyeIcon,
  EyeOffIcon,
  FocusIcon,
  HyperfocusIcon,
  MicIcon,
  MicOffIcon,
  HeadphonesIcon,
  HeadphonesOffIcon,
  ObsSourceIcon,
  ChartIcon,
  ClipIcon,
  RecordIcon,
  OrientationIcon,
  ZoomIcon,
  RotateLeftIcon,
  RotateRightIcon,
  FlipHorizontalIcon,
  FlipVerticalIcon,
  ResetIcon,
} from "@/components/icons";
import { MdOutlineChat, MdOutlineReportProblem, MdOutlineScreenShare, MdPauseCircleOutline } from "react-icons/md";
import { watchPresentedFrames } from "@/lib/pageHealth";
import { sendStallReport, STALL_REPORT_FEATURE } from "@/lib/stallReport";
import { ButtonSpinner } from "@/components/ButtonSpinner";
import { RecordingModal, formatDuration } from "@/components/RecordingModal";
import { markFeatureUsed } from "@/components/NewBadge";
import { ClipBuffer, TileRecorder, clipSupported, CLIP_MS } from "@/lib/clipBuffer";
import { retainStream } from "@/lib/streamUse";
import {
  TILE_EXPERIMENT_EVENTS,
  setTileExperimentMode,
  trackTileExperiment,
  useTileExperiment,
} from "@/lib/clipsMode";
import { noteClipMade } from "@/lib/clipsIdleOff";
import { FullscreenChatSlotContext } from "@/lib/fullscreenChat";
import { announceRecording } from "@/lib/recordingNotice";
import { registerTileCommands } from "@/lib/tileCommands";
import { ConnectionStatsOverlay } from "@/components/ConnectionStatsOverlay";
import { OwnStreamStatsOverlay } from "@/components/OwnStreamStatsOverlay";
import { TurnUpsellTileMessage } from "@/components/TurnUpsellNotice";
import { RemoteControlTileButton, RemoteControlTileLayer, useRemoteDriving } from "@/components/RemoteControlTile";
import type { QualityChannel } from "@/lib/qualityNegotiation";
import { VolumeSlider } from "@/components/VolumeSlider";
import { Tooltip, Popover } from "@/components/Tooltip";
import {
  NO_ORIENTATION,
  ORIENTATION_EVENTS,
  clearLocalOrientation,
  flipOrientation,
  isDefaultOrientation,
  orientationFitScale,
  rotateOrientation,
  sameOrientation,
  setLocalOrientation,
  trackOrientation,
  useLocalOrientation,
  type Orientation,
} from "@/lib/tileOrientation";
import { MAX_GAIN } from "@/lib/audioGain";
import { useGainedAudio } from "@/lib/useGainedAudio";
import { usePinchZoom } from "@/lib/usePinchZoom";
import {
  isAndroidPipAvailable,
  refreshAndroidPipSupport,
} from "@/lib/androidPictureInPicture";
import { useT } from "@/lib/useI18n";
import { useProtectedRoom } from "@/lib/captureProtection";
import { isPageHidden, onPageHiddenChange } from "@/lib/pageHidden";
import { AnnotateButton, AnnotationLayer } from "@/components/roomTools/AnnotationLayer";
import { annotatedVideoDrawer, openCanvasPip } from "@/components/roomTools/canvasPip";
import { useRoomToolsSelector, type RoomToolsState } from "@/lib/roomTools";
import { ReactionButton, ReactionFloats } from "@/components/roomTools/ReactionLayer";
import { trackFeatureEvent, useFeature } from "@/lib/features";
import { reportedSize } from "@/lib/drawnSize";
import { CONNECTING_TILE_EVENTS, CONNECTING_TILE_FEATURE, CONNECTING_TILE_SLOW_MS } from "@/lib/connectingTile";
import { ROOM_REDESIGN_EVENTS, ROOM_REDESIGN_FEATURE, trackRoomRedesignEvent } from "@/lib/roomRedesign";

function noopSubscribe() {
  return () => { };
}
function getPipSupported() {
  return typeof document !== "undefined" && Boolean(document.pictureInPictureEnabled);
}
function getPipSupportedServer() {
  return false;
}

// How long a single click on the picture waits to see whether it is really
// the first half of a double click (which is "focar" — see onDoubleClick).
// Roughly the platform double-click threshold; longer would make play/pause
// feel laggy, shorter would let a slow double click pause the video first.
const DOUBLE_CLICK_WINDOW_MS = 250;

// How long a still mouse leaves the controls up in fullscreen before they,
// and the cursor, get out of the picture's way. Any movement brings them back.
const FULLSCREEN_IDLE_MS = 3000;
// The room redesign's touch overlay (see touchOverlayAuto): how long the
// controls stay up after a tap, or after the tile first appears.
const TOUCH_OVERLAY_IDLE_MS = 3500;

const VideoTileView = memo(function VideoTileView({
  stream,
  label,
  accessibleLabel,
  badge,
  muted = false,
  forceMuted = false,
  allowUnmute = true,
  volume,
  onVolumeChange,
  onMutedChange,
  fill = false,
  compact = false,
  onStopWatching,
  stopWatchingLabel,
  onDoubleClick,
  onRenderedSizeChange,
  onVisibilityChange,
  reportUnmountAsHidden = false,
  detachWhenHidden = true,
  onFocus,
  onNativePip,
  isSpotlighted = false,
  onHyperfocus,
  isHyperfocused = false,
  hasAccount = true,
  onObsSource,
  isObsActive = false,
  overlayRightOffset = false,
  overlayLeftOffset = false,
  isMicOn,
  onToggleMic,
  micsMuted,
  onToggleMicsMuted,
  transport,
  onTogglePlay,
  connectionStats,
  ownStatsChannel,
  badgeClassName = "bg-red-500/90",
  clippable = true,
  beingRecorded = false,
  adPaused = false,
  mirrored = false,
  orientation,
  onOrientationChange,
  tileId,
  mediaKey,
  remoteControlPeerId,
  className = "",
}: {
  stream: MediaStream;
  label: ReactNode;
  // Plain-text version of `label` for aria-label/title attributes, which
  // can't render a component (DisplayUserName) the way `label` itself can.
  // Defaults to a generic phrase when the caller has nothing better.
  accessibleLabel?: string;
  badge?: string;
  // Extra classes for the root tile — e.g. WatchRoom's spotlight grid span.
  className?: string;
  muted?: boolean;
  allowUnmute?: boolean;
  // Silenced from outside, on top of the tile's own mute and without moving
  // its dial — "Silenciar fontes" for a file somebody plays for the room (see
  // lib/mediaSourcesMute).
  forceMuted?: boolean;
  // Up to audioGain.ts's MAX_GAIN (300%) — see useGainedAudio below.
  volume?: number;
  onVolumeChange?: (volume: number) => void;
  // Told whenever the viewer turns this tile's sound on or off (the button,
  // or the slider reaching or leaving zero), so the caller can remember it.
  // `muted` is only the starting value.
  onMutedChange?: (muted: boolean) => void;
  // Reports how large this tile is actually drawn, in CSS pixels. The viewer
  // uses it to ask the broadcaster for a matching quality tier (see
  // qualityNegotiation) — in a 30-person grid each tile is ~320px wide, so
  // without this the sender is encoding 1080p and throwing ~95% of those
  // pixels away, on their CPU and their uplink both. Omitted for the local
  // preview, which nobody is sending to us.
  onRenderedSizeChange?: (width: number, height: number) => void;
  // Told whenever this tile enters or leaves the screen — scrolled out of the
  // pane, or the whole page put in the background. What the room does with it
  // is drop the peer's quality tier and, if it stays away, stop receiving from
  // them altogether (see WatchRoom's tileVisibility). Omitted where nobody is
  // watching visibility.
  onVisibilityChange?: (visible: boolean) => void;
  // Also tell onVisibilityChange "hidden" when this tile goes away altogether
  // (hidden by the person, or hyperfocus on another tile). Off by default,
  // because for a remote tile going away means the stream went away and
  // there is nothing left to tell.
  reportUnmountAsHidden?: boolean;
  // Whether to release the stream from the element while off screen. On by
  // default: an attached <video> keeps decoding every frame whether or not
  // anyone can see it, which in a room full of shares is the single largest
  // thing this client does for no reason. Passed false for the local preview,
  // where the capture runs regardless and detaching buys nothing.
  detachWhenHidden?: boolean;
  // When true (the lone tile in the room), grow to fill the available
  // space instead of staying locked to a 16:9 card like the grid view.
  fill?: boolean;
  // A thumbnail rather than a tile — see the filmstrip under the stage in
  // WatchRoom's "Focar". Drops the control cluster and shrinks the name, both
  // for the same reason: at 200px wide there is no room for eight buttons,
  // and on a touchscreen (where the cluster has no hover to hide behind and
  // so is always on) they would cover the picture entirely. Whatever wraps a
  // compact tile is expected to be what handles a click on it.
  compact?: boolean;
  // Only passed for remote peers — lets the viewer stop receiving this
  // specific stream (see WatchRoom/useRoomMedia) without affecting anyone
  // else's tile. Omitted for the local "Você" tile, which has nothing to
  // stop watching.
  onStopWatching?: () => void;
  // What that button says, when "parar de assistir" is not quite it — on our
  // own preview it hides the tile, and the share itself goes on.
  stopWatchingLabel?: string;
  onDoubleClick?: () => void;
  // "Focar": grow this tile and shrink the rest, without touching anyone's
  // connection — see WatchRoom's spotlightId. Omitted where focusing makes
  // no sense (e.g. the admin moderation viewer).
  onFocus?: () => void;
  // Enter Android's window-level picture-in-picture with this tile. Given
  // only by screens that can strip themselves down to one tile first — see
  // WatchRoom. Its absence is what keeps the button hidden in the admin
  // moderation viewer, which has no such layout.
  onNativePip?: (aspectRatio: number) => void;
  isSpotlighted?: boolean;
  // "Hiperfoco": grow this tile to near-fullscreen and actively disconnect
  // every other transmission to free up bandwidth/CPU — see WatchRoom's
  // hyperfocusId/enterHyperfocus.
  onHyperfocus?: () => void;
  isHyperfocused?: boolean;
  hasAccount?: boolean;
  onObsSource?: () => void;
  isObsActive?: boolean;
  overlayRightOffset?: boolean;
  // The left-hand mirror of overlayRightOffset: set on the tile in the
  // top-left corner while the collapsed participants sidebar's floating
  // "expand" button sits over it, so the left cluster clears that button.
  overlayLeftOffset?: boolean;
  // The page's own mic controls (see WatchRoom's isMicOn/toggleMic and
  // micsMuted/toggleMicsMuted) — normally reachable from the header, but the
  // header is outside the element the Fullscreen API puts on screen when a
  // tile goes fullscreen on mobile. Surfacing them here, alongside the
  // fullscreen-tap-to-reveal controls below, is what keeps them reachable
  // once the header disappears. Omitted where a tile has no business
  // exposing them (e.g. the admin moderation viewer).
  isMicOn?: boolean;
  onToggleMic?: () => void;
  micsMuted?: boolean;
  onToggleMicsMuted?: () => void;
  // A strip of controls belonging to whatever is *inside* this tile, drawn
  // just above the name bar — today, the transport for a local file being
  // played into the room (see LocalMediaControls). Revealed the same way as
  // the button cluster in the corner (hover, or a tap on touch), so it does
  // not sit over the picture. Dropped in `compact`, where there is no room.
  transport?: ReactNode;
  // Click in the middle of the picture to pause/resume, the way every video
  // player works. Only passed where there is something a click could pause —
  // a local file this viewer may drive (see LocalMediaControls) — never for a
  // live transmission, which has no pause to offer.
  onTogglePlay?: () => void;
  // Which connection this tile's picture arrives on, for the "Estatísticas da
  // conexão" panel (see ConnectionStatsOverlay). Only passed for a remote
  // peer's live transmission — there is no connection behind a local preview.
  connectionStats?: { channel: QualityChannel; originId: string };
  // The same button on our own tile, opening "Sua transmissão" instead: the
  // sending side of this channel (see OwnStreamStatsOverlay).
  ownStatsChannel?: QualityChannel;
  // The badge's colour. Red by default, which reads as "live" — a video
  // source is not live in that sense and says so in its own colour.
  badgeClassName?: string;
  // Keep a rolling buffer so "clipar os últimos 30s" can save what just
  // happened (see lib/clipBuffer), and allow "gravar". Each only while its
  // experiment is on (see lib/clipsMode); this opts a single tile out of both.
  clippable?: boolean;
  // Our own transmission, while somebody in the room is recording it (see
  // lib/recordingNotice): drawn with a red frame.
  beingRecorded?: boolean;
  // The broadcaster's picture is paused until they watch an ad or buy Pro
  // (see lib/broadcastAdGate.ts). Covered rather than removed: the tile, its
  // connection and its place in the grid all stay exactly where they were, so
  // the moment it clears the picture is simply back.
  //
  // The cover is drawn here rather than left to the black frames arriving
  // over the wire, and that is the whole point of the flag. Black video with
  // no explanation is indistinguishable from a broadcast that has broken, and
  // the person watching would spend the next minute asking about it in chat.
  adPaused?: boolean;
  // Show the picture flipped left-to-right — only the local preview of our own
  // front camera. What the room receives is never flipped.
  mirrored?: boolean;
  // "Girar/inverter" (see lib/tileOrientation.ts): the quarter turn and the
  // flips the *broadcaster* asked the whole room for, if any. This viewer's
  // own turn of the same tile — kept here, never announced — overrides it.
  orientation?: Orientation | null;
  // Only on a tile of our own: turning/flipping it for everybody watching.
  // Its presence is what puts the "para todos" half in the tile's orientation
  // panel, so a viewer never sees controls over somebody else's picture.
  onOrientationChange?: (orientation: Orientation) => void;
  // The room's id for this tile (see WatchRoom's RoomTile), under which the
  // clip/record keyboard shortcuts reach it (see lib/tileCommands).
  tileId?: string;
  // The same for everybody in the room ("screen:<connection>"…) — which
  // media the screen notes and reactions are aimed at. Absent: neither.
  mediaKey?: string;
  // "Controle remoto" (see lib/remoteControl.ts): the connection whose screen
  // this tile shows, on someone else's main screen tile only. Gives the tile
  // its "Pedir controle" button, the surface that drives their computer, and
  // the "Fulano está controlando" label.
  remoteControlPeerId?: string;
}) {
  const t = useT();
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isMuted, setIsMuted] = useState(muted);
  const [internalVolume, setInternalVolume] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // "Chat na tela cheia" (see lib/fullscreenChat). Where the room offers it,
  // fullscreen goes to rootRef — the tile *and* a column beside it — instead
  // of the tile alone; `wrapped` says that is the fullscreen in effect, and
  // gives rootRef a box of its own (outside it is `display: contents`, so the
  // grid never knows it is there).
  const setChatSlot = useContext(FullscreenChatSlotContext);
  const rootRef = useRef<HTMLDivElement>(null);
  const [wrapped, setWrapped] = useState(false);
  // Hover has no equivalent on a touchscreen, so the tap-to-toggle below is
  // the only way to reveal controls once native fullscreen swallows the
  // header — defaults to hidden on entry so the video actually gets the
  // whole screen instead of a permanent button bar across it.
  const [fullscreenControlsVisible, setFullscreenControlsVisible] = useState(false);
  // The mouse's side of the same problem. Outside fullscreen hover reveals the
  // controls, but a fullscreen tile is the whole screen, so the pointer is
  // always "hovering" it and the controls would never leave. There they follow
  // the mouse moving instead — see the idle timer below.
  const [fullscreenMouseActive, setFullscreenMouseActive] = useState(true);
  // Room redesign (lib/roomRedesign): on touch the controls and the name used
  // to sit over the picture for good outside fullscreen, since there is no
  // hover to reveal them. Now they work the way a phone video player does —
  // up for a moment when the tile appears, then a tap on the picture shows
  // them and they leave again by themselves. Exposure is counted by the room.
  const roomRedesign = useFeature(ROOM_REDESIGN_FEATURE, { track: false }).enabled;
  const [touchOverlayVisible, setTouchOverlayVisible] = useState(true);
  const touchOverlayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isPiP, setIsPiP] = useState(false);
  // While the room's screen notes are open, the browser's video PiP would
  // leave them behind — so the picture goes to a PiP of the page's own (a
  // browser window where there is Document PiP, a floating box otherwise),
  // with the notes drawn over it. Only to watch.
  const annotating = useRoomToolsSelector(selectAnnotating);
  const [notesPip, setNotesPip] = useState(false);
  const closeNotesPipRef = useRef<(() => void) | null>(null);
  useEffect(() => () => closeNotesPipRef.current?.(), []);
  const [statsOpen, setStatsOpen] = useState(false);
  const clipBufferRef = useRef<ClipBuffer | null>(null);
  const [clipping, setClipping] = useState(false);
  const clipsMode = useTileExperiment("clips");
  const recordingMode = useTileExperiment("recording");
  // "Girar/inverter" — the panel behind the button in the corner.
  const orientationMode = useTileExperiment("orientation");
  // Exposure counted only once the chat button is actually on screen.
  const fullscreenChat = useTileExperiment("fullscreenChat", { track: isFullscreen && wrapped });
  const chatButtonShown = isFullscreen && wrapped && fullscreenChat.available;
  const chatShown = chatButtonShown && fullscreenChat.on;
  const [orientationOpen, setOrientationOpen] = useState(false);
  const localOrientation = useLocalOrientation(tileId);
  const broadcastOrientation = orientation ?? null;
  // The viewer's own turn wins over the broadcaster's: somebody who already
  // tilted this tile to suit themselves must not have it yanked around when
  // the broadcaster gets round to fixing it at the source.
  const shownOrientation = localOrientation ?? broadcastOrientation ?? NO_ORIENTATION;
  // Memoised on its three fields: the tile re-renders on plenty of things
  // that have nothing to do with the picture's angle, and a fresh object each
  // time would rewrite the video's transform on every one of them.
  const appliedOrientation = useMemo(
    () => ({
      rotation: shownOrientation.rotation,
      flipX: shownOrientation.flipX,
      flipY: shownOrientation.flipY,
    }),
    [shownOrientation.rotation, shownOrientation.flipX, shownOrientation.flipY]
  );
  const canOrient = Boolean(tileId) && !compact && orientationMode.active;
  // The zoom bar, same experiment as the panel above. Only where the picture
  // is big enough for zooming into it to mean anything — on the stage, in
  // hyperfocus, or in fullscreen — and only for a pointer: a touchscreen
  // already pinches, and a second way in would just cover the video.
  // The room tools' buttons go to the bottom bar in focus, on a phone too.
  const toolButtonsBelow = isSpotlighted || isHyperfocused || isFullscreen;
  const canZoom = !compact && orientationMode.active && (isFullscreen || isSpotlighted || isHyperfocused);
  const canClip = clippable && clipsMode.active && clipSupported();
  const canRecord = clippable && recordingMode.active && clipSupported();
  // "Gravar": a recording from one click to the next, shown afterwards in a
  // modal to watch back and download (see RecordingModal).
  const recorderRef = useRef<TileRecorder | null>(null);
  const [recordingSince, setRecordingSince] = useState<number | null>(null);
  const [recordingNow, setRecordingNow] = useState(0);
  // A finished recording or clip, waiting in the preview modal to be
  // watched back and downloaded.
  const [recording, setRecording] = useState<{ blob: Blob; durationMs: number; kind: "clip" | "recording" } | null>(null);
  useEffect(() => {
    if (recordingSince === null) return;
    const id = setInterval(() => setRecordingNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [recordingSince]);
  // Somebody else's transmission: they get told, for as long as it lasts, that
  // it is being recorded and by whom (see lib/recordingNotice).
  const recordedPeer = connectionStats?.originId;
  const recordedChannel = connectionStats?.channel;
  // Frames this tile really paints, for quality telemetry: a picture that
  // arrives and is never painted looked fine in every stat we had (see
  // lib/pageHealth). Somebody else's picture only.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !recordedPeer || !recordedChannel) return;
    return watchPresentedFrames(video, String(recordedChannel), recordedPeer);
  }, [recordedPeer, recordedChannel]);
  // "Travou?" (experiment sq-stall-report, see lib/stallReport): sends the
  // last minute of this picture the moment somebody sees it stutter.
  const stallReportOn = useFeature(STALL_REPORT_FEATURE, { track: Boolean(connectionStats) }).enabled && Boolean(connectionStats);
  const [stallNote, setStallNote] = useState<string | null>(null);
  const [stallSending, setStallSending] = useState(false);
  useEffect(() => {
    if (!stallNote) return;
    const id = setTimeout(() => setStallNote(null), 4000);
    return () => clearTimeout(id);
  }, [stallNote]);
  const reportStall = async () => {
    if (!recordedPeer || !recordedChannel || stallSending) return;
    setStallSending(true);
    const result = await sendStallReport(String(recordedChannel), recordedPeer);
    setStallSending(false);
    setStallNote(
      t(
        result === "sent"
          ? "videoTile.stallReportSent"
          : result === "too-soon"
            ? "videoTile.stallReportTooSoon"
            : "videoTile.stallReportFailed"
      )
    );
  };
  const isRecording = recordingSince !== null;
  // A recording goes on while the tile is out of sight, so its frames have to
  // keep coming (see lib/streamUse).
  useEffect(() => {
    if (!isRecording || !stream) return;
    return retainStream(stream);
  }, [isRecording, stream]);
  useEffect(() => {
    if (!isRecording || !recordedPeer || !recordedChannel) return;
    return announceRecording(recordedPeer, String(recordedChannel));
  }, [isRecording, recordedPeer, recordedChannel]);
  const stopRecording = async () => {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    setRecordingSince(null);
    if (!recorder) return;
    const result = await recorder.stop();
    trackTileExperiment(TILE_EXPERIMENT_EVENTS.recording.stop, (Date.now() - recorder.startedAt) / 1000);
    if (result) setRecording({ ...result, kind: "recording" });
  };
  const toggleRecording = () => {
    if (recorderRef.current) {
      void stopRecording();
      return;
    }
    try {
      const recorder = new TileRecorder(stream);
      recorderRef.current = recorder;
      trackTileExperiment(TILE_EXPERIMENT_EVENTS.recording.start);
      markFeatureUsed("room-recording");
      setRecordingSince(recorder.startedAt);
      setRecordingNow(recorder.startedAt);
    } catch {
      recorderRef.current = null;
    }
  };
  // The stream going away (the share ending, the tile closing, the mode being
  // switched off) ends the recording and still shows what was captured.
  const stopRecordingRef = useRef(stopRecording);
  stopRecordingRef.current = stopRecording;
  useEffect(() => {
    if (!canRecord) return;
    return () => {
      if (recorderRef.current) void stopRecordingRef.current();
    };
  }, [canRecord, stream]);
  // The keyboard shortcuts' way in. Refs, so the registration does not churn
  // on every render.
  const commandsRef = useRef({ clip: () => {}, toggleRecord: () => {} });
  useEffect(() => {
    if (!tileId) return;
    return registerTileCommands(tileId, (command) => {
      if (command === "clip") commandsRef.current.clip();
      else commandsRef.current.toggleRecord();
    });
  }, [tileId]);
  const handleClip = async () => {
    const buffer = clipBufferRef.current;
    if (!buffer || clipping) return;
    setClipping(true);
    try {
      const result = await buffer.clip();
      if (result) {
        trackTileExperiment(TILE_EXPERIMENT_EVENTS.clips.create, result.durationMs / 1000);
        markFeatureUsed("room-clips");
        noteClipMade();
        setRecording({ ...result, kind: "clip" });
      }
    } finally {
      setClipping(false);
    }
  };
  // Video keeps showing the last frame's black backdrop until the stream
  // actually has data flowing — surface that gap as a spinner instead of a
  // blank black tile, and reset it whenever the stream is swapped out.
  const [isVideoLoading, setIsVideoLoading] = useState(true);
  const browserPipSupported = useSyncExternalStore(
    noopSubscribe,
    getPipSupported,
    getPipSupportedServer
  );
  // The Android shell has no browser PiP (see lib/androidPictureInPicture.ts)
  // and floats the whole app window instead. Asked once, on mount, because
  // the answer is about hardware and cannot change while the app runs.
  const [androidPipSupported, setAndroidPipSupported] = useState(() =>
    isAndroidPipAvailable()
  );
  useEffect(() => {
    let cancelled = false;
    void refreshAndroidPipSupport().then((ok) => {
      if (!cancelled) setAndroidPipSupported(ok);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  // One button, two entirely different mechanisms behind it. The Android one
  // needs the page stripped to this tile before the window floats, which only
  // the screen holding the layout can do — hence the callback rather than
  // something this component could carry out itself.
  // Never in a protected room: the floating window is a window of its own,
  // outside the capture protection (see lib/captureProtection.ts).
  const protectedRoom = useProtectedRoom();
  const pipSupported = !protectedRoom && (browserPipSupported || (androidPipSupported && Boolean(onNativePip)));

  // Pinch to zoom, only once the tile owns the whole screen. A phone looking
  // at somebody's shared 1440p desktop is reading text at a tenth of its
  // size, and the browser's own pinch does nothing inside a fullscreen
  // element — see lib/usePinchZoom.ts.
  const pinchZoom = usePinchZoom({
    containerRef,
    videoRef,
    enabled: isFullscreen,
    zoomEnabled: canZoom,
    mirrored,
    orientation: appliedOrientation,
  });

  // Resetting the spinner is derived state, not a side effect: it is a pure
  // function of "the stream changed". React's documented pattern for that is
  // to adjust during render, which is also cheaper than the effect version —
  // the effect committed a render with the *old* loading flag and then
  // immediately re-rendered, and in a 30-tile room with people joining and
  // leaving that doubled render happened constantly.
  const [renderedStream, setRenderedStream] = useState(stream);
  if (renderedStream !== stream) {
    setRenderedStream(stream);
    setIsVideoLoading(true);
  }

  // Whether this tile is within the scrolling pane, and whether the page is
  // being looked at. Both start true so the first paint attaches immediately
  // rather than flashing an empty tile while the observer's first callback
  // is waiting for a frame.
  const [onScreen, setOnScreen] = useState(true);
  const [pageVisible, setPageVisible] = useState(true);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => setOnScreen(entries[entries.length - 1]?.isIntersecting ?? true),
      // A generous margin because the two directions are not symmetric:
      // detaching is instant, while re-attaching costs a decode before there
      // is a picture. Better to keep a row just out of view alive than to
      // show a hole where a tile should already be.
      { threshold: 0, rootMargin: "200px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    // lib/pageHidden rather than the document: the desktop app's document
    // says "visible" through a minimise, which is when this matters most.
    const onVis = () => setPageVisible(!isPageHidden());
    onVis();
    return onPageHiddenChange(onVis);
  }, []);

  // Picture-in-picture and fullscreen are both showing this video somewhere
  // the observers cannot see — PiP survives the page being backgrounded, and
  // that is the whole point of it. Detaching either would blank the one thing
  // actually being watched.
  const visible = (onScreen && pageVisible) || isPiP || notesPip || isFullscreen;

  // The clip buffer runs only for a tile that is on screen. It is several
  // MediaRecorders at once, re-encoding the stream (about 4 encoders and
  // ~30 MB per tile), and it used to run for every clippable tile in the
  // room, including the ones scrolled out of view. The page being hidden does
  // *not* stop it, unlike the video above: the desktop app's clip shortcut is
  // global, pressed from inside a game with this window minimised, and has to
  // find the last 30 seconds there.
  const clipBuffering = canClip && (onScreen || isPiP || isFullscreen);
  useEffect(() => {
    if (!clipBuffering || !stream) return;
    const buffer = new ClipBuffer(stream);
    clipBufferRef.current = buffer;
    // The page being hidden does not stop this, so the sender has to keep
    // encoding for us through it (see lib/streamUse).
    const release = retainStream(stream);
    return () => {
      release();
      buffer.dispose();
      if (clipBufferRef.current === buffer) clipBufferRef.current = null;
    };
  }, [clipBuffering, stream]);

  // Attaching the stream to the element stays an effect: that genuinely is a
  // side effect on a DOM node.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    // Releasing the stream stops this tile decoding and compositing while it
    // is off screen — but never for a stream with sound in it, whichever path
    // is playing that sound.
    //
    // useGainedAudio runs the audio through a Web Audio graph built from the
    // stream and mutes the element. That graph is *not* immune to the element
    // going away: Chromium only pulls a remote WebRTC audio track while some
    // media element is attached to it (crbug 933677 — a MediaStreamSource fed
    // by a peer connection and nothing else is silent). So releasing a muted
    // element took the share's sound with it the moment the page was hidden:
    // the Android app sent to the background ("quando a tela fica em segundo
    // plano não sai mais som da transmissão", ticket 1435), the desktop app
    // minimised. The voices were never affected — they play through <audio>
    // elements that nothing detaches — which is why only the share went quiet.
    //
    // Keeping it attached costs next to nothing: a hidden tile reports itself
    // hidden (onVisibilityChange below), the sender stops sending it video,
    // and there is nothing left to decode. Muted or not, the element is what
    // keeps the audio flowing.
    const carriesAudio = stream !== null && stream.getAudioTracks().length > 0;
    const release = detachWhenHidden && !visible && !carriesAudio;
    video.srcObject = release ? null : stream;
    return () => {
      video.srcObject = null;
    };
  }, [stream, visible, detachWhenHidden]);

  const visibilityCallbackRef = useRef(onVisibilityChange);
  useEffect(() => {
    visibilityCallbackRef.current = onVisibilityChange;
  }, [onVisibilityChange]);
  // Through a ref so a parent passing a fresh arrow every render does not
  // turn this into a report per render.
  useEffect(() => {
    visibilityCallbackRef.current?.(visible);
  }, [visible]);
  const reportUnmountRef = useRef(reportUnmountAsHidden);
  useEffect(() => {
    reportUnmountRef.current = reportUnmountAsHidden;
  }, [reportUnmountAsHidden]);
  useEffect(
    () => () => {
      // The latest callback on purpose: whatever the parent last handed in.
      if (reportUnmountRef.current) visibilityCallbackRef.current?.(false);
    },
    []
  );

  useGainedAudio(videoRef, stream, volume ?? internalVolume, isMuted || forceMuted);

  useEffect(() => {
    const video = videoRef.current;

    function onFullscreenChange() {
      const element = document.fullscreenElement;
      const nowWrapped = element !== null && element === rootRef.current;
      const nowFullscreen = nowWrapped || element === containerRef.current;
      setWrapped(nowWrapped);
      setIsFullscreen(nowFullscreen);
      if (nowFullscreen) {
        setFullscreenControlsVisible(false);
        // Arrived here by clicking a button, so the mouse is right there — show
        // the controls and let the idle timer take them away.
        setFullscreenMouseActive(true);
      }
    }

    function onWebkitBeginFullscreen() {
      setIsFullscreen(true);
      setFullscreenControlsVisible(false);
    }

    function onWebkitEndFullscreen() {
      setIsFullscreen(false);
    }

    document.addEventListener("fullscreenchange", onFullscreenChange);

    video?.addEventListener(
      "webkitbeginfullscreen",
      onWebkitBeginFullscreen
    );

    video?.addEventListener(
      "webkitendfullscreen",
      onWebkitEndFullscreen
    );

    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);

      video?.removeEventListener(
        "webkitbeginfullscreen",
        onWebkitBeginFullscreen
      );

      video?.removeEventListener(
        "webkitendfullscreen",
        onWebkitEndFullscreen
      );
    };
  }, []);

  // The fullscreen idle timer for a mouse: every movement (or key press) shows
  // the controls again and restarts the countdown. Touch is left to the
  // tap-to-toggle in handleVideoTap — a tap fires pointer events too, and
  // letting them in here would reveal what that tap was trying to hide.
  useEffect(() => {
    const container = containerRef.current;
    if (!isFullscreen || !container) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    function scheduleHide() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(function hide() {
        // Still resting on a button (or holding the volume slider): pulling
        // the control out from under the cursor would be worse than leaving
        // it up. Check again later instead.
        if (container?.querySelector("[data-tile-controls]:hover")) {
          timer = setTimeout(hide, FULLSCREEN_IDLE_MS);
          return;
        }
        timer = null;
        setFullscreenMouseActive(false);
      }, FULLSCREEN_IDLE_MS);
    }
    function wake() {
      setFullscreenMouseActive(true);
      scheduleHide();
    }
    function onKey(e: KeyboardEvent) {
      // Typing in the chat beside the picture is not asking for its controls.
      if (e.target instanceof Element && e.target.closest("[data-fullscreen-chat]")) return;
      wake();
    }
    function onPointer(e: PointerEvent) {
      if (e.pointerType === "mouse") wake();
    }
    scheduleHide();
    container.addEventListener("pointermove", onPointer);
    container.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      if (timer) clearTimeout(timer);
      container.removeEventListener("pointermove", onPointer);
      container.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [isFullscreen]);

  // Watches the <video> itself rather than the container: the container may
  // be letterboxed around a differently-shaped video, and it is the video's
  // own drawn size that decides how many pixels are actually useful.
  // ResizeObserver (not a resize listener) because most size changes here
  // come from layout — the grid reflowing as people join, fullscreen, PiP —
  // and never fire a window resize at all.
  //
  // The element's box is not the picture either: it is object-contain, so a
  // picture of another shape is drawn smaller, with bars, and a phone held
  // upright reported a box taller than any tier. In experiment sq-drawn-size
  // the picture is what is reported (see lib/drawnSize), which also has to be
  // done again when the picture changes shape: the video's own "resize".
  // Held in a ref so callers may pass an inline arrow without tearing down
  // and rebuilding the observer on every single render.
  const sizeCallbackRef = useRef(onRenderedSizeChange);
  useEffect(() => {
    sizeCallbackRef.current = onRenderedSizeChange;
  }, [onRenderedSizeChange]);

  // A pinch zoom or a quarter turn is a transform, which no layout size includes: what it
  // does to the picture goes in separately, and the size is reported again when it changes.
  const zoomRef = useRef({ scale: 1, rotation: 0 as Orientation["rotation"] });
  const reportSizeRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    zoomRef.current = { scale: pinchZoom.scale, rotation: appliedOrientation.rotation };
    reportSizeRef.current?.();
  }, [pinchZoom.scale, appliedOrientation.rotation]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let box: { width: number; height: number } | null = null;
    const seen = { counted: false };
    const report = () => {
      if (!box) return;
      const { scale, rotation } = zoomRef.current;
      const fit = orientationFitScale(rotation, box.width, box.height, video.videoWidth, video.videoHeight);
      const size = reportedSize(box.width, box.height, video, seen, scale * fit);
      sizeCallbackRef.current?.(Math.round(size.width), Math.round(size.height));
    };
    reportSizeRef.current = report;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      box = { width: rect.width, height: rect.height };
      report();
    });
    observer.observe(video);
    video.addEventListener("resize", report);
    return () => {
      reportSizeRef.current = null;
      observer.disconnect();
      video.removeEventListener("resize", report);
    };
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onEnter = () => setIsPiP(true);
    const onLeave = () => setIsPiP(false);
    video.addEventListener("enterpictureinpicture", onEnter);
    video.addEventListener("leavepictureinpicture", onLeave);
    return () => {
      video.removeEventListener("enterpictureinpicture", onEnter);
      video.removeEventListener("leavepictureinpicture", onLeave);
    };
  }, []);

  type WebkitVideo = HTMLVideoElement & {
    webkitSupportsFullscreen?: boolean;
    webkitDisplayingFullscreen?: boolean;
    webkitEnterFullscreen?: () => void;
  };

  async function toggleFullscreen() {
    const video = videoRef.current;
    const container = containerRef.current;

    if (!video || !container) return;

    const webkitVideo = video as WebkitVideo;

    // iPhone / Safari
    if (webkitVideo.webkitSupportsFullscreen) {
      if (webkitVideo.webkitDisplayingFullscreen) {
        return;
      }

      webkitVideo.webkitEnterFullscreen?.();
      return;
    }

    // Chrome / Safari desktop / Android etc.
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (setChatSlot && rootRef.current) {
        // A `display: contents` element has no box to put on screen, so it
        // gets one first — synchronously, while the click still counts as
        // the gesture the Fullscreen API asks for.
        flushSync(() => setWrapped(true));
        await rootRef.current.requestFullscreen();
      } else {
        await container.requestFullscreen();
      }
    } catch (error) {
      setWrapped(document.fullscreenElement !== null && document.fullscreenElement === rootRef.current);
      console.error("Fullscreen error:", error);
    }
  }

  async function togglePiP() {
    // Android first: where both look available, the native one is the only
    // one that actually works there.
    if (androidPipSupported && onNativePip) {
      const video = videoRef.current;
      // The shape of what is being watched, so the floating window matches
      // it. Falls back to 16:9 before the first frame has arrived, when the
      // element reports 0x0.
      const ratio =
        video && video.videoWidth > 0 && video.videoHeight > 0
          ? video.videoWidth / video.videoHeight
          : 16 / 9;
      onNativePip(ratio);
      return;
    }
    if (closeNotesPipRef.current) {
      closeNotesPipRef.current();
      return;
    }
    // The video's own PiP would leave the notes behind: the picture is drawn
    // with the notes over it, and that is what floats (see canvasPip).
    if (mediaKey && annotating && videoRef.current && !document.pictureInPictureElement) {
      const close = await openCanvasPip(annotatedVideoDrawer(videoRef.current, mediaKey), {
        onClose: () => {
          closeNotesPipRef.current = null;
          setNotesPip(false);
        },
      });
      closeNotesPipRef.current = close;
      setNotesPip(close !== null);
      if (close) return;
    }
    if (!videoRef.current) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await videoRef.current.requestPictureInPicture();
      }
    } catch {
      // ignored - PiP requires a direct user gesture and may be unsupported
    }
  }

  function handleVolumeChange(nextVolume: number) {
    if (volume === undefined) setInternalVolume(nextVolume);
    onVolumeChange?.(nextVolume);
    setIsMuted(nextVolume === 0);
    if ((nextVolume === 0) !== isMuted) onMutedChange?.(nextVolume === 0);
  }

  // A single click on the picture is play/pause, and a *double* click is
  // "focar" (see onDoubleClick on the container). A double click fires its
  // first click too, so acting immediately would pause and resume on every
  // attempt to focus something. The single-click action therefore waits out
  // the double-click window, and the second click cancels it — but only while
  // there is a double click to wait for, which is exactly what the room's
  // "duplo clique para deixar em foco" setting decides by passing
  // `onDoubleClick` or not.
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
    };
  }, []);

  // Tapping the video itself — not one of the buttons layered over it,
  // which are siblings rather than descendants of <video> so their clicks
  // never reach this handler — toggles the controls while fullscreen. Outside
  // fullscreen the existing hover/touch-always-on behavior is untouched.
  const touchOverlayAuto = roomRedesign && !isFullscreen;
  function showTouchOverlay() {
    setTouchOverlayVisible(true);
    if (touchOverlayTimerRef.current) clearTimeout(touchOverlayTimerRef.current);
    touchOverlayTimerRef.current = setTimeout(() => {
      touchOverlayTimerRef.current = null;
      setTouchOverlayVisible(false);
    }, TOUCH_OVERLAY_IDLE_MS);
  }
  function hideTouchOverlay() {
    if (touchOverlayTimerRef.current) clearTimeout(touchOverlayTimerRef.current);
    touchOverlayTimerRef.current = null;
    setTouchOverlayVisible(false);
  }
  // The first look: up when the tile arrives (so it is clear there is
  // something to tap for), gone a moment later.
  useEffect(() => {
    if (!touchOverlayAuto) return;
    const id = setTimeout(() => setTouchOverlayVisible(false), TOUCH_OVERLAY_IDLE_MS);
    return () => clearTimeout(id);
  }, [touchOverlayAuto]);
  useEffect(
    () => () => {
      if (touchOverlayTimerRef.current) clearTimeout(touchOverlayTimerRef.current);
    },
    []
  );

  function handleVideoTap() {
    // A one-finger drag on a zoomed picture still ends in a click. That click
    // is the tail of a pan, not a tap, and revealing the controls on it would
    // make the picture impossible to move without them flashing up.
    if (pinchZoom.consumeGesture()) return;
    if (isFullscreen) {
      // In fullscreen a tap is how a touch device reveals the controls at
      // all, and that has to keep working — there is no hover to fall back
      // on and no other way back to the buttons.
      setFullscreenControlsVisible((v) => !v);
      return;
    }
    // Room redesign, touch: the tap is the way to the controls, as in
    // fullscreen. Play/pause is in the transport those controls bring up.
    if (touchOverlayAuto && window.matchMedia("(hover: none)").matches) {
      if (touchOverlayVisible) {
        hideTouchOverlay();
      } else {
        showTouchOverlay();
        trackRoomRedesignEvent(ROOM_REDESIGN_EVENTS.tileTap);
      }
      return;
    }
    if (!onTogglePlay) return;
    // Nothing is listening for a double click (the room's "duplo clique para
    // deixar em foco" is off — see WatchRoom), so there is nothing to wait
    // for and the pause happens on the press.
    if (!onDoubleClick) {
      onTogglePlay();
      return;
    }
    if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      onTogglePlay();
    }, DOUBLE_CLICK_WINDOW_MS);
  }

  function handleVideoDoubleTap() {
    // Whatever the single click had queued is not what was meant.
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
  }

  commandsRef.current = {
    clip: () => {
      if (canClip) void handleClip();
    },
    toggleRecord: () => {
      if (canRecord) toggleRecording();
    },
  };
  const nameForLabel = accessibleLabel ?? t("videoTile.thisBroadcast");
  // A mouse's hover already reveals/hides controls perfectly well, in or out
  // of fullscreen, so that behavior (the `[@media(hover:hover)]` fragment
  // below) is left untouched. It's touch devices — no hover to speak of —
  // that need the tap-to-toggle: outside fullscreen they fall back to
  // always-on (nothing else can reveal them there), but inside fullscreen
  // that would just paper the video in permanent buttons, so they start
  // hidden and only appear once handleVideoTap flips them on.
  // Hover stops meaning anything once the tile is the whole screen, though, so
  // in fullscreen a mouse gets the idle timer instead (fullscreenMouseActive).
  const touchHiddenInFullscreen = isFullscreen
    ? !fullscreenControlsVisible
    : touchOverlayAuto && !touchOverlayVisible;
  const mouseVisibilityClass = !isFullscreen
    ? "[@media(hover:hover)]:pointer-events-auto [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100"
    : fullscreenMouseActive
      ? "[@media(hover:hover)]:pointer-events-auto [@media(hover:hover)]:opacity-100"
      : "[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0";
  // While the orientation panel is open the cluster stays put whatever the
  // mouse is doing: the panel is portaled onto <body>, so walking the pointer
  // over to it leaves the tile, and a button that vanishes under the panel it
  // opened is a button nobody can click twice.
  // While this page drives the computer behind this tile, the picture is
  // theirs edge to edge: the tile's own buttons, the name bar and the
  // transport would sit on top of their window's close button, their tabs,
  // their taskbar. The remote control bar has everything needed meanwhile.
  const remoteDriving = useRemoteDriving(remoteControlPeerId);
  // `invisible` rather than `hidden`: these elements carry `flex` already.
  const overlayVisibilityClass = remoteDriving
    ? "invisible pointer-events-none"
    : orientationOpen
    ? "opacity-100 pointer-events-auto"
    : `${touchHiddenInFullscreen ? "opacity-0 pointer-events-none" : "opacity-100"
    } ${mouseVisibilityClass}`;

  return (
    <div ref={rootRef} className={wrapped ? "flex h-full w-full bg-black" : "contents"}>
    <div
      ref={containerRef}
      onDoubleClick={onDoubleClick}
      // Hands the gesture to usePinchZoom instead of the browser, but only
      // where it has one to handle: outside fullscreen this tile is one cell
      // of a scrollable page, and swallowing touches there would break the
      // page's own scrolling.
      style={isFullscreen ? { touchAction: "none" } : undefined}
      // Using one of the controls keeps them up (room redesign, touch).
      onPointerDown={
        touchOverlayAuto
          ? (e) => {
              if (e.pointerType === "mouse" || !touchOverlayVisible) return;
              if ((e.target as Element).closest("[data-tile-controls], button, input, [role=slider]")) showTouchOverlay();
            }
          : undefined
      }
      className={`group relative overflow-hidden bg-black ${
        // Beside the chat (see rootRef) this is no longer the fullscreen
        // element, so nothing stretches it to the screen: it takes what the
        // chat column leaves, and none of its place in the grid comes along.
        wrapped
          ? "h-full min-w-0 flex-1"
          : `w-full rounded-xl border border-white/10 ${
              // No min-height floor here: on a short viewport a fixed floor could
              // force this box taller than the space main actually has, which is
              // exactly what pushed the tile past the bottom of the screen and
              // forced a scroll — h-full alone always stays within whatever main
              // gives it.
              fill ? "h-full" : "aspect-video"
            } ${className}`
        } ${isFullscreen && !fullscreenMouseActive ? "[@media(hover:hover)]:cursor-none" : ""}`}
    >
      {beingRecorded && (
        <div className="pointer-events-none absolute inset-0 z-30 rounded-xl border border-red-500/60" />
      )}
      {/* Above everything the tile draws over its video, including the
          loading spinner: while this is up there is nothing to wait for. */}
      {adPaused && (
        <div className="pointer-events-none absolute inset-0 z-40 flex flex-col items-center justify-center gap-2 rounded-xl bg-black px-4 text-center">
          <MdPauseCircleOutline className="h-8 w-8 text-zinc-500" />
          <p className="max-w-[28rem] text-xs leading-relaxed text-zinc-400 sm:text-sm">
            {t("videoTile.broadcastPausedUntilAd")}
          </p>
        </div>
      )}
      {/* Every one of these means "there is a picture now", and any single one
          of them is enough. `loadeddata` alone used to be the only way out of
          the spinner, which made it a permanent state whenever that one event
          was missed — a stream whose audio track arrives before its video
          track, an element that had not started playing yet, a stream swapped
          during a commit. The tile then span forever over a connection that was
          working perfectly and delivering frames. */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        onLoadedData={() => setIsVideoLoading(false)}
        onLoadedMetadata={() => setIsVideoLoading(false)}
        onCanPlay={() => setIsVideoLoading(false)}
        onPlaying={() => setIsVideoLoading(false)}
        onClick={handleVideoTap}
        onDoubleClick={handleVideoDoubleTap}
        className={`h-full w-full object-contain bg-black ${
          onTogglePlay && !isFullscreen ? "cursor-pointer" : ""
        }`}
      />
      {mediaKey && <AnnotationLayer annotationKey={mediaKey} videoRef={videoRef} focused={isSpotlighted || isHyperfocused || isFullscreen} />}
      {remoteControlPeerId && (
        <RemoteControlTileLayer
          peerId={remoteControlPeerId}
          videoRef={videoRef}
          isFullscreen={isFullscreen}
          onToggleFullscreen={() => void toggleFullscreen()}
        />
      )}
      {mediaKey && <ReactionFloats mediaKey={mediaKey} />}
      {isVideoLoading && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-white/20 border-t-white/80" />
          {/* Only someone else's stream: connectionStats is what marks one. */}
          {connectionStats && <TurnUpsellTileMessage compact={compact} />}
        </div>
      )}
      {/* Deliberately outside the overlay that hides itself: once the picture
          is zoomed this is the way back to fitting it on screen, and a way
          back you have to remember to tap the video to reveal is not one. */}
      {isFullscreen && pinchZoom.isZoomed && (
        <button
          type="button"
          onClick={pinchZoom.reset}
          aria-label={t("videoTile.resetTheZoom")}
          className="absolute left-1/2 top-2 z-20 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-xs font-medium text-white tabular-nums backdrop-blur-sm active:bg-black/80"
        >
          {pinchZoom.scale.toFixed(1)}x · redefinir
        </button>
      )}
      {stallNote && !compact && (
        <div
          role="status"
          className="pointer-events-none absolute left-1/2 top-14 z-30 max-w-[90%] -translate-x-1/2 rounded-lg bg-black/80 px-3 py-2 text-center text-xs text-white backdrop-blur-sm"
        >
          {stallNote}
        </div>
      )}
      {connectionStats && statsOpen && !compact && (
        <ConnectionStatsOverlay
          channel={connectionStats.channel}
          originId={connectionStats.originId}
          onClose={() => setStatsOpen(false)}
        />
      )}
      {ownStatsChannel && statsOpen && !compact && (
        <OwnStreamStatsOverlay
          channel={ownStatsChannel}
          stream={stream}
          onClose={() => setStatsOpen(false)}
        />
      )}
      {/* The left-hand cluster: things about the transmission rather than
          about watching it — its connection, and taking it out to OBS. Same
          reveal rules as the right-hand cluster below. */}
      {(connectionStats || ownStatsChannel || onObsSource) && (
        <div
          data-tile-controls
          className={`absolute top-2 z-20 flex items-center gap-2 transition-opacity ${
            overlayLeftOffset ? "left-[50px]" : "left-2"
          } ${compact ? "hidden" : ""} ${overlayVisibilityClass}`}
        >
          {(connectionStats || ownStatsChannel) && (
            <Tooltip content={t(ownStatsChannel ? "ownStreamStats.title" : "connectionStats.open")}>
              <button
                type="button"
                onClick={() => setStatsOpen((open) => !open)}
                aria-label={t(ownStatsChannel ? "ownStreamStats.title" : "connectionStats.open")}
                aria-pressed={statsOpen}
                className={`rounded-full p-2 text-white active:bg-black/80 ${
                  statsOpen ? "bg-emerald-600 hover:bg-emerald-700" : "bg-black/60 hover:bg-black/80"
                }`}
              >
                <ChartIcon className="h-5 w-5" />
              </button>
            </Tooltip>
          )}
          {/* Not while the tile has no picture yet: that is "no video", already
              measured, and the spinner is where the Pro (TURN) offer sits — a
              second button there would only take clicks from it. */}
          {stallReportOn && !isVideoLoading && (
            <Tooltip content={t("videoTile.stallReport")}>
              <button
                type="button"
                onClick={() => void reportStall()}
                disabled={stallSending}
                aria-label={t("videoTile.stallReport")}
                className="rounded-full bg-black/60 p-2 text-white hover:bg-black/80 active:bg-black/80 disabled:opacity-60"
              >
                <MdOutlineReportProblem className="h-5 w-5" />
              </button>
            </Tooltip>
          )}
          {onObsSource && (
            <Tooltip
              content={
                isObsActive
                  ? t("videoTile.thisBroadcastIsBeingSharedExternally")
                  : !hasAccount
                  ? t("common.useAnAccountToExportThe")
                  : t("videoTile.copyTheBroadcastLinkForNameforlabel", { nameForLabel })
              }
            >
              <button
                type="button"
                onClick={onObsSource}
                aria-label={t("videoTile.copyTheBroadcastLinkForNameforlabel2", { nameForLabel, value: !hasAccount ? " (requer conta)" : "" })}
                className={`rounded-full p-2 text-white transition ${
                  isObsActive
                    ? "bg-purple-600 hover:bg-purple-700 active:bg-purple-800 ring-2 ring-purple-400/60 shadow-lg"
                    : !hasAccount
                    ? "bg-black/30 opacity-40 hover:bg-black/30 hover:opacity-40 active:bg-black/30"
                    : "bg-black/60 hover:bg-black/80 active:bg-black/80"
                }`}
              >
                <ObsSourceIcon className="h-5 w-5" />
              </button>
            </Tooltip>
          )}
        </div>
      )}
      {transport && !compact && (
        // Shown and hidden exactly like the button cluster above: with a mouse,
        // while it is over the tile (and, in fullscreen, while it keeps
        // moving); on touch, always outside fullscreen and on a tap inside
        // it. It used to stay up for good, sitting over the bottom of a film
        // somebody was trying to watch — worst of all in fullscreen.
        <div
          className={`absolute inset-x-0 bottom-0 z-10 bg-linear-to-t from-black/90 via-black/80 to-transparent pt-6 transition-opacity ${overlayVisibilityClass}`}
        >
          {transport}
        </div>
      )}
      <div
        className={`absolute inset-x-0 z-20 flex items-center justify-between gap-2 bg-linear-to-t from-black/85 to-transparent transition-opacity ${
          // Pushed up out of the transport's way when there is one, rather
          // than the two overlapping at the bottom edge.
          // Clears the transport's own height — a 28px row inside 8px of
          // padding — with a little room to spare.
          transport && !compact ? "bottom-10" : "bottom-0"
          } ${compact ? "px-2 py-1" : "px-3 py-2"
          } ${
          // A thumbnail's name is the only thing identifying it, so unlike the
          // buttons it stays put — and stays put *visibly*, rather than
          // waiting for a hover that a strip of twelve faces should not
          // require to be readable.
          compact ? "opacity-100" : overlayVisibilityClass
          }`}
      >
        <span className={`truncate font-medium text-white ${compact ? "text-xs" : "text-sm"}`}>
          {label}
        </span>
        {badge && !compact && (
          <span
            data-tile-badge=""
            className={`rounded-full px-2 py-0.5 text-xs font-semibold text-white ${badgeClassName}`}
          >
            {badge}
          </span>
        )}
        {isObsActive && !compact && (
          <span
            title={t("videoTile.thisBroadcastIsActiveExternally")}
            className="flex items-center gap-1.5 rounded-full border border-purple-400/40 bg-purple-950/80 px-2 py-0.5 text-xs font-semibold text-purple-200 shadow-sm"
          >
            <span className="relative flex h-2 w-2 shrink-0 items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-purple-400 opacity-75" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-purple-400" />
            </span>
            <ObsSourceIcon className="h-3 w-3 shrink-0 text-purple-300" />
            <span className="hidden sm:inline">{t("videoTile.broadcastActive")}</span>
          </span>
        )}
        {/* Reactions always in the bottom bar; annotating there on a computer,
            and on a phone once the tile is in focus (or hyperfocus, fullscreen). */}
        {mediaKey && !compact && (
          <span className="ml-auto flex items-center gap-1.5">
            <span className={toolButtonsBelow ? "flex" : "hidden lg:flex"}>
              <AnnotateButton mediaKey={mediaKey} focused={isSpotlighted || isHyperfocused || isFullscreen} />
            </span>
            <ReactionButton mediaKey={mediaKey} direction="up" />
          </span>
        )}
      </div>
      {/* Outside fullscreen: hidden until hovered, so a busy grid isn't
          wall-to-wall buttons — but always shown on a touch device, which
          has no hover state to reveal them with in the first place. In
          fullscreen: on touch, hidden until the video itself is tapped (see
          handleVideoTap); with a mouse, shown while it moves and gone a few
          seconds after it stops (see fullscreenMouseActive). Either way a
          permanent button bar would defeat the point of fullscreen. */}
      <div
        // Marked so app/globals.css can take the whole cluster away while
        // Android is floating the window — see its [data-pip] rules. None of
        // these buttons is reachable at that size, and all of them cover the
        // picture the window exists to show.
        data-tile-controls
        className={`absolute top-2 z-20 flex flex-wrap items-center justify-end gap-2 transition-opacity ${
          overlayRightOffset ? "right-[50px]" : "right-2"
        } ${compact ? "hidden" : ""} ${overlayVisibilityClass}`}
        style={overlayRightOffset ? { right: "50px" } : undefined}
      >
        {remoteControlPeerId && <RemoteControlTileButton peerId={remoteControlPeerId} />}
        {/* The room tools' buttons up here on a phone; from lg they sit in the
            bottom bar instead (see below). */}
        {mediaKey && !toolButtonsBelow && (
          <span className="flex items-center gap-2 lg:hidden">
            <AnnotateButton mediaKey={mediaKey} focused={isSpotlighted || isHyperfocused || isFullscreen} />
          </span>
        )}
        {isFullscreen && onToggleMic && (
          <Tooltip content={isMicOn ? t("common.turnOffMicrophone") : t("common.turnOnMicrophone")}>
            <button
              type="button"
              onClick={onToggleMic}
              aria-label={isMicOn ? t("common.turnOffMicrophone") : t("common.turnOnMicrophone")}
              className={`rounded-full p-2 text-white active:bg-black/80 ${isMicOn ? "bg-emerald-600 hover:bg-emerald-700" : "bg-red-600 hover:bg-red-700"
                }`}
            >
              {isMicOn ? <MicIcon className="h-5 w-5" /> : <MicOffIcon className="h-5 w-5" />}
            </button>
          </Tooltip>
        )}
        {isFullscreen && onToggleMicsMuted && (
          <Tooltip content={micsMuted ? t("common.unmuteMicrophones") : t("common.muteMicrophones")}>
            <button
              type="button"
              onClick={onToggleMicsMuted}
              aria-label={micsMuted ? t("common.unmuteMicrophones") : t("common.muteMicrophones")}
              className={`rounded-full p-2 text-white active:bg-black/80 ${micsMuted ? "bg-red-600 hover:bg-red-700" : "bg-emerald-600 hover:bg-emerald-700"
                }`}
            >
              {micsMuted ? (
                <HeadphonesOffIcon className="h-5 w-5" />
              ) : (
                <HeadphonesIcon className="h-5 w-5" />
              )}
            </button>
          </Tooltip>
        )}
        {allowUnmute && (
          <VolumeSlider
            value={volume ?? internalVolume}
            label={t("videoTile.volumeOfNameforlabelSBroadcast", { nameForLabel })}
            onChange={handleVolumeChange}
            showIcon={false}
            max={MAX_GAIN}
            className="rounded-full bg-black/60 px-2 py-1 text-white"
          />
        )}
        {allowUnmute && (
          <Tooltip content={isMuted ? t("common.turnOnSound") : t("common.mute")}>
            <button
              type="button"
              onClick={() => {
                setIsMuted(!isMuted);
                onMutedChange?.(!isMuted);
              }}
              aria-label={isMuted ? t("common.turnOnSound") : t("common.mute")}
              className="rounded-full bg-black/60 p-2 text-white hover:bg-black/80 active:bg-black/80"
            >
              {isMuted ? (
                <SpeakerMuteIcon className="h-5 w-5 text-red-500" />
              ) : (
                <SpeakerIcon className="h-5 w-5" />
              )}
            </button>
          </Tooltip>
        )}
        {recording && (
          <RecordingModal
            blob={recording.blob}
            durationMs={recording.durationMs}
            kind={recording.kind}
            name={accessibleLabel ?? "Go Live"}
            onClose={() => setRecording(null)}
          />
        )}
        {canRecord && (
          <Tooltip
            content={
              recordingSince !== null ? (
                t("videoTile.stopRecording")
              ) : recordedPeer ? (
                // Somebody else's transmission: they are told (see
                // lib/recordingNotice), and the recorder should know that first.
                <span className="flex max-w-60 flex-col gap-0.5">
                  <span>{t("videoTile.startRecording")}</span>
                  <span className="text-xs opacity-80">{t("videoTile.recordingIsNotified", { nameForLabel })}</span>
                </span>
              ) : (
                t("videoTile.startRecording")
              )
            }
          >
            <button
              type="button"
              onClick={toggleRecording}
              aria-label={recordingSince !== null ? t("videoTile.stopRecording") : t("videoTile.startRecording")}
              aria-pressed={recordingSince !== null}
              className={`flex items-center gap-1.5 rounded-full p-2 text-white active:bg-black/80 ${recordingSince !== null
                ? "bg-red-600 hover:bg-red-700"
                : "bg-black/60 hover:bg-black/80"
                }`}
            >
              <RecordIcon className={`h-5 w-5 ${recordingSince !== null ? "animate-pulse" : ""}`} />
              {recordingSince !== null && (
                <span className="pr-1 text-xs font-semibold tabular-nums">
                  {formatDuration(recordingNow - recordingSince)}
                </span>
              )}
            </button>
          </Tooltip>
        )}
        {canClip && (
          <Tooltip content={t("videoTile.clipLast30s", { seconds: CLIP_MS / 1000 })}>
            <button
              type="button"
              onClick={handleClip}
              disabled={clipping}
              aria-label={t("videoTile.clipLast30s", { seconds: CLIP_MS / 1000 })}
              className="rounded-full bg-black/60 p-2 text-white hover:bg-black/80 active:bg-black/80 disabled:opacity-50"
            >
              <ClipIcon className="h-5 w-5" />
            </button>
          </Tooltip>
        )}
        {canZoom && (
          <div
            // Hidden where there is no pointer to use it: a touchscreen
            // pinches the picture instead (see usePinchZoom).
            className="hidden items-center gap-1.5 rounded-full bg-black/60 px-2 py-1 text-white [@media(hover:hover)]:flex"
            onClick={(event) => event.stopPropagation()}
          >
            <Tooltip content={t("videoTile.zoomReset")}>
              <button
                type="button"
                onClick={() => pinchZoom.reset()}
                disabled={!pinchZoom.isZoomed}
                aria-label={t("videoTile.zoomReset")}
                className="rounded p-0.5 transition disabled:opacity-40"
              >
                <ZoomIcon className="h-4 w-4" />
              </button>
            </Tooltip>
            <Tooltip content={t("videoTile.zoomHint")}>
              <input
                type="range"
                min={pinchZoom.minScale}
                max={pinchZoom.maxScale}
                step="0.1"
                value={pinchZoom.scale}
                onChange={(event) => {
                  pinchZoom.setZoom(Number(event.target.value));
                  markFeatureUsed("tile-orientation");
                }}
                // Counted where the dial comes to rest rather than on every
                // step of the way, which would be dozens of events per drag.
                onPointerUp={() => trackOrientation(ORIENTATION_EVENTS.zoom, pinchZoom.scale * 100)}
                onKeyUp={() => trackOrientation(ORIENTATION_EVENTS.zoom, pinchZoom.scale * 100)}
                aria-label={t("videoTile.zoom")}
                className="h-1.5 w-20 cursor-pointer accent-current"
              />
            </Tooltip>
            <span className="w-7 text-right text-[11px] font-semibold tabular-nums">
              {pinchZoom.scale.toFixed(1)}x
            </span>
          </div>
        )}
        {canOrient && tileId && (
          <Popover
            open={orientationOpen}
            onClose={() => setOrientationOpen(false)}
            placement="bottom-end"
            tooltip={t("videoTile.rotateOrFlip")}
            content={
              <OrientationPanel
                shown={shownOrientation}
                local={localOrientation}
                broadcast={broadcastOrientation}
                onLocal={(next) => {
                  setLocalOrientation(tileId, next);
                  markFeatureUsed("tile-orientation");
                }}
                onClearLocal={() => clearLocalOrientation(tileId)}
                onBroadcast={
                  onOrientationChange
                    ? (next) => {
                        onOrientationChange(next);
                        markFeatureUsed("tile-orientation");
                      }
                    : undefined
                }
              />
            }
          >
            <button
              type="button"
              onClick={() => {
                setOrientationOpen((open) => {
                  if (!open) trackOrientation(ORIENTATION_EVENTS.open);
                  return !open;
                });
              }}
              aria-label={t("videoTile.rotateOrFlip")}
              aria-pressed={orientationOpen}
              className={`rounded-full p-2 text-white active:bg-black/80 ${
                orientationOpen
                  ? "bg-emerald-600 hover:bg-emerald-700"
                  : isDefaultOrientation(shownOrientation)
                    ? "bg-black/60 hover:bg-black/80"
                    : // Already turned: said out loud, so nobody spends a
                      // minute wondering why this one picture is sideways.
                      "bg-sky-600 hover:bg-sky-700"
              }`}
            >
              <OrientationIcon className="h-5 w-5" />
            </button>
          </Popover>
        )}
        {pipSupported && (
          <Tooltip content={isPiP || notesPip ? t("videoTile.exitPictureInPicture") : t("videoTile.pictureInPicture")}>
            <button
              type="button"
              onClick={togglePiP}
              aria-label={isPiP || notesPip ? t("videoTile.exitPictureInPicture") : t("videoTile.pictureInPicture")}
              className="rounded-full bg-black/60 p-2 text-white hover:bg-black/80 active:bg-black/80"
            >
              {isPiP || notesPip ? <PipExitIcon className="h-5 w-5" /> : <PipIcon className="h-5 w-5" />}
            </button>
          </Tooltip>
        )}
        {onFocus && (
          <Tooltip content={isSpotlighted ? t("common.removeHighlight") : t("videoTile.focusOnNameforlabel", { nameForLabel })}>
            <button
              type="button"
              onClick={onFocus}
              aria-label={isSpotlighted ? t("common.removeHighlight") : t("videoTile.focusOnNameforlabel", { nameForLabel })}
              aria-pressed={isSpotlighted}
              className={`rounded-full p-2 text-white active:bg-black/80 ${isSpotlighted
                ? "bg-emerald-600 hover:bg-emerald-700"
                : "bg-black/60 hover:bg-black/80"
                }`}
            >
              <FocusIcon className="h-5 w-5" />
            </button>
          </Tooltip>
        )}
        {onHyperfocus && (
          <Tooltip
            content={
              !hasAccount
                ? t("common.useAnAccountToUseHyperfocus")
                : t("videoTile.hyperfocusOnNameforlabelHidesTheOther", { nameForLabel })
            }
          >
            <button
              type="button"
              onClick={onHyperfocus}
              aria-label={t("videoTile.hyperfocusOnNameforlabelValue", { nameForLabel, value: !hasAccount ? " (requer conta)" : "" })}
              aria-pressed={isHyperfocused}
              className={`rounded-full p-2 text-white transition ${
                !hasAccount
                  ? "bg-black/30 opacity-40 hover:bg-black/30 hover:opacity-40 active:bg-black/30"
                  : isHyperfocused
                    ? "bg-emerald-600 hover:bg-emerald-700 active:bg-black/80"
                    : "bg-black/60 hover:bg-black/80 active:bg-black/80"
              }`}
            >
              <HyperfocusIcon className="h-5 w-5" />
            </button>
          </Tooltip>
        )}
        {chatButtonShown && (
          <Tooltip content={chatShown ? t("videoTile.hideChat") : t("videoTile.showChat")}>
            <button
              type="button"
              onClick={() => setTileExperimentMode("fullscreenChat", !fullscreenChat.on)}
              aria-label={chatShown ? t("videoTile.hideChat") : t("videoTile.showChat")}
              aria-pressed={chatShown}
              className={`rounded-full p-2 text-white active:bg-black/80 ${
                chatShown ? "bg-emerald-600 hover:bg-emerald-700" : "bg-black/60 hover:bg-black/80"
              }`}
            >
              <MdOutlineChat className="h-5 w-5" />
            </button>
          </Tooltip>
        )}
        <Tooltip content={isFullscreen ? t("common.exitFullScreen") : t("common.fullScreen")}>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? t("common.exitFullScreen") : t("common.fullScreen")}
            className="rounded-full bg-black/60 p-2 text-white hover:bg-black/80 active:bg-black/80"
          >
            {isFullscreen ? (
              <FullscreenExitIcon className="h-5 w-5" />
            ) : (
              <FullscreenIcon className="h-5 w-5" />
            )}
          </button>
        </Tooltip>
        {onStopWatching && (
          <Tooltip content={stopWatchingLabel ?? t("videoTile.stopWatching")}>
            <button
              type="button"
              onClick={onStopWatching}
              aria-label={stopWatchingLabel ?? t("videoTile.stopWatching")}
              className="rounded-full bg-black/60 p-2 text-white hover:bg-black/80 active:bg-black/80"
            >
              <EyeOffIcon className="h-5 w-5" />
            </button>
          </Tooltip>
        )}
      </div>
    </div>
    {/* The room portals its chat in here (see lib/fullscreenChat). */}
    {chatShown && setChatSlot && (
      <aside
        ref={setChatSlot}
        data-fullscreen-chat
        className="flex h-full w-[min(380px,42%)] shrink-0 flex-col border-l border-zinc-200 bg-white p-2 dark:border-zinc-800 dark:bg-zinc-950"
      />
    )}
    </div>
  );
}, (a, b) => {
  const keys = Object.keys(a) as (keyof typeof a)[];
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (key === "connectionStats") {
      if (a.connectionStats?.channel !== b.connectionStats?.channel) return false;
      if (a.connectionStats?.originId !== b.connectionStats?.originId) return false;
    } else if (key === "orientation") {
      // Read out of the peer list on every render (see WatchRoom's
      // peerOrientation), so it is a fresh object each time even when nobody
      // turned anything — compared by value, or every tile in the room would
      // redraw on every room render.
      if (!sameOrientation(a.orientation ?? null, b.orientation ?? null)) return false;
    } else if (!Object.is(a[key], b[key])) {
      return false;
    }
  }
  return true;
});

type VideoTileProps = ComponentProps<typeof VideoTileView>;

/** Every callback a tile takes — each handed on as a stable stand-in (see VideoTile). */
const TILE_CALLBACKS = [
  "onVolumeChange",
  "onMutedChange",
  "onStopWatching",
  "onDoubleClick",
  "onRenderedSizeChange",
  "onVisibilityChange",
  "onFocus",
  "onNativePip",
  "onHyperfocus",
  "onObsSource",
  "onToggleMic",
  "onToggleMicsMuted",
  "onTogglePlay",
  "onOrientationChange",
] as const satisfies readonly (keyof VideoTileProps)[];

type AnyCallback = (...args: unknown[]) => unknown;

/**
 * One video on the room's stage.
 *
 * The room builds its tiles fresh on every render — and it renders on
 * anything in the call — with a dozen arrow functions per tile, so a memo on
 * the tile alone could never hold. This thin shell runs on every render
 * instead and swaps each callback for a stand-in made once, which calls
 * whatever the room passed most recently. The tile inside (VideoTileView) is
 * then redrawn only when something it shows changed. The stand-ins are only
 * ever called from events and observers, never while drawing, so they always
 * reach the current handler.
 */
export function VideoTile(props: VideoTileProps) {
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const [stable] = useState(() => {
    const out: Partial<Record<(typeof TILE_CALLBACKS)[number], AnyCallback>> = {};
    for (const key of TILE_CALLBACKS) {
      out[key] = (...args) => (latest.current[key] as AnyCallback | undefined)?.(...args);
    }
    return out;
  });
  const passed: Record<string, unknown> = { ...props };
  for (const key of TILE_CALLBACKS) {
    // Absent stays absent: whether a callback is there decides which buttons show.
    if (props[key]) passed[key] = stable[key];
  }
  return <VideoTileView {...(passed as VideoTileProps)} />;
}


// The "girar/inverter" panel behind a tile's orientation button.
//
// Two halves, and the order is the point: what this viewer sees comes first,
// because that is what almost everyone opening this wants. The "para todos"
// half only exists on a tile of our own, and only ever reaches the room — the
// viewer's own turn keeps overriding it for them (see lib/tileOrientation).
function OrientationPanel({
  shown,
  local,
  broadcast,
  onLocal,
  onClearLocal,
  onBroadcast,
}: {
  /** What the picture is at right now: the local turn, or the broadcaster's. */
  shown: Orientation;
  local: Orientation | null;
  broadcast: Orientation | null;
  onLocal: (orientation: Orientation) => void;
  onClearLocal: () => void;
  onBroadcast?: (orientation: Orientation) => void;
}) {
  const t = useT();
  const action =
    "flex flex-1 items-center justify-center rounded-md p-2 text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-40 disabled:hover:bg-transparent dark:text-zinc-200 dark:hover:bg-zinc-800";

  function localAction(next: Orientation, event: string, value?: number) {
    onLocal(next);
    trackOrientation(event, value);
  }

  function broadcastAction(next: Orientation) {
    onBroadcast?.(next);
    trackOrientation(
      isDefaultOrientation(next) ? ORIENTATION_EVENTS.broadcastReset : ORIENTATION_EVENTS.broadcast,
      next.rotation
    );
  }

  // The "para todos" row edits the broadcaster's own value, not what this tab
  // happens to be showing — otherwise a local turn would quietly leak into
  // what the room gets the next time its owner pressed one of these.
  const base = broadcast ?? NO_ORIENTATION;

  return (
    <div className="flex w-64 flex-col gap-2 rounded-lg border border-zinc-200 bg-white p-2.5 text-sm shadow-lg dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex flex-col gap-1.5">
        <span className="px-0.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">
          {t("videoTile.orientationOnlyForMe")}
        </span>
        <div className="flex items-center gap-1">
          <Tooltip content={t("videoTile.rotateLeft")}>
            <button
              type="button"
              className={action}
              aria-label={t("videoTile.rotateLeft")}
              onClick={() => {
                const next = rotateOrientation(shown, -1);
                localAction(next, ORIENTATION_EVENTS.rotate, next.rotation);
              }}
            >
              <RotateLeftIcon className="h-5 w-5" />
            </button>
          </Tooltip>
          <Tooltip content={t("videoTile.rotateRight")}>
            <button
              type="button"
              className={action}
              aria-label={t("videoTile.rotateRight")}
              onClick={() => {
                const next = rotateOrientation(shown, 1);
                localAction(next, ORIENTATION_EVENTS.rotate, next.rotation);
              }}
            >
              <RotateRightIcon className="h-5 w-5" />
            </button>
          </Tooltip>
          <Tooltip content={t("videoTile.flipHorizontal")}>
            <button
              type="button"
              className={`${action} ${shown.flipX ? "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300" : ""}`}
              aria-label={t("videoTile.flipHorizontal")}
              aria-pressed={shown.flipX}
              onClick={() => localAction(flipOrientation(shown, "x"), ORIENTATION_EVENTS.flip)}
            >
              <FlipHorizontalIcon className="h-5 w-5" />
            </button>
          </Tooltip>
          <Tooltip content={t("videoTile.flipVertical")}>
            <button
              type="button"
              className={`${action} ${shown.flipY ? "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300" : ""}`}
              aria-label={t("videoTile.flipVertical")}
              aria-pressed={shown.flipY}
              onClick={() => localAction(flipOrientation(shown, "y"), ORIENTATION_EVENTS.flip)}
            >
              <FlipVerticalIcon className="h-5 w-5" />
            </button>
          </Tooltip>
          {/* Back to whatever the picture would be without this viewer's own
              turn — which is not the same as "straight": a broadcaster may
              have turned it for everyone, and this is how you get back to
              their version rather than to none. */}
          <Tooltip content={t("videoTile.orientationReset")}>
            <button
              type="button"
              className={action}
              aria-label={t("videoTile.orientationReset")}
              disabled={!local}
              onClick={() => {
                onClearLocal();
                trackOrientation(ORIENTATION_EVENTS.reset);
              }}
            >
              <ResetIcon className="h-5 w-5" />
            </button>
          </Tooltip>
        </div>
        {local && broadcast && !isDefaultOrientation(broadcast) && (
          <span className="px-0.5 text-[11px] leading-snug text-zinc-500">
            {t("videoTile.orientationOverridesBroadcaster")}
          </span>
        )}
      </div>

      {onBroadcast && (
        <div className="flex flex-col gap-1.5 border-t border-zinc-200 pt-2 dark:border-zinc-800">
          <span className="px-0.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">
            {t("videoTile.orientationForEveryone")}
          </span>
          <div className="flex items-center gap-1">
            <Tooltip content={t("videoTile.rotateLeft")}>
              <button
                type="button"
                className={action}
                aria-label={t("videoTile.rotateLeft")}
                onClick={() => broadcastAction(rotateOrientation(base, -1))}
              >
                <RotateLeftIcon className="h-5 w-5" />
              </button>
            </Tooltip>
            <Tooltip content={t("videoTile.rotateRight")}>
              <button
                type="button"
                className={action}
                aria-label={t("videoTile.rotateRight")}
                onClick={() => broadcastAction(rotateOrientation(base, 1))}
              >
                <RotateRightIcon className="h-5 w-5" />
              </button>
            </Tooltip>
            <Tooltip content={t("videoTile.flipHorizontal")}>
              <button
                type="button"
                className={`${action} ${base.flipX ? "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300" : ""}`}
                aria-label={t("videoTile.flipHorizontal")}
                aria-pressed={base.flipX}
                onClick={() => broadcastAction(flipOrientation(base, "x"))}
              >
                <FlipHorizontalIcon className="h-5 w-5" />
              </button>
            </Tooltip>
            <Tooltip content={t("videoTile.flipVertical")}>
              <button
                type="button"
                className={`${action} ${base.flipY ? "bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300" : ""}`}
                aria-label={t("videoTile.flipVertical")}
                aria-pressed={base.flipY}
                onClick={() => broadcastAction(flipOrientation(base, "y"))}
              >
                <FlipVerticalIcon className="h-5 w-5" />
              </button>
            </Tooltip>
            <Tooltip content={t("videoTile.orientationReset")}>
              <button
                type="button"
                className={action}
                aria-label={t("videoTile.orientationReset")}
                disabled={isDefaultOrientation(base)}
                onClick={() => broadcastAction(NO_ORIENTATION)}
              >
                <ResetIcon className="h-5 w-5" />
              </button>
            </Tooltip>
          </div>
          <span className="px-0.5 text-[11px] leading-snug text-zinc-500">
            {t("videoTile.orientationForEveryoneHint")}
          </span>
        </div>
      )}
    </div>
  );
}

function PlaceholderTile({
  fill,
  children,
}: {
  fill: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`relative flex w-full flex-col items-center justify-center gap-3 overflow-hidden rounded-xl border border-white/10 bg-black px-4 text-center ${
        // Same reasoning as VideoTile's fill container above: no min-height
        // floor, so this never grows past what main actually has to give.
        fill ? "h-full" : "aspect-video"
        }`}
    >
      {children}
    </div>
  );
}

export function StoppedPeerTile({
  label,
  fill = false,
  onResume,
}: {
  label: ReactNode;
  fill?: boolean;
  onResume: () => void;
}) {
  const t = useT();
  return (
    <PlaceholderTile fill={fill}>
      <div className="flex flex-col items-center justify-center text-center text-sm">
        <p className="text-zinc-300">{t("videoTile.youLeftThisBroadcast")}</p>
        <div className="mt-0.5 flex items-center justify-center text-center text-zinc-500">
          {label}
        </div>
      </div>
      <button
        type="button"
        onClick={onResume}
        className="flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-white/20"
      >
        <EyeIcon className="h-5 w-5" />
        {t("videoTile.resumeBroadcast")}
      </button>
    </PlaceholderTile>
  );
}

// This iPhone's own screen, while its broadcast extension sends it (see
// lib/iosScreenBroadcast.ts). Once it is out, the picture itself: a few
// still frames a second the extension leaves for the app (no encoder, no
// connection), with "Parar" over it — the same thing a computer's own
// preview shows. Before that, and on an app build that does not make the
// pictures, what is going on is said instead.
export function IOSScreenSelfTile({
  state,
  message,
  preview = null,
  fill = false,
  onStop,
}: {
  state: "pending" | "connecting" | "live" | "paused" | "stopping";
  /** The extension's own words, for "paused" (the ad pause). */
  message?: string | null;
  /** The latest picture of the screen (a data: URL), while live. */
  preview?: string | null;
  fill?: boolean;
  onStop: () => void;
}) {
  const t = useT();
  if (state === "live" && preview) {
    return (
      <div
        className={`relative w-full overflow-hidden rounded-xl border border-white/10 bg-black ${
          fill ? "h-full" : "aspect-video"
        }`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL from the app, replaced a few times a second */}
        <img
          src={preview}
          alt={t("videoTile.iosScreenSharing")}
          draggable={false}
          className="h-full w-full select-none object-contain"
        />
        <span className="pointer-events-none absolute left-2 top-2 flex items-center gap-1.5 rounded-md bg-black/60 px-2 py-1 text-xs font-medium text-white">
          <span className="h-2 w-2 rounded-full bg-red-500" aria-hidden />
          {t("videoTile.iosScreenPreviewLabel")}
        </span>
        <button
          type="button"
          onClick={onStop}
          className="absolute bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-red-500/90 px-3 py-1.5 text-sm font-medium text-white shadow transition hover:bg-red-500"
        >
          {t("videoTile.iosScreenStop")}
        </button>
      </div>
    );
  }
  return (
    <PlaceholderTile fill={fill}>
      {state === "pending" || state === "connecting" || state === "stopping" ? (
        // Something is on its way — the sheet, the extension joining, iOS
        // letting go of the capture — and it takes a few seconds; a spinner
        // says so rather than a still tile that looks stuck.
        <ButtonSpinner className="h-7 w-7 text-zinc-300" />
      ) : (
        <MdOutlineScreenShare className={`h-8 w-8 ${state === "live" ? "text-emerald-400" : "text-zinc-400"}`} />
      )}
      <div className="flex flex-col items-center justify-center px-4 text-center text-sm">
        <p className="font-medium text-zinc-100">
          {state === "stopping"
            ? t("videoTile.iosScreenStopping")
            : state === "pending" || state === "connecting"
              ? t("videoTile.iosScreenConnecting")
              : t("videoTile.iosScreenSharing")}
        </p>
        <p className="mt-0.5 text-zinc-400">
          {state === "pending"
            ? t("videoTile.iosScreenConfirmHint")
            : state === "connecting"
              ? t("videoTile.iosScreenJoiningHint")
              : state === "stopping"
                ? t("videoTile.iosScreenStoppingHint")
                : state === "paused" && message
                  ? message
                  : t("videoTile.iosScreenSharingHint")}
        </p>
      </div>
      {state !== "stopping" && (
        <button
          type="button"
          onClick={onStop}
          className="flex items-center gap-1.5 rounded-lg bg-red-500/90 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-red-500"
        >
          {state === "pending" ? t("common.cancel") : t("videoTile.iosScreenStop")}
        </button>
      )}
    </PlaceholderTile>
  );
}

// Our own whole-screen share, in the room-declutter experiment (see
// lib/roomDeclutter). A whole screen has this page on it, so its preview is
// the room inside the room inside the room — the biggest thing on screen and
// the least useful. Said instead, like a phone's own screen above, with the
// picture one click away for whoever wants to check what is going out.
export function WholeScreenSelfTile({
  fill = false,
  onShowPreview,
  onStop,
}: {
  fill?: boolean;
  onShowPreview: () => void;
  onStop: () => void;
}) {
  const t = useT();
  return (
    <PlaceholderTile fill={fill}>
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/15">
        <MdOutlineScreenShare className="h-6 w-6 text-emerald-400" />
      </span>
      <div className="flex max-w-sm flex-col items-center justify-center text-center text-sm">
        <p className="font-medium text-zinc-100">{t("videoTile.wholeScreenSharing")}</p>
        <p className="mt-0.5 text-zinc-400">{t("videoTile.wholeScreenHint")}</p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={onShowPreview}
          className="flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-white/20"
        >
          <EyeIcon className="h-4 w-4" />
          {t("videoTile.wholeScreenShow")}
        </button>
        <button
          type="button"
          onClick={onStop}
          className="rounded-lg px-3 py-1.5 text-sm font-medium text-red-400 transition hover:bg-red-500/10 hover:text-red-300"
        >
          {t("videoTile.iosScreenStop")}
        </button>
      </div>
    </PlaceholderTile>
  );
}

// Shown between the moment resumeWatchingPeer() is called and the moment a
// fresh stream actually arrives — without this, the tile would just vanish
// for that stretch (no tile at all), since it's neither in stoppedPeers
// (cleared immediately) nor in remoteStreams (nothing received yet).
export function ResumingPeerTile({ fill = false }: { fill?: boolean }) {
  const t = useT();
  return (
    <PlaceholderTile fill={fill}>
      <p className="text-sm text-zinc-400">{t("videoTile.resuming")}</p>
    </PlaceholderTile>
  );
}

// A transmission that is on (the room's peer list says so) with nothing
// arriving from it here yet: a first connection still being set up, or a
// failed one waiting for the broadcaster's next attempt. See lib/connectingTile
// for why this exists instead of no tile at all.
export function ConnectingPeerTile({
  label,
  fill = false,
  onRetry,
}: {
  label: ReactNode;
  fill?: boolean;
  onRetry: () => void;
}) {
  const t = useT();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSlow(true);
      trackFeatureEvent(CONNECTING_TILE_EVENTS.slow, { feature: CONNECTING_TILE_FEATURE });
    }, CONNECTING_TILE_SLOW_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <PlaceholderTile fill={fill}>
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-white/20 border-t-white/80" />
      <div className="flex flex-col items-center justify-center text-center text-sm">
        <p className="text-zinc-300">{t("videoTile.connectingToBroadcast")}</p>
        <div className="mt-0.5 flex items-center justify-center text-center text-zinc-500">{label}</div>
      </div>
      {slow && (
        <>
          <p className="max-w-sm text-xs text-zinc-400">{t("videoTile.connectingSlow")}</p>
          <button
            type="button"
            onClick={() => {
              trackFeatureEvent(CONNECTING_TILE_EVENTS.retry, { feature: CONNECTING_TILE_FEATURE });
              onRetry();
            }}
            className="rounded-lg bg-white/10 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-white/20"
          >
            {t("common.tryAgain")}
          </button>
        </>
      )}
    </PlaceholderTile>
  );
}

const selectAnnotating = (s: RoomToolsState) => s.tools.some((t) => t.kind === "annotate");
