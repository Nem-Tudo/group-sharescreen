import { getSignalingHttpBase } from "./roomsApi";
import { pickHttpUrl } from "./signalingHosts";

// For the few requests the page cannot open without. They go to the shared
// domain like all the others, where the host chooses the machine, and it goes
// on choosing one for a while after it has stopped: measured, a request then
// hangs for 20 to 35 seconds. So one that takes too long is asked again of
// another machine by its own address, and whichever answers first is it.
//
// Only for what may safely be asked twice. The account's token goes along, to
// the same addresses the sockets already register it on.

const PATIENCE_MS = 2_000;

/** Like fetch for a path of the API, asked of a second machine when the answer is late or the first one is down. */
export async function fetchAnyNode(path: string, init: RequestInit = {}): Promise<Response> {
  const configured = getSignalingHttpBase();
  const attempts: AbortController[] = [];
  const abortAll = () => attempts.forEach((attempt) => attempt.abort());
  const ask = (url: string) => {
    const attempt = new AbortController();
    attempts.push(attempt);
    if (init.signal?.aborted) attempt.abort();
    return fetch(url, { ...init, signal: attempt.signal }).then((res) => ({ res, attempt }));
  };
  init.signal?.addEventListener("abort", abortAll, { once: true });

  return new Promise<Response>((resolve, reject) => {
    let waiting = 1;
    let askedAgain = false;
    let settled = false;
    const settle = (attempt: AbortController | null, finish: () => void) => {
      settled = true;
      clearTimeout(timer);
      // The one that answered is left alone: its body is still to be read.
      for (const other of attempts) if (other !== attempt) other.abort();
      finish();
    };
    const askAgain = () => {
      if (askedAgain || settled || init.signal?.aborted) return;
      askedAgain = true;
      clearTimeout(timer);
      const url = pickHttpUrl(configured, path);
      if (!url) return;
      waiting++;
      follow(ask(url));
    };
    const follow = (answer: ReturnType<typeof ask>) => {
      answer.then(
        ({ res, attempt }) => {
          if (settled) return;
          waiting--;
          // A machine on its way up or down says nothing about what was asked.
          if (res.status >= 500) askAgain();
          if (res.status < 500 || waiting === 0) settle(attempt, () => resolve(res));
        },
        (err) => {
          if (settled) return;
          waiting--;
          askAgain();
          if (waiting === 0) settle(null, () => reject(err));
        }
      );
    };
    // Spread out, for the tabs a restart holds up not to ask again together.
    const timer = setTimeout(askAgain, PATIENCE_MS * (1 + Math.random() / 2));
    follow(ask(configured + path));
  });
}
