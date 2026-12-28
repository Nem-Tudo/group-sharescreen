// Deploy of the site: built once on GitHub's machine, sent ready to each app.
// Used only by .github/workflows/deploy.yml.
//
//   node .github/scripts/deploy-site.mjs build        next build, with the variables read from APP 1
//   node .github/scripts/deploy-site.mjs pack         what the server needs, in one .zip
//   node .github/scripts/deploy-site.mjs deploy       send, switch and restart one app (APP_ID, HEALTH_URL)
//   node .github/scripts/deploy-site.mjs wait-public  wait until PUBLIC_HEALTH_URL is answered by the app just updated (HEALTH_URL)
//
// Every build goes to its own folder, builds/<commit>-<run>, and NEXT_DIST_DIR on the
// app says which one `next start` serves. So the files of the version on air
// are never touched while it runs, and going back is only pointing at the
// folder it was serving before — which `deploy` does by itself when the new
// version does not come up.

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const API = process.env.SQUARE_API || "https://api.squarecloud.app/v2";
const TOKEN = process.env.SQUARE_TOKEN;
const COMMIT = process.env.GITHUB_SHA;
// The run is in the name because the same commit is deployed again when only a
// variable changed, and that must not write over the folder on air.
const DIST = `builds/${[COMMIT, process.env.GITHUB_RUN_ID, process.env.GITHUB_RUN_ATTEMPT].filter(Boolean).join("-")}`;
const STAGE = process.env.STAGE_DIR || "/tmp/site";
const ZIP = `${STAGE}.zip`;
const MAX_ZIP_MB = 95; // Square refuses a file over 100 MB
const START_TIMEOUT_MS = Number(process.env.START_TIMEOUT_MS || 10 * 60_000);
const PUBLIC_TIMEOUT_MS = Number(process.env.PUBLIC_TIMEOUT_MS || 60_000);

// Of the running app, not of the build (or set by this script).
const NOT_FOR_BUILD = new Set([
  "PORT", "HOST", "NODE_ENV", "NODE_OPTIONS", "PATH", "HOME", "CIRCLE_NODE_TOTAL",
  "NEXT_DIST_DIR", "NEXT_PUBLIC_BUILD_COMMIT", "NEXT_PUBLIC_BUILD_NUMBER", "NEXT_PUBLIC_SOCKET_HOSTS",
]);
// Without these the build passes and the site comes up broken.
const REQUIRED = ["NEXT_PUBLIC_SIGNALING_URL", "UMAMI_URL"];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);
const warn = (m) => console.log(`::warning::${m}`);
class Fail extends Error {}

async function square(method, route, body, { tries = 3, timeout = 60_000, app = process.env.APP_ID } = {}) {
  for (let attempt = 1; ; attempt++) {
    let status = 0, json = null;
    try {
      const isForm = body instanceof FormData;
      const res = await fetch(`${API}/apps${app ? `/${app}` : ""}${route}`, {
        method,
        headers: { Authorization: TOKEN, ...(body && !isForm ? { "Content-Type": "application/json" } : {}) },
        body: isForm ? body : body && JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
      });
      status = res.status;
      json = await res.json().catch(() => null);
      if (res.ok && json?.status === "success") return json.response;
    } catch (err) {
      json = { code: err.name };
    }
    const again = status === 0 || status === 429 || status >= 500 || json?.code === "ENV_BUSY";
    if (again && attempt < tries) {
      await sleep(5_000 * attempt);
      continue;
    }
    // Only the code: the response of /envs holds every value.
    const err = new Fail(`Square recusou ${method} ${route.split("?")[0]}: HTTP ${status} ${json?.code ?? ""}`);
    err.status = status;
    throw err;
  }
}

/** Square stores a value with special characters inside quotes and returns it that way. */
export function unquote(value) {
  const v = String(value);
  if (v.length >= 2 && v[0] === "'" && v.at(-1) === "'") return v.slice(1, -1).replaceAll(`'\\''`, "'");
  if (v.length >= 2 && v[0] === '"' && v.at(-1) === '"') return v.slice(1, -1).replaceAll('\\"', '"');
  return v;
}

async function readEnvs(appId) {
  process.env.APP_ID = appId;
  const raw = (await square("GET", "/envs")) ?? {};
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, unquote(v)]));
}

// ---------------------------------------------------------------- build

async function build() {
  const one = await readEnvs(process.env.APP_ID_1);
  const two = await readEnvs(process.env.APP_ID_2);
  // The log of a public repository is public. What starts with NEXT_PUBLIC_
  // ends up in the browser anyway.
  for (const [k, v] of [...Object.entries(one), ...Object.entries(two)]) {
    if (!k.startsWith("NEXT_PUBLIC_") && v.length >= 6) {
      for (const line of v.split("\n")) if (line.trim().length >= 6) log(`::add-mask::${line.trim()}`);
    }
  }

  const missing = REQUIRED.filter((k) => !one[k]?.trim());
  if (missing.length) {
    throw new Fail(`Variáveis que faltam na APP 1 (ou a chave da Square não tem a permissão envs:read): ${missing.join(", ")}`);
  }
  const names = new Set([...Object.keys(one), ...Object.keys(two)].filter((k) => !NOT_FOR_BUILD.has(k)));
  const different = [...names].filter((k) => one[k] !== two[k]);
  if (different.length) warn(`Variáveis diferentes entre as duas apps (vale a da APP 1): ${different.join(", ")}`);

  const env = { ...process.env };
  for (const k of ["SQUARE_TOKEN", "APP_ID", "APP_ID_1", "APP_ID_2"]) delete env[k];
  for (const k of names) if (one[k] !== undefined) env[k] = one[k];
  Object.assign(env, {
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_DIST_DIR: DIST,
    NEXT_PUBLIC_BUILD_COMMIT: COMMIT,
    NEXT_PUBLIC_BUILD_NUMBER: buildNumber(),
    NEXT_PUBLIC_SOCKET_HOSTS: await socketHosts(one.NEXT_PUBLIC_SIGNALING_URL),
  });
  log(`Montando com ${names.size} variáveis lidas da Square.`);
  const run = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], { stdio: "inherit", env });
  if (run.status !== 0) throw new Fail("O build falhou. Nenhuma app foi tocada.");
}

/**
 * The addresses of the API's machines, for lib/signalingHosts.ts. Asked of the
 * API, which knows who is up; and of Square when it does not say. With no list
 * every socket would go to the shared domain, which refuses them past 10
 * thousand, so a build without one is not worth sending.
 */
async function socketHosts(signalingUrl) {
  const shared = new URL(signalingUrl).host;
  let hosts = [];
  for (let attempt = 1; attempt <= 3 && !hosts.length; attempt++) {
    if (attempt > 1) await sleep(3_000);
    try {
      const res = await fetch(`${process.env.API_ORIGIN || `https://${shared}`}/socket-hosts`, { signal: AbortSignal.timeout(10_000) });
      if (res.ok) hosts = (await res.json()).hosts ?? [];
    } catch { /* asked again, then of Square */ }
  }
  if (!hosts.length) {
    try {
      const { balancers } = await square("GET", "/load-balancers", undefined, { app: null });
      const domains = await square("GET", "/domains", undefined, { app: null });
      const ids = new Set(balancers.find((b) => b.hostname === shared)?.apps.map((a) => a.id));
      hosts = domains.filter((d) => d.type === "subdomain" && ids.has(d.app_id)).map((d) => d.hostname);
      warn("A API não disse os endereços das máquinas dela; usei os que a Square tem no domínio.");
    } catch (err) {
      warn(err.message);
    }
  }
  if (!hosts.length) throw new Fail(`Nem a API nem a Square disseram quais apps estão em ${shared}. Nenhuma app foi tocada.`);
  log(`Máquinas da API: ${hosts.join(", ")}`);
  return `${shared}=${hosts.join(",")}`;
}

const buildNumber = () => execFileSync("git", ["rev-list", "--count", "HEAD"]).toString().trim();

// ---------------------------------------------------------------- pack

function pack() {
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.rmSync(ZIP, { force: true });
  const out = path.join(STAGE, DIST);
  // cache is the compiler's, and node_modules is redone below.
  const leaveOut = new Set(["cache", "dev", "node_modules", "types", "diagnostics", "trace", "trace-build"]);
  for (const name of fs.readdirSync(DIST)) {
    if (!leaveOut.has(name)) fs.cpSync(path.join(DIST, name), path.join(out, name), { recursive: true });
  }

  // Turbopack leaves a link per package it does not bundle (sharp-<hash> →
  // node_modules/sharp). A link may not survive the trip, so each becomes a
  // tiny package that loads the real one, installed by Square.
  for (const [alias, real] of externals()) {
    const dir = path.join(out, "node_modules", alias);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: alias, main: "index.js" }));
    fs.writeFileSync(path.join(dir, "index.js"), `module.exports = require(${JSON.stringify(real)});\n`);
  }

  fs.cpSync("public", path.join(STAGE, "public"), { recursive: true });
  fs.copyFileSync("next.config.ts", path.join(STAGE, "next.config.ts"));
  // `build` does nothing there: the source on the app is old, and a start
  // command that still says "npm run build && npm start" must serve what was
  // sent, not compile that.
  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
  pkg.scripts.build = "node -e \"console.log('Site montado no GitHub, nada a compilar.')\"";
  fs.writeFileSync(path.join(STAGE, "package.json"), JSON.stringify(pkg, null, 2) + "\n");

  if (process.platform === "win32") {
    execFileSync("C:/Windows/System32/tar.exe", ["-a", "-cf", ZIP, "-C", STAGE, ...fs.readdirSync(STAGE)]);
  } else {
    execFileSync("zip", ["-qr", ZIP, "."], { cwd: STAGE, stdio: "inherit" });
  }
  const mb = fs.statSync(ZIP).size / 2 ** 20;
  log(`Pacote do site: ${mb.toFixed(1)} MB.`);
  if (mb > MAX_ZIP_MB) throw new Fail(`Pacote grande demais: ${mb.toFixed(1)} MB (a Square aceita até 100).`);
}

/** [name in the build, real package] of what the build left out of the bundle. */
function externals() {
  const dir = path.join(DIST, "node_modules");
  if (!fs.existsSync(dir)) return [];
  const names = fs.readdirSync(dir).flatMap((n) =>
    n.startsWith("@") ? fs.readdirSync(path.join(dir, n)).map((m) => `${n}/${m}`) : [n]);
  return names.map((alias) => {
    const real = JSON.parse(fs.readFileSync(path.join(dir, alias, "package.json"), "utf8")).name;
    return [alias, real];
  });
}

// ---------------------------------------------------------------- deploy

async function health(url = process.env.HEALTH_URL) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { "cache-control": "no-cache" } });
    if (res.status !== 200) return { why: `HTTP ${res.status}` };
    const body = await res.json();
    return body?.status === "ok" ? body : { why: "resposta sem status ok" };
  } catch (err) {
    return { why: err.name };
  }
}

/** Waits for `commit` in a process other than the one in `before`. */
async function waitUp(commit, before) {
  const end = Date.now() + START_TIMEOUT_MS;
  let said = "";
  while (Date.now() < end) {
    const h = await health();
    const restarted = !before?.startedAt || !h.startedAt || Math.abs(h.startedAt - before.startedAt) > 2_000;
    if (h.commit === commit && restarted) return true;
    const now = h.why ?? (h.commit === commit ? "ainda não reiniciou" : `commit ${String(h.commit).slice(0, 7)}`);
    if (now !== said) log(`  ${new Date().toISOString().slice(11, 19)} ${now}`);
    said = now;
    await sleep(3_000);
  }
  return false;
}

/** The home page and its scripts, from the app itself: /api/health answers even when these do not. */
async function pageWorks() {
  const origin = new URL(process.env.HEALTH_URL).origin;
  const get = (u) => fetch(u, { signal: AbortSignal.timeout(20_000) });
  try {
    const page = await get(`${origin}/`);
    const html = await page.text();
    const files = [...new Set([...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+\.(?:js|css)[^"]*)"/g)].map((m) => m[1].replaceAll("&amp;", "&")))];
    if (page.status !== 200 || !files.length) return `página inicial: HTTP ${page.status}, ${files.length} arquivos`;
    const codes = await Promise.all(files.map(async (f) => {
      const r = await get(origin + f);
      await r.arrayBuffer();
      return [f, r.status];
    }));
    const bad = codes.filter(([, s]) => s !== 200);
    if (bad.length) return `${bad.length} de ${files.length} arquivos da página inicial falharam, ex.: ${bad[0].join(" HTTP ")}`;
    log(`  página inicial e ${files.length} arquivos ok`);
    return null;
  } catch (err) {
    return `página inicial: ${err.name}`;
  }
}

async function restart() {
  // A 503 here may still have restarted it; waitUp tells.
  await square("POST", "/restart", undefined, { tries: 1 }).catch((err) => {
    if (err.status !== 503 && err.status !== 0) throw err;
    warn(err.message);
  });
}

async function listed(dir) {
  const items = await square("GET", `/files?path=${encodeURIComponent(dir)}`);
  return new Set((items ?? []).map((f) => f.name));
}

/** A start command that compiles by itself would build the old source left on the app. */
async function checkStartCommand() {
  for (const file of ["/squarecloud.app", "/squarecloud.config"]) {
    let content;
    try {
      const r = await square("GET", `/files/content?path=${encodeURIComponent(file)}&encoding=base64`, undefined, { tries: 1 });
      content = Buffer.from(r.data, "base64").toString("utf8");
    } catch { continue; }
    const start = /^\s*START\s*=(.*)$/m.exec(content)?.[1] ?? "";
    if (/next\s+build/.test(start)) throw new Fail("O comando de início da app roda `next build` direto. Troque para `npm install && npm run start` no painel.");
    return;
  }
  warn("Não consegui ler o comando de início da app.");
}

async function deploy() {
  const before = await health();
  const envs = await readEnvs(process.env.APP_ID);
  const back = {
    NEXT_DIST_DIR: envs.NEXT_DIST_DIR || ".next",
    NEXT_PUBLIC_BUILD_COMMIT: before.commit,
    NEXT_PUBLIC_BUILD_NUMBER: envs.NEXT_PUBLIC_BUILD_NUMBER || "0",
  };
  log(`No ar: ${before.commit ?? before.why}, pasta ${back.NEXT_DIST_DIR}`);
  await checkStartCommand();

  log("Enviando o site montado...");
  const form = new FormData();
  form.append("file", await fs.openAsBlob(ZIP), "site.zip");
  await square("POST", "/commit", form, { timeout: 5 * 60_000 });

  // Before anything restarts: a file left behind must not reach visitors.
  const top = await listed(`/${DIST}`);
  for (const name of ["BUILD_ID", "server", "static"]) {
    if (!top.has(name)) throw new Fail(`Faltou /${DIST}/${name} na app depois do envio. Nada foi reiniciado.`);
  }
  const wanted = externals().map(([alias]) => alias.split("/")[0]);
  if (wanted.length) {
    const there = await listed(`/${DIST}/node_modules`).catch(() => new Set());
    const lost = wanted.filter((n) => !there.has(n));
    if (lost.length) throw new Fail(`A Square descartou ${lost.join(", ")} do pacote. Nada foi reiniciado.`);
  }

  await square("POST", "/envs", {
    envs: { NEXT_DIST_DIR: DIST, NEXT_PUBLIC_BUILD_COMMIT: COMMIT, NEXT_PUBLIC_BUILD_NUMBER: buildNumber() },
  });
  const t0 = Date.now();
  let problem;
  try {
    await restart();
    log("Reiniciando, à espera da versão nova...");
    problem = (await waitUp(COMMIT, before)) ? await pageWorks() : "a versão nova não respondeu a tempo";
  } catch (err) {
    problem = err.message;
  }
  if (!problem) {
    log(`Pronta em ${Math.round((Date.now() - t0) / 1000)} s: ${COMMIT}`);
    await cleanUp(back.NEXT_DIST_DIR, before.commit);
    return;
  }

  if (!before.commit) throw new Fail(`${problem}. A app já não respondia antes, então não há versão para voltar.`);
  warn(`${problem}. Voltando para ${before.commit.slice(0, 7)}.`);
  await square("POST", "/envs", { envs: back });
  const failed = await health();
  await restart();
  const ok = await waitUp(before.commit, failed);
  throw new Fail(`${problem}. ${ok ? "A versão anterior voltou ao ar." : "A VERSÃO ANTERIOR TAMBÉM NÃO SUBIU: confira a app no painel."}`);
}

/** Old builds (all but this one and the one before) and files gone from public/. Never fails a deploy. */
async function cleanUp(previousDist, previousCommit) {
  const remove = async (p) => {
    try {
      await square("DELETE", "/files", { path: p });
      log(`Apagado ${p}`);
    } catch (err) {
      warn(`Não apaguei ${p}: ${err.message}`);
    }
  };
  const keep = new Set([DIST, previousDist]);
  const old = [...(await listed("/builds").catch(() => []))].map((n) => `builds/${n}`);
  for (const dir of old) if (/^builds\/[0-9a-f]{40}[-\d]*$/.test(dir) && !keep.has(dir)) await remove(`/${dir}`);
  try {
    const gone = execFileSync("git", ["diff", "--name-only", "--no-renames", "--diff-filter=D", "-z", previousCommit, COMMIT, "--", "public"], { stdio: ["ignore", "pipe", "ignore"] });
    for (const f of gone.toString().split("\0").filter(Boolean)) await remove(`/${f}`);
  } catch {
    warn("Commit anterior desconhecido: não conferi arquivos apagados de public/.");
  }
}

// The two apps share the domain. If it does not reach the one just updated,
// restarting the other takes the site down (27/12/2026: 90 s of 503).
async function waitPublic() {
  // By its start time, not only the commit: both apps have the same commit when
  // only a variable changed.
  const updated = await health();
  const end = Date.now() + PUBLIC_TIMEOUT_MS;
  let last;
  while (Date.now() < end) {
    last = await health(process.env.PUBLIC_HEALTH_URL);
    if (last.commit === COMMIT && last.startedAt === updated.startedAt) return log("O endereço público já chega na versão nova.");
    await sleep(1_000);
  }
  throw new Fail(`O endereço público não chega na app atualizada (última resposta: ${last?.commit ?? last?.why}). Confira o domínio dela no painel. A outra app não foi tocada.`);
}

const commands = { build, pack, deploy, "wait-public": waitPublic };
try {
  if (!/^[0-9a-f]{40}$/.test(COMMIT ?? "")) throw new Fail("GITHUB_SHA ausente.");
  await commands[process.argv[2]]();
} catch (err) {
  console.log(`::error::${err instanceof Fail ? err.message : err.stack}`);
  process.exit(1);
}
