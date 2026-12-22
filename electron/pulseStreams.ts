// Reading what `pactl` says is playing on Linux. Pure text in, plain data out,
// so it can be tested without a sound server (lib/pulseStreams.test.mts).
//
// Two formats, because no single one works everywhere:
//
//   - `pactl -f json`, from PulseAudio 15 on. Up to 15.x it writes numbers with
//     the locale's decimal separator, so on a system in Portuguese the output
//     has `"balance":0,00` in it and is not JSON (Ubuntu 22.04 and Mint 21).
//     Reading it failed, the failure read as "nothing is playing", and the
//     share went out silent. systemAudio.ts now runs pactl with LC_ALL=C.
//   - the ordinary text listing, for older versions, which do not know -f.

/** One playback stream ("sink input"), with the properties its client set. */
export interface PulseStream {
  index: number;
  properties: Record<string, string>;
}

/** The streams in `pactl -f json list sink-inputs`, or null when it is not that. */
export function parsePulseJson(stdout: string): PulseStream[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const streams: PulseStream[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const { index, properties } = entry as { index?: unknown; properties?: unknown };
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0) continue;
    const props: Record<string, string> = {};
    if (properties && typeof properties === "object") {
      for (const [key, value] of Object.entries(properties)) props[key] = String(value);
    }
    streams.push({ index, properties: props });
  }
  return streams;
}

/** The same out of `pactl list sink-inputs`, run with LC_ALL=C. */
export function parsePulseText(stdout: string): PulseStream[] {
  const streams: PulseStream[] = [];
  let current: PulseStream | null = null;
  for (const line of stdout.split("\n")) {
    const header = /^Sink Input #(\d+)\s*$/.exec(line);
    if (header) {
      current = { index: Number(header[1]), properties: {} };
      streams.push(current);
      continue;
    }
    const property = /^\s+([a-zA-Z0-9_.-]+) = "(.*)"\s*$/.exec(line);
    if (current && property) current.properties[property[1]] = property[2];
  }
  return streams;
}
