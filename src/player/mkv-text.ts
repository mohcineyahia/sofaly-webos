/**
 * Embedded ASS/SSA text read by Sofaly itself. On the C5 the TV draws only some lines of these
 * tracks, so this reader fetches the text blocks named by the MKV index with small ranged
 * requests while the video plays.
 *
 * The account may allow a single connection. Requests are therefore sent one at a time, spaced
 * out, only while the video advances, and never repeated: the first unexpected answer ends the
 * reading. The status uses a closed vocabulary, without address, title or subtitle text.
 */
import {
  assText,
  readMkvBlock,
  readMkvHead,
  readMkvIndex,
  unpackText,
  type MkvBlock,
  type MkvHead,
  type MkvTrack,
} from "./mkv";
import { languageOf, type Cue } from "./tracks";

const HEAD_BYTES = 512 * 1024;
const INDEX_BYTES = 2 * 1024 * 1024;
const BLOCK_BYTES = 8 * 1024;
/** Blocks closer than this share a request, up to the batch size. */
const GAP_BYTES = 64 * 1024;
const BATCH_BYTES = 512 * 1024;
const REQUEST_TIMEOUT_MS = 10_000;

const AHEAD_S = 60;
/** Lines due this soon are fetched faster, and must be known before Sofaly draws. */
const SOON_S = 10;
/** Assumed length of a line whose duration is not in the index. */
const LINE_S = 10;

const TICK_MS = 500;
const FAST_MS = 250;
const PACE_MS = 1500;
const HOLD_MS = 1000;
const STALL_MS = 5000;
/** This many short freezes this close together also end the reading. */
const FREEZES = 3;
const FREEZES_MS = 120_000;

const TEXT_CODECS = ["ASS", "SSA"];

/** Ends the reading; the reason is one of the fixed texts of this file. */
class Halt extends Error {}

export interface MkvText {
  /** Lines read so far, sorted by time. The array is updated in place. */
  readonly cues: Cue[];
  /** Whether every line due soon is known, so Sofaly can draw instead of the TV. */
  readonly ready: boolean;
  /** Whether a track is being read. */
  readonly running: boolean;
  /** Empty until a track has been opened. */
  readonly detail: string;
  /**
   * Starts reading the track the TV lists at `position`. `onStep` follows each step, then
   * `onStop` reports the end once: `failed` is false when the TV can keep drawing this track.
   */
  open(
    tracks: readonly { language: string }[],
    position: number,
    onStep: () => void,
    onStop: (failed: boolean) => void,
  ): void;
  /** Ends the reading and drops the request in flight, without calling back. */
  close(reason?: string): void;
}

/** Matches the TV's track with the file's: same order first, else the only one in its language. */
function sameTrack(
  file: MkvTrack[],
  tv: readonly { language: string }[],
  position: number,
) {
  const wanted = languageOf(tv[position]?.language ?? "");
  if (
    file.length === tv.length &&
    file.every(
      (track, i) => languageOf(track.language) === languageOf(tv[i].language),
    )
  )
    return file[position];
  const matches = file.filter((track) => languageOf(track.language) === wanted);
  const listed = tv.filter((track) => languageOf(track.language) === wanted);
  return wanted && matches.length === 1 && listed.length === 1
    ? matches[0]
    : undefined;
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

/** One ranged request, read to its end. A redirect is followed but its target is never kept. */
async function ask(
  url: string,
  from: number,
  length: number,
  signal: AbortSignal,
) {
  let response: Response;
  const bytes = new Uint8Array(length);
  let filled = 0;
  try {
    response = await fetch(url, {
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
    if (response.status === 206) {
      const reader = response.body?.getReader();
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        const part = value.subarray(0, length - filled);
        bytes.set(part, filled);
        filled += part.length;
        if (part.length < value.length) {
          void reader.cancel().catch(() => {});
          break;
        }
      }
    } else void response.body?.cancel().catch(() => {});
  } catch {
    // The original error may contain the address: only the fixed reason leaves this function.
    throw new Halt("sans réponse");
  }
  if (response.ok && response.status !== 206)
    throw new Halt("réponse non partielle");
  if (response.status !== 206)
    throw new Halt(`refus ${Math.floor(response.status / 100)}xx`);
  return bytes.subarray(0, filled);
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
  let requests = 0;
  let skipped = 0;
  let run: AbortController | undefined;
  // Kept for the whole playback, so choosing the track again never reads the same bytes twice.
  let head: MkvHead | undefined;
  let index: Uint8Array | undefined;
  let current: MkvTrack | undefined;
  let blocks: MkvBlock[] = [];
  const known = new Set<MkvBlock>();

  async function read(
    tracks: readonly { language: string }[],
    position: number,
    signal: AbortSignal,
    flowing: () => boolean,
    onStep: () => void,
  ) {
    const pause = (ms: number) =>
      new Promise<void>((resolve, reject) => {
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
    const next = async (from: number, length: number, wait: number) => {
      await pause(wait);
      while (!flowing()) await pause(TICK_MS);
      requests++;
      const bytes = await ask(url, from, length, signal);
      if (signal.aborted) throw new Halt();
      return bytes;
    };

    state = "examen";
    if (!head) {
      const bytes = await next(0, HEAD_BYTES, TICK_MS);
      const found = readMkvHead(bytes);
      if (!found) throw new Halt("contenu inattendu");
      head = found;
      // An index placed before the video is already here.
      if (
        found.indexAt !== undefined &&
        readMkvIndex(bytes.subarray(found.indexAt), found, 0)
      )
        index = bytes.slice(found.indexAt);
    }
    const track = sameTrack(head.subtitles, tracks, position);
    if (!track) {
      state = "piste non identifiée";
      return;
    }
    if (!TEXT_CODECS.includes(track.codec)) {
      state = `${track.codec} laissé à la TV`;
      return;
    }
    const { packing } = track;
    if (!packing) throw new Halt("stockage non pris en charge");
    if (!index) {
      if (head.indexAt === undefined) throw new Halt("sans index");
      // Never past the end of the file, which a strict server would refuse.
      const length = Math.min(INDEX_BYTES, head.end - head.indexAt);
      if (length <= 0) throw new Halt("contenu inattendu");
      index = await next(head.indexAt, length, TICK_MS);
    }
    if (track !== current) {
      const listed = readMkvIndex(index, head, track.number);
      if (!listed?.length) throw new Halt("index sans texte");
      current = track;
      blocks = listed;
      known.clear();
      cues.length = 0;
      skipped = 0;
    }

    state = `${track.codec} lu par Sofaly`;
    // The moment of the file on screen: it follows a jump and the chosen offset.
    const now = () => video.currentTime - offset();
    const missing = () =>
      blocks.filter(
        (block) =>
          !known.has(block) &&
          block.start < now() + AHEAD_S &&
          block.start + (block.duration ?? LINE_S) > now(),
      );
    const urgent = () => {
      const [first] = missing();
      return first !== undefined && first.start < now() + SOON_S;
    };
    for (;;) {
      if (!urgent()) ready = true;
      onStep();
      // A jump to unread lines cuts the wait short.
      let waited = 0;
      do {
        await pause(FAST_MS);
        waited += FAST_MS;
      } while (waited < PACE_MS && !urgent());
      if (!flowing()) continue;
      const due = missing();
      if (!due.length) continue;

      const from = due[0].at;
      const batch: MkvBlock[] = [];
      let to = from;
      for (const block of due) {
        const end = block.at + BLOCK_BYTES;
        if (block.at < from || block.at - to > GAP_BYTES) break;
        if (end - from > BATCH_BYTES) break;
        batch.push(block);
        to = Math.max(to, end);
      }
      requests++;
      const bytes = await ask(url, from, Math.min(to, head.end) - from, signal);
      for (const block of batch) {
        const frame = readMkvBlock(
          bytes.subarray(block.at - from),
          track.number,
        );
        if (!frame) throw new Halt("contenu inattendu");
        known.add(block);
        if (frame === "long") {
          // Only vector drawings and heavily animated signs reach this size.
          skipped++;
          continue;
        }
        const duration =
          frame.duration === undefined
            ? block.duration
            : frame.duration * head.unit;
        if (duration === undefined) throw new Halt("ligne sans durée");
        let event: string;
        try {
          event = await unpackText(frame.data, packing);
        } catch {
          throw new Halt("contenu inattendu");
        }
        const text = assText(event);
        if (text && duration > 0)
          addCue(cues, {
            start: block.start,
            end: block.start + duration,
            text,
          });
      }
      if (signal.aborted) throw new Halt();
      cues.sort((a, b) => a.start - b.start);
    }
  }

  function close(reason?: string) {
    if (!run) return;
    run.abort();
    run = undefined;
    ready = false;
    state = reason ? `arrêt ${reason}` : "inactif";
  }

  return {
    cues,
    get ready() {
      return ready;
    },
    get running() {
      return run !== undefined;
    },
    get detail() {
      if (!state) return "";
      const codecs = head?.subtitles.map(({ codec }) => codec).join(", ");
      return [
        state,
        head ? `fichier [${codecs}]` : "",
        blocks.length ? `lignes ${known.size}/${blocks.length}` : "",
        skipped ? `trop longues ${skipped}` : "",
        `requêtes ${requests}`,
      ]
        .filter(Boolean)
        .join(" · ");
    },
    open(tracks, position, onStep, onStop) {
      close();
      const controller = new AbortController();
      run = controller;
      const { signal } = controller;
      // Reading waits until the clock is seen moving: right after a jump the video comes first.
      let last = video.currentTime;
      let moved = false;
      let still = 0;
      const freezes: number[] = [];
      const watch = setInterval(() => {
        const now = video.currentTime;
        if (video.paused || video.seeking) {
          moved = false;
          still = 0;
        } else if (now !== last) {
          moved = true;
          still = 0;
        } else still += TICK_MS;
        last = now;
        if (!moved || !requests) return;
        // A server allowing one connection may cut the video at each request, and the TV reconnect.
        if (still === HOLD_MS) freezes.push(Date.now());
        const oldest = freezes.at(-FREEZES);
        if (oldest !== undefined && Date.now() - oldest < FREEZES_MS)
          finish(new Halt("vidéo saccadée"));
        else if (still >= STALL_MS) finish(new Halt("vidéo figée"));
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
      read(
        tracks,
        position,
        signal,
        () => moved && still < HOLD_MS && !video.paused && !video.seeking,
        onStep,
      ).then(() => finish(), finish);
    },
    close,
  };
}
