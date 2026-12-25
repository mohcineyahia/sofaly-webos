import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { expect, test } from "vitest";
import { assText, readMkvHead, readMkvIndex, scanMkv, unpackText } from "./mkv";
import {
  TEXT_FR,
  block,
  el,
  line,
  mkvFile,
  picture,
  track,
} from "./mkv-fixture";

const HEAD = { subtitles: [], base: 100, end: 10_000, body: 100, unit: 0.001 };

/** Every line found in `bytes` when they arrive `size` at a time; `null` when refused. */
function scan(bytes: Uint8Array, number: number, size = bytes.length) {
  const scanner = scanMkv(HEAD, number);
  const lines = [];
  for (let at = 0; at < bytes.length; at += size) {
    const found = scanner.push(bytes.subarray(at, at + size));
    if (!found) return null;
    for (const { data, ...rest } of found)
      lines.push({ ...rest, text: Buffer.from(data).toString() });
  }
  return { lines, long: scanner.long, settled: scanner.settled };
}
const cluster = (...content: Uint8Array[]) =>
  el(0x1f43b675, el(0xe7, 5000), ...content);

test("a file written by FFmpeg: track, index and every line are found", async () => {
  const file = readFileSync("public/media/player/reference.mkv");
  const head = readMkvHead(file.subarray(0, 4096))!;
  expect(head.end).toBe(file.length);
  const position = head.subtitles.findIndex(({ codec }) => codec === "SRT");
  const { number, packing } = head.subtitles[position];
  expect(packing).toEqual({ kind: "none" });
  const index = readMkvIndex(file.subarray(head.indexAt), head, number)!;
  expect(index.lines.length).toBeGreaterThan(10);
  const [{ at }] = index.clusters;
  for (const size of [1, 7, 4096, file.length]) {
    const { lines, settled } = scan(
      file.subarray(at, head.indexAt),
      number,
      size,
    )!;
    expect(settled).toBe(true);
    expect(lines.map(({ start }) => start)).toEqual(
      index.lines.map(({ start }) => start),
    );
    for (const { duration, text } of lines) {
      expect(duration).toBeGreaterThan(0);
      expect(text).not.toBe("");
    }
  }
});

test("the head keeps subtitle tracks in file order and follows the announced index", () => {
  const file = mkvFile([{ start: 3, text: "a" }]);
  const head = readMkvHead(file)!;
  expect(head).toMatchObject({
    subtitles: [
      { number: 1, codec: "PGS", language: "eng" },
      { number: 2, codec: "ASS", language: "fre" },
    ],
    end: file.length,
    unit: 0.001,
  });
  const index = readMkvIndex(file.subarray(head.indexAt), head, TEXT_FR)!;
  expect(index.lines).toEqual([{ start: 3, duration: undefined }]);
  const [{ at, start }] = index.clusters;
  expect(start).toBe(3);
  expect(scan(file.subarray(at, head.indexAt), TEXT_FR)).toEqual({
    lines: [{ start: 3, duration: 2, text: line("a") }],
    long: 0,
    settled: true,
  });
  // The other track shares the clusters, and has no line of its own.
  expect(readMkvIndex(file.subarray(head.indexAt), head, 1)).toEqual({
    clusters: index.clusters,
    lines: [],
  });
});

test("anything but a complete track list is refused", () => {
  const file = mkvFile([{ start: 3, text: "a" }]);
  expect(readMkvHead(Buffer.from("\0\0\0\x18ftypmp42"))).toBeNull();
  expect(readMkvHead(new Uint8Array())).toBeNull();
  expect(readMkvHead(file.subarray(0, 80))).toBeNull();
});

const encoded = (...encoding: Uint8Array[]) => {
  const tracks = track(1, "S_TEXT/ASS", "fre", el(0x6d80, ...encoding));
  return readMkvHead(mkvFile([], [tracks]))!.subtitles[0].packing;
};

test("text stored with zlib or a shared prefix is restored, encryption is not attempted", async () => {
  const text = line("Déjà vu");
  const zlib = encoded(el(0x6240, el(0x5034)))!;
  expect(zlib).toEqual({ kind: "zlib" });
  expect(await unpackText(deflateSync(text), zlib)).toBe(text);

  const prefix = encoded(
    el(0x6240, el(0x5034, el(0x4254, 3), el(0x4255, "1,0,"))),
  )!;
  expect(await unpackText(Buffer.from(text.slice(4)), prefix)).toBe(text);

  // A few KiB may hold far more: the size limit applies to what comes out.
  const most = "é".repeat(32 * 1024);
  expect(await unpackText(deflateSync(most), zlib)).toBe(most);
  expect(await unpackText(deflateSync(`${most}.`), zlib)).toBeNull();
  const bomb = deflateSync(Buffer.alloc(32 * 1024 * 1024));
  expect(bomb.length).toBeLessThan(64 * 1024);
  expect(await unpackText(bomb, zlib)).toBeNull();
  await expect(
    unpackText(deflateSync(text).subarray(0, -6), zlib),
  ).rejects.toThrow();

  expect(encoded(el(0x6240, el(0x5033, 1)))).toBeNull();
  expect(encoded(el(0x6240, el(0x5034, el(0x4254, 1))))).toBeNull();
  expect(encoded(el(0x6240), el(0x6240))).toBeNull();
});

test("the index lists clusters in file order, with every track's earliest moment", () => {
  const point = (time: number, number: number, ...place: Uint8Array[]) =>
    el(0xbb, el(0xb3, time), el(0xb7, el(0xf7, number), ...place));
  const cues = el(
    0x1c53bb6b,
    point(40, 5, el(0xf1, 500)),
    point(20, 5, el(0xf1, 200), el(0xb2, 30)),
    point(10, 1, el(0xf1, 200)),
    // Written after a cluster that starts later.
    point(35, 5, el(0xf1, 700)),
    point(50, 5),
  );
  expect(readMkvIndex(cues, { ...HEAD, unit: 0.1 }, 5)).toEqual({
    clusters: [
      { at: 300, start: 1 },
      { at: 600, start: 3.5 },
      { at: 800, start: 3.5 },
    ],
    lines: [
      { start: 2, duration: 3 },
      { start: 3.5, duration: undefined },
      { start: 4, duration: undefined },
    ],
  });
  expect(readMkvIndex(cues.subarray(0, -1), HEAD, 5)).toBeNull();
});

test("lines are found among video, whatever the pieces and the order of their fields", () => {
  const text = (number: number, words: string) =>
    el(0xa1, new Uint8Array([0x80 + number, 0xff, 0x38, 0]), words);
  const bytes = Buffer.concat([
    cluster(
      picture(300),
      block(1, "other", 700),
      block(2, "one", 1500),
      el(0xa0, el(0x9b, 900), text(2, "two")),
      el(0xa0, el(0x9b, 900), text(1, "other")),
      el(0xec, new Uint8Array(40)),
    ),
    cluster(
      el(0xa0, el(0xa1, new Uint8Array(70_000).fill(0x83))),
      el(0xa3, new Uint8Array([0x82, 0, 5, 0]), "three"),
      block(2, new Uint8Array(70_000), 10),
      picture(90_000),
    ),
  ]);
  for (const size of [1, 13, 1000, bytes.length])
    expect(scan(bytes, 2, size)).toEqual({
      lines: [
        { start: 5, duration: 1.5, text: "one" },
        { start: 4.8, duration: 0.9, text: "two" },
        { start: 5.005, duration: undefined, text: "three" },
      ],
      long: 1,
      settled: true,
    });
  expect(scan(bytes.subarray(0, -1), 2)).toMatchObject({ settled: false });
});

test("bytes that are not the expected layout are refused", () => {
  const good = block(2, "text", 1500);
  const laced = Buffer.from(good);
  laced[laced.indexOf("text") - 1] = 0x02;
  expect(scan(cluster(laced), 2)).toBeNull();
  // The same block belongs to another track: it is passed over.
  expect(scan(cluster(laced), 1)).toMatchObject({ lines: [] });
  expect(scan(good, 2)).toBeNull();
  expect(scan(cluster(el(0x4286, "?")), 2)).toBeNull();
  expect(scan(new Uint8Array(100), 2)).toBeNull();
  expect(scan(el(0x1f43b675, good), 2)).toBeNull();
});

test.each([
  ["plain words, with commas", "Oui, non, peut-être.", "Oui, non, peut-être."],
  [
    "styles and positions",
    "{\\an8\\pos(10,20)}Haut {\\i1}ici{\\i0}",
    "Haut ici",
  ],
  ["forced line breaks", "Un\\N{\\i1}Deux \\N\\N Trois", "Un\nDeux\nTrois"],
  ["soft breaks and hard spaces", "Un\\ndeux\\htrois", "Un deux\u00a0trois"],
  ["drawings", "{\\p1}m 0 0 l 10 10{\\p0}Texte", "Texte"],
  ["a drawing alone", "{\\an7\\p4\\bord0}m 0 0 l 10 10", ""],
  ["tags that only look like drawings", "{\\pos(1,2)\\pbo3}Texte", "Texte"],
  ["comments", "{note} Texte", "Texte"],
  ["an unclosed brace", "a { b", "a { b"],
])("ASS text keeps only words: %s", (_, text, expected) => {
  expect(assText(line(text))).toBe(expected);
});

test("an ASS event without its fields gives no text", () => {
  expect(assText("not an event")).toBe("");
});
