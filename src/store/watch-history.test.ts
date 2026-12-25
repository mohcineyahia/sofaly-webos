import { expect, test } from "vitest";
import { scopeKey } from "./account";
import { MemoryStorage } from "./memory-storage";
import {
  clearWatchHistory,
  forgetWatchTitle,
  readWatchEntry,
  readWatchHistory,
  resumePoint,
  saveNextEpisode,
  saveWatchProgress,
  watchProgress,
  type WatchId,
} from "./watch-history";

const SCOPE = "0123456789abcdef";
const KEY = scopeKey(SCOPE, "watch-history");
const movie = (id: string): WatchId => ({ kind: "movie", id });

test.each([
  [29, undefined, false],
  [30, 30, false],
  [113, 113, false],
  [114, undefined, true],
])("at %s seconds in a 120 second film", (position, resume, watched) => {
  const storage = new MemoryStorage();
  expect(
    saveWatchProgress(storage, SCOPE, movie("01"), { position, duration: 120 }),
  ).toBe(true);
  const entry = readWatchEntry(storage, SCOPE, movie("01"));
  expect(entry?.watched).toBe(watched);
  expect(resumePoint(entry)?.position).toBe(resume);
});

test("a new start and a short replay do not erase a point, but a confirmed end with unknown duration does", () => {
  const storage = new MemoryStorage();
  const item = movie("01");
  for (const position of [60, 0, 29])
    saveWatchProgress(storage, SCOPE, item, { position, duration: null });
  expect(resumePoint(readWatchEntry(storage, SCOPE, item))).toEqual({
    position: 60,
    duration: null,
  });
  saveWatchProgress(
    storage,
    SCOPE,
    item,
    { position: 94, duration: null },
    true,
  );
  expect(readWatchEntry(storage, SCOPE, item)).toMatchObject({
    position: null,
    watched: true,
  });
  expect(resumePoint(readWatchEntry(storage, SCOPE, item))).toBeUndefined();
});

test("a finished episode keeps its successor until it is resumable again", () => {
  const storage = new MemoryStorage();
  const episode = {
    kind: "episode",
    id: "011",
    seriesId: "7",
    season: 1,
    episode: 1,
  } as const;
  const next = { id: "012", season: 1, episode: 2 };
  saveWatchProgress(storage, SCOPE, episode, { position: 60, duration: 120 });
  // Only a finished episode has a successor.
  expect(saveNextEpisode(storage, SCOPE, episode, next)).toBe(false);
  saveWatchProgress(
    storage,
    SCOPE,
    episode,
    { position: 115, duration: 120 },
    false,
    5,
  );
  expect(saveNextEpisode(storage, SCOPE, episode, next)).toBe(true);
  expect(readWatchEntry(storage, SCOPE, episode)).toMatchObject({
    next,
    updatedAt: 5,
  });
  saveWatchProgress(
    storage,
    SCOPE,
    episode,
    { position: 0, duration: 120 },
    true,
  );
  expect(readWatchEntry(storage, SCOPE, episode)?.next).toEqual(next);
  // Renumbered by the provider: the old successor no longer applies.
  const moved = { ...episode, season: 2 } as const;
  saveWatchProgress(
    storage,
    SCOPE,
    moved,
    { position: 0, duration: 120 },
    true,
  );
  expect(readWatchEntry(storage, SCOPE, moved)).not.toHaveProperty("next");
  saveWatchProgress(
    storage,
    SCOPE,
    episode,
    { position: 0, duration: 120 },
    true,
  );
  expect(saveNextEpisode(storage, SCOPE, episode, next)).toBe(true);
  expect(saveNextEpisode(storage, SCOPE, episode, null)).toBe(true);
  expect(readWatchEntry(storage, SCOPE, episode)?.next).toBeNull();
  saveWatchProgress(storage, SCOPE, episode, { position: 40, duration: 120 });
  expect(readWatchEntry(storage, SCOPE, episode)).not.toHaveProperty("next");
  // A malformed successor is ignored without discarding the record.
  const raw = JSON.parse(storage.getItem(KEY)!);
  raw.entries[0] = {
    ...raw.entries[0],
    position: 120,
    watched: true,
    next: { id: "012", season: -1, episode: 2 },
  };
  storage.setItem(KEY, JSON.stringify(raw));
  const history = readWatchHistory(storage, SCOPE);
  expect(history.incomplete).toBe(false);
  expect(history.entries[0]).not.toHaveProperty("next");
});

test("records are isolated by account and kind; eviction keeps the newest 200 records", () => {
  const storage = new MemoryStorage();
  for (let i = 0; i <= 200; i++)
    saveWatchProgress(
      storage,
      SCOPE,
      movie(String(i)),
      { position: 40, duration: 120 },
      false,
      i,
    );
  const history = readWatchHistory(storage, SCOPE);
  expect(history.entries.map(({ id }) => id)).toEqual(
    Array.from({ length: 200 }, (_, i) => String(200 - i)),
  );
  expect(history.incomplete).toBe(true);
  expect(readWatchHistory(storage, "0000000000000000").entries).toEqual([]);
  const episode: WatchId = {
    kind: "episode",
    id: "200",
    seriesId: "02",
    season: 1,
    episode: 3,
  };
  expect(readWatchEntry(storage, SCOPE, episode)).toBeUndefined();
  saveWatchProgress(
    storage,
    SCOPE,
    episode,
    { position: 70, duration: 120 },
    false,
    201,
  );
  expect(readWatchEntry(storage, SCOPE, episode)?.position).toBe(70);
  expect(readWatchEntry(storage, SCOPE, movie("200"))?.position).toBe(40);
  expect(
    readWatchEntry(storage, SCOPE, { ...episode, season: 2 }),
  ).toBeUndefined();
});

test("migrates v0 on write, dropping invalid entries and all non-schema fields", () => {
  const storage = new MemoryStorage();
  storage.setItem(
    KEY,
    JSON.stringify({
      version: 0,
      entries: [
        {
          kind: "movie",
          id: "007",
          position: 36,
          duration: 120,
          updatedAt: 1,
          extra: "ignore",
        },
        {
          kind: "movie",
          id: "008",
          position: 114,
          duration: 120,
          updatedAt: 2,
        },
        {
          kind: "unknown",
          id: "009",
          position: 40,
          duration: 120,
          updatedAt: 3,
        },
        {
          kind: "movie",
          id: "010",
          position: "bad",
          duration: 120,
          updatedAt: 4,
        },
      ],
    }),
  );
  expect(readWatchHistory(storage, SCOPE).incomplete).toBe(true);
  expect(
    resumePoint(readWatchEntry(storage, SCOPE, movie("007")))?.position,
  ).toBe(36);
  expect(readWatchEntry(storage, SCOPE, movie("008"))?.watched).toBe(true);
  saveWatchProgress(
    storage,
    SCOPE,
    movie("011"),
    { position: 50, duration: 120 },
    false,
    5,
  );
  const raw = storage.getItem(KEY)!;
  expect(JSON.parse(raw)).toMatchObject({ version: 1, incomplete: true });
  expect(raw).not.toContain("extra");
  expect(readWatchHistory(storage, SCOPE).entries.map(({ id }) => id)).toEqual([
    "011",
    "008",
    "007",
  ]);
});

test("ignores unreadable history and does not overwrite a newer version", () => {
  const storage = new MemoryStorage();
  storage.setItem(KEY, "{");
  expect(readWatchHistory(storage, SCOPE)).toMatchObject({
    entries: [],
    incomplete: true,
  });
  const sample = { position: 40, duration: 120 };
  expect(saveWatchProgress(storage, SCOPE, movie("02"), sample)).toBe(true);
  expect(resumePoint(readWatchEntry(storage, SCOPE, movie("02")))).toEqual(
    sample,
  );
  const future = '{"version":2,"entries":[]}';
  storage.setItem(KEY, future);
  expect(saveWatchProgress(storage, SCOPE, movie("03"), sample)).toBe(false);
  expect(storage.getItem(KEY)).toBe(future);
});

test("watch progress is full once finished and the saved share otherwise", () => {
  const storage = new MemoryStorage();
  const progress = (id: string, position: number, duration: number | null) => {
    const item = { kind: "movie", id } as const;
    saveWatchProgress(storage, SCOPE, item, { position, duration });
    return watchProgress(readWatchEntry(storage, SCOPE, item));
  };
  expect(progress("a", 30, 120)).toBe(0.25);
  expect(progress("b", 115, 120)).toBe(1);
  expect(progress("c", 29, 120)).toBeUndefined();
  expect(progress("d", 60, null)).toBeUndefined();
  expect(watchProgress(undefined)).toBeUndefined();
});

test("forgetting a title drops a movie or every episode of a series, and clearing drops all", () => {
  const storage = new MemoryStorage();
  const sample = { position: 40, duration: 120 };
  const episode = (id: string, seriesId: string) =>
    ({ kind: "episode", id, seriesId, season: 1, episode: 1 }) as const;
  saveWatchProgress(storage, SCOPE, movie("01"), sample);
  saveWatchProgress(storage, SCOPE, episode("11", "1"), sample);
  saveWatchProgress(storage, SCOPE, episode("12", "1"), sample);
  saveWatchProgress(storage, SCOPE, episode("21", "2"), sample);
  const keys = () =>
    readWatchHistory(storage, SCOPE).entries.map((entry) => entry.id);
  expect(
    forgetWatchTitle(storage, SCOPE, { kind: "series", seriesId: "1" }),
  ).toBe(true);
  expect(keys().sort()).toEqual(["01", "21"]);
  expect(forgetWatchTitle(storage, SCOPE, { kind: "movie", id: "01" })).toBe(
    true,
  );
  expect(keys()).toEqual(["21"]);
  expect(clearWatchHistory(storage, SCOPE)).toBe(true);
  expect(readWatchHistory(storage, SCOPE)).toMatchObject({
    entries: [],
    incomplete: false,
  });
  const future = '{"version":2,"entries":[]}';
  storage.setItem(KEY, future);
  expect(clearWatchHistory(storage, SCOPE)).toBe(false);
  expect(forgetWatchTitle(storage, SCOPE, { kind: "movie", id: "01" })).toBe(
    false,
  );
  expect(storage.getItem(KEY)).toBe(future);
});
