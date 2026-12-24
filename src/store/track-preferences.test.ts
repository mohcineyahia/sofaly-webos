import { expect, test } from "vitest";
import { subtitleIdentity } from "../player/tracks";
import { scopeKey } from "./account";
import { MemoryStorage } from "./memory-storage";
import { readTrackIntent, saveTrackIntent } from "./track-preferences";
import { readWatchEntry, saveWatchProgress } from "./watch-history";

const first = "0123456789abcdef";
const second = "abcdef0123456789";
const movie = { kind: "movie", id: "15" } as const;
const episode = {
  kind: "episode",
  id: "15",
  seriesId: "2",
  season: 1,
  episode: 3,
} as const;
const audio = { language: "eng", kind: "main", label: "Original" };
const subtitles = { language: "fr", kind: "web:subtitles", label: "FR" };

test("track choices update independently of each other, progress and another title or scope", () => {
  const storage = new MemoryStorage();
  saveWatchProgress(storage, first, episode, { position: 44, duration: 120 });
  expect(saveTrackIntent(storage, first, episode, { audio })).toBe(true);
  expect(saveTrackIntent(storage, first, episode, { subtitles: null })).toBe(
    true,
  );
  expect(saveTrackIntent(storage, first, movie, { subtitles })).toBe(true);

  expect(readTrackIntent(storage, first, episode)).toEqual({
    audio,
    subtitles: null,
  });
  expect(
    readTrackIntent(storage, first, { ...episode, episode: 4 }),
  ).toBeUndefined();
  expect(readTrackIntent(storage, second, episode)).toBeUndefined();
  expect(readTrackIntent(storage, first, movie)).toEqual({ subtitles });
  expect(readWatchEntry(storage, first, episode)?.position).toBe(44);
});

test("invalid stored fields are ignored and a mislabeled URL cannot overwrite a choice", () => {
  const storage = new MemoryStorage();
  const key = scopeKey(first, "track-preferences");
  storage.setItem(
    key,
    JSON.stringify({
      version: 1,
      entries: [
        null,
        { key: "movie:15", audio, subtitles: { kind: "web:subtitles" } },
      ],
    }),
  );
  expect(readTrackIntent(storage, first, movie)).toEqual({ audio });
  expect(
    saveTrackIntent(storage, first, movie, {
      audio: {
        ...audio,
        label: "https://example.invalid/movie/placeholder/item",
      },
    }),
  ).toBe(false);
  expect(readTrackIntent(storage, first, movie)).toEqual({ audio });
});

test.each(["s_text/ass", "s_text/utf8", "s_hdmv/pgs", "?"])(
  "a confirmed native subtitle with format %s remains selectable after saving",
  (format) => {
    const storage = new MemoryStorage();
    const subtitles = subtitleIdentity({
      kind: "native",
      track: { index: 3, language: "fr", format },
    });
    expect(saveTrackIntent(storage, first, episode, { subtitles })).toBe(true);
    expect(readTrackIntent(storage, first, episode)).toEqual({ subtitles });
  },
);

test("only 200 valid title records are retained and newer schemas are not overwritten", () => {
  const storage = new MemoryStorage();
  const key = scopeKey(first, "track-preferences");
  const entries = Array.from({ length: 202 }, (_, index) => ({
    key: `movie:f${index}`,
    audio,
  }));
  storage.setItem(key, JSON.stringify({ version: 1, entries }));
  expect(saveTrackIntent(storage, first, movie, { audio })).toBe(true);
  const bounded = JSON.parse(storage.getItem(key)!);
  expect(bounded).toEqual({
    version: 1,
    entries: [{ key: "movie:15", audio }, ...entries.slice(0, 199)],
  });
  const future = JSON.stringify({ ...bounded, version: 2 });
  storage.setItem(key, future);
  expect(saveTrackIntent(storage, first, movie, { subtitles })).toBe(false);
  expect(storage.getItem(key)).toBe(future);
});
