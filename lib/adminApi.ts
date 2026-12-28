"use client";

import { getAccountToken } from "./accountApi";
import { getSignalingHttpBase } from "./roomsApi";
import type {
  Announcement,
  AnnouncementButtonAction,
  AnnouncementColor,
  AnnouncementDevice,
  AnnouncementSound,
  AnnouncementVisibility,
} from "./announcement";
import type { Partner, PartnerClickRewardPlacement, PartnerSchedule } from "./partner";
import type { Supporter } from "./supporter";
import type { EventPromo, EventPromoInput } from "./eventPromo";
import { translate } from "@/lib/i18n";
import type { BadgeDefinition } from "./badges";
import type { CosmeticProduct } from "./cosmetics";
import { updateCachedAdsEnabled } from "./useAdsEnabled";


export type {
  Announcement,
  AnnouncementButtonAction,
  AnnouncementColor,
  AnnouncementDevice,
  AnnouncementSound,
  AnnouncementVisibility,
};
export type { Partner };
export type { Supporter };

// The live room list (fetchAdminRooms, AdminRoom, AdminRoomPeer) used to sit
// here. It moved out with the panels that called it — see ../sharescreen-admin,
// which keeps its own trimmed copy of this module. Nothing on this page reads
// who is in a room right now; everything left below configures the service.

export type AnnouncementStats = {
  views: number;
  buttonClicks: number;
  xClicks: number;
};

export type AnnouncementState = {
  announcement: Announcement | null;
  stats: AnnouncementStats | null;
};

export async function fetchCurrentAnnouncement(signal?: AbortSignal): Promise<AnnouncementState> {
  return adminFetch<AnnouncementState>("/admin/announcement", { signal });
}

export type SendAnnouncementInput = {
  // Optional custom id — server generates one when omitted. Ignored by
  // editAnnouncement below (an edit always keeps the active announcement's
  // existing id).
  id?: string;
  text: string;
  hasButton: boolean;
  // The four fields below are only validated/used server-side when
  // hasButton is true.
  buttonLabel: string;
  buttonAction: AnnouncementButtonAction;
  // Required unless buttonAction is "reload".
  buttonUrl?: string;
  color: AnnouncementColor;
  dismissible: boolean;
  visibility: AnnouncementVisibility;
  sound: AnnouncementSound;
  persistent: boolean;
  // Must hold at least one value — the server rejects an empty list rather
  // than reading it as "everyone" (see parseAnnouncementDevices).
  devices: AnnouncementDevice[];
};

async function postOrPutAnnouncement(
  method: "POST" | "PUT",
  input: SendAnnouncementInput | (Omit<SendAnnouncementInput, "id"> & { id: string })
): Promise<AnnouncementState> {
  return adminFetch<AnnouncementState>("/admin/announcement", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function sendAnnouncement(input: SendAnnouncementInput): Promise<AnnouncementState> {
  return postOrPutAnnouncement("POST", input);
}

// Edits the currently active announcement in place — same id, accumulated
// stats preserved, version bumped (see server/signaling.ts's PUT handler).
// `id` must match the currently active announcement's id (a stale/mismatched
// one is rejected with a 409, surfaced as a thrown error) so a second admin
// tab can't silently clobber an announcement someone else already replaced.
export async function editAnnouncement(
  id: string,
  input: Omit<SendAnnouncementInput, "id">
): Promise<AnnouncementState> {
  return postOrPutAnnouncement("PUT", { ...input, id });
}

export async function clearAnnouncement(): Promise<void> {
  await adminFetch<void>("/admin/announcement", { method: "DELETE" });
}

// Shared by every admin fetch in this module, the announcement ones above
// included: attaches the account's bearer token and throws with the server's
// own error message when one is provided.
async function adminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  // The account's own session, not a second one.
  //
  // This used to keep an administrator token in its own localStorage slot,
  // minted by a login form of its own. That was a second way to be signed in
  // to the same site: two tokens, two expiries, and a panel that could be
  // "logged in" while the header said nobody was. There is one session now,
  // and being an administrator is a flag on the account behind it (see the
  // API's requireAdmin) rather than a separate credential.
  const token = getAccountToken();
  if (!token) throw new Error("unauthorized");
  const res = await fetch(`${getSignalingHttpBase()}${path}`, {
    ...init,
    headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) throw new Error("unauthorized");
  if (res.status === 204) return undefined as T;
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? translate("adminApi.errorStatus", { status: res.status }));
  }
  return (await res.json()) as T;
}

export type AdminStats = {
  connectedSockets: number;
  peopleOnline: number;
  sharingCount: number;
  publicRooms: number;
  privateRooms: number;
  bannedIps: number;
  // Both optional: a server that predates per-subject bans reports only the
  // IP count, and rendering a hard 0 for the other two would read as a real
  // measurement rather than "this server doesn't have them".
  bannedAccounts?: number;
  bannedFingerprints?: number;
  bannedWords: number;
  streamersOnline?: number;
  externalStreams?: number;
  mongo: { enabled: boolean; connected: boolean };
};

export async function fetchAdminStats(): Promise<AdminStats> {
  return adminFetch<AdminStats>("/admin/stats");
}

export type StreamExternalEntry = {
  id: string;
  room: string;
  target: string;
  targetKind: "screen" | "camera" | "file" | "video-source" | "other";
  targetId: string;
  authorId?: string;
  authorName?: string;
  connectedAt: number;
  connectedSeconds: number;
};

export type StreamStats = {
  streamersOnline: number;
  roomsWithStreamerMode: number;
  externalStreamClients: number;
  activeExternalStreams: number;
  byKind: {
    screens: number;
    cameras: number;
    files: number;
    videoSources: number;
  };
  streams: StreamExternalEntry[];
};

export async function fetchStreamStats(): Promise<StreamStats> {
  return adminFetch<StreamStats>("/admin/stream-stats");
}

// Connection-quality telemetry (see lib/connectionTelemetry.ts and the API's
// connectionQualityRoutes.ts). Every row counts reports as received — i.e.
// all bad sessions and only a sample of good ones — so a rate read off these
// has to be corrected for the sample before it means anything; the panel does.
export type QualityBucket = { key: Record<string, string | boolean | null>; total: number; bad: number };

export type QualityPerson = {
  userId: string;
  total: number;
  bad: number;
  relayed: number;
  senderCpu: number;
  senderBandwidth: number;
};

export type QualityBadSession = {
  ts: number;
  roomId: string;
  channel: string;
  direction: "send" | "recv";
  senderUserId: string | null;
  receiverUserId: string | null;
  durationS: number;
  routeKind: string;
  relayProtocol: string | null;
  codec: string | null;
  hardware: boolean | null;
  fpsAvg: number | null;
  heightAvg: number | null;
  kbpsAvg: number | null;
  rttAvgMs: number | null;
  lossMax: number;
  cpuLimitedShare: number | null;
  bandwidthLimitedShare: number | null;
  freezes: number | null;
  dropShare: number | null;
  causes: string[];
  settings: { resolution: string; fps: number; bitrate: string; profile: string } | null;
  device: { cores: number | null; memoryGb: number | null; browser: string; app: string };
};

export type ConnectionQualityOverview = {
  days: number;
  since: number;
  total: number;
  bad: number;
  byRoute: QualityBucket[];
  byRelayProtocol: QualityBucket[];
  byCodec: QualityBucket[];
  byEncoder: QualityBucket[];
  byProfile: QualityBucket[];
  byApp: QualityBucket[];
  byBrowser: QualityBucket[];
  byBlame?: QualityBucket[];
  byExperiment?: QualityBucket[];
  causes: { cause: string; count: number }[];
  topSenders: QualityPerson[];
  topReceivers: QualityPerson[];
  recentBad: QualityBadSession[];
};

export async function fetchConnectionQuality(filters: {
  days: number;
  room?: string;
  user?: string;
}): Promise<ConnectionQualityOverview> {
  const params = new URLSearchParams({ days: String(filters.days) });
  if (filters.room) params.set("room", filters.room);
  if (filters.user) params.set("user", filters.user);
  return adminFetch<ConnectionQualityOverview>(`/admin/connection-quality?${params.toString()}`);
}

// What a ban is keyed on (see the server's moderationStore.ts). An IP is the
// weakest of the three — shared behind a CGNAT, and reassigned on its own to
// anyone on mobile data — which is why an account id and a browser
// fingerprint can be banned too.
export type BanSubject = "ip" | "account" | "fingerprint";

export const BAN_SUBJECT_LABELS: Record<BanSubject, string> = {
  ip: "IP",
  get account() { return translate("adminApi.account"); },
  get fingerprint() { return translate("common.browser"); },
};

// "full" keeps the person out of GoLive entirely; "screen" only stops them
// sharing a screen (the server's shareBanStore.ts) — two separate lists on
// the server, one per endpoint.
export type BanKind = "full" | "screen";

export type Ban = {
  subject: BanSubject;
  value: string;
  reason: string;
  createdAt: number;
  expiresAt: number | null;
  // Absent means "full" — the only kind fetchBans/createBan deal in.
  kind?: BanKind;
};

// A server that predates ban subjects answers with the bare `{ ip, ... }`
// shape and no subject/value at all — everything it ever banned was an IP.
// Normalising here (rather than letting undefined through) is the mirror of
// the legacy `ip` alias the current server still sends: it keeps this panel
// working against the older one, which is exactly what happens in the window
// between the frontend and the API being deployed.
function normalizeBan(raw: Ban & { ip?: string }): Ban {
  return {
    subject: raw.subject ?? "ip",
    value: raw.value ?? raw.ip ?? "",
    reason: raw.reason ?? "",
    createdAt: raw.createdAt,
    expiresAt: raw.expiresAt ?? null,
  };
}

export async function fetchBans(): Promise<Ban[]> {
  const data = await adminFetch<{ bans: (Ban & { ip?: string })[] }>("/admin/bans");
  // An entry with no value at all can't be displayed or removed, and two of
  // them would collide on the list key — drop them rather than render them.
  return data.bans.map(normalizeBan).filter((ban) => ban.value.length > 0);
}

export type BanInput = {
  subject: BanSubject;
  value: string;
  reason: string;
  // Omitted/undefined means permanent.
  durationMinutes?: number;
};

export async function createBan(input: BanInput): Promise<Ban> {
  const data = await adminFetch<{ ban: Ban & { ip?: string } }>("/admin/bans", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // `ip` alongside `value` so a server that predates ban subjects still
    // reads the value out of the field it knows (it ignores the rest, and
    // only ever banned IPs anyway).
    body: JSON.stringify({ ...input, ip: input.value }),
  });
  // Same normalisation as fetchBans — the echoed ban goes straight into the
  // list, so an un-normalised one would sit there keyed on undefined.
  return normalizeBan(data.ban);
}

export async function removeBan(subject: BanSubject, value: string): Promise<void> {
  await adminFetch<void>(
    `/admin/bans/${encodeURIComponent(subject)}/${encodeURIComponent(value)}`,
    { method: "DELETE" }
  );
}

// Screen-share bans — same shapes as the three above, against their own
// endpoints. Always tagged `kind: "screen"` so a list mixing both can tell
// them apart.
export async function fetchShareBans(): Promise<Ban[]> {
  const data = await adminFetch<{ bans: Ban[] }>("/admin/share-bans");
  return data.bans
    .map((ban) => ({ ...normalizeBan(ban), kind: "screen" as const }))
    .filter((ban) => ban.value.length > 0);
}

export async function createShareBan(input: BanInput): Promise<Ban> {
  const data = await adminFetch<{ ban: Ban }>("/admin/share-bans", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return { ...normalizeBan(data.ban), kind: "screen" };
}

export async function removeShareBan(subject: BanSubject, value: string): Promise<void> {
  await adminFetch<void>(
    `/admin/share-bans/${encodeURIComponent(subject)}/${encodeURIComponent(value)}`,
    { method: "DELETE" }
  );
}

export async function fetchBannedWords(): Promise<string[]> {
  const data = await adminFetch<{ words: string[] }>("/admin/banned-words");
  return data.words;
}

export async function setBannedWords(words: string[]): Promise<string[]> {
  const data = await adminFetch<{ words: string[] }>("/admin/banned-words", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ words }),
  });
  return data.words;
}

// Names no group may take as its custom invite link (see the API's
// reservedInvites.ts). The whole list, read and replaced at once — the admin
// page is a textarea of one name per line, like the chat filter above.
export async function fetchReservedInvites(): Promise<string[]> {
  const data = await adminFetch<{ names: string[] }>("/admin/reserved-invites");
  return data.names;
}

export async function setReservedInvites(names: string[]): Promise<string[]> {
  const data = await adminFetch<{ names: string[] }>("/admin/reserved-invites", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ names }),
  });
  return data.names;
}

// Kill switch for the server's auto-ban system (see server/signaling.ts's
// recordRateLimitViolation) — lets an admin turn it off without a redeploy.
export async function fetchAntiSpamEnabled(): Promise<boolean> {
  const data = await adminFetch<{ enabled: boolean }>("/admin/antispam");
  return data.enabled;
}

export async function setAntiSpamEnabled(enabled: boolean): Promise<boolean> {
  const data = await adminFetch<{ enabled: boolean }>("/admin/antispam", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
  return data.enabled;
}

// The GitHub workflows of the control panel (see the API's opsWorkflows.ts).
export type OpsWorkflowKey =
  | "deploy-site"
  | "deploy-api"
  | "release-desktop"
  | "publish-store"
  | "release-ios"
  | "build-helpers";

export interface OpsRun {
  /** GitHub's own: queued, in_progress, waiting, completed... */
  status: string;
  /** success, failure, cancelled... null until it completes. */
  conclusion: string | null;
  title: string;
  commit: string;
  actor: string | null;
  createdAt: string;
  updatedAt: string;
  url: string;
}

export interface OpsWorkflowState {
  key: OpsWorkflowKey;
  url: string;
  run: OpsRun | null;
  /** GitHub did not answer for this one, so `run` says nothing. */
  failed: boolean;
}

export interface OpsState {
  /** False when the API has no GitHub token: nothing can be started. */
  configured: boolean;
  workflows: OpsWorkflowState[];
  tags: { desktop: string[]; ios: string[] };
  /** The API's machines that are up now, by their name in the host's panel. */
  apiApps?: string[];
}

export async function fetchOps(): Promise<OpsState> {
  return adminFetch<OpsState>("/admin/ops");
}

export async function runOpsWorkflow(key: OpsWorkflowKey, options: Record<string, unknown>): Promise<void> {
  await adminFetch<{ ok: true }>(`/admin/ops/${key}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(options),
  });
}

// Whether Cloudflare's TURN is handed out (see the API's cloudflareTurn.ts).
// `configured` is false when the API has no Cloudflare credentials at all, in
// which case the switch has nothing to act on.
// HOTFIX socket-limit — the live on/off of components/SocketIdleNotice.tsx
// (see the API's socketIdleHotfix.ts).
export async function fetchSocketIdle(): Promise<{ enabled: boolean }> {
  return adminFetch<{ enabled: boolean }>("/admin/socket-idle");
}

export async function setSocketIdleEnabled(enabled: boolean): Promise<{ enabled: boolean }> {
  return adminFetch<{ enabled: boolean }>("/admin/socket-idle", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

export interface CloudflareTurnSetting {
  enabled: boolean;
  configured: boolean;
}

export async function fetchCloudflareTurn(): Promise<CloudflareTurnSetting> {
  return adminFetch<CloudflareTurnSetting>("/admin/turn/cloudflare");
}

export async function setCloudflareTurnEnabled(enabled: boolean): Promise<CloudflareTurnSetting> {
  return adminFetch<CloudflareTurnSetting>("/admin/turn/cloudflare", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
}

// The own (VPS) TURN servers, editable at runtime (see the API's ownTurn.ts).
// Saving pushes the new list to every open tab live.
export interface OwnTurnServer {
  urls: string[];
  username: string;
  credential: string;
  enabled: boolean;
  label?: string;
}

export interface OwnTurnSetting {
  servers: OwnTurnServer[];
  /** A minted-credential server is also set from the environment. */
  envConfigured: boolean;
}

export async function fetchOwnTurn(): Promise<OwnTurnSetting> {
  return adminFetch<OwnTurnSetting>("/admin/turn/own");
}

export async function saveOwnTurn(servers: OwnTurnServer[]): Promise<OwnTurnSetting & { dropped: number }> {
  return adminFetch<OwnTurnSetting & { dropped: number }>("/admin/turn/own", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ servers }),
  });
}

// The ads (Monetag) kill switch (see the API's adsConfig.ts, which still calls
// the field `adsterraEnabled`). Reading it needs no
// admin rights — it is the same value every visitor's page already fetches to
// decide whether to render a slot — so this goes to the public route rather
// than minting an admin-only mirror of it. Writing it is admin-only, and the
// API pushes the new value down every open socket before answering.
/**
 * The ad gate's two dials (see the API's adsConfig.ts), as the admin panel
 * reads and writes them.
 *
 * Kept beside the kill switch above because they share one document and one
 * route, and split into a type of their own because the panel edits them as a
 * pair: a "first" without an "interval" is not half a setting, it is a
 * setting nobody can read.
 */
export type BroadcastGateHours = { firstHours: number; intervalHours: number };

export async function fetchBroadcastGateHours(): Promise<BroadcastGateHours> {
  const res = await fetch(`${getSignalingHttpBase()}/ads/config`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as Record<string, unknown>;
  return {
    firstHours: typeof data.broadcastGateFirstHours === "number" ? data.broadcastGateFirstHours : 6,
    intervalHours:
      typeof data.broadcastGateIntervalHours === "number" ? data.broadcastGateIntervalHours : 2,
  };
}

/**
 * Writes the dials.
 *
 * The route takes the kill switch in the same body and requires it, so the
 * current value is sent back unchanged rather than guessed at — this saves
 * hours, and turning advertising off is not something it may do by accident.
 */
export async function setBroadcastGateHours(
  adsEnabled: boolean,
  hours: BroadcastGateHours
): Promise<BroadcastGateHours> {
  const data = await adminFetch<Record<string, unknown>>("/admin/ads/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      adsterraEnabled: adsEnabled,
      broadcastGateFirstHours: hours.firstHours,
      broadcastGateIntervalHours: hours.intervalHours,
    }),
  });
  return {
    firstHours: typeof data.broadcastGateFirstHours === "number" ? data.broadcastGateFirstHours : hours.firstHours,
    intervalHours:
      typeof data.broadcastGateIntervalHours === "number"
        ? data.broadcastGateIntervalHours
        : hours.intervalHours,
  };
}

export async function fetchAdsEnabled(): Promise<boolean> {
  const res = await fetch(`${getSignalingHttpBase()}/ads/config`);
  if (!res.ok) throw new Error(translate("adminApi.couldNotReadTheAdSettings"));
  const data = (await res.json()) as { adsterraEnabled?: unknown };
  return data.adsterraEnabled !== false;
}

export async function setAdsEnabled(enabled: boolean): Promise<boolean> {
  const data = await adminFetch<{ adsterraEnabled: boolean }>("/admin/ads/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ adsterraEnabled: enabled }),
  });
  updateCachedAdsEnabled(data.adsterraEnabled);
  return data.adsterraEnabled;
}

// Supporters list shown in the "Apoiar projeto" hover card (see
// components/SupportersTooltip.tsx) — same whole-list-replace shape as
// banned words, no per-item id.
// Tells every connected app to check GitHub for a new release right now,
// instead of on its own six-hourly schedule (see server/signaling.ts's POST
// /admin/desktop-update). Resolves with the number of *connections* that
// were notified — not desktop apps, which the server cannot count, since the
// shell and a browser tab are the same website on the same socket.
export async function launchDesktopUpdate(): Promise<number> {
  const data = await adminFetch<{ notified: number }>("/admin/desktop-update", {
    method: "POST",
  });
  return data.notified;
}

export type DesktopUpdateClicks = {
  /** Presses of the app's install button since the current rollout was launched. */
  clicks: number;
  /** When "lançar atualização" was last pressed, or null if it never was. */
  launchedAt: number | null;
  byVersion: { version: string; clicks: number }[];
};

// How many people installed the update that is being rolled out now — see the
// API's desktopUpdateClickStore.ts. Launching a new one starts the count over.
export async function fetchDesktopUpdateClicks(): Promise<DesktopUpdateClicks> {
  return adminFetch<DesktopUpdateClicks>("/admin/desktop-update/clicks");
}

// The desktop app's required/recommended versions — see the API's
// desktopMinVersionStore.ts and components/DesktopVersionGate. "" clears a
// field, an absent one is left alone. Resolves with the whole policy after.
export async function setDesktopVersionPolicy(patch: {
  minVersion?: string;
  recommendedVersion?: string;
}): Promise<{ minVersion: string | null; recommendedVersion: string | null }> {
  return adminFetch<{ minVersion: string | null; recommendedVersion: string | null }>(
    "/admin/desktop-update/min-version",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }
  );
}

// --- Go Live - Lite (the native Rust client): version + modification catalogue.
// See the API's liteStore.ts / liteRoutes.ts.

export type LiteModificationStatus = "active" | "coming-soon" | "disabled";

export type LiteRelease = {
  version: string;
  minVersion: string | null;
  mandatory: boolean;
  downloadUrl: string;
  sha256: string | null;
  modsDownloadUrl: string | null;
  modsSha256: string | null;
  releasePageUrl: string | null;
  notes: string | null;
  publishedAt: string;
};

export type LiteModification = {
  id: string;
  name: string;
  description: string;
  status: LiteModificationStatus;
  version: string;
  downloadUrl: string | null;
  fileName: string | null;
  sha256: string | null;
  order: number;
  updatedAt: string;
};

/** A version that was published and then replaced or taken down. */
export type LiteReleaseHistoryEntry = LiteRelease & { replacedAt: string; reason: "replaced" | "unpublished" };

/** Where the app's updates come from (API: liteStore.ts). */
export type LiteUpdateSource = "github" | "manual";
/** How the GitHub release is offered: "release" follows its text ("obrigatoria: sim" / "versao-minima:"). */
export type LiteGithubKind = "release" | "optional" | "below-min" | "everyone";

export type LiteGithubAsset = { name: string; url: string; size: number; sha256: string | null };

/** The latest release of the Lite's GitHub repository, as the API read it (liteGithub.ts). */
export type LiteGithubRelease = {
  repo: string;
  tag: string;
  version: string;
  name: string;
  htmlUrl: string;
  publishedAt: string | null;
  notes: string | null;
  mandatory: boolean;
  minVersion: string | null;
  core: LiteGithubAsset | null;
  mods: LiteGithubAsset | null;
  setup: LiteGithubAsset | null;
  catalog: unknown[] | null;
};

export type LiteGithubStatus = {
  repo: string;
  release: LiteGithubRelease | null;
  error: string | null;
  checkedAt: string | null;
  /** What GET /lite/version answers for this release with the override applied. */
  manifest: { version: string; mandatory: boolean; minVersion: string | null } | null;
};

export type LiteConfig = {
  release: LiteRelease | null;
  modifications: LiteModification[];
  setupUrl?: string | null;
  /** Newest first; absent on an API from before the history existed. */
  history?: LiteReleaseHistoryEntry[];
  /** Absent on an API from before the GitHub integration. */
  updateSource?: LiteUpdateSource;
  githubOverride?: { kind: LiteGithubKind; minVersion: string | null; updatedAt: string | null };
  github?: LiteGithubStatus;
};

export type LiteReleaseInput = Omit<LiteRelease, "publishedAt">;
export type LiteModificationInput = Partial<Omit<LiteModification, "updatedAt">>;

export async function fetchLiteConfig(): Promise<LiteConfig> {
  return adminFetch<LiteConfig>("/admin/lite");
}

const jsonInit = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

/** Source of updates and how the GitHub release is offered; open Lite apps check right away. */
export async function setLiteGithub(input: {
  updateSource?: LiteUpdateSource;
  kind?: LiteGithubKind;
  minVersion?: string | null;
}): Promise<LiteConfig> {
  return adminFetch<LiteConfig>("/admin/lite/github", jsonInit("PUT", input));
}

/** Reads GitHub now instead of waiting for the API's 5-minute check. */
export async function refreshLiteGithub(): Promise<LiteConfig> {
  return adminFetch<LiteConfig>("/admin/lite/github/refresh", jsonInit("POST"));
}

/** Publishes a version; open Lite clients check for it right away. */
export async function publishLiteRelease(input: LiteReleaseInput): Promise<LiteConfig> {
  return adminFetch<LiteConfig>("/admin/lite/release", jsonInit("PUT", input));
}

export async function unpublishLiteRelease(): Promise<LiteConfig> {
  return adminFetch<LiteConfig>("/admin/lite/release", jsonInit("DELETE"));
}

export async function createLiteModification(input: LiteModificationInput & { id: string; name: string }): Promise<LiteConfig> {
  return adminFetch<LiteConfig>("/admin/lite/modifications", jsonInit("POST", input));
}

export async function updateLiteModification(id: string, patch: LiteModificationInput): Promise<LiteConfig> {
  return adminFetch<LiteConfig>(`/admin/lite/modifications/${encodeURIComponent(id)}`, jsonInit("PATCH", patch));
}

export async function deleteLiteModification(id: string): Promise<LiteConfig> {
  return adminFetch<LiteConfig>(`/admin/lite/modifications/${encodeURIComponent(id)}`, jsonInit("DELETE"));
}

/** Where the setup is hosted; GET /lite/download counts and redirects there. null takes it down. */
export async function setLiteSetupUrl(setupUrl: string | null): Promise<LiteConfig> {
  return adminFetch<LiteConfig>("/admin/lite/setup", jsonInit("PUT", { setupUrl }));
}

// Go Live - Lite metrics (API: liteMetricsStore.ts). RAM in MB, CPU in % of the machine.
export type LiteDailyRow = {
  date: string;
  dau: number;
  downloads: number;
  downloadsUnique: number;
  setupOpen: number;
  setupInstall: number;
  setupUpdate: number;
  setupFail: number;
  setupOffline: number;
  newInstalls: number;
  updates: number;
  uninstalls: number;
  opens: number;
  roomJoins: number;
  useMinutes: number;
  ramIdleAvg: number | null;
  ramMediaAvg: number | null;
  ramPerMediaAvg: number | null;
  ramIdleOverPct: number | null;
  ramMediaOverPct: number | null;
  cpuAvg: number | null;
};

export type LiteMetrics = {
  generatedAt: string;
  days: number;
  budget: { idleMb: number; perMediaMb: number };
  totals: {
    installs: number;
    active1d: number;
    active7d: number;
    active30d: number;
    uninstalled: number;
    downloads: number;
    setupOpen: number;
    setupInstall: number;
    setupUpdate: number;
    setupFail: number;
    setupOffline: number;
    roomJoins: number;
    useMinutes: number;
  };
  period: {
    dauAvg: number;
    downloads: number;
    downloadsUnique: number;
    newInstalls: number;
    uninstalls: number;
    updates: number;
    setupInstall: number;
    setupFail: number;
    ramIdleAvg: number | null;
    ramMediaAvg: number | null;
    ramPerMediaAvg: number | null;
    ramIdleOverPct: number | null;
    ramMediaOverPct: number | null;
    cpuAvg: number | null;
    ramSamples: number;
  };
  daily: LiteDailyRow[];
  versions: { version: string; installs: number }[];
  mods: { id: string; installs: number; added: number; removed: number; setupPicks: number }[];
  live: { online: number; inRooms: number; sharing: number; micOn: number; versions: Record<string, number> };
};

export async function fetchLiteMetrics(days: number): Promise<LiteMetrics> {
  return adminFetch<LiteMetrics>(`/admin/lite/stats?days=${days}`);
}

export async function fetchAdminSupporters(): Promise<Supporter[]> {
  const data = await adminFetch<{ supporters: Supporter[] }>("/admin/supporters");
  return data.supporters;
}

export async function setSupporters(supporters: Supporter[]): Promise<Supporter[]> {
  const data = await adminFetch<{ supporters: Supporter[] }>("/admin/supporters", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ supporters }),
  });
  return data.supporters;
}

// The "acontecendo agora" corner card (see components/EventPromoWidget.tsx).
// Every write answers with the whole list and the live counters, so the panel
// never has to refetch.
export type EventPromoStats = { views: number; clicks: number; dismisses: number };
export type EventPromoAdminState = { promos: EventPromo[]; stats: Record<string, EventPromoStats> };

export async function fetchAdminEventPromos(): Promise<EventPromoAdminState> {
  return adminFetch<EventPromoAdminState>("/admin/event-promos");
}

export async function createEventPromo(input: EventPromoInput): Promise<EventPromoAdminState> {
  return adminFetch<EventPromoAdminState>("/admin/event-promos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function updateEventPromo(id: string, input: EventPromoInput): Promise<EventPromoAdminState> {
  return adminFetch<EventPromoAdminState>(`/admin/event-promos/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deleteEventPromo(id: string): Promise<EventPromoAdminState> {
  return adminFetch<EventPromoAdminState>(`/admin/event-promos/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

// Sidebar partner-ad slot (see components/PartnerCard.tsx). Unlike the
// announcement banner there can be more than one active at once — this is
// admin-only bookkeeping (weight/createdAt) on top of the public `Partner`
// shape everyone else gets.
export type AdminPartner = Partner & {
  // The full long-form copy (the public payload only says whether there is
  // one — see Partner.hasExtendedDescription). Absent on ads saved before it.
  extendedDescription?: string | null;
  weight: number;
  // The launch of an approved self-serve ad: served at launchWeight until
  // launchUntil (epoch ms). Absent on every other ad.
  launchWeight?: number | null;
  launchUntil?: number | null;
  createdAt: number;
  // Key to this ad's public report page (/ad/[token]) — the link the
  // admin hands an advertiser so they can watch their own numbers without an
  // account. Optional here only for a server that predates reports; every ad
  // gets one backfilled at startup (see the API's Partner.reportToken).
  reportToken?: string | null;
};

export type PartnerStats = {
  // Total impressions: one per *serve*, so a slot that rotates every five
  // minutes (see PartnerCard's rotation) counts each time it lands on this
  // ad, not once per visitor per session.
  views: number;
  // Reach per session: one per (tab x ad), which is exactly what the old
  // "views" counted before the slot started rotating. Kept as its own number
  // rather than folded into either neighbour — a visitor who reloads twice is
  // two sessions and one person, so this sits genuinely between the two.
  sessionViews?: number;
  // How many distinct people are behind those impressions. Only the server
  // can answer this — the browser has no idea who else is out there — so it
  // is optional here and rendered as "—" until the signaling server starts
  // sending it. Reporting it as 0 instead would be worse than admitting we
  // do not know: an unimplemented field would read as a real, alarming
  // measurement.
  uniqueViews?: number;
  // CTA clicks from the sidebar card. Anything counted before card and video
  // clicks were split lives here, since that is where the only button was.
  clicks: number;
  // Clicks on that same CTA from inside the reward-video popup. Optional/absent from a
  // server that predates the split — rendered as 0, not as "—", because
  // unlike uniqueViews this one *is* genuinely zero on such a server: no
  // video click was ever counted anywhere.
  clicksByVideo?: number;
  // How many times people minimized the left sidebar with this ad active.
  minimizes?: number;
  // Watch-to-earn funnel (see components/PartnerRewardModal.tsx) — all
  // optional/absent for an ad with no reward configured, or from a server
  // that predates this feature. rewardVideoOpens/rewardVideoCompletions are
  // raw counts (same caveat as views/clicks: a repeat visit counts again);
  // rewardClaims is a distinct-account count, same as uniqueViews, since the
  // server refuses a second claim from the same account outright.
  rewardVideoOpens?: number;
  rewardVideoCompletions?: number;
  rewardClaims?: number;
  // Distinct accounts that collected the click reward — same
  // one-claim-per-account guarantee as rewardClaims, counted separately
  // because the two rewards are claimed independently.
  clickRewardClaims?: number;
};

export type PartnerAdminList = {
  partners: AdminPartner[];
  emptyPercent: number;
  stats: Record<string, PartnerStats>;
} & PartnerLaunchSettings;

/** How an approved self-serve ad is launched (see the API's PartnerConfig). */
export type PartnerLaunchSettings = {
  launchWeight: number;
  launchMinutes: number;
  defaultWeight: number;
};

export type PartnerInput = {
  title: string;
  description: string;
  // Markdown shown beside the reward video; empty string clears it.
  extendedDescription?: string;
  imageUrl?: string;
  // Square brand mark; empty string clears it.
  iconUrl?: string;
  buttonLabel: string;
  buttonUrl: string;
  backgroundColor?: string;
  textColor?: string;
  buttonBackgroundColor?: string;
  buttonTextColor?: string;
  weight: number;
  expiresAt: number | null;
  rewardVideoUrl?: string;
  rewardPoints?: number;
  // Click-to-earn reward. Omitted entirely when the ad has none; the
  // placement only travels alongside an amount (see the server's
  // parsePartnerBody, which pairs them).
  clickRewardPoints?: number;
  clickRewardPlacement?: PartnerClickRewardPlacement;
  // Dayparts (see lib/partnerSchedule.ts). Always sent, empty array included:
  // an omitted list would leave whatever was saved before in place, and
  // deleting the last window has to actually delete it.
  schedules?: PartnerSchedule[];
};

/**
 * Sends a partner ad's image or reward video to the CDN through the API (see
 * its POST /admin/partners/upload) and answers the file's URL. The file goes
 * as the raw body, so a large video streams instead of being base64'd; XHR
 * rather than fetch only for the upload progress.
 */
export function uploadPartnerMedia(
  file: File,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
  // "/partner-orders/upload" for the self-serve dashboard, where an advertiser
  // uploads their own ad's media — with or without an account (nothing goes
  // live before review).
  endpoint = "/admin/partners/upload"
): Promise<string> {
  const token = getAccountToken();
  const advertiser = endpoint !== "/admin/partners/upload";
  if (!token && !advertiser) return Promise.reject(new Error("unauthorized"));
  const query = new URLSearchParams({ type: file.type, name: file.name });
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${getSignalingHttpBase()}${endpoint}?${query.toString()}`);
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    };
    xhr.onload = () => {
      let data: { url?: string; error?: string } | null = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && data?.url) resolve(data.url);
      else reject(new Error(data?.error ?? translate("adminApi.errorStatus", { status: xhr.status })));
    };
    xhr.onerror = () => reject(new Error(translate("admin.partnerAdsPanel.uploadFailed")));
    xhr.onabort = () => reject(new DOMException("Aborted", "AbortError"));
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

export async function fetchAdminPartners(): Promise<PartnerAdminList> {
  return adminFetch<PartnerAdminList>("/admin/partners");
}

export async function createPartner(
  input: PartnerInput
): Promise<{ partner: AdminPartner; stats: PartnerStats }> {
  return adminFetch("/admin/partners", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function editPartner(
  id: string,
  input: PartnerInput
): Promise<{ partner: AdminPartner; stats: PartnerStats }> {
  return adminFetch(`/admin/partners/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function deletePartner(id: string): Promise<void> {
  await adminFetch<void>(`/admin/partners/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function setPartnerLaunchSettings(settings: PartnerLaunchSettings): Promise<PartnerLaunchSettings> {
  return adminFetch<PartnerLaunchSettings>("/admin/partner-settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
}

export async function setPartnerEmptyPercent(emptyPercent: number): Promise<number> {
  const data = await adminFetch<{ emptyPercent: number }>("/admin/partner-settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ emptyPercent }),
  });
  return data.emptyPercent;
}

// Affiliate products in the partner slot (see the API's
// affiliateProductRoutes.ts). Every write answers the whole list.
export type AffiliateProduct = {
  id: string;
  title: string;
  description: string;
  imageUrl: string | null;
  url: string;
  store: string;
  price: number | null;
  originalPrice: number | null;
  currency: string;
  badge: string;
  note: string;
  shipping: string;
  buttonLabel: string;
  weight: number;
  enabled: boolean;
  createdAt: number;
  // Key to its public report page (/ad/[token]), same page as an ad's.
  reportToken?: string | null;
  // Watch-to-earn: points is non-null exactly when the video is.
  rewardVideoUrl?: string | null;
  rewardPoints?: number | null;
  // Re-read the price from the link's page on a timer. When that last ran, and
  // why it did not work if it did not: a failure keeps the old price.
  autoUpdatePrice?: boolean;
  priceCheckedAt?: number | null;
  priceCheckError?: string | null;
  // Room categories it is for: what the personalised pick matches against.
  interests?: string[];
  // One price a day, the last 30 days (t = start of the day).
  priceHistory?: { t: number; p: number }[];
  // "shopee" = made and kept up to date by the Shopee sync.
  source?: "manual" | "shopee";
  externalId?: string | null;
  // The same link with the personalised side's sub id.
  personalizedUrl?: string | null;
  lastSeenAt?: number | null;
  // The store page (/store, the API's storefront.ts). Absent placement = both.
  placement?: "both" | "store" | "slot";
  featured?: boolean;
  // A real end for this price (epoch ms): a countdown, and off the store once it passes.
  dealEndsAt?: number | null;
  coupon?: string;
  rating?: number | null;
  ratingCount?: number | null;
  sales?: number | null;
};

export type StorefrontCampaign = { title: string; subtitle: string; endsAt: number | null };

export type AffiliateProductInput = Omit<
  AffiliateProduct,
  | "id"
  | "createdAt"
  | "reportToken"
  | "priceCheckedAt"
  | "priceCheckError"
  | "priceHistory"
  | "source"
  | "externalId"
  | "personalizedUrl"
  | "lastSeenAt"
>;
export type ImportedAffiliateProduct = Pick<
  AffiliateProduct,
  | "title"
  | "description"
  | "imageUrl"
  | "store"
  | "price"
  | "originalPrice"
  | "currency"
  | "badge"
  | "note"
  | "shipping"
  | "interests"
  | "rating"
  | "ratingCount"
>;
// The Shopee sync's settings (the API's ShopeeSyncConfig). Credentials are env-only.
export type ShopeeSyncConfig = {
  enabled: boolean;
  autoEnable: boolean;
  perKeyword: number;
  keywords: Record<string, string[]>;
  lastSyncAt: number | null;
  lastSyncError: string | null;
  lastSyncSummary: string | null;
  runningSince: number | null;
};
export type AffiliateProductList = {
  products: AffiliateProduct[];
  adsPercent: number;
  shopee?: ShopeeSyncConfig;
  // Whether the API has the Shopee credentials in its env.
  shopeeConfigured?: boolean;
  // The same numbers as an ad's: the API counts both under the same stats.
  stats: Record<string, PartnerStats>;
  // The store page's settings, and how many opened each product from it.
  storefront?: { campaign: StorefrontCampaign | null };
  storeClicks?: Record<string, { today: number; week: number }>;
};

const JSON_HEADERS = { "Content-Type": "application/json" };

export async function fetchAffiliateProducts(): Promise<AffiliateProductList> {
  return adminFetch<AffiliateProductList>("/admin/affiliate-products");
}

export async function createAffiliateProduct(input: AffiliateProductInput): Promise<AffiliateProductList> {
  return adminFetch("/admin/affiliate-products", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(input) });
}

export async function editAffiliateProduct(id: string, input: AffiliateProductInput): Promise<AffiliateProductList> {
  return adminFetch(`/admin/affiliate-products/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify(input),
  });
}

export async function saveStorefrontCampaign(campaign: StorefrontCampaign | null): Promise<AffiliateProductList> {
  return adminFetch("/admin/storefront", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ campaign }) });
}

export async function patchAffiliateProduct(
  id: string,
  patch: {
    enabled?: boolean;
    autoUpdatePrice?: boolean;
    featured?: boolean;
    placement?: "both" | "store" | "slot";
    dealEndsAt?: null;
  }
): Promise<AffiliateProductList> {
  return adminFetch(`/admin/affiliate-products/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: JSON_HEADERS,
    body: JSON.stringify(patch),
  });
}

export async function deleteAffiliateProduct(id: string): Promise<AffiliateProductList> {
  return adminFetch(`/admin/affiliate-products/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function setAffiliateAdsPercent(adsPercent: number): Promise<number> {
  const data = await adminFetch<{ adsPercent: number }>("/admin/affiliate-settings", {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify({ adsPercent }),
  });
  return data.adsPercent;
}

export async function saveShopeeSync(
  input: Partial<Pick<ShopeeSyncConfig, "enabled" | "autoEnable" | "perKeyword" | "keywords">>
): Promise<AffiliateProductList> {
  return adminFetch("/admin/affiliate-shopee", { method: "PUT", headers: JSON_HEADERS, body: JSON.stringify(input) });
}

export async function startShopeeSync(): Promise<void> {
  await adminFetch("/admin/affiliate-shopee/sync", { method: "POST" });
}

export async function importAffiliateProduct(url: string): Promise<ImportedAffiliateProduct> {
  const data = await adminFetch<{ product: ImportedAffiliateProduct }>("/admin/affiliate-products/import", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ url }),
  });
  return data.product;
}

// ── Client eval ────────────────────────────────────────────────────────────
//
// The targeting model is shared with the server (see the API's adminEval.ts) —
// mirrored here rather than imported because the two are different packages,
// and the shapes are small and change together. The field/op lists drive the
// panel's dropdowns so a new field is added in one place.

export type EvalOp = "eq" | "neq" | "contains" | "regex" | "exists" | "is" | "has";
export type EvalClause = { field: string; op: EvalOp; value?: string };
export type EvalFilter = { combine: "and" | "or"; clauses: EvalClause[] };

// Each targetable field, its value kind, and a human label. `bool` fields use
// the "is" op with a true/false value; `string` fields use the text ops.
// `enum` values feed a dropdown instead of a free text box.
export type EvalFieldDef = {
  key: string;
  label: string;
  kind: "string" | "bool";
  // When set, the value is chosen from these instead of typed.
  options?: readonly string[];
  placeholder?: string;
};

// Must stay in step with the API's CLIENT_PLATFORMS.
export const EVAL_DEVICE_OPTIONS = [
  "desktop-browser",
  "desktop-webview",
  "desktop-app",
  "mobile-browser",
  "mobile-webview",
  "unknown",
] as const;

export const EVAL_FIELDS: readonly EvalFieldDef[] = [
  { key: "version", get label() { return translate("adminApi.buildCommit"); }, kind: "string", placeholder: "ex: 0.1.17-abc1234" },
  { key: "room", get label() { return translate("common.room"); }, kind: "string", placeholder: "handle da sala" },
  { key: "inRoom", get label() { return translate("adminApi.isInARoom"); }, kind: "bool" },
  { key: "path", get label() { return translate("adminApi.currentPage"); }, kind: "string", placeholder: "ex: /watch/" },
  { key: "platform", get label() { return translate("adminApi.device"); }, kind: "string", options: EVAL_DEVICE_OPTIONS },
  { key: "name", get label() { return translate("common.name"); }, kind: "string" },
  { key: "userId", get label() { return translate("adminApi.idAccountOrGuest"); }, kind: "string" },
  { key: "accountId", get label() { return translate("adminApi.accountId"); }, kind: "string" },
  { key: "guestId", get label() { return translate("adminApi.guestId"); }, kind: "string" },
  { key: "account", get label() { return translate("adminApi.isASignedInAccount"); }, kind: "bool" },
  { key: "registered", get label() { return translate("adminApi.hasRegisteredAName"); }, kind: "bool" },
  { key: "flag", get label() { return translate("adminApi.accountFlag"); }, kind: "string", get placeholder() { return translate("adminApi.eGVerifiedAdmin"); } },
  { key: "sharing", get label() { return translate("adminApi.broadcastingScreenOrCamera"); }, kind: "bool" },
  { key: "sharingScreen", get label() { return translate("adminApi.broadcastingTheScreen"); }, kind: "bool" },
  { key: "sharingCamera", get label() { return translate("adminApi.broadcastingTheCamera"); }, kind: "bool" },
  { key: "mic", get label() { return translate("adminApi.microphoneOn"); }, kind: "bool" },
  { key: "ip", label: "IP", kind: "string" },
  { key: "fingerprint", get label() { return translate("adminApi.fingerprint"); }, kind: "string" },
] as const;

// Which ops each value kind offers, in menu order.
export const EVAL_STRING_OPS: { value: EvalOp; label: string }[] = [
  { value: "eq", get label() { return translate("adminApi.isEqualTo"); } },
  { value: "neq", get label() { return translate("adminApi.isDifferentFrom"); } },
  { value: "contains", get label() { return translate("adminApi.contains"); } },
  { value: "regex", label: "casa regex" },
  { value: "exists", get label() { return translate("adminApi.existsNotEmpty"); } },
];
export const EVAL_BOOL_OPS: { value: EvalOp; label: string }[] = [
  { value: "is", get label() { return translate("adminApi.is"); } },
];

export function evalFieldDef(key: string): EvalFieldDef | undefined {
  return EVAL_FIELDS.find((f) => f.key === key);
}

export type EvalResult = { id: string; matched: number; total: number };

export async function sendClientEval(code: string, filter: EvalFilter): Promise<EvalResult> {
  return adminFetch<EvalResult>("/admin/eval", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, filter }),
  });
}

// ─── Conceder plano ───────────────────────────────────────────────────────
//
// Comping somebody a plan by hand (see the API's premiumRoutes admin block).
// Deliberately its own set of calls rather than reusing the buyer-facing
// /premium routes: those are about money, and nothing here involves any.

export interface AdminAccountHit {
  id: string;
  username: string;
  displayName: string;
  /** The flags actually stored — never the projection, which adds PRO. */
  flags: string[];
  points: number;
  premium: { method?: string; currentPeriodEnd: number; status: string } | null;
}

export interface AdminPlanOption {
  id: string;
  title: string;
  priceLabel: string;
  active: boolean;
}

/**
 * One account search for the whole admin area, so "find the person" behaves
 * the same wherever it is asked.
 *
 * `canEditAdminFlags` is what to *offer*: the server enforces the ADMIN /
 * ADMIN_MASTER rules again on every write, whatever this page draws.
 */
export async function searchAdminAccounts(
  query: string
): Promise<{ accounts: AdminAccountHit[]; canEditAdminFlags: boolean }> {
  return adminFetch<{ accounts: AdminAccountHit[]; canEditAdminFlags: boolean }>(
    `/admin/accounts?q=${encodeURIComponent(query)}`
  );
}

/** One administrator, for the permissions tab (ADMIN_MASTER only). */
export interface AdminMember {
  id: string;
  username: string;
  displayName: string;
  flags: string[];
}

export async function fetchAdmins(): Promise<AdminMember[]> {
  const data = await adminFetch<{ admins: AdminMember[] }>("/admin/admins");
  return data.admins;
}

/**
 * Sets whether an account is an administrator and what it may do. Rewrites
 * only ADMIN and the ADMIN_PERM_* flags; returns the stored flags after.
 */
export async function setAdminPermissions(
  userId: string,
  admin: boolean,
  permissions: string[]
): Promise<string[]> {
  const data = await adminFetch<{ account: { flags: string[] } }>(
    `/admin/accounts/${encodeURIComponent(userId)}/admin-permissions`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ admin, permissions }),
    }
  );
  return data.account.flags;
}

/** Replaces an account's flags with exactly this list. */
export async function setAccountFlags(userId: string, flags: string[]): Promise<string[]> {
  const data = await adminFetch<{ account: { flags: string[] } }>(
    `/admin/accounts/${encodeURIComponent(userId)}/flags`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ flags }),
    }
  );
  return data.account.flags;
}

/**
 * Renames somebody's username and returns the one the server saved (a bot's
 * keeps its "_bot" suffix). Admin-only rules: down to 1 character, no weekly
 * limit — see the API's changeAccountUsername.
 */
export async function setAccountUsername(userId: string, username: string): Promise<string> {
  const data = await adminFetch<{ account: { id: string; username: string } }>(
    `/admin/accounts/${encodeURIComponent(userId)}/username`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username }),
    }
  );
  return data.account.username;
}

/**
 * A link that lets whoever opens it set this account's password (see the
 * API's passwordResetLinkRoutes.ts). Any older link for the account dies.
 */
export async function createPasswordResetLink(
  userId: string
): Promise<{ token: string; expiresAt: number }> {
  return adminFetch<{ token: string; expiresAt: number }>(
    `/admin/accounts/${encodeURIComponent(userId)}/password-reset-link`,
    { method: "POST" }
  );
}

// ─── Groups ──────────────────────────────────────────────────────────────

/** A group as the admin panel sees it — see the API's adminGroup. */
export interface AdminGroupHit {
  id: string;
  name: string;
  description: string;
  iconUrl: string | null;
  visibility: "private" | "public";
  flags: string[];
  memberCount: number;
  channelCount: number;
  createdAt: number;
  owner: { id: string; displayName: string; username: string | null };
  suspension: { reason: string; at: number; by: string } | null;
}

/** By id or a piece of the name; the newest groups when the query is empty. */
export async function searchAdminGroups(query: string): Promise<AdminGroupHit[]> {
  const data = await adminFetch<{ groups: AdminGroupHit[] }>(`/admin/groups?q=${encodeURIComponent(query)}`);
  return data.groups;
}

/** Replaces a group's flags with exactly this list. */
export async function setAdminGroupFlags(groupId: string, flags: string[]): Promise<AdminGroupHit> {
  const data = await adminFetch<{ group: AdminGroupHit }>(`/admin/groups/${encodeURIComponent(groupId)}/flags`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ flags }),
  });
  return data.group;
}

/** Suspends a group — out of use for everybody in it until lifted. */
export async function suspendAdminGroup(groupId: string, reason: string): Promise<AdminGroupHit> {
  const data = await adminFetch<{ group: AdminGroupHit }>(
    `/admin/groups/${encodeURIComponent(groupId)}/suspension`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    }
  );
  return data.group;
}

export async function unsuspendAdminGroup(groupId: string): Promise<AdminGroupHit> {
  const data = await adminFetch<{ group: AdminGroupHit }>(
    `/admin/groups/${encodeURIComponent(groupId)}/suspension`,
    { method: "DELETE" }
  );
  return data.group;
}

/** Deletes a group for good. */
export async function deleteAdminGroup(groupId: string): Promise<void> {
  await adminFetch<{ ok: true }>(`/admin/groups/${encodeURIComponent(groupId)}`, { method: "DELETE" });
}

// ─── Bots ────────────────────────────────────────────────────────────────

/** A bot as the admin panel sees it — see the API's adminBotRoutes. */
export interface AdminBotHit {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string | null;
  /** Stored flags, never the projection. */
  flags: string[];
  /** Anybody who runs a group may add it; otherwise only its owner. */
  public: boolean;
  owner: { id: string; username: string | null; displayName: string | null } | null;
  groupCount: number;
  online: boolean;
  suspension: { reason: string; at: number; expiresAt: number | null } | null;
  createdAt: number;
}

export type AdminBotFilter = "all" | "public" | "private" | "suspended" | "online";

export type AdminBotList = {
  bots: AdminBotHit[];
  total: number;
  counts: { all: number; public: number; suspended: number; online: number };
};

/** A bot's group, as the admin panel lists it. */
export type AdminBotGroup = { id: string; name: string; iconUrl: string | null; memberCount: number; suspended?: boolean };

/** Bots by name, @username, id or owner; the newest when the query is empty. */
export async function searchAdminBots(query: string, filter: AdminBotFilter): Promise<AdminBotList> {
  return adminFetch<AdminBotList>(
    `/admin/bots?q=${encodeURIComponent(query)}&filter=${encodeURIComponent(filter)}`
  );
}

export async function fetchAdminBot(botId: string): Promise<{ bot: AdminBotHit; groups: AdminBotGroup[] }> {
  return adminFetch(`/admin/bots/${encodeURIComponent(botId)}`);
}

/** Suspends a bot: disconnected now, its token refused, not addable to groups. */
export async function suspendAdminBot(
  botId: string,
  reason: string,
  durationMinutes: number | null
): Promise<AdminBotHit> {
  const data = await adminFetch<{ bot: AdminBotHit }>(`/admin/bots/${encodeURIComponent(botId)}/suspend`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason, durationMinutes }),
  });
  return data.bot;
}

export async function unsuspendAdminBot(botId: string): Promise<AdminBotHit> {
  const data = await adminFetch<{ bot: AdminBotHit }>(`/admin/bots/${encodeURIComponent(botId)}/suspend`, {
    method: "DELETE",
  });
  return data.bot;
}

export async function setAdminBotPublic(botId: string, isPublic: boolean): Promise<AdminBotHit> {
  const data = await adminFetch<{ bot: AdminBotHit }>(`/admin/bots/${encodeURIComponent(botId)}/public`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ public: isPublic }),
  });
  return data.bot;
}

/** Kills the bot's token; the owner makes a new one from the developer dashboard. */
export async function revokeAdminBotToken(botId: string): Promise<void> {
  await adminFetch<void>(`/admin/bots/${encodeURIComponent(botId)}/revoke-token`, { method: "POST" });
}

/** Takes the bot out of every group it is in (not the ones it owns). */
export async function removeAdminBotFromGroups(
  botId: string
): Promise<{ bot: AdminBotHit; groups: AdminBotGroup[] }> {
  return adminFetch(`/admin/bots/${encodeURIComponent(botId)}/leave-groups`, { method: "POST" });
}

/** Deletes a bot for good. */
export async function deleteAdminBot(botId: string): Promise<void> {
  await adminFetch<void>(`/admin/bots/${encodeURIComponent(botId)}`, { method: "DELETE" });
}

/** One theme as the moderation panel sees it. */
export type AdminThemeHit = {
  id: string;
  name: string;
  description: string;
  published: boolean;
  price: number;
  likes: number;
  uses: number;
  createdAt: number;
  authorId: string;
  authorName: string | null;
  authorUsername: string | null;
  authorBanned: boolean;
  /** Enough to draw the swatch. Typed loosely on purpose — the panel only
      reads colours out of it, and pinning the palette's shape here would be a
      second copy of it to keep in step with lib/roomThemes. */
  spec: { palette?: Record<string, string>; accent?: string } | null;
};

/** Themes by name, by id, or by who made them. Includes private ones. */
export async function searchAdminThemes(query: string): Promise<AdminThemeHit[]> {
  const data = await adminFetch<{ themes: AdminThemeHit[] }>(
    `/admin/themes?q=${encodeURIComponent(query)}`
  );
  return data.themes;
}

/** Everything one person has made — what a ban decision is made on. */
export async function fetchAdminThemesByAuthor(authorId: string): Promise<AdminThemeHit[]> {
  const data = await adminFetch<{ themes: AdminThemeHit[] }>(
    `/admin/themes/by-author/${encodeURIComponent(authorId)}`
  );
  return data.themes;
}

/**
 * Deletes a theme, optionally banning its author in the same request.
 *
 * One call rather than two because it is one decision — see the API's
 * adminThemeRoutes. Answers whether the ban actually landed.
 */
export async function deleteAdminTheme(
  themeId: string,
  banAuthor = false
): Promise<{ banned: boolean }> {
  return adminFetch<{ ok: true; banned: boolean }>(
    `/admin/themes/${encodeURIComponent(themeId)}`,
    {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ banAuthor }),
    }
  );
}

export type AdminCameraEffectHit = {
  id: string;
  name: string;
  authorId: string;
  authorUsername: string | null;
  uses: number;
  updatedAt: number;
  authorBanned: boolean;
};

/** The effects workshop's effects, by name, by id, or by who made them. */
export async function searchAdminCameraEffects(query: string): Promise<AdminCameraEffectHit[]> {
  const data = await adminFetch<{ effects: AdminCameraEffectHit[] }>(
    `/admin/camera-effects?q=${encodeURIComponent(query)}`
  );
  return data.effects;
}

export type AdminCameraEffectReport = {
  reason: string;
  note: string;
  createdAt: number;
  reporterUsername: string | null;
};

/** What is waiting for a moderator: most reported first. */
export async function fetchAdminCameraEffectReports(): Promise<
  { effect: AdminCameraEffectHit; reports: AdminCameraEffectReport[] }[]
> {
  const data = await adminFetch<{ queue: { effect: AdminCameraEffectHit; reports: AdminCameraEffectReport[] }[] }>(
    "/admin/camera-effects/reports"
  );
  return data.queue;
}

export async function dismissAdminCameraEffectReports(id: string): Promise<void> {
  await adminFetch<{ ok: true }>(`/admin/camera-effects/${encodeURIComponent(id)}/dismiss`, { method: "POST" });
}

export async function deleteAdminCameraEffect(id: string, banAuthor = false): Promise<void> {
  await adminFetch<{ ok: true }>(`/admin/camera-effects/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ banAuthor }),
  });
}

/** Sets or lifts the theme ban on one account. */
export async function setThemeBan(userId: string, banned: boolean): Promise<boolean> {
  const data = await adminFetch<{ banned: boolean }>(
    `/admin/accounts/${encodeURIComponent(userId)}/theme-ban`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ banned }),
    }
  );
  return data.banned;
}

export async function fetchAdminPlans(): Promise<AdminPlanOption[]> {
  const data = await adminFetch<{ plans: AdminPlanOption[] }>("/admin/premium/plans");
  return data.plans;
}

export async function grantPremium(userId: string, planId: string, days: number): Promise<void> {
  await adminFetch("/admin/premium/grant", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, planId, days }),
  });
}

export async function revokePremiumGrant(userId: string): Promise<void> {
  await adminFetch(`/admin/premium/grant/${encodeURIComponent(userId)}`, { method: "DELETE" });
}

/** One comped gift link, as the panel that made it shows it. */
export interface AdminGift {
  giftId: string;
  code: string;
  days: number;
  /** Set when the gift is measured in hours (then `days` is 0). */
  hours?: number | null;
  planId: string;
  planTitle: string;
  /** Free trial on a Stripe subscription instead of plain days. */
  trialOnly?: boolean;
  /** A "gift de experimentar": 2h, once per account (TEST_GIFT_REDEEM). */
  testGift?: boolean;
  /** An item (an avatar frame) instead of plan time; planId is then "cosmetic". */
  cosmetic?: AdminGiftCosmetic;
}

/** The item a cosmetic gift gives. `value` is the frame's picture. */
export interface AdminGiftCosmetic {
  id: string;
  type: string;
  label: string;
  value: string;
}

/**
 * Mints a gift link nobody paid for.
 *
 * Unaddressed on purpose — handing a plan to a named account is grantPremium
 * above, which needs no link and no redemption. This is for the case that one
 * cannot serve: a prize or a giveaway, where who ends up with it is decided
 * after the fact, possibly by somebody who has no account yet.
 */
/** Who may redeem an admin gift, by username. Empty `allowed` = anybody. */
export interface AdminGiftAccess {
  allowedUsernames?: string[];
  blockedUsernames?: string[];
}

/** How long a gift lasts: days, or hours. A test gift ignores it (always 2h). */
export type AdminGiftDuration = { days: number } | { hours: number };

export async function createAdminGift(
  planId: string,
  duration: AdminGiftDuration,
  expiresAt: number | null = null,
  access: AdminGiftAccess = {},
  trialOnly = false,
  testGift = false
): Promise<AdminGift> {
  return adminFetch<AdminGift>("/admin/premium/gift", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ planId, ...duration, expiresAt, ...access, trialOnly, testGift }),
  });
}

/**
 * Mints a gift link for an item (an avatar frame) instead of plan time: the
 * same link, expiry and allow/block lists as a plan gift; whoever redeems it
 * owns the item and wears it.
 */
export async function createAdminCosmeticGift(
  cosmeticId: string,
  expiresAt: number | null = null,
  access: AdminGiftAccess = {}
): Promise<AdminGift> {
  return adminFetch<AdminGift>("/admin/premium/gift", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cosmeticId, expiresAt, ...access }),
  });
}

/** One admin gift as the list shows it. "expired" is derived by the API. */
export interface AdminGiftRow extends AdminGift {
  status: "paid" | "delivered" | "revoked" | "expired";
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  deliveredAt: number | null;
  from: { username: string; displayName: string } | null;
  to: { username: string; displayName: string } | null;
  /** Usernames. Empty `allowed` means anybody not in `blocked`. */
  allowed: string[];
  blocked: string[];
}

/** Every gift minted from the admin panel, newest first. */
export async function fetchAdminGifts(): Promise<AdminGiftRow[]> {
  const data = await adminFetch<{ gifts: AdminGiftRow[] }>("/admin/premium/gifts");
  return data.gifts;
}

/** Takes back an admin gift nobody has redeemed. */
export async function revokeAdminGift(giftId: string): Promise<void> {
  await adminFetch(`/admin/premium/gift/${encodeURIComponent(giftId)}/revoke`, { method: "POST" });
}

/**
 * Changes an unredeemed admin gift. Only the fields passed change:
 * `expiresAt` (null clears it) and the allow/block lists.
 */
export async function updateAdminGift(
  giftId: string,
  patch: { expiresAt?: number | null } & AdminGiftAccess
): Promise<void> {
  await adminFetch(`/admin/premium/gift/${encodeURIComponent(giftId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

/** "@ana, bia joao" → ["ana", "bia", "joao"]. */
export function parseUsernameList(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((u) => u.trim().replace(/^@/, "")).filter(Boolean))];
}

// ─── Cancelamentos ────────────────────────────────────────────────────────

/** One person's answers on the way out. See the API's premiumCancelModels. */
export interface AdminCancellation {
  id: string;
  accountId: string;
  username: string;
  planId: string;
  planTitle: string;
  cycle: string | null;
  provider: string;
  /** How long they had been paying, in ms. Null when unknowable. */
  subscribedForMs: number | null;
  reason: string;
  reasonOther: string | null;
  improvement: string;
  comeback: string;
  usage: string;
  createdAt: number;
}

/**
 * The cancellation surveys, newest first, with the tally of reasons.
 *
 * The tally is counted by the API over the same rows rather than here, so the
 * summary and the list can never disagree about what was said.
 */
export async function fetchCancellations(
  limit = 100
): Promise<{ cancellations: AdminCancellation[]; reasons: Record<string, number> }> {
  return adminFetch(`/admin/premium/cancellations?limit=${limit}`);
}

/** One payment method's side of a cell's cohort. See the API's premiumLedger. */
export interface PremiumMethodCohort {
  buyers: number;
  /** Old enough to have renewed (or come back) by now. */
  matured: number;
  /** Of the matured, paid for the next stretch. */
  kept: number;
  ended: number;
  /** Pix only: came back as a subscription. */
  toSub: number;
  firstCents: number;
  ltvCents: number;
}

/** The first buyers of one combination cell, followed since. */
export interface PremiumCellCohort {
  combo: string;
  buyers: number;
  ltvCents: number;
  ltvSq: number;
  pix: PremiumMethodCohort;
  sub: PremiumMethodCohort;
  refusedFirst: number;
  refusedRenewal: number;
}

export interface PremiumCohorts {
  now: number;
  subGraceDays: number;
  pixWindowDays: number;
  /** The oldest row read — how far back the ledger actually reaches. */
  firstAt: number | null;
  cells: PremiumCellCohort[];
}

export async function fetchPremiumCohorts(days = 365): Promise<PremiumCohorts> {
  return adminFetch(`/admin/premium/cohorts?days=${days}`);
}

// ─── Registro de ações ────────────────────────────────────────────────────

export interface AdminLogEntry {
  id: string;
  adminId: string;
  adminUsername: string;
  method: string;
  path: string;
  status: number;
  details: string;
  ip: string;
  ts: number;
}

/**
 * The administrators' record. `canDelete` says whether to draw the delete
 * control — the server enforces it regardless (only ADMIN_MASTER), so this is
 * what to *show*, never what is allowed.
 */
export async function fetchAdminLog(
  before?: number
): Promise<{ entries: AdminLogEntry[]; canDelete: boolean }> {
  const query = before ? `?before=${before}` : "";
  return adminFetch<{ entries: AdminLogEntry[]; canDelete: boolean }>(`/admin/logs${query}`);
}

export async function deleteAdminLogEntry(id: string): Promise<void> {
  await adminFetch(`/admin/logs/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** How an admin's points edit is meant to be applied. */
export type PointsMode = "set" | "add" | "remove";

/**
 * Changes somebody's points and returns their new total.
 *
 * The mode goes to the server rather than being resolved here into a final
 * number: an increment computed in the browser would be based on the total
 * the page happened to load, and anything the account earned since would be
 * erased by the save.
 */
export async function setAccountPoints(
  id: string,
  mode: PointsMode,
  amount: number
): Promise<number> {
  const data = await adminFetch<{ account: { id: string; points: number } }>(
    `/admin/accounts/${encodeURIComponent(id)}/points`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, amount }),
    }
  );
  return data.account.points;
}

// ─── Regras de flag automática ───────────────────────────────────────────

export interface AutoFlagRule {
  id: string;
  label: string;
  kind: "signup" | "subscription";
  planId: string | null;
  from: number | null;
  to: number | null;
  flag: string;
  enabled: boolean;
  createdAt: number;
}

export async function fetchAutoFlagRules(): Promise<AutoFlagRule[]> {
  const data = await adminFetch<{ rules: AutoFlagRule[] }>("/admin/auto-flags");
  return data.rules;
}

export async function createAutoFlagRule(input: {
  label: string;
  kind: "signup" | "subscription";
  planId: string | null;
  /** ISO dates, as the date inputs produce them. Either may be null. */
  from: string | null;
  to: string | null;
  flag: string;
}): Promise<AutoFlagRule> {
  const data = await adminFetch<{ rule: AutoFlagRule }>("/admin/auto-flags", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return data.rule;
}

export async function setAutoFlagRuleEnabled(id: string, enabled: boolean): Promise<AutoFlagRule[]> {
  const data = await adminFetch<{ rules: AutoFlagRule[] }>(
    `/admin/auto-flags/${encodeURIComponent(id)}`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled }),
    }
  );
  return data.rules;
}

export async function deleteAutoFlagRule(id: string): Promise<AutoFlagRule[]> {
  const data = await adminFetch<{ rules: AutoFlagRule[] }>(
    `/admin/auto-flags/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
  return data.rules;
}

/** Applies every rule to every account. Returns how much it granted. */
export async function runAutoFlagRules(): Promise<{ accounts: number; grants: number }> {
  return adminFetch<{ accounts: number; grants: number }>("/admin/auto-flags/run", {
    method: "POST",
  });
}

// ---------------------------------------------------------------------------
// Feature rollouts (see the API's featureStore.ts)

export type FeatureTarget = "user" | "room" | "group";
export type FeaturePlatform =
  | "desktop-browser"
  | "desktop-app"
  | "mobile-browser"
  | "mobile-app"
  | "android-app"
  | "ios-app";

export interface FeatureOverride {
  id: string;
  variant: string;
  note: string;
}

export interface AdminFeature {
  key: string;
  name: string;
  description: string;
  target: FeatureTarget;
  rolloutBp: number;
  variants: string[];
  /** One per treatment; empty means an even split. */
  weights: number[];
  overrides: FeatureOverride[];
  salt: string;
  requiredFlags: string[];
  platforms: FeaturePlatform[];
  includeGuests: boolean;
  serverOnly: boolean;
  /** Events the site may report while this feature is live. Absent on an older API. */
  clientEvents?: string[];
  /** Attribute names its events are broken down by ("platform" is filled by the API). Absent on an older API. */
  clientTags?: string[];
  /** Values the experiment reads on the API, as JSON. Absent on an older API. */
  data?: Record<string, unknown>;
  /** Events shown first in the stats, shared by every admin. Absent on an older API. */
  pinnedEvents?: string[];
  enabled: boolean;
  archived: boolean;
  history: { at: number; rolloutBp: number; enabled: boolean; by: string }[];
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

/** What the create and edit forms send. `rollout` is a percent (0–100). */
export interface FeatureWrite {
  key?: string;
  name?: string;
  description?: string;
  target?: FeatureTarget;
  rollout?: number;
  variants?: string[];
  /** One per treatment, any scale. Empty = even split. */
  weights?: number[];
  overrides?: FeatureOverride[];
  requiredFlags?: string[];
  platforms?: FeaturePlatform[];
  includeGuests?: boolean;
  serverOnly?: boolean;
  clientEvents?: string[];
  clientTags?: string[];
  data?: Record<string, unknown>;
  pinnedEvents?: string[];
  enabled?: boolean;
  archived?: boolean;
  reshuffle?: boolean;
}

export interface FeatureStats {
  groups: Record<string, { exposures: number; uniqueExposures: number }>;
  /** Events that reached the feature but were not counted, by reason. Absent on an older API. */
  skipped?: Record<string, Record<string, number>>;
  events: Record<string, Record<string, { count: number; unique: number; value: number }>>;
  daily: { day: string; exposures: Record<string, number>; events: Record<string, Record<string, number>> }[];
  /** Counts per combination of attributes (lifetime), when the feature declares any. Absent on an older API. */
  tags?: {
    events: Record<string, Record<string, FeatureTagRow[]>>;
    exposures: Record<string, FeatureTagRow[]>;
  };
}

export interface FeatureTagRow {
  tags: Record<string, string>;
  count: number;
  value: number;
}

export interface FeatureCheck {
  variant: string | null;
  group: string | null;
  reason: string;
}

export async function fetchFeatures(): Promise<{
  features: AdminFeature[];
  clientEvents: string[];
  /** The API's fixed list, without the ones features declare. Absent on an older API. */
  builtInClientEvents?: string[];
}> {
  return adminFetch("/admin/features");
}

export async function createFeature(input: FeatureWrite): Promise<AdminFeature> {
  const data = await adminFetch<{ feature: AdminFeature }>("/admin/features", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return data.feature;
}

export async function updateFeature(key: string, patch: FeatureWrite): Promise<AdminFeature> {
  const data = await adminFetch<{ feature: AdminFeature }>(`/admin/features/${encodeURIComponent(key)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  return data.feature;
}

export async function deleteFeature(key: string): Promise<void> {
  await adminFetch(`/admin/features/${encodeURIComponent(key)}`, { method: "DELETE" });
}

export async function fetchFeatureStats(key: string, days = 30): Promise<FeatureStats> {
  const data = await adminFetch<{ stats: FeatureStats }>(
    `/admin/features/${encodeURIComponent(key)}/stats?days=${days}`
  );
  return data.stats;
}

export async function resetFeatureStats(key: string): Promise<void> {
  await adminFetch(`/admin/features/${encodeURIComponent(key)}/stats/reset`, { method: "POST" });
}

export async function checkFeature(key: string, id: string, platform?: string, guest?: boolean): Promise<FeatureCheck> {
  const params = new URLSearchParams({ id });
  if (platform) params.set("platform", platform);
  if (guest) params.set("guest", "1");
  const data = await adminFetch<{ decision: FeatureCheck }>(
    `/admin/features/${encodeURIComponent(key)}/check?${params}`
  );
  return data.decision;
}

// Profile badges (see the API's adminBadgeRoutes.ts). The list comes back in
// the order profiles show it.
export type AdminBadgeInput = {
  id: string;
  name: string;
  description: string;
  iconUrl: string;
  chipClass?: string;
  bgClass?: string;
  textClass?: string;
  borderClass?: string;
  requiredFlag?: string;
  requiredPlan?: string;
  showInName?: boolean;
};

export async function fetchAdminBadges(): Promise<BadgeDefinition[]> {
  return (await adminFetch<{ badges: BadgeDefinition[] }>("/admin/badges")).badges;
}

export async function createAdminBadge(input: AdminBadgeInput): Promise<BadgeDefinition[]> {
  const data = await adminFetch<{ badges: BadgeDefinition[] }>("/admin/badges", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return data.badges;
}

export async function deleteAdminBadge(id: string): Promise<BadgeDefinition[]> {
  const data = await adminFetch<{ badges: BadgeDefinition[] }>(`/admin/badges/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  return data.badges;
}

export async function reorderAdminBadges(ids: string[]): Promise<BadgeDefinition[]> {
  const data = await adminFetch<{ badges: BadgeDefinition[] }>("/admin/badges/order", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  return data.badges;
}

export async function updateAdminBadge(id: string, input: AdminBadgeInput): Promise<BadgeDefinition[]> {
  const data = await adminFetch<{ badges: BadgeDefinition[] }>(`/admin/badges/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return data.badges;
}

// ─── Sales ("Vendas" tab) ───────────────────────────────────────────────────
// See the API's salesRoutes.ts. Rows rather than totals: the panel cuts them
// by method, plan, device, door and so on, and every cut is computed there.

export interface SalesRow {
  at: number;
  /** Index into SalesAnalytics.buyers. */
  b: number;
  kind: "plan" | "gift" | "upgrade";
  method: "pix" | "subscription";
  provider: string | null;
  planId: string;
  /** premium | premium_max | pro_ultra */
  tier: string;
  cycle: "monthly" | "yearly";
  cents: number;
  netCents: number | null;
  days: number;
  renewal: boolean;
  returning: boolean;
  door: string | null;
  platform: string | null;
  device: string | null;
  ageDays: number | null;
  callHours: number | null;
  shareHours: number | null;
  /** Context read now rather than at the sale (a sale from before the record existed). */
  legacy: boolean;
}

export interface SalesAnalytics {
  now: number;
  days: number;
  windowStart: number;
  /** Rows go back this far: the window plus the one before it. */
  sendSince: number;
  /** When the detailed record starts; older rows are `legacy`. */
  salesSince: number | null;
  rows: SalesRow[];
  buyers: { username: string | null; createdAt: number | null }[];
  /**
   * From the ledger: mandates that ended, card charges refused, and money
   * handed back ("refund": `reason` is "refund" or "dispute"). `reason` on an
   * ended row is "user" / "refused" / "external", on a refused one the decline
   * bucket (the API's paymentStatsReasons.ts); null on rows from before it.
   */
  events: {
    at: number;
    type: "ended" | "refused" | "refund";
    tier: string;
    cents: number;
    renewal: boolean;
    method?: "pix" | "subscription";
    provider?: string | null;
    reason?: string | null;
  }[];
  snapshot: {
    accounts: number;
    active: number;
    activeDays: number;
    subs: Record<string, { monthly: number; yearly: number }>;
    pix: Record<string, number>;
    free: Record<string, number>;
    mrrCents: number;
  };
  traits: {
    rows: { key: string; buyers: number; base: number }[];
    buyersTotal: number;
    baseTotal: number;
  };
}

export async function fetchSalesAnalytics(days: number, fresh = false): Promise<SalesAnalytics> {
  return adminFetch<SalesAnalytics>(`/admin/sales/analytics?days=${days}${fresh ? "&fresh=1" : ""}`);
}

// ─── Avatar frames (admin page "Molduras") ──────────────────────────────────

/** The editable fields of a frame. `value` is its picture (path or CDN URL). */
export type AdminDecorationInput = {
  label?: string;
  price?: number;
  value?: string;
  collection?: string | null;
  forSale?: boolean;
};

/** Every store product (frames and the rest), for the frames panel and the gift picker. */
export async function fetchAdminCosmetics(): Promise<CosmeticProduct[]> {
  const data = await adminFetch<{ products: CosmeticProduct[] }>("/admin/cosmetics");
  return data.products;
}

export async function createAdminDecoration(id: string, input: AdminDecorationInput): Promise<CosmeticProduct> {
  const data = await adminFetch<{ product: CosmeticProduct }>("/admin/cosmetics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, ...input }),
  });
  return data.product;
}

/** Changes a frame. `moved`: accounts that were wearing its old picture and now wear the new one. */
export async function updateAdminDecoration(
  id: string,
  input: AdminDecorationInput
): Promise<{ product: CosmeticProduct; moved: number }> {
  return adminFetch<{ product: CosmeticProduct; moved: number }>(`/admin/cosmetics/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

/**
 * Deletes a frame for good: off the shop, out of everybody's inventory, off
 * everybody wearing it. `removed`: accounts that had it.
 */
export async function deleteAdminDecoration(id: string): Promise<{ removed: number }> {
  return adminFetch<{ removed: number }>(`/admin/cosmetics/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Uploads a frame's picture (a data: URL) to the CDN; answers the URL to save as `value`. */
export async function uploadAdminDecorationPicture(dataUrl: string): Promise<string> {
  const data = await adminFetch<{ url: string }>("/admin/cosmetics/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dataUrl }),
  });
  return data.url;
}

// The online map (permission online_map; API: onlineMap.ts).
export interface OnlineMapCity {
  key: string;
  country: string | null;
  region: string | null;
  city: string | null;
  lat: number | null;
  lng: number | null;
  people: number;
  accounts: number;
}

export interface OnlineMapSummary {
  people: number;
  withCity: number;
  unknown: number;
  cities: OnlineMapCity[];
  countries: { country: string; people: number }[];
  generatedAt: number;
}

export interface OnlineMapAccount {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  platforms: string[];
}

export async function fetchOnlineMap(): Promise<OnlineMapSummary> {
  return adminFetch<OnlineMapSummary>("/admin/online-map");
}

/** Who is in one city right now. Each call is written to the admin log. */
export async function fetchOnlineMapCity(
  key: string
): Promise<{ key: string; accounts: OnlineMapAccount[]; guests: number }> {
  return adminFetch(`/admin/online-map/city?key=${encodeURIComponent(key)}`);
}

// Reports of people and messages (permission bans; API: contentReports.ts).
export type ContentReportStatus = "open" | "resolved" | "dismissed";
type ReportPerson = { username: string; displayName: string } | null;
export interface ContentReport {
  id: string;
  kind: "user" | "group-message" | "dm-message";
  reporterId: string;
  targetUserId: string;
  reason: string;
  details: string;
  groupId: string | null;
  channelId: string | null;
  messageId: string | null;
  snapshot: { authorName: string; text: string; images: string[]; url: string | null } | null;
  status: ContentReportStatus;
  note: string;
  handledBy: string | null;
  handledAt: number | null;
  createdAt: number;
  reporter: ReportPerson;
  target: ReportPerson;
  handler: ReportPerson;
}

export async function fetchContentReports(status: ContentReportStatus): Promise<{ openCount: number; reports: ContentReport[] }> {
  return adminFetch(`/admin/reports?status=${status}`);
}

export async function updateContentReport(id: string, status: ContentReportStatus, note: string): Promise<void> {
  await adminFetch(`/admin/reports/${encodeURIComponent(id)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status, note }),
  });
}
