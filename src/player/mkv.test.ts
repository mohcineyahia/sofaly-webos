import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { expect, test } from "vitest";
import {
  assText,
  readMkvBlock,
  readMkvHead,
  readMkvIndex,
  unpackText,
} from "./mkv";
import { ASS_FR, block, el, line, mkvFile, track } from "./mkv-fixture";

const HEAD = { subtitles: [], base: 100, end: 10_000, unit: 0.001 };

test("a file written by FFmpeg: track, index and every line are found", async () => {
  const file = readFileSync("public/media/player/reference.mkv");
  const head = readMkvHead(file.subarray(0, 4096))!;
  expect(head.end).toBe(file.length);
  const position = head.subtitles.findIndex(({ codec }) => codec === "SRT");
  const { number, packing } = head.subtitles[position];
  expect(packing).toEqual({ kind: "none" });
  const blocks = readMkvIndex(file.subarray(head.indexAt), head, number)!;
  expect(blocks.length).toBeGreaterThan(10);
  for (const { at } of blocks) {
    const frame = readMkvBlock(file.subarray(at, at + 8192), number);
    if (!frame || frame === "long") throw new Error("block not found");
    expect(frame.duration).toBeGreaterThan(0);
    expect(await unpackText(frame.data, packing!)).not.toBe("");
  }
});

test("the head keeps subtitle tracks in file order and follows the announced index", () => {
  const file = mkvFile([{ start: 3, text: "a" }]);
  const head = readMkvHead(file)!;
  expect(head).toMatchObject({
    subtitles: [
      { number: 1, codec: "SRT", language: "eng" },
      { number: 2, codec: "ASS", language: "fre" },
    ],
    end: file.length,
    unit: 0.001,
  });
  const [found] = readMkvIndex(file.subarray(head.indexAt), head, ASS_FR)!;
  expect(found.start).toBe(3);
  expect(readMkvBlock(file.subarray(found.at), ASS_FR)).toMatchObject({
    duration: 2000,
  });
  expect(readMkvIndex(file.subarray(head.indexAt), head, 1)).toEqual([]);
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

  expect(encoded(el(0x6240, el(0x5033, 1)))).toBeNull();
  expect(encoded(el(0x6240, el(0x5034, el(0x4254, 1))))).toBeNull();
  expect(encoded(el(0x6240), el(0x6240))).toBeNull();
});

test("the index is sorted, uses the file's own time unit and rejects unusable entries", () => {
  const point = (time: number, ...place: Uint8Array[]) =>
    el(0xbb, el(0xb3, time), el(0xb7, el(0xf7, 5), ...place));
  const at = (cluster: number, inside: number) => [
    el(0xf1, cluster),
    el(0xf0, inside),
  ];
  const cues = el(
    0x1c53bb6b,
    point(40, ...at(500, 7)),
    point(20, ...at(200, 9), el(0xb2, 30)),
    point(20, ...at(200, 9), el(0xb2, 30)),
  );
  expect(readMkvIndex(cues, { ...HEAD, unit: 0.1 }, 5)).toEqual([
    { at: 309, start: 2, duration: 3 },
    { at: 607, start: 4, duration: undefined },
  ]);
  expect(readMkvIndex(cues.subarray(0, -1), HEAD, 5)).toBeNull();
  const vague = el(0x1c53bb6b, point(20, el(0xf1, 200)));
  expect(readMkvIndex(vague, HEAD, 5)).toBeNull();
  expect(readMkvIndex(vague, HEAD, 1)).toEqual([]);
});

test("a block is recognised after an unknown header length, and only when it is exact", () => {
  const good = block(2, "text", 1500);
  for (const header of [0, 5, 12, 18])
    expect(
      readMkvBlock(Buffer.concat([new Uint8Array(header), good]), 2),
    ).toEqual({ data: Buffer.from("text"), duration: 1500 });
  expect(readMkvBlock(block(2, "text"), 2)).toMatchObject({
    duration: undefined,
  });
  expect(readMkvBlock(good, 3)).toBeNull();
  expect(readMkvBlock(new Uint8Array(100), 2)).toBeNull();
  expect(readMkvBlock(good.subarray(0, -1), 2)).toBe("long");
  const laced = Buffer.from(good);
  laced[laced.indexOf("text") - 1] = 0x02;
  expect(readMkvBlock(laced, 2)).toBeNull();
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
