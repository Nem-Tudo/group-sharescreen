"use client";

import { useEffect, useRef, useState } from "react";
import {
  createAffiliateProduct,
  importAffiliateProduct,
  type AffiliateProduct,
  type AffiliateProductList,
} from "@/lib/adminApi";

// Many affiliate links at once: each one goes through the same import the form
// uses and is saved as it was read. The links are the ones the admin made in
// the store's own affiliate portal, since only those pay the commission.

// The API reads at most 20 links a minute; this also spaces out the requests
// the store gets from our one server address.
const GAP_MS = 3500;
const MAX_LINKS = 60;

type Outcome = { url: string; kind: "added" | "skipped" | "failed"; text: string };

const OUTCOME_CLASS: Record<Outcome["kind"], string> = {
  added: "text-emerald-700 dark:text-emerald-400",
  skipped: "text-zinc-500 dark:text-zinc-400",
  failed: "text-red-600 dark:text-red-400",
};

/** Every http(s) link in the text, each once, whatever is written around them. */
function linksIn(text: string): string[] {
  const links = new Set<string>();
  for (const match of text.match(/https?:\/\/[^\s"'<>]+/gi) ?? []) {
    try {
      links.add(new URL(match.replace(/[),.;]+$/, "")).toString());
    } catch {
      // Not a link after all.
    }
  }
  return [...links];
}

export function AffiliateBulkImport({
  products,
  placement,
  onList,
}: {
  products: AffiliateProduct[];
  placement: NonNullable<AffiliateProduct["placement"]>;
  onList: (list: AffiliateProductList) => void;
}) {
  const [text, setText] = useState("");
  const [onlyDeals, setOnlyDeals] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const stopRef = useRef(false);

  useEffect(() => {
    stopRef.current = false;
    return () => {
      stopRef.current = true;
    };
  }, []);

  const links = linksIn(text);
  const running = progress !== null;

  async function addOne(url: string): Promise<Outcome> {
    try {
      const found = await importAffiliateProduct(url);
      if (found.price === null) return { url, kind: "failed", text: `${found.title}: não achei o preço` };
      if (onlyDeals && !(found.originalPrice !== null && found.originalPrice > found.price)) {
        return { url, kind: "skipped", text: `${found.title}: sem desconto agora` };
      }
      onList(
        await createAffiliateProduct({
          url,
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
          enabled: true,
          // A price nobody rechecks stops being an offer within days.
          autoUpdatePrice: true,
          interests: found.interests ?? [],
          rewardVideoUrl: null,
          rewardPoints: null,
          placement,
          featured: false,
          dealEndsAt: null,
          coupon: "",
          rating: found.rating ?? null,
          ratingCount: found.ratingCount ?? null,
          sales: null,
        })
      );
      return { url, kind: "added", text: found.title };
    } catch (err) {
      return { url, kind: "failed", text: err instanceof Error ? err.message : "Não consegui ler esse link." };
    }
  }

  async function run() {
    const known = new Set(products.map((p) => p.url));
    const queue = links.slice(0, MAX_LINKS);
    const later = links.slice(MAX_LINKS);
    const failed: string[] = [];
    stopRef.current = false;
    setOutcomes([]);
    let asked = false;
    let done = 0;
    for (; done < queue.length && !stopRef.current; done++) {
      const url = queue[done];
      setProgress({ done, total: queue.length });
      let outcome: Outcome;
      if (known.has(url)) {
        outcome = { url, kind: "skipped", text: "Já está no catálogo" };
      } else {
        if (asked) await new Promise((resolve) => setTimeout(resolve, GAP_MS));
        if (stopRef.current) break;
        asked = true;
        outcome = await addOne(url);
      }
      if (outcome.kind === "failed") failed.push(url);
      setOutcomes((prev) => [...prev, outcome]);
    }
    setProgress(null);
    // What is left in the box is what still has to be done.
    setText([...failed, ...queue.slice(done), ...later].join("\n"));
  }

  const count = (kind: Outcome["kind"]) => outcomes.filter((o) => o.kind === kind).length;

  return (
    <div className="mt-4 rounded-lg border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-900/40">
      <label htmlFor="affiliate-bulk" className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
        Adicionar vários links de uma vez
      </label>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
        Cole os links gerados no portal de afiliados, um por linha (até {MAX_LINKS} por vez). Cada produto entra ativo
        e com preço automático. Deixe esta aba aberta até terminar.
      </p>
      <textarea
        id="affiliate-bulk"
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={running}
        rows={4}
        placeholder={"https://meli.la/...\nhttps://meli.la/..."}
        className="mt-2 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-950 outline-none focus:border-zinc-500 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-50"
      />
      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-zinc-700 dark:text-zinc-300">
        <button
          type="button"
          onClick={() => void run()}
          disabled={running || links.length === 0}
          className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {progress
            ? `Lendo ${progress.done + 1} de ${progress.total}...`
            : `Adicionar ${Math.min(links.length, MAX_LINKS)} ${links.length === 1 ? "produto" : "produtos"}`}
        </button>
        {running && (
          <button
            type="button"
            onClick={() => {
              stopRef.current = true;
            }}
            className="font-semibold underline underline-offset-2"
          >
            Parar
          </button>
        )}
        <label className="flex cursor-pointer items-center gap-1 font-semibold">
          <input
            type="checkbox"
            checked={onlyDeals}
            disabled={running}
            onChange={(e) => setOnlyDeals(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-zinc-300 dark:border-zinc-700"
          />
          Só os que estão com desconto
        </label>
      </div>
      {outcomes.length > 0 && (
        <div className="mt-2 text-xs" aria-live="polite">
          <p className="font-semibold text-zinc-700 dark:text-zinc-300">
            {count("added")} adicionados, {count("skipped")} pulados, {count("failed")} com erro
          </p>
          <ul className="mt-1 max-h-48 overflow-y-auto">
            {outcomes.map((o) => (
              <li key={o.url} className={`truncate ${OUTCOME_CLASS[o.kind]}`} title={`${o.text} (${o.url})`}>
                {o.kind === "added" ? "Adicionado: " : o.kind === "skipped" ? "Pulado: " : "Erro: "}
                {o.text}
                {o.kind === "failed" && ` (${o.url})`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
