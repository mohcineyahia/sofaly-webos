/**
 * Embedded text read by Sofaly itself: ASS and SSA, of which the TV draws only some lines on the
 * C5, and SRT and WebVTT, which it draws less sharply. This reader goes through the playing MKV a
 * second time and keeps its text.
 *
 * Providers count or limit requests: one small request per line was refused after 17 of them.
 * The file is therefore read in a few long stretches, up to several minutes ahead of the
 * picture, and the video in between is dropped as it arrives. Requests are sent one at a time,
 * only while the video advances, and the first unexpected answer ends the reading. Only a
 * stretch cut on the way is continued, at the same pace. The status uses a closed vocabulary,
 * without address, title or subtitle text.
 */
import {
  assText,
  readMkvHead,
  readMkvIndex,
  scanMkv,
  unpackText,
  type MkvHead,
  type MkvIndex,
  type MkvLine,
  type MkvTrack,
} from "./mkv";
import {
  isPlainText,
  isText,
  maybeReadable,
  type NativeTextTrack,
} from "./native-text";
import { cueText, languageOf, type Cue } from "./tracks";

const HEAD_BYTES = 512 * 1024;
const INDEX_BYTES = 2 * 1024 * 1024;

/** A request is sent when less than this is known ahead of the picture... */
const AHEAD_S = 60;
/** ...and it reads up to this far, within a size that a film also respects. */
const PART_S = 300;
const PART_BYTES = 128 * 1024 * 1024;
/** Lines due this soon should be known: otherwise the reading is behind the picture. */
const SOON_S = 10;
/** Reading starts a little early: a line may be stored just before its cluster is listed. */
const BEFORE_S = 5;
/** A listed line without duration, or an unlisted one, may have been on screen for this long. */
const LINE_S = 30;
/** Signs shown for longer than this are not looked for after a jump. */
const SIGN_S = 60;
/** A jump further than this into the stretch being read starts another one. */
const SKIP_S = 20;

/** Pace of the requests, well below the 17 in 30 s that a provider refused. */
const GAP_MS = 1500;
const BURST = 8;
const BURST_MS = 60_000;
/** The longest wait accepted from a server that asks for one, once per playback. */
const PATIENCE_S = 60;

const TICK_MS = 500;
const HOLD_MS = 1000;
const STALL_MS = 5000;
/** This many short freezes this close together also end the reading. */
const FREEZES = 3;
const FREEZES_MS = 120_000;
/** So do this many cut answers this close together: the server does not want this reading. */
const CUTS = 3;
const CUTS_MS = 60_000;
const SILENCE_MS = 10_000;
/** The reading is given up when lines due soon are still missing after loading for this long. */
const SLOW_MS = 30_000;

/** How the words are taken out of each format read here. */
const WORDS = new Map([
  ["ASS", assText],
  ["SSA", assText],
  ["SRT", cueText],
  ["WebVTT", cueText],
]);

/** Ends the reading; the reason is one of the fixed texts of this file. */
class Halt extends Error {}

/** The answer stopped before its end. */
class Cut extends Halt {
  constructor() {
    super("réponse coupée");
  }
}

export interface MkvText {
  /** Lines read so far, sorted by time. The array is updated in place. */
  readonly cues: Cue[];
  /** Whether every line due soon is known. */
  readonly ready: boolean;
  /** Whether a track is being read. */
  readonly running: boolean;
  /** Empty until a track has been opened. */
  readonly detail: string;
  /**
   * Whether the track the TV lists at `position` is one Sofaly reads, once the file has told.
   * False as well when the file's track cannot be identified.
   */
  reads(tracks: readonly TvTrack[], position: number): boolean | undefined;
  /** Whether the file says that this track is ASS or SSA, which the TV must never draw. */
  isAss(tracks: readonly TvTrack[], position: number): boolean;
  /**
   * Starts reading the track the TV lists at `position`. `onStep` is called regularly, then
   * `onStop` reports the end once: `failed` is false when the track is simply one for the TV.
   */
  open(
    tracks: readonly TvTrack[],
    position: number,
    onStep: () => void,
    onStop: (failed: boolean) => void,
    onAccepted?: () => void,
  ): void;
  /** Ends the reading and drops the request in flight, without calling back. */
  close(reason?: string): void;
}

/** A track as the TV describes it: without a number or a name to find it by in the file. */
type TvTrack = Pick<NativeTextTrack, "language" | "format">;

/** One code per language: the TV may write "nl" where the file has "dut". */
function codeOf({ language }: { language: string }) {
  const code = languageOf(language);
  return code && new Intl.Locale(code).language;
}

/** Whether the file's codec can be the format the TV gives; the C5 says "text" of images too. */
function fits({ codec }: MkvTrack, { format = "" }: TvTrack) {
  if (/^(?:text|\?|\d*)$/.test(format)) return true;
  if (/ass$/.test(format)) return codec === "ASS";
  if (/ssa$/.test(format)) return codec === "SSA";
  if (/vtt$/.test(format)) return codec === "WebVTT";
  return isPlainText({ format }) ? codec === "SRT" : !WORDS.has(codec);
}

/**
 * Finds the TV's track in the file. The only one in its language on both sides is the one.
 * Otherwise the whole lists are compared in order, then text with text, since the TV may leave
 * out images, then the text in the wanted language alone. A language missing on one side does not
 * contradict the order. A guess could show the wrong text, so any doubt means no match.
 */
function sameTrack(file: MkvTrack[], tv: readonly TvTrack[], position: number) {
  const wanted = tv[position];
  if (!wanted) return undefined;
  const code = codeOf(wanted);
  const alike = (track: { language: string }) => codeOf(track) === code;
  const known = code ? file.filter(alike) : [];
  if (known.length === 1 && tv.filter(alike).length === 1) return known[0];

  const found = new Set<MkvTrack>();
  const compare = (ours: MkvTrack[], theirs: readonly TvTrack[]) => {
    const same =
      ours.length === theirs.length &&
      ours.every((track, i) => {
        const [a, b] = [codeOf(track), codeOf(theirs[i])];
        return fits(track, theirs[i]) && (!a || !b || a === b);
      });
    const match = same ? ours[theirs.indexOf(wanted)] : undefined;
    if (match) found.add(match);
    return !!match;
  };
  let sure = compare(file, tv);
  // A format the TV does not explain may be text: leaving it out would shift the others.
  if (tv.every((track) => isText(track) || !maybeReadable(track))) {
    const ours = file.filter((track) => WORDS.has(track.codec));
    const theirs = tv.filter(isText);
    sure = compare(ours, theirs) || sure;
    // A track without a language could belong here: then this only confirms or contradicts.
    if (code && compare(ours.filter(alike), theirs.filter(alike)))
      sure ||= [...ours, ...theirs].every(codeOf);
  }
  return sure && found.size === 1 ? [...found][0] : undefined;
}

function addCue(cues: Cue[], cue: Cue) {
  // Typeset lines repeat the same words on several layers: show them once.
  const twin = cues.find(
    ({ start, end, text }) =>
      text === cue.text && start < cue.end && cue.start < end,
  );
  if (twin) {
    twin.start = Math.min(twin.start, cue.start);
    twin.end = Math.max(twin.end, cue.end);
  } else cues.push(cue);
}

const NAMED = [403, 404, 416, 429];

/** Which refusal it was, and whether the provider's own address or its redirect sent it. */
function refusal({ ok, status, redirected }: Response) {
  if (ok) return "réponse non partielle";
  const name = NAMED.includes(status)
    ? status
    : `autre ${Math.floor(status / 100)}xx`;
  return `refus ${name} ${redirected ? "après" : "sans"} redirection`;
}

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Halt());
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(new Halt());
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}

/** The bytes from one listed cluster to the next: read to the end, or read again. */
interface Slot {
  at: number;
  end: number;
  start: number;
  read: boolean;
}

function slotsOf({ clusters }: MkvIndex, { body, indexAt = 0, end }: MkvHead) {
  const slots = clusters.map(({ at, start }, i): Slot => {
    const last = indexAt > at ? indexAt : end;
    return { at, start, end: clusters[i + 1]?.at ?? last, read: false };
  });
  // The index may skip the first clusters: whatever comes before its first place is read too.
  const first = clusters[0].at;
  if (body < first)
    slots.unshift({ at: body, start: 0, end: first, read: false });
  return slots;
}

/** What the clock says about one reading, from `open` to its end. */
interface Run {
  signal: AbortSignal;
  /** Whether the picture has advanced since the last pause or jump, and for how long it froze. */
  moved: boolean;
  still: number;
  /** Whether a request is in flight, and for how long nothing came. */
  loading: boolean;
  quiet: number;
  /** Whether lines are being read, and for how long some due soon were missing while loading. */
  reading: boolean;
  slow: number;
  /** When stretches were cut on the way. */
  cuts: number[];
}

export function mkvText(
  url: string,
  video: HTMLVideoElement,
  /** Seconds added to every line on screen. */
  offset: () => number,
): MkvText {
  const cues: Cue[] = [];
  let state = "";
  let ready = false;
  let controller: AbortController | undefined;
  /** When each request was sent, and what they brought. */
  const sent: number[] = [];
  let received = 0;
  let redirected = false;
  let patient = false;
  /** When the server that asked for a wait may be asked again, even for another stretch. */
  let resumeAt = 0;
  // Kept for the whole playback, so choosing the track again never reads the same bytes twice.
  let head: MkvHead | undefined;
  let index: Uint8Array | undefined;
  let current: MkvTrack | undefined;
  let listed: MkvIndex["lines"] = [];
  let slots: Slot[] = [];
  let found = 0;
  let long = 0;
  let undated = 0;
  /** The stretch being read: its next slot, its last one, how to leave it, and how far it is. */
  let part:
    | { next: number; last: number; leave: AbortController; reached: number }
    | undefined;

  // The moment of the file on screen: it follows a jump and the chosen offset.
  const now = () => video.currentTime - offset();

  /** The slot holding a moment. The first one also covers everything before it. */
  function slotAt(time: number) {
    let low = 0;
    let high = slots.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (slots[middle].start <= time) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  /** Where the text on screen at `time` may start. */
  function since(time: number) {
    const from = time - (listed.length ? BEFORE_S : LINE_S);
    const shown = listed.find(
      ({ start, duration = LINE_S }) =>
        start >= time - SIGN_S && start + duration > time,
    );
    return shown ? Math.min(from, shown.start) : from;
  }

  /** The first unread slot between the text on screen and `ahead` seconds later. */
  function unread(ahead: number) {
    const last = slotAt(now() + ahead);
    for (let i = slotAt(since(now())); i <= last; i++)
      if (!slots[i].read) return i;
    return undefined;
  }

  /** Waits until a request may be sent: the picture advances and the last ones are far enough. */
  async function turn(run: Run, signal = run.signal) {
    const free = () =>
      run.moved &&
      run.still < HOLD_MS &&
      !video.paused &&
      !video.seeking &&
      Date.now() >= resumeAt &&
      Date.now() - (sent.at(-1) ?? 0) >= GAP_MS &&
      Date.now() - (sent.at(-BURST) ?? 0) >= BURST_MS;
    while (!free()) await sleep(TICK_MS, signal);
  }

  /** One ranged request, handed over as it arrives. Its redirect is followed but never kept. */
  async function* request(
    from: number,
    to: number,
    run: Run,
    signal = run.signal,
  ) {
    try {
      let response: Response;
      for (;;) {
        sent.push(Date.now());
        run.quiet = 0;
        run.loading = true;
        try {
          response = await fetch(url, {
            headers: { Range: `bytes=${from}-${to < Infinity ? to - 1 : ""}` },
            signal,
            cache: "no-store",
            credentials: "omit",
            referrerPolicy: "no-referrer",
            redirect: "follow",
          });
        } catch {
          // The original error may contain the address: only a fixed reason leaves this file.
          throw new Halt("sans réponse");
        }
        redirected ||= response.redirected;
        if (response.status === 206) break;
        void response.body?.cancel().catch(() => {});
        run.loading = false;
        const delay = Number(response.headers.get("Retry-After"));
        if (
          response.status !== 429 ||
          patient ||
          !(delay > 0 && delay <= PATIENCE_S)
        )
          throw new Halt(refusal(response));
        patient = true;
        resumeAt = Date.now() + delay * 1000;
        await turn(run, signal);
      }
      const body = response.body?.getReader();
      try {
        for (let left = to - from; body && left > 0;) {
          // A frozen or seeking video gets the whole connection.
          while (video.seeking || run.still >= HOLD_MS)
            await sleep(TICK_MS, signal);
          const { done, value } = await body.read().catch(() => {
            throw new Cut();
          });
          if (done) break;
          run.quiet = 0;
          received += value.length;
          const chunk = value.subarray(0, left);
          left -= chunk.length;
          yield chunk;
        }
      } finally {
        void body?.cancel().catch(() => {});
      }
    } finally {
      run.loading = false;
    }
  }

  async function collect(from: number, to: number, run: Run) {
    await turn(run);
    const bytes = new Uint8Array(to - from);
    let filled = 0;
    for await (const chunk of request(from, to, run)) {
      bytes.set(chunk, filled);
      filled += chunk.length;
    }
    return bytes.subarray(0, filled);
  }

  /** Shows these lines at once and counts them; the slot itself is only read at its end. */
  async function show(
    lines: MkvLine[],
    { codec, packing }: MkvTrack,
    count: { found: number; long: number; undated: number },
    signal: AbortSignal,
  ) {
    const texts: (string | null)[] = [];
    const words = WORDS.get(codec)!;
    try {
      for (const { data } of lines) {
        const event = await unpackText(data, packing!);
        texts.push(event === null ? null : words(event));
      }
    } catch {
      throw new Halt("contenu inattendu");
    }
    // Another track may have been chosen while the text was decoded.
    if (signal.aborted) throw new Halt();
    lines.forEach(({ start, duration }, i) => {
      const text = texts[i];
      count.found++;
      if (text === null) count.long++;
      else if (duration === undefined) count.undated++;
      else if (text && duration > 0)
        addCue(cues, { start, end: start + duration, text });
    });
    cues.sort((a, b) => a.start - b.start);
  }

  /** Whether to go on after a cut: what was read is kept, and the rest is asked for in turn. */
  function goesOn({ cuts }: Run) {
    cuts.push(Date.now());
    const oldest = cuts.at(-CUTS);
    return oldest === undefined || Date.now() - oldest >= CUTS_MS;
  }

  /** Reads the slots from `first` in one request, until far enough, a cut or a jump away. */
  async function readPart(first: number, track: MkvTrack, run: Run) {
    const { at: from, end: to } = slots[first];
    if (to < Infinity && to - from > PART_BYTES)
      throw new Halt("index inutilisable");
    let last = first;
    while (
      slots[last + 1]?.read === false &&
      slots[last + 1].start < now() + PART_S &&
      slots[last + 1].end - from <= PART_BYTES
    )
      last++;
    const leave = new AbortController();
    const signal = AbortSignal.any([run.signal, leave.signal]);
    const place = { next: first, last, leave, reached: 0 };
    part = place;
    let at = from;
    let count = { found: 0, long: 0, undated: 0 };
    let scan = scanMkv(head!, track.number);
    const close = () => {
      if (!scan.settled) throw new Halt("contenu inattendu");
      // One odd line is passed over; a track written that way cannot be shown.
      if (!cues.length && count.found && count.undated === count.found)
        throw new Halt("ligne sans durée");
      // Only now, since a slot left on the way is read again.
      found += count.found + scan.long;
      long += count.long + scan.long;
      undated += count.undated;
      slots[place.next++].read = true;
      count = { found: 0, long: 0, undated: 0 };
      scan = scanMkv(head!, track.number);
    };
    try {
      for await (let chunk of request(at, slots[last].end, run, signal)) {
        while (chunk.length) {
          const { end } = slots[place.next];
          const piece = chunk.subarray(0, end - at);
          chunk = chunk.subarray(piece.length);
          at += piece.length;
          // Only a last slot of unknown length can get here.
          if (at - slots[place.next].at > PART_BYTES)
            throw new Halt("index inutilisable");
          const more = scan.push(piece);
          if (!more) throw new Halt("contenu inattendu");
          if (more.length) await show(more, track, count, signal);
          place.reached = scan.reached;
          if (at === end) close();
        }
      }
      if (place.next <= last) {
        if (slots[place.next].end < Infinity) throw new Cut();
        close();
      }
    } catch (error) {
      if (run.signal.aborted) throw error;
      if (leave.signal.aborted) return;
      // An answer without a single byte is a refusal, not a cut.
      if (!(error instanceof Cut && at > from && goesOn(run))) throw error;
    } finally {
      if (part === place) part = undefined;
    }
  }

  async function read(
    tracks: readonly TvTrack[],
    position: number,
    run: Run,
    onAccepted?: () => void,
  ) {
    state = "examen";
    if (!head) {
      const bytes = await collect(0, HEAD_BYTES, run);
      const start = readMkvHead(bytes);
      if (!start) throw new Halt("contenu inattendu");
      head = start;
      // An index placed before the video is already here.
      if (
        start.indexAt !== undefined &&
        readMkvIndex(bytes.subarray(start.indexAt), start, 0)
      )
        index = bytes.slice(start.indexAt);
    }
    const track = sameTrack(head.subtitles, tracks, position);
    if (!track) {
      state = `piste ${position + 1} non identifiée`;
      return;
    }
    if (!WORDS.has(track.codec)) {
      state = `${track.codec} laissé à la TV`;
      return;
    }
    if (track !== current) {
      // At once, so no line of another track stays on screen while this one is looked for.
      current = undefined;
      listed = [];
      slots = [];
      cues.length = 0;
      found = long = undated = 0;
    }
    if (!track.packing) throw new Halt("stockage non pris en charge");
    if (!index) {
      if (head.indexAt === undefined) throw new Halt("sans index");
      // Never past the end of the file, which a strict server would refuse.
      const end = Math.min(head.indexAt + INDEX_BYTES, head.end);
      if (end <= head.indexAt) throw new Halt("contenu inattendu");
      index = await collect(head.indexAt, end, run);
    }
    if (!current) {
      const places = readMkvIndex(index, head, track.number);
      if (!places?.clusters.length) {
        // It may have been cut on the way: choosing the track again asks for it again.
        index = undefined;
        throw new Halt("index inutilisable");
      }
      current = track;
      listed = places.lines;
      slots = slotsOf(places, head);
    }

    state = `${track.codec} lu par Sofaly`;
    run.reading = true;
    if (!run.signal.aborted) onAccepted?.();
    for (;;) {
      await turn(run);
      const first = unread(AHEAD_S);
      if (first === undefined) await sleep(TICK_MS, run.signal);
      else await readPart(first, track, run);
    }
  }

  /** Follows the clock. Returns why the reading must end, if it must. */
  function check(run: Run, stuck: boolean) {
    if (run.loading && !video.seeking && run.still < HOLD_MS) {
      run.quiet += TICK_MS;
      if (run.quiet >= SILENCE_MS) return "sans données";
    }
    if (!run.reading) return;
    const need = unread(SOON_S);
    // A slot may last minutes: what counts is how far it has been read.
    ready =
      need === undefined ||
      (need === part?.next && part.reached >= now() + SOON_S);
    if (need === undefined || ready) {
      run.slow = 0;
      return;
    }
    if (video.seeking) return;
    if (
      part &&
      (need < part.next ||
        need > part.last ||
        slots[need].start - slots[part.next].start > SKIP_S)
    )
      part.leave.abort();
    if (video.paused || stuck) return;
    if (run.loading) run.slow += TICK_MS;
    if (run.slow >= SLOW_MS) return "débit insuffisant";
  }

  function close(reason?: string) {
    if (!controller) return;
    controller.abort();
    controller = undefined;
    ready = false;
    state = reason ? `arrêt ${reason}` : "inactif";
  }

  return {
    cues,
    get ready() {
      return ready;
    },
    get running() {
      return controller !== undefined;
    },
    get detail() {
      if (!state) return "";
      const file = head?.subtitles
        .map(
          (track) =>
            `${codeOf(track) ?? "∅"}/${track.codec}${track.forced ? " forcé" : ""}`,
        )
        .join(", ");
      const span = Math.round(((sent.at(-1) ?? 0) - (sent[0] ?? 0)) / 1000);
      return [
        state,
        head ? `fichier [${file}]` : "",
        slots.length
          ? `lignes ${found}/${listed.length || "?"}${controller && !ready ? " (attente)" : ""}`
          : "",
        long ? `trop longues ${long}` : "",
        undated ? `sans durée ${undated}` : "",
        `requêtes ${sent.length} en ${span} s`,
        `${Math.round(received / 1e6)} Mo`,
        redirected ? "redirection" : "",
        patient ? "attente 429" : "",
      ]
        .filter(Boolean)
        .join(" · ");
    },
    reads(tracks, position) {
      if (!head) return undefined;
      const track = sameTrack(head.subtitles, tracks, position);
      return !!track && WORDS.has(track.codec);
    },
    isAss(tracks, position) {
      const track = head && sameTrack(head.subtitles, tracks, position);
      return !!track && WORDS.get(track.codec) === assText;
    },
    open(tracks, position, onStep, onStop, onAccepted) {
      close();
      const own = new AbortController();
      controller = own;
      const { signal } = own;
      // Reading waits until the clock is seen moving: right after a jump the video comes first.
      const run: Run = {
        signal,
        moved: false,
        still: 0,
        loading: false,
        quiet: 0,
        reading: false,
        slow: 0,
        cuts: [],
      };
      let last = video.currentTime;
      const freezes: number[] = [];
      const watch = setInterval(() => {
        const stuck = video.currentTime === last;
        last = video.currentTime;
        if (video.paused || video.seeking) {
          run.moved = false;
          run.still = 0;
        } else if (stuck) run.still += TICK_MS;
        else {
          run.moved = true;
          run.still = 0;
        }
        if (run.moved && sent.length) {
          // A server allowing one connection may cut the video at each request, and the TV reconnect.
          if (run.still === HOLD_MS) freezes.push(Date.now());
          const oldest = freezes.at(-FREEZES);
          if (oldest !== undefined && Date.now() - oldest < FREEZES_MS)
            return finish(new Halt("vidéo saccadée"));
          if (run.still >= STALL_MS) return finish(new Halt("vidéo figée"));
        }
        const reason = check(run, stuck);
        if (reason) finish(new Halt(reason));
        else onStep();
      }, TICK_MS);
      signal.addEventListener("abort", () => clearInterval(watch), {
        once: true,
      });
      const finish = (error?: unknown) => {
        if (signal.aborted) return;
        const kept = state;
        close(
          error instanceof Halt
            ? error.message
            : error
              ? "erreur interne"
              : undefined,
        );
        if (!error) state = kept;
        onStop(error !== undefined);
      };
      read(tracks, position, run, onAccepted).then(() => finish(), finish);
    },
    close,
  };
}
