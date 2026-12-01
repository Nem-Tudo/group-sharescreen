"use client";

import { useEffect, useRef, useState } from "react";
import { MdOpenInNew } from "react-icons/md";
import {
  createAffiliateProduct,
  fetchAffiliateProducts,
  importAffiliateProduct,
  saveStorefrontCampaign,
  type AffiliateProduct,
  type AffiliateProductList,
  type StorefrontCampaign,
} from "@/lib/adminApi";
import { STORE_FEATURE } from "@/lib/storefront";

// The store's own tab in the admin (/store): the page's link and numbers, the
// campaign banner over the whole page, and pasting many links at once. The
// products themselves are the affiliate catalogue, listed under this panel
// (AffiliateProductsPanel in the "store" context).

const inputClass =
  "mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-950 outline-none focus:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50";
const labelClass = "text-xs font-medium text-zinc-600 dark:text-zinc-400";
const card = "rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950";

const POLL_MS = 30_000;
// The import route allows 20 a minute: one every 3.5 s stays under it.
const IMPORT_GAP_MS = 3500;
const BULK_MAX = 30;

function toLocalInput(ms: number | null | undefined): string {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

type BulkLine = { url: string; state: "waiting" | "reading" | "done" | "skipped" | "failed"; message: string };

export function StorefrontPanel() {
  const [list, setListState] = useState<AffiliateProductList | null>(null);
  // When the list last arrived: what "ended" is measured against.
  const [now, setNow] = useState(() => Date.now());
  const mounted = useRef(true);
  const setList = (data: AffiliateProductList) => {
    setListState(data);
    setNow(Date.now());
  };

  useEffect(() => {
    mounted.current = true;
    const load = () =>
      fetchAffiliateProducts()
        .then((data) => {
          if (!mounted.current) return;
          setListState(data);
          setNow(Date.now());
        })
        .catch(() => undefined);
    void load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
    };
  }, []);

  const inStore = (list?.products ?? []).filter(
    (p) => p.enabled && p.placement !== "slot" && !(p.dealEndsAt && p.dealEndsAt <= now)
  );
  const clicks = list?.storeClicks ?? {};
  const today = Object.values(clicks).reduce((sum, c) => sum + c.today, 0);
  const week = Object.values(clicks).reduce((sum, c) => sum + c.week, 0);
  const top = inStore
    .map((p) => ({ p, n: clicks[p.id]?.today ?? 0 }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, 5);

  return (
    <div className="flex flex-col gap-6">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">Loja</h2>
          <a
            href="/store"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 rounded-lg border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
          >
            Abrir /store <MdOpenInNew className="h-4 w-4" />
          </a>
        </div>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
          A página é pública: dá para divulgar o link em qualquer lugar (aceita filtro no endereço, ex.{" "}
          <code>/store?c=gameplay</code>, <code>/store?f=coupon</code>, <code>/store?q=headset</code>). O link no menu do
          site (header e tela Você) só aparece para quem está no experiment <code>{STORE_FEATURE}</code>.
        </p>
        {list && (
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            {[
              ["Na loja agora", inStore.length],
              ["Cliques hoje", today],
              ["Cliques em 7 dias", week],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg bg-zinc-50 px-2 py-3 dark:bg-zinc-900/60">
                <p className="text-xl font-bold tabular-nums text-zinc-900 dark:text-zinc-100">{value}</p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">{label}</p>
              </div>
            ))}
          </div>
        )}
        {top.length > 0 && (
          <div className="mt-3">
            <p className={labelClass}>Mais abertos hoje</p>
            <ol className="mt-1 flex flex-col gap-1 text-xs text-zinc-700 dark:text-zinc-300">
              {top.map(({ p, n }) => (
                <li key={p.id} className="flex items-center gap-2">
                  <span className="w-6 shrink-0 text-right font-bold tabular-nums">{n}</span>
                  <span className="truncate">{p.title}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
        <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400">
          Clique conta uma vez por produto por navegador por dia. Vendas e comissão você vê no painel de afiliado de
          cada loja.
        </p>
      </div>

      <CampaignEditor
        campaign={list?.storefront?.campaign ?? null}
        loaded={Boolean(list)}
        now={now}
        onList={setList}
      />

      <BulkImport products={list?.products ?? []} />
    </div>
  );
}

function CampaignEditor({
  campaign,
  loaded,
  now,
  onList,
}: {
  campaign: StorefrontCampaign | null;
  loaded: boolean;
  now: number;
  onList: (list: AffiliateProductList) => void;
}) {
  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const filled = useRef(false);

  // The saved campaign fills the form once; polling never types over the admin.
  useEffect(() => {
    if (!loaded || filled.current) return;
    filled.current = true;
    setTitle(campaign?.title ?? "");
    setSubtitle(campaign?.subtitle ?? "");
    setEndsAt(toLocalInput(campaign?.endsAt));
  }, [loaded, campaign]);

  async function save(next: StorefrontCampaign | null) {
    setSaving(true);
    setMessage(null);
    try {
      onList(await saveStorefrontCampaign(next));
      setMessage(next ? "Campanha no ar." : "Campanha removida.");
      if (!next) {
        setTitle("");
        setSubtitle("");
        setEndsAt("");
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Não consegui salvar.");
    } finally {
      setSaving(false);
    }
  }

  const endsMs = endsAt ? new Date(endsAt).getTime() : null;
  const ended = Boolean(campaign?.endsAt && campaign.endsAt <= now);

  return (
    <div className={card}>
      <h2 className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">Campanha</h2>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
        Uma faixa amarela no topo da loja (&quot;Semana gamer&quot;, &quot;Esquenta Natal&quot;), com contagem regressiva se
        tiver fim. Quando o fim passa, ela some sozinha.
        {ended && <strong className="text-red-600 dark:text-red-400"> A campanha salva já acabou.</strong>}
      </p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="store-campaign-title" className={labelClass}>
            Título
          </label>
          <input
            id="store-campaign-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={60}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="store-campaign-ends" className={labelClass}>
            Termina em (vazio = sem relógio)
          </label>
          <input
            id="store-campaign-ends"
            type="datetime-local"
            value={endsAt}
            onChange={(e) => setEndsAt(e.target.value)}
            className={inputClass}
          />
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="store-campaign-subtitle" className={labelClass}>
            Linha de baixo (opcional)
          </label>
          <input
            id="store-campaign-subtitle"
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
            maxLength={140}
            className={inputClass}
          />
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={saving || !title.trim()}
          onClick={() => void save({ title: title.trim(), subtitle: subtitle.trim(), endsAt: endsMs })}
          className="rounded-lg bg-zinc-950 px-4 py-2 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-zinc-50 dark:text-zinc-950 dark:hover:bg-zinc-200"
        >
          {saving ? "Salvando..." : "Salvar campanha"}
        </button>
        {campaign && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void save(null)}
            className="rounded-lg px-3 py-2 text-sm font-medium text-red-600 hover:underline dark:text-red-400"
          >
            Tirar campanha
          </button>
        )}
        {message && <span className="text-xs text-zinc-500 dark:text-zinc-400">{message}</span>}
      </div>
    </div>
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Paste links, one per line: each is read like the form's "Importar" and
 * saved as a product, one after the other. For Mercado Livre, which has no
 * API for affiliate links: copy each link from the affiliate bar and paste
 * the lot here.
 */
function BulkImport({ products }: { products: AffiliateProduct[] }) {
  const [text, setText] = useState("");
  const [lines, setLines] = useState<BulkLine[]>([]);
  const [running, setRunning] = useState(false);
  const [placement, setPlacement] = useState<"store" | "both">("store");
  const [enabled, setEnabled] = useState(true);
  const [autoPrice, setAutoPrice] = useState(true);
  const [featured, setFeatured] = useState(false);
  const stop = useRef(false);

  const urls = [
    ...new Set(
      text
        .split(/\s+/)
        .map((s) => s.trim())
        .filter((s) => /^https?:\/\//i.test(s))
    ),
  ].slice(0, BULK_MAX);

  async function run() {
    const known = new Set(products.map((p) => p.url));
    const queue: BulkLine[] = urls.map((url) =>
      known.has(url)
        ? { url, state: "skipped", message: "já está no catálogo" }
        : { url, state: "waiting", message: "" }
    );
    setLines(queue);
    setRunning(true);
    stop.current = false;
    const set = (i: number, patch: Partial<BulkLine>) =>
      setLines((prev) => prev.map((line, j) => (j === i ? { ...line, ...patch } : line)));
    let first = true;
    for (let i = 0; i < queue.length; i++) {
      if (stop.current) break;
      if (queue[i].state === "skipped") continue;
      if (!first) await sleep(IMPORT_GAP_MS);
      first = false;
      set(i, { state: "reading", message: "lendo..." });
      try {
        const found = await importAffiliateProduct(queue[i].url);
        await createAffiliateProduct({
          url: queue[i].url,
          title: found.title,
          description: found.description,
          imageUrl: found.imageUrl,
          store: found.store,
          price: found.price,
          originalPrice: found.originalPrice,
          currency: found.currency,
          badge: found.badge,
          note: found.note,
          shipping: found.shipping,
          buttonLabel: "",
          weight: 1,
          enabled,
          autoUpdatePrice: autoPrice,
          interests: found.interests ?? [],
          rewardVideoUrl: null,
          rewardPoints: null,
          placement,
          featured,
          dealEndsAt: null,
          coupon: "",
          rating: found.rating ?? null,
          ratingCount: found.ratingCount ?? null,
          sales: null,
        });
        set(i, { state: "done", message: found.title });
      } catch (err) {
        set(i, { state: "failed", message: err instanceof Error ? err.message : "não deu" });
      }
    }
    setRunning(false);
  }

  const color: Record<BulkLine["state"], string> = {
    waiting: "text-zinc-400",
    reading: "text-blue-600 dark:text-blue-400",
    done: "text-emerald-600 dark:text-emerald-400",
    skipped: "text-zinc-500",
    failed: "text-red-600 dark:text-red-400",
  };

  return (
    <div className={card}>
      <h2 className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">Importar vários links</h2>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
        Um link de afiliado por linha (meli.la, Amazon, Shopee, Magalu...), até {BULK_MAX} de uma vez. Cada um é lido
        como no &quot;Importar&quot; do formulário (título, foto, preço, &quot;de&quot;, parcelas, frete, nota) e vira um
        produto, com categorias adivinhadas pelo título. Confira depois na lista abaixo. A Shopee também abastece
        sozinha pela sincronização automática.
      </p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        disabled={running}
        placeholder={"https://meli.la/...\nhttps://meli.la/..."}
        className={`${inputClass} font-mono text-xs`}
      />
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-zinc-600 dark:text-zinc-400">
        <select
          value={placement}
          onChange={(e) => setPlacement(e.target.value as "store" | "both")}
          disabled={running}
          className="rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900"
        >
          <option value="store">Só na loja</option>
          <option value="both">Loja e anúncios</option>
        </select>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} disabled={running} />
          Já ativos
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={autoPrice} onChange={(e) => setAutoPrice(e.target.checked)} disabled={running} />
          Preço automático
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={featured} onChange={(e) => setFeatured(e.target.checked)} disabled={running} />
          Destaque
        </label>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          disabled={running || urls.length === 0}
          onClick={() => void run()}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {running ? "Importando..." : `Importar ${urls.length || ""} ${urls.length === 1 ? "link" : "links"}`}
        </button>
        {running && (
          <button
            type="button"
            onClick={() => {
              stop.current = true;
            }}
            className="text-sm font-medium text-zinc-500 underline underline-offset-2"
          >
            Parar
          </button>
        )}
      </div>
      {lines.length > 0 && (
        <ol className="mt-3 flex flex-col gap-1 text-xs">
          {lines.map((line) => (
            <li key={line.url} className="flex min-w-0 gap-2">
              <span className={`w-16 shrink-0 font-semibold ${color[line.state]}`}>
                {{ waiting: "na fila", reading: "lendo", done: "ok", skipped: "pulado", failed: "erro" }[line.state]}
              </span>
              <span className="min-w-0 truncate text-zinc-600 dark:text-zinc-400" title={line.url}>
                {line.message || line.url}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
