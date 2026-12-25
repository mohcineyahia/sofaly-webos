/*
 * The few Matroska elements needed to read one embedded text track: the track list, the index
 * and the text blocks met while the file goes by. Layout: RFC 9559. Every function returns
 * nothing rather than guess when the bytes are not exactly what the format allows.
 */

const ID = {
  EBML: 0x1a45dfa3,
  SEGMENT: 0x18538067,
  SEEK_HEAD: 0x114d9b74,
  SEEK: 0x4dbb,
  SEEK_ID: 0x53ab,
  SEEK_POSITION: 0x53ac,
  INFO: 0x1549a966,
  TIMESTAMP_SCALE: 0x2ad7b1,
  TRACKS: 0x1654ae6b,
  TRACK_ENTRY: 0xae,
  TRACK_NUMBER: 0xd7,
  TRACK_TYPE: 0x83,
  CODEC_ID: 0x86,
  LANGUAGE: 0x22b59c,
  LANGUAGE_BCP47: 0x22b59d,
  FORCED: 0x55aa,
  ENCODINGS: 0x6d80,
  ENCODING: 0x6240,
  ENCODING_SCOPE: 0x5032,
  ENCODING_TYPE: 0x5033,
  COMPRESSION: 0x5034,
  COMPRESSION_ALGO: 0x4254,
  COMPRESSION_SETTINGS: 0x4255,
  CLUSTER: 0x1f43b675,
  CLUSTER_TIMESTAMP: 0xe7,
  SIMPLE_BLOCK: 0xa3,
  BLOCK_GROUP: 0xa0,
  BLOCK: 0xa1,
  BLOCK_DURATION: 0x9b,
  CUES: 0x1c53bb6b,
  CUE_POINT: 0xbb,
  CUE_TIME: 0xb3,
  CUE_TRACK_POSITIONS: 0xb7,
  CUE_TRACK: 0xf7,
  CUE_CLUSTER_POSITION: 0xf1,
  CUE_DURATION: 0xb2,
};
/** What may lie between text blocks: other cluster fields, padding, then segment-level parts. */
const PASSED = new Set([
  0x5854, // SilentTracks
  0xa7, // Position
  0xab, // PrevSize
  0xaf, // EncryptedBlock
  0xec, // Void
  0xbf, // CRC-32
  ID.SEEK_HEAD,
  ID.INFO,
  ID.TRACKS,
  ID.CUES,
  0x1941a469, // Attachments
  0x1043a770, // Chapters
  0x1254c367, // Tags
]);
const SUBTITLE_TRACK = 0x11;
const DEFAULT_SCALE_NS = 1_000_000;

const CODECS = new Map([
  ["S_TEXT/ASS", "ASS"],
  ["S_TEXT/SSA", "SSA"],
  ["S_TEXT/UTF8", "SRT"],
  ["S_TEXT/WEBVTT", "WebVTT"],
  ["S_HDMV/PGS", "PGS"],
  ["S_VOBSUB", "VobSub"],
  ["S_DVBSUB", "DVB"],
]);

export interface MkvTrack {
  number: number;
  /** A name from the closed list above, or "autre". */
  codec: string;
  language: string;
  /** Whether the file marks it as holding only a few lines, such as translated signs. */
  forced: boolean;
  /** How block contents are stored; `null` when this reader cannot undo it. */
  packing:
    { kind: "none" | "zlib" } | { kind: "prefix"; bytes: Uint8Array } | null;
}

export interface MkvHead {
  /** Subtitle tracks only, in file order. */
  subtitles: MkvTrack[];
  /** Where the segment's contents start and end in the file; the end may be unknown. */
  base: number;
  end: number;
  /** Where the first cluster may start: after the last part known to come before it. */
  body: number;
  /** Seconds per time unit. */
  unit: number;
  indexAt?: number;
}

/** Where to find what is on screen at a given time. */
export interface MkvIndex {
  /** Listed clusters in file order, with the earliest moment listed there or later. */
  clusters: { at: number; start: number }[];
  /** The track's own listed lines, sorted by time. Some files list only a few, or none. */
  lines: { start: number; duration?: number }[];
}

export interface MkvLine {
  /** Seconds in the file. */
  start: number;
  duration?: number;
  /** As stored in the file. */
  data: Uint8Array;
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

function packingOf(bytes: Uint8Array, encodings: Element): MkvTrack["packing"] {
  const listed = [...children(bytes, encodings)].filter(
    ({ id }) => id === ID.ENCODING,
  );
  if (listed.length !== 1) return listed.length ? null : { kind: "none" };
  let scope = 1;
  let type = 0;
  let algorithm = 0;
  let settings = new Uint8Array();
  for (const field of children(bytes, listed[0])) {
    if (field.id === ID.ENCODING_SCOPE) scope = uint(bytes, field);
    else if (field.id === ID.ENCODING_TYPE) type = uint(bytes, field);
    else if (field.id === ID.COMPRESSION)
      for (const detail of children(bytes, field)) {
        if (detail.id === ID.COMPRESSION_ALGO) algorithm = uint(bytes, detail);
        else if (detail.id === ID.COMPRESSION_SETTINGS)
          settings = bytes.slice(detail.data, detail.end);
      }
  }
  if (type !== 0) return null;
  if (!(scope & 1)) return { kind: "none" };
  if (algorithm === 0) return { kind: "zlib" };
  return algorithm === 3 ? { kind: "prefix", bytes: settings } : null;
}

function subtitleTracks(bytes: Uint8Array, tracks: Element) {
  const found: MkvTrack[] = [];
  for (const entry of children(bytes, tracks)) {
    if (entry.id !== ID.TRACK_ENTRY) continue;
    let number = 0;
    let type = 0;
    let codec = "";
    let language = "eng"; // The format's own default when the field is missing.
    let precise = "";
    let forced = false;
    let packing: MkvTrack["packing"] = { kind: "none" };
    for (const field of children(bytes, entry)) {
      if (field.id === ID.TRACK_NUMBER) number = uint(bytes, field);
      else if (field.id === ID.TRACK_TYPE) type = uint(bytes, field);
      else if (field.id === ID.CODEC_ID) codec = ascii(bytes, field);
      else if (field.id === ID.LANGUAGE) language = ascii(bytes, field);
      else if (field.id === ID.LANGUAGE_BCP47) precise = ascii(bytes, field);
      else if (field.id === ID.FORCED) forced = uint(bytes, field) === 1;
      else if (field.id === ID.ENCODINGS) packing = packingOf(bytes, field);
    }
    if (type === SUBTITLE_TRACK)
      found.push({
        number,
        codec: CODECS.get(codec) ?? "autre",
        language: precise || language,
        forced,
        packing,
      });
  }
  return found;
}

/** Reads the start of a file. Nothing is returned unless it is an MKV with its track list. */
export function readMkvHead(bytes: Uint8Array): MkvHead | null {
  const ebml = elementAt(bytes, 0);
  if (ebml?.id !== ID.EBML) return null;
  const segment = elementAt(bytes, ebml.end);
  if (segment?.id !== ID.SEGMENT) return null;

  const base = segment.data;
  let body = base;
  const positions = new Map<number, number>();
  for (const child of children(bytes, segment)) {
    if (child.id === ID.CLUSTER) break;
    body = child.end;
    positions.set(child.id, child.at);
    if (child.id !== ID.SEEK_HEAD) continue;
    for (const seek of children(bytes, child)) {
      let id = 0;
      let position: number | undefined;
      for (const field of children(bytes, seek)) {
        if (field.id === ID.SEEK_ID) id = uint(bytes, field);
        else if (field.id === ID.SEEK_POSITION) position = uint(bytes, field);
      }
      if (position !== undefined && !positions.has(id))
        positions.set(id, base + position);
    }
  }
  const whole = (id: number) => {
    const element = elementAt(bytes, positions.get(id) ?? bytes.length);
    return element?.id === id && element.end <= bytes.length ? element : null;
  };

  const tracks = whole(ID.TRACKS);
  if (!tracks) return null;
  const info = whole(ID.INFO);
  let scale = DEFAULT_SCALE_NS;
  if (info)
    for (const field of children(bytes, info))
      if (field.id === ID.TIMESTAMP_SCALE)
        scale = uint(bytes, field) || DEFAULT_SCALE_NS;
  return {
    subtitles: subtitleTracks(bytes, tracks),
    base,
    end: segment.end,
    body,
    unit: scale / 1e9,
    indexAt: positions.get(ID.CUES),
  };
}

/** Reads the index, which must start at the first byte. */
export function readMkvIndex(
  bytes: Uint8Array,
  { base, unit }: MkvHead,
  track: number,
): MkvIndex | null {
  const cues = elementAt(bytes, 0);
  if (cues?.id !== ID.CUES || cues.end > bytes.length) return null;
  const starts = new Map<number, number>();
  const lines: MkvIndex["lines"] = [];
  for (const point of children(bytes, cues)) {
    if (point.id !== ID.CUE_POINT) continue;
    const fields = [...children(bytes, point)];
    const time = fields.find(({ id }) => id === ID.CUE_TIME);
    if (!time) continue;
    const start = uint(bytes, time) * unit;
    for (const field of fields) {
      if (field.id !== ID.CUE_TRACK_POSITIONS) continue;
      let number = 0;
      let cluster: number | undefined;
      let duration: number | undefined;
      for (const detail of children(bytes, field)) {
        if (detail.id === ID.CUE_TRACK) number = uint(bytes, detail);
        else if (detail.id === ID.CUE_CLUSTER_POSITION)
          cluster = uint(bytes, detail);
        else if (detail.id === ID.CUE_DURATION)
          duration = uint(bytes, detail) * unit;
      }
      if (cluster === undefined) continue;
      const at = base + cluster;
      starts.set(at, Math.min(start, starts.get(at) ?? Infinity));
      if (number === track) lines.push({ start, duration });
    }
  }
  const clusters = [...starts]
    .map(([at, start]) => ({ at, start }))
    .sort((a, b) => a.at - b.at);
  for (let i = clusters.length - 2; i >= 0; i--)
    clusters[i].start = Math.min(clusters[i].start, clusters[i + 1].start);
  return { clusters, lines: lines.sort((a, b) => a.start - b.start) };
}

/** An element header takes at most 4 bytes of id and 8 of size. */
const HEADER_BYTES = 12;
/** Larger blocks are vector drawings or heavily animated signs. */
const LINE_BYTES = 64 * 1024;

export interface MkvScan {
  /** Lines completed by these bytes, or `null` when they are not the expected layout. */
  push(chunk: Uint8Array): MkvLine[] | null;
  /** Whether the bytes so far end between two elements. */
  readonly settled: boolean;
  /** Start of the cluster being read, in seconds: every line stored before it is known. */
  readonly reached: number;
  /** Text blocks passed over because of their size. */
  readonly long: number;
}

/**
 * Finds one track's text in bytes that arrive in pieces, starting at a cluster or at a part
 * before the first one. Everything else is dropped as it goes by, so memory use does not depend
 * on the video.
 */
export function scanMkv({ unit }: MkvHead, track: number): MkvScan {
  let kept = new Uint8Array();
  let skip = 0;
  let time: number | undefined;
  let reached = 0;
  let met = false;
  let inside = false;
  let long = 0;

  /**
   * The text in a block: `undefined` when it belongs to another track, "short" when more bytes
   * are needed to tell, `null` when it is not exactly one text.
   */
  function textIn(bytes: Uint8Array, element: Element) {
    const { id, data, end } = element;
    let block =
      id === ID.SIMPLE_BLOCK ? element : (elementAt(bytes, data) ?? undefined);
    const owner =
      block && (block === element || block.id === ID.BLOCK)
        ? vint(bytes, block.data, false)
        : null;
    // The track number comes first, so that video is never kept.
    if (owner && owner.value !== track) return undefined;
    if (end - data > LINE_BYTES) {
      if (owner) return "long";
      if (block && block !== element && block.id !== ID.BLOCK) return undefined;
      return bytes.length - data < 3 * HEADER_BYTES ? "short" : null;
    }
    if (end > bytes.length) return "short";

    let duration: number | undefined;
    if (block !== element) {
      block = undefined;
      let reached = data;
      for (const field of children(bytes, element)) {
        if (field.id === ID.BLOCK) block = field;
        else if (field.id === ID.BLOCK_DURATION)
          duration = uint(bytes, field) * unit;
        reached = field.end;
      }
      if (reached !== end) return null;
    }
    const number = block && vint(bytes, block.data, false);
    if (!block || !number) return null;
    if (number.value !== track) return undefined;
    // Two timestamp bytes, then flags whose lacing bits must be clear: one text per block.
    const [high, low, flags] = bytes.subarray(number.end, block.end);
    if (flags === undefined || flags & 0x06 || time === undefined) return null;
    return {
      start: (time + (((high << 24) >> 16) | low)) * unit,
      duration,
      data: bytes.slice(number.end + 3, block.end),
    };
  }

  return {
    get settled() {
      return met && !skip && !kept.length;
    },
    get reached() {
      return reached;
    },
    get long() {
      return long;
    },
    push(chunk) {
      if (skip >= chunk.length) {
        skip -= chunk.length;
        return [];
      }
      let bytes = chunk.subarray(skip);
      skip = 0;
      if (kept.length) {
        const joined = new Uint8Array(kept.length + bytes.length);
        joined.set(kept);
        joined.set(bytes, kept.length);
        bytes = joined;
      }
      const lines: MkvLine[] = [];
      let at = 0;
      while (at < bytes.length) {
        const element = elementAt(bytes, at);
        if (!element) {
          if (bytes.length - at >= HEADER_BYTES) return null;
          break;
        }
        const { id, data, end } = element;
        met = true;
        if (id === ID.CLUSTER) {
          inside = true;
          time = undefined;
          at = data;
          continue;
        }
        if (end === Infinity || (!inside && !PASSED.has(id))) return null;
        if (id === ID.CLUSTER_TIMESTAMP) {
          if (end - data > 8) return null;
          if (end > bytes.length) break;
          time = uint(bytes, element);
          reached = time * unit;
        } else if (id === ID.BLOCK_GROUP || id === ID.SIMPLE_BLOCK) {
          const text = textIn(bytes, element);
          if (text === null) return null;
          if (text === "short") break;
          if (text === "long") long++;
          else if (text) lines.push(text);
        } else if (!PASSED.has(id)) return null;
        if (end > bytes.length) {
          skip = end - bytes.length;
          at = bytes.length;
        } else at = end;
      }
      kept = bytes.slice(at);
      return lines;
    },
  };
}

/** Chromium inflates all it is given before handing over the first byte: at most 1 MiB for this. */
const INFLATE_BYTES = 1024;

/** Undoes the track's storage and decodes the text, or returns `null` when it is too large. */
export async function unpackText(
  data: Uint8Array,
  packing: NonNullable<MkvTrack["packing"]>,
) {
  const decoder = new TextDecoder();
  if (packing.kind === "zlib") {
    let at = 0;
    const inflated = new ReadableStream<Uint8Array<ArrayBuffer>>({
      pull(stream) {
        if (at >= data.length) return stream.close();
        stream.enqueue(data.slice(at, at + INFLATE_BYTES));
        at += INFLATE_BYTES;
      },
    })
      .pipeThrough(new DecompressionStream("deflate"))
      .getReader();
    let text = "";
    for (let left = LINE_BYTES; ;) {
      const { done, value } = await inflated.read();
      if (done) return text + decoder.decode();
      left -= value.length;
      if (left < 0) {
        void inflated.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  }
  const shared =
    packing.kind === "prefix"
      ? decoder.decode(packing.bytes, { stream: true })
      : "";
  return shared + decoder.decode(data);
}

/** Fields before the text of an event stored in MKV: ReadOrder to Effect. */
const FIELDS_BEFORE_TEXT = 8;

/**
 * Keeps only the words of an ASS or SSA event: styles, positions and comments between braces
 * are dropped, vector drawings too, and forced line breaks are kept.
 */
export function assText(event: string) {
  let at = 0;
  for (let i = 0; i < FIELDS_BEFORE_TEXT; i++) {
    at = event.indexOf(",", at) + 1;
    if (at === 0) return "";
  }
  let drawing = false;
  let text = "";
  for (const [part, tags] of event
    .slice(at)
    .matchAll(/\{([^}]*)\}|[^{]+|\{/g)) {
    if (tags === undefined) {
      if (!drawing) text += part;
      continue;
    }
    for (const [, scale] of tags.matchAll(/\\p(\d+)/g)) drawing = scale !== "0";
  }
  return text
    .replace(/\r/g, "")
    .replace(/\\N/g, "\n")
    .replace(/\\n/g, " ") // A plain space unless the script disables automatic wrapping.
    .replace(/\\h/g, "\u00a0")
    .replace(/[ \t]*\n\s*/g, "\n")
    .trim();
}
