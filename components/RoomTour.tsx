"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/lib/useI18n";
import { ROOM_TOUR_EVENTS, trackRoomTour, useRoomTour } from "@/lib/roomTour";
import { RoomTourScene } from "./RoomTourScenes";
import "./RoomTour.css";

// O tutorial da primeira sala (ver lib/roomTour): um balão azul que passa por
// cada controle, com um destaque em volta dele. Os alvos são marcados no
// WatchRoom com `data-tour="<id>"`, e um passo cujo alvo não está na tela
// neste layout (o "Copiar link" no celular, o "Puxar para cima" no desktop,
// as Ferramentas fora do experiment delas) é pulado sozinho — por isso a
// mesma lista serve para desktop, celular e grupo.
//
// Muita coisa mora dentro do "⋯" (e, no celular, da gaveta "puxe para
// cima"): um passo com `containers` abre o primeiro deles onde o alvo
// aparecer, e o tour fecha o que abriu quando o passo seguinte não precisa
// mais dele. Um alvo marcado com `className="contents"` (um invólucro sem
// caixa própria) é medido pelos filhos.
//
// Dois trechos: o básico (poucas paradas, terminando no convite) e, só para
// quem pedir em "Ver mais", todo o resto. Era tudo uma fila só de até 27
// passos, e em dezembro de 2026 78% pulavam, em média no quinto.
//
// O destaque não bloqueia nada: a sala continua clicável durante o tour, e
// clicar no controle apontado é exatamente o que se espera de alguém curioso.

export type TourContainer = "menu" | "extras";
// `n` é o número do passo nas estatísticas (room_tour_step / room_tour_skip):
// fixo, para os números de antes continuarem comparáveis se a ordem mudar.
type Step = { id: string; n: number; target: string | null; containers?: TourContainer[]; extra?: boolean };

const FINISH: Step = { id: "finish", n: 28, target: null };

// Agrupados por onde moram, para o "⋯" e a gaveta abrirem uma vez só por
// trecho em vez de abrir e fechar a cada passo.
const STEPS: Step[] = [
  { id: "welcome", n: 1, target: null },
  { id: "mic", n: 2, target: "mic" },
  { id: "screen", n: 4, target: "screen" },
  { id: "camera", n: 5, target: "camera" },
  { id: "extras", n: 6, target: "extras" },
  { id: "video", n: 7, target: "video", containers: ["extras"] },
  { id: "chat", n: 14, target: "chat" },
  { id: "invite", n: 12, target: "invite" },
  FINISH,
  { id: "deafen", n: 3, target: "deafen", extra: true },
  { id: "music", n: 8, target: "music", containers: ["extras"], extra: true },
  { id: "tools", n: 9, target: "tools", containers: ["extras"], extra: true },
  { id: "raiseHand", n: 10, target: "raiseHand", containers: ["extras"], extra: true },
  { id: "record", n: 11, target: "record", containers: ["extras"], extra: true },
  { id: "people", n: 13, target: "people", extra: true },
  { id: "roomTheme", n: 15, target: "roomTheme", extra: true },
  { id: "manage", n: 16, target: "manage", extra: true },
  { id: "more", n: 17, target: "more", extra: true },
  { id: "streamer", n: 18, target: "streamer", containers: ["extras", "menu"], extra: true },
  { id: "transcript", n: 19, target: "transcript", containers: ["menu"], extra: true },
  { id: "translation", n: 20, target: "translation", containers: ["menu"], extra: true },
  { id: "shortcuts", n: 21, target: "shortcuts", containers: ["menu"], extra: true },
  { id: "noise", n: 22, target: "noise", containers: ["menu"], extra: true },
  { id: "clips", n: 23, target: "clips", containers: ["menu"], extra: true },
  { id: "recordingMode", n: 24, target: "recordingMode", containers: ["menu"], extra: true },
  { id: "multiScreen", n: 25, target: "multiScreen", containers: ["menu"], extra: true },
  { id: "theme", n: 26, target: "theme", containers: ["menu"], extra: true },
  { id: "leave", n: 27, target: "leave", extra: true },
];

const START_DELAY_MS = 1500;
// A conferência do "⋯" e da gaveta durante a boas-vindas (ver probing):
// leituras de PROBE_MS até a contagem de alvos parar de mudar.
const PROBE_MS = 100;
const PROBE_TRIES = 15;
const MEASURE_MS = 200;
// Enquanto o alvo não aparece, mede mais rápido: é o tempo que a pessoa
// espera entre clicar em "Próximo" e o balão sair andando.
const SEEK_MS = 50;
// Quanto procurar o alvo antes de desistir: mais folga logo depois de abrir
// um contêiner (o "⋯" entra animado), quase nenhuma quando ele já estava aberto.
const WAIT_AFTER_OPEN_MS = 800;
const WAIT_ALREADY_OPEN_MS = 200;
const EXIT_MS = 260;
const BUBBLE_WIDTH = 320;
const MARGIN = 12;
const GAP = 14;
const PAD = 6;
const ARROW = 12;
// Tela baixa (celular deitado): sem a ceninha, para o balão caber.
const SCENE_MIN_VIEWPORT = 480;

type Rect = { top: number; left: number; width: number; height: number };

function measureNode(node: HTMLElement): Rect | null {
  const box = node.getBoundingClientRect();
  if (box.width > 0 && box.height > 0) return { top: box.top, left: box.left, width: box.width, height: box.height };
  // `display: contents`: a caixa é a soma dos filhos.
  let top = Infinity;
  let left = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const child of node.children) {
    const r = child.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    top = Math.min(top, r.top);
    left = Math.min(left, r.left);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  if (top === Infinity) return null;
  return { top, left, width: right - left, height: bottom - top };
}

// O "⋯" e os outros painéis abertos por clique são Tippy (z-index 9999): o
// destaque e o balão precisam ficar acima deles, senão o balão de um item do
// menu é desenhado *atrás* do próprio menu.
const Z_DIM = 10000;
const Z_BUBBLE = 10001;

/** A caixa do painel flutuante (o "⋯") onde o alvo mora, se mora num. */
function popoverBox(node: HTMLElement): Rect | null {
  const root = node.closest<HTMLElement>("[data-tippy-root]");
  if (!root) return null;
  const box = (root.firstElementChild as HTMLElement | null)?.getBoundingClientRect() ?? root.getBoundingClientRect();
  return box.width > 0 && box.height > 0 ? { top: box.top, left: box.left, width: box.width, height: box.height } : null;
}

function findTarget(target: string): { node: HTMLElement; rect: Rect } | null {
  const nodes = document.querySelectorAll<HTMLElement>(`[data-tour="${target}"]`);
  for (const node of nodes) {
    const rect = measureNode(node);
    if (rect) return { node, rect };
  }
  return null;
}

// Um diálogo aberto (criar conta, qualidade da tela, "abrir no app") tem a
// vez: o tour espera ele fechar para não competir pela atenção.
function dialogOpen(): boolean {
  return Boolean(document.querySelector('[role="dialog"]:not([data-room-tour]), [aria-modal="true"]'));
}

function sameRect(a: Rect | null, b: Rect | null) {
  if (!a || !b) return a === b;
  return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}

type Shown = { step: Step; rect: Rect | null; box: Rect | null; dir: 1 | -1 };
type Side = "top" | "bottom" | "left" | "right";
type Placement = { x: number; y: number; arrow: { side: Side; offset: number } | null };

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** Onde o balão fica, dado o alvo. Sempre em x/y, para ele poder deslizar de um passo ao outro. */
function placeBubble(rect: Rect | null, box: Rect | null, width: number, height: number, vw: number, vh: number): Placement {
  const maxX = Math.max(MARGIN, vw - width - MARGIN);
  const maxY = Math.max(MARGIN, vh - height - MARGIN);
  const centered = clamp((vw - width) / 2, MARGIN, maxX);
  if (!rect) return { x: centered, y: clamp((vh - height) / 2, MARGIN, maxY), arrow: null };

  // Ao lado de `edge`, apontando para a altura `aimY`; null se não couber.
  const beside = (edge: Rect, gap: number, aimY: number): Placement | null => {
    const fitsLeft = edge.left - gap - MARGIN >= width;
    const fitsRight = vw - (edge.left + edge.width) - gap - MARGIN >= width;
    if (!fitsLeft && !fitsRight) return null;
    const y = clamp(aimY - height / 3, MARGIN, maxY);
    return {
      x: fitsLeft ? edge.left - gap - width : edge.left + edge.width + gap,
      y,
      arrow: { side: fitsLeft ? "right" : "left", offset: clamp(aimY - y, 22, height - 22) },
    };
  };

  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  // Dentro do "⋯": ao lado do menu inteiro, apontando para a linha — em
  // cima ou embaixo da linha, o balão cobriria os itens vizinhos do menu.
  if (box) {
    const side = beside(box, GAP, centerY);
    if (side) return side;
  }
  // Um alvo alto (a coluna do chat, a lista de pessoas) ganha o balão ao lado.
  if (rect.height > vh * 0.45) {
    return (
      beside(rect, PAD + GAP, rect.top + Math.min(120, rect.height / 2)) ?? {
        x: centered,
        y: clamp(rect.top + 48, MARGIN, maxY),
        arrow: null,
      }
    );
  }
  // Embaixo do alvo se couber, senão em cima.
  const x = clamp(centerX - width / 2, MARGIN, maxX);
  const offset = clamp(centerX - x, 22, width - 22);
  const below = rect.top + rect.height + PAD + GAP;
  if (below <= maxY) return { x, y: below, arrow: { side: "top", offset } };
  const above = rect.top - PAD - GAP - height;
  if (above >= MARGIN) return { x, y: above, arrow: { side: "bottom", offset } };
  // Nem em cima nem embaixo: no lado com mais espaço, por cima de um pedaço dele.
  return { x, y: centerY > vh / 2 ? MARGIN : maxY, arrow: null };
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const BURST_COLORS = ["#fbbf24", "#34d399", "#f9a8d4", "#ffffff", "#93c5fd"];
const BURST = Array.from({ length: 22 }, (_, i) => {
  const angle = (i / 22) * Math.PI * 2;
  const reach = 1 + ((i * 7) % 5) / 10;
  return {
    color: BURST_COLORS[i % BURST_COLORS.length],
    x: Math.round(Math.cos(angle) * 215 * reach),
    y: Math.round(Math.sin(angle) * 180 * reach),
    turn: 200 + ((i * 67) % 300),
  };
});

export function RoomTour({
  active,
  onContainer,
}: {
  active: boolean;
  /** Abre/fecha o "⋯" ou a gaveta do celular para um passo. */
  onContainer: (container: TourContainer, open: boolean) => void;
}) {
  const t = useT();
  const { pending, ready, enabled, finish } = useRoomTour();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [rawIndex, setIndex] = useState(0);
  // O que está desenhado: a última medida boa, com o passo dela. Ao trocar de
  // passo, o balão continua onde estava até o alvo novo ser achado (o "⋯"
  // pode estar abrindo) e só então viaja — sem sumir e reaparecer no caminho.
  const [shown, setShown] = useState<Shown | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [height, setHeight] = useState(0);
  // As transições só ligam depois da primeira posição pintada: senão o balão
  // entraria deslizando do canto da tela.
  const [settled, setSettled] = useState(false);
  const [viewport, setViewport] = useState({ w: 0, h: 0 });
  // Durante a boas-vindas, o tour abre o "⋯" (e a gaveta do celular) às
  // escondidas e anota quais dos seus passos existem para esta pessoa. Sem
  // isso, eles só eram conferidos na vez deles e os ausentes iam sumindo no
  // caminho: o "3 de 24" virava "9 de 18" e o tour acabava antes do total.
  const [probing, setProbing] = useState(false);

  const onContainerRef = useRef(onContainer);
  useEffect(() => {
    onContainerRef.current = onContainer;
  }, [onContainer]);
  // O contêiner que *o tour* abriu — o que a pessoa abriu sozinha não é dele
  // para fechar.
  const openedRef = useRef<TourContainer | null>(null);
  const setContainer = useCallback((container: TourContainer | null) => {
    const current = openedRef.current;
    if (current === container) return;
    if (current) onContainerRef.current(current, false);
    if (container) onContainerRef.current(container, true);
    openedRef.current = container;
  }, []);
  useEffect(() => () => setContainer(null), [setContainer]);

  // Do lado de controle do experiment: nada para mostrar, e a vez passa —
  // ligar a feature depois não deve pegar alguém que já não é novo.
  useEffect(() => {
    if (pending && ready && !enabled) finish();
  }, [pending, ready, enabled, finish]);

  // Começa depois que a sala assentou e nenhum diálogo está aberto.
  useEffect(() => {
    if (!active || !pending || !enabled || steps) return;
    let timer = 0;
    const tryStart = () => {
      if (dialogOpen()) {
        timer = window.setTimeout(tryStart, 1000);
        return;
      }
      // Os que moram num contêiner fechado são conferidos logo depois (probing).
      const available = STEPS.filter((step) => !step.target || step.containers || findTarget(step.target));
      // Os controles ainda não estão na tela (a sala montando): tenta de novo
      // — desistir aqui deixaria o tour "pendente" para sempre, segurando a
      // dica do microfone e o mapa da sala nova (ver roomTourWaiting no WatchRoom).
      if (!available.some((step) => step.target && findTarget(step.target))) {
        timer = window.setTimeout(tryStart, 1000);
        return;
      }
      setSteps(available);
      setIndex(0);
      setProbing(true);
    };
    timer = window.setTimeout(tryStart, START_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [active, pending, enabled, steps]);

  useEffect(() => {
    if (!probing || !steps) return;
    let cancelled = false;
    const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));
    void (async () => {
      const found = new Set<Step>();
      // A gaveta só existe no celular.
      const containers: TourContainer[] = findTarget("extras") ? ["extras", "menu"] : ["menu"];
      for (const container of containers) {
        const wanted = steps.filter((s) => s.target && s.containers?.includes(container) && !found.has(s));
        if (wanted.length === 0) continue;
        onContainerRef.current(container, true);
        let last = -1;
        let stable = 0;
        for (let i = 0; i < PROBE_TRIES && stable < 2 && !cancelled; i++) {
          await sleep(PROBE_MS);
          const count = wanted.filter((s) => findTarget(s.target!)).length;
          stable = count > 0 && count === last ? stable + 1 : 0;
          last = count;
        }
        for (const s of wanted) if (findTarget(s.target!)) found.add(s);
        onContainerRef.current(container, false);
        if (cancelled) return;
        await sleep(PROBE_MS);
        if (cancelled) return;
      }
      const final = steps.filter((s) => !s.containers || found.has(s));
      setSteps(final);
      setProbing(false);
      // Sem contar o "Pronto!" do meio, que não é um recurso.
      trackRoomTour(ROOM_TOUR_EVENTS.start, final.length - 1);
    })();
    return () => {
      cancelled = true;
    };
  }, [probing, steps]);

  // Passos podem sumir no caminho (ver drop): o índice nunca passa do fim.
  const index = steps ? Math.min(rawIndex, steps.length - 1) : 0;
  const step = steps?.[index] ?? null;
  const running = Boolean(step) && pending;

  useEffect(() => {
    if (running && step) trackRoomTour(ROOM_TOUR_EVENTS.step, step.n);
  }, [running, step]);

  const inExtras = Boolean(step?.extra);
  const close = useCallback(
    (completed: boolean) => {
      if (leaving) return;
      // Quem está no "Ver mais" já contou como tour completo (ver showMore).
      if (inExtras) trackRoomTour(completed ? ROOM_TOUR_EVENTS.moreDone : ROOM_TOUR_EVENTS.moreSkip, completed ? undefined : step?.n);
      else if (completed || step === FINISH) trackRoomTour(ROOM_TOUR_EVENTS.complete);
      else trackRoomTour(ROOM_TOUR_EVENTS.skip, step?.n);
      setContainer(null);
      // Já gravado como visto; o balão só fica mais um instante para sair.
      finish();
      setProbing(false);
      setLeaving(true);
    },
    [finish, step, inExtras, leaving, setContainer]
  );
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => {
      setSteps(null);
      setShown(null);
      setLeaving(false);
    }, EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  // Para que lado andar quando um passo some no caminho.
  const directionRef = useRef<1 | -1>(1);
  const next = useCallback(() => {
    if (!steps || probing) return;
    directionRef.current = 1;
    if (step === FINISH || index >= steps.length - 1) close(true);
    else setIndex(index + 1);
  }, [steps, step, probing, index, close]);
  const showMore = () => {
    trackRoomTour(ROOM_TOUR_EVENTS.complete);
    trackRoomTour(ROOM_TOUR_EVENTS.more);
    directionRef.current = 1;
    setIndex(index + 1);
  };
  const back = useCallback(() => {
    directionRef.current = -1;
    setIndex(Math.max(0, index - 1));
  }, [index]);

  // Segue o alvo: o layout da sala muda o tempo todo (alguém entra, a tela
  // começa, o chat é redimensionado), e um balão apontando para onde o botão
  // *estava* é pior que nenhum.
  useEffect(() => {
    if (!running || !step) return;
    // A gaveta só existe no celular: no desktop, nem tenta.
    const order = (step.containers ?? []).filter((c) => c !== "extras" || findTarget("extras"));
    const opened = openedRef.current;
    let attempt = opened && order.includes(opened) ? order.indexOf(opened) + 1 : 0;
    // Um passo de fora do contêiner aberto: fecha antes de procurar.
    if (opened && !order.includes(opened)) setContainer(null);
    let deadline = 0; // 0: o alvo está à vista
    let scrolled = false;

    const drop = () => {
      const goingBack = directionRef.current === -1;
      setSteps((list) => (list ? list.filter((s) => s !== step) : list));
      if (goingBack) setIndex((i) => Math.max(0, i - 1));
    };

    const show = (rect: Rect | null, box: Rect | null) =>
      setShown((m) =>
        m && m.step === step && sameRect(m.rect, rect) && sameRect(m.box, box)
          ? m
          : { step, rect, box, dir: directionRef.current }
      );

    /** Se o passo está na tela (e não esperando o alvo aparecer). */
    const measure = (): boolean => {
      setViewport((v) =>
        v.w === window.innerWidth && v.h === window.innerHeight ? v : { w: window.innerWidth, h: window.innerHeight }
      );
      if (!step.target) {
        show(null, null);
        return true;
      }
      const found = findTarget(step.target);
      if (found) {
        deadline = 0;
        if (!scrolled && openedRef.current) {
          // Dentro do "⋯", que rola: traz a linha para a vista.
          scrolled = true;
          found.node.scrollIntoView({ block: "nearest" });
          const again = findTarget(step.target);
          if (again) found.rect = again.rect;
        }
        show(found.rect, popoverBox(found.node));
        return true;
      }
      const now = performance.now();
      // Nada fora: abre o primeiro contêiner onde ele pode estar.
      if (attempt === 0 && order.length > 0 && !openedRef.current) {
        setContainer(order[0]);
        attempt = 1;
        deadline = now + WAIT_AFTER_OPEN_MS;
        return false;
      }
      if (deadline === 0) deadline = now + WAIT_ALREADY_OPEN_MS;
      if (now < deadline) return false;
      if (attempt < order.length) {
        setContainer(order[attempt]);
        attempt += 1;
        deadline = now + WAIT_AFTER_OPEN_MS;
        return false;
      }
      // Não existe neste layout (ou sumiu: o layout mudou de desktop para
      // celular, a pessoa entrou num grupo) — pula em vez de apontar o nada.
      drop();
      return true;
    };
    let timer = 0;
    const tick = () => {
      timer = window.setTimeout(tick, measure() ? MEASURE_MS : SEEK_MS);
    };
    tick();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [running, step, setContainer]);

  useEffect(() => {
    if (!running) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close(false);
        return;
      }
      const el = event.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (event.key === "ArrowRight") next();
      else if (event.key === "ArrowLeft") back();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [running, close, next, back]);

  // A altura do conteúdo manda na posição (e na transição de altura).
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!content) return;
    const observer = new ResizeObserver(() => setHeight(content.offsetHeight));
    observer.observe(content);
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setSettled(true));
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
      setHeight(0);
      setSettled(false);
    };
  }, [content]);

  // O corpo do balão: salta para dentro na primeira vez, amassa de leve ao
  // pousar em cada controle, e encolhe ao sair. Fora do React (WAAPI) porque
  // recomeçar uma animação CSS exigiria remontar o balão e perder o foco.
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const shownStep = shown?.step ?? null;
  const visible = height > 0;
  const landedRef = useRef(false);
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!shownStep || !visible || !body) {
      landedRef.current = false;
      return;
    }
    const first = !landedRef.current;
    landedRef.current = true;
    if (reducedMotion()) return;
    const animation = first
      ? body.animate(
          [
            { opacity: 0, transform: "translateY(26px) scale(0.72)" },
            { opacity: 1, transform: "translateY(-5px) scale(1.04)", offset: 0.55 },
            { transform: "translateY(1px) scale(0.99)", offset: 0.8 },
            { opacity: 1, transform: "none" },
          ],
          { duration: 560, easing: "ease-out" }
        )
      : body.animate(
          [
            { transform: "none" },
            { transform: "scale(0.95, 0.97)", offset: 0.3 },
            { transform: "scale(1.025, 0.985)", offset: 0.68 },
            { transform: "none" },
          ],
          { duration: 500, easing: "ease-in-out" }
        );
    return () => animation.cancel();
  }, [shownStep, visible]);
  useLayoutEffect(() => {
    if (!leaving || reducedMotion()) return;
    bodyRef.current?.animate([{ transform: "none" }, { transform: "scale(1.04)", offset: 0.3 }, { transform: "scale(0.6)" }], {
      duration: EXIT_MS,
      easing: "ease-in",
      fill: "forwards",
    });
  }, [leaving]);

  if ((!running && !leaving) || !shown || !step || !steps || typeof document === "undefined") return null;

  const { rect, box, dir } = shown;
  const vw = viewport.w || window.innerWidth;
  const vh = viewport.h || window.innerHeight;
  const width = Math.min(BUBBLE_WIDTH, vw - MARGIN * 2);
  const { x, y, arrow } = placeBubble(rect, box, width, height, vw, vh);

  // O centro da pontinha (um quadrado girado, meio para fora da borda).
  const arrowX = !arrow ? width / 2 : arrow.side === "left" ? 1 : arrow.side === "right" ? width - 1 : arrow.offset;
  const arrowY = !arrow ? height / 2 : arrow.side === "top" ? 1 : arrow.side === "bottom" ? height - 1 : arrow.offset;

  // O progresso é do trecho: o básico não assusta com o tamanho do resto.
  const chapter = steps.filter((s) => s.target && Boolean(s.extra) === inExtras);
  const position = chapter.indexOf(step) + 1;
  const extrasCount = steps.filter((s) => s.extra).length;
  const isFinish = step === FINISH;
  const isLast = index === steps.length - 1;

  // Sem alvo, o buraco do destaque fecha no meio da tela — e abre dali até o
  // primeiro controle quando o tour começa.
  const spot = rect
    ? { top: rect.top - PAD, left: rect.left - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }
    : { top: vh / 2, left: vw / 2, width: 0, height: 0 };
  const fadeOut = leaving ? " rt-leaving" : "";

  return createPortal(
    <>
      {/* O "⋯" e a gaveta abertos só para a conferência: medidos, não vistos. */}
      {probing && <style>{"[data-tippy-root],[data-room-tour-probe-hide]{visibility:hidden!important}"}</style>}
      <div
        aria-hidden
        className={`rt-spot pointer-events-none fixed rounded-xl${fadeOut}`}
        style={{ ...spot, zIndex: Z_DIM, boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.55)" }}
      >
        {rect && (
          <>
            <span className="absolute inset-0 rounded-xl ring-[3px] ring-blue-500" />
            <span
              key={shown.step.id}
              className="rt-ping absolute inset-0 rounded-xl ring-[3px] ring-blue-400"
              // Cresce 14 px para cada lado, seja o alvo um botão ou a coluna do chat.
              style={{ "--ping-x": 1 + 28 / spot.width, "--ping-y": 1 + 28 / spot.height } as CSSProperties}
            />
          </>
        )}
      </div>
      <div
        role="dialog"
        aria-modal="false"
        aria-label={t("roomTour.label")}
        data-room-tour=""
        // Clicar em "Próximo" não é clicar fora do "⋯" aberto pelo tour
        // (ver Popover em components/Tooltip).
        data-keep-popovers=""
        className={`fixed left-0 top-0 text-left text-white${settled ? " rt-bubble-move" : ""}${fadeOut}${leaving ? " pointer-events-none" : ""}`}
        style={{
          width,
          height: height || undefined,
          translate: `${Math.round(x)}px ${Math.round(y)}px`,
          visibility: visible ? undefined : "hidden",
          zIndex: Z_BUBBLE,
        }}
      >
        {shown.step === FINISH && visible && (
          <div aria-hidden className="pointer-events-none absolute left-1/2 top-1/2">
            {BURST.map((bit, i) => (
              <span
                key={i}
                className="rt-burst absolute h-2 w-3 rounded-[2px]"
                style={{ background: bit.color, "--bx": `${bit.x}px`, "--by": `${bit.y}px`, "--br": `${bit.turn}deg` } as CSSProperties}
              />
            ))}
          </div>
        )}
        <div ref={bodyRef} className="relative h-full" style={{ transformOrigin: `${arrowX}px ${arrowY}px` }}>
          <span
            aria-hidden
            className={`absolute left-0 top-0 rounded-[3px] bg-blue-600${settled ? " rt-arrow" : ""}`}
            style={{
              width: ARROW,
              height: ARROW,
              translate: `${arrowX - ARROW / 2}px ${arrowY - ARROW / 2}px`,
              rotate: "45deg",
              visibility: arrow ? undefined : "hidden",
            }}
          />
          <div className="relative h-full overflow-hidden rounded-2xl bg-blue-600 shadow-2xl">
            <div ref={setContent}>
              <div
                key={shown.step.id}
                aria-live="polite"
                style={{ "--rt-from": `${dir * 22}px` } as CSSProperties}
              >
                {vh >= SCENE_MIN_VIEWPORT && (
                  <div className="px-2 pt-2">
                    <div className="overflow-hidden rounded-xl bg-blue-700">
                      <div className="rt-in">
                        <RoomTourScene id={shown.step.id} />
                      </div>
                    </div>
                  </div>
                )}
                <div className="px-4 pt-3">
                  <p className="rt-in text-base font-bold leading-tight" style={{ animationDelay: "50ms" }}>
                    {t(`roomTour.${shown.step.id}.title`)}
                  </p>
                  <p className="rt-in mt-1 text-[13px] leading-snug text-white/90" style={{ animationDelay: "100ms" }}>
                    {t(`roomTour.${shown.step.id}.text`)}
                  </p>
                </div>
              </div>
              {position > 0 && (
                <div
                  className="mx-4 mt-3 flex gap-1"
                  role="img"
                  aria-label={t("roomTour.progress", { current: position, total: chapter.length })}
                >
                  {chapter.map((s, i) => (
                    <span key={s.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
                      <span
                        className="rt-seg block h-full rounded-full bg-white"
                        style={{ transform: `scaleX(${i < position ? 1 : 0})` }}
                      />
                    </span>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-1 px-4 pb-4 pt-3">
                {isFinish ? (
                  extrasCount > 0 && (
                    <button
                      type="button"
                      onClick={showMore}
                      className="-ml-2 rounded-lg px-2 py-2 text-xs font-semibold text-white hover:bg-white/10"
                    >
                      {t("roomTour.showMore", { count: extrasCount })}
                    </button>
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => close(false)}
                    className="-ml-2 rounded-lg px-2 py-2 text-xs font-medium text-white/80 hover:bg-white/10 hover:text-white"
                  >
                    {t("roomTour.skip")}
                  </button>
                )}
                <span className="flex-1" />
                {index > 0 && !isFinish && (
                  <button
                    type="button"
                    onClick={back}
                    className="rounded-lg px-2.5 py-2 text-xs font-medium text-white/90 hover:bg-white/10"
                  >
                    {t("roomTour.back")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={next}
                  disabled={probing}
                  autoFocus
                  className="rounded-lg bg-white px-4 py-2 text-xs font-bold text-blue-700 transition-transform duration-150 hover:scale-105 hover:bg-blue-50 active:scale-95 disabled:cursor-wait disabled:opacity-70"
                >
                  {index === 0 && !step.target
                    ? t("roomTour.start")
                    : isFinish || isLast
                      ? t("roomTour.done")
                      : t("roomTour.next")}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}
