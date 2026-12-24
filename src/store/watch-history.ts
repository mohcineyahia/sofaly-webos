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

export type WatchEntry = WatchId & {
  /** Null for an item that has only just started, or has finished. */
  position: number | null;
  duration: number | null;
  watched: boolean;
  updatedAt: number;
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
  return {
    ...item,
    position: !watched && position !== null && position >= 30 ? position : null,
    duration,
    updatedAt,
    watched,
  };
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

export function readWatchEntry(
  storage: StorageLike,
  scope: string,
  item: WatchId,
) {
  const key = watchKey(item);
  return readWatchHistory(storage, scope).entries.find(
    (entry) =>
      watchKey(entry) === key &&
      (entry.kind !== "episode" ||
        (item.kind === "episode" &&
          item.season === entry.season &&
          item.episode === entry.episode)),
  );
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
  const entry = decode(
    {
      ...item,
      position: sample.position,
      duration: sample.duration,
      watched,
      updatedAt,
    },
    VERSION,
  );
  if (!entry) return false;
  const key = watchKey(entry);
  const old = previous.entries.find((saved) => watchKey(saved) === key);
  // Opening at zero or restarting briefly must not erase good progress.
  if (old && entry.position === null && !entry.watched) return true;
  const entries = [
    entry,
    ...previous.entries.filter((saved) => watchKey(saved) !== key),
  ].sort(newestFirst);
  try {
    const value = JSON.stringify({
      version: VERSION,
      incomplete: previous.incomplete || entries.length > LIMIT,
      entries: entries.slice(0, LIMIT),
    });
    const name = scopeKey(scope, historyName);
    storage.setItem(name, value);
    return storage.getItem(name) === value;
  } catch {
    return false;
  }
}
