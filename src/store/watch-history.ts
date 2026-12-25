import { toRef, type Ref } from "../api/catalog";
import { scopeKey, type StorageLike } from "./account";

export type WatchId =
  | { kind: "movie"; id: Ref }
  | {
      kind: "episode";
      id: Ref;
      seriesId: Ref;
      season: number;
      episode: number | null;
    };

export interface WatchSample {
  position: number;
  duration: number | null;
}

/** The episode after a finished one, as found in fresh series details. */
export interface NextRef {
  id: Ref;
  season: number;
  episode: number;
}

export type WatchEntry = WatchId & {
  /** Null for an item that has only just started, or has finished. */
  position: number | null;
  duration: number | null;
  watched: boolean;
  updatedAt: number;
  /**
   * For a finished episode only: its successor, or null at the confirmed end of the series.
   * Undefined while unknown.
   */
  next?: NextRef | null;
};

const VERSION = 1;
const LIMIT = 200;
export const SAVE_INTERVAL = 15;

export function watchKey(item: WatchId): string {
  return item.kind === "movie"
    ? `movie:${item.id}`
    : `episode:${item.seriesId}:${item.id}`;
}

export function isWatched({ position, duration }: WatchSample): boolean {
  return duration !== null && position >= duration * 0.95;
}

export function canResume({ position, duration }: WatchSample): boolean {
  return (
    Number.isFinite(position) &&
    position >= 30 &&
    !isWatched({ position, duration })
  );
}

export function resumePoint(
  entry: WatchEntry | undefined,
): WatchSample | undefined {
  if (!entry || entry.watched || entry.position === null) return;
  const point = { position: entry.position, duration: entry.duration };
  return canResume(point) ? point : undefined;
}

/** The share of a resumable point that was watched, when the duration is known. */
export function pointProgress(point: WatchSample | undefined) {
  if (!point?.duration) return;
  return Math.min(1, point.position / point.duration);
}

/** How far a title was watched: 1 once finished, else its resume point's share. */
export function watchProgress(entry: WatchEntry | undefined) {
  return entry?.watched ? 1 : pointProgress(resumePoint(entry));
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonnegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function ordinal(value: unknown): value is number {
  return nonnegative(value) && Number.isSafeInteger(value);
}

function identity(data: Record<string, unknown>): WatchId | null {
  const id = toRef(data.id);
  if (id === null) return null;
  if (data.kind === "movie") return { kind: "movie", id };
  const seriesId = toRef(data.seriesId);
  if (
    data.kind !== "episode" ||
    seriesId === null ||
    !ordinal(data.season) ||
    (data.episode !== null && !ordinal(data.episode))
  )
    return null;
  return {
    kind: "episode",
    id,
    seriesId,
    season: data.season,
    episode: data.episode,
  };
}

function nextRef(value: unknown): NextRef | null | undefined {
  if (value === null) return null;
  const data = object(value);
  const id = data && toRef(data.id);
  if (!data || id === null || !ordinal(data.season) || !ordinal(data.episode))
    return undefined;
  return { id, season: data.season, episode: data.episode };
}

function decode(value: unknown, version: number): WatchEntry | null {
  const data = object(value);
  const item = data && identity(data);
  if (!item || !data) return null;
  const { position, duration, updatedAt } = data;
  if (
    (position !== null && !nonnegative(position)) ||
    (duration !== null && (!nonnegative(duration) || duration === 0)) ||
    !ordinal(updatedAt)
  )
    return null;
  // v0 held raw positions; v1 gives completed and sub-threshold items explicit states.
  const reachedEnd = position !== null && isWatched({ position, duration });
  if (version === VERSION && typeof data.watched !== "boolean") return null;
  const watched = reachedEnd || data.watched === true;
  const entry: WatchEntry = {
    ...item,
    position: !watched && position !== null && position >= 30 ? position : null,
    duration,
    updatedAt,
    watched,
  };
  if (watched && item.kind === "episode") {
    const next = nextRef(data.next);
    if (next !== undefined) entry.next = next;
  }
  return entry;
}

interface History {
  entries: WatchEntry[];
  /** Missing entries cannot be assumed unstarted after corruption or eviction. */
  incomplete: boolean;
  writable: boolean;
}

const newestFirst = (a: WatchEntry, b: WatchEntry) => b.updatedAt - a.updatedAt;
const historyName = "watch-history";

export function readWatchHistory(storage: StorageLike, scope: string): History {
  try {
    const raw = storage.getItem(scopeKey(scope, historyName));
    if (raw === null) return { entries: [], incomplete: false, writable: true };
    const saved = object(JSON.parse(raw));
    if (
      saved &&
      (saved.version === VERSION || saved.version === 0) &&
      Array.isArray(saved.entries)
    ) {
      const entries = new Map<string, WatchEntry>();
      let incomplete = saved.incomplete === true;
      for (const value of saved.entries) {
        const entry = decode(value, saved.version);
        if (!entry) {
          incomplete = true;
          continue;
        }
        const key = watchKey(entry);
        const previous = entries.get(key);
        if (!previous || entry.updatedAt > previous.updatedAt)
          entries.set(key, entry);
      }
      return {
        entries: [...entries.values()].sort(newestFirst).slice(0, LIMIT),
        incomplete: incomplete || entries.size > LIMIT,
        writable: true,
      };
    }
    // Do not overwrite a schema from a newer version of the app.
    if (saved && typeof saved.version === "number" && saved.version > VERSION)
      return { entries: [], incomplete: true, writable: false };
  } catch {
    // An unreadable payload has no entries; new saves can recover it.
  }
  return { entries: [], incomplete: true, writable: true };
}

/** Reads the history once and finds entries by exact identity, season and episode included. */
export function watchEntries(storage: StorageLike, scope: string) {
  const byKey = new Map(
    readWatchHistory(storage, scope).entries.map((entry) => [
      watchKey(entry),
      entry,
    ]),
  );
  return (item: WatchId) => {
    const entry = byKey.get(watchKey(item));
    if (
      entry?.kind === "episode" &&
      (item.kind !== "episode" ||
        item.season !== entry.season ||
        item.episode !== entry.episode)
    )
      return;
    return entry;
  };
}

export function readWatchEntry(
  storage: StorageLike,
  scope: string,
  item: WatchId,
) {
  return watchEntries(storage, scope)(item);
}

/** Persists only canonical IDs, progress and timestamps, not playable or catalog objects. */
export function saveWatchProgress(
  storage: StorageLike,
  scope: string,
  item: WatchId,
  sample: WatchSample,
  ended = false,
  updatedAt = Date.now(),
): boolean {
  const previous = readWatchHistory(storage, scope);
  if (!previous.writable) return false;
  const watched = ended || isWatched(sample);
  const key = watchKey(item);
  const old = previous.entries.find((saved) => watchKey(saved) === key);
  const entry = decode(
    {
      ...item,
      position: sample.position,
      duration: sample.duration,
      watched,
      updatedAt,
      // A finished episode keeps its known successor until it is looked up again.
      next:
        old?.watched &&
        old.kind === "episode" &&
        item.kind === "episode" &&
        old.season === item.season &&
        old.episode === item.episode
          ? old.next
          : undefined,
    },
    VERSION,
  );
  if (!entry) return false;
  // Opening at zero or restarting briefly must not erase good progress.
  if (old && entry.position === null && !entry.watched) return true;
  const entries = [
    entry,
    ...previous.entries.filter((saved) => watchKey(saved) !== key),
  ].sort(newestFirst);
  return write(storage, scope, previous.incomplete, entries);
}

function write(
  storage: StorageLike,
  scope: string,
  incomplete: boolean,
  entries: WatchEntry[],
) {
  try {
    const value = JSON.stringify({
      version: VERSION,
      incomplete: incomplete || entries.length > LIMIT,
      entries: entries.slice(0, LIMIT),
    });
    const name = scopeKey(scope, historyName);
    storage.setItem(name, value);
    return storage.getItem(name) === value;
  } catch {
    return false;
  }
}

/**
 * Records the successor of a finished episode without changing its place in the history.
 * Does nothing once the episode is no longer recorded as finished.
 */
export function saveNextEpisode(
  storage: StorageLike,
  scope: string,
  item: Extract<WatchId, { kind: "episode" }>,
  next: NextRef | null,
): boolean {
  const previous = readWatchHistory(storage, scope);
  if (!previous.writable) return false;
  const entry = readWatchEntry(storage, scope, item);
  if (entry?.kind !== "episode" || !entry.watched) return false;
  const key = watchKey(entry);
  const entries = previous.entries.map((saved) =>
    watchKey(saved) === key ? { ...saved, next } : saved,
  );
  return write(storage, scope, previous.incomplete, entries);
}

/** A title as History shows it: a movie, or a whole series with all its episodes. */
export type HistoryTitle =
  { kind: "movie"; id: Ref } | { kind: "series"; seriesId: Ref };

/**
 * Forgets a title: its entries leave the history, so it also leaves Continue watching
 * and loses its resume point. Favorites live elsewhere and stay.
 */
export function forgetWatchTitle(
  storage: StorageLike,
  scope: string,
  title: HistoryTitle,
): boolean {
  const previous = readWatchHistory(storage, scope);
  if (!previous.writable) return false;
  const entries = previous.entries.filter((entry) =>
    title.kind === "movie"
      ? entry.kind !== "movie" || entry.id !== title.id
      : entry.kind !== "episode" || entry.seriesId !== title.seriesId,
  );
  return write(storage, scope, previous.incomplete, entries);
}

/** Forgets the whole history of this account, unreadable leftovers included. */
export function clearWatchHistory(storage: StorageLike, scope: string) {
  if (!readWatchHistory(storage, scope).writable) return false;
  return write(storage, scope, false, []);
}
