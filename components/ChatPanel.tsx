"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ComponentProps,
  type ClipboardEvent as ReactClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import type { ChatMessage, ChatReplyTo } from "@/lib/signalingClient";
import { useTypeToFocus } from "@/lib/typeToFocus";
import type { GifResult } from "@/app/api/giphy/search/route";
import { MdSend } from "react-icons/md";
import { GifPicker } from "@/components/GifPicker";
import {
  CHAT_IMAGE_MAX_BYTES,
  CHAT_IMAGE_MAX_PER_MESSAGE,
  CHAT_IMAGE_TOTAL_MAX_BYTES,
  isSupportedChatImage,
  prepareChatImage,
} from "@/lib/chatImage";
import { DisplayUserName } from "@/components/DisplayUserName";
import { WebhookProfileDialog } from "@/components/WebhookProfileDialog";
import { UserAvatar } from "@/components/UserAvatar";
import { withDeviceSuffix } from "@/lib/displayName";
import { Popover, Tooltip } from "@/components/Tooltip";
import { NotificationBell } from "@/components/NotificationBell";
import { MdClose, MdContentCopy, MdDeleteOutline, MdPerson, MdReply, MdShield } from "react-icons/md";
import { useMessageGestures, type MessageGestures } from "@/lib/messageGestures";
import { SwipeReplyHint } from "@/components/SwipeReplyHint";
import { MessageActionSheet, type MessageAction } from "@/components/MessageActionSheet";
import { copyText } from "@/lib/clipboard";
import { MOBILE_CHAT_EVENTS, trackMobileChatEvent } from "@/lib/mobileChat";
import { LuPanelRightClose } from "react-icons/lu";
import { ChatImageModal, type ChatImagePreviewState } from "@/components/ChatImageModal";
import { AttachMenu, splitPicked } from "@/components/AttachMenu";
import { FILE_DROP_FEATURE, FileDropOverlay, useFileDrop } from "@/components/FileDrop";
import { trackFeatureEvent, useFeature } from "@/lib/features";
import { useNameFxListAttrs } from "@/lib/nameFxLite";
import { AttachmentTray, dataUrlToFile, ImageViewOnceButton } from "@/components/AttachmentTray";
import { MessageAttachments } from "@/components/MessageAttachments";
import { GoLiveEmbeds } from "@/components/GoLiveEmbeds";
import { Markdown } from "@/components/Markdown";
import { MessageEmbeds } from "@/components/MessageEmbeds";
import { CopyMessageButton } from "@/components/CopyMessageButton";
import { stripMarkdown } from "@/lib/markdown";
import { ChatImages } from "@/components/ChatImages";
import { attachmentsPreview } from "@/lib/chatAttachments";
import { useAttachmentUploads } from "@/lib/useAttachmentUploads";
import {
  buildMentionsRegex,
  tokenizeMentions,
  isUserMentionedInMessage,
  getMentionTriggerInfo,
  filterMentionCandidates,
  applyMentionInsertion,
  normalizeSearch,
} from "@/lib/chatMentions";
import { hasVerifiedBadge, verifiedBadge } from "@/lib/entitlements";
import { formatTypingLabel } from "@/lib/typing";
import { useEmojiAutocomplete } from "@/lib/useEmojiAutocomplete";
import { EmojiPickerButton } from "@/components/EmojiPicker";
import { useCustomEmojiEnabled } from "@/lib/customEmoji";
import { EmojiSuggestions } from "@/components/EmojiSuggestions";
import { HighlightedTextarea, highlightMentions } from "@/components/HighlightedTextarea";
import { useT } from "@/lib/useI18n";
import { translate } from "@/lib/i18n";
import { formatLocale } from "@/lib/i18n";

type ChatAttachment = {
  id: number;
  name: string;
  // Absent while the downscale is still running (see prepareChatImage).
  dataUrl?: string;
  byteLength: number;
  pending: boolean;
};

export type ChatPeer = {
  id: string;
  name: string;
  userId?: string;
  device?: number;
  isGuest?: boolean;
  flags?: string[];
  bot?: boolean;
  nameColor?: string | null;
  avatarUrl?: string | null;
  role?: string;
  isBroadcast?: boolean;
  description?: string;
  aliases?: string[];
};

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(formatLocale(), { hour: "2-digit", minute: "2-digit" });
}

const URL_PATTERN = /(https?:\/\/[^\s]+|www\.[^\s]+)/g;

// Splits a plain-text segment on valid room member mentions and colors each
// mention token blue. Tokens that do not match an existing participant name
// remain normal plain text. `openMention`, when given, turns a mention it can
// resolve into a way to that person's profile (see ChatPanel's
// openMentionedProfile) — null leaves that one plain.
function linkifyText(
  text: string,
  mentionRegex: RegExp | null,
  openMention?: (name: string) => (() => void) | null
) {
  const parts = text.split(URL_PATTERN);
  return parts.map((part, i) => {
    if (!part.match(URL_PATTERN)) {
      const tokens = tokenizeMentions(part, mentionRegex);
      return tokens.map((token, j) => {
        if (token.type === "mention") {
          const open = openMention?.(token.name);
          if (open) {
            return (
              <button
                key={`mention-${i}-${j}`}
                type="button"
                onClick={open}
                title={translate("common.viewProfile")}
                className="cursor-pointer rounded font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                {token.value}
              </button>
            );
          }
          return (
            <span
              key={`mention-${i}-${j}`}
              className="font-medium text-blue-600 dark:text-blue-400"
            >
              {token.value}
            </span>
          );
        }
        return token.value;
      });
    }
    const href = part.startsWith("www.") ? `https://${part}` : part;
    return (
      <a
        key={i}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 hover:text-zinc-950 dark:hover:text-white"
      >
        {part}
      </a>
    );
  });
}

// The pictures a message carries, whichever way it says so: `images` is what
// a current server sends, and a lone `url` under kind "image" is the older
// shape still sitting in room histories.
/** A stand-in for the author menu while none is open — see openAuthorMenu. */
const NO_AUTHOR_MENU = () => null;

function messageImages(m: ChatMessage): string[] {
  if (m.images && m.images.length > 0) return m.images;
  return m.kind === "image" && m.url ? [m.url] : [];
}

// How long the box waits after the last keystroke before sending an
// explicit "stopped typing" — well under the receiving end's own
// TYPING_EXPIRE_MS safety net (see lib/signalingClient.ts), so under normal
// conditions the indicator always clears via this explicit signal rather
// than that timeout.
const TYPING_IDLE_MS = 3000;

// How close together two messages from the same person have to be for the
// second to be drawn as a continuation — no repeated name, no repeated clock,
// just the next line. Anything longer than this and the gap in the
// conversation is itself worth showing.
const GROUP_WINDOW_MS = 5 * 60 * 1000;

// One message row with the phone's two gestures on it (lib/messageGestures).
// A component of its own because the log is built in a loop, and a hook
// cannot be called from one.
function GestureRow({
  onReply,
  onMenu,
  render,
}: {
  onReply?: () => void;
  onMenu: () => void;
  render: (gestures: MessageGestures) => ReactNode;
}) {
  const gestures = useMessageGestures({ onReply, onMenu });
  return <>{render(gestures)}</>;
}

export function ChatPanel({
  messages,
  selfId,
  selfName,
  peers = [],
  deviceCounts,
  onOpenProfile,
  onSend,
  onSendGif,
  onSendImages,
  onTypingChange,
  typingNames,
  blockedMessage,
  sendDisabledReason,
  gifDisabledReason,
  imageDisabledReason,
  heightClassName = "h-72",
  marginClassName = "mt-4 mb-4",
  renderAuthorMenu,
  onAuthorContextMenu,
  onCollapse,
  onRequestAccount,
  roomHandle = null,
  topSlot,
  attachExtras,
  onDeleteMessage,
  protectedUserIds,
  variant = "default",
  pillComposer = false,
  headerless = false,
  animateNew = false,
  onSent,
}: {
  /**
   * "mobile" is the room's phone sheet (experiment room-redesign): no card
   * or header of its own (the sheet has them), no buttons on each message
   * (drag to answer, hold for the actions), and a pill composer.
   */
  variant?: "default" | "mobile";
  /**
   * The composer as one box with everything inside it (attach, field, GIF,
   * emoji, send), the way Discord and Slack draw theirs — the room redesign's
   * desktop composer. The phone variant has its own pill either way.
   */
  pillComposer?: boolean;
  /** No title bar of its own: the room's side panel has tabs that say it (room redesign). */
  headerless?: boolean;
  /** New messages ease in instead of appearing (room redesign). */
  animateNew?: boolean;
  /** Called whenever a message actually goes, for the caller's statistics. */
  onSent?: () => void;
  /** A room manager deleting someone's message — absent for everyone else. */
  onDeleteMessage?: (message: ChatMessage) => void;
  /** Whose messages the delete button stays off (the owner; admins, unless we own the room). */
  protectedUserIds?: string[];
  /** Drawn between the header and the log — the room's polls and task progress (see ChatToolsStrip). */
  topSlot?: ReactNode;
  /** More entries for the "+" menu besides attachments (see AttachMenu's extraItems). */
  attachExtras?: ComponentProps<typeof AttachMenu>["extraItems"];
  /** The room's handle — which custom emoji may go in (a group voice room's by the group's rules). */
  roomHandle?: string | null;
  messages: ChatMessage[];
  selfId: string | null;
  // Used to detect "@YourName" mentions for the yellow/blue highlight —
  // omitted for the admin moderation view, which has no identity of its own
  // in the room it's watching.
  selfName?: string | null;
  // Participants in the room used for autocomplete and mention resolution.
  peers?: ChatPeer[];
  onCollapse?: () => void;
  // How many devices each identity has in the room right now (see
  // lib/displayName.ts's countDevicesByOwner). Passed in rather than counted
  // from `peers` here, because `peers` deliberately excludes this client and
  // the count has to include it — otherwise your own second device would be
  // the one thing in the room that never says which one it is.
  deviceCounts: Map<string, number>;
  // Open the sender's profile. Same handler the participant list gets — see
  // ParticipantRow's own prop. Absent in the admin console's copy of this
  // panel, where the names simply stay unclickable as they always were.
  onOpenProfile?: (userId: string) => void;
  // Omitted for a read-only viewer (the admin moderation view) — hides the
  // input form instead of sending into a room the viewer isn't a member of.
  onSend?: (text: string, replyTo?: ChatReplyTo | null) => void;
  onSendGif?: (url: string, replyTo?: ChatReplyTo | null) => void;
  // Sends one message made of whatever was typed plus the pictures sitting
  // in the tray, as `data:` URLs already downscaled by this component. Used
  // *instead of* onSend whenever there is at least one attachment, because
  // the caption travels with its pictures in a single request — see
  // lib/chatImage.ts's sendChatImages for why they can't be two messages.
  //
  // It answers rather than throws so a refusal ("imagem muito grande", a CDN
  // that's down) can be shown in place instead of vanishing into a console;
  // on a failure the composer keeps the text and the attachments, so the
  // retry is one more click rather than picking three files again. Omitted
  // the same way onSendGif is, which is what disables the button.
  //
  // Videos and documents ride in the same request as receipts (`attachments`)
  // for files the composer has already uploaded — see lib/useAttachmentUploads.
  onSendImages?: (
    text: string,
    images: string[],
    replyTo: ChatReplyTo | null,
    attachments: string[]
  ) => Promise<{ ok: boolean; error?: string }>;
  // Fired at most twice per typing burst — true on the first keystroke,
  // false after TYPING_IDLE_MS of inactivity or on send — not on every
  // change. Omitted (like onSend) for a read-only viewer.
  onTypingChange?: (typing: boolean) => void;
  // Display names of peers the caller already knows are currently typing
  // (see lib/signalingClient.ts's typingPeerIds) — resolved by the caller
  // rather than here, since doing that lookup needs the full peer list this
  // component otherwise has no reason to receive.
  typingNames?: string[];
  // Set when the server rejected the last message for containing a banned
  // word (see signalingClient's chatBlockedMessage) — shown once, right
  // above the input, and cleared by the client on the next send attempt.
  blockedMessage?: string | null;
  // Why this viewer can't send right now, when it isn't about the message
  // itself — today, a room whose owner turned the chat off for ordinary
  // members (see WatchRoom). The composer stays visible but inert, with this
  // shown in its place: hiding it entirely (the way omitting onSend does for
  // the read-only admin view) would just look like the chat broke.
  sendDisabledReason?: string | null;
  // Same, for the GIF button alone — a room can allow talking while
  // disallowing GIFs. Only used as the button's tooltip; the button itself
  // is already disabled by `onSendGif` being omitted.
  gifDisabledReason?: string | null;
  // Same again, for the image button — a room can allow GIFs and not
  // uploads, or the other way round.
  imageDisabledReason?: string | null;
  // Lets a caller give this a taller box than the default fixed 18rem — e.g.
  // WatchRoom.tsx's mobile tab view, where chat is the sole content of its
  // pane instead of one of several things stacked in a shared sidebar.
  heightClassName?: string;
  // The gap this keeps from whatever shares its column. Overridable because
  // it isn't always sharing one: WatchRoom's phone layout gives the chat a
  // sheet of its own, where a margin is just a strip of background between
  // the sheet's edge and its only content.
  marginClassName?: string;
  // Right click on a message opens the room's actions for whoever wrote it
  // (see MemberActionsModal). Omitted where there are none — for a viewer who
  // does not run the room, and for the admin moderation view — so the
  // browser's own menu is left alone rather than replaced by an empty one.
  //
  // Reports the connection id and the name, and lets the caller work out who
  // that is: a message outlives the connection that sent it, and the room's
  // actions are addressed to a person.
  //
  // Two shapes, like ParticipantRow's: `renderAuthorMenu` returns a panel to
  // open beside the message, `onAuthorContextMenu` just reports the click for
  // the caller to handle — which is what a phone gets.
  // Handed a `close`, for the same reason as ParticipantRow's.
  renderAuthorMenu?: (from: string, name: string, close: () => void) => ReactNode;
  onAuthorContextMenu?: (from: string, name: string) => void;
  onRequestAccount?: () => void;
}) {
  const t = useT();
  const mobile = variant === "mobile";
  // Messages sent after this panel appeared are the "new" ones animateNew
  // eases in; the log handed over on joining just appears.
  const [mountedAt] = useState(() => Date.now());
  // The one-box composer on a desktop (see pillComposer).
  const desk = pillComposer && !mobile;
  // How tall the field may grow before it scrolls. The desktop box has the
  // whole chat column above it, so it gets far more room than the 120px a
  // shared sidebar or a phone sheet can spare — capped by the window, so a
  // long draft never pushes the conversation off screen.
  const composerMaxHeight = () => (desk ? Math.min(420, Math.round(window.innerHeight * 0.45)) : 120);
  // The message whose actions are up after a long press (mobile only).
  const [actionsFor, setActionsFor] = useState<ChatMessage | null>(null);
  const [input, setInput] = useState("");
  // Which message's author menu is open, by message id — one at a time, and
  // keyed on the message rather than the person so two messages from the same
  // author don't both open.
  const [authorMenuFor, setAuthorMenuFor] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  // The attachment tray: pictures picked or pasted but not sent yet. They sit
  // above the input until the message goes, which is what lets a caption and
  // its pictures leave together — and what lets somebody change their mind
  // about one of three without losing the other two.
  //
  // Each entry holds the downscaled `data:` URL rather than the File: the
  // shrinking happens once, on attach, so the preview shown is exactly what
  // will be sent and the send itself has nothing left to compute. `pending`
  // is that shrink still running.
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [sendingImages, setSendingImages] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageModalPreview, setImageModalPreview] = useState<ChatImagePreviewState | null>(null);
  // Videos and documents waiting to go, each uploading from the moment it was
  // picked (see lib/useAttachmentUploads). The pictures above stay separate:
  // they are downscaled and drawn inline, these are sent as they are.
  const uploads = useAttachmentUploads("chat");
  // Only ever counts up, and only to give each attachment a stable React key
  // — two copies of the same file are two attachments.
  const attachmentSeqRef = useRef(0);

  // Mention autocomplete popup state
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionStartIndex, setMentionStartIndex] = useState<number | null>(null);
  const [mentionMenuOpen, setMentionMenuOpen] = useState(false);
  const [mentionIndex, setMentionIndex] = useState(0);
  // Whether the user has actively moved through the suggestion list (arrows).
  // It decides what Enter means while the popup is open: with no navigation
  // Enter sends the message (the common case — you typed "@joão" and want to
  // post it), and only after arrowing to a name, or pressing Tab, does Enter
  // insert that name. Reset every time the query changes, so each fresh
  // "@..." starts out "Enter sends".
  const [mentionNavigated, setMentionNavigated] = useState(false);

  const mentionMenuRef = useRef<HTMLDivElement>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);
  const isTypingRef = useRef(false);
  const typingIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Held in a ref so the unmount cleanup below always calls the latest
  // handler rather than whichever one was in scope when the effect first ran.
  const onTypingChangeRef = useRef(onTypingChange);
  useEffect(() => {
    onTypingChangeRef.current = onTypingChange;
  }, [onTypingChange]);

  // Sends the "stopped typing" a room is still waiting on if this panel
  // unmounts mid-burst (switching mobile tabs, leaving the room) — without
  // this, everyone else only recovers via signalingClient's own
  // TYPING_EXPIRE_MS fallback instead of right away.
  useEffect(() => {
    return () => {
      if (typingIdleTimerRef.current) clearTimeout(typingIdleTimerRef.current);
      if (isTypingRef.current) onTypingChangeRef.current?.(false);
    };
  }, []);

  // A mention in a message, as a way to that person's profile — the same
  // dialog their name opens on their own messages. Looked up by name among
  // the people in the room; a guest (who has no profile), or a name nobody
  // here has now, stays plain text. Only where there is a dialog to open.
  function openMentionedProfile(name: string): (() => void) | null {
    if (!onOpenProfile) return null;
    const wanted = normalizeSearch(name);
    const peer = peers.find((p) => !p.isGuest && p.userId && normalizeSearch(p.name) === wanted);
    const userId = peer?.userId;
    return userId ? () => onOpenProfile(userId) : null;
  }

  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Typing goes to the box, the way a group's text room and the private
  // messages do: a key that types something, with the focus anywhere else in
  // the room, lands here (see lib/typeToFocus). A call shortcut that takes the
  // key wins, and a chat that is hidden or covered never grabs it.
  useTypeToFocus(textareaRef);
  // The box's height is set from its scrollHeight on input (handleInput),
  // which is only right for the width it had then. Dragging the chat column
  // wider or narrower left a box grown for another width — a tall one with
  // the text stranded at its top, or a short one with a scrollbar. Width
  // only: a height change here is this very adjustment, and reacting to it
  // would loop.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.offsetWidth;
    const observer = new ResizeObserver(() => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, composerMaxHeight())}px`;
    });
    observer.observe(el);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- composerMaxHeight only reads `desk`
  }, [desk]);
  // ":" for emoji, ":sob:" → 😭, and the picker beside "send" — see
  // useEmojiAutocomplete. A change it makes is not an input event, so the box
  // is grown here the way handleInput grows it for typing.
  const emojiPlace = roomHandle ? { room: roomHandle } : null;
  const customEmojiEnabled = useCustomEmojiEnabled(emojiPlace, true);
  const emoji = useEmojiAutocomplete({
    textareaRef,
    place: emojiPlace,
    customEnabled: customEmojiEnabled,
    onReplace: (value) => {
      setInput(value.slice(0, 500));
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.style.height = "auto";
        el.style.height = `${Math.min(el.scrollHeight, composerMaxHeight())}px`;
      });
    },
  });
  // Tracks whether we've already jumped to bottom for the current batch of
  // messages, so a room's preloaded history opens scrolled to the bottom
  // (like a real chat) instead of at the top where it first renders.
  const initializedRef = useRef(false);
  // Whether the newest message is on screen, and how much of the log had
  // arrived the last time it was. Both are only knowable from a scroll
  // position, so they're fed by the scroll handler below — an external event
  // — rather than measured from the effect that reacts to new messages,
  // which would be a setState in an effect body (see React's "you might not
  // need an effect").
  const [atBottom, setAtBottom] = useState(true);
  const [readCount, setReadCount] = useState(0);
  // Everything that landed while the reader was scrolled up reading older
  // messages. Derived, not counted: it's exactly the log past the point they
  // last saw the bottom of. Reading back through a busy room used to be
  // silent — the log grew below the fold with nothing saying so, and the only
  // way down was to drag the scrollbar the whole way.
  const pendingBelow = atBottom ? 0 : Math.max(0, messages.length - readCount);

  // Active message being replied to (Discord style)
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  // The webhook whose name was clicked — see WebhookProfileDialog. A webhook
  // has no profile for onOpenProfile to open.
  const [webhookCard, setWebhookCard] = useState<{ name: string; avatarUrl: string | null } | null>(null);
  // Temporarily highlighted message when clicking on a reply reference
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  function startReply(message: ChatMessage) {
    setReplyingTo(message);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        try {
          textareaRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } catch {}
      }
    });
  }

  function cancelReply() {
    setReplyingTo(null);
  }

  function scrollToMessage(targetId: string) {
    const el = document.getElementById(`chat-msg-${targetId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedMessageId(targetId);
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = setTimeout(() => {
        setHighlightedMessageId(null);
      }, 1600);
    }
  }

  function getReplyToPayload(): ChatReplyTo | null {
    if (!replyingTo) return null;
    return {
      id: replyingTo.id,
      name: replyingTo.name,
      text: (replyingTo.text || attachmentsPreview(replyingTo.attachments)).slice(0, 200),
      kind: replyingTo.kind,
      images: replyingTo.images && replyingTo.images.length > 0 ? replyingTo.images : undefined,
    };
  }

  // Keeps the newest message in view as they arrive, without fighting the
  // user if they've scrolled up to read older ones. Scrolling here fires the
  // handler below, which is what puts `atBottom` back in step.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (messages.length === 0) {
      initializedRef.current = false;
      return;
    }
    if (!initializedRef.current) {
      el.scrollTop = el.scrollHeight;
      initializedRef.current = true;
      return;
    }
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (nearBottom) el.scrollTop = el.scrollHeight;
  }, [messages]);

  function handleListScroll() {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    setAtBottom(nearBottom);
    // Only ever moves forward while the bottom is in view, so scrolling away
    // leaves the mark where the reader actually left off.
    if (nearBottom) setReadCount(messages.length);
  }

  function jumpToLatest() {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    setAtBottom(true);
    setReadCount(messages.length);
  }

  // All known member names in the room (peers + self + authors in history)
  // used to construct mention tokenizers and match valid mentions accurately.
  const allKnownNames = useMemo(() => {
    const names = new Set<string>();
    names.add("todos");
    names.add("everyone");
    for (const p of peers) {
      if (p.name?.trim()) names.add(p.name.trim());
    }
    if (selfName?.trim()) names.add(selfName.trim());
    for (const m of messages) {
      if (m.name?.trim()) names.add(m.name.trim());
    }
    return Array.from(names);
  }, [peers, selfName, messages]);

  // Keyed on the names themselves, not on the array holding them:
  // allKnownNames is rebuilt whenever a message arrives, but the names in it
  // almost never change, and building this regex escapes and sorts every
  // name in the room and then compiles it. Same names, same regex, no work.
  const mentionNamesKey = allKnownNames.join("\u0000");
  const mentionRegex = useMemo(
    () => buildMentionsRegex(mentionNamesKey ? mentionNamesKey.split("\u0000") : []),
    [mentionNamesKey]
  );
  // The valid mentions in what is being typed, drawn blue in the box itself.
  const inputHighlights = useMemo(
    () => (input.includes("@") ? highlightMentions(input, [mentionRegex]) : null),
    [input, mentionRegex]
  );

  // Deduplicated candidate list of participants currently in the room for
  // the autocomplete popup, prepended with broadcast options.
  const roomParticipants = useMemo(() => {
    const broadcastOptions: ChatPeer[] = [
      {
        id: "__mention_todos__",
        name: "todos",
        aliases: ["everyone"],
        isBroadcast: true,
        description: t("chatPanel.mentionEveryoneInTheCall"),
      },
    ];

    const map = new Map<string, ChatPeer>();
    for (const p of peers) {
      if (p.name?.trim()) {
        const key = p.name.trim().toLowerCase();
        if (!map.has(key)) {
          map.set(key, {
            id: p.id,
            name: p.name.trim(),
            isGuest: p.isGuest,
            flags: p.flags,
            bot: p.bot,
            nameColor: p.nameColor,
          });
        }
      }
    }
    if (selfName?.trim()) {
      const key = selfName.trim().toLowerCase();
      if (!map.has(key)) {
        map.set(key, { id: selfId ?? "self", name: selfName.trim() });
      }
    }
    return [...broadcastOptions, ...Array.from(map.values())];
  }, [peers, selfName, selfId, t]);

  // Filtered and ranked autocomplete candidates based on user input after "@"
  const filteredCandidates = useMemo(() => {
    if (!mentionMenuOpen || mentionStartIndex === null) return [];
    // @todos stays on top whenever it matches — see filterMentionCandidates.
    return filterMentionCandidates(roomParticipants, mentionQuery, (p) => Boolean(p.isBroadcast));
  }, [mentionMenuOpen, mentionStartIndex, roomParticipants, mentionQuery]);

  const selectedIndex =
    filteredCandidates.length > 0
      ? Math.min(mentionIndex, filteredCandidates.length - 1)
      : 0;

  // Automatically scrolls the active selected candidate into view inside the
  // minimalist scrollable container during keyboard navigation.
  useEffect(() => {
    if (activeItemRef.current) {
      activeItemRef.current.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex]);

  // Dismisses autocomplete popup if user clicks anywhere outside of it
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        mentionMenuRef.current &&
        !mentionMenuRef.current.contains(e.target as Node) &&
        textareaRef.current &&
        !textareaRef.current.contains(e.target as Node)
      ) {
        setMentionMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  function updateMentionTrigger(text: string, cursorPos: number) {
    const trigger = getMentionTriggerInfo(text, cursorPos);
    if (trigger.isTriggered) {
      setMentionStartIndex(trigger.startIndex);
      setMentionQuery(trigger.query);
      setMentionIndex(0);
      setMentionNavigated(false);
      setMentionMenuOpen(true);
    } else {
      setMentionMenuOpen(false);
      setMentionStartIndex(null);
      setMentionQuery("");
      setMentionIndex(0);
    }
  }

  function handleSelectMention(selectedName: string) {
    if (mentionStartIndex === null || !textareaRef.current) return;
    const cursorPos = textareaRef.current.selectionStart ?? input.length;
    const { newText, newCursorPos } = applyMentionInsertion(
      input,
      cursorPos,
      mentionStartIndex,
      selectedName
    );
    setInput(newText);
    setMentionMenuOpen(false);
    setMentionStartIndex(null);
    setMentionQuery("");

    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(newCursorPos, newCursorPos);
      }
    });
  }

  function stopTypingIfNeeded() {
    if (typingIdleTimerRef.current) {
      clearTimeout(typingIdleTimerRef.current);
      typingIdleTimerRef.current = null;
    }
    if (isTypingRef.current) {
      isTypingRef.current = false;
      onTypingChange?.(false);
    }
  }

  // Everything the composer resets once a message is on its way. Not called
  // on a failed image send: the text and the tray are what the retry is made
  // of, and clearing them would throw the message away to report that it
  // didn't go.
  function clearComposer() {
    setInput("");
    setReplyingTo(null);
    setMentionMenuOpen(false);
    setMentionStartIndex(null);
    setMentionQuery("");
    stopTypingIfNeeded();
    // Collapses the box back to one line — without this it'd stay grown to
    // whatever height the sent message had reached.
    if (textareaRef.current) textareaRef.current.style.height = "auto";
  }

  async function sendWithAttachments() {
    if (!onSendImages || sendingImages) return;
    if (uploads.uploading) {
      setImageError(t("attachments.stillUploading"));
      return;
    }
    if (uploads.failed) {
      setImageError(t("attachments.removeFailedFiles"));
      return;
    }
    const ready = attachments.filter((entry) => entry.dataUrl);
    const receipts = uploads.tokens;
    if (ready.length === 0 && receipts.length === 0) return;
    const total = ready.reduce((sum, entry) => sum + entry.byteLength, 0);
    if (total > CHAT_IMAGE_TOTAL_MAX_BYTES) {
      const mb = Math.round(CHAT_IMAGE_TOTAL_MAX_BYTES / (1024 * 1024));
      setImageError(t("chatPanel.theImagesAddUpToMore", { mb }));
      return;
    }

    // Read before the await, because the box is cleared optimistically below
    // and would otherwise be empty by the time the request is built.
    const text = emoji.convert(input).trim();
    const replyPayload = getReplyToPayload();
    setImageError(null);
    setSendingImages(true);
    try {
      const result = await onSendImages(
        text,
        ready.map((entry) => entry.dataUrl as string),
        replyPayload,
        receipts
      );
      if (result.ok) {
        setAttachments([]);
        uploads.clear();
        clearComposer();
      } else {
        setImageError(result.error ?? t("common.couldNotSendTheImage"));
      }
    } finally {
      setSendingImages(false);
    }
  }

  function sendInput() {
    if (sendDisabledReason || sendingImages) return;
    // A message with pictures goes as one request, caption included — never
    // as a socket message plus a separate upload.
    if (attachments.length > 0 || uploads.items.length > 0) {
      if (attachments.some((entry) => entry.pending)) return;
      onSent?.();
      void sendWithAttachments();
      return;
    }
    if (!input.trim() || !onSend) return;
    const replyPayload = getReplyToPayload();
    onSend(emoji.convert(input), replyPayload);
    onSent?.();
    clearComposer();
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    sendInput();
  }

  const trayFull = attachments.length >= CHAT_IMAGE_MAX_PER_MESSAGE;
  const canAttach = Boolean(onSendImages) && !sendingImages;
  // A message needs *something* in it — text or a picture — and every picture
  // in the tray has to have finished shrinking before any of them can go.
  const canSend =
    !sendDisabledReason &&
    !sendingImages &&
    (attachments.length > 0 || uploads.items.length > 0
      ? Boolean(onSendImages) &&
        !attachments.some((entry) => entry.pending) &&
        !uploads.uploading &&
        !uploads.failed
      : Boolean(input.trim()));

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (emoji.handleKeyDown(e)) return;
    if (mentionMenuOpen && filteredCandidates.length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionNavigated(true);
        setMentionIndex((prev) => (prev + 1) % filteredCandidates.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionNavigated(true);
        setMentionIndex((prev) => (prev - 1 + filteredCandidates.length) % filteredCandidates.length);
        return;
      }
      // Tab always accepts the highlighted name; Enter only accepts once the
      // user has arrowed into the list. Enter without navigation falls through
      // to the send branch below, so typing "@joão" and pressing Enter posts
      // the message instead of silently swallowing the keystroke to re-insert
      // a name that is already there.
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && mentionNavigated)) {
        e.preventDefault();
        const selected = filteredCandidates[selectedIndex];
        if (selected) {
          handleSelectMention(selected.name);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionMenuOpen(false);
        return;
      }
    }

    if (e.key === "Escape" && replyingTo) {
      e.preventDefault();
      setReplyingTo(null);
      return;
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendInput();
    }
  }

  // Grows the box with the message (up to a cap, then it scrolls internally)
  // instead of staying a fixed single line like the input it replaced.
  function handleInput(e: FormEvent<HTMLTextAreaElement>) {
    const el = e.currentTarget;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, composerMaxHeight())}px`;
  }

  // Announces true on the first keystroke of a burst, then leaves the idle
  // timer above to announce false — not resent on every keystroke, so a
  // continuously-typing peer's indicator just stays on rather than flickering.
  function handleChange(e: ChangeEvent<HTMLTextAreaElement>) {
    const { text: value, caret: cursorPos } = emoji.handleChange(
      e.target.value,
      e.target.selectionStart ?? e.target.value.length
    );
    setInput(value);

    updateMentionTrigger(value, cursorPos);

    if (!onTypingChange) return;
    if (typingIdleTimerRef.current) clearTimeout(typingIdleTimerRef.current);
    if (!value.trim()) {
      stopTypingIfNeeded();
      return;
    }
    if (!isTypingRef.current) {
      isTypingRef.current = true;
      onTypingChange(true);
    }
    typingIdleTimerRef.current = setTimeout(stopTypingIfNeeded, TYPING_IDLE_MS);
  }

  function handleKeyUp(e: KeyboardEvent<HTMLTextAreaElement>) {
    emoji.sync();
    if (["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key) && mentionMenuOpen) {
      return;
    }
    const cursorPos = e.currentTarget.selectionStart ?? e.currentTarget.value.length;
    updateMentionTrigger(e.currentTarget.value, cursorPos);
  }

  function handleClick(e: ReactMouseEvent<HTMLTextAreaElement>) {
    emoji.sync();
    const cursorPos = e.currentTarget.selectionStart ?? e.currentTarget.value.length;
    updateMentionTrigger(e.currentTarget.value, cursorPos);
  }

  function handleGifSelect(gif: GifResult) {
    setPickerOpen(false);
    const replyPayload = getReplyToPayload();
    onSendGif?.(gif.url, replyPayload);
    setReplyingTo(null);
  }

  // Puts files in the tray. Nothing is uploaded here — that happens on send.
  async function attachFiles(files: File[]) {
    if (!onSendImages || files.length === 0) return;
    setImageError(null);

    const room = CHAT_IMAGE_MAX_PER_MESSAGE - attachments.length;
    if (room <= 0) {
      setImageError(t("chatPanel.maximumOfChatImageMaxPer", { CHAT_IMAGE_MAX_PER_MESSAGE }));
      return;
    }
    // Takes what fits and says so, rather than refusing the whole drop: three
    // of five pictures is closer to what was asked for than none of them.
    const accepted = files.slice(0, room);
    if (files.length > accepted.length) {
      setImageError(t("chatPanel.maximumOfChatImageMaxPer", { CHAT_IMAGE_MAX_PER_MESSAGE }));
    }

    for (const file of accepted) {
      if (!isSupportedChatImage(file)) {
        setImageError(t("chatPanel.unsupportedFormatSendPngJpgWebp"));
        continue;
      }
      const id = (attachmentSeqRef.current += 1);
      // In the tray before it has been read, so three big files show three
      // placeholders filling in rather than nothing at all for a moment.
      // Truncated inside the updater rather than trusted from the `room`
      // computed above: two pastes in the same tick would both read the same
      // stale length, and this is the one place that can see the real one.
      // A file that loses that race is simply dropped — the "too many"
      // message above has already been shown.
      setAttachments((current) =>
        [...current, { id, name: file.name, byteLength: file.size, pending: true }].slice(
          0,
          CHAT_IMAGE_MAX_PER_MESSAGE
        )
      );
      try {
        const prepared = await prepareChatImage(file);
        if (prepared.byteLength > CHAT_IMAGE_MAX_BYTES) {
          const mb = Math.round(CHAT_IMAGE_MAX_BYTES / (1024 * 1024));
          setImageError(t("chatPanel.imageTooLargeMaximumMbMb", { mb }));
          setAttachments((current) => current.filter((entry) => entry.id !== id));
          continue;
        }
        setAttachments((current) =>
          current.map((entry) =>
            entry.id === id
              ? { ...entry, dataUrl: prepared.dataUrl, byteLength: prepared.byteLength, pending: false }
              : entry
          )
        );
      } catch {
        setImageError(t("common.couldNotReadThatImage"));
        setAttachments((current) => current.filter((entry) => entry.id !== id));
      }
    }
  }

  function removeAttachment(id: number) {
    setAttachments((current) => current.filter((entry) => entry.id !== id));
    setImageError(null);
  }

  // Whatever came through "Vídeo" or "Arquivo": pictures still go to the
  // picture tray (downscaled, drawn inline), everything else is uploaded as
  // it is.
  function attachAnything(files: File[]) {
    const { images, others } = splitPicked(files, isSupportedChatImage);
    if (images.length > 0) void attachFiles(images);
    if (others.length > 0) void uploads.add(others);
  }

  // Ctrl+V of a screenshot, which is how most images actually get into a
  // chat. Only takes over the paste when the clipboard really carries an
  // image — a copied <img> from a web page arrives as image data *and* HTML,
  // and pasting text has to keep working untouched.
  function handlePaste(e: ReactClipboardEvent<HTMLTextAreaElement>) {
    if (!onSendImages) return;
    const files = Array.from(e.clipboardData?.files ?? []).filter((f) =>
      f.type.startsWith("image/")
    );
    if (files.length === 0) return;
    e.preventDefault();
    void attachFiles(files);
  }

  // ── The log ──
  //
  // Memoised as a whole. Typing lives in this component (`input`), and so do
  // the mention menu, the pickers and the scroll pill — every one of which
  // used to redraw every message in the log, markdown and embeds and all, on
  // every key. So did every render of the room around it, which re-renders on
  // anything in the call. Now the log is rebuilt only when something it draws
  // changed; the rest reach it through the stable `handlers` below.
  //
  // The props arrive as fresh functions and arrays on every render of the
  // room, so what the log depends on is reduced to what it actually reads:
  // whether each callback is there, and who has a second device here.
  const latestRef = useRef({ startReply, scrollToMessage, onOpenProfile, onAuthorContextMenu, onDeleteMessage });
  useLayoutEffect(() => {
    latestRef.current = { startReply, scrollToMessage, onOpenProfile, onAuthorContextMenu, onDeleteMessage };
  });
  const [handlers] = useState(() => ({
    startReply: (message: ChatMessage) => latestRef.current.startReply(message),
    scrollToMessage: (id: string) => latestRef.current.scrollToMessage(id),
    openProfile: (userId: string) => latestRef.current.onOpenProfile?.(userId),
    authorContextMenu: (from: string, name: string) => latestRef.current.onAuthorContextMenu?.(from, name),
    deleteMessage: (message: ChatMessage) => latestRef.current.onDeleteMessage?.(message),
  }));
  const canDeleteMessages = Boolean(onDeleteMessage);
  const protectedKey = (protectedUserIds ?? []).join(",");
  const hasAuthorMenu = Boolean(renderAuthorMenu);
  const hasAuthorContextMenu = Boolean(onAuthorContextMenu);
  const canOpenProfile = Boolean(onOpenProfile);
  const canReply = Boolean(onSend);
  // The menu itself is drawn from the prop, so it only counts while one is open.
  const openAuthorMenu = renderAuthorMenu ? (authorMenuFor ? renderAuthorMenu : NO_AUTHOR_MENU) : null;
  // Only the identities with more than one device change a name (see
  // withDeviceSuffix), so only they decide whether the log is redrawn.
  const multiDeviceKey = [...deviceCounts]
    .filter(([, count]) => count > 1)
    .map(([userId, count]) => `${userId}:${count}`)
    .sort()
    .join(",");
  const multiDevice = useMemo(
    () =>
      new Map(
        multiDeviceKey
          ? multiDeviceKey.split(",").map((entry) => {
              const at = entry.lastIndexOf(":");
              return [entry.slice(0, at), Number(entry.slice(at + 1))] as [string, number];
            })
          : []
      ),
    [multiDeviceKey]
  );
  // Which names in a message open a profile — see openMentionedProfile. Keyed
  // on the people who have one, not on the peer array, which is new every time.
  const mentionProfileKey = canOpenProfile
    ? peers
        .filter((p) => !p.isGuest && p.userId)
        .map((p) => `${normalizeSearch(p.name)}\u0001${p.userId}`)
        .join("\u0000")
    : "";
  const mentionProfile = useMemo(() => {
    if (!mentionProfileKey) return undefined;
    const byName = new Map<string, string>();
    for (const entry of mentionProfileKey.split("\u0000")) {
      const [name, userId] = entry.split("\u0001");
      if (!byName.has(name)) byName.set(name, userId);
    }
    return (name: string): (() => void) | null => {
      const userId = byName.get(normalizeSearch(name));
      return userId ? () => handlers.openProfile(userId) : null;
    };
  }, [mentionProfileKey, handlers]);

  const messageRows = useMemo(() => {
    return messages.map((m, i) => {
      const isSelf = m.from === selfId;
      const isMention =
        !isSelf &&
        typeof selfName === "string" &&
        m.kind !== "image" &&
        // The regex built once above, rather than the name list: this
        // runs per rendered message, and handing over names made each
        // one rebuild the same regex from scratch.
        isUserMentionedInMessage(m.text, selfName, mentionRegex ?? []);
      const isReplyToMe =
        !isSelf &&
        typeof selfName === "string" &&
        m.replyTo?.name.trim().toLowerCase() === selfName.trim().toLowerCase();
      const isMentionToMe = isMention || isReplyToMe;
      const isHighlighted = highlightedMessageId === m.id;

      // Someone typing three lines in a row is one person saying one
      // thing — repeating their name and the same clock time above
      // what the line before already said. A continuation just
      // indents under the name that's already there; the gap above a
      // new speaker is what separates them now.
      // Replies always show their author and spine (matching Discord).
      //
      // `from` alone identifies the sender for a person or a bot, but
      // not for a webhook: every message it posts carries the same
      // `from` ("webhook:<id>") no matter who or what is actually
      // speaking through it — a Discord↔GoLive bridge, say, relaying
      // several different Discord members one after another. Name and
      // picture are what a webhook's messages actually carry per
      // message (see ChatMessage.avatarUrl), so both have to match
      // too before two of its lines are treated as the same speaker.
      const previous = messages[i - 1];
      const grouped =
        !m.replyTo &&
        Boolean(previous) &&
        previous.from === m.from &&
        previous.name === m.name &&
        (previous.avatarUrl ?? null) === (m.avatarUrl ?? null) &&
        m.ts - previous.ts < GROUP_WINDOW_MS;
      const hasMenu = hasAuthorMenu || hasAuthorContextMenu;
      const deleteButton =
        canDeleteMessages && !m.webhook && !(m.userId && protectedKey.split(",").includes(m.userId)) ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handlers.deleteMessage(m);
            }}
            aria-label={t("chatPanel.deleteMessage")}
            title={t("chatPanel.deleteMessage")}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-zinc-400 opacity-100 transition hover:bg-red-100 hover:text-red-600 focus:opacity-100 active:scale-95 sm:pointer-fine:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 sm:group-focus-within:opacity-100 dark:text-zinc-500 dark:hover:bg-red-950 dark:hover:text-red-400"
          >
            <MdDeleteOutline className="h-3.5 w-3.5" />
          </button>
        ) : null;
      const renderRow = (gestures?: MessageGestures) => (
        <div
          key={m.id}
          id={`chat-msg-${m.id}`}
          // Right click anywhere on somebody's message opens the room's
          // actions for them — the same menu the participant list
          // offers, reachable from where you actually noticed them.
          onContextMenu={
            hasMenu
              ? (e) => {
                  // A picture keeps its own menu (the browser's, or the
                  // groups' stand-in with "Copiar imagem").
                  if ((e.target as Element).closest("img")) return;
                  e.preventDefault();
                  if (hasAuthorMenu) setAuthorMenuFor((open) => (open === m.id ? null : m.id));
                  else handlers.authorContextMenu(m.from, m.name);
                }
              : undefined
          }
          title={hasMenu && !mobile ? t("common.rightClickToSeeTheActions") : undefined}
          // Replaces the row's own onContextMenu with the long press.
          {...gestures?.handlers}
          style={gestures?.style}
          className={`group relative -mx-1.5 rounded-lg px-2 ${mobile ? "text-[15px] leading-snug" : "text-sm"} ${animateNew && m.ts > mountedAt ? "rr-msg-in" : ""} transition-colors duration-150 ${
            grouped ? "pb-0.5" : "mt-2.5 pb-0.5 first:mt-0"
          } ${
            isHighlighted
              ? "bg-zinc-200/70 ring-1 ring-zinc-400/60 dark:bg-zinc-800 dark:ring-zinc-600"
              : isMentionToMe
                ? "bg-blue-100/70 py-1 dark:bg-blue-500/25"
                : "hover:bg-zinc-100/80 dark:hover:bg-zinc-900/70"
          } ${
            hasMenu
              ? "cursor-pointer"
              : ""
          }`}
        >
          {gestures && <SwipeReplyHint pull={gestures.pull} progress={gestures.progress} armed={gestures.armed} />}
          {/* Quoted reply header (Discord style) */}
          {m.replyTo && (
            <div
              onClick={(e) => {
                e.stopPropagation();
                handlers.scrollToMessage(m.replyTo!.id);
              }}
              className="group/reply mb-1 flex max-w-full cursor-pointer items-center gap-1.5 text-xs text-zinc-500 select-none hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              title={t("chatPanel.clickToGoToTheOriginal")}
            >
              <div className="flex items-center text-zinc-400 dark:text-zinc-600">
                <svg
                  className="h-3.5 w-3.5 shrink-0 text-zinc-300 dark:text-zinc-600"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M 4 19 V 9 A 5 5 0 0 1 9 4 H 20" />
                </svg>
              </div>
              <span className="font-medium text-zinc-700 group-hover/reply:underline group-hover/reply:text-zinc-900 dark:text-zinc-300 dark:group-hover/reply:text-white">
                @{m.replyTo.name}
              </span>
              <span className="truncate text-zinc-400 group-hover/reply:text-zinc-600 dark:text-zinc-500 dark:group-hover/reply:text-zinc-300">
                {m.replyTo.text ? (
                  stripMarkdown(m.replyTo.text)
                ) : m.replyTo.kind === "gif" ? (
                  <span className="italic">[GIF]</span>
                ) : (m.replyTo.images && m.replyTo.images.length > 0) || m.replyTo.kind === "image" ? (
                  <span className="italic">[Imagem]</span>
                ) : (
                  <span className="italic">{t("chatPanel.message")}</span>
                )}
              </span>
            </div>
          )}
          {!grouped && (
            <div className="flex items-center justify-between gap-1.5">
              {/* Two levels on purpose. The avatar is a circle with no
                  baseline, so it centres against the text block
                  (items-center here); the name and the timestamp are
                  both text at different sizes and still want their
                  baselines aligned, which is what the inner span
                  keeps. Putting all three under one items-baseline was
                  what left the picture sitting low. */}
              <div className="flex min-w-0 items-center gap-1.5">
                {/* Beside the name rather than in a left gutter:
                    consecutive messages from one person are grouped
                    and drop this header entirely (see `grouped`), so a
                    gutter would be empty for most rows and the text
                    would be indented past nothing. */}
                <UserAvatar
                  src={m.avatarUrl}
                  name={m.name}
                  size={mobile ? 26 : 20}
                  userId={m.webhook ? null : m.userId}
                  isGuest={m.isGuest}
                />
                <span className="flex min-w-0 items-baseline gap-1.5">
                {/* Clickable only for a real account: a guest has no
                    profile to open, and `userId` is absent on messages
                    from before it was sent at all. Both keep the plain
                    name rather than a control that would 404. A
                    webhook opens a card saying what it is instead. */}
                {m.webhook ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setWebhookCard({ name: m.name, avatarUrl: m.avatarUrl ?? null });
                    }}
                    title={t("webhook.tagTitle")}
                    className="min-w-0 cursor-pointer text-left"
                  >
                    <DisplayUserName
                      name={m.name}
                      webhook
                      className={"min-w-0 font-medium text-zinc-700 hover:underline dark:text-zinc-300"}
                    />
                  </button>
                ) : canOpenProfile && m.userId && !m.isGuest ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      // The message row may itself open the moderation
                      // menu on click — see hasMenu below.
                      e.stopPropagation();
                      handlers.openProfile(m.userId as string);
                    }}
                    className="min-w-0 cursor-pointer text-left"
                  >
                    <DisplayUserName
                      name={withDeviceSuffix(m.name, m.userId, m.device, multiDevice)}
                      isGuest={m.isGuest}
                      verified={verifiedBadge(m?.flags)}
                      flags={m?.flags}
                      bot={m?.bot}
                      color={m.nameColor}
                      className={"min-w-0 font-medium text-zinc-700 hover:underline dark:text-zinc-300"}
                    />
                  </button>
                ) : (
                  <DisplayUserName
                    name={withDeviceSuffix(m.name, m.userId, m.device, multiDevice)}
                    isGuest={m.isGuest}
                    verified={verifiedBadge(m?.flags)}
                    flags={m?.flags}
                    bot={m?.bot}
                    color={m.nameColor}
                    className={"min-w-0 font-medium text-zinc-700 dark:text-zinc-300"}
                  />
                )}
                  <span className="shrink-0 text-xs text-zinc-400 tabular-nums dark:text-zinc-600">
                    {formatTime(m.ts)}
                  </span>
                </span>
              </div>
              <div className={`${mobile ? "hidden" : "flex"} shrink-0 items-center gap-0.5`}>
                <CopyMessageButton
                  text={m.text}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-zinc-400 opacity-100 transition hover:bg-zinc-200/70 hover:text-zinc-800 focus:opacity-100 active:scale-95 sm:pointer-fine:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 sm:group-focus-within:opacity-100 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                />
                {canReply && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlers.startReply(m);
                    }}
                    aria-label={t("chatPanel.replyToName", { name: m.name })}
                    title={t("common.reply")}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-zinc-400 opacity-100 transition hover:bg-zinc-200/70 hover:text-zinc-800 focus:opacity-100 active:scale-95 sm:pointer-fine:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 sm:group-focus-within:opacity-100 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    <MdReply className="h-3.5 w-3.5" />
                    <span className="text-[11px] font-medium sm:hidden">{t("common.reply")}</span>
                  </button>
                )}
                {deleteButton}
              </div>
            </div>
          )}
          <div className={grouped ? "flex items-start justify-between gap-1.5" : ""}>
            <div className={grouped ? "min-w-0 flex-1" : ""}>
              {m.kind === "gif" && m.url ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setImageModalPreview({
                      src: m.url!,
                      alt: "GIF",
                      images: [m.url!],
                      currentIndex: 0,
                    });
                  }}
                  title={t("chatPanel.clickToEnlargeTheGif")}
                  aria-label={t("chatPanel.clickToEnlargeTheGif")}
                  className="mt-1 inline-block cursor-pointer rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 transition hover:opacity-90 text-left"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={m.url} alt="GIF" decoding="async" className="block max-h-40 max-w-full rounded-md object-contain" />
                </button>
              ) : (
                <>
                  {/* Text and pictures are no longer either/or: a message
                      can be a caption with its pictures under it. Empty
                      text draws nothing rather than an empty line. */}
                  {m.text.trim() && (
                    <div className="select-text break-words text-zinc-800 dark:text-zinc-200">
                      <Markdown
                        text={m.text}
                        compact
                        renderText={(plain) => linkifyText(plain, mentionRegex, mentionProfile)}
                      />
                    </div>
                  )}
                  {/* A group invite in the message, as a card to join from. */}
                  {m.text.trim() && <GoLiveEmbeds text={m.text} />}
                  <MessageEmbeds
                    embeds={m.embeds}
                    onOpenImage={(src) =>
                      setImageModalPreview({
                        src,
                        alt: t("chatPanel.imageSentInTheChat"),
                        images: [src],
                        currentIndex: 0,
                      })
                    }
                  />
                  <ChatImages
                    images={messageImages(m)}
                    onOpen={(index) => {
                      const images = messageImages(m);
                      setImageModalPreview({
                        src: images[index],
                        alt: t("chatPanel.imageSentInTheChat"),
                        images,
                        currentIndex: index,
                      });
                    }}
                    alt={t("chatPanel.imageSentInTheChat")}
                    label={t("chatPanel.clickToEnlargeTheImage")}
                    className="mt-1"
                    bordered
                    compact
                  />
                  <MessageAttachments attachments={m.attachments} compact />
                </>
              )}
            </div>
            {grouped && (
              <div className={`${mobile ? "hidden" : "flex"} shrink-0 items-center gap-0.5`}>
                <CopyMessageButton
                  text={m.text}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-zinc-400 opacity-100 transition hover:bg-zinc-200/70 hover:text-zinc-800 focus:opacity-100 active:scale-95 sm:pointer-fine:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 sm:group-focus-within:opacity-100 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                />
                {canReply && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlers.startReply(m);
                    }}
                    aria-label={t("chatPanel.replyToName", { name: m.name })}
                    title={t("common.reply")}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-zinc-400 opacity-100 transition hover:bg-zinc-200/70 hover:text-zinc-800 focus:opacity-100 active:scale-95 sm:pointer-fine:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 sm:group-focus-within:opacity-100 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    <MdReply className="h-3.5 w-3.5" />
                    <span className="text-[11px] font-medium sm:hidden">{t("common.reply")}</span>
                  </button>
                )}
                {deleteButton}
              </div>
            )}
          </div>
        </div>
      );

      const row = mobile ? (
        <GestureRow
          key={m.id}
          onReply={
            canReply
              ? () => {
                  trackMobileChatEvent(MOBILE_CHAT_EVENTS.swipeReply);
                  handlers.startReply(m);
                }
              : undefined
          }
          onMenu={() => {
            trackMobileChatEvent(MOBILE_CHAT_EVENTS.holdMenu);
            setActionsFor(m);
          }}
          render={renderRow}
        />
      ) : (
        renderRow()
      );

      if (!openAuthorMenu) return row;
      // Anchored to the message, opening into the room rather than
      // over the rest of the conversation.
      return (
        <Popover
          key={m.id}
          open={authorMenuFor === m.id}
          onClose={() => setAuthorMenuFor(null)}
          // Opens *into the chat column*, not out of it. "left-start"
          // sent a 288px panel sideways over the video stage, which is
          // both the wrong place to look and the one direction where
          // it can end up over a tile rather than over the
          // conversation it belongs to. Below the message keeps it
          // where the eye already is, and Tippy flips it above near
          // the bottom of the list.
          placement="bottom-start"
          content={
            authorMenuFor === m.id
              ? openAuthorMenu(m.from, m.name, () => setAuthorMenuFor(null))
              : null
          }
        >
          {row}
        </Popover>
      );
    });
  }, [
    messages,
    selfId,
    selfName,
    mentionRegex,
    mentionProfile,
    multiDevice,
    highlightedMessageId,
    authorMenuFor,
    openAuthorMenu,
    hasAuthorMenu,
    hasAuthorContextMenu,
    canOpenProfile,
    canReply,
    canDeleteMessages,
    protectedKey,
    handlers,
    mobile,
    animateNew,
    mountedAt,
    t,
  ]);

  // Files dragged onto the box go where the "+" would send them.
  const fileDrop = useFeature(FILE_DROP_FEATURE);
  const nameFxList = useNameFxListAttrs();
  const { dragging, dropProps } = useFileDrop((files) => {
    trackFeatureEvent("chat_file_drop_room", { room: roomHandle, value: files.length, feature: FILE_DROP_FEATURE });
    attachAnything(files);
  }, fileDrop.enabled && canAttach && !sendDisabledReason);

  // What holding a message offers (mobile): everything its hover buttons and
  // its right click do on a desktop, through the same handlers.
  function messageActions(m: ChatMessage): MessageAction[] {
    const actions: MessageAction[] = [];
    if (canReply) {
      actions.push({ key: "reply", label: t("common.reply"), icon: <MdReply />, onSelect: () => handlers.startReply(m) });
    }
    if (m.text.trim()) {
      actions.push({ key: "copy", label: t("common.copy"), icon: <MdContentCopy />, onSelect: () => void copyText(m.text) });
    }
    if (canOpenProfile && m.userId && !m.isGuest && !m.webhook) {
      const userId = m.userId;
      actions.push({ key: "profile", label: t("common.viewProfile"), icon: <MdPerson />, onSelect: () => handlers.openProfile(userId) });
    }
    if (hasAuthorContextMenu && m.from !== selfId && !m.webhook) {
      actions.push({
        key: "moderate",
        label: t("chatPanel.mobileModerate"),
        icon: <MdShield />,
        onSelect: () => handlers.authorContextMenu(m.from, m.name),
      });
    }
    if (canDeleteMessages && !m.webhook && !(m.userId && protectedKey.split(",").includes(m.userId))) {
      actions.push({
        key: "delete",
        label: t("chatPanel.deleteMessage"),
        icon: <MdDeleteOutline />,
        onSelect: () => handlers.deleteMessage(m),
        danger: true,
      });
    }
    return actions;
  }

  return (
    <div
      // A card for the room redesign's layer (globals.css, data-room-redesign).
      // The phone sheet is the card itself, so its chat is not one.
      data-rr-card={mobile ? undefined : ""}
      className={
        mobile
          ? `${marginClassName} flex ${heightClassName} flex-col overflow-hidden`
          : `${marginClassName} flex ${heightClassName} flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950`
      }
      style={{ minHeight: "180px" }}
    >
      {/* On the phone the sheet's own header says this (see WatchRoom). */}
      <div className={`${mobile || headerless ? "hidden" : "flex"} shrink-0 items-center justify-between gap-2 border-b border-zinc-200 px-3 py-2 dark:border-zinc-800`}>
        <h2 className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">{t("common.chat")}</h2>
        <div className="flex items-center gap-1.5">
          {messages.length > 0 && (
            <span className="text-xs tabular-nums text-zinc-400 dark:text-zinc-600">
              {messages.length}
            </span>
          )}
          <NotificationBell />
          {onCollapse && (
            <Tooltip content={t("chatPanel.hideChatAndProfile")}>
              <button
                type="button"
                onClick={onCollapse}
                aria-label={t("chatPanel.hideChatAndProfile")}
                className="rounded-lg p-1 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <LuPanelRightClose className="h-4 w-4" />
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {topSlot}

      {/* `relative` so the "jump to the newest" pill below can hang over the
          bottom of the log without taking a row of it. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={listRef}
          {...nameFxList}
          onScroll={handleListScroll}
          className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-2"
        >
          {messages.length === 0 ? (
            <p className="my-auto text-center text-sm text-zinc-500 dark:text-zinc-500">
              {t("chatPanel.noMessageYet")}
            </p>
          ) : (
            messageRows
          )}
        </div>

        {/* Only while the newest message is actually off screen. Says how
            many arrived while you were reading back, so "nothing happened"
            and "eleven messages happened" don't look the same. */}
        {!atBottom && messages.length > 0 && (
          <button
            type="button"
            onClick={jumpToLatest}
            className="absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-zinc-950 px-3 py-1.5 text-xs font-medium text-white shadow-lg transition hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            {pendingBelow > 0
              ? `${pendingBelow} nova${pendingBelow > 1 ? "s" : ""} mensage${pendingBelow > 1 ? "ns" : "m"}`
              : t("chatPanel.goToTheEnd")}
            <span aria-hidden>↓</span>
          </button>
        )}
      </div>

      {/* Always here, at a fixed height, whether or not anyone is typing — a
          row that only appears when needed changes this box's height each
          time, and the conversation itself visibly shifts up and down as a
          result. Kept out of the log's own box (rather than a fade-in
          overlay over its last line) so a long name never sits on top of
          what somebody just said. The gradient is decoration, not cover-up:
          from transparent to the panel's own background, top to bottom. */}
      {mobile ? (
        // A phone has no rows to spare: who is typing floats over the bottom
        // of the log instead, and takes no height when nobody is.
        <div className="relative h-0 shrink-0">
          {typingNames && typingNames.length > 0 && (
            <p className="absolute bottom-1 left-3 max-w-[calc(100%-1.5rem)] truncate rounded-full bg-zinc-100/95 px-2.5 py-0.5 text-xs text-zinc-500 italic dark:bg-zinc-800/95 dark:text-zinc-400">
              {formatTypingLabel(typingNames)}
            </p>
          )}
        </div>
      ) : (
        <div className="h-6 shrink-0 overflow-hidden bg-gradient-to-b from-transparent to-white px-3 dark:to-zinc-950">
          {typingNames && typingNames.length > 0 && (
            <p className="truncate text-xs leading-6 text-zinc-500 italic dark:text-zinc-500">
              {formatTypingLabel(typingNames)}
            </p>
          )}
        </div>
      )}

      {(blockedMessage || imageError || uploads.error) && (
        <p className="border-t border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-600 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
          {blockedMessage || imageError || uploads.error}
        </p>
      )}

      {onSend && (
        <form
          {...dropProps}
          onSubmit={handleSubmit}
          // items-end, so the GIF and send buttons stay on the last line as
          // the box grows with a long message (see handleInput) instead of
          // floating in the middle of it.
          className={
            mobile
              ? "relative flex shrink-0 flex-col gap-2 px-1 pt-1.5 pb-1"
              : desk
                ? "relative flex shrink-0 flex-col gap-2 px-2.5 pt-1 pb-2.5"
                : "relative flex shrink-0 flex-col gap-2 border-t border-zinc-200 p-2 dark:border-zinc-800"
          }
        >
          <FileDropOverlay show={dragging} />
          {emoji.open && (
            <EmojiSuggestions
              matches={emoji.matches}
              highlight={emoji.highlight}
              onHighlight={emoji.setHighlight}
              onPick={emoji.pick}
              className="absolute bottom-full left-2 mb-1.5 w-72 max-w-[calc(100vw-2rem)]"
            />
          )}
          {/* Autocomplete mention popup */}
          {mentionMenuOpen && filteredCandidates.length > 0 && (
            <div
              ref={mentionMenuRef}
              role="listbox"
              aria-label={t("chatPanel.membersToMention")}
              className="absolute bottom-full left-2 mb-1.5 flex w-60 max-w-[calc(100vw-2rem)] max-h-48 flex-col overflow-y-auto rounded-lg border border-zinc-200 bg-white p-1 shadow-lg dark:border-zinc-800 dark:bg-zinc-900 z-30 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
            >
              <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                {t("chatPanel.membersInTheRoom")}
              </div>
              {filteredCandidates.map((peer, idx) => {
                const isSelected = idx === selectedIndex;
                return (
                  <button
                    key={peer.id || peer.name}
                    ref={isSelected ? activeItemRef : null}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleSelectMention(peer.name);
                    }}
                    onMouseEnter={() => setMentionIndex(idx)}
                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition cursor-pointer ${
                      isSelected
                        ? "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50 font-medium"
                        : "text-zinc-700 hover:bg-zinc-50 dark:text-zinc-300 dark:hover:bg-zinc-800/50"
                    }`}
                  >
                    {peer.isBroadcast ? (
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="font-medium text-zinc-700 dark:text-zinc-300">
                          @{peer.name}
                        </span>
                        <span className="truncate text-[11px] text-zinc-400 dark:text-zinc-500">
                          {peer.description ?? t("chatPanel.mentionEveryone")}
                        </span>
                      </div>
                    ) : (
                      <DisplayUserName
                        name={withDeviceSuffix(peer.name, peer.userId, peer.device, deviceCounts)}
                        isGuest={peer.isGuest}
                        verified={verifiedBadge(peer?.flags)}
                        flags={peer?.flags}
                        bot={peer?.bot}
                        color={peer.nameColor}
                        className="truncate"
                      />
                    )}
                    <span className="shrink-0 text-[10px] text-zinc-400 dark:text-zinc-500 font-mono">
                      {t("chatPanel.tab")}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Discord-style reply banner */}
          {replyingTo && (
            <div className="-mx-2 -mt-2 flex items-center justify-between border-b border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
              <div className="flex min-w-0 items-center gap-1.5">
                <MdReply className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500" />
                <span className="shrink-0 text-zinc-500 dark:text-zinc-400">
                  {t("common.replyingTo")}{" "}
                  <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                    @{replyingTo.name}
                  </span>
                </span>
                <span className="truncate text-zinc-400 dark:text-zinc-500">
                  {replyingTo.text
                    ? replyingTo.text
                    : replyingTo.kind === "gif"
                      ? "[GIF]"
                      : replyingTo.images?.length
                        ? "[Imagem]"
                        : attachmentsPreview(replyingTo.attachments)}
                </span>
              </div>
              <Tooltip content={t("chatPanel.cancelReplyEsc")}>
                <button
                  type="button"
                  onClick={cancelReply}
                  aria-label={t("common.cancelReply")}
                  className="cursor-pointer rounded-md p-1 text-zinc-400 transition hover:bg-zinc-200 hover:text-zinc-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                >
                  <MdClose className="h-4 w-4" />
                </button>
              </Tooltip>
            </div>
          )}

          {/* The pictures waiting to go, above the input rather than in the
              log: nothing has been sent yet, and a message that is a caption
              plus its pictures has to be composable as one thing. */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachments.map((attachment) => (
                <div
                  key={attachment.id}
                  className="relative h-16 w-16 overflow-hidden rounded-lg border border-zinc-300 bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900"
                >
                  {attachment.dataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={attachment.dataUrl}
                      alt={attachment.name || t("chatPanel.attachedImage")}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full w-full items-center justify-center">
                      <span
                        aria-hidden
                        className="h-4 w-4 animate-spin rounded-full border-2 border-zinc-400 border-t-transparent"
                      />
                    </span>
                  )}
                  {attachment.dataUrl && (
                    <ImageViewOnceButton
                      disabled={sendingImages}
                      onClick={() => {
                        const { dataUrl, name } = attachment;
                        if (!dataUrl) return;
                        removeAttachment(attachment.id);
                        void dataUrlToFile(dataUrl, name).then((file) => uploads.add([file], { viewOnce: true }));
                      }}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => removeAttachment(attachment.id)}
                    disabled={sendingImages}
                    aria-label={t("chatPanel.removeValue", { value: attachment.name || "imagem" })}
                    className="absolute right-0.5 top-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full bg-zinc-950/70 text-xs text-white transition hover:bg-zinc-950 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <MdClose aria-hidden />
                  </button>
                </div>
              ))}
              {/* Says how much room is left without needing a second look at
                  the tray, and is the only place the limit is stated. */}
              <span className="self-end pb-1 text-[11px] text-zinc-400 dark:text-zinc-600">
                {attachments.length}/{CHAT_IMAGE_MAX_PER_MESSAGE}
              </span>
            </div>
          )}
          <AttachmentTray
            items={uploads.items}
            onRemove={uploads.remove}
            uploads={uploads}
            onRestoreImage={(file) => void attachFiles([file])}
            disabled={sendingImages}
          />
          <div
            className={
              mobile
                ? "flex items-end gap-1.5"
                : desk
                  ? // items-start: with a long draft the buttons stay up by the
                    // first line instead of sinking to the bottom of the box.
                    "flex items-start gap-0.5 rounded-[1rem] border border-zinc-300 bg-white p-1 transition focus-within:border-zinc-400 focus-within:ring-4 focus-within:ring-zinc-950/5 dark:border-zinc-700 dark:bg-zinc-900 dark:focus-within:border-zinc-600 dark:focus-within:ring-white/5"
                  : "flex items-end gap-2"
            }
          >
            <AttachMenu
              onImages={(files) => void attachFiles(files)}
              onFiles={attachAnything}
              onOpen={() => void uploads.refreshLimit()}
              limitMb={uploads.limit?.maxMb}
              // With something besides attachments in it, the menu opens even
              // where attaching is not allowed — showing only those.
              disabled={!canAttach && !attachExtras?.length}
              allowImages={canAttach}
              allowFiles={canAttach}
              extraItems={attachExtras}
              wrapperClassName="inline-flex shrink-0"
              tooltip={
                !onSendImages
                  ? (imageDisabledReason ?? t("attachments.attach"))
                  : trayFull
                    ? t("chatPanel.maximumOfChatImageMaxPer2", { CHAT_IMAGE_MAX_PER_MESSAGE })
                    : t("attachments.attach")
              }
              iconClassName="h-5 w-5"
              buttonClassName={desk ? `inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[0.75rem] text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100` : mobile ? `inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-zinc-100 text-zinc-700 transition active:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-800 dark:text-zinc-300 dark:active:bg-zinc-700` : `inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border transition disabled:cursor-not-allowed ${
                canAttach || attachExtras?.length
                  ? "border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  : "border-zinc-200 opacity-50 text-zinc-400 dark:border-zinc-800 dark:text-zinc-600"
              }`}
            />
            {/* The pill: the field with the GIF and emoji buttons inside it.
                `contents` on desktop, so the row there is exactly what it was. */}
            <div
              className={
                mobile
                  ? "flex min-w-0 flex-1 items-end rounded-[22px] bg-zinc-100 pl-3.5 pr-1 dark:bg-zinc-800"
                  : "contents"
              }
            >
            <HighlightedTextarea
              ref={textareaRef}
              value={input}
              // The same names, the same regex and the same blue the messages
              // above use — a name lights up here exactly when it will there.
              highlights={inputHighlights}
              wrapperClassName="min-w-0 flex-1"
              onChange={handleChange}
              onKeyDown={handleKeyDown}
              onKeyUp={handleKeyUp}
              onClick={handleClick}
              onInput={handleInput}
              onPaste={handlePaste}
              onFocus={emoji.prefetch}
              maxLength={6000}
              rows={1}
              enterKeyHint={mobile ? "send" : undefined}
              disabled={Boolean(sendDisabledReason) || sendingImages}
              placeholder={
                sendDisabledReason ??
                (replyingTo
                  ? t("chatPanel.replyToName2", { name: replyingTo.name })
                  : attachments.length > 0
                    ? t("chatPanel.writeSomethingAlongWithItOptional")
                    : t("chatPanel.typeAMessage"))
              }
              className={
                mobile
                  ? "min-h-11 resize-none bg-transparent py-2.5 text-base leading-6 text-zinc-950 outline-none placeholder-shown:h-11! placeholder-shown:overflow-hidden placeholder-shown:text-ellipsis placeholder-shown:whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-60 dark:text-zinc-50"
                  : desk
                    ? "block min-h-9 resize-none bg-transparent px-1.5 py-2 text-sm leading-5 text-zinc-950 outline-none placeholder:text-zinc-400 [scrollbar-width:thin] placeholder-shown:h-9! placeholder-shown:overflow-hidden placeholder-shown:text-ellipsis placeholder-shown:whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-60 dark:text-zinc-50 dark:placeholder:text-zinc-500"
                    : "min-h-8 resize-none rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-base sm:text-sm leading-5 text-zinc-950 outline-none transition focus:border-zinc-500 focus:ring-2 focus:ring-zinc-950/10 disabled:cursor-not-allowed disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50 dark:focus:ring-white/10"
              }
            />
            <Popover
              open={pickerOpen}
              onClose={() => setPickerOpen(false)}
              placement="top-start"
              content={<GifPicker onSelect={handleGifSelect} />}
              tooltip={
                onSendGif
                  ? t("chatPanel.addGif")
                  : (gifDisabledReason ?? t("chatPanel.useAnAccountToSendGifs"))
              }
            >
              <span className="inline-flex shrink-0">
                <button
                  type="button"
                  onClick={onSendGif ? () => setPickerOpen((open) => !open) : onRequestAccount}
                  aria-label={t("chatPanel.addGif")}
                  className={desk ? `inline-flex h-9 shrink-0 items-center justify-center rounded-[0.75rem] px-2 text-xs font-bold text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 ${onSendGif ? "" : "opacity-50"}` : mobile ? `inline-flex h-11 shrink-0 items-center justify-center px-2 text-xs font-bold text-zinc-500 transition dark:text-zinc-400 ${onSendGif ? "" : "opacity-50"}` : `inline-flex h-8 shrink-0 items-center justify-center rounded-lg border px-2.5 text-xs font-semibold transition ${
                    onSendGif
                      ? "border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                      : "border-zinc-200 opacity-50 text-zinc-400 dark:border-zinc-800 dark:text-zinc-600"
                  }`}
                >
                  GIF
                </button>
              </span>
            </Popover>
            <EmojiPickerButton
              onPick={emoji.insert}
              customEnabled={emoji.customEnabled}
              custom={emoji.custom}
              onPickCustom={emoji.insertCustom}
              disabled={Boolean(sendDisabledReason) || sendingImages}
              iconSize={mobile ? 22 : 18}
              className={
                mobile
                  ? "inline-flex h-11 w-10 shrink-0 items-center justify-center text-zinc-500 disabled:cursor-not-allowed disabled:opacity-50 dark:text-zinc-400"
                  : desk
                    ? "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[0.75rem] text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                    : "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-300 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
              }
            />
            </div>
            <button
              type="submit"
              disabled={!canSend}
              aria-label={t("common.send")}
              // On a phone, tapping send must not take the focus off the field:
              // that would drop the keyboard after every message.
              onPointerDown={mobile ? (e) => e.preventDefault() : undefined}
              className={
                mobile
                  ? `${canSend || sendingImages ? "inline-flex" : "hidden"} h-11 w-11 shrink-0 items-center justify-center rounded-full bg-zinc-950 text-white transition active:scale-95 dark:bg-zinc-50 dark:text-zinc-950`
                  : desk
                    ? // Always there, so the box never changes width; it only
                      // fills in once there is something to send.
                      `inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[0.75rem] transition disabled:cursor-not-allowed ${
                        canSend || sendingImages
                          ? "bg-zinc-950 text-white hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
                          : "text-zinc-400 dark:text-zinc-600"
                      }`
                    : "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-950 text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
              }
            >
              {sendingImages ? (
                <span
                  aria-hidden
                  className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                />
              ) : (
                <MdSend className={mobile ? "h-5 w-5" : "h-4 w-4"} />
              )}
            </button>
          </div>
        </form>
      )}
      <ChatImageModal
        preview={imageModalPreview}
        onClose={() => setImageModalPreview(null)}
      />
      {mobile && (
        <MessageActionSheet
          open={actionsFor !== null}
          onClose={() => setActionsFor(null)}
          author={actionsFor?.name ?? ""}
          preview={
            actionsFor
              ? actionsFor.text.trim()
                ? stripMarkdown(actionsFor.text)
                : actionsFor.kind === "gif"
                  ? "[GIF]"
                  : "[Imagem]"
              : ""
          }
          actions={actionsFor ? messageActions(actionsFor) : []}
        />
      )}
      {webhookCard && (
        <WebhookProfileDialog
          name={webhookCard.name}
          avatarUrl={webhookCard.avatarUrl}
          onClose={() => setWebhookCard(null)}
        />
      )}
    </div>
  );
}
