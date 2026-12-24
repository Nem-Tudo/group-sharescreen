// node --import ./lib/ts-resolve.mjs --experimental-strip-types lib/videoH264.test.mts
//
// Experiment sq-video-h264 (see lib/videoH264), through the controller: which codec a share ends
// up in for what is on the screen, the link it has and the profile it was given.

import assert from "node:assert/strict";
import { test } from "node:test";

// The controller reads the clock itself; this one only moves when told to.
let clock = 1_700_000_000_000;
Date.now = () => clock;

const { PeerQualityRegistry } = await import("./peerQualityController.ts");
const { setClassicSend } = await import("./classicSend.ts");
const { setOffCardCap } = await import("./offCardCap.ts");
const { setSteadyCodec } = await import("./sharpPace.ts");
const { setVideoH264 } = await import("./videoH264.ts");
type SenderSample = import("./mediaStats.ts").SenderSample;
type Encoding = RTCRtpEncodingParameters & { codec?: RTCRtpCodec };
type Params = { encodings: Encoding[]; codecs?: RTCRtpCodec[] };

const AV1 = { mimeType: "video/AV1", clockRate: 90000 };
const H264 = { mimeType: "video/H264", clockRate: 90000, sdpFmtpLine: "packetization-mode=1;profile-level-id=42e01f" };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

setClassicSend(false);
Object.defineProperty(globalThis.navigator, "hardwareConcurrency", { value: 16, configurable: true });

let runs = 0;
async function share(profile: "balanced" | "text", kbps: number) {
  const registry = new PeerQualityRegistry(`video${(runs += 1)}`);
  registry.setDegradation(profile);
  const params: { now: Params } = { now: { encodings: [{}] } };
  const track = { contentHint: "motion", kind: "video" };
  const sender = {
    getParameters: () => JSON.parse(JSON.stringify(params.now)),
    setParameters: async (next: Params) => {
      params.now = next;
    },
    track,
  } as unknown as RTCRtpSender;
  const listeners = new Set<() => void>();
  const pc = {
    connectionState: "new",
    iceConnectionState: "new",
    signalingState: "stable",
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f),
  } as unknown as RTCPeerConnection;
  const controller = registry.add("viewer", pc, sender, "1080p30", 1920, 1080, true);
  params.now.codecs = [H264, AV1];
  listeners.forEach((f) => f());
  await tick();
  const codec = () => params.now.encodings[0].codec?.mimeType.slice(6);
  return {
    codec,
    end: () => registry.clear(),
    /** `seconds` of a capture delivering `fps` that takes `needs` kbps, a sample every 2 s. */
    async show(fps: number, seconds: number, needs = 5800) {
      let changes = 0;
      for (let t = 0; t < seconds; t += 2) {
        clock += 2000;
        const before = codec();
        const sample: SenderSample = {
          peerId: "viewer",
          fractionLost: 0,
          rtt: 0.02,
          // Camera mode spends what it is given on a page too, while PictureWatch tries it.
          outgoingKbps: Math.min(kbps, before === "AV1" && track.contentHint === "motion" ? Math.max(needs, 2400) : needs),
          framesPerSecond: fps,
          sourceFps: fps,
          qualityLimitationReason: "none",
          frameWidth: 1920,
          frameHeight: 1080,
          encodeMs: 8,
          // Neither of the encoder's modes better than the other, as with one viewer of a game.
          qp: 110,
          codec: before,
          targetKbps: 5000,
          availableKbps: kbps,
        };
        controller.onSample(sample);
        // What the stats pump does after every round: deciding who goes in what.
        setOffCardCap(true);
        setOffCardCap(false);
        await tick();
        if (codec() !== before) changes += 1;
      }
      return changes;
    },
  };
}

for (const steady of [false, true]) {
  const name = steady ? "com sq-steady-codec" : "sem sq-steady-codec";
  const setup = (on: boolean) => {
    setVideoH264(on);
    setSteadyCodec(steady);
  };

  test(`a moving picture leaves AV1 within 14 s, once, and only in the experiment (${name})`, async () => {
    for (const on of [false, true]) {
      setup(on);
      const s = await share("balanced", 12_000);
      assert.equal(s.codec(), "AV1");
      const changes = await s.show(30, 14);
      assert.equal(s.codec(), on ? "H264" : "AV1");
      assert.equal(await s.show(30, 300), 0);
      assert.equal(changes, on ? 1 : 0);
      s.end();
    }
  });

  test(`a page stays in AV1 (${name})`, async () => {
    setup(true);
    const s = await share("balanced", 12_000);
    assert.equal(await s.show(5, 120), 0);
    assert.equal(await s.show(30, 120, 300), 0, "um elemento animado não faz da página um vídeo");
    // Read off the lab: text scrolled 3 s in every 5.
    for (let i = 0; i < 10; i += 1)
      for (const kbps of [1878, 2026, 1474, 2315, 1186, 3070, 8172, 2843, 2059])
        assert.equal(await s.show(30, 2, kbps), 0, "rolar com pausas também não");
    assert.equal(s.codec(), "AV1");
    s.end();
  });

  test(`back on a page it goes back to AV1, but not for a moment's pause (${name})`, async () => {
    setup(true);
    const s = await share("balanced", 12_000);
    await s.show(30, 60);
    assert.equal(s.codec(), "H264");
    await s.show(3, 6);
    await s.show(30, 60);
    assert.equal(s.codec(), "H264", "6 s parado não é uma página");
    await s.show(3, 24, 100);
    assert.equal(s.codec(), "AV1");
    await s.show(30, 60);
    assert.equal(s.codec(), "H264");
    await s.show(30, 24, 300);
    assert.equal(s.codec(), "AV1", "uma página com um elemento animado é uma página");
    s.end();
  });

  test(`a short link keeps AV1, and so does "text" (${name})`, async () => {
    setup(true);
    for (const [profile, kbps] of [["balanced", 3000], ["text", 12_000]] as const) {
      const s = await share(profile, kbps);
      await s.show(30, 120);
      assert.equal(s.codec(), "AV1", `${profile} em ${kbps} kbps`);
      s.end();
    }
  });
}
