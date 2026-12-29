"use client";

import { MdCallEnd, MdMic, MdMicOff, MdNotificationsActive } from "react-icons/md";
import { useT } from "@/lib/useI18n";
import type { ReminderTopic } from "@/lib/appReminderPlan";

// The drawing on each reminder of the app (components/AppReminder): the thing
// itself in miniature rather than an icon standing for it, like /app's cards
// (app/app/FeatureArt). A band across the top for the computer's, a small
// phone beside the text for the phone's.

function Key({ children }: { children: string }) {
  return (
    <kbd className="rounded-md border border-b-[3px] border-zinc-300 bg-white px-2 py-1 font-sans text-[11px] font-semibold text-zinc-700 dark:border-zinc-600 dark:bg-zinc-800 dark:text-zinc-200">
      {children}
    </kbd>
  );
}

/** What the sound picker looks like: two programs left out, the game in. */
function SoundArt() {
  const t = useT();
  const rows = [
    { name: t("common.spotify"), out: true },
    { name: t("common.whatsapp"), out: true },
    { name: t("app.featureArt.game"), out: false },
  ];
  return (
    <ul className="w-52 space-y-1">
      {rows.map(({ name, out }) => (
        <li key={name} className="flex items-center gap-2 rounded-md bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
          <span className={out ? "flex-1 text-zinc-400 line-through dark:text-zinc-500" : "flex-1"}>{name}</span>
          <span className={out ? "text-zinc-400 dark:text-zinc-500" : "text-emerald-600 dark:text-emerald-400"}>
            {t(out ? "appReminder.art.stays" : "appReminder.art.goes")}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Your voice, and the copy of it that comes back late — crossed out. */
function EchoArt() {
  const bars = [6, 14, 22, 12, 26, 16, 8];
  return (
    <div className="flex items-center gap-4">
      <span className="flex items-center gap-1">
        {bars.map((height, i) => (
          <span key={i} className="w-1 rounded-full bg-emerald-500" style={{ height }} />
        ))}
      </span>
      <span className="relative flex items-center gap-1">
        {bars.map((height, i) => (
          <span key={i} className="w-1 rounded-full bg-zinc-300 dark:bg-zinc-600" style={{ height }} />
        ))}
        <span className="absolute -inset-x-1.5 top-1/2 h-0.5 -rotate-12 rounded-full bg-red-500" />
      </span>
    </div>
  );
}

function ShortcutsArt() {
  return (
    <div className="flex items-center gap-2">
      <Key>Ctrl</Key>
      <span className="text-xs text-zinc-400">+</span>
      <Key>M</Key>
      <span className="ml-2 flex h-8 w-8 items-center justify-center rounded-full bg-red-600 text-white">
        <MdMicOff className="h-4 w-4" />
      </span>
    </div>
  );
}

/** Go Live in a window of its own, in front of a browser full of tabs. */
function WindowArt() {
  return (
    <div className="relative h-20 w-56">
      <div className="absolute left-0 top-2 h-16 w-40 overflow-hidden rounded-md border border-zinc-300 bg-zinc-200 dark:border-zinc-700 dark:bg-zinc-800">
        <div className="flex gap-0.5 p-1">
          {Array.from({ length: 9 }, (_, i) => (
            <span key={i} className="h-2 flex-1 rounded-sm bg-zinc-300 dark:bg-zinc-700" />
          ))}
        </div>
      </div>
      <div className="absolute bottom-0 right-0 h-16 w-28 overflow-hidden rounded-md border border-zinc-300 bg-white shadow-md dark:border-zinc-600 dark:bg-zinc-950">
        <div className="flex items-center gap-1 border-b border-zinc-200 px-1.5 py-1 dark:border-zinc-800">
          {/* eslint-disable-next-line @next/next/no-img-element -- the site's own mark, 10px */}
          <img src="/icon.png?v=2" alt="" className="h-2.5 w-2.5" />
          <span className="text-[8px] font-semibold text-zinc-600 dark:text-zinc-300">Go Live</span>
        </div>
        <div className="grid grid-cols-2 gap-1 p-1.5">
          <span className="h-7 rounded-sm bg-sky-700" />
          <span className="h-7 rounded-sm bg-amber-600" />
        </div>
      </div>
    </div>
  );
}

function Phone({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-[88px] w-12 shrink-0 flex-col overflow-hidden rounded-[10px] border-2 border-zinc-800 bg-zinc-950 p-1 text-white dark:border-zinc-600">
      {children}
    </div>
  );
}

function PhoneArt({ topic }: { topic: ReminderTopic }) {
  const t = useT();
  if (topic === "background") {
    // The screen off, the call still there.
    return (
      <Phone>
        <span className="mt-2 text-center text-[11px] font-semibold tabular-nums text-zinc-400">22:47</span>
        <span className="mt-auto flex items-center justify-between rounded-md bg-emerald-600 px-1 py-1">
          <MdMic className="h-3 w-3" />
          <MdCallEnd className="h-3 w-3" />
        </span>
      </Phone>
    );
  }
  if (topic === "calls") {
    return (
      <Phone>
        <span className="mt-3 flex items-center gap-1 rounded-md bg-white px-1 py-1 text-zinc-900">
          <MdNotificationsActive className="h-3 w-3 shrink-0 text-red-600" />
          <span className="flex flex-1 flex-col gap-0.5">
            <span className="h-1 rounded-full bg-zinc-400" />
            <span className="h-1 w-2/3 rounded-full bg-zinc-300" />
          </span>
        </span>
      </Phone>
    );
  }
  if (topic === "home") {
    return (
      <Phone>
        <span className="mt-1 grid grid-cols-3 gap-1">
          {Array.from({ length: 12 }, (_, i) =>
            i === 7 ? (
              // eslint-disable-next-line @next/next/no-img-element -- the site's own mark, 10px
              <img key={i} src="/icon.png?v=2" alt="" className="h-2.5 w-2.5 rounded-[3px]" />
            ) : (
              <span key={i} className="h-2.5 w-2.5 rounded-[3px] bg-zinc-700" />
            )
          )}
        </span>
      </Phone>
    );
  }
  return (
    <Phone>
      <span className="mt-1 self-center whitespace-nowrap rounded-sm bg-red-600 px-1 text-[6px] font-bold uppercase leading-[10px]">
        {t("appReminder.art.live")}
      </span>
      <span className="mt-1.5 flex-1 rounded-sm bg-sky-700" />
    </Phone>
  );
}

export function AppReminderArt({ topic, open, phone }: { topic: ReminderTopic; open: boolean; phone: boolean }) {
  if (phone) return <PhoneArt topic={topic} />;
  return (
    <div
      aria-hidden
      className="flex h-28 items-center justify-center rounded-t-2xl border-b border-black/5 bg-zinc-100 dark:border-white/5 dark:bg-zinc-950"
    >
      {open || topic === "window" ? <WindowArt /> : topic === "sound" ? <SoundArt /> : topic === "echo" ? <EchoArt /> : <ShortcutsArt />}
    </div>
  );
}
