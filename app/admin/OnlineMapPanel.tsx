"use client";

// Who is online right now, by city (permission online_map; API: onlineMap.ts).
//
// The map is OpenStreetMap's tiles laid out by hand — a few lines of Web
// Mercator instead of a map library, which would be an npm install for one
// admin panel. Drag to pan, wheel or +/− to zoom, click a bubble or a row to
// see who is there. That list names people, so the API writes each look-up to
// the admin log.
//
// Nothing is kept: every refresh is a fresh reading of who is connected.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchOnlineMap,
  fetchOnlineMapCity,
  type OnlineMapAccount,
  type OnlineMapCity,
  type OnlineMapSummary,
} from "@/lib/adminApi";
import { useT } from "@/lib/useI18n";

const TILE = 256;
const MIN_ZOOM = 2;
const MAX_ZOOM = 12;
const MAP_HEIGHT = 460;
const REFRESH_MS = 30_000;
// Brazil, whole, in a ~700 px wide panel.
const START = { lat: -15, lng: -52, zoom: 4 };

interface View {
  lat: number;
  lng: number;
  zoom: number;
}

function project(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const size = TILE * 2 ** zoom;
  const clamped = Math.max(-85, Math.min(85, lat));
  const rad = (clamped * Math.PI) / 180;
  return {
    x: ((lng + 180) / 360) * size,
    y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * size,
  };
}

function unproject(x: number, y: number, zoom: number): { lat: number; lng: number } {
  const size = TILE * 2 ** zoom;
  const n = Math.PI - (2 * Math.PI * y) / size;
  return { lat: (180 / Math.PI) * Math.atan(Math.sinh(n)), lng: (x / size) * 360 - 180 };
}

function cityLabel(city: OnlineMapCity): string {
  return [city.city, city.region, city.country].filter(Boolean).join(", ");
}

function bubbleSize(people: number): number {
  return Math.min(56, 14 + Math.sqrt(people) * 5);
}

function OnlineMap({
  cities,
  selected,
  onSelect,
}: {
  cities: OnlineMapCity[];
  selected: string | null;
  onSelect: (key: string) => void;
}) {
  const t = useT();
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [view, setView] = useState<View>(START);
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(() => setWidth(box.clientWidth));
    observer.observe(box);
    setWidth(box.clientWidth);
    return () => observer.disconnect();
  }, []);

  // Zoom around a point of the box (the cursor, or the middle for the buttons):
  // what is under it stays under it.
  const zoomAt = useCallback((delta: number, px: number, py: number) => {
    const current = viewRef.current;
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, current.zoom + delta));
    if (zoom === current.zoom) return;
    const box = boxRef.current;
    const w = box?.clientWidth ?? 0;
    const center = project(current.lat, current.lng, current.zoom);
    const offX = px - w / 2;
    const offY = py - MAP_HEIGHT / 2;
    const anchor = unproject(center.x + offX, center.y + offY, current.zoom);
    const anchorNew = project(anchor.lat, anchor.lng, zoom);
    const next = unproject(anchorNew.x - offX, anchorNew.y - offY, zoom);
    setView({ lat: next.lat, lng: next.lng, zoom });
  }, []);

  // A non-passive listener, so the page does not scroll while zooming.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = box.getBoundingClientRect();
      zoomAt(event.deltaY < 0 ? 1 : -1, event.clientX - rect.left, event.clientY - rect.top);
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => box.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const center = project(view.lat, view.lng, view.zoom);
  const left = center.x - width / 2;
  const top = center.y - MAP_HEIGHT / 2;
  const count = 2 ** view.zoom;

  const tiles: { key: string; src: string; x: number; y: number }[] = [];
  if (width > 0) {
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + MAP_HEIGHT) / TILE); ty++) {
      if (ty < 0 || ty >= count) continue;
      for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + width) / TILE); tx++) {
        const wrapped = ((tx % count) + count) % count;
        tiles.push({
          key: `${view.zoom}/${tx}/${ty}`,
          src: `https://tile.openstreetmap.org/${view.zoom}/${wrapped}/${ty}.png`,
          x: tx * TILE - left,
          y: ty * TILE - top,
        });
      }
    }
  }

  // Smallest on top, so a big city never swallows the click for a small one.
  const bubbles = cities
    .filter((city) => city.lat !== null && city.lng !== null)
    .map((city) => {
      const point = project(city.lat!, city.lng!, view.zoom);
      return { city, x: point.x - left, y: point.y - top, size: bubbleSize(city.people) };
    })
    .filter((b) => b.x > -60 && b.x < width + 60 && b.y > -60 && b.y < MAP_HEIGHT + 60)
    .sort((a, b) => b.city.people - a.city.people);

  return (
    <div
      ref={boxRef}
      className="relative w-full touch-none select-none overflow-hidden rounded-lg border border-zinc-200 bg-[#aad3df] dark:border-zinc-800"
      style={{ height: MAP_HEIGHT, cursor: dragging ? "grabbing" : "grab" }}
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest("button")) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, y: event.clientY, cx: center.x, cy: center.y };
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const d = drag.current;
        if (!d) return;
        const dx = event.clientX - d.x;
        const dy = event.clientY - d.y;
        setView((v) => {
          const next = unproject(d.cx - dx, d.cy - dy, v.zoom);
          return { ...v, lat: next.lat, lng: next.lng };
        });
      }}
      onPointerUp={() => {
        drag.current = null;
        setDragging(false);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setDragging(false);
      }}
    >
      {tiles.map((tile) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={tile.key}
          src={tile.src}
          alt=""
          draggable={false}
          width={TILE}
          height={TILE}
          className="pointer-events-none absolute max-w-none dark:brightness-90 dark:hue-rotate-180 dark:invert"
          style={{ left: tile.x, top: tile.y }}
        />
      ))}
      {bubbles.map(({ city, x, y, size }) => (
        <button
          key={city.key}
          type="button"
          title={`${cityLabel(city)}: ${city.people}`}
          onClick={() => onSelect(city.key)}
          className={`absolute flex items-center justify-center rounded-full border-2 text-[11px] font-bold text-white shadow transition ${
            selected === city.key
              ? "z-10 border-white bg-red-600"
              : "border-white/80 bg-blue-600/80 hover:bg-blue-700"
          }`}
          style={{ left: x - size / 2, top: y - size / 2, width: size, height: size }}
        >
          {city.people}
        </button>
      ))}
      <div className="absolute right-2 top-2 flex flex-col overflow-hidden rounded-md border border-zinc-300 bg-white shadow dark:border-zinc-700 dark:bg-zinc-900">
        {[
          { label: "+", delta: 1 },
          { label: "−", delta: -1 },
        ].map((button) => (
          <button
            key={button.label}
            type="button"
            onClick={() => zoomAt(button.delta, width / 2, MAP_HEIGHT / 2)}
            className="h-8 w-8 text-lg leading-none text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            {button.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setView(START)}
          title={t("admin.onlineMap.resetView")}
          className="h-8 w-8 border-t border-zinc-200 text-xs text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
        >
          ⌂
        </button>
      </div>
      <a
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noreferrer"
        className="absolute bottom-0 right-0 bg-white/80 px-1.5 text-[10px] text-zinc-700"
      >
        © OpenStreetMap
      </a>
    </div>
  );
}

function CityPeople({ city }: { city: OnlineMapCity }) {
  const t = useT();
  const [result, setResult] = useState<{ accounts: OnlineMapAccount[]; guests: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setResult(null);
    setError(null);
    fetchOnlineMapCity(city.key)
      .then((data) => {
        if (!cancelled) setResult(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [city.key]);

  return (
    <div className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
      <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">{cityLabel(city)}</h3>
      <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">{t("admin.onlineMap.loggedNotice")}</p>
      {error && <p className="mt-2 text-sm text-red-500">{error}</p>}
      {!result && !error && <p className="mt-2 text-sm text-zinc-500">{t("common.loading")}</p>}
      {result && (
        <>
          <p className="mt-2 text-xs text-zinc-600 dark:text-zinc-400">
            {t("admin.onlineMap.cityCounts", { accounts: result.accounts.length, guests: result.guests })}
          </p>
          <ul className="mt-2 flex max-h-80 flex-col gap-1 overflow-y-auto">
            {result.accounts.map((account) => (
              <li key={account.id} className="flex items-center gap-2 text-sm">
                {account.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={account.avatarUrl} alt="" className="h-6 w-6 shrink-0 rounded-full object-cover" />
                ) : (
                  <span className="h-6 w-6 shrink-0 rounded-full bg-zinc-300 dark:bg-zinc-700" />
                )}
                <a
                  href={`/user/${account.username}`}
                  target="_blank"
                  rel="noreferrer"
                  className="min-w-0 truncate text-zinc-800 hover:underline dark:text-zinc-200"
                >
                  {account.displayName} <span className="text-zinc-500">@{account.username}</span>
                </a>
                <span className="ml-auto shrink-0 text-[10px] text-zinc-500">{account.platforms.join(", ")}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export function OnlineMapPanel() {
  const t = useT();
  const [summary, setSummary] = useState<OnlineMapSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  const load = useCallback(() => {
    fetchOnlineMap()
      .then((data) => {
        setSummary(data);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  useEffect(() => {
    load();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [load]);

  const cities = useMemo(() => summary?.cities ?? [], [summary]);
  const selectedCity = cities.find((city) => city.key === selected) ?? null;
  const shown = useMemo(() => {
    const query = filter.trim().toLowerCase();
    const list = query ? cities.filter((city) => cityLabel(city).toLowerCase().includes(query)) : cities;
    return list.slice(0, 200);
  }, [cities, filter]);

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">{t("admin.onlineMap.title")}</h2>
        <button
          type="button"
          onClick={load}
          className="rounded-md border border-zinc-300 px-2 py-1 text-xs text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
        >
          {t("admin.onlineMap.refresh")}
        </button>
      </div>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{t("admin.onlineMap.description")}</p>
      {error && <p className="mt-2 text-sm text-red-500">{error}</p>}
      {summary && (
        <p className="mt-3 text-sm text-zinc-700 dark:text-zinc-300">
          {t("admin.onlineMap.totals", {
            people: summary.people,
            withCity: summary.withCity,
            unknown: summary.unknown,
          })}
        </p>
      )}
      {summary && summary.people > 0 && summary.withCity === 0 && (
        <p className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          {t("admin.onlineMap.noCityHint")}
        </p>
      )}

      <div className="mt-3">
        <OnlineMap cities={cities} selected={selected} onSelect={setSelected} />
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div>
          <input
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t("admin.onlineMap.filterPlaceholder")}
            className="w-full rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
          />
          <ul className="mt-2 flex max-h-96 flex-col overflow-y-auto text-sm">
            {shown.map((city) => (
              <li key={city.key}>
                <button
                  type="button"
                  onClick={() => setSelected(city.key)}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-zinc-100 dark:hover:bg-zinc-900 ${
                    selected === city.key ? "bg-zinc-100 font-medium dark:bg-zinc-900" : ""
                  }`}
                >
                  <span className="min-w-0 truncate text-zinc-800 dark:text-zinc-200">{cityLabel(city)}</span>
                  <span className="ml-auto shrink-0 tabular-nums text-zinc-600 dark:text-zinc-400">
                    {city.people}
                    <span className="ml-1 text-[10px] text-zinc-400">({city.accounts})</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {summary && summary.countries.length > 0 && (
            <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
              {summary.countries
                .slice(0, 12)
                .map((entry) => `${entry.country} ${entry.people}`)
                .join(" · ")}
            </p>
          )}
        </div>
        <div>
          {selectedCity ? (
            <CityPeople city={selectedCity} />
          ) : (
            <p className="text-sm text-zinc-500 dark:text-zinc-400">{t("admin.onlineMap.pickCity")}</p>
          )}
        </div>
      </div>
    </div>
  );
}
