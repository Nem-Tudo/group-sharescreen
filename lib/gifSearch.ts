import { getLocale } from "@/lib/i18n";

// GIF search, on KLIPY (https://docs.klipy.com).
//
// Asked from the browser, not through a route of ours, because KLIPY requires
// it: requests must come from the person's own device, results must be shown in
// the order they came, and media must load from the URLs it returned. So the
// key is public by design. Unset, the picker says GIF search is unavailable.
//
// The API only accepts GIFs from KLIPY and from Giphy, which this replaced and
// whose GIFs are still in old messages (see its server/gifUrl.ts).
const KLIPY_KEY = (process.env.NEXT_PUBLIC_KLIPY_KEY || "").trim();
const KLIPY_BASE_URL = "https://api.klipy.com/api/v1";
const RESULT_LIMIT = 24;
const QUERY_MAX_LEN = 100;
const TIMEOUT_MS = 8000;

const KLIPY_LOCALES: Record<string, string> = { pt: "pt_BR", en: "en_US", es: "es_ES" };

export type GifResult = {
  id: string;
  title: string;
  previewUrl: string;
  url: string;
  width: number;
  height: number;
};

type KlipyFile = { url?: string; width?: number; height?: number };
type KlipySizes = Partial<Record<"hd" | "md" | "sm" | "xs", Partial<Record<"webp" | "gif", KlipyFile>>>>;

export const gifSearchAvailable = KLIPY_KEY !== "";

/** What the picker needs out of a search or trending answer. */
export function parseKlipyResults(body: unknown): GifResult[] {
  const items = (body as { data?: { data?: unknown } } | null)?.data?.data;
  if (!Array.isArray(items)) return [];
  const results: GifResult[] = [];
  for (const item of items as { id?: number | string; title?: string; file?: KlipySizes }[]) {
    const file = item?.file;
    // The large WebP is both sharper and several times lighter than any GIF
    // above the small one.
    const full = file?.hd?.webp ?? file?.md?.webp ?? file?.sm?.gif ?? file?.md?.gif;
    const preview = file?.sm?.webp ?? file?.sm?.gif ?? file?.xs?.webp ?? full;
    if (!full?.url || !preview?.url) continue;
    results.push({
      id: String(item.id ?? full.url),
      title: item.title || "GIF",
      previewUrl: preview.url,
      url: full.url,
      width: Number(full.width) || 200,
      height: Number(full.height) || 200,
    });
  }
  return results;
}

/** Search, or what is trending for an empty query. Throws when it cannot be answered. */
export async function searchGifs(query: string, signal: AbortSignal): Promise<GifResult[]> {
  const q = query.trim().slice(0, QUERY_MAX_LEN);
  const url = new URL(`${KLIPY_BASE_URL}/${encodeURIComponent(KLIPY_KEY)}/gifs/${q ? "search" : "trending"}`);
  if (q) url.searchParams.set("q", q);
  url.searchParams.set("per_page", String(RESULT_LIMIT));
  url.searchParams.set("locale", KLIPY_LOCALES[getLocale()] ?? "en_US");
  url.searchParams.set("content_filter", "medium");
  url.searchParams.set("format_filter", "webp,gif");
  // By hand: AbortSignal.any does not exist on iPhones before iOS 17.4.
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, TIMEOUT_MS);
  signal.addEventListener("abort", stop);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`KLIPY ${res.status}`);
    return parseKlipyResults(await res.json());
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}
