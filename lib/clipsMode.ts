"use client";

import { useEffect, useSyncExternalStore } from "react";
import { trackFeatureEvent, useFeature } from "./features";
import { useAuth } from "./AuthContext";
import { isMobileDevice } from "./announcement";
import { useHydrated } from "./useHydrated";
import { useProtectedRoom } from "./captureProtection";
import { isNewcomer } from "./newcomer";

// The room's optional features switched on from "Mais opções" (or from the
// panel of the control they belong to). Each has the person's own switch, off
// by default unless CONFIG says otherwise, and somebody it is offered to:
// everybody, unless CONFIG says `only`.

export type TileExperiment =
  | "clips"
  | "recording"
  | "multiScreen"
  | "dualCamera"
  | "pushToTalk"
  | "musicQueue"
  | "orientation"
  | "discordRpc"
  | "callRecording"
  | "callTranscript"
  | "roomTools"
  | "vscodeEditor"
  | "univerSheet"
  | "fullscreenChat"
  | "stereoMic"
  | "multiMic"
  | "cameraEffects"
  | "cameraWorkshop"
  | "phoneCamera"
  | "multiCamera"
  | "partnerAdsCard"
  | "avatarBuilder"
  | "remoteControl"
  | "groupBanner";

// `feature`: the feature its statistics go to, and the NewBadge id.
// `defaultOn`: the switch starts on for whoever never touched it.
// `only`: who it is offered to, when that is not everybody.
//   "feature"   whoever is in the experiment (admin panel, tab "Features");
//   "account"   whoever is signed in;
//   "computer"  whoever is not on a phone or tablet.
const CONFIG: Record<
  TileExperiment,
  {
    feature: string;
    modeKey: string;
    tipKey: string;
    defaultOn?: boolean;
    only?: "feature" | "account" | "computer";
  }
> = {
  clips: {
    feature: "room-clips",
    modeKey: "sharescreen:clipsMode",
    tipKey: "sharescreen:clipsTipSeen",
    only: "account",
  },
  recording: {
    feature: "room-recording",
    modeKey: "sharescreen:recordingMode",
    tipKey: "sharescreen:recordingTipSeen",
    only: "account",
  },
  // "Várias telas" (see lib/multiScreen).
  multiScreen: {
    feature: "multi-screen-share",
    modeKey: "sharescreen:multiScreenMode",
    tipKey: "sharescreen:multiScreenTipSeen",
    only: "computer",
    defaultOn: true,
  },
  // The phone's side of "Várias telas" (front and rear cameras at once): the
  // same feature and switch, but a tip of its own, so seeing the computer's
  // tip does not use up the phone's. Off for now, like the rest of "Várias
  // telas" on a phone: taking `only` off both is what turns it on.
  dualCamera: {
    feature: "multi-screen-share",
    modeKey: "sharescreen:multiScreenMode",
    tipKey: "sharescreen:dualCameraTipSeen",
    only: "computer",
    defaultOn: true,
  },
  // "Apertar para falar" (see lib/pushToTalk): the mic stays open and silent,
  // and only the key lets it through. Off by default — it changes what the
  // mic button means, and somebody who never asked for it should never have
  // to find out why nobody hears them.
  pushToTalk: {
    feature: "push-to-talk",
    modeKey: "sharescreen:pushToTalkMode",
    tipKey: "sharescreen:pushToTalkTipSeen",
  },
  // A aba da playlist e a ordem aleatória da música da sala (ver
  // components/MusicQueuePanel e lib/musicShuffle). Sem interruptor no "⋯":
  // ela mora na própria barra de música, que é onde quem está ouvindo procura.
  // `defaultOn` porque aqui não há o que ligar — a ordem aleatória continua desligada até alguém ligar.
  // "Girar/inverter" (ver lib/tileOrientation): o botão no canto de cada
  // tile. `defaultOn` porque não custa nada — é um `transform` no vídeo, e
  // quem não usa só tem um botão a mais no hover; o interruptor no "⋯" está
  // lá para quem prefere o canto limpo.
  orientation: {
    feature: "tile-orientation",
    modeKey: "sharescreen:orientationMode",
    tipKey: "sharescreen:orientationTipSeen",
    defaultOn: true,
  },
  discordRpc: {
    feature: "discord-rich-presence",
    modeKey: "sharescreen:discordRpcMode",
    tipKey: "sharescreen:discordRpcTipSeen",
    only: "feature",
    defaultOn: true,
  },
  // "Gravar chamada" (ver lib/callRecording). Está aqui só pela dica azul de
  // "novo" (useTileExperimentTip): não tem interruptor — o botão já é o
  // interruptor, e nada roda até a pessoa clicar em começar. Por isso
  // `defaultOn` e um `modeKey` que ninguém escreve.
  callRecording: {
    feature: "room-call-recording",
    modeKey: "sharescreen:callRecordingMode",
    tipKey: "sharescreen:callRecordingTipSeen",
    defaultOn: true,
  },
  // "Transcrição" (ver lib/useCallTranscript). Como o callRecording: aqui só
  // pela dica azul, que fica no "⋯" (é lá que o botão está).
  callTranscript: {
    feature: "room-call-transcript",
    modeKey: "sharescreen:callTranscriptMode",
    tipKey: "sharescreen:callTranscriptTipSeen",
    defaultOn: true,
  },
  // "Ferramentas" (ver lib/roomTools). Como o callRecording: aqui só pela dica
  // azul, que fica no próprio botão "Ferramentas" do cabeçalho — sem
  // interruptor, o botão já é a entrada.
  roomTools: {
    feature: "room-tools",
    modeKey: "sharescreen:roomToolsMode",
    tipKey: "sharescreen:roomToolsTipSeen",
    defaultOn: true,
  },
  // "Editor VS Code" (ver components/roomTools/VsCodeEditor): o editor de
  // código das Ferramentas desenhado pelo Monaco. Desligado por padrão — são
  // alguns MB baixados e bem mais memória que o textarea. O interruptor fica
  // na barra do próprio editor de código, que é onde ele é usado.
  vscodeEditor: {
    feature: "room-code-vscode",
    modeKey: "sharescreen:vscodeEditorMode",
    tipKey: "sharescreen:vscodeEditorTipSeen",
  },
  // "Excel" (ver components/roomTools/UniverSheet): a planilha das
  // Ferramentas desenhada pelo Univer. Desligado por padrão pelo mesmo motivo
  // do vscodeEditor; o interruptor fica na barra da própria planilha.
  univerSheet: {
    feature: "room-sheet-univer",
    modeKey: "sharescreen:univerSheetMode",
    tipKey: "sharescreen:univerSheetTipSeen",
  },
  // "Chat na tela cheia" (ver lib/fullscreenChat): o chat da sala numa coluna
  // à direita de um tile em tela cheia. Sem interruptor no "⋯": o botão de
  // chat que aparece na própria tela cheia é o interruptor, desligado por
  // padrão — com ele aberto o vídeo perde a faixa da direita.
  fullscreenChat: {
    feature: "fullscreen-chat",
    modeKey: "sharescreen:fullscreenChatMode",
    tipKey: "sharescreen:fullscreenChatTipSeen",
  },
  // "Microfone estéreo" (ver lib/opusStereo e captureNoiseSuppressedMic): o
  // microfone capturado e enviado em dois canais. Desligado por padrão — sem
  // cancelamento de eco nem supressão de ruído, quem não usa fone ecoa a sala
  // de volta. O interruptor fica no painel do microfone.
  stereoMic: {
    feature: "stereo-mic",
    modeKey: "sharescreen:stereoMicMode",
    tipKey: "sharescreen:stereoMicTipSeen",
  },
  // "Várias entradas de áudio" (ver captureNoiseSuppressedMic): outras
  // entradas misturadas no mesmo microfone. Desligado por padrão — cada
  // entrada extra é mais uma captura aberta. O interruptor fica no painel do
  // microfone.
  multiMic: {
    feature: "multi-mic",
    modeKey: "sharescreen:multiMicMode",
    tipKey: "sharescreen:multiMicTipSeen",
  },
  // "Efeitos de câmera" (ver lib/cameraEffects): fundo desfocado, filtros de
  // cor e máscaras no rosto, desenhados na câmera antes de sair. Desligado por
  // padrão — é um modelo rodando em cada quadro da câmera. O interruptor fica
  // no painel da câmera (setinha ao lado do botão da câmera).
  cameraEffects: {
    feature: "camera-effects",
    modeKey: "sharescreen:cameraEffectsMode",
    tipKey: "sharescreen:cameraEffectsTipSeen",
  },
  // O workshop de efeitos (ver lib/cameraEffectWorkshop): não tem interruptor, só
  // o aviso azul no botão dos efeitos, por isso o modeKey nunca é usado.
  cameraWorkshop: {
    feature: "camera-effects-workshop",
    modeKey: "sharescreen:cameraWorkshopMode",
    tipKey: "sharescreen:cameraWorkshopTipSeen",
  },
  // "Celular como câmera" (ver lib/phoneCamera): um celular que abre o link
  // do QR code vira a câmera deste computador, sem entrar na sala. Desligado
  // por padrão — ligado, a sala mantém um socket a mais aberto, esperando o
  // celular. O interruptor fica no painel da câmera.
  phoneCamera: {
    feature: "phone-camera",
    modeKey: "sharescreen:phoneCameraMode",
    tipKey: "sharescreen:phoneCameraTipSeen",
  },
  // "Várias câmeras" (ver lib/multiCamera): mais de uma câmera saindo ao mesmo
  // tempo — outras webcams, outros celulares, ou os dois. Desligado por padrão
  // (cada câmera a mais é mais um encode). O interruptor fica no painel da
  // câmera; ligado, aparece um "+" ao lado do botão da câmera.
  multiCamera: {
    feature: "multi-camera",
    modeKey: "sharescreen:multiCameraMode",
    tipKey: "sharescreen:multiCameraTipSeen",
    only: "computer",
  },
  // O ícone do card de anúncio (ver components/PartnerAdsChoice). Como o
  // callRecording: aqui só pela dica azul, sem interruptor.
  partnerAdsCard: {
    feature: "partner-ads-card-settings",
    modeKey: "sharescreen:partnerAdsCardMode",
    tipKey: "sharescreen:partnerAdsCardTipSeen",
    defaultOn: true,
  },
  // "Criar meu avatar" (ver components/AvatarBuilderDialog). Como o
  // callRecording: aqui só pela dica azul, que fica no card da conta do
  // cabeçalho (components/AccountMenu), sem interruptor.
  avatarBuilder: {
    feature: "avatar-builder",
    modeKey: "sharescreen:avatarBuilderMode",
    tipKey: "sharescreen:avatarBuilderTipSeen",
    defaultOn: true,
  },
  // "Controle remoto" (ver lib/remoteControl). Feature de *sala* (quem pede e
  // quem é controlado caem juntos), então quem lê passa `room`. O interruptor
  // é "Permitir pedidos de controle remoto", desligado por padrão: abre o
  // computador da pessoa a pedidos, e isso só com ela escolhendo.
  remoteControl: {
    feature: "remote-control",
    modeKey: "sharescreen:remoteControlMode",
    tipKey: "sharescreen:remoteControlTipSeen",
    only: "feature",
  },
  musicQueue: {
    feature: "room-music-queue",
    modeKey: "sharescreen:musicQueueMode",
    tipKey: "sharescreen:musicQueueTipSeen",
    defaultOn: true,
  },
  // Only the tip (see components/groups/GroupBannerTip): the banner itself is
  // everybody's, and has no switch — modeKey is never read for it.
  groupBanner: {
    feature: "group-banner-tip",
    modeKey: "sharescreen:groupBannerMode",
    tipKey: "sharescreen:groupBannerTipSeen",
  },
};

// Usage stats. Every name has
// to be listed in its feature's "site events" in the admin panel to count.
export const TILE_EXPERIMENT_EVENTS = {
  clips: {
    modeOn: "clips_mode_on",
    modeOff: "clips_mode_off",
    create: "clip_create", // value: seconds in the clip
    download: "clip_download", // value: seconds downloaded
    trim: "clip_trim", // downloaded after cutting
  },
  recording: {
    modeOn: "recording_mode_on",
    modeOff: "recording_mode_off",
    start: "recording_start",
    stop: "recording_stop", // value: seconds recorded
    download: "recording_download", // value: seconds downloaded
    trim: "recording_trim", // downloaded after cutting
  },
  multiScreen: {
    modeOn: "multi_screen_mode_on",
    modeOff: "multi_screen_mode_off",
  },
  dualCamera: {
    modeOn: "multi_screen_mode_on",
    modeOff: "multi_screen_mode_off",
  },
  pushToTalk: {
    modeOn: "push_to_talk_mode_on",
    modeOff: "push_to_talk_mode_off",
    keySet: "push_to_talk_key_set", // a key was recorded for it
    talk: "push_to_talk_talk", // value: seconds the key was held
  },
  orientation: {
    modeOn: "orientation_mode_on",
    modeOff: "orientation_mode_off",
  },
  discordRpc: {
    modeOn: "discord_rpc_mode_on",
    modeOff: "discord_rpc_mode_off",
  },
  // Sem interruptor (ver CONFIG): estes dois nunca são enviados. Os eventos
  // de verdade estão em CALL_RECORDING_EVENTS (lib/useCallRecording).
  callRecording: {
    modeOn: "call_recording_mode_on",
    modeOff: "call_recording_mode_off",
  },
  callTranscript: {
    modeOn: "transcript_mode_on",
    modeOff: "transcript_mode_off",
  },
  // Sem interruptor, como o callRecording: nunca enviados. As estatísticas das
  // ferramentas estão em lib/roomTools (ROOM_TOOLS_EVENTS).
  roomTools: {
    modeOn: "room_tools_mode_on",
    modeOff: "room_tools_mode_off",
  },
  vscodeEditor: {
    modeOn: "vscode_editor_on",
    modeOff: "vscode_editor_off",
  },
  univerSheet: {
    modeOn: "univer_sheet_on",
    modeOff: "univer_sheet_off",
  },
  fullscreenChat: {
    modeOn: "fullscreen_chat_on",
    modeOff: "fullscreen_chat_off",
  },
  stereoMic: {
    modeOn: "stereo_mic_on",
    modeOff: "stereo_mic_off",
  },
  multiMic: {
    modeOn: "multi_mic_on",
    modeOff: "multi_mic_off",
    add: "multi_mic_add", // uma entrada extra foi marcada
    start: "multi_mic_start", // value: quantas entradas o mic abriu juntas
  },
  cameraEffects: {
    modeOn: "camera_effects_on",
    modeOff: "camera_effects_off",
    pick: "camera_effects_pick", // um efeito escolhido (qualquer um que não seja "nenhum")
    start: "camera_effects_start", // uma câmera começou a passar pelos efeitos
    error: "camera_effects_error", // um modelo não carregou, ou o desenho falhou
    slow: "camera_effects_slow", // value: ms por quadro (uma vez por sessão, acima de 30)
    bgUpload: "camera_effects_bg_upload", // enviou uma imagem de fundo própria
    sheet: "camera_effects_sheet", // abriu a folha de efeitos pelo botão ✨ da barra de baixo (celular)
  },
  // Sem interruptor (ver CONFIG): nunca enviados. O resto está em
  // CAMERA_WORKSHOP_EVENTS (lib/cameraEffectWorkshop).
  cameraWorkshop: {
    modeOn: "camera_workshop_on",
    modeOff: "camera_workshop_off",
  },
  // O resto das estatísticas está em PHONE_CAMERA_EVENTS (lib/phoneCamera).
  phoneCamera: {
    modeOn: "phone_camera_on",
    modeOff: "phone_camera_off",
  },
  // O resto das estatísticas está em MULTI_CAMERA_EVENTS (lib/multiCamera).
  multiCamera: {
    modeOn: "multi_camera_on",
    modeOff: "multi_camera_off",
  },
  // Sem interruptor (ver CONFIG): nunca enviados.
  partnerAdsCard: {
    modeOn: "partner_ads_card_on",
    modeOff: "partner_ads_card_off",
  },
  // Sem interruptor (ver CONFIG): os dois de modo nunca são enviados.
  avatarBuilder: {
    modeOn: "avatar_builder_on",
    modeOff: "avatar_builder_off",
    open: "avatar_builder_open",
    tipOpen: "avatar_builder_tip_open", // abriu o editor pelo botão da dica
  },
  remoteControl: {
    modeOn: "rc_open_on",
    modeOff: "rc_open_off",
  },
  musicQueue: {
    // Nomes de "modo" aqui são a aba, não a ordem aleatória: o interruptor
    // desse experimento é o botão que abre a lista.
    modeOn: "music_queue_open",
    modeOff: "music_queue_close",
    shuffleOn: "music_shuffle_on",
    shuffleOff: "music_shuffle_off",
    pick: "music_track_pick", // uma faixa escolhida na lista
    advance: "music_shuffle_advance", // a fila pulou para um sorteado
    add: "music_queue_add", // um link pôs uma música na fila
    remove: "music_queue_remove",
    move: "music_queue_move", // uma faixa foi arrastada
    spotify: "music_spotify_import", // value: quantas faixas vieram
  },
} as const;

// One event for every "recurso novo" tip, whatever the feature: the person
// clicked what the tip points at while it was on screen. Built in on the API
// (BUILTIN_CLIENT_FEATURE_EVENTS), so it counts for every experiment they are
// in without being listed in any feature's "site events"; the admin panel
// shows it as the blue count beside "Exposições".
export const VSCODE_EDITOR_FEATURE = "room-code-vscode";
export const UNIVER_SHEET_FEATURE = "room-sheet-univer";
export const AVATAR_BUILDER_FEATURE = "avatar-builder";

export const TIP_CLICK_EVENT = "new_feature_tip_click";

export function trackTileExperiment(name: string, value?: number, room?: string | null) {
  trackFeatureEvent(name, {
    ...(value ? { value: Math.max(1, Math.round(value)) } : {}),
    // A room-target feature only counts what names the room.
    ...(room ? { room } : {}),
  });
}

const listeners = new Set<() => void>();
function emit() {
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key?.startsWith("sharescreen:")) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage refused — the switch just won't survive a reload.
  }
  emit();
}

// `track: false` for a change the person did not make (see lib/clipsIdleOff),
// so the mode events keep counting only what people do.
export function setTileExperimentMode(
  experiment: TileExperiment,
  on: boolean,
  room?: string | null,
  options: { track?: boolean } = {}
) {
  write(CONFIG[experiment].modeKey, on ? "1" : "0");
  if (options.track === false) return;
  // A tip-only entry (groupBanner) has no switch, and so no mode events.
  const events = (TILE_EXPERIMENT_EVENTS as Partial<Record<TileExperiment, { modeOn: string; modeOff: string }>>)[
    experiment
  ];
  if (!events) return;
  trackTileExperiment(on ? events.modeOn : events.modeOff, undefined, room);
}

// Which of clips/recording the current room's management turned off for this
// person (the room's "clips" and "recording" switches — see WatchRoom, which
// is what sets this, managers never being subject to it). Module state like
// the protected room above, so every tile reads it without a prop.
let roomBlocked: { clips: boolean; recording: boolean } = { clips: false, recording: false };
const roomBlockedListeners = new Set<() => void>();

export function setRoomBlockedTileExperiments(next: { clips: boolean; recording: boolean }) {
  if (next.clips === roomBlocked.clips && next.recording === roomBlocked.recording) return;
  roomBlocked = next;
  roomBlockedListeners.forEach((listener) => listener());
}

function subscribeRoomBlocked(listener: () => void) {
  roomBlockedListeners.add(listener);
  return () => {
    roomBlockedListeners.delete(listener);
  };
}

function useRoomBlocked(experiment: TileExperiment): boolean {
  return useSyncExternalStore(
    subscribeRoomBlocked,
    () => (experiment === "clips" || experiment === "recording" ? roomBlocked[experiment] : false),
    () => false
  );
}

/** Whether it is offered to this person, and their switch: together, what tiles check. */
export function useTileExperiment(
  experiment: TileExperiment,
  options: { track?: boolean; room?: string | null } = {}
) {
  const { feature, modeKey, defaultOn = false, only } = CONFIG[experiment];
  // `track` and `room` are for the ones still decided by a feature: counting
  // the exposure, and the room of one whose feature targets rooms (remoteControl).
  const inFeature = useFeature(feature, { track: only === "feature" && (options.track ?? false), room: options.room }).enabled;
  const signedIn = Boolean(useAuth().account);
  // The server cannot tell a phone, so nobody is on a computer until hydrated.
  const onComputer = useHydrated() && !isMobileDevice();
  const available =
    only === "feature" ? inFeature : only === "account" ? signedIn : only === "computer" ? onComputer : true;
  const on = useSyncExternalStore(
    subscribe,
    () => {
      const stored = read(modeKey);
      return stored === null ? defaultOn : stored === "1";
    },
    () => false
  );
  // Clips and recordings save the room to disk — the one thing a protected
  // room exists to prevent (see lib/captureProtection.ts).
  const blocked = useProtectedRoom() && (experiment === "clips" || experiment === "recording");
  // Turned off by the room for this person: the switch in "⋯" is greyed out
  // and the tiles stop offering it (and stop a recording already running).
  const blockedByRoom = useRoomBlocked(experiment);
  return { available, on, blockedByRoom, active: available && on && !blocked && !blockedByRoom };
}

/**
 * The blue "novo" tip on the "Mais opções" button: once per experiment, for
 * people who already used GoLive before getting it. Somebody new has nothing
 * "new" to be told about, so their first sight of it marks it as seen.
 */
//
// `everyone`: for a tip that points at something only reachable by using the
// feature (the "+" of "Várias telas" only exists mid-share), so it is news to
// a first-time visitor as much as to anyone.
export function useTileExperimentTip(
  experiment: TileExperiment,
  available: boolean,
  options: { everyone?: boolean } = {}
) {
  const { tipKey, feature } = CONFIG[experiment];
  const everyone = options.everyone ?? false;
  const seen = useSyncExternalStore(subscribe, () => read(tipKey) === "1", () => true);
  // New to GoLive (see lib/newcomer): nothing here is news yet.
  const newcomer = useSyncExternalStore(subscribe, isNewcomer, () => false);
  useEffect(() => {
    if (available && !seen && newcomer && !everyone) write(tipKey, "1");
  }, [available, seen, newcomer, tipKey, everyone]);
  return {
    show: available && !seen && (!newcomer || everyone),
    dismiss: () => write(tipKey, "1"),
    /** The tip's target was clicked while it showed: counted, then gone. */
    clicked: () => {
      // Only this tip's feature: a click on another experiment's tip must not
      // show up in this one's count just because the person is in both.
      trackFeatureEvent(TIP_CLICK_EVENT, { feature });
      write(tipKey, "1");
    },
  };
}
