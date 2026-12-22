import assert from "node:assert/strict";
import { test } from "node:test";
import { answerToApply, setFastStart, startKbps, withStartBitrate } from "./fastStart";

const SDP = [
  "v=0",
  "o=- 1 2 IN IP4 127.0.0.1",
  "m=audio 9 UDP/TLS/RTP/SAVPF 111",
  "a=rtpmap:111 opus/48000/2",
  "a=fmtp:111 minptime=10;useinbandfec=1",
  "m=video 9 UDP/TLS/RTP/SAVPF 96 97 102 103 45",
  "a=rtpmap:96 VP8/90000",
  "a=rtcp-fb:96 nack pli",
  "a=rtpmap:97 rtx/90000",
  "a=fmtp:97 apt=96",
  "a=rtpmap:102 H264/90000",
  "a=fmtp:102 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f",
  "a=rtpmap:103 rtx/90000",
  "a=fmtp:103 apt=102",
  "a=rtpmap:45 AV1/90000",
  "a=fmtp:45 level-idx=5;profile=0;tier=0",
  "",
].join("\r\n");

const pc = () => ({}) as RTCPeerConnection;

test("every video codec gets it, and nothing else does", () => {
  const lines = withStartBitrate(SDP, 1200).split("\r\n");
  assert.ok(lines.includes("a=fmtp:96 x-google-start-bitrate=1200"));
  assert.ok(lines.includes("a=fmtp:45 level-idx=5;profile=0;tier=0;x-google-start-bitrate=1200"));
  assert.ok(lines.some((l) => l.startsWith("a=fmtp:102 ") && l.endsWith(";x-google-start-bitrate=1200")));
  assert.ok(lines.includes("a=fmtp:97 apt=96"));
  assert.ok(lines.includes("a=fmtp:103 apt=102"));
  assert.ok(lines.includes("a=fmtp:111 minptime=10;useinbandfec=1"));
  assert.equal(lines.length, SDP.split("\r\n").length + 1);
  assert.equal(lines[lines.length - 1], "");
});

test("asking twice changes nothing more", () => {
  const once = withStartBitrate(SDP, 1200);
  assert.equal(withStartBitrate(once, 1200), once);
});

test("an answer without video is left as it is", () => {
  const audio = SDP.slice(0, SDP.indexOf("m=video"));
  assert.equal(withStartBitrate(audio, 1200), audio);
});

test("what each viewer starts from shrinks with the room, down to the browser's own", () => {
  assert.equal(startKbps(0), 1200);
  assert.equal(startKbps(1), 1200);
  assert.equal(startKbps(4), 1200);
  assert.equal(startKbps(10), 500);
  assert.equal(startKbps(20), null);
});

test("a connection keeps the number it started with, whatever the room or the experiment do", () => {
  const answer = { type: "answer" as const, sdp: SDP };
  const first = pc();
  assert.equal(answerToApply(first, answer, 1), answer);
  setFastStart(true);
  assert.equal(answerToApply(first, answer, 1), answer);
  const second = pc();
  assert.match(answerToApply(second, answer, 1).sdp!, /start-bitrate=1200/);
  assert.match(answerToApply(second, answer, 10).sdp!, /start-bitrate=1200/);
  setFastStart(false);
  assert.match(answerToApply(second, answer, 10).sdp!, /start-bitrate=1200/);
});
