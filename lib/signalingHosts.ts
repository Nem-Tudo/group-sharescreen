/**
 * Which of the API's machines a socket is opened on.
 *
 * The host caps open WebSockets at about 10 thousand per *domain*, not per
 * app: with the three API apps behind apigolive.nemtudo.me, new connections
 * were refused ("Too many open WebSocket connections for this domain") while
 * each app sat at a third of that. Each app's own address has a count of its
 * own, so sockets go straight to them. Plain HTTP stays on the shared domain,
 * where nothing is held open.
 *
 * Any machine serves any room, so which one a socket lands on never matters.
 * The next one is never the one just used: if that machine is restarting, the
 * retry already goes elsewhere.
 */
const SHARED_HOST = "apigolive.nemtudo.me";
const APP_HOSTS = [
  "golive-backend2.squareweb.app",
  "aid905720d104ceb3c6bdd3ac6.squareweb.app",
  "ai5ec2054f326da7cc9b404893.squareweb.app",
];
// A network that blocks the apps' addresses still gets in through the domain
// the site has always used, from this many failures in a row on.
const SHARED_AFTER_FAILURES = 3;

let lastHost: string | null = null;

/**
 * `configured` (the shared address) with its host swapped for one of the
 * apps'. Returned untouched when it is not the production domain, so local
 * and test setups keep their single server.
 *
 * @param failures attempts in a row that did not open, 0 for a first try
 */
export function pickSocketUrl(configured: string, failures = 0, random: () => number = Math.random): string {
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    return configured;
  }
  if (url.host !== SHARED_HOST) return configured;
  // Half the tries from there on, so a full shared domain cannot trap somebody
  // whose apps' addresses work again. Drawn rather than alternated: callers cap
  // their count, and a capped count would always give the same answer.
  if (failures >= SHARED_AFTER_FAILURES && random() < 0.5) return configured;
  const others = APP_HOSTS.filter((host) => host !== lastHost);
  lastHost = others[Math.min(others.length - 1, Math.floor(random() * others.length))];
  url.host = lastHost;
  return url.toString();
}
