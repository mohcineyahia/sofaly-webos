import { vi } from "vitest";

/** Writes one element: id, 4-byte size, payload. Numbers use as few bytes as possible. */
export function el(id: number, ...payload: (Uint8Array | number | string)[]) {
  const hex = (value: number) => {
    const text = value.toString(16);
    return Buffer.from(
      text.padStart(text.length + (text.length % 2), "0"),
      "hex",
    );
  };
  const body = Buffer.concat(
    payload.map((part) =>
      typeof part === "number"
        ? hex(part)
        : typeof part === "string"
          ? Buffer.from(part)
          : part,
    ),
  );
  const size = Buffer.alloc(4);
  size.writeUInt32BE(0x10000000 + body.length);
  return Buffer.concat([hex(id), size, body]);
}

export const track = (
  number: number,
  codec: string,
  language: string,
  ...more: Uint8Array[]
) =>
  el(
    0xae,
    el(0xd7, number),
    el(0x83, 0x11),
    el(0x86, codec),
    el(0x22b59c, language),
    ...more,
  );

/** A text block for track `number`; `ms` is its duration, when it states one. */
export const block = (number: number, text: Uint8Array | string, ms?: number) =>
  el(
    0xa0,
    el(0xa1, new Uint8Array([0x80 + number, 0, 0, 0]), text),
    ...(ms === undefined ? [] : [el(0x9b, ms)]),
  );

export const line = (text: string) => `1,0,Default,,0,0,0,,${text}`;

export interface Line {
  start: number;
  text: string;
  /** Bytes of video between the start of the cluster and this line. */
  video?: number;
}

export const ASS_FR = 2;
const TRACKS = [track(1, "S_TEXT/UTF8", "eng"), track(2, "S_TEXT/ASS", "fre")];

/** An MKV whose French ASS lines last 2 s, each in its own cluster, with the index last. */
export function mkvFile(lines: Line[], tracks = TRACKS) {
  const position = Buffer.alloc(4);
  const seekHead = () =>
    el(0x114d9b74, el(0x4dbb, el(0x53ab, 0x1c53bb6b), el(0x53ac, position)));
  const before = [
    el(0x1549a966, el(0x2ad7b1, 1_000_000)),
    el(0x1654ae6b, ...tracks),
  ];
  let at = Buffer.concat([seekHead(), ...before]).length;
  const clusters: Uint8Array[] = [];
  const points: Uint8Array[] = [];
  for (const { start, text, video = 100 } of lines) {
    const picture = el(0xa3, new Uint8Array(video));
    const cluster = el(
      0x1f43b675,
      picture,
      block(ASS_FR, line(text), 2000),
      el(0xa3, new Uint8Array(100)),
    );
    points.push(
      el(
        0xbb,
        el(0xb3, start * 1000),
        el(0xb7, el(0xf7, ASS_FR), el(0xf1, at), el(0xf0, picture.length)),
      ),
    );
    clusters.push(cluster);
    at += cluster.length;
  }
  position.writeUInt32BE(at);
  return Buffer.concat([
    el(0x1a45dfa3),
    el(
      0x18538067,
      seekHead(),
      ...before,
      ...clusters,
      el(0x1c53bb6b, ...points),
    ),
  ]);
}

/** Serves a file by ranges; `answer` may replace the reply to a numbered request. */
export function serveMkv(
  file: Uint8Array,
  answer: (
    request: number,
  ) => Promise<Response | undefined> | Response | undefined = () => undefined,
) {
  const request = vi.fn(async (_url: string, init: RequestInit) => {
    const other = await answer(request.mock.calls.length);
    if (other) return other;
    const { Range } = init.headers as Record<string, string>;
    const [from, to] = Range.slice("bytes=".length).split("-").map(Number);
    return new Response(new Uint8Array(file.subarray(from, to + 1)), {
      status: 206,
    });
  });
  vi.stubGlobal("fetch", request);
  return request;
}
