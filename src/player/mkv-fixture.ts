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
  /** Writes the text as SRT and WebVTT do, without the fields of an ASS event. */
  plain?: boolean;
  /** Bytes of video between the start of the cluster and this line. */
  video?: number;
  /** Seconds on screen, 2 unless stated; `null` when the file does not say. */
  lasts?: number | null;
  /** Whether the index names this line, and whether it gives its duration. */
  listed?: boolean | "with duration";
}

export const picture = (size: number) =>
  el(0xa3, new Uint8Array([0x83, 0, 0, 0x80]), new Uint8Array(size));

export const TEXT_FR = 2;
const TRACKS = [track(1, "S_HDMV/PGS", "eng"), track(2, "S_TEXT/ASS", "fre")];

/**
 * An MKV whose French lines, in ASS unless stated, are each in their own cluster, with the index last. `extra` goes
 * before the first cluster.
 */
export function mkvFile(
  lines: Line[],
  tracks = TRACKS,
  ...extra: Uint8Array[]
) {
  const position = Buffer.alloc(4);
  const seekHead = () =>
    el(0x114d9b74, el(0x4dbb, el(0x53ab, 0x1c53bb6b), el(0x53ac, position)));
  const before = [
    el(0x1549a966, el(0x2ad7b1, 1_000_000)),
    el(0x1654ae6b, ...tracks),
    ...extra,
  ];
  let at = Buffer.concat([seekHead(), ...before]).length;
  const clusters: Uint8Array[] = [];
  const points: Uint8Array[] = [];
  for (const {
    start,
    text,
    plain = false,
    video = 100,
    lasts = 2,
    listed = true,
  } of lines) {
    const ms = lasts === null ? undefined : lasts * 1000;
    const cluster = el(
      0x1f43b675,
      el(0xe7, start * 1000),
      picture(video),
      block(TEXT_FR, plain ? text : line(text), ms),
      picture(100),
    );
    const known = listed === "with duration" && ms ? [el(0xb2, ms)] : [];
    if (listed)
      points.push(
        el(
          0xbb,
          el(0xb3, start * 1000),
          el(0xb7, el(0xf7, TEXT_FR), el(0xf1, at), ...known),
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

/**
 * Serves a file by ranges, in pieces, at `rate` bytes per millisecond. `answer` may replace the
 * reply to a numbered request, and `cut` drops the one being sent, by an error or an early end.
 */
export function serveMkv(
  file: Uint8Array,
  answer: (
    request: number,
  ) => Promise<Response | undefined> | Response | undefined = () => undefined,
  rate = Infinity,
) {
  let sending: ReadableStreamDefaultController<Uint8Array> | undefined;
  const request = vi.fn(async (_url: string, init: RequestInit) => {
    const other = await answer(request.mock.calls.length);
    if (other) return other;
    const { Range } = init.headers as Record<string, string>;
    const [from, to] = Range.slice("bytes=".length).split("-").map(Number);
    const bytes = new Uint8Array(file.subarray(from, to ? to + 1 : undefined));
    let at = 0;
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        sending = stream;
        init.signal?.addEventListener("abort", () =>
          stream.error(new DOMException("aborted", "AbortError")),
        );
      },
      async pull(stream) {
        const piece = bytes.subarray(at, at + 50_000);
        if (rate < Infinity)
          await new Promise((done) => setTimeout(done, piece.length / rate));
        if (init.signal?.aborted || sending !== stream) return;
        if (piece.length) stream.enqueue(piece);
        at += piece.length;
        if (at >= bytes.length) stream.close();
      },
    });
    return new Response(body, { status: 206 });
  });
  vi.stubGlobal("fetch", request);
  return Object.assign(request, {
    cut(by: "error" | "end" = "error") {
      if (by === "end") sending?.close();
      else sending?.error(new TypeError("cut"));
      sending = undefined;
    },
  });
}
