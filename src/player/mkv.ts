/*
 * The few Matroska elements needed to read one embedded text track with small ranged reads:
 * the track list, the index and single text blocks. Layout: RFC 9559. Every function returns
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
  ENCODINGS: 0x6d80,
  ENCODING: 0x6240,
  ENCODING_SCOPE: 0x5032,
  ENCODING_TYPE: 0x5033,
  COMPRESSION: 0x5034,
  COMPRESSION_ALGO: 0x4254,
  COMPRESSION_SETTINGS: 0x4255,
  CLUSTER: 0x1f43b675,
  BLOCK_GROUP: 0xa0,
  BLOCK: 0xa1,
  BLOCK_DURATION: 0x9b,
  CUES: 0x1c53bb6b,
  CUE_POINT: 0xbb,
  CUE_TIME: 0xb3,
  CUE_TRACK_POSITIONS: 0xb7,
  CUE_TRACK: 0xf7,
  CUE_CLUSTER_POSITION: 0xf1,
  CUE_RELATIVE_POSITION: 0xf0,
  CUE_DURATION: 0xb2,
};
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
  /** Seconds per time unit. */
  unit: number;
  indexAt?: number;
}

/** One text block announced by the index, with its approximate place in the file. */
export interface MkvBlock {
  at: number;
  start: number;
  duration?: number;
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
    let packing: MkvTrack["packing"] = { kind: "none" };
    for (const field of children(bytes, entry)) {
      if (field.id === ID.TRACK_NUMBER) number = uint(bytes, field);
      else if (field.id === ID.TRACK_TYPE) type = uint(bytes, field);
      else if (field.id === ID.CODEC_ID) codec = ascii(bytes, field);
      else if (field.id === ID.LANGUAGE) language = ascii(bytes, field);
      else if (field.id === ID.LANGUAGE_BCP47) precise = ascii(bytes, field);
      else if (field.id === ID.ENCODINGS) packing = packingOf(bytes, field);
    }
    if (type === SUBTITLE_TRACK)
      found.push({
        number,
        codec: CODECS.get(codec) ?? "autre",
        language: precise || language,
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
  const positions = new Map<number, number>();
  for (const child of children(bytes, segment)) {
    if (child.id === ID.CLUSTER) break;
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
    unit: scale / 1e9,
    indexAt: positions.get(ID.CUES),
  };
}

/**
 * Lists a track's text blocks from the index, which must start at the first byte. An entry
 * without its place inside the cluster would mean reading the video around it: the whole index
 * is then unusable.
 */
export function readMkvIndex(
  bytes: Uint8Array,
  { base, unit }: MkvHead,
  track: number,
): MkvBlock[] | null {
  const cues = elementAt(bytes, 0);
  if (cues?.id !== ID.CUES || cues.end > bytes.length) return null;
  const blocks = new Map<number, MkvBlock>();
  for (const point of children(bytes, cues)) {
    if (point.id !== ID.CUE_POINT) continue;
    let start: number | undefined;
    const places: MkvBlock[] = [];
    for (const field of children(bytes, point)) {
      if (field.id === ID.CUE_TIME) start = uint(bytes, field) * unit;
      if (field.id !== ID.CUE_TRACK_POSITIONS) continue;
      let number = 0;
      let cluster: number | undefined;
      let inside: number | undefined;
      let duration: number | undefined;
      for (const detail of children(bytes, field)) {
        if (detail.id === ID.CUE_TRACK) number = uint(bytes, detail);
        else if (detail.id === ID.CUE_CLUSTER_POSITION)
          cluster = uint(bytes, detail);
        else if (detail.id === ID.CUE_RELATIVE_POSITION)
          inside = uint(bytes, detail);
        else if (detail.id === ID.CUE_DURATION)
          duration = uint(bytes, detail) * unit;
      }
      if (number !== track) continue;
      if (cluster === undefined || inside === undefined) return null;
      places.push({ at: base + cluster + inside, start: 0, duration });
    }
    if (start === undefined) continue;
    for (const place of places) blocks.set(place.at, { ...place, start });
  }
  return [...blocks.values()].sort((a, b) => a.start - b.start || a.at - b.at);
}

/**
 * The index counts from the first byte after the cluster's own header, whose length it does not
 * give (5 to 12 bytes; some writers add a 6-byte checksum). The block starts within this reach.
 */
const HEADER_REACH = 32;

interface Frame {
  data: Uint8Array;
  /** In time units, when the block gives it. */
  duration?: number;
}

function frameAt(bytes: Uint8Array, at: number, track: number) {
  const group = elementAt(bytes, at);
  if (group?.id !== ID.BLOCK_GROUP) return null;
  const block = elementAt(bytes, group.data);
  if (block?.id !== ID.BLOCK || block.end > group.end) return null;
  const number = vint(bytes, block.data, false);
  // Two timestamp bytes, then flags whose lacing bits must be clear: one text per block.
  const flags = number && bytes[number.end + 2];
  if (number?.value !== track || flags === undefined || (flags! & 0x06) !== 0)
    return null;
  if (group.end > bytes.length) return "long";
  let duration: number | undefined;
  let end = group.data;
  for (const field of children(bytes, group)) {
    if (field.id === ID.BLOCK_DURATION) duration = uint(bytes, field);
    end = field.end;
  }
  if (end !== group.end) return null;
  return { data: bytes.subarray(number.end + 3, block.end), duration };
}

/**
 * Finds the block the index points to. "long" means it does not fit in `bytes`; `null` means
 * these bytes are not the announced block.
 */
export function readMkvBlock(
  bytes: Uint8Array,
  track: number,
): Frame | "long" | null {
  let long = false;
  for (let at = 0; at < HEADER_REACH; at++) {
    const frame = frameAt(bytes, at, track);
    if (frame === "long") long = true;
    else if (frame) return frame;
  }
  return long ? "long" : null;
}

/** Undoes the track's storage and decodes the text. */
export async function unpackText(
  data: Uint8Array,
  packing: NonNullable<MkvTrack["packing"]>,
) {
  const parts: Uint8Array<ArrayBuffer>[] = [new Uint8Array(data)];
  if (packing.kind === "prefix") parts.unshift(new Uint8Array(packing.bytes));
  const stored = new Blob(parts);
  return new Response(
    packing.kind === "zlib"
      ? stored.stream().pipeThrough(new DecompressionStream("deflate"))
      : stored,
  ).text();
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
