import { expect, test } from "vitest";
import { scopeKey } from "./account";
import { readFavorites, saveFavorite, type Favorite } from "./favorites";
import { MemoryStorage } from "./memory-storage";

const first = "0123456789abcdef";
const second = "abcdef0123456789";
const movie = { kind: "movies", id: "15" } as const;
const series = { kind: "series", id: "15" } as const;

test("favorites persist by account and distinguish movies and series with the same ID", () => {
  const storage = new MemoryStorage();
  expect(saveFavorite(storage, first, movie, true)).toBe(true);
  expect(saveFavorite(storage, first, series, true)).toBe(true);
  expect(saveFavorite(storage, first, movie, true)).toBe(true);
  expect(readFavorites(storage, first)).toEqual([series, movie]);
  expect(readFavorites(storage, second)).toEqual([]);

  expect(saveFavorite(storage, second, movie, true)).toBe(true);
  expect(saveFavorite(storage, first, movie, false)).toBe(true);
  expect(readFavorites(storage, first)).toEqual([series]);
  expect(readFavorites(storage, second)).toEqual([movie]);
});

test("corrupt entries are skipped and only 200 unique valid IDs survive", () => {
  const storage = new MemoryStorage();
  const name = scopeKey(first, "favorites");
  const entries: Favorite[] = Array.from({ length: 202 }, (_, index) => ({
    kind: "movies",
    id: `f${index}`,
  }));
  storage.setItem(
    name,
    JSON.stringify({
      version: 1,
      entries: [
        null,
        { kind: "movies", id: "../invalid" },
        series,
        series,
        ...entries,
      ],
    }),
  );
  expect(readFavorites(storage, first)).toEqual([
    series,
    ...entries.slice(0, 199),
  ]);
  expect(saveFavorite(storage, first, movie, true)).toBe(true);
  expect(JSON.parse(storage.getItem(name)!)).toEqual({
    version: 1,
    entries: [movie, series, ...entries.slice(0, 198)],
  });
});

test("a newer schema survives failed saves intact", () => {
  const storage = new MemoryStorage();
  const name = scopeKey(first, "favorites");
  const value = JSON.stringify({ version: 2, entries: [series] });
  storage.setItem(name, value);
  expect(readFavorites(storage, first)).toEqual([]);
  expect(saveFavorite(storage, first, movie, true)).toBe(false);
  expect(storage.getItem(name)).toBe(value);
});
