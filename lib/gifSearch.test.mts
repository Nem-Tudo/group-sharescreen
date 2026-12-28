import assert from "node:assert/strict";
import { test } from "node:test";
import { parseKlipyResults } from "./gifSearch.ts";

const file = (name: string, width: number, height: number) => ({ url: `https://static.klipy.com/ii/a/${name}`, width, height, size: 1 });

test("takes the large WebP to send and the small one to preview", () => {
  const [gif] = parseKlipyResults({
    result: true,
    data: { data: [{ id: 8041071659142944, slug: "hello", title: "Hello", type: "gif", file: {
      hd: { gif: file("hd.gif", 498, 280), webp: file("hd.webp", 498, 280) },
      sm: { gif: file("sm.gif", 220, 124), webp: file("sm.webp", 220, 124) },
    } }] },
  });
  assert.deepEqual(gif, {
    id: "8041071659142944", title: "Hello",
    previewUrl: "https://static.klipy.com/ii/a/sm.webp",
    url: "https://static.klipy.com/ii/a/hd.webp", width: 498, height: 280,
  });
});

test("keeps the order, falls back to GIF and skips what has no file", () => {
  const results = parseKlipyResults({ data: { data: [
    { id: 1, file: { sm: { gif: file("one.gif", 220, 100) } } },
    { id: 2, title: "no file" },
    { id: 3, file: { md: { webp: file("three.webp", 300, 300) } } },
  ] } });
  assert.deepEqual(results.map((r) => [r.id, r.title, r.url.split("/").at(-1)]), [["1", "GIF", "one.gif"], ["3", "GIF", "three.webp"]]);
});

test("an answer in another shape is no result, not a crash", () => {
  for (const body of [null, {}, { result: false, errors: {} }, { data: [] }, { data: { data: "x" } }, { data: { data: [null] } }]) {
    assert.deepEqual(parseKlipyResults(body), []);
  }
});
