import { languageOf } from "./tracks";

/*
 * M4.1 feasibility test (docs/TV_CAPABILITIES.md): could Sofaly read the MKV text track itself?
 * The account may allow a single connection, so each exported call sends one ranged request and
 * never retries. Answers come from a closed vocabulary: no address, title, identifier or
 * subtitle text can reach the screen.
 */

const HEAD_BYTES = 512 * 1024;
const INDEX_BYTES = 2 * 1024 * 1024;
const SHORT_BYTES = 64 * 1024;
const REQUEST_TIMEOUT_MS = 15_000;

const ID = {
  EBML: 0x1a45dfa3,
  SEGMENT: 0x18538067,
  SEEK_HEAD: 0x114d9b74,
  SEEK: 0x4dbb,
  SEEK_ID: 0x53ab,
  SEEK_POSITION: 0x53ac,
  TRACKS: 0x1654ae6b,
  TRACK_ENTRY: 0xae,
  TRACK_NUMBER: 0xd7,
  TRACK_TYPE: 0x83,
  CODEC_ID: 0x86,
  LANGUAGE: 0x22b59c,
  LANGUAGE_BCP47: 0x22b59d,
  CLUSTER: 0x1f43b675,
  CUES: 0x1c53bb6b,
  CUE_POINT: 0xbb,
  CUE_TRACK_POSITIONS: 0xb7,
  CUE_TRACK: 0xf7,
  CUE_CLUSTER_POSITION: 0xf1,
  CUE_RELATIVE_POSITION: 0xf0,
};
const SUBTITLE_TRACK = 0x11;

const CODECS = new Map([
  ["S_TEXT/ASS", "ASS"],
  ["S_TEXT/SSA", "SSA"],
  ["S_TEXT/UTF8", "SRT"],
  ["S_TEXT/WEBVTT", "WebVTT"],
  ["S_HDMV/PGS", "PGS"],
  ["S_VOBSUB", "VobSub"],
  ["S_DVBSUB", "DVB"],
]);

export type Answer = "oui" | "non" | "inconnu";

/** Where the index is, kept in memory between the two reads. */
export interface IndexRequest {
  at: number;
  file: { base: number; end: number };
  tracks: number[];
}

export interface Reading {
  line: string;
  /** The server did not give the expected partial answer: nothing more may be sent. */
  stop: boolean;
}

interface Element {
  id: number;
  at: number;
  data: number;
  end: number;
}

function vint(bytes: Uint8Array, at: number, isId: boolean) {
  const first = bytes[at];
  if (!first) return null;
  const length = Math.clz32(first) - 23;
  if (at + length > bytes.length) return null;
  const mask = 0xff >> length;
  let value = isId ? first : first & mask;
  let unknown = !isId && (first & mask) === mask;
  for (let i = 1; i < length; i++) {
    const byte = bytes[at + i];
    value = value * 256 + byte;
    unknown &&= byte === 0xff;
  }
  return { value: unknown ? Infinity : value, end: at + length };
}

function elementAt(bytes: Uint8Array, at: number): Element | null {
  const id = vint(bytes, at, true);
  const size = id && vint(bytes, id.end, false);
  return (
    size && { id: id.value, at, data: size.end, end: size.end + size.value }
  );
}

/** The elements whose header fits in `bytes`; the last one may end beyond it. */
function* children(bytes: Uint8Array, { data, end }: Element) {
  const limit = Math.min(end, bytes.length);
  for (let at = data; at < limit;) {
    const element = elementAt(bytes, at);
    if (!element) return;
    yield element;
    at = element.end;
  }
}

function uint(bytes: Uint8Array, { data, end }: Element) {
  return bytes
    .subarray(data, end)
    .reduce((value, byte) => value * 256 + byte, 0);
}

function ascii(bytes: Uint8Array, { data, end }: Element) {
  const text = bytes.subarray(data, Math.min(end, data + 64));
  return String.fromCharCode(...text).split("\0", 1)[0];
}

function frenchTracks(bytes: Uint8Array, tracks: Element) {
  const french: { number: number; codec: string }[] = [];
  for (const entry of children(bytes, tracks)) {
    if (entry.id !== ID.TRACK_ENTRY) continue;
    let number = 0;
    let type = 0;
    let codec = "";
    let language = "eng"; // The format's own default when the field is missing.
    let precise = "";
    for (const field of children(bytes, entry)) {
      if (field.id === ID.TRACK_NUMBER) number = uint(bytes, field);
      else if (field.id === ID.TRACK_TYPE) type = uint(bytes, field);
      else if (field.id === ID.CODEC_ID) codec = ascii(bytes, field);
      else if (field.id === ID.LANGUAGE) language = ascii(bytes, field);
      else if (field.id === ID.LANGUAGE_BCP47) precise = ascii(bytes, field);
    }
    if (type === SUBTITLE_TRACK && languageOf(precise || language) === "fr")
      french.push({ number, codec: CODECS.get(codec) ?? "autre" });
  }
  return french;
}

/** Some panels answer a refused connection with a notice video instead of an error. */
function isMkv(bytes: Uint8Array) {
  return elementAt(bytes, 0)?.id === ID.EBML;
}

interface HeadFacts {
  codec: string;
  announced: Answer;
  index?: IndexRequest;
}

function describeHead(head: Uint8Array): HeadFacts {
  const unknown: HeadFacts = { codec: "inconnu", announced: "inconnu" };
  if (!head.length) return unknown;
  const ebml = elementAt(head, 0);
  if (ebml?.id !== ID.EBML) return { ...unknown, codec: "fichier non MKV" };
  const segment = elementAt(head, ebml.end);
  if (segment?.id !== ID.SEGMENT) return unknown;

  const base = segment.data;
  const positions = new Map<number, number>();
  let listed = false;
  let reachedVideo = false;
  for (const child of children(head, segment)) {
    if (child.id === ID.CLUSTER) {
      reachedVideo = true;
      break;
    }
    if (child.id === ID.TRACKS || child.id === ID.CUES)
      positions.set(child.id, child.at);
    if (child.id !== ID.SEEK_HEAD) continue;
    listed = true;
    for (const seek of children(head, child)) {
      let id = 0;
      let position: number | undefined;
      for (const field of children(head, seek)) {
        if (field.id === ID.SEEK_ID) id = uint(head, field);
        else if (field.id === ID.SEEK_POSITION) position = uint(head, field);
      }
      if (position !== undefined && !positions.has(id))
        positions.set(id, base + position);
    }
  }

  const cuesAt = positions.get(ID.CUES);
  const announced: Answer =
    cuesAt !== undefined
      ? "oui"
      : (listed || reachedVideo) && !positions.has(ID.SEEK_HEAD)
        ? "non"
        : "inconnu";
  const tracks = elementAt(head, positions.get(ID.TRACKS) ?? head.length);
  if (tracks?.id !== ID.TRACKS || tracks.end > head.length)
    return { ...unknown, announced };
  const french = frenchTracks(head, tracks);
  if (!french.length) return { codec: "aucune piste FR", announced };
  return {
    codec: `FR ${french.map(({ codec }) => codec).join(", ")}`,
    announced,
    index:
      cuesAt === undefined
        ? undefined
        : {
            at: cuesAt,
            file: { base, end: segment.end },
            tracks: french.map(({ number }) => number),
          },
  };
}

const scale =
  (limits: number[], labels: string[]) =>
  (value: number): string =>
    labels[limits.findIndex((limit) => value < limit)] ?? labels.at(-1)!;
const count = scale([10, 100, 1000], ["< 10", "10–100", "100–1000", "> 1000"]);
const share = scale(
  [0.01, 0.1, 0.5, 0.9],
  ["< 1 %", "1–10 %", "10–50 %", "50–90 %", "> 90 %"],
);
const size = scale(
  [1e7, 1e8, 1e9],
  ["< 10 Mo", "10–100 Mo", "100 Mo–1 Go", "> 1 Go"],
);

/** A text block is small: enough to hold it, whatever its real length. */
const BLOCK_BYTES = 4096;
const FEW_REQUESTS = 20;

/**
 * Tells how much of the file holds the French text, from the index alone: reading each block
 * closely costs many requests, reading in a few requests also takes the video in between.
 */
function describeIndex(
  bytes: Uint8Array,
  cues: Element,
  { file, tracks }: IndexRequest,
) {
  const clusters = new Set<number>();
  const entries = new Map<number, { cluster: number; inside?: number }[]>();
  for (const point of children(bytes, cues)) {
    if (point.id !== ID.CUE_POINT) continue;
    for (const positions of children(bytes, point)) {
      if (positions.id !== ID.CUE_TRACK_POSITIONS) continue;
      let track = 0;
      let cluster = 0;
      let inside: number | undefined;
      for (const field of children(bytes, positions)) {
        if (field.id === ID.CUE_TRACK) track = uint(bytes, field);
        else if (field.id === ID.CUE_CLUSTER_POSITION)
          cluster = uint(bytes, field);
        else if (field.id === ID.CUE_RELATIVE_POSITION)
          inside = uint(bytes, field);
      }
      clusters.add(cluster);
      if (!tracks.includes(track)) continue;
      const listed = entries.get(track);
      if (listed) listed.push({ cluster, inside });
      else entries.set(track, [{ cluster, inside }]);
    }
  }
  if (!clusters.size) return "index non";
  const total = file.end - file.base;
  const known = Number.isFinite(total);
  const amount = (value: number) =>
    known ? `${share(value / total)} du fichier, ${size(value)}` : size(value);
  // Several French tracks: the fullest one is the dialogue.
  const blocks = [...entries.values()].sort((a, b) => b.length - a.length)[0];
  if (!blocks)
    return `index vidéo seule · fichier entier à lire${known ? ` (${size(total)})` : ""}`;

  const starts = [...clusters].sort((a, b) => a - b);
  const spans = blocks
    .map(({ cluster, inside }) => {
      if (inside !== undefined)
        return {
          start: cluster + inside,
          end: cluster + inside + BLOCK_BYTES,
        };
      const next = starts[starts.indexOf(cluster) + 1];
      return {
        start: cluster,
        end: next ?? (known ? total : cluster + BLOCK_BYTES),
      };
    })
    .sort((a, b) => a.start - b.start);
  const gaps: number[] = [];
  let end = spans[0].end;
  for (const span of spans.slice(1)) {
    gaps.push(Math.max(0, span.start - end));
    end = Math.max(end, span.end);
  }
  const whole = end - spans[0].start;
  gaps.sort((a, b) => b - a);
  const plan = (cuts: number[]) => ({
    requests: cuts.length + 1,
    bytes: whole - cuts.reduce((sum, gap) => sum + gap, 0),
  });
  const close = plan(gaps.filter((gap) => gap > SHORT_BYTES));
  const few = plan(gaps.slice(0, FEW_REQUESTS - 1));
  return [
    "index oui",
    `répliques ${count(blocks.length)}`,
    `blocs ${!known ? "inconnu" : whole / total > 0.1 ? "entrelacés" : "groupés"}`,
    `au plus près ${count(close.requests)} requêtes (${amount(close.bytes)})`,
    `en ${FEW_REQUESTS} requêtes au plus ${amount(few.bytes)}`,
  ].join(" · ");
}

/** Keeps at most `length` bytes, then closes the answer if the server sent more. */
async function take(response: Response, length: number) {
  const bytes = new Uint8Array(length);
  let filled = 0;
  const reader = response.body?.getReader();
  try {
    while (reader && filled < length) {
      const { done, value } = await reader.read();
      if (done) break;
      const part = value.subarray(0, length - filled);
      bytes.set(part, filled);
      filled += part.length;
    }
  } catch {
    // Cut short: what arrived is still described, and the missing part stays unknown.
  }
  void reader?.cancel().catch(() => {});
  return bytes.subarray(0, filled);
}

/** One ranged request. A redirect is followed, but its target is never kept or shown. */
async function ask(
  url: string,
  from: number,
  length: number,
  signal: AbortSignal,
) {
  try {
    const response = await fetch(url, {
      headers: { Range: `bytes=${from}-${from + length - 1}` },
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ]),
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "follow",
    });
    const redirected: Answer = response.redirected ? "oui" : "non";
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return {
        partial: `refusée (${Math.floor(response.status / 100)}xx)`,
        redirected,
        bytes: new Uint8Array(),
      };
    }
    return {
      partial: response.status === 206 ? "oui" : "non",
      redirected,
      bytes: await take(response, length),
    };
  } catch {
    // The error text may contain the address: only the closed answer leaves this function.
    return {
      partial: "inconnu",
      redirected: "inconnu" as Answer,
      bytes: new Uint8Array(),
    };
  }
}

/** Step 1, with no video open: the start of the file. */
export async function readHead(
  url: string,
  signal: AbortSignal,
): Promise<Reading & { next?: IndexRequest }> {
  const { partial, redirected, bytes } = await ask(url, 0, HEAD_BYTES, signal);
  const { codec, announced, index } = describeHead(bytes);
  const line = `réponse partielle ${partial} · redirection ${redirected} · codec ${codec} · index annoncé ${announced}`;
  const stop = partial !== "oui" || !isMkv(bytes);
  // An index placed before the video is already here: no second request is needed.
  const cues = index && elementAt(bytes, index.at);
  if (index && cues?.id === ID.CUES && cues.end <= bytes.length)
    return { line: `${line} · ${describeIndex(bytes, cues, index)}`, stop };
  return { line, stop, next: index };
}

/** Step 2, still with no video open: the index, usually at the end of the file. */
export async function readIndex(
  url: string,
  index: IndexRequest,
  signal: AbortSignal,
): Promise<Reading> {
  // Never past the end of the file: a strict server would refuse, which stops the test.
  const length = Math.min(INDEX_BYTES, index.file.end - index.at);
  const { partial, bytes } = await ask(url, index.at, length, signal);
  const cues = elementAt(bytes, 0);
  const described =
    partial === "oui" && cues?.id === ID.CUES && cues.end <= bytes.length
      ? describeIndex(bytes, cues, index)
      : "index inconnu";
  return {
    line: `réponse partielle ${partial} · ${described}`,
    stop: partial !== "oui",
  };
}

/** Step 3, while the video plays: does the account accept a second reading? */
export async function readAgain(
  url: string,
  signal: AbortSignal,
): Promise<Reading> {
  const { partial, bytes } = await ask(url, 0, SHORT_BYTES, signal);
  const expected = isMkv(bytes);
  return {
    line: `réponse partielle ${partial}${partial === "oui" && !expected ? " (autre contenu)" : ""}`,
    stop: partial !== "oui" || !expected,
  };
}
