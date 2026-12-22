// node --import ./lib/ts-resolve.mjs --experimental-strip-types lib/pulseStreams.test.mts
//
// What the desktop app reads to know which programs are playing on Linux. When
// this comes out empty by mistake, a screen share goes out silent and nobody is
// told, so the cases here are the outputs that did that.
import assert from "node:assert/strict";
import { parsePulseJson, parsePulseText } from "../electron/pulseStreams";

const JSON_OUTPUT = `[{"index":7,"state":"RUNNING","balance":0.00,"properties":{"application.name":"Spotify","application.process.id":"4242","application.process.binary":"spotify"}},{"index":9,"balance":0.00,"properties":{}}]`;

assert.deepEqual(parsePulseJson(JSON_OUTPUT), [
  {
    index: 7,
    properties: {
      "application.name": "Spotify",
      "application.process.id": "4242",
      "application.process.binary": "spotify",
    },
  },
  { index: 9, properties: {} },
]);

// PulseAudio 15 on a system in Portuguese: not JSON, and it has to be told apart
// from an empty list.
assert.equal(parsePulseJson(JSON_OUTPUT.replaceAll("0.00", "0,00")), null);
assert.equal(parsePulseJson(""), null);
assert.equal(parsePulseJson("{}"), null);
assert.deepEqual(parsePulseJson("[]"), []);
assert.deepEqual(parsePulseJson(`[null,{"index":-1},{"index":"3"},{"index":4}]`), [{ index: 4, properties: {} }]);

// The text listing, for PulseAudio before 15.
const TEXT_OUTPUT = [
  "Sink Input #12",
  "\tDriver: protocol-native.c",
  "\tMute: no",
  "\tProperties:",
  '\t\tmedia.name = "A song = with \\"quotes\\""',
  '\t\tapplication.name = "Firefox"',
  '\t\tapplication.process.binary = "firefox"',
  "",
  "Sink Input #15",
  "\tProperties:",
  '\t\tapplication.process.id = "99"',
  "",
].join("\n");

const streams = parsePulseText(TEXT_OUTPUT);
assert.deepEqual(
  streams.map((stream) => stream.index),
  [12, 15]
);
assert.equal(streams[0].properties["application.process.binary"], "firefox");
assert.equal(streams[0].properties["application.name"], "Firefox");
assert.equal(streams[1].properties["application.process.id"], "99");
assert.deepEqual(parsePulseText(""), []);

console.log("pulseStreams: ok");
